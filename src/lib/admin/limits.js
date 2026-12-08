// Admin "Limity" view (D58): each site's usage against every cap in
// src/lib/limits.js, and when a full cap frees up. Counting mirrors the
// checks in planning/runs.js, planning/calendar.js and planning/material.js
// (rolling windows, only after the newest admin reset).
import { sql } from "drizzle-orm";
import { getDb } from "../../db/index.js";
import { LIMITS, planLimits } from "../limits.js";

const DAY = 24 * 60 * 60 * 1000;

/**
 * One rolling-window cap. `times`: when each counted item happened. Items
 * older than the window or before `since` don't count. When full, it frees
 * up once the oldest counted item that keeps it full leaves the window.
 */
export function capState(times, cap, windowMs, { now = new Date(), since = null } = {}) {
  const start = Math.max(now.getTime() - windowMs, since ? new Date(since).getTime() : -Infinity);
  const counted = times
    .map((t) => new Date(t).getTime())
    .filter((t) => t > start)
    .sort((a, b) => a - b);
  const used = counted.length;
  const full = used >= cap;
  const freesAt = full ? new Date(counted[used - cap] + windowMs) : null;
  return { used, cap, full, freesAt };
}

/** Caps per site, for every non-archived site. */
export async function limitsReport({ now = new Date() } = {}, db = getDb()) {
  const { rows: siteRows } = await db.execute(sql`
    SELECT s.id, s.customer_id, s.url, s.home_url_key, c.name AS customer_name, s.timezone,
           (SELECT max(r.created_at) FROM plan_limit_resets r WHERE r.site_id = s.id) AS reset_at
    FROM sites s JOIN customers c ON c.id = s.customer_id
    WHERE s.archived_at IS NULL
    ORDER BY coalesce(s.home_url_key, s.url), s.created_at
  `);
  if (!siteRows.length) return [];
  const ids = siteRows.map((s) => s.id);
  const idList = sql.join(
    ids.map((id) => sql`${id}::uuid`),
    sql`, `,
  );
  const [runs, materials, articleCounts, revisions] = await Promise.all([
    db.execute(sql`
      SELECT site_id, mode, status, created_at FROM plan_runs
      WHERE site_id IN (${idList}) AND created_at > now() - interval '30 days'
    `),
    db.execute(sql`
      SELECT site_id, created_at FROM customer_materials
      WHERE site_id IN (${idList}) AND created_at > now() - interval '1 day'
    `),
    db.execute(sql`
      SELECT a.site_id, count(*)::int AS n FROM articles a JOIN sites s ON s.id = a.site_id
      WHERE a.site_id IN (${idList}) AND a.origin = 'app'
        AND a.status NOT IN ('failed', 'rejected_duplicate')
        AND date_trunc('month', a.publish_at AT TIME ZONE s.timezone)
          = date_trunc('month', now() AT TIME ZONE s.timezone)
      GROUP BY a.site_id
    `),
    db.execute(sql`
      SELECT q.site_id, q.used, q.allowed FROM revision_quota q JOIN sites s ON s.id = q.site_id
      WHERE q.site_id IN (${idList})
        AND q.period_month = date_trunc('month', now() AT TIME ZONE s.timezone)::date
    `),
  ]);
  const plans = new Map();
  for (const s of siteRows) {
    if (!plans.has(s.customer_id)) plans.set(s.customer_id, await planLimits(s.customer_id, db));
  }
  const of = (rows, siteId) => rows.filter((r) => r.site_id === siteId);
  return siteRows.map((s) => {
    const since = s.reset_at;
    const siteRuns = of(runs.rows, s.id);
    const times = (pred) => siteRuns.filter(pred).map((r) => r.created_at);
    const plan = (r) => r.mode === "plan" && r.status !== "no_fit";
    const empty = (r) => r.mode === "plan" && r.status === "no_fit";
    const opts = { now, since };
    const limits = plans.get(s.customer_id);
    const rev = of(revisions.rows, s.id)[0];
    return {
      id: s.id,
      url: s.home_url_key ?? s.url,
      customerName: s.customer_name,
      resetAt: s.reset_at,
      caps: {
        planDay: capState(times(plan), LIMITS.planRunsPerDay, DAY, opts),
        plan30d: capState(times(plan), LIMITS.planRunsPer30Days, 30 * DAY, opts),
        emptyDay: capState(times(empty), LIMITS.emptyPlanRunsPerDay, DAY, opts),
        empty30d: capState(times(empty), LIMITS.emptyPlanRunsPer30Days, 30 * DAY, opts),
        seedsDay: capState(
          times((r) => r.mode === "seeds"),
          LIMITS.seedsRunsPerDay,
          DAY,
          opts,
        ),
        ownTitlesDay: capState(
          times((r) => r.mode === "manual"),
          LIMITS.ownTitlesPerDay,
          DAY,
          opts,
        ),
        materialsDay: capState(
          of(materials.rows, s.id).map((r) => r.created_at),
          LIMITS.materialsPerDay,
          DAY,
          opts,
        ),
      },
      month: {
        articles: { used: of(articleCounts.rows, s.id)[0]?.n ?? 0, cap: limits.articlesPerMonth },
        revisions: {
          used: rev?.used ?? 0,
          cap: rev?.allowed ?? limits.revisionsPerSiteMonth,
        },
      },
    };
  });
}
