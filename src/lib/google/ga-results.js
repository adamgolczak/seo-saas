// GA4 read side (D176, L.1): the article's "Statystyki" box and the
// ranking of our articles in Artykuły. Written by src/lib/google/ga.js.
import { and, eq, inArray, isNotNull } from "drizzle-orm";
import { getDb } from "../../db/index.js";
import { articles, articleVersions, gaPageStats } from "../../db/schema/index.js";
import { toPublicUrl } from "../site-address.js";
import { channelSplit, urlPathKey } from "./analytics.js";
import { gaAllowed, getGaConnection } from "./ga.js";

/**
 * What the panel can show for GA4 on this site:
 * `locked` (the plan has no GA4; none does since D179), `none` (not connected, or disconnected),
 * `setup` (connecting, choosing, failed, reconnect), `syncing` (connected,
 * no numbers yet) or `ready`.
 */
export async function gaState(site, db = getDb()) {
  if (!(await gaAllowed(site.customerId, db))) return { state: "locked", conn: null };
  const conn = await getGaConnection(site.id, db);
  if (!conn || conn.status === "disconnected") return { state: "none", conn: null };
  if (conn.status !== "connected") return { state: "setup", conn };
  return { state: conn.syncedAt && conn.totals ? "ready" : "syncing", conn };
}

const EMPTY = { views: 0, users: 0, engagementSeconds: 0, sessions: 0, keyEvents: 0 };

/** Average engagement time per user, in seconds (GA4's own definition). */
export const perUser = (s) => (s?.users ? Math.round(s.engagementSeconds / s.users) : 0);

function shape(rows) {
  const by = Object.fromEntries(rows.map((r) => [r.period, r]));
  const pick = (p) => (by[p] ? { ...EMPTY, ...by[p] } : null);
  const last28 = pick("last28") ?? { ...EMPTY };
  const since = pick("since");
  return {
    last28: { ...last28, perUser: perUser(last28), split: channelSplit(last28.channels) },
    prev28: pick("prev28"),
    since: since ? { ...since, split: channelSplit(since.channels) } : null,
  };
}

/** The "Statystyki" box of one published article, or `{ state }` without numbers. */
export async function articleGaStats(site, article, db = getDb()) {
  const { state, conn } = await gaState(site, db);
  if (state !== "ready") return { state, status: conn?.status ?? null };
  const key =
    article.status === "published" && article.wpPermalink
      ? urlPathKey(toPublicUrl(site, article.wpPermalink))
      : null;
  if (!key) return { state: "unpublished" };
  const rows = await db
    .select()
    .from(gaPageStats)
    .where(and(eq(gaPageStats.siteId, site.id), eq(gaPageStats.pagePath, key)));
  return {
    state: "ready",
    ...shape(rows),
    keyEventsUsed: (conn.totals?.last28?.keyEvents ?? 0) + (conn.totals?.since?.keyEvents ?? 0) > 0,
    sinceDate: conn.sinceDate ? String(conn.sinceDate) : null,
    dataThrough: conn.dataThrough ? String(conn.dataThrough) : null,
  };
}

/**
 * Every published article of ours with its numbers, most views in the last
 * 28 days first: `{ state, rows: [{ id, title, url, last28, prev28, since }],
 * totals, keyEventsUsed, dataThrough }`.
 */
export async function gaRanking(site, db = getDb()) {
  const { state, conn } = await gaState(site, db);
  if (state !== "ready") return { state, status: conn?.status ?? null, rows: [] };
  const list = await db
    .select({
      id: articles.id,
      wpPermalink: articles.wpPermalink,
      publishAt: articles.publishAt,
      title: articleVersions.title,
    })
    .from(articles)
    .leftJoin(articleVersions, eq(articleVersions.id, articles.publishedVersionId))
    .where(
      and(
        eq(articles.siteId, site.id),
        eq(articles.status, "published"),
        isNotNull(articles.wpPermalink),
      ),
    );
  const withKey = list
    .map((a) => {
      const url = toPublicUrl(site, a.wpPermalink);
      return { ...a, url, key: urlPathKey(url) };
    })
    .filter((a) => a.key);
  const stats = withKey.length
    ? await db
        .select()
        .from(gaPageStats)
        .where(
          and(
            eq(gaPageStats.siteId, site.id),
            inArray(
              gaPageStats.pagePath,
              withKey.map((a) => a.key),
            ),
          ),
        )
    : [];
  const byPath = new Map();
  for (const s of stats) byPath.set(s.pagePath, [...(byPath.get(s.pagePath) ?? []), s]);
  const rows = withKey
    .map((a) => ({
      id: a.id,
      title: a.title ?? a.url,
      url: a.url,
      publishAt: a.publishAt,
      ...shape(byPath.get(a.key) ?? []),
    }))
    .sort(
      (x, y) => y.last28.views - x.last28.views || (y.since?.views ?? 0) - (x.since?.views ?? 0),
    );
  const ours = rows.reduce((n, r) => n + r.last28.views, 0);
  return {
    state: "ready",
    rows,
    totals: conn.totals,
    oursShare: conn.totals?.last28?.views ? ours / conn.totals.last28.views : null,
    keyEventsUsed: (conn.totals?.last28?.keyEvents ?? 0) + (conn.totals?.since?.keyEvents ?? 0) > 0,
    sinceDate: conn.sinceDate ? String(conn.sinceDate) : null,
    dataThrough: conn.dataThrough ? String(conn.dataThrough) : null,
  };
}

/** "2 min 05 s" / "45 s". */
export function duration(seconds) {
  const s = Math.max(0, Math.round(seconds ?? 0));
  if (s < 60) return `${s} s`;
  return `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, "0")} s`;
}

/** Change against the previous 28 days, in percent (null when there's nothing to compare). */
export function change(now, before) {
  if (before == null || before <= 0) return null;
  return Math.round(((now - before) / before) * 100);
}
