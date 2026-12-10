// Search Console sync (D172): the `gsc-sync` job, once right after the
// connection (imports up to 16 months) and then daily from the maintenance
// sweep. Idempotent: it fills the complete weeks still missing and
// refreshes the 28-day lists when Google has a newer day.
//
// Calls per run: one `date` query for the newest final day (and daily
// totals, at least the last 60 days, so the tiles' two 28-day periods come
// from it, D174), one `query` query per missing week (phrase count), and
// five for the lists (phrases and pages, this period and the one before,
// and each phrase's best page), plus one for the phrases of the 28 days
// before the subscription started (once per start date). An import is
// about 75 calls; a daily run 1 to 7. Quotas: 1,200 a minute per site and
// per user (developers.google.com/webmaster-tools/limits).
import { and, eq, lt, or, isNull, sql } from "drizzle-orm";
import { getDb } from "../../db/index.js";
import { googleConnections, gscLists, gscWeeks, sites } from "../../db/schema/index.js";
import { localDate } from "../planning/schedule.js";
import { subscriptionStart } from "../ranks/results.js";
import { sendJob } from "../../jobs/producer.js";
import { QUEUES } from "../../jobs/queues.js";
import { searchAnalytics } from "./client.js";
import { accessToken, getConnection } from "./connection.js";
import { urlPathKey } from "./analytics.js";
import { articlePaths } from "./ga.js";
import {
  GOOGLE_TZ,
  PAGE_ROWS,
  addDays,
  articleSearch,
  beforePeriod,
  completeWeeks,
  dateSpan,
  historyStart,
  listPeriods,
  mergeList,
  periodTotals,
  topPages,
  weeklyTotals,
} from "./weeks.js";

// At most this many pages of 25,000 rows when counting a week's phrases
// (Google keeps at most 50,000 rows a day).
const MAX_PAGES = 4;
const SYNC_EVERY_MS = 20 * 3600_000;
const SWEEP_LIMIT = 100;
// Daily totals reach back at least this far: both 28-day periods ending on
// the newest day Google has (2–3 days behind), with room to spare.
const DAILY_DAYS = 60;

/** Every row of a query, page by page (capped). */
async function allRows(token, property, request, m, opts) {
  const out = [];
  for (let page = 0; page < MAX_PAGES; page++) {
    const rows = await searchAnalytics(
      token,
      property,
      { ...request, rowLimit: PAGE_ROWS, startRow: page * PAGE_ROWS },
      m,
      opts,
    );
    out.push(...rows);
    if (rows.length < PAGE_ROWS) break;
  }
  return out;
}

/** Our articles' rows of the 28-day lists (articleSearch), by path key. */
async function ourPages(siteId, lists, db) {
  const [site] = await db.select().from(sites).where(eq(sites.id, siteId));
  if (!site) return {};
  const { paths } = await articlePaths(site, db);
  const ours = new Set(paths.map((p) => p.pathKey));
  return articleSearch(lists, (url) => {
    const key = url ? urlPathKey(url) : null;
    return key && ours.has(key) ? key : null;
  });
}

/** `gsc-sync` job for one site. */
export async function syncSite(siteId, { pgbossJobId, db = getDb(), now = new Date(), opts } = {}) {
  const conn = await getConnection(siteId, db);
  if (!conn || conn.status !== "connected" || !conn.property) return { outcome: "not_connected" };
  const token = await accessToken(conn, { pgbossJobId, db, opts });
  const m = { customerId: conn.customerId, siteId, pgbossJobId };
  const property = conn.property;
  const today = localDate(now, GOOGLE_TZ);

  const have = await db
    .select({ weekStart: gscWeeks.weekStart })
    .from(gscWeeks)
    .where(eq(gscWeeks.siteId, siteId));
  const stored = new Set(have.map((r) => String(r.weekStart)));
  // Once something is stored, older weeks stay out: they were before the
  // first day with data.
  const earliest = [...stored].sort()[0] ?? null;
  const from = earliest ?? historyStart(today);

  // Daily totals from the oldest missing week (or the last 60 days): gives
  // the newest final day, the weeks' numbers and the tiles' totals in one
  // call.
  const allWeeks = completeWeeks(from, addDays(today, -1));
  const firstMissing = allWeeks.find((w) => !stored.has(w));
  const recent = addDays(today, -DAILY_DAYS);
  const start = firstMissing && firstMissing < recent ? firstMissing : recent;
  const daily = await searchAnalytics(
    token,
    property,
    { startDate: start, endDate: today, dimensions: ["date"], type: "web", rowLimit: PAGE_ROWS },
    m,
    opts,
  );
  const span = dateSpan(daily);
  const lastDate = span.last ?? (conn.dataThrough ? String(conn.dataThrough) : null);
  if (!lastDate) {
    // A new property: Google needs a few days before the first numbers.
    await db
      .update(googleConnections)
      .set({ syncedAt: now, syncError: null })
      .where(eq(googleConnections.id, conn.id));
    return { outcome: "no_data_yet" };
  }

  // Weeks before the first day with data aren't "zero", they're unknown.
  const firstData = stored.size ? null : span.first;
  const missing = completeWeeks(from, lastDate).filter(
    (w) => !stored.has(w) && w >= start && (!firstData || w >= firstData),
  );
  const weeks = weeklyTotals(daily, missing);
  for (const w of weeks) {
    let queries = 0;
    if (w.impressions > 0) {
      const rows = await allRows(
        token,
        property,
        {
          startDate: w.weekStart,
          endDate: addDays(w.weekStart, 6),
          dimensions: ["query"],
          type: "web",
        },
        m,
        opts,
      );
      queries = rows.length;
    }
    await db
      .insert(gscWeeks)
      .values({ siteId, ...w, position: w.position == null ? null : String(w.position), queries })
      .onConflictDoNothing();
  }

  // The 28-day lists and the tiles' totals, when Google has a newer day
  // than the stored lists (or the subscription start moved).
  const [list] = await db
    .select({ periodEnd: gscLists.periodEnd, totals: gscLists.totals })
    .from(gscLists)
    .where(eq(gscLists.siteId, siteId));
  const started = await subscriptionStart(conn.customerId, db);
  const startDate = started ? localDate(new Date(started), GOOGLE_TZ) : null;
  // `before.pending`: the 28 days before the start reach past the newest
  // day Google has (a start in the last few days); counted once they don't.
  const storedBefore = list?.totals?.before ?? null;
  const beforeStale =
    startDate != null &&
    (storedBefore?.startDate !== startDate ||
      (storedBefore.pending === true && beforePeriod(startDate).endDate <= lastDate));
  let lists = false;
  if (!list || String(list.periodEnd) < lastDate || !list.totals || beforeStale) {
    const { current, previous } = listPeriods(lastDate);
    const q = (period, dims) =>
      allRows(token, property, { ...period, dimensions: dims, type: "web" }, m, opts);
    // Search Console has data from the first stored week on (a day or a few
    // earlier); a period that starts before that would compare with zeros.
    const firstWeek = [...stored, ...weeks.map((w) => w.weekStart)].sort()[0] ?? null;
    const known = (period) => firstWeek != null && firstWeek <= period.startDate;
    const [qNow, qPrev, pNow, pPrev, qpNow] = [
      await q(current, ["query"]),
      await q(previous, ["query"]),
      await q(current, ["page"]),
      await q(previous, ["page"]),
      await q(current, ["query", "page"]),
    ];
    let before = startDate ? storedBefore : null;
    if (beforeStale) {
      const period = beforePeriod(startDate);
      before =
        period.endDate > lastDate
          ? { startDate, queries: null, pending: true }
          : known(period)
            ? { startDate, queries: (await q(period, ["query"])).length }
            : { startDate, queries: null };
    }
    const values = {
      periodStart: current.startDate,
      periodEnd: current.endDate,
      totals: {
        current: { ...periodTotals(daily, current), queries: qNow.length },
        previous: known(previous)
          ? { ...periodTotals(daily, previous), queries: qPrev.length }
          : null,
        before,
      },
      queries: mergeList("query", qNow, qPrev, undefined, topPages(qpNow)),
      queryCount: qNow.length,
      pages: mergeList("page", pNow, pPrev),
      pageCount: pNow.length,
      articlePages: await ourPages(
        siteId,
        { pages: pNow, prevPages: pPrev, queryPages: qpNow },
        db,
      ),
      fetchedAt: now,
    };
    await db
      .insert(gscLists)
      .values({ siteId, ...values })
      .onConflictDoUpdate({ target: gscLists.siteId, set: values });
    lists = true;
  }

  await db
    .update(googleConnections)
    .set({ dataThrough: lastDate, syncedAt: now, syncError: null })
    .where(eq(googleConnections.id, conn.id));
  return { outcome: "synced", weeks: weeks.length, lists, dataThrough: lastDate };
}

/** The job gave up: keep the reason (shown in Połączenia → Google). */
export async function failSync(siteId, message, db = getDb()) {
  await db
    .update(googleConnections)
    .set({ syncError: String(message).slice(0, 500), syncedAt: new Date() })
    .where(eq(googleConnections.siteId, siteId));
}

/**
 * Maintenance sweep: connected sites not synced for 20 hours get a sync;
 * connections stuck in `locating` get another try.
 */
export async function queueDueGoogleWork({
  db = getDb(),
  now = new Date(),
  send = (queue, siteId) => sendJob(queue, { siteId }, { singletonKey: siteId }),
} = {}) {
  const due = new Date(now.getTime() - SYNC_EVERY_MS);
  const rows = await db
    .select({ siteId: googleConnections.siteId, status: googleConnections.status })
    .from(googleConnections)
    .where(
      or(
        and(
          eq(googleConnections.status, "connected"),
          or(isNull(googleConnections.syncedAt), lt(googleConnections.syncedAt, due)),
        ),
        and(eq(googleConnections.status, "locating"), lt(googleConnections.updatedAt, due)),
      ),
    )
    .orderBy(sql`${googleConnections.syncedAt} NULLS FIRST`)
    .limit(SWEEP_LIMIT);
  for (const r of rows) {
    await send(r.status === "connected" ? QUEUES.GSC_SYNC : QUEUES.GOOGLE_CONNECT, r.siteId);
  }
  return rows.length;
}
