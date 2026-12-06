// ⌘K search (ux-plan §2, M5 step 6d): ILIKE over the site's own rows, top
// GROUP_LIMIT per group. Articles and topics by title (or their phrase),
// keywords in the bank. Stored data only, no external call. Panel pages are
// matched in the client (search-query.js).
import { and, eq, inArray, notInArray, sql } from "drizzle-orm";
import { getDb } from "../db/index.js";
import { articles, articleVersions, calendarItems, keywords } from "../db/schema/index.js";
import { tabOf } from "./articles/status.js";
import { FOLD_FROM, FOLD_TO, GROUP_LIMIT, escapeLike, queryWords } from "./search-query.js";

// Articles that never reached or left the customer's site (hidden here too).
const DEAD = ["failed", "rejected_duplicate", "unpublished"];
// Topics without an article yet; handed-off ones are found as articles.
const OPEN_TOPICS = ["scheduled", "reserve"];

/** lower() then strip Polish diacritics, as foldText does in JS. */
const fold = (expr) => sql`translate(lower(${expr}), ${FOLD_FROM}, ${FOLD_TO})`;

/** Every word in at least one of the columns; rank: the first column starts with the query. */
function matcher(words, columns) {
  const folded = columns.map(fold);
  const where = and(
    ...words.map((w) => {
      const p = `%${escapeLike(w)}%`;
      return sql`(${sql.join(
        folded.map((c) => sql`${c} LIKE ${p}`),
        sql` OR `,
      )})`;
    }),
  );
  const starts = sql`(${folded[0]} LIKE ${`${escapeLike(words.join(" "))}%`})`;
  return { where, starts };
}

/** Search one site. q: the customer's text; empty groups when it has no words. */
export async function searchSite(siteId, q, db = getDb()) {
  const words = queryWords(q);
  if (!words.length) return { articles: [], topics: [], keywords: [] };

  const articleTitle = sql`coalesce(${articleVersions.title}, ${articles.job}->>'suggested_title', ${calendarItems.customerTitle}, ${calendarItems.primaryKeyword})`;
  const a = matcher(words, [articleTitle, calendarItems.primaryKeyword]);
  const topicTitle = sql`coalesce(${calendarItems.customerTitle}, ${calendarItems.job}->>'suggested_title', ${calendarItems.primaryKeyword})`;
  const t = matcher(words, [topicTitle, calendarItems.primaryKeyword]);
  const k = matcher(words, [keywords.keyword]);

  const [articleRows, topicRows, keywordRows] = await Promise.all([
    db
      .select({
        id: articles.id,
        title: articleTitle,
        status: articles.status,
        publishAt: articles.publishAt,
      })
      .from(articles)
      .innerJoin(calendarItems, eq(calendarItems.id, articles.calendarItemId))
      .leftJoin(articleVersions, eq(articleVersions.id, articles.currentVersionId))
      .where(and(eq(articles.siteId, siteId), notInArray(articles.status, DEAD), a.where))
      .orderBy(sql`${a.starts} DESC`, sql`${articles.publishAt} DESC`)
      .limit(GROUP_LIMIT),
    db
      .select({
        id: calendarItems.id,
        title: topicTitle,
        keyword: calendarItems.primaryKeyword,
        status: calendarItems.status,
        publishAt: calendarItems.scheduledPublishAt,
      })
      .from(calendarItems)
      .where(
        and(eq(calendarItems.siteId, siteId), inArray(calendarItems.status, OPEN_TOPICS), t.where),
      )
      .orderBy(sql`${t.starts} DESC`, sql`${calendarItems.scheduledPublishAt} ASC NULLS LAST`)
      .limit(GROUP_LIMIT),
    db
      .select({
        id: keywords.id,
        keyword: keywords.keyword,
        volume: keywords.searchVolume,
        skipped: sql`${keywords.skipReason} IS NOT NULL OR ${keywords.role} = 'skip'`,
      })
      .from(keywords)
      .where(and(eq(keywords.siteId, siteId), k.where))
      .orderBy(sql`${k.starts} DESC`, sql`${keywords.searchVolume} DESC NULLS LAST`)
      .limit(GROUP_LIMIT),
  ]);

  return {
    articles: articleRows.map((r) => ({ ...r, tab: tabOf(r.status) })),
    topics: topicRows.map((r) => ({ ...r, reserve: r.status === "reserve" })),
    keywords: keywordRows.map((r) => ({ ...r, skipped: Boolean(r.skipped) })),
  };
}
