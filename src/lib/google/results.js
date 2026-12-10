// Search Console, read side (D169, D172): what Wyniki, Przegląd and the
// monthly e-mail show for a connected site. Stored data only, no Google
// calls. The tiles compare the last 28 days with the 28 before (D174);
// "przed startem" is the average week of the 13 weeks before the
// subscription started, times 4 (when Search Console has them), and for
// phrases the count of the 28 days before the start.
import { and, asc, eq, isNotNull } from "drizzle-orm";
import { getDb } from "../../db/index.js";
import { articles, gscLists, gscWeeks } from "../../db/schema/index.js";
import { subscriptionStart } from "../ranks/results.js";
import { publicKey, toPublicUrl } from "../site-address.js";
import { localDate } from "../planning/schedule.js";
import { getConnection } from "./connection.js";
import { GOOGLE_TZ, addDays } from "./weeks.js";

export const BEFORE_WEEKS = 13;
export const METRICS = ["impressions", "queries", "clicks", "position"];
const NEAR_FIRST_PAGE = { from: 10.5, to: 20.5, rows: 8 };
// D173: how many of them the keyword planner gets.
export const PLANNER_NEAR_ROWS = 15;

/** "https://www.Firma.pl/blog/a/" → "firma.pl/blog/a" for comparing addresses. */
export function urlKey(url) {
  try {
    const u = new URL(url);
    const path = decodeURI(u.pathname).replace(/\/+$/, "");
    return `${u.hostname.toLowerCase().replace(/^www\./, "")}${path}`;
  } catch {
    return null;
  }
}

const num = (v) => (v == null ? null : Number(v));

export const PERIOD_WEEKS = 4;

/**
 * Average of the weeks' metric (position weighted by impressions), times
 * `scale` (4 = a 28-day period; never for position).
 */
export function averageWeek(weeks, metric, scale = 1) {
  if (!weeks.length) return null;
  if (metric === "position") {
    let imp = 0;
    let sum = 0;
    for (const w of weeks) {
      if (w.position == null || !w.impressions) continue;
      imp += w.impressions;
      sum += w.position * w.impressions;
    }
    return imp ? Math.round((sum / imp) * 10) / 10 : null;
  }
  const vals = weeks.map((w) => w[metric]).filter((v) => v != null);
  return vals.length ? Math.round((vals.reduce((a, b) => a + b, 0) / vals.length) * scale) : null;
}

/**
 * Up to 13 weeks that ended before the start, or none while the last
 * complete week is itself still before the start (the first days after
 * connecting): "before" against "now" would compare two pre-start weeks.
 */
export function beforeWeeks(weeks, startDate) {
  const last = weeks.at(-1);
  if (!startDate || !last || addDays(last.weekStart, 6) < startDate) return [];
  return weeks.filter((w) => addDays(w.weekStart, 6) < startDate).slice(-BEFORE_WEEKS);
}

/**
 * The four tiles (D174): `{ metric, now, prev, before }` for the last 28
 * days, the 28 before, and the 28 days before the start: impressions and
 * clicks the average week ×4, position the average week, phrases the
 * stored count. `weeks` ascending; `startDate` "YYYY-MM-DD" (Google's
 * dates); `totals` from gsc_lists (null until the first sync with them).
 */
export function kpis(weeks, startDate, totals) {
  const before = beforeWeeks(weeks, startDate);
  const beforeQueries =
    before.length && totals?.before?.startDate === startDate
      ? (totals.before.queries ?? null)
      : null;
  return METRICS.map((metric) => ({
    metric,
    now: totals?.current?.[metric] ?? null,
    prev: totals?.previous?.[metric] ?? null,
    before:
      metric === "queries"
        ? beforeQueries
        : averageWeek(before, metric, metric === "position" ? 1 : PERIOD_WEEKS),
  }));
}

/** Phrases at positions 11–20, the most seen first. */
export function nearFirstPage(queries) {
  return (queries ?? [])
    .filter((q) => q.position > NEAR_FIRST_PAGE.from && q.position <= NEAR_FIRST_PAGE.to)
    .sort((a, b) => b.impressions - a.impressions)
    .slice(0, NEAR_FIRST_PAGE.rows);
}

/**
 * D173, the keyword planner's `near_first_page`: phrases at positions 11–20
 * whose page Google names, on the site's own public address, the most seen
 * first. `page` is the site's own URL for it when `pages` (sitePages) has
 * the same address, else Google's. Pure.
 */
export function plannerNearPhrases(queries, site, pages = []) {
  const key = publicKey(site);
  if (!key) return [];
  const own = new Map(pages.map((p) => [urlKey(p.url), p.url]));
  return (queries ?? [])
    .filter((q) => q.page && q.position > NEAR_FIRST_PAGE.from && q.position <= NEAR_FIRST_PAGE.to)
    .map((q) => ({ q, k: urlKey(q.page) }))
    .filter(({ k }) => k && (k.toLowerCase() === key || k.toLowerCase().startsWith(`${key}/`)))
    .sort((a, b) => b.q.impressions - a.q.impressions)
    .slice(0, PLANNER_NEAR_ROWS)
    .map(({ q, k }) => ({
      query: q.query,
      position: q.position,
      impressions: q.impressions,
      page: own.get(k) ?? q.page,
    }));
}

/** plannerNearPhrases for a site connected to Search Console, else []. */
export async function nearPhrasesInput(site, pages, db = getDb()) {
  const conn = await getConnection(site.id, db);
  if (!conn || conn.status !== "connected") return [];
  const [list] = await db
    .select({ queries: gscLists.queries })
    .from(gscLists)
    .where(eq(gscLists.siteId, site.id));
  return plannerNearPhrases(list?.queries, site, pages);
}

/** Public addresses of the site's published articles (keys of urlKey). */
async function ourArticleKeys(site, db) {
  const rows = await db
    .select({ url: articles.wpPermalink })
    .from(articles)
    .where(
      and(
        eq(articles.siteId, site.id),
        eq(articles.status, "published"),
        // A post taken over from WordPress isn't ours (D158).
        eq(articles.origin, "app"),
        isNotNull(articles.wpPermalink),
      ),
    );
  return new Set(rows.map((r) => urlKey(toPublicUrl(site, r.url))).filter(Boolean));
}

/**
 * Everything Wyniki shows from Search Console, or `{ conn }` alone when
 * the site isn't connected (the page then shows the DataForSEO part).
 */
export async function googleResults(site, db = getDb()) {
  const conn = await getConnection(site.id, db);
  if (!conn || conn.status !== "connected") return { conn, connected: false };
  const [weekRows, [list], start, ours] = await Promise.all([
    db.select().from(gscWeeks).where(eq(gscWeeks.siteId, site.id)).orderBy(asc(gscWeeks.weekStart)),
    db.select().from(gscLists).where(eq(gscLists.siteId, site.id)),
    subscriptionStart(site.customerId, db),
    ourArticleKeys(site, db),
  ]);
  const weeks = weekRows.map((w) => ({
    weekStart: String(w.weekStart),
    clicks: w.clicks,
    impressions: w.impressions,
    position: num(w.position),
    queries: w.queries,
  }));
  const startDate = start ? localDate(new Date(start), GOOGLE_TZ) : null;
  const mark = (url) => ours.has(urlKey(url));
  const queries = (list?.queries ?? []).map((q) => ({ ...q, ours: q.page ? mark(q.page) : false }));
  const pages = (list?.pages ?? []).map((p) => ({ ...p, ours: mark(p.page) }));
  return {
    conn,
    connected: true,
    start,
    startDate,
    weeks,
    kpis: kpis(weeks, startDate, list?.totals ?? null),
    hasBefore: beforeWeeks(weeks, startDate).length > 0,
    list: list
      ? {
          periodStart: String(list.periodStart),
          periodEnd: String(list.periodEnd),
          queryCount: list.queryCount,
          pageCount: list.pageCount,
        }
      : null,
    queries,
    pages,
    ourPages: pages.filter((p) => p.ours),
    near: nearFirstPage(queries),
    // Collecting: connected, but Google has no complete week yet (a new
    // property, D170) or the first sync hasn't run.
    collecting: weeks.length === 0,
  };
}

/** The numbers on Przegląd and in the monthly e-mail, or null. */
export async function googleSummary(site, db = getDb()) {
  const r = await googleResults(site, db);
  if (!r.connected || r.collecting) return r.connected ? { collecting: true } : null;
  return {
    collecting: false,
    period: r.list ? { start: r.list.periodStart, end: r.list.periodEnd } : null,
    kpis: r.kpis,
    hasBefore: r.hasBefore,
    startDate: r.startDate,
  };
}

/**
 * The monthly e-mail's Search Console numbers (D146, D172): impressions
 * and clicks of the last 4 complete weeks against the 4 before, and the
 * phrases the site showed for in the last week against the average week
 * before the start. Pure; `weeks` ascending.
 */
export function monthlyNumbers(weeks, startDate) {
  if (!weeks.length) return null;
  const sum = (rows, m) => rows.reduce((a, w) => a + (w[m] ?? 0), 0);
  const last4 = weeks.slice(-4);
  const prev4 = weeks.length >= 8 ? weeks.slice(-8, -4) : null;
  const before = beforeWeeks(weeks, startDate);
  return {
    impressions: { now: sum(last4, "impressions"), prev: prev4 ? sum(prev4, "impressions") : null },
    clicks: { now: sum(last4, "clicks"), prev: prev4 ? sum(prev4, "clicks") : null },
    queries: { now: weeks.at(-1).queries ?? 0, before: averageWeek(before, "queries") },
  };
}

/** monthlyNumbers for a connected site, or null (e-mail and admin use). */
export async function monthlyGoogle(siteId, customerId, db = getDb()) {
  const conn = await getConnection(siteId, db);
  if (!conn || conn.status !== "connected") return null;
  const [rows, start] = await Promise.all([
    db.select().from(gscWeeks).where(eq(gscWeeks.siteId, siteId)).orderBy(asc(gscWeeks.weekStart)),
    subscriptionStart(customerId, db),
  ]);
  const weeks = rows.map((w) => ({
    weekStart: String(w.weekStart),
    clicks: w.clicks,
    impressions: w.impressions,
    queries: w.queries,
  }));
  return monthlyNumbers(weeks, start ? localDate(new Date(start), GOOGLE_TZ) : null);
}
