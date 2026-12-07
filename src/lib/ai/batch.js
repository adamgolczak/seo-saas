// Anthropic Message Batches (SCHEMA.md §8 `provider_batches`, `api_calls`).
// Half price, results within 24 h (most within 1 h); used for scheduled
// articles (CLAUDE.md). Shapes checked against the docs and SDK 1.17.0 on
// 2026-12-06: `messages.batches.create({ requests: [{ custom_id, params }] })`,
// `retrieve(id).processing_status === "ended"`, then
// `for await (const r of await messages.batches.results(id))` with
// `r.result.type` succeeded | errored | canceled | expired. Canceled and
// expired requests aren't billed. `params` can't use `stream`, `speed` or
// `fallbacks`.
//
// Each request gets its `api_calls` row (`pending`, with `provider_batch_id`
// and `batch_custom_id`) when it is submitted; the row is finished and priced
// when its result arrives. Status polls aren't logged: they are free and
// carry no customer.
import { and, eq, isNull, ne } from "drizzle-orm";
import { getDb } from "../../db/index.js";
import { apiCalls, providerBatches } from "../../db/schema/index.js";
import { finishApiCall, startApiCall } from "../costs.js";
import { getClient, readReply, usageUnits } from "./claude.js";
import { logger } from "../logger.js";
import { reportSweepError } from "../incidents.js";

/** `custom_id` must match `^[a-zA-Z0-9_-]{1,64}$` (docs, 2026-12-06). */
export const CUSTOM_ID = /^[a-zA-Z0-9_-]{1,64}$/;

/**
 * Submit requests as one batch. Each request: `{ customId, params, meta }`
 * where `meta` is the `api_calls` attribution (purpose, customerId, ...).
 * Returns `{ batchId, apiCallIds }` (`batchId` = our `provider_batches.id`).
 * `onCreated(tx, { batchId, apiCallIds })` runs in the transaction that
 * records the batch, so the caller's link to it is stored in the same step
 * (M5 review #14).
 */
export async function submitBatch(requests, { sdk, db = getDb(), onCreated } = {}) {
  for (const r of requests) {
    if (!CUSTOM_ID.test(r.customId)) throw new Error(`bad batch custom_id: ${r.customId}`);
  }
  const anthropic = sdk ?? getClient();
  // An earlier submit of the same request whose batch was never recorded (the
  // process stopped right after the create call): it may be billed and its
  // result can't be collected. Shown as unknown at once, not after 30 h.
  for (const r of requests) {
    await db
      .update(apiCalls)
      .set({
        outcome: "unknown",
        finishedAt: new Date(),
        error: "batch not recorded after submit; may be billed",
      })
      .where(
        and(
          eq(apiCalls.batchCustomId, r.customId),
          eq(apiCalls.outcome, "pending"),
          isNull(apiCalls.providerBatchId),
        ),
      );
  }
  const apiCallIds = {};
  for (const r of requests) {
    apiCallIds[r.customId] = await startApiCall(
      {
        provider: "anthropic",
        operation: "messages.batches.create",
        modelRequested: r.params.model,
        batchCustomId: r.customId,
        ...r.meta,
      },
      db,
    );
  }
  let batch;
  try {
    batch = await anthropic.messages.batches.create({
      requests: requests.map((r) => ({ custom_id: r.customId, params: r.params })),
    });
  } catch (err) {
    for (const id of Object.values(apiCallIds)) {
      await finishApiCall(
        id,
        { outcome: "error", error: err?.message ?? String(err), httpStatus: err?.status ?? null },
        db,
      );
    }
    throw err;
  }
  const batchId = await db.transaction(async (tx) => {
    const [row] = await tx
      .insert(providerBatches)
      .values({
        provider: "anthropic",
        providerBatchId: batch.id,
        status: batch.processing_status,
        requestCount: requests.length,
        raw: batch,
      })
      .returning({ id: providerBatches.id });
    for (const id of Object.values(apiCallIds)) {
      await tx.update(apiCalls).set({ providerBatchId: row.id }).where(eq(apiCalls.id, id));
    }
    if (onCreated) await onCreated(tx, { batchId: row.id, apiCallIds });
    return row.id;
  });
  return { batchId, apiCallIds };
}

const OUTCOME = { canceled: "canceled", expired: "expired", errored: "error" };

/**
 * Finish one result's `api_calls` row and turn it into what the consumer
 * gets: `{ customId, apiCallId, type, json?, text?, error? }`. `error` has
 * `code`, `message`, `permanent`; `type` is the batch result type.
 */
async function settle(db, batchRow, line, maxTokensFor) {
  const [call] = await db
    .select()
    .from(apiCalls)
    .where(
      and(eq(apiCalls.providerBatchId, batchRow.id), eq(apiCalls.batchCustomId, line.custom_id)),
    );
  const apiCallId = call?.id ?? null;
  const done = call && call.outcome !== "pending" && call.outcome !== "unknown";
  const out = { customId: line.custom_id, apiCallId, type: line.result.type };

  if (line.result.type === "succeeded") {
    const msg = line.result.message;
    if (call && !done) {
      await finishApiCall(
        call.id,
        {
          outcome: "ok",
          units: usageUnits(call.modelRequested ?? msg.model, msg.usage, { batch: true }),
          usageRaw: msg.usage,
          modelServed: msg.model,
          providerRequestId: msg.id,
        },
        db,
      );
    }
    try {
      Object.assign(out, readReply(msg, { maxTokens: maxTokensFor(line.custom_id), apiCallId }));
    } catch (err) {
      out.error = {
        code: err.code,
        message: err.message,
        permanent: !!err.permanent,
        text: err.text,
      };
    }
    return { out, fresh: !done };
  }

  const e = line.result.error?.error;
  if (call && !done) {
    await finishApiCall(
      call.id,
      {
        outcome: OUTCOME[line.result.type] ?? "error",
        error: e ? `${e.type}: ${e.message}` : line.result.type,
      },
      db,
    );
  }
  out.error = {
    code: e?.type ?? line.result.type,
    message: e?.message ?? line.result.type,
    // A 400 fails the same way again; everything else is worth resubmitting.
    permanent: e?.type === "invalid_request_error",
  };
  return { out, fresh: !done };
}

/**
 * Check every unfinished batch; for each one that ended, settle its results
 * and hand each to `onResult(out)`. Safe to run again after a crash: results
 * already settled are passed with `fresh: false` and the consumer ignores
 * runs it has finished. Returns how many results were handed over.
 * `maxTokensFor(customId)` tells readReply the request's limit (for errors).
 */
export async function pollBatches({
  onResult,
  maxTokensFor = () => null,
  sdk,
  db = getDb(),
  log = logger,
}) {
  const anthropic = sdk ?? getClient();
  const open = await db.select().from(providerBatches).where(ne(providerBatches.status, "ended"));
  let count = 0;
  // One batch or result that throws is logged and skipped, so it can't stop
  // every other customer's results (M5 review #12). A run whose result
  // couldn't be handled stays `running` with its call settled; the stuck
  // sweep fails it and automatic recovery resubmits it (D92).
  for (const row of open) {
    try {
      const batch = await anthropic.messages.batches.retrieve(row.providerBatchId);
      if (batch.processing_status !== "ended") {
        if (batch.processing_status !== row.status) {
          await db
            .update(providerBatches)
            .set({ status: batch.processing_status, raw: batch })
            .where(eq(providerBatches.id, row.id));
        }
        continue;
      }
      for await (const line of await anthropic.messages.batches.results(row.providerBatchId)) {
        try {
          const { out, fresh } = await settle(db, row, line, maxTokensFor);
          await onResult({ ...out, fresh });
          count += 1;
        } catch (err) {
          log.error("batch result failed", {
            batch: row.providerBatchId,
            customId: line?.custom_id ?? null,
            err: err.message,
          });
          await reportSweepError(
            "batch_result",
            { ref: `${row.providerBatchId} ${line?.custom_id ?? ""}`.trim(), err },
            db,
          );
        }
      }
      await db
        .update(providerBatches)
        .set({
          status: "ended",
          endedAt: batch.ended_at ? new Date(batch.ended_at) : new Date(),
          raw: batch,
        })
        .where(eq(providerBatches.id, row.id));
    } catch (err) {
      log.error("batch poll failed", { batch: row.providerBatchId, err: err.message });
      await reportSweepError("batch_poll", { ref: row.providerBatchId, err }, db);
    }
  }
  return count;
}
