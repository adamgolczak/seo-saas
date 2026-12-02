// Polar webhooks (SCHEMA.md polar_webhook_events, A6, R13, R27).
// 1. The route verifies the signature and calls recordWebhook(): the event
//    row and its job are created in one transaction, deduped on the
//    Standard Webhooks `webhook-id` (never on data.id).
// 2. The `polar-webhook` job calls applyWebhookEvent(): it mirrors the
//    subscription or order, guarded by Polar's modified_at so an older event
//    arriving late never overwrites a newer state.
import { and, eq, inArray, sql } from "drizzle-orm";
import { getDb } from "../db/index.js";
import {
  customers,
  planProducts,
  polarOrders,
  polarWebhookEvents,
  subscriptions,
} from "../db/schema/index.js";
import { QUEUES } from "../jobs/queues.js";
import { sendJob } from "../jobs/producer.js";

const LIVE_STATUSES = ["active", "trialing", "past_due"];

/** Store the event and queue its job atomically. Returns { duplicate }. */
export async function recordWebhook(
  { webhookId, payload },
  { db = getDb(), enqueue = sendJob } = {},
) {
  const type = String(payload?.type ?? "unknown");
  const objectId = payload?.data?.id ? String(payload.data.id) : null;
  return db.transaction(async (tx) => {
    const inserted = await tx
      .insert(polarWebhookEvents)
      .values({ webhookId, eventType: type, objectId, payload })
      .onConflictDoNothing({ target: polarWebhookEvents.webhookId })
      .returning({ id: polarWebhookEvents.id });
    let row = inserted[0];
    let duplicate = false;
    if (!row) {
      duplicate = true;
      [row] = await tx
        .select({ id: polarWebhookEvents.id, processedAt: polarWebhookEvents.processedAt })
        .from(polarWebhookEvents)
        .where(eq(polarWebhookEvents.webhookId, webhookId));
      if (row.processedAt) return { duplicate, queued: false };
    }
    await enqueue(QUEUES.POLAR_WEBHOOK, { eventId: row.id }, { singletonKey: webhookId }, tx);
    return { duplicate, queued: true };
  });
}

/** Process one stored event (idempotent; safe to run twice or concurrently). */
export async function applyWebhookEvent(eventId, db = getDb()) {
  return db.transaction(async (tx) => {
    const [event] = await tx
      .select()
      .from(polarWebhookEvents)
      .where(eq(polarWebhookEvents.id, eventId))
      .for("update");
    if (!event || event.processedAt) return { skipped: true };

    const { type, data } = event.payload;
    let result;
    try {
      if (type.startsWith("subscription.")) result = await applySubscription(tx, data);
      else if (type.startsWith("order.")) result = await applyOrder(tx, data);
      else result = { ignored: true };
    } catch (err) {
      if (!(err instanceof UnmappedCustomerError)) throw err;
      await openIncident(tx, null, "webhook_failed", {
        webhookId: event.webhookId,
        type,
        reason: err.message,
      });
      result = { failed: err.message };
    }

    await tx
      .update(polarWebhookEvents)
      .set({
        processedAt: new Date(),
        customerId: result.customerId ?? null,
        attempts: sql`${polarWebhookEvents.attempts} + 1`,
        failedAt: result.failed ? new Date() : null,
        lastError: result.failed ?? null,
      })
      .where(eq(polarWebhookEvents.id, eventId));
    return result;
  });
}

/** Record a failed processing attempt (the job will retry). */
export async function noteWebhookError(eventId, err, db = getDb()) {
  await db
    .update(polarWebhookEvents)
    .set({
      attempts: sql`${polarWebhookEvents.attempts} + 1`,
      lastError: String(err?.message ?? err).slice(0, 2000),
    })
    .where(eq(polarWebhookEvents.id, eventId));
}

/** Unprocessed events older than 10 minutes (lost job): queue them again. */
export async function requeueStaleWebhooks({ db = getDb(), enqueue = sendJob } = {}) {
  const rows = await db
    .select({ id: polarWebhookEvents.id, webhookId: polarWebhookEvents.webhookId })
    .from(polarWebhookEvents)
    .where(
      sql`${polarWebhookEvents.processedAt} IS NULL AND ${polarWebhookEvents.receivedAt} < now() - interval '10 minutes'`,
    );
  for (const r of rows) {
    await enqueue(QUEUES.POLAR_WEBHOOK, { eventId: r.id }, { singletonKey: r.webhookId });
  }
  return rows.length;
}

class UnmappedCustomerError extends Error {}

/** Our customer for a Polar object: external_id first, then a known Polar customer id. */
async function resolveCustomer(tx, data) {
  const externalId = data.customer?.external_id ?? null;
  const polarCustomerId = data.customer_id ?? data.customer?.id ?? null;
  if (externalId) {
    const [c] = await tx
      .select({ id: customers.id, polarCustomerId: customers.polarCustomerId })
      .from(customers)
      .where(sql`${customers.id}::text = ${externalId}`);
    if (c) {
      if (!c.polarCustomerId && polarCustomerId) {
        await tx.update(customers).set({ polarCustomerId }).where(eq(customers.id, c.id));
      }
      return c.id;
    }
  }
  if (polarCustomerId) {
    const [c] = await tx
      .select({ id: customers.id })
      .from(customers)
      .where(eq(customers.polarCustomerId, polarCustomerId));
    if (c) return c.id;
  }
  throw new UnmappedCustomerError(
    `no customer for Polar customer ${polarCustomerId} (external_id ${externalId})`,
  );
}

const ts = (v) => (v ? new Date(v) : null);

async function applySubscription(tx, s) {
  const customerId = await resolveCustomer(tx, s);
  const modifiedAt = ts(s.modified_at) ?? ts(s.created_at);
  const values = {
    customerId,
    polarSubscriptionId: s.id,
    polarCustomerId: s.customer_id,
    polarProductId: s.product_id,
    status: s.status,
    amount: s.amount ?? null,
    currency: s.currency ?? null,
    currentPeriodStart: ts(s.current_period_start),
    currentPeriodEnd: ts(s.current_period_end),
    cancelAtPeriodEnd: Boolean(s.cancel_at_period_end),
    canceledAt: ts(s.canceled_at),
    startedAt: ts(s.started_at),
    endsAt: ts(s.ends_at),
    endedAt: ts(s.ended_at),
    pastDueAt: ts(s.past_due_at),
    polarModifiedAt: modifiedAt,
    raw: s,
  };
  const { customerId: _c, polarSubscriptionId: _p, ...update } = values;
  const written = await tx
    .insert(subscriptions)
    .values(values)
    .onConflictDoUpdate({
      target: subscriptions.polarSubscriptionId,
      set: { ...update, updatedAt: new Date() },
      setWhere: sql`${subscriptions.polarModifiedAt} IS NULL OR ${subscriptions.polarModifiedAt} <= ${modifiedAt}`,
    })
    .returning({ id: subscriptions.id });

  const [mapped] = await tx
    .select({ planCode: planProducts.planCode })
    .from(planProducts)
    .where(eq(planProducts.polarProductId, s.product_id));
  if (!mapped) {
    await openIncident(tx, customerId, "unknown_product", { polarProductId: s.product_id });
  }

  const live = await tx
    .select({ id: subscriptions.polarSubscriptionId })
    .from(subscriptions)
    .where(
      and(eq(subscriptions.customerId, customerId), inArray(subscriptions.status, LIVE_STATUSES)),
    );
  if (live.length > 1) {
    await openIncident(tx, customerId, "duplicate_subscription", {
      polarSubscriptionIds: live.map((r) => r.id),
    });
  }
  return { customerId, applied: written.length > 0 };
}

async function applyOrder(tx, o) {
  const customerId = await resolveCustomer(tx, o);
  const modifiedAt = ts(o.modified_at) ?? ts(o.created_at);
  let subscriptionId = null;
  if (o.subscription_id) {
    const [s] = await tx
      .select({ id: subscriptions.id })
      .from(subscriptions)
      .where(eq(subscriptions.polarSubscriptionId, o.subscription_id));
    subscriptionId = s?.id ?? null;
  }
  const paidNow = o.paid || ["paid", "refunded", "partially_refunded"].includes(o.status);
  const values = {
    polarOrderId: o.id,
    customerId,
    subscriptionId,
    status: o.status,
    billingReason: o.billing_reason ?? null,
    currency: o.currency,
    subtotalAmount: o.subtotal_amount,
    discountAmount: o.discount_amount ?? 0,
    netAmount: o.net_amount,
    taxAmount: o.tax_amount ?? 0,
    totalAmount: o.total_amount,
    refundedAmount: o.refunded_amount ?? 0,
    // Polar's fee, kept only when it is in the order's currency.
    platformFeeAmount:
      o.platform_fee_amount != null &&
      (!o.platform_fee_currency || o.platform_fee_currency === o.currency)
        ? o.platform_fee_amount
        : null,
    paidAt: paidNow ? modifiedAt : null,
    polarModifiedAt: modifiedAt,
    raw: o,
  };
  const { polarOrderId: _id, customerId: _c, paidAt: _p, ...update } = values;
  const written = await tx
    .insert(polarOrders)
    .values(values)
    .onConflictDoUpdate({
      target: polarOrders.polarOrderId,
      set: {
        ...update,
        // First time we see it paid; never moved later.
        paidAt: sql`COALESCE(${polarOrders.paidAt}, ${paidNow ? modifiedAt : null}::timestamptz)`,
        subscriptionId: sql`COALESCE(${subscriptionId}::uuid, ${polarOrders.subscriptionId})`,
        updatedAt: new Date(),
      },
      setWhere: sql`${polarOrders.polarModifiedAt} IS NULL OR ${polarOrders.polarModifiedAt} <= ${modifiedAt}`,
    })
    .returning({ id: polarOrders.id });
  return { customerId, applied: written.length > 0 };
}

/** One open incident per (customer, site, kind) (incidents_one_open). */
async function openIncident(tx, customerId, kind, details) {
  await tx.execute(sql`
    INSERT INTO incidents (customer_id, site_id, kind, details)
    VALUES (${customerId}, NULL, ${kind}, ${JSON.stringify(details)}::jsonb)
    ON CONFLICT (customer_id, site_id, kind) WHERE status = 'open'
    DO UPDATE SET details = EXCLUDED.details
  `);
}
