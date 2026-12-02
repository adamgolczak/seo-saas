// Constraints and the access view from SCHEMA.md, checked against a real
// Postgres (the parts that are easy to get wrong and hard to fix later).
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { eq, sql } from "drizzle-orm";
import {
  apiCalls,
  calendarItems,
  customerAccess,
  customers,
  incidents,
  planProducts,
  revisionQuota,
  sites,
  subscriptions,
} from "@/db/schema/index.js";
import { closeDb, expectDbError, getDb, resetDb } from "../helpers/db.js";

const DAY = 24 * 60 * 60 * 1000;
const inDays = (n) => new Date(Date.now() + n * DAY);

async function newCustomer(values = {}) {
  const [c] = await getDb()
    .insert(customers)
    .values({ name: "Test", ...values })
    .returning();
  return c;
}

async function newSite(customerId) {
  const [s] = await getDb()
    .insert(sites)
    .values({ customerId, url: "https://example.pl", name: "Example" })
    .returning();
  return s;
}

let subSeq = 0;
async function newSubscription(customerId, values) {
  subSeq += 1;
  await getDb()
    .insert(subscriptions)
    .values({
      customerId,
      polarSubscriptionId: `sub_${subSeq}`,
      polarCustomerId: "cus_1",
      polarProductId: "prod_starter",
      raw: {},
      ...values,
    });
}

async function access(customerId) {
  const [row] = await getDb()
    .select()
    .from(customerAccess)
    .where(eq(customerAccess.customerId, customerId));
  return row;
}

function item(site, values) {
  return {
    siteId: site.id,
    customerId: site.customerId,
    origin: "planner",
    primaryKeyword: "kw",
    primaryQueryKey: "kw",
    ...values,
  };
}

beforeEach(resetDb);
afterAll(closeDb);

describe("customer_access view", () => {
  beforeEach(async () => {
    await getDb()
      .insert(planProducts)
      .values({ polarProductId: "prod_starter", planCode: "starter" });
  });

  it("no subscription and no complimentary: no access (keep mode)", async () => {
    const c = await newCustomer();
    expect(await access(c.id)).toMatchObject({ hasAccess: false, reason: "none", planCode: null });
  });

  it("complimentary until a future date gives access on the override plan or starter (D21)", async () => {
    const c = await newCustomer({ complimentaryUntil: inDays(30) });
    expect(await access(c.id)).toMatchObject({
      hasAccess: true,
      reason: "complimentary",
      planCode: "starter",
    });
  });

  it("expired complimentary gives no access", async () => {
    const c = await newCustomer({ complimentaryUntil: inDays(-1) });
    expect((await access(c.id)).hasAccess).toBe(false);
  });

  it("active subscription gives access with the plan from plan_products", async () => {
    const c = await newCustomer();
    await newSubscription(c.id, { status: "active", currentPeriodEnd: inDays(20) });
    expect(await access(c.id)).toMatchObject({
      hasAccess: true,
      reason: "subscription_active",
      planCode: "starter",
      pastDue: false,
    });
  });

  it("past_due keeps access and flags the banner (D32)", async () => {
    const c = await newCustomer();
    await newSubscription(c.id, { status: "past_due", currentPeriodEnd: inDays(-2) });
    expect(await access(c.id)).toMatchObject({ hasAccess: true, pastDue: true });
  });

  it("canceled keeps access until the period ends, then loses it", async () => {
    const a = await newCustomer();
    await newSubscription(a.id, { status: "canceled", currentPeriodEnd: inDays(5) });
    expect((await access(a.id)).hasAccess).toBe(true);

    const b = await newCustomer();
    await newSubscription(b.id, { status: "canceled", currentPeriodEnd: inDays(-1) });
    expect((await access(b.id)).hasAccess).toBe(false);
  });

  it("unpaid and incomplete subscriptions give no access", async () => {
    const c = await newCustomer();
    await newSubscription(c.id, { status: "unpaid" });
    await newSubscription(c.id, { status: "incomplete" });
    expect((await access(c.id)).hasAccess).toBe(false);
  });

  it("prefers an active subscription over a canceled one", async () => {
    const c = await newCustomer();
    await newSubscription(c.id, { status: "canceled", currentPeriodEnd: inDays(40) });
    await newSubscription(c.id, { status: "active", currentPeriodEnd: inDays(10) });
    expect((await access(c.id)).reason).toBe("subscription_active");
  });

  it("anonymised customers never have access", async () => {
    const c = await newCustomer({ status: "anonymised", complimentaryUntil: inDays(30) });
    expect(await access(c.id)).toMatchObject({ hasAccess: false, reason: "anonymised" });
  });
});

describe("calendar_items constraints", () => {
  it("allows swapping two slots in one transaction (deferrable, D30)", async () => {
    const site = await newSite((await newCustomer()).id);
    const db = getDb();
    const [a, b] = await db
      .insert(calendarItems)
      .values([
        item(site, {
          primaryQueryKey: "a",
          scheduledPublishAt: inDays(5),
          writeStartAt: inDays(1),
        }),
        item(site, {
          primaryQueryKey: "b",
          scheduledPublishAt: inDays(9),
          writeStartAt: inDays(5),
        }),
      ])
      .returning();

    await db.transaction(async (tx) => {
      await tx
        .update(calendarItems)
        .set({ scheduledPublishAt: b.scheduledPublishAt, writeStartAt: b.writeStartAt })
        .where(eq(calendarItems.id, a.id));
      await tx
        .update(calendarItems)
        .set({ scheduledPublishAt: a.scheduledPublishAt, writeStartAt: a.writeStartAt })
        .where(eq(calendarItems.id, b.id));
    });

    const [swapped] = await db.select().from(calendarItems).where(eq(calendarItems.id, a.id));
    expect(swapped.scheduledPublishAt.getTime()).toBe(b.scheduledPublishAt.getTime());
  });

  it("refuses two live items in the same slot", async () => {
    const site = await newSite((await newCustomer()).id);
    const when = { scheduledPublishAt: inDays(5), writeStartAt: inDays(1) };
    await getDb()
      .insert(calendarItems)
      .values(item(site, { primaryQueryKey: "a", ...when }));
    await expectDbError(
      getDb()
        .insert(calendarItems)
        .values(item(site, { primaryQueryKey: "b", ...when })),
      /calendar_items_one_per_slot/,
    );
  });

  it("a skipped item frees its slot", async () => {
    const site = await newSite((await newCustomer()).id);
    const when = { scheduledPublishAt: inDays(5), writeStartAt: inDays(1) };
    await getDb()
      .insert(calendarItems)
      .values(item(site, { primaryQueryKey: "a", status: "skipped", ...when }));
    await getDb()
      .insert(calendarItems)
      .values(item(site, { primaryQueryKey: "b", ...when }));
  });

  it("refuses two planner items with the same query key, allows a customer title", async () => {
    const site = await newSite((await newCustomer()).id);
    await getDb()
      .insert(calendarItems)
      .values(item(site, { scheduledPublishAt: inDays(5), writeStartAt: inDays(1) }));
    await expectDbError(
      getDb()
        .insert(calendarItems)
        .values(item(site, { scheduledPublishAt: inDays(9), writeStartAt: inDays(5) })),
      /calendar_items_planner_query_key/,
    );
    await getDb()
      .insert(calendarItems)
      .values(
        item(site, {
          origin: "customer",
          topicApproval: "approved",
          scheduledPublishAt: inDays(12),
          writeStartAt: inDays(8),
        }),
      );
  });

  it("refuses an item whose customer is not the site's customer", async () => {
    const site = await newSite((await newCustomer()).id);
    const other = await newCustomer();
    await expectDbError(
      getDb()
        .insert(calendarItems)
        .values(
          item(site, {
            customerId: other.id,
            scheduledPublishAt: inDays(5),
            writeStartAt: inDays(1),
          }),
        ),
      /calendar_items_site_customer_fk/,
    );
  });
});

describe("other guards", () => {
  it("api_calls: customer scope requires a customer, other scopes forbid one", async () => {
    const base = { provider: "anthropic", operation: "messages", purpose: "write" };
    await expectDbError(
      getDb()
        .insert(apiCalls)
        .values({ ...base, costScope: "customer" }),
      /api_calls_customer_scope_check/,
    );
    const c = await newCustomer();
    await expectDbError(
      getDb()
        .insert(apiCalls)
        .values({ ...base, costScope: "shared", customerId: c.id }),
      /api_calls_customer_scope_check/,
    );
    await getDb()
      .insert(apiCalls)
      .values({ ...base, costScope: "customer", customerId: c.id });
  });

  it("revision_quota can't go over the allowance", async () => {
    const site = await newSite((await newCustomer()).id);
    await getDb()
      .insert(revisionQuota)
      .values({ siteId: site.id, periodMonth: "2026-12-01", used: 8, allowed: 8 });
    await expectDbError(
      getDb()
        .update(revisionQuota)
        .set({ used: sql`${revisionQuota.used} + 1` }),
      /revision_quota_used_check/,
    );
  });

  it("only one open incident per customer, site and kind, even with no site", async () => {
    const c = await newCustomer();
    const row = { customerId: c.id, kind: "webhook_failed" };
    await getDb().insert(incidents).values(row);
    await expectDbError(getDb().insert(incidents).values(row), /incidents_one_open/);
    await getDb()
      .update(incidents)
      .set({ status: "resolved", resolvedAt: new Date() })
      .where(eq(incidents.customerId, c.id));
    await getDb().insert(incidents).values(row);
  });

  it("sites: publish_days must be ISO weekdays and not empty", async () => {
    const c = await newCustomer();
    const base = { customerId: c.id, url: "https://x.pl", name: "X" };
    await expectDbError(
      getDb()
        .insert(sites)
        .values({ ...base, publishDays: [] }),
      /sites_publish_days_check/,
    );
    await expectDbError(
      getDb()
        .insert(sites)
        .values({ ...base, publishDays: [0, 8] }),
      /sites_publish_days_check/,
    );
  });
});
