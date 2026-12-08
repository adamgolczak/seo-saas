// Admin cost view (M7, PLAN.md "Operations"): what AI and keyword data cost
// per customer in one calendar month (Warsaw time), from the `api_calls`
// ledger (src/lib/costs.js). Unpriced and still-pending calls are counted,
// not guessed.
import { sql } from "drizzle-orm";
import { getDb } from "../../db/index.js";

const MONTH = /^(\d{4})-(0[1-9]|1[0-2])$/;

/** "YYYY-MM" for `date` in Warsaw time. */
export function monthOf(date = new Date()) {
  return new Date(date).toLocaleDateString("sv-SE", { timeZone: "Europe/Warsaw" }).slice(0, 7);
}

/** A valid "YYYY-MM" from a query string, else the current month. */
export function parseMonth(value, now = new Date()) {
  return typeof value === "string" && MONTH.test(value) ? value : monthOf(now);
}

/** The month before / after "YYYY-MM". */
export function shiftMonth(month, by) {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + by, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

const num = (v) => (v == null ? 0 : Number(v));

/**
 * Per customer: total cost and by provider, calls without a price, calls
 * still pending, articles published, and the current subscription amount.
 * Plus shared costs (no customer) and totals per purpose.
 */
export async function costReport(month, db = getDb()) {
  const from = sql`(${`${month}-01`}::date)::timestamp AT TIME ZONE 'Europe/Warsaw'`;
  const to = sql`((${`${month}-01`}::date + interval '1 month')::timestamp) AT TIME ZONE 'Europe/Warsaw'`;
  const [customers, shared, purposes] = await Promise.all([
    db.execute(sql`
      SELECT c.id, c.name, u.email AS owner_email, a.has_access, a.reason,
             coalesce(sum(k.cost_usd), 0) AS total,
             coalesce(sum(k.cost_usd) FILTER (WHERE k.provider = 'anthropic'), 0) AS anthropic,
             coalesce(sum(k.cost_usd) FILTER (WHERE k.provider = 'dataforseo'), 0) AS dataforseo,
             coalesce(sum(k.cost_usd) FILTER (WHERE k.provider NOT IN ('anthropic', 'dataforseo')), 0)
               AS other,
             count(k.id)::int AS calls,
             count(k.id) FILTER (WHERE k.cost_usd IS NULL AND k.outcome <> 'pending')::int AS unpriced,
             count(k.id) FILTER (WHERE k.outcome = 'pending')::int AS pending,
             (SELECT count(*)::int FROM articles ar
               WHERE ar.customer_id = c.id AND ar.status = 'published' AND ar.origin = 'app'
                 AND ar.publish_at >= ${from} AND ar.publish_at < ${to}) AS published,
             (SELECT jsonb_build_object('amount', s.amount, 'currency', s.currency)
                FROM subscriptions s
               WHERE s.customer_id = c.id AND s.status IN ('active', 'trialing')
               ORDER BY s.updated_at DESC LIMIT 1) AS subscription
      FROM customers c
      JOIN customer_access a ON a.customer_id = c.id
      LEFT JOIN customer_members m ON m.customer_id = c.id AND m.role = 'owner'
      LEFT JOIN auth_users u ON u.id = m.user_id
      LEFT JOIN api_calls k ON k.customer_id = c.id
                           AND k.occurred_at >= ${from} AND k.occurred_at < ${to}
      WHERE c.status = 'active'
      GROUP BY c.id, c.name, u.email, a.has_access, a.reason
      ORDER BY total DESC, c.name
    `),
    db.execute(sql`
      SELECT cost_scope, coalesce(sum(cost_usd), 0) AS total, count(*)::int AS calls
      FROM api_calls
      WHERE customer_id IS NULL AND occurred_at >= ${from} AND occurred_at < ${to}
      GROUP BY cost_scope ORDER BY cost_scope
    `),
    db.execute(sql`
      SELECT provider, purpose, coalesce(sum(cost_usd), 0) AS total, count(*)::int AS calls,
             count(*) FILTER (WHERE outcome NOT IN ('ok', 'pending'))::int AS failed
      FROM api_calls
      WHERE occurred_at >= ${from} AND occurred_at < ${to}
      GROUP BY provider, purpose ORDER BY total DESC, provider, purpose
    `),
  ]);
  const rows = customers.rows.map((r) => ({
    ...r,
    total: num(r.total),
    anthropic: num(r.anthropic),
    dataforseo: num(r.dataforseo),
    other: num(r.other),
    perArticle: r.published ? num(r.total) / r.published : null,
  }));
  const sharedRows = shared.rows.map((r) => ({ ...r, total: num(r.total) }));
  const customerTotal = rows.reduce((a, r) => a + r.total, 0);
  const sharedTotal = sharedRows.reduce((a, r) => a + r.total, 0);
  return {
    month,
    customers: rows,
    shared: sharedRows,
    purposes: purposes.rows.map((r) => ({ ...r, total: num(r.total) })),
    totals: {
      customers: customerTotal,
      shared: sharedTotal,
      all: customerTotal + sharedTotal,
      unpriced: rows.reduce((a, r) => a + r.unpriced, 0),
      pending: rows.reduce((a, r) => a + r.pending, 0),
    },
  };
}

/**
 * Spend on Claude (Anthropic) and DataForSEO: today and this calendar month
 * (Warsaw time) and since the start, with call counts. All customers and
 * shared costs together; unpriced and pending calls count as calls, not cost.
 */
export async function usageTotals(db = getDb()) {
  const today = sql`date_trunc('day', now() AT TIME ZONE 'Europe/Warsaw') AT TIME ZONE 'Europe/Warsaw'`;
  const month = sql`date_trunc('month', now() AT TIME ZONE 'Europe/Warsaw') AT TIME ZONE 'Europe/Warsaw'`;
  const { rows } = await db.execute(sql`
    SELECT provider,
           coalesce(sum(cost_usd) FILTER (WHERE occurred_at >= ${today}), 0) AS today,
           count(*) FILTER (WHERE occurred_at >= ${today})::int AS today_calls,
           coalesce(sum(cost_usd) FILTER (WHERE occurred_at >= ${month}), 0) AS month,
           count(*) FILTER (WHERE occurred_at >= ${month})::int AS month_calls,
           coalesce(sum(cost_usd), 0) AS lifetime,
           count(*)::int AS lifetime_calls
    FROM api_calls
    WHERE provider IN ('anthropic', 'dataforseo')
    GROUP BY provider
  `);
  const empty = { today: 0, todayCalls: 0, month: 0, monthCalls: 0, lifetime: 0, lifetimeCalls: 0 };
  const out = { anthropic: { ...empty }, dataforseo: { ...empty } };
  for (const r of rows) {
    out[r.provider] = {
      today: num(r.today),
      todayCalls: r.today_calls,
      month: num(r.month),
      monthCalls: r.month_calls,
      lifetime: num(r.lifetime),
      lifetimeCalls: r.lifetime_calls,
    };
  }
  const sum = (k) => out.anthropic[k] + out.dataforseo[k];
  out.total = {
    today: sum("today"),
    todayCalls: sum("todayCalls"),
    month: sum("month"),
    monthCalls: sum("monthCalls"),
    lifetime: sum("lifetime"),
    lifetimeCalls: sum("lifetimeCalls"),
  };
  return out;
}
