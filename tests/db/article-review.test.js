// The customer's review: list tabs, approve and withdraw (D69), [TK]
// markers blocking approval (D74), customer versions with lint as warnings
// and only broken verse placeholders blocking (D22), compare-and-set (R10).
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { desc, eq } from "drizzle-orm";
import {
  articleChecks,
  articles,
  articleVersions,
  calendarItems,
  sites,
} from "@/db/schema/index.js";
import { handOffItem } from "@/lib/articles/handoff.js";
import {
  approveArticle,
  getReview,
  listSiteArticles,
  resolveTkMarker,
  saveCustomerVersion,
  withdrawApproval,
} from "@/lib/articles/review.js";
import { queryKey } from "@/lib/gates.js";
import { closeDb, getDb, resetDb } from "../helpers/db.js";
import { plannedSite } from "../helpers/planning.js";
import { goodArticle } from "../helpers/writer.js";

beforeEach(resetDb);
afterAll(closeDb);

const db = () => getDb();
const DAY = 24 * 60 * 60 * 1000;
const now = new Date();
const reload = async (table, id) => (await db().select().from(table).where(eq(table.id, id)))[0];

/** An article in review with one passed AI version. */
async function reviewArticle({ manual = false, body } = {}) {
  const ctx = await plannedSite();
  await db().update(sites).set({ status: "active" }).where(eq(sites.id, ctx.site.id));
  const [it] = await db()
    .insert(calendarItems)
    .values({
      siteId: ctx.site.id,
      customerId: ctx.site.customerId,
      origin: "planner",
      primaryKeyword: "przegląd pieca",
      primaryQueryKey: queryKey("przegląd pieca"),
      job: {
        id: "x",
        primary_keyword: "przegląd pieca",
        suggested_title: "Przegląd pieca: poradnik",
        search_volume: 590,
        keyword_difficulty: 18,
      },
      status: "scheduled",
      scheduledPublishAt: new Date(now.getTime() + 3 * DAY),
      writeStartAt: new Date(now.getTime() - 0.1 * DAY),
    })
    .returning();
  await handOffItem(it.id, { send: async () => {} });
  const [a] = await db().select().from(articles).where(eq(articles.calendarItemId, it.id));
  const g = goodArticle();
  const [v] = await db()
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
  await db()
    .update(articles)
    .set({
      status: "in_review",
      currentVersionId: v.id,
      requiresManualApproval: manual,
      approvalDueAt: manual ? null : a.publishAt,
    })
    .where(eq(articles.id, a.id));
  return { ...ctx, article: await reload(articles, a.id), version: v };
}

describe("articles list", () => {
  it("puts an article in the review tab with its keyword data and TK count", async () => {
    const { site, article } = await reviewArticle({
      body: `${goodArticle().body_markdown}\n\nCena: [TK: cena przeglądu] zł.`,
    });
    const lists = await listSiteArticles(site.id);
    expect(lists.review.map((r) => r.id)).toEqual([article.id]);
    expect(lists.review[0]).toMatchObject({
      keyword: "przegląd pieca",
      volume: 590,
      difficulty: 18,
      tkCount: 1,
      autoPublishAt: article.publishAt,
    });
    expect(lists.preparing).toEqual([]);
  });
});

describe("approve and withdraw", () => {
  it("approves the version shown, then withdraws back to the approval window", async () => {
    const { site, user, article, version } = await reviewArticle();
    await approveArticle({
      siteId: site.id,
      articleId: article.id,
      versionId: version.id,
      userId: user.id,
    });
    let a = await reload(articles, article.id);
    expect(a).toMatchObject({
      status: "approved",
      approvedVersionId: version.id,
      approvalDueAt: null,
    });

    await withdrawApproval({ siteId: site.id, articleId: article.id, userId: user.id });
    a = await reload(articles, article.id);
    expect(a.status).toBe("in_review");
    expect(a.approvedVersionId).toBeNull();
    expect(a.approvalDueAt).toEqual(a.publishAt);
  });

  it("refuses a stale version, another site and an article with TK markers", async () => {
    const { site, user, article, version } = await reviewArticle({
      body: `${goodArticle().body_markdown}\n\nCena: [TK: cena przeglądu] zł.`,
    });
    const other = await plannedSite();
    const args = { siteId: site.id, articleId: article.id, versionId: version.id, userId: user.id };
    await expect(approveArticle(args)).rejects.toMatchObject({ code: "tk" });
    await expect(approveArticle({ ...args, siteId: other.site.id })).rejects.toMatchObject({
      code: "not_found",
    });
    await expect(
      approveArticle({ ...args, versionId: "00000000-0000-0000-0000-000000000000" }),
    ).rejects.toMatchObject({ code: "conflict" });
    expect((await reload(articles, article.id)).status).toBe("in_review");
  });
});

describe("TK markers and customer versions", () => {
  it("filling a marker saves a customer version everywhere it appears, then approval works", async () => {
    const g = goodArticle();
    const { site, user, article, version } = await reviewArticle({
      body: `${g.body_markdown}\n\nPrzegląd kosztuje [TK: cena przeglądu] zł. Umów się telefonicznie.`,
    });
    await db()
      .update(articleVersions)
      .set({ excerpt: "Od [TK: cena przeglądu] zł." })
      .where(eq(articleVersions.id, version.id));
    const { version: v2 } = await resolveTkMarker({
      siteId: site.id,
      articleId: article.id,
      baseVersionId: version.id,
      raw: "[TK: cena przeglądu]",
      value: "200",
      userId: user.id,
    });
    expect(v2).toMatchObject({ origin: "customer_edit", versionNo: 2, gateStatus: "passed" });
    expect(v2.bodyMarkdown).toContain("Przegląd kosztuje 200 zł.");
    expect(v2.excerpt).toBe("Od 200 zł.");
    expect(v2.parentVersionId).toBe(version.id);
    const [check] = await db()
      .select()
      .from(articleChecks)
      .where(eq(articleChecks.articleVersionId, v2.id));
    expect(check).toMatchObject({ kind: "lint", blocking: false });

    const review = await getReview(site.id, article.id);
    expect(review.version.id).toBe(v2.id);
    expect(review.tk).toEqual([]);
    expect(review.approvalBlock).toBeNull();
    await approveArticle({
      siteId: site.id,
      articleId: article.id,
      versionId: v2.id,
      userId: user.id,
    });
    expect((await reload(articles, article.id)).approvedVersionId).toBe(v2.id);
  });

  it("removing a marker drops its sentence; a stale base is a conflict", async () => {
    const g = goodArticle();
    const { site, user, article, version } = await reviewArticle({
      body: `${g.body_markdown}\n\nPrzegląd kosztuje [TK: cena] zł. Umów się telefonicznie.`,
    });
    const args = {
      siteId: site.id,
      articleId: article.id,
      baseVersionId: version.id,
      raw: "[TK: cena]",
      value: null,
      userId: user.id,
    };
    const { version: v2 } = await resolveTkMarker(args);
    expect(v2.bodyMarkdown).toMatch(/\n\nUmów się telefonicznie\.$/);
    await expect(resolveTkMarker(args)).rejects.toMatchObject({ code: "conflict" });
  });

  it("broken verse placeholders block the version; an approved article goes back to review", async () => {
    const { site, user, article, version } = await reviewArticle();
    await approveArticle({
      siteId: site.id,
      articleId: article.id,
      versionId: version.id,
      userId: user.id,
    });
    const { version: v2, broken } = await saveCustomerVersion({
      siteId: site.id,
      articleId: article.id,
      baseVersionId: version.id,
      changes: { bodyMarkdown: `${version.bodyMarkdown}\n\nJak mówi {{verse:Jan 3,16}}.` },
      userId: user.id,
    });
    expect(broken).toEqual(["{{verse:Jan 3,16}}"]);
    expect(v2.gateStatus).toBe("blocked");
    const a = await reload(articles, article.id);
    expect(a).toMatchObject({
      status: "in_review",
      currentVersionId: v2.id,
      approvedVersionId: null,
    });

    // A good placeholder passes, and the customer's own edit keeps their approval.
    await approveArticle({
      siteId: site.id,
      articleId: article.id,
      versionId: v2.id,
      userId: user.id,
    }).catch((e) => expect(e.code).toBe("gate"));
    const { version: v3 } = await saveCustomerVersion({
      siteId: site.id,
      articleId: article.id,
      baseVersionId: v2.id,
      changes: { bodyMarkdown: `${version.bodyMarkdown}\n\nJak mówi {{verse:John.3.16}}.` },
      userId: user.id,
    });
    expect(v3).toMatchObject({ gateStatus: "passed", verseRefs: ["John.3.16"] });
    await approveArticle({
      siteId: site.id,
      articleId: article.id,
      versionId: v3.id,
      userId: user.id,
    });
    const { version: v4 } = await saveCustomerVersion({
      siteId: site.id,
      articleId: article.id,
      baseVersionId: v3.id,
      changes: { title: "Nowy tytuł" },
      userId: user.id,
    });
    expect(await reload(articles, article.id)).toMatchObject({
      status: "approved",
      approvedVersionId: v4.id,
    });
    const versions = await db()
      .select({ n: articleVersions.versionNo })
      .from(articleVersions)
      .where(eq(articleVersions.articleId, article.id))
      .orderBy(desc(articleVersions.versionNo));
    expect(versions.map((r) => r.n)).toEqual([4, 3, 2, 1]);
  });
});
