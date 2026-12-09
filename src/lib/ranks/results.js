// Progress reporting, read side (D165, step 17a): what Wyniki and Przegląd
// show. Stored data only, no API call.
import { and, asc, eq, inArray, isNotNull, min, sql } from "drizzle-orm";
import { getDb } from "../../db/index.js";
import { customers, rankChecks, rankSnapshots, subscriptions } from "../../db/schema/index.js";

// Weeks drawn in the chart (about half a year).
const CHART_CHECKS = 26;

/**
 * Change of a position between two measurements, for the phrase table:
 * `{ kind, places }` with kind `up` | `down` | `same` | `new` (entered the
 * top 30) | `lost` (left it) | `none` (outside both times or not measured).
 * Positions: number or null (= outside the checked depth).
 */
export function positionChange(before, now, { measuredBefore = true } = {}) {
  if (!measuredBefore) return { kind: "none", places: 0 };
  if (before == null && now == null) return { kind: "none", places: 0 };
  if (before == null) return { kind: "new", places: 0 };
  if (now == null) return { kind: "lost", places: 0 };
  const places = before - now;
  return { kind: places > 0 ? "up" : places < 0 ? "down" : "same", places: Math.abs(places) };
}

/** Counts of one check's positions: `{ total, top3, top10, top30 }`. */
export function checkCounts(positions) {
  const found = positions.filter((p) => p != null);
  return {
    total: positions.length,
    top3: found.filter((p) => p <= 3).length,
    top10: found.filter((p) => p <= 10).length,
    top30: found.length,
  };
}

/**
 * When the customer's subscription started: the first paid subscription,
 * else the account's creation (complimentary and trial accounts).
 */
export async function subscriptionStart(customerId, db = getDb()) {
  const [sub] = await db
    .select({ at: min(subscriptions.startedAt) })
    .from(subscriptions)
    .where(and(eq(subscriptions.customerId, customerId), isNotNull(subscriptions.startedAt)));
  if (sub?.at) return new Date(sub.at);
  const [c] = await db
    .select({ at: customers.createdAt })
    .from(customers)
    .where(eq(customers.id, customerId));
  return c?.at ?? null;
}

async function doneSnapshots(siteId, db) {
  return db
    .select()
    .from(rankSnapshots)
    .where(and(eq(rankSnapshots.siteId, siteId), eq(rankSnapshots.status, "done")))
    .orderBy(asc(rankSnapshots.createdAt));
}

async function checkSeries(siteId, db) {
  // The first check (the start) plus the newest CHART_CHECKS.
  const { rows } = await db.execute(sql`
    WITH done AS (
      SELECT id, kind, created_at, location_code, depth,
             row_number() OVER (ORDER BY created_at DESC) AS rn,
             row_number() OVER (ORDER BY created_at ASC) AS first_rn
      FROM rank_checks WHERE site_id = ${siteId} AND status = 'done'
    )
    SELECT d.id, d.kind, d.created_at, d.location_code, d.depth,
           count(p.id) FILTER (WHERE p.status = 'done') AS total,
           count(p.id) FILTER (WHERE p.position <= 3) AS top3,
           count(p.id) FILTER (WHERE p.position <= 10) AS top10,
           count(p.id) FILTER (WHERE p.position IS NOT NULL) AS top30
    FROM done d LEFT JOIN rank_positions p ON p.check_id = d.id
    WHERE d.rn <= ${CHART_CHECKS} OR d.first_rn = 1
    GROUP BY d.id, d.kind, d.created_at, d.location_code, d.depth
    ORDER BY d.created_at ASC
  `);
  return rows.map((r) => ({
    id: r.id,
    kind: r.kind,
    at: new Date(r.created_at),
    locationCode: r.location_code,
    depth: r.depth,
    total: Number(r.total),
    top3: Number(r.top3),
    top10: Number(r.top10),
    top30: Number(r.top30),
  }));
}

/** Phrases of one check with their first and previous measured positions. */
async function phraseRows(siteId, check, db) {
  const { rows } = await db.execute(sql`
    SELECT p.keyword, p.query_key, p.source, p.search_volume, p.position, p.url,
      (SELECT json_build_object('position', p2.position, 'at', c2.created_at)
         FROM rank_positions p2 JOIN rank_checks c2 ON c2.id = p2.check_id
         WHERE p2.site_id = p.site_id AND p2.query_key = p.query_key
           AND p2.status = 'done' AND c2.status = 'done'
         ORDER BY c2.created_at ASC LIMIT 1) AS first,
      (SELECT json_build_object('position', p2.position, 'at', c2.created_at)
         FROM rank_positions p2 JOIN rank_checks c2 ON c2.id = p2.check_id
         WHERE p2.site_id = p.site_id AND p2.query_key = p.query_key
           AND p2.status = 'done' AND c2.status = 'done'
           AND c2.created_at < ${check.at.toISOString()}::timestamptz
         ORDER BY c2.created_at DESC LIMIT 1) AS previous
    FROM rank_positions p
    WHERE p.check_id = ${check.id} AND p.status = 'done'
  `);
  return rows
    .map((r) => {
      const firstIsNow = !r.first || new Date(r.first.at).getTime() === check.at.getTime();
      return {
        keyword: r.keyword,
        queryKey: r.query_key,
        source: r.source,
        searchVolume: r.search_volume,
        position: r.position,
        url: r.url,
        sinceStart: positionChange(r.first?.position ?? null, r.position, {
          measuredBefore: !firstIsNow,
        }),
        sinceLast: positionChange(r.previous?.position ?? null, r.position, {
          measuredBefore: Boolean(r.previous),
        }),
      };
    })
    .sort(
      (a, b) =>
        (a.position ?? 999) - (b.position ?? 999) || (b.searchVolume ?? 0) - (a.searchVolume ?? 0),
    );
}

/** Is a first (or the next) measurement running now? */
async function busy(siteId, db) {
  const [snap] = await db
    .select({ id: rankSnapshots.id })
    .from(rankSnapshots)
    .where(and(eq(rankSnapshots.siteId, siteId), eq(rankSnapshots.status, "pending")))
    .limit(1);
  if (snap) return true;
  const [chk] = await db
    .select({ id: rankChecks.id })
    .from(rankChecks)
    .where(and(eq(rankChecks.siteId, siteId), inArray(rankChecks.status, ["posting", "queued"])))
    .limit(1);
  return Boolean(chk);
}

/** Everything Wyniki shows for one site. */
export async function getResults(site, db = getDb()) {
  const [snapshots, checks, start, running] = await Promise.all([
    doneSnapshots(site.id, db),
    checkSeries(site.id, db),
    subscriptionStart(site.customerId, db),
    busy(site.id, db),
  ]);
  const latestCheck = checks.at(-1) ?? null;
  const phrases = latestCheck ? await phraseRows(site.id, latestCheck, db) : [];
  const baseline = snapshots[0] ?? null;
  const latest = snapshots.at(-1) ?? null;
  return {
    start,
    running,
    baseline,
    latest,
    snapshots: snapshots.map((s) => ({
      at: s.createdAt,
      totalCount: s.totalCount,
      top10: s.top10,
    })),
    checks,
    firstCheck: checks[0] ?? null,
    latestCheck,
    phrases,
    // Phrases the site already shows for (newest snapshot), best first.
    shows: (latest?.items ?? []).slice(0, 20),
    empty: !latest && !latestCheck,
  };
}

/** The few numbers on Przegląd (null until the first measurement). */
export async function overviewResults(site, db = getDb()) {
  const [snapshots, checks] = await Promise.all([
    db
      .select({
        at: rankSnapshots.createdAt,
        totalCount: rankSnapshots.totalCount,
        top10: rankSnapshots.top10,
      })
      .from(rankSnapshots)
      .where(and(eq(rankSnapshots.siteId, site.id), eq(rankSnapshots.status, "done")))
      .orderBy(asc(rankSnapshots.createdAt)),
    checkSeries(site.id, db),
  ]);
  if (!snapshots.length && !checks.length) return null;
  return {
    baseline: snapshots[0] ?? null,
    latest: snapshots.at(-1) ?? null,
    firstCheck: checks[0] ?? null,
    latestCheck: checks.at(-1) ?? null,
  };
}
