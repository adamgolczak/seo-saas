// Przegląd (ux-plan §3.1, M5 step 6c): the numbers behind the status strip
// and the keyword scatter. Stored data only, no API call. Plan usage
// (articles allowed, AI revisions) and what waits for the customer
// (src/lib/waiting.js) come from the shell's cached data.
import { and, eq, inArray, sql } from "drizzle-orm";
import { getDb } from "../db/index.js";
import { articles, calendarItems, keywords, sites } from "../db/schema/index.js";
import { queryKey } from "./gates.js";
import { itemTitle } from "./events.js";
import { LIVE_STATUSES } from "./planning/calendar.js";
import { matches, normalizeQuery } from "./search-query.js";
import { isHeadPhrase, knownKd } from "./keyword-metrics.js";

// Articles that end a topic's life (never reached or left the customer's site).
const DEAD = ["failed", "rejected_duplicate", "unpublished"];
// Articles whose date is no longer "next": already out, or out of the plan.
const DONE = ["published", ...DEAD];

/** Query keys of a topic's phrases: its primary keyword and the writer's secondary ones. */
export function topicKeys(item) {
  const job = item.job ?? {};
  const words = [
    job.primary_keyword ?? item.primaryKeyword,
    ...(Array.isArray(job.secondary_keywords) ? job.secondary_keywords : []),
  ].filter((w) => typeof w === "string" && w.trim());
  const keys = new Set(item.primaryQueryKey ? [item.primaryQueryKey] : []);
  for (const w of words) keys.add(queryKey(w));
  return keys;
}

/**
 * Shared phrases between live topics (J.7, D151): a phrase that is the main
 * phrase of one topic and the main or a secondary phrase of another. Two
 * articles aiming at one search compete in Google (cannibalisation). Two
 * topics that only share secondary phrases are normal and not flagged.
 * Exact duplicate main phrases from the planner are blocked earlier; this
 * catches own topics and secondary-vs-main overlaps.
 *
 * Returns { byKey: Map<queryKey, { keyword, topics: [{ id, title }] }>,
 *           byItem: Map<itemId, [{ keyword, others: [{ id, title }] }]> }.
 */
export function phraseOverlaps(items) {
  const live = liveItems(items);
  const uses = new Map(); // queryKey → { keyword, users: [{ id, title, primary }] }
  for (const it of live) {
    const job = it.job ?? {};
    const primary = job.primary_keyword ?? it.primaryKeyword;
    const words = [
      [primary, true],
      ...(Array.isArray(job.secondary_keywords) ? job.secondary_keywords : []).map((w) => [
        w,
        false,
      ]),
    ];
    const seen = new Set();
    for (const [w, isPrimary] of words) {
      if (typeof w !== "string" || !w.trim()) continue;
      const key = isPrimary && it.primaryQueryKey ? it.primaryQueryKey : queryKey(w);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      const entry = uses.get(key) ?? { keyword: w.trim(), users: [] };
      entry.users.push({ id: it.id, title: itemTitle(it), primary: isPrimary });
      uses.set(key, entry);
    }
  }
  const byKey = new Map();
  const byItem = new Map();
  for (const [key, { keyword, users }] of uses) {
    if (users.length < 2 || !users.some((u) => u.primary)) continue;
    const topics = users.map(({ id, title }) => ({ id, title }));
    byKey.set(key, { keyword, topics });
    for (const u of users) {
      const others = topics.filter((x) => x.id !== u.id);
      const list = byItem.get(u.id) ?? [];
      list.push({ keyword, others });
      byItem.set(u.id, list);
    }
  }
  return { byKey, byItem };
}

/** Live topics: on the calendar (scheduled or handed off) and not failed or withdrawn. */
export function liveItems(items) {
  return items.filter(
    (i) => LIVE_STATUSES.includes(i.status) && !DEAD.includes(i.articleStatus ?? ""),
  );
}

/** Query keys of every phrase our live topics are about ("w planie", teal dots). */
export function ourKeysOf(items) {
  const keys = new Set();
  for (const i of liveItems(items)) for (const k of topicKeys(i)) keys.add(k);
  return keys;
}

/**
 * "Popyt w Twoich tematach": sum of the bank volumes of the primary and
 * secondary phrases of live topics, each phrase once. Demand, not traffic.
 * Skipped phrases and very general ones (isHeadPhrase, J.4 F13) don't count.
 */
export function coveredVolume(items, bank) {
  const byKey = new Map(bank.map((k) => [k.queryKey, k]));
  const keys = ourKeysOf(items);
  let sum = 0;
  for (const k of keys) {
    const b = byKey.get(k);
    if (b && b.role !== "skip" && b.searchVolume != null && !isHeadPhrase(b.searchVolume)) {
      sum += Number(b.searchVolume);
    }
  }
  return { volume: sum, keys };
}

/** Keyword rows for the scatter: open phrases (not skipped, not on the site yet). */
export function chartRows(bank, ourKeys) {
  return bank
    .filter((k) => !k.skipReason && !k.coveredByUrl && k.role !== "skip")
    .map((k) => ({
      id: k.id,
      keyword: k.keyword,
      searchVolume: k.searchVolume,
      keywordDifficulty: k.keywordDifficulty,
      ours: ourKeys.has(k.queryKey),
    }));
}

/** Calendar items with their article's status (the topics behind the numbers). */
export async function siteTopics(siteId, db = getDb()) {
  return db
    .select({
      id: calendarItems.id,
      status: calendarItems.status,
      primaryKeyword: calendarItems.primaryKeyword,
      primaryQueryKey: calendarItems.primaryQueryKey,
      customerTitle: calendarItems.customerTitle,
      job: calendarItems.job,
      scheduledPublishAt: calendarItems.scheduledPublishAt,
      topicApproval: calendarItems.topicApproval,
      articleStatus: articles.status,
      articlePublishAt: articles.publishAt,
    })
    .from(calendarItems)
    .leftJoin(articles, eq(articles.calendarItemId, calendarItems.id))
    .where(and(eq(calendarItems.siteId, siteId), inArray(calendarItems.status, LIVE_STATUSES)));
}

export async function bankRows(siteId, db = getDb()) {
  return db
    .select({
      id: keywords.id,
      keyword: keywords.keyword,
      queryKey: keywords.queryKey,
      searchVolume: keywords.searchVolume,
      keywordDifficulty: keywords.keywordDifficulty,
      role: keywords.role,
      skipReason: keywords.skipReason,
      coveredByUrl: keywords.coveredByUrl,
    })
    .from(keywords)
    .where(eq(keywords.siteId, siteId))
    .limit(2000);
}

/**
 * The next article to go out: earliest future date of a live topic not yet
 * published. A topic still waiting for approval (D20) isn't counted: it is
 * written only once approved (J.1, F1).
 */
export function nextPublication(items, now = new Date()) {
  let best = null;
  for (const i of liveItems(items)) {
    if (DONE.includes(i.articleStatus ?? "")) continue;
    if (i.topicApproval === "pending" && !i.articleStatus) continue;
    const at = i.articlePublishAt ?? i.scheduledPublishAt;
    if (!at || new Date(at) <= now) continue;
    if (!best || new Date(at) < new Date(best.at)) {
      best = { at: new Date(at), itemId: i.id, title: itemTitle(i) };
    }
  }
  return best;
}

export async function getOverview(siteId, db = getDb()) {
  const [items, bank, [published]] = await Promise.all([
    siteTopics(siteId, db),
    bankRows(siteId, db),
    db
      .select({ n: sql`count(*)::int` })
      .from(articles)
      .innerJoin(sites, eq(sites.id, articles.siteId))
      .where(
        and(
          eq(articles.siteId, siteId),
          eq(articles.origin, "app"),
          eq(articles.status, "published"),
          sql`date_trunc('month', ${articles.publishAt} AT TIME ZONE ${sites.timezone})
            = date_trunc('month', now() AT TIME ZONE ${sites.timezone})`,
        ),
      ),
  ]);
  const covered = coveredVolume(items, bank);
  return {
    publishedThisMonth: published?.n ?? 0,
    next: nextPublication(items),
    coveredVolume: covered.volume,
    ourKeys: covered.keys,
    bank,
  };
}

// ---------------------------------------------------------------------------
// Słowa kluczowe (ux-plan §3.8): table filters and sortable columns.

export const BANK_ROLES = ["primary", "secondary", "support", "skip"];
export const BANK_INTENTS = ["informational", "commercial", "transactional", "navigational"];
export const BANK_SORTS = ["volume", "kd", "cpc"];
const SORT_FIELD = { volume: "searchVolume", kd: "keywordDifficulty", cpc: "cpc" };

/** Search params → a valid query (anything unknown means "all" / default order). */
export function parseBankQuery(params = {}) {
  const one = (v) => (Array.isArray(v) ? v[0] : v);
  const pick = (v, list) => (list.includes(one(v)) ? one(v) : null);
  const sort = pick(params.sort, BANK_SORTS);
  return {
    q: normalizeQuery(one(params.q)) || null,
    role: pick(params.role, BANK_ROLES),
    intent: pick(params.intent, BANK_INTENTS),
    plan: pick(params.plan, ["yes", "no"]),
    sort,
    dir: sort ? (one(params.dir) === "asc" ? "asc" : "desc") : null,
  };
}

/** Skipped phrases count as role "skip" (they stay visible in grey with the reason). */
const roleOf = (k) => (k.skipReason ? "skip" : k.role);

export function filterBank(rows, { q, role, intent, plan }, ourKeys) {
  return rows.filter(
    (k) =>
      (!q || matches(k.keyword, q)) &&
      (!role || roleOf(k) === role) &&
      (!intent || k.intent === intent) &&
      (!plan || ourKeys.has(k.queryKey) === (plan === "yes")),
  );
}

/** Stable sort by one column; empty values always last. */
export function sortBank(rows, { sort, dir }) {
  if (!sort) return rows;
  const f = SORT_FIELD[sort];
  const sign = dir === "asc" ? 1 : -1;
  return rows
    .map((r, i) => ({ r, i }))
    .sort((a, b) => {
      // Difficulty 0 is "no estimate" (F13): sorts with the empty ones.
      const val = (r) => (sort === "kd" ? knownKd(r[f]) : r[f] == null ? null : Number(r[f]));
      const x = val(a.r);
      const y = val(b.r);
      if (x == null || y == null) return (x == null) - (y == null) || a.i - b.i;
      return (x - y) * sign || a.i - b.i;
    })
    .map((o) => o.r);
}
