// Cost ledger helper (SCHEMA.md §8 `api_calls`). Every external call goes
// through withApiCall(): the row is written as `pending` BEFORE the call (R17),
// then finished with the outcome, usage and a price from `price_book`.
//
//   const text = await withApiCall(
//     { provider: "anthropic", operation: "messages.create", purpose: "write",
//       customerId, siteId, articleId, modelRequested, pgbossJobId: job.id },
//     async () => {
//       const res = await client.messages.create(...);
//       return { result: res, units: [{ item: model, unit: "input_token", quantity: n }, ...],
//                usageRaw: res.usage, modelServed: res.model, providerRequestId: res.id };
//     },
//   );
import { sql } from "drizzle-orm";
import { getDb } from "../db/index.js";
import { apiCalls } from "../db/schema/index.js";

const ATTRIBUTION = [
  "customerId",
  "siteId",
  "articleId",
  "planRunId",
  "briefRunId",
  "calendarItemId",
];

/** Insert the `pending` row. Returns its id. */
export async function startApiCall(meta, db = getDb()) {
  const costScope = meta.customerId ? "customer" : (meta.costScope ?? "shared");
  const values = {
    provider: meta.provider,
    operation: meta.operation,
    purpose: meta.purpose,
    costScope,
    attemptNo: meta.attemptNo ?? 1,
    pgbossJobId: meta.pgbossJobId ?? null,
    modelRequested: meta.modelRequested ?? null,
    providerBatchId: meta.providerBatchId ?? null,
    batchCustomId: meta.batchCustomId ?? null,
  };
  for (const key of ATTRIBUTION) values[key] = meta[key] ?? null;
  const [row] = await db.insert(apiCalls).values(values).returning({ id: apiCalls.id });
  return row.id;
}

/**
 * Record the outcome. `units` is a list of { item, unit, quantity } priced
 * from `price_book` (latest row valid on the call's date). If any unit has
 * no price, cost stays NULL (shown as unpriced, repriced later); no units
 * means the provider's reported cost (DataForSEO answers with it) or, without
 * one, a free call (cost 0).
 */
export async function finishApiCall(id, result, db = getDb()) {
  const units = result.units ?? [];
  await db
    .update(apiCalls)
    .set({
      outcome: result.outcome ?? "ok",
      finishedAt: new Date(),
      httpStatus: result.httpStatus ?? null,
      error: result.error ? String(result.error).slice(0, 2000) : null,
      latencyMs: result.latencyMs ?? null,
      modelServed: result.modelServed ?? null,
      providerRequestId: result.providerRequestId ?? null,
      providerReportedCost: result.providerReportedCost ?? null,
      usageRaw: result.usageRaw ?? null,
      units,
    })
    .where(sql`${apiCalls.id} = ${id}`);
  await priceApiCall(id, db);
}

/** (Re)compute cost_usd from units and price_book. Safe to run again. */
export async function priceApiCall(id, db = getDb()) {
  await db.execute(sql`
    WITH call AS (
      SELECT id, provider, occurred_at, COALESCE(units, '[]'::jsonb) AS units,
             provider_reported_cost
      FROM api_calls WHERE id = ${id}
    ),
    priced AS (
      SELECT u.item, u.unit, u.quantity, p.usd_per_unit
      FROM call
      CROSS JOIN LATERAL jsonb_to_recordset(call.units) AS u(item text, unit text, quantity numeric)
      LEFT JOIN LATERAL (
        SELECT pb.usd_per_unit FROM price_book pb
        WHERE pb.provider = call.provider AND pb.item = u.item AND pb.unit = u.unit
          AND pb.valid_from <= (call.occurred_at AT TIME ZONE 'UTC')::date
        ORDER BY pb.valid_from DESC LIMIT 1
      ) p ON true
    )
    UPDATE api_calls SET
      cost_usd = CASE
                      -- No units, but the provider said what it charged (DataForSEO).
                      WHEN jsonb_array_length((SELECT units FROM call)) = 0
                           AND (SELECT provider_reported_cost FROM call) IS NOT NULL
                        THEN (SELECT provider_reported_cost FROM call)
                      WHEN EXISTS (SELECT 1 FROM priced WHERE usd_per_unit IS NULL) THEN NULL
                      ELSE (SELECT COALESCE(sum(quantity * usd_per_unit), 0) FROM priced) END,
      unit_prices = (SELECT jsonb_agg(jsonb_build_object('item', item, 'unit', unit,
                       'usd_per_unit', usd_per_unit)) FROM priced),
      priced_at = CASE WHEN EXISTS (SELECT 1 FROM priced WHERE usd_per_unit IS NULL) THEN NULL
                       ELSE now() END
    WHERE id = ${id}
  `);
}

function outcomeFor(err) {
  if (err?.name === "TimeoutError" || err?.name === "AbortError") return "timeout";
  return "error";
}

/**
 * Log, run and finish one external call. `fn` gets { apiCallId } and returns
 * { result, units?, usageRaw?, modelServed?, providerRequestId?, httpStatus?,
 * providerReportedCost? }; withApiCall returns `result`. A thrown error is
 * recorded (with `err.units` if the provider still charged) and re-thrown so
 * pg-boss retries the job; each retry is a new row (`attemptNo`).
 */
export async function withApiCall(meta, fn, db = getDb()) {
  const apiCallId = await startApiCall(meta, db);
  const started = performance.now();
  let out;
  try {
    out = await fn({ apiCallId });
  } catch (err) {
    await finishApiCall(
      apiCallId,
      {
        outcome: outcomeFor(err),
        error: err?.message ?? String(err),
        httpStatus: err?.status ?? err?.statusCode ?? null,
        latencyMs: Math.round(performance.now() - started),
        units: err?.units,
      },
      db,
    );
    throw err;
  }
  await finishApiCall(
    apiCallId,
    { ...out, outcome: "ok", latencyMs: Math.round(performance.now() - started) },
    db,
  );
  return out?.result;
}

/**
 * Pending rows older than an hour never finished (crash): mark `unknown`.
 * A Batch request stays pending until its result arrives (up to 24 h, plus
 * the poll interval), so those wait 30 hours.
 */
export async function markStaleApiCalls(db = getDb()) {
  const res = await db.execute(sql`
    UPDATE api_calls SET outcome = 'unknown'
    WHERE outcome = 'pending'
      AND occurred_at < now() - CASE WHEN provider_batch_id IS NULL
                                     THEN interval '1 hour' ELSE interval '30 hours' END
  `);
  return res.rowCount ?? 0;
}
