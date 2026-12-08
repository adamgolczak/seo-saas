// Mapa tematów (ux-plan §3.6, M5 step 6b; the dashboard's short version in
// 6c reads the same data): every cluster with its pillar, keywords, topics
// and the money page the topics support. Stored data only, no API call.
import { and, asc, eq, ne } from "drizzle-orm";
import { getDb } from "../../db/index.js";
import {
  articles,
  calendarItems,
  keywordClusters,
  keywords,
  moneyPagePhrases,
  sites,
} from "../../db/schema/index.js";
import { fold } from "../gates.js";
import { keywordStems } from "../../../skills/content-writer/scripts/lint-article.mjs";
import { renderBrief } from "../brief/runs.js";
import { itemTitle } from "../events.js";
import { sitePages } from "./runs.js";
import { shortTitle } from "./topic.js";

// Order of the topic states (the map's segments go from done to planned).
export const TOPIC_STATES = [
  "published",
  "approved",
  "review",
  "writing",
  "pending",
  "planned",
  "reserve",
  "unpublished",
];

const ARTICLE_STATE = {
  published: "published",
  unpublished: "unpublished",
  approved: "approved",
  publishing: "approved",
  in_review: "review",
};

/**
 * What a topic is to the customer: its article's stage, else the calendar's.
 * A topic waiting for approval (D20) is "pending", as in Kalendarz (J.1, F2).
 */
export function topicState(itemStatus, articleStatus, topicApproval = null) {
  if (articleStatus) return ARTICLE_STATE[articleStatus] ?? "writing";
  if (topicApproval === "pending") return "pending";
  if (itemStatus === "reserve") return "reserve";
  if (itemStatus === "handed_off") return "writing";
  return "planned";
}

const norm = (u) =>
  String(u ?? "")
    .replace(/[#?].*$/, "")
    .replace(/\/$/, "");

/**
 * The money page a cluster supports: the page the planner named for one of
 * its phrases (`money_page_phrases`), else the brief's money page whose
 * title shares the most word stems with the cluster's phrases. Null when
 * nothing matches (never a guess).
 */
export function clusterMoneyPage({ words, keyKeys, phrases, moneyPages, titles }) {
  const page = (url) => ({ url, title: titles.get(norm(url)) ?? null });
  const named = phrases.find((p) => keyKeys.has(p.queryKey));
  if (named) return page(named.moneyPage);
  const stems = keywordStems(words.join(" "));
  let best = null;
  for (const url of moneyPages) {
    const toks = fold(`${titles.get(norm(url)) ?? ""} ${url}`).split(/[^\p{L}\p{N}]+/u);
    const s = stems.filter((st) => toks.some((t) => t.startsWith(st))).length;
    if (s > 0 && (!best || s > best.s)) best = { url, s };
  }
  return best ? page(best.url) : null;
}

const vol = (k) => (k.role === "skip" || k.searchVolume == null ? 0 : k.searchVolume);

/** Pure: rows from the database → the map's clusters (also what tests check). */
export function buildTopicMap({
  clusters,
  keywords: kws,
  items,
  phrases = [],
  moneyPages = [],
  pages = [],
}) {
  const titles = new Map(
    pages.filter((p) => p.title).map((p) => [norm(p.url), shortTitle(p.title)]),
  );
  const planned = new Set(items.map((i) => i.primaryQueryKey));
  const groups = new Map(clusters.map((c) => [c.id, { cluster: c, keywords: [], topics: [] }]));
  const other = { cluster: null, keywords: [], topics: [] };
  for (const k of kws) (groups.get(k.clusterId) ?? other).keywords.push(k);
  for (const i of items) (groups.get(i.clusterId) ?? other).topics.push(i);

  const out = [];
  for (const g of [...groups.values(), other]) {
    if (!g.keywords.length && !g.topics.length) continue;
    const c = g.cluster;
    const pillarKey = c?.pillarQueryKey ?? null;
    const keywordsOut = g.keywords
      .map((k) => {
        const open = !k.skipReason && !k.coveredByUrl && k.role !== "skip";
        return {
          id: k.id,
          keyword: k.keyword,
          searchVolume: k.searchVolume,
          keywordDifficulty: k.keywordDifficulty,
          role: k.role,
          skipReason: k.skipReason,
          coveredByUrl: k.coveredByUrl,
          pillar: pillarKey != null && k.queryKey === pillarKey,
          planned: planned.has(k.queryKey),
          // A phrase worth its own article that no topic covers yet.
          gap: open && k.role === "primary" && !planned.has(k.queryKey),
        };
      })
      .sort(
        (a, b) =>
          Number(b.pillar) - Number(a.pillar) ||
          (b.searchVolume ?? -1) - (a.searchVolume ?? -1) ||
          a.keyword.localeCompare(b.keyword, "pl"),
      );
    const topics = g.topics
      .map((i) => ({
        id: i.id,
        title: itemTitle(i),
        keyword: i.primaryKeyword,
        state: topicState(i.status, i.articleStatus, i.topicApproval),
        at: i.articlePublishAt ?? i.scheduledPublishAt ?? null,
      }))
      .sort(
        (a, b) =>
          TOPIC_STATES.indexOf(a.state) - TOPIC_STATES.indexOf(b.state) ||
          (a.at ? new Date(a.at).getTime() : Infinity) -
            (b.at ? new Date(b.at).getTime() : Infinity),
      );
    const pillar = keywordsOut.find((k) => k.pillar);
    const keyKeys = new Set(g.keywords.map((k) => k.queryKey));
    const words = [
      c?.pillarKeyword,
      c?.name,
      ...g.keywords.filter((k) => k.role === "primary").map((k) => k.keyword),
    ].filter(Boolean);
    out.push({
      id: c?.id ?? null,
      name: c?.name ?? null,
      pillarKeyword: c?.pillarKeyword ?? null,
      pillarVolume: pillar?.searchVolume ?? null,
      totalVolume: g.keywords.reduce((s, k) => s + vol(k), 0),
      keywords: keywordsOut,
      topics,
      gaps: keywordsOut.filter((k) => k.gap).length,
      moneyPage: c ? clusterMoneyPage({ words, keyKeys, phrases, moneyPages, titles }) : null,
    });
  }
  // Biggest demand first; phrases with no group last.
  return out.sort(
    (a, b) => Number(a.id == null) - Number(b.id == null) || b.totalVolume - a.totalVolume,
  );
}

const value = (f) => (f && typeof f === "object" && "value" in f ? f.value : f);
const strings = (a) => (Array.isArray(a) ? a.filter((s) => typeof s === "string" && s.trim()) : []);

/** The id of a cluster's row on Mapa tematów, for links from Przegląd. */
export const clusterAnchor = (clusterId) => `grupa-${clusterId ?? "inne"}`;

export async function getTopicMap(siteId, db = getDb()) {
  const [site] = await db.select().from(sites).where(eq(sites.id, siteId));
  if (!site) return [];
  const [clusters, kws, items, phrases] = await Promise.all([
    db
      .select()
      .from(keywordClusters)
      .where(eq(keywordClusters.siteId, siteId))
      .orderBy(asc(keywordClusters.createdAt)),
    db
      .select({
        id: keywords.id,
        clusterId: keywords.clusterId,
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
      .limit(2000),
    db
      .select({
        id: calendarItems.id,
        clusterId: calendarItems.clusterId,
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
      .where(and(eq(calendarItems.siteId, siteId), ne(calendarItems.status, "skipped"))),
    listMoneyPagePhrases(siteId, db),
  ]);
  const brief = site.activeBriefVersionId ? await renderBrief(siteId, {}, db) : null;
  return buildTopicMap({
    clusters,
    keywords: kws,
    items,
    phrases,
    moneyPages: strings(value(brief?.business?.money_pages)),
    pages: await sitePages(db, siteId),
  });
}

/** "Frazy dla Twoich stron", biggest demand first. */
export async function listMoneyPagePhrases(siteId, db = getDb()) {
  const rows = await db.select().from(moneyPagePhrases).where(eq(moneyPagePhrases.siteId, siteId));
  return rows.sort(
    (a, b) =>
      (b.searchVolume ?? -1) - (a.searchVolume ?? -1) || a.keyword.localeCompare(b.keyword, "pl"),
  );
}
