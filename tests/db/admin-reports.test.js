// /admin reports against the database: costs per customer, limits per site
// and churn signals (M7).
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { apiCalls, planLimitResets, planRuns } from "@/db/schema/index.js";
import { costReport, monthOf, usageTotals } from "@/lib/admin/costs.js";
import { limitsReport } from "@/lib/admin/limits.js";
import { churnReport } from "@/lib/admin/churn.js";
import { LIMITS } from "@/lib/limits.js";
import { closeDb, getDb, resetDb } from "../helpers/db.js";
import { customerWithAccess } from "../helpers/plugin.js";
import { createSite } from "@/lib/sites.js";

beforeEach(resetDb);
afterAll(closeDb);

const call = (values) =>
  getDb()
    .insert(apiCalls)
    .values({ operation: "op", costScope: "customer", outcome: "ok", ...values });

describe("costReport", () => {
  it("sums one month per customer and provider, counts unpriced and pending, keeps shared apart", async () => {
    const a = await customerWithAccess();
    const b = await customerWithAccess();
    await call({
      provider: "anthropic",
      purpose: "write",
      customerId: a.customerId,
      costUsd: "0.12",
    });
    await call({
      provider: "dataforseo",
      purpose: "keyword_data",
      customerId: a.customerId,
      costUsd: "0.03",
    });
    await call({
      provider: "anthropic",
      purpose: "summary",
      customerId: a.customerId,
      costUsd: null,
    });
    await call({
      provider: "anthropic",
      purpose: "write",
      customerId: a.customerId,
      outcome: "pending",
    });
    // Last year: not in this month.
    await call({
      provider: "anthropic",
      purpose: "write",
      customerId: b.customerId,
      costUsd: "9",
      occurredAt: new Date("2025-01-15T12:00:00Z"),
    });
    await call({ provider: "resend", purpose: "email", costScope: "shared", costUsd: "0.01" });

    const r = await costReport(monthOf());
    const ra = r.customers.find((c) => c.id === a.customerId);
    const rb = r.customers.find((c) => c.id === b.customerId);
    expect(ra).toMatchObject({
      anthropic: 0.12,
      dataforseo: 0.03,
      calls: 4,
      unpriced: 1,
      pending: 1,
    });
    expect(ra.total).toBeCloseTo(0.15);
    expect(rb).toMatchObject({ total: 0, calls: 0 });
    expect(r.shared).toEqual([expect.objectContaining({ cost_scope: "shared", total: 0.01 })]);
    expect(r.totals.all).toBeCloseTo(0.16);
    expect(r.purposes[0]).toMatchObject({ provider: "anthropic", purpose: "write" });
  });
});

describe("usageTotals", () => {
  it("sums Claude and DataForSEO for today, this month and all time", async () => {
    const a = await customerWithAccess();
    await call({
      provider: "anthropic",
      purpose: "write",
      customerId: a.customerId,
      costUsd: "0.12",
    });
    await call({
      provider: "anthropic",
      purpose: "summary",
      customerId: a.customerId,
      costUsd: null,
    });
    await call({ provider: "dataforseo", purpose: "serp", costScope: "shared", costUsd: "0.002" });
    await call({
      provider: "anthropic",
      purpose: "write",
      customerId: a.customerId,
      costUsd: "9",
      occurredAt: new Date("2025-01-15T12:00:00Z"),
    });
    await call({ provider: "resend", purpose: "email", costScope: "shared", costUsd: "0.01" });

    const u = await usageTotals();
    expect(u.anthropic).toMatchObject({ todayCalls: 2, monthCalls: 2, lifetimeCalls: 3 });
    expect(u.anthropic.today).toBeCloseTo(0.12);
    expect(u.anthropic.month).toBeCloseTo(0.12);
    expect(u.anthropic.lifetime).toBeCloseTo(9.12);
    expect(u.dataforseo).toMatchObject({ todayCalls: 1, lifetimeCalls: 1 });
    expect(u.dataforseo.today).toBeCloseTo(0.002);
    // Other providers (e-mail) are not in these totals.
    expect(u.total.lifetime).toBeCloseTo(9.122);
    expect(u.total.lifetimeCalls).toBe(4);
  });
});

describe("limitsReport", () => {
  it("counts plan runs like the cap check and honours the admin reset", async () => {
    const c = await customerWithAccess();
    const site = await createSite({
      customerId: c.customerId,
      url: "https://limity.pl",
      userId: c.user.id,
    });
    const runs = Array.from({ length: LIMITS.planRunsPerDay }, (_, i) => ({
      siteId: site.id,
      mode: "plan",
      status: "ok",
      createdAt: new Date(Date.now() - (i + 1) * 3600_000),
    }));
    await getDb().insert(planRuns).values(runs);
    await getDb().insert(planRuns).values({ siteId: site.id, mode: "plan", status: "no_fit" });

    let [row] = await limitsReport();
    expect(row.caps.planDay).toMatchObject({ used: LIMITS.planRunsPerDay, full: true });
    expect(row.caps.planDay.freesAt).toBeInstanceOf(Date);
    expect(row.caps.emptyDay).toMatchObject({ used: 1, full: false });
    expect(row.month.revisions).toEqual({ used: 0, cap: 16 }); // complimentary = Pro

    await getDb().insert(planLimitResets).values({ siteId: site.id, reason: "test" });
    [row] = await limitsReport();
    expect(row.caps.planDay).toMatchObject({ used: 0, full: false });
    expect(row.resetAt).toBeTruthy();
  });
});

describe("churnReport", () => {
  it("lists a customer without a site after 3 days and skips a fresh one", async () => {
    const old = await customerWithAccess();
    await customerWithAccess();
    const { sql } = await import("drizzle-orm");
    await getDb().execute(
      sql`UPDATE customers SET created_at = now() - interval '5 days' WHERE id = ${old.customerId}`,
    );
    const rows = await churnReport();
    expect(rows.map((r) => r.id)).toEqual([old.customerId]);
    expect(rows[0].signals.map((s) => s.code)).toContain("noSite");
  });
});
