// Polar webhooks: verified, stored once, applied idempotently and in order
// (M1 "You test": replay a webhook, nothing duplicates).
import { createHmac } from "node:crypto";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import {
  customers,
  incidents,
  planProducts,
  polarOrders,
  polarWebhookEvents,
  subscriptions,
} from "@/db/schema/index.js";
import { applyWebhookEvent, recordWebhook, requeueStaleWebhooks } from "@/lib/polar-webhooks.js";
import { getAccess } from "@/lib/customers.js";
import { closeDb, getDb, resetDb } from "../helpers/db.js";

const sent = [];
vi.mock("@/jobs/producer.js", () => ({
  sendJob: async (...args) => {
    sent.push(args);
    return "job-id";
  },
}));

beforeEach(async () => {
  await resetDb();
  sent.length = 0;
  await getDb()
    .insert(planProducts)
    .values({ polarProductId: "prod_starter", planCode: "starter" });
});
afterAll(closeDb);

const DAY = 86400000;
const iso = (ms) => new Date(Date.now() + ms).toISOString();
let seq = 0;

async function newCustomer() {
  const [c] = await getDb().insert(customers).values({ name: "C" }).returning();
  return c;
}

function subEvent(customerId, overrides = {}, type = "subscription.updated") {
  return {
    type,
    timestamp: new Date().toISOString(),
    data: {
      id: "sub_1",
      created_at: iso(-DAY),
      modified_at: iso(-1000),
      status: "active",
      amount: 10000,
      currency: "pln",
      current_period_start: iso(-DAY),
      current_period_end: iso(29 * DAY),
      cancel_at_period_end: false,
      canceled_at: null,
      started_at: iso(-DAY),
      ends_at: null,
      ended_at: null,
      customer_id: "pcus_1",
      product_id: "prod_starter",
      customer: { id: "pcus_1", external_id: customerId },
      ...overrides,
    },
  };
}

/** Record + apply, as the route and the job do. */
async function deliver(payload, webhookId = `msg_${++seq}`) {
  await recordWebhook({ webhookId, payload });
  const [row] = await getDb()
    .select()
    .from(polarWebhookEvents)
    .where(eq(polarWebhookEvents.webhookId, webhookId));
  return applyWebhookEvent(row.id);
}

describe("recordWebhook", () => {
  it("stores an event once per webhook-id and queues it in the same transaction", async () => {
    const c = await newCustomer();
    const payload = subEvent(c.id);
    expect(await recordWebhook({ webhookId: "msg_a", payload })).toEqual({
      duplicate: false,
      queued: true,
    });
    // Polar retries before we processed it: queued again (singleton key), not stored twice.
    expect(await recordWebhook({ webhookId: "msg_a", payload })).toEqual({
      duplicate: true,
      queued: true,
    });
    const rows = await getDb().select().from(polarWebhookEvents);
    expect(rows).toHaveLength(1);
    expect(sent[0][2]).toEqual({ singletonKey: "msg_a" });
    expect(sent[0][3]).toBeTruthy(); // created inside the transaction

    await applyWebhookEvent(rows[0].id);
    expect(await recordWebhook({ webhookId: "msg_a", payload })).toEqual({
      duplicate: true,
      queued: false,
    });
  });

  it("re-queues events left unprocessed for 10 minutes", async () => {
    const c = await newCustomer();
    await recordWebhook({ webhookId: "msg_old", payload: subEvent(c.id) });
    await getDb()
      .update(polarWebhookEvents)
      .set({ receivedAt: new Date(Date.now() - 11 * 60 * 1000) });
    sent.length = 0;
    expect(await requeueStaleWebhooks()).toBe(1);
    expect(sent[0][1]).toEqual({ eventId: expect.any(String) });
  });
});

describe("applyWebhookEvent", () => {
  it("creates the subscription, links the Polar customer and grants access", async () => {
    const c = await newCustomer();
    await deliver(subEvent(c.id, {}, "subscription.created"));
    const [s] = await getDb().select().from(subscriptions);
    expect(s).toMatchObject({ customerId: c.id, status: "active", amount: 10000, currency: "pln" });
    const [cust] = await getDb().select().from(customers).where(eq(customers.id, c.id));
    expect(cust.polarCustomerId).toBe("pcus_1");
    expect(await getAccess(c.id)).toMatchObject({ hasAccess: true, planCode: "starter" });
  });

  it("applying the same event twice changes nothing", async () => {
    const c = await newCustomer();
    const payload = subEvent(c.id);
    await recordWebhook({ webhookId: "msg_x", payload });
    const [row] = await getDb().select().from(polarWebhookEvents);
    await applyWebhookEvent(row.id);
    expect(await applyWebhookEvent(row.id)).toEqual({ skipped: true });
    expect(await getDb().select().from(subscriptions)).toHaveLength(1);
  });

  it("an older event arriving late does not overwrite a newer state", async () => {
    const c = await newCustomer();
    await deliver(
      subEvent(c.id, { status: "canceled", modified_at: iso(-1000), ended_at: iso(-1000) }),
    );
    await deliver(subEvent(c.id, { status: "active", modified_at: iso(-60000) }));
    const [s] = await getDb().select().from(subscriptions);
    expect(s.status).toBe("canceled");
  });

  it("cancel at period end keeps access; a revoke ends it at once", async () => {
    const c = await newCustomer();
    await deliver(subEvent(c.id, { status: "active", cancel_at_period_end: true }));
    expect((await getAccess(c.id)).hasAccess).toBe(true);
    await deliver(
      subEvent(c.id, { status: "canceled", modified_at: iso(-10), ended_at: iso(-10) }),
    );
    expect((await getAccess(c.id)).hasAccess).toBe(false);
  });

  it("past_due keeps access with the banner flag (D32)", async () => {
    const c = await newCustomer();
    await deliver(subEvent(c.id, { status: "past_due", past_due_at: iso(-10) }));
    expect(await getAccess(c.id)).toMatchObject({ hasAccess: true, pastDue: true });
  });

  it("an unknown customer opens an incident instead of retrying forever", async () => {
    const result = await deliver(subEvent("00000000-0000-7000-8000-000000000000"));
    expect(result.failed).toMatch(/no customer/);
    const [inc] = await getDb().select().from(incidents);
    expect(inc).toMatchObject({ kind: "webhook_failed", status: "open" });
    const [ev] = await getDb().select().from(polarWebhookEvents);
    expect(ev.failedAt).not.toBeNull();
  });

  it("a second live subscription alerts (duplicate_subscription)", async () => {
    const c = await newCustomer();
    await deliver(subEvent(c.id));
    await deliver(subEvent(c.id, { id: "sub_2" }));
    const rows = await getDb().select().from(incidents).where(eq(incidents.customerId, c.id));
    expect(rows.map((r) => r.kind)).toContain("duplicate_subscription");
  });

  it("an unmapped product still gives access but alerts", async () => {
    const c = await newCustomer();
    await deliver(subEvent(c.id, { product_id: "prod_new_price" }));
    expect((await getAccess(c.id)).hasAccess).toBe(true);
    const rows = await getDb().select().from(incidents).where(eq(incidents.customerId, c.id));
    expect(rows.map((r) => r.kind)).toContain("unknown_product");
  });

  it("stores paid orders with amounts and the platform fee", async () => {
    const c = await newCustomer();
    await deliver(subEvent(c.id));
    await deliver({
      type: "order.paid",
      data: {
        id: "ord_1",
        created_at: iso(-5000),
        modified_at: iso(-4000),
        status: "paid",
        paid: true,
        subtotal_amount: 10000,
        discount_amount: 0,
        net_amount: 10000,
        tax_amount: 2300,
        total_amount: 12300,
        refunded_amount: 0,
        currency: "pln",
        billing_reason: "subscription_create",
        customer_id: "pcus_1",
        customer: { id: "pcus_1", external_id: c.id },
        subscription_id: "sub_1",
        platform_fee_amount: 615,
        platform_fee_currency: "pln",
      },
    });
    const [o] = await getDb().select().from(polarOrders);
    expect(o).toMatchObject({
      customerId: c.id,
      status: "paid",
      totalAmount: 12300,
      platformFeeAmount: 615,
    });
    expect(o.subscriptionId).not.toBeNull();
    expect(o.paidAt).not.toBeNull();
  });
});

describe("POST /api/webhooks/polar", () => {
  async function post(body, { secret = process.env.POLAR_WEBHOOK_SECRET, id = "msg_r1" } = {}) {
    const { POST } = await import("@/app/api/webhooks/polar/route.js");
    const ts = Math.floor(Date.now() / 1000).toString();
    // Standard Webhooks signature; Polar's key is the UTF-8 bytes of the secret.
    const sig = createHmac("sha256", Buffer.from(secret, "utf8"))
      .update(`${id}.${ts}.${body}`)
      .digest("base64");
    return POST(
      new Request("http://localhost/api/webhooks/polar", {
        method: "POST",
        body,
        headers: {
          "content-type": "application/json",
          "webhook-id": id,
          "webhook-timestamp": ts,
          "webhook-signature": `v1,${sig}`,
        },
      }),
    );
  }

  it("accepts a correctly signed event and stores it once on replay", async () => {
    const c = await newCustomer();
    const body = JSON.stringify(subEvent(c.id));
    expect((await post(body)).status).toBe(202);
    expect((await post(body)).status).toBe(202);
    expect(await getDb().select().from(polarWebhookEvents)).toHaveLength(1);
  });

  it("rejects a bad signature with 403 and stores nothing", async () => {
    const c = await newCustomer();
    const res = await post(JSON.stringify(subEvent(c.id)), { secret: "whsec_wrong" });
    expect(res.status).toBe(403);
    expect(await getDb().select().from(polarWebhookEvents)).toHaveLength(0);
  });
});
