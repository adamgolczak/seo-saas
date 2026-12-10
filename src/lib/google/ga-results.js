// GA4 read side (D176, L.1): the connection state and the article's
// "Statystyki" box. The Analityka pages read ga-analytics.js (L.2).
// Written by src/lib/google/ga.js.
import { and, eq, inArray } from "drizzle-orm";
import { getDb } from "../../db/index.js";
import { gaPageStats } from "../../db/schema/index.js";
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

const EMPTY = {
  views: 0,
  users: 0,
  engagementSeconds: 0,
  sessions: 0,
  keyEvents: 0,
  landingKeyEvents: 0,
};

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
  // Our articles have "ours" rows; a post taken over from WordPress isn't
  // ours (D158), its numbers come from the whole-site rows when it is among
  // the site's most viewed pages.
  const all = await db
    .select()
    .from(gaPageStats)
    .where(
      and(
        eq(gaPageStats.siteId, site.id),
        inArray(gaPageStats.scope, ["ours", "site"]),
        eq(gaPageStats.pagePath, key),
      ),
    );
  const ours = all.filter((r) => r.scope === "ours");
  const rows = ours.length ? ours : all.filter((r) => r.scope === "site");
  return {
    state: "ready",
    ...shape(rows),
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
