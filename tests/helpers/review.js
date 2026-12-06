// An article waiting for the customer's review, for review and revision tests.
import { eq } from "drizzle-orm";
import { articleRuns, articles, articleVersions, calendarItems, sites } from "@/db/schema/index.js";
import { handOffItem } from "@/lib/articles/handoff.js";
import { queryKey } from "@/lib/gates.js";
import { getDb } from "./db.js";
import { plannedSite } from "./planning.js";
import { GOV, goodArticle } from "./writer.js";

const DAY = 24 * 60 * 60 * 1000;

/** The frozen content-writer input of the article's write run. */
export const writeInput = (job) => ({
  brief: {},
  job,
  research: { serp_notes: "", sources: [{ id: "s1", url: GOV, title: "Przeglądy" }] },
  internal_link_targets: [],
  revision: null,
});

/**
 * An article in review with one passed AI version (and its done write run).
 * `publishIn`: days until the publish date.
 */
export async function reviewArticle({ manual = false, body, publishIn = 3 } = {}) {
  const db = getDb();
  const now = new Date();
  const ctx = await plannedSite();
  await db.update(sites).set({ status: "active" }).where(eq(sites.id, ctx.site.id));
  const job = {
    id: "x",
    primary_keyword: "przegląd pieca",
    suggested_title: "Przegląd pieca: poradnik",
    search_volume: 590,
    keyword_difficulty: 18,
  };
  const [it] = await db
    .insert(calendarItems)
    .values({
      siteId: ctx.site.id,
      customerId: ctx.site.customerId,
      origin: "planner",
      primaryKeyword: "przegląd pieca",
      primaryQueryKey: queryKey("przegląd pieca"),
      job,
      status: "scheduled",
      scheduledPublishAt: new Date(now.getTime() + publishIn * DAY),
      writeStartAt: new Date(now.getTime() - 0.1 * DAY),
    })
    .returning();
  await handOffItem(it.id, { send: async () => {} });
  const [a] = await db.select().from(articles).where(eq(articles.calendarItemId, it.id));
  const g = goodArticle();
  await db.insert(articleRuns).values({
    articleId: a.id,
    kind: "write",
    input: writeInput(a.job ?? job),
    status: "done",
    model: "claude-sonnet-5-5",
  });
  const [v] = await db
    .insert(articleVersions)
    .values({
      articleId: a.id,
      versionNo: 1,
      origin: "ai_draft",
      title: g.title,
      slug: g.slug,
      metaTitle: g.meta_title,
      metaDescription: g.meta_description,
      faq: g.faq,
      bodyMarkdown: body ?? g.body_markdown,
      writerOutput: g,
      gateStatus: "passed",
    })
    .returning();
  await db
    .update(articles)
    .set({
      status: "in_review",
      currentVersionId: v.id,
      requiresManualApproval: manual,
      approvalDueAt: manual ? null : a.publishAt,
    })
    .where(eq(articles.id, a.id));
  const [article] = await db.select().from(articles).where(eq(articles.id, a.id));
  return { ...ctx, article, version: v };
}
