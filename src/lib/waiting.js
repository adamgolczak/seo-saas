// What waits for the customer (critique F1, J.1): articles to approve,
// topics to approve (D20, dated or in reserve) and materials whose topics
// are ready for a pick (D128). One source for the sidebar badges and the
// Przegląd "Czeka na Ciebie" figure, so they never disagree.
import { and, eq, inArray, sql } from "drizzle-orm";
import { articles, calendarItems, customerMaterials } from "../db/schema/index.js";
import { OPEN_DAYS } from "./planning/material.js";

const EMPTY = Object.freeze({ articles: 0, topics: 0, reserveTopics: 0, materials: 0, total: 0 });

/** `{ [siteId]: { articles, topics, reserveTopics, materials, total } }` for these sites. */
export async function waitingBySite(db, siteIds) {
  const out = Object.fromEntries(siteIds.map((id) => [id, { ...EMPTY }]));
  if (!siteIds.length) return out;
  const [articleRows, topicRows, materialRows] = await Promise.all([
    db
      .select({ siteId: articles.siteId, n: sql`count(*)::int` })
      .from(articles)
      .where(and(inArray(articles.siteId, siteIds), eq(articles.status, "in_review")))
      .groupBy(articles.siteId),
    db
      .select({
        siteId: calendarItems.siteId,
        n: sql`count(*)::int`,
        reserve: sql`count(*) FILTER (WHERE ${calendarItems.status} = 'reserve')::int`,
      })
      .from(calendarItems)
      .where(
        and(
          inArray(calendarItems.siteId, siteIds),
          eq(calendarItems.topicApproval, "pending"),
          inArray(calendarItems.status, ["scheduled", "reserve"]),
        ),
      )
      .groupBy(calendarItems.siteId),
    // Same window as the calendar page's list of materials.
    db
      .select({ siteId: customerMaterials.siteId, n: sql`count(*)::int` })
      .from(customerMaterials)
      .where(
        and(
          inArray(customerMaterials.siteId, siteIds),
          inArray(customerMaterials.status, ["ready", "failed"]),
          sql`${customerMaterials.createdAt} > now() - make_interval(days => ${OPEN_DAYS})`,
        ),
      )
      .groupBy(customerMaterials.siteId),
  ]);
  for (const r of articleRows) out[r.siteId].articles = r.n;
  for (const r of topicRows) {
    out[r.siteId].topics = r.n;
    out[r.siteId].reserveTopics = r.reserve;
  }
  for (const r of materialRows) out[r.siteId].materials = r.n;
  for (const w of Object.values(out)) w.total = w.articles + w.topics + w.materials;
  return out;
}

/**
 * The one thing to do first, for Przegląd's primary button: articles, then
 * topics (a topic not approved by its write date isn't written), then
 * materials. `path` is relative to the site. Null when nothing waits.
 */
export function firstWaiting(waiting) {
  if (!waiting?.total) return null;
  if (waiting.articles)
    return { kind: "articles", count: waiting.articles, path: "/articles?tab=review" };
  if (waiting.topics) {
    // Every pending topic in reserve: that tab, else the schedule.
    const path = waiting.reserveTopics === waiting.topics ? "/calendar?tab=reserve" : "/calendar";
    return { kind: "topics", count: waiting.topics, path };
  }
  return { kind: "materials", count: waiting.materials, path: "/calendar" };
}
