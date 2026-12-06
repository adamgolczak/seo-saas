// Same search intent = same Google results (D64). Before new planner topics
// reach the calendar, each one's organic top 10 is compared with the top 10
// of every live article on the site (planned, in reserve or written):
//
//   same_intent  SAME_INTENT_SHARED or more shared result URLs: one article
//                would answer both, so a second one would compete with the
//                first (cannibalisation). Planner topics are dropped.
//   covered      the site's own page is already in the top 10 for it.
//
// A customer's own title is never dropped (D17): it gets a warning instead.
// SERPs are bought once per site, query and market (`serp_snapshots`) and
// reused however old: the writer's research (M5) decides freshness itself.
import { and, eq, inArray } from "drizzle-orm";
import { calendarItems, serpSnapshots } from "../../db/schema/index.js";
import { serpForKeyword } from "../dataforseo/research.js";
import { fold, queryKey } from "../gates.js";

export const SAME_INTENT_SHARED = 4; // of the organic top 10
const FETCH_CONCURRENCY = 5;
const GOTO = /^https?:\/\/(www\.)?google\.[a-z.]+\/goto\b/i;

/** host + path (+ query) for comparing result URLs; null for unresolved goto links. */
export function normalizeUrl(u) {
  if (typeof u !== "string" || GOTO.test(u)) return null;
  try {
    const x = new URL(u);
    const host = x.hostname.toLowerCase().replace(/^www\./, "");
    return host + x.pathname.replace(/\/+$/, "") + x.search;
  } catch {
    return null;
  }
}

export function hostOf(u) {
  try {
    return new URL(u).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return null;
  }
}

/** Number of result URLs two top-10 lists share. */
export function sharedUrls(a, b) {
  const set = new Set((a ?? []).map((t) => normalizeUrl(t?.url)).filter(Boolean));
  const other = new Set((b ?? []).map((t) => normalizeUrl(t?.url)).filter(Boolean));
  let n = 0;
  for (const u of other) if (set.has(u)) n += 1;
  return n;
}

/** The site's own result URL in a top 10, or null. */
export function ownResult(top, siteUrl) {
  const host = hostOf(siteUrl);
  if (!host) return null;
  return (top ?? []).find((t) => !GOTO.test(t?.url ?? "") && hostOf(t?.url) === host)?.url ?? null;
}

/**
 * Pure decision. `jobs` in priority order: [{ keyword, top }]; `others`:
 * live articles [{ keyword, title, top }]. A job is compared with the
 * others and with the jobs kept before it. Returns Map(fold(keyword) ->
 * { code: "covered", url } | { code: "same_intent", title, keyword, shared }).
 */
export function intentClashes(jobs, others, siteUrl) {
  const out = new Map();
  const kept = [];
  for (const job of jobs) {
    const own = ownResult(job.top, siteUrl);
    let clash = own ? { code: "covered", url: own } : null;
    for (const o of [...others, ...kept]) {
      if (clash) break;
      const shared = sharedUrls(job.top, o.top);
      if (shared >= SAME_INTENT_SHARED) {
        clash = { code: "same_intent", title: o.title ?? o.keyword, keyword: o.keyword, shared };
      }
    }
    if (clash) out.set(fold(job.keyword), clash);
    else kept.push({ keyword: job.keyword, title: job.title ?? null, top: job.top });
  }
  return out;
}

/**
 * The stored top 10 for a query, bought (and stored) when missing, or when
 * older than `maxAgeMs` (the writer's research wants a recent one; the
 * same-intent check takes any age).
 */
export async function snapshotFor(
  db,
  { site, keyword, market, meta, serp, maxAgeMs = null, now = Date.now() },
) {
  const key = queryKey(keyword);
  const where = and(
    eq(serpSnapshots.siteId, site.id),
    eq(serpSnapshots.queryKey, key),
    eq(serpSnapshots.locationCode, market.serpLocationCode),
    eq(serpSnapshots.languageCode, market.languageCode),
  );
  const [hit] = await db.select().from(serpSnapshots).where(where);
  if (hit && (maxAgeMs == null || now - new Date(hit.fetchedAt).getTime() <= maxAgeMs)) return hit;
  const res = await serp({ keyword, market, meta });
  const values = {
    siteId: site.id,
    queryKey: key,
    keyword,
    locationCode: market.serpLocationCode,
    languageCode: market.languageCode,
    top: res.top ?? [],
    paa: res.paa ?? [],
  };
  const [row] = await db
    .insert(serpSnapshots)
    .values(values)
    .onConflictDoUpdate({
      target: [
        serpSnapshots.siteId,
        serpSnapshots.queryKey,
        serpSnapshots.locationCode,
        serpSnapshots.languageCode,
      ],
      set: { top: values.top, paa: values.paa, keyword, fetchedAt: new Date() },
    })
    .returning();
  return row;
}

async function inPool(items, n, fn) {
  const out = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, worker));
  return out;
}

/**
 * D64 check for a plan run's new jobs (`jobs`: the planner's new_items).
 * Buys the missing SERPs (about $0.002 each, logged per customer), then
 * returns intentClashes() for them. `exceptItemId`: the calendar item a
 * manual run is building, so it isn't compared with itself.
 */
export async function checkIntent({
  db,
  site,
  market,
  jobs,
  meta,
  exceptItemId = null,
  serp = serpForKeyword,
}) {
  const primaries = jobs
    .map((j) => String(j?.primary_keyword ?? "").trim())
    .filter((k) => k && queryKey(k));
  if (!primaries.length) return new Map();
  const live = await db
    .select({
      id: calendarItems.id,
      keyword: calendarItems.primaryKeyword,
      customerTitle: calendarItems.customerTitle,
      job: calendarItems.job,
    })
    .from(calendarItems)
    .where(
      and(
        eq(calendarItems.siteId, site.id),
        inArray(calendarItems.status, ["scheduled", "reserve", "handed_off"]),
      ),
    );
  const others = live.filter((r) => r.id !== exceptItemId && r.job);

  const wanted = new Map();
  for (const k of [...primaries, ...others.map((o) => o.keyword)]) {
    const key = queryKey(k);
    if (key && !wanted.has(key)) wanted.set(key, k);
  }
  const snaps = await inPool([...wanted.values()], FETCH_CONCURRENCY, (keyword) =>
    snapshotFor(db, { site, keyword, market, meta, serp }),
  );
  const topOf = new Map(snaps.map((s) => [s.queryKey, s.top]));
  const top = (k) => topOf.get(queryKey(k)) ?? [];

  return intentClashes(
    primaries.map((keyword) => ({ keyword, top: top(keyword) })),
    others.map((o) => ({
      keyword: o.keyword,
      title: o.customerTitle ?? o.job?.suggested_title ?? null,
      top: top(o.keyword),
    })),
    site.url,
  );
}
