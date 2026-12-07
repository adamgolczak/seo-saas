// Revision requests (D8, R10): the monthly quota taken with the request and
// given back when the revision fails, the revision run and both gates, the
// approval window paused and resumed, and an AI version that arrives after
// the customer's own edit waiting for them instead of replacing it.
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { and, asc, eq } from "drizzle-orm";
import {
  articleRuns,
  articles,
  articleVersions,
  auditLog,
  media,
  revisionQuota,
  revisionRequests,
  siteEvents,
  sites,
} from "@/db/schema/index.js";
import {
  applyPendingVersion,
  discardPendingVersion,
  factCheckRevision,
  failRevision,
  periodOf,
  requestRevision,
  revisionState,
  REVIEW_GRACE_MS,
  reviseArticle,
} from "@/lib/articles/revision.js";
import { approveArticle, getReview, resolveTkMarker } from "@/lib/articles/review.js";
import { startPublish } from "@/lib/articles/publish.js";
import { QUEUES } from "@/jobs/queues.js";
import { closeDb, getDb, resetDb } from "../helpers/db.js";
import { reviewArticle } from "../helpers/review.js";
import { fakeAnthropic, goodArticle } from "../helpers/writer.js";

beforeEach(resetDb);
afterAll(closeDb);

const db = () => getDb();
const reload = async (table, id) => (await db().select().from(table).where(eq(table.id, id)))[0];

function fakeSend() {
  const sent = [];
  return { sent, send: async (queue, data, opts) => sent.push({ queue, ...data, opts }) };
}

const passingCheck = () =>
  fakeAnthropic(() => ({
    claims: [{ id: "c1", claim: "Przegląd robi się raz w roku.", verdict: "supported" }],
    red_flags: [],
    style_notes: [],
  }));

const SHORTER = "Krótszy wstęp, bez słowa „obowiązek”.";
const revised = (over = {}) =>
  goodArticle({ title: "Przegląd pieca: krótko i na temat", revision_note: null, ...over });

async function quotaOf(site) {
  const [q] = await db()
    .select()
    .from(revisionQuota)
    .where(
      and(
        eq(revisionQuota.siteId, site.id),
        eq(revisionQuota.periodMonth, periodOf(site.timezone)),
      ),
    );
  return q;
}

const runsOf = (articleId) =>
  db()
    .select()
    .from(articleRuns)
    .where(eq(articleRuns.articleId, articleId))
    .orderBy(asc(articleRuns.createdAt));

// The app's own entries; who asked for the revision is checked in team.test.js.
const eventsOf = async (site) =>
  (await getDb().select().from(siteEvents).where(eq(siteEvents.siteId, site.id))).filter(
    (e) => e.code !== "revision_requested",
  );

describe("requesting a revision", () => {
  it("takes a unit of the quota, pauses the window and queues the job", async () => {
    const { site, user, article, version } = await reviewArticle();
    const { sent, send } = fakeSend();
    const { requestId } = await requestRevision(
      {
        siteId: site.id,
        articleId: article.id,
        baseVersionId: version.id,
        text: `  ${SHORTER}  `,
        userId: user.id,
      },
      { send },
    );
    // Test customers are complimentary, which is Pro: 16 revisions (D110, D122).
    expect(await quotaOf(site)).toMatchObject({ used: 1, allowed: 16 });
    const req = await reload(revisionRequests, requestId);
    expect(req).toMatchObject({
      status: "queued",
      requestText: SHORTER,
      baseVersionId: version.id,
      periodMonth: periodOf(site.timezone),
    });
    expect(await reload(articles, article.id)).toMatchObject({
      status: "revising",
      approvalDueAt: null,
    });
    expect(sent).toEqual([
      {
        queue: QUEUES.ARTICLE_REVISE,
        articleId: article.id,
        requestId,
        opts: { singletonKey: requestId },
      },
    ]);
  });

  it("refuses with no units left, a stale version, while revising and an empty request", async () => {
    const { site, user, article, version } = await reviewArticle();
    const args = {
      siteId: site.id,
      articleId: article.id,
      baseVersionId: version.id,
      text: SHORTER,
      userId: user.id,
    };
    const { send } = fakeSend();
    await expect(requestRevision({ ...args, text: " a " }, { send })).rejects.toMatchObject({
      code: "empty_request",
    });
    await db()
      .insert(revisionQuota)
      .values({ siteId: site.id, periodMonth: periodOf(site.timezone), used: 16, allowed: 16 });
    await expect(requestRevision(args, { send })).rejects.toMatchObject({ code: "quota" });
    await db().update(revisionQuota).set({ used: 15 });
    await expect(
      requestRevision({ ...args, baseVersionId: "00000000-0000-0000-0000-000000000000" }, { send }),
    ).rejects.toMatchObject({ code: "conflict" });
    await requestRevision(args, { send });
    await expect(requestRevision(args, { send })).rejects.toMatchObject({ code: "status" });
    expect(await quotaOf(site)).toMatchObject({ used: 16 });
    // Approving is not possible while the AI works.
    await expect(approveArticle({ ...args, versionId: version.id }, {})).rejects.toMatchObject({
      code: "status",
    });
  });

  it("an approved article can be revised; the approval ends", async () => {
    const { site, user, article, version } = await reviewArticle();
    await approveArticle({
      siteId: site.id,
      articleId: article.id,
      versionId: version.id,
      userId: user.id,
    });
    await requestRevision(
      {
        siteId: site.id,
        articleId: article.id,
        baseVersionId: version.id,
        text: SHORTER,
        userId: user.id,
      },
      { send: fakeSend().send },
    );
    expect(await reload(articles, article.id)).toMatchObject({
      status: "revising",
      approvedVersionId: null,
    });
  });
});

describe("the revision run", () => {
  async function requested(opts) {
    const ctx = await reviewArticle(opts);
    const [photo] = await db()
      .insert(media)
      .values({
        siteId: ctx.site.id,
        articleId: ctx.article.id,
        source: "pixabay",
        storagePath: "x.webp",
        fileName: "przeglad-pieca.webp",
      })
      .returning();
    await db()
      .update(articleVersions)
      .set({ featuredMediaId: photo.id })
      .where(eq(articleVersions.id, ctx.version.id));
    const { requestId } = await requestRevision(
      {
        siteId: ctx.site.id,
        articleId: ctx.article.id,
        baseVersionId: ctx.version.id,
        text: SHORTER,
        userId: ctx.user.id,
      },
      { send: fakeSend().send },
    );
    return { ...ctx, requestId, photo };
  }

  it("rewrites from the previous article, checks both gates and makes the version current", async () => {
    const { site, article, version, requestId, photo } = await requested({ publishIn: 3 });
    const writer = fakeAnthropic(() => revised());
    const { sent, send } = fakeSend();
    const res = await reviseArticle(requestId, { sdk: writer.sdk, send });
    expect(res).toMatchObject({ outcome: "lint_passed" });

    // What the writer got: the frozen write input plus the revision.
    const { params } = writer.sent[0];
    expect(params.model).toBe("claude-sonnet-5-5");
    expect(params.output_config).toEqual({ effort: "medium" });
    const input = JSON.parse(params.messages[0].content);
    expect(input.job.primary_keyword).toBe("przegląd pieca");
    expect(input.revision.customer_request).toBe(SHORTER);
    expect(input.revision.previous_article).toMatchObject({
      title: version.title,
      body_markdown: version.bodyMarkdown,
      faq: version.faq,
    });
    expect(input.revision.previous_article.self_review).toBeUndefined();

    const [run] = (await runsOf(article.id)).filter((r) => r.kind === "revision");
    expect(run).toMatchObject({ status: "done", revisionRequestId: requestId });
    expect(await reload(revisionRequests, requestId)).toMatchObject({ status: "running" });
    const v2 = await reload(articleVersions, res.versionId);
    expect(v2).toMatchObject({
      origin: "ai_revision",
      revisionRequestId: requestId,
      parentVersionId: version.id,
      featuredMediaId: photo.id,
      gateStatus: "pending",
      title: "Przegląd pieca: krótko i na temat",
    });
    expect(sent).toEqual([
      {
        queue: QUEUES.ARTICLE_FACT_CHECK,
        articleId: article.id,
        versionId: v2.id,
        revisionRequestId: requestId,
        opts: { singletonKey: v2.id },
      },
    ]);
    // Still the old text while the check runs.
    let state = await revisionState(await reload(articles, article.id));
    expect(state.active.step).toBe(2);
    expect((await getReview(site.id, article.id)).version.id).toBe(version.id);

    const before = Date.now();
    expect(
      await factCheckRevision(article.id, v2.id, requestId, { sdk: passingCheck().sdk, send }),
    ).toEqual({ outcome: "revised", versionId: v2.id });
    const a = await reload(articles, article.id);
    expect(a).toMatchObject({
      status: "in_review",
      currentVersionId: v2.id,
      pendingAiVersionId: null,
    });
    // The window runs again; the publish date is 3 days away, so it stays.
    expect(a.approvalDueAt.getTime()).toBe(a.publishAt.getTime());
    expect(a.approvalDueAt.getTime()).toBeGreaterThan(before + REVIEW_GRACE_MS);
    expect((await reload(articleVersions, v2.id)).gateStatus).toBe("passed");
    expect(await reload(revisionRequests, requestId)).toMatchObject({
      status: "done",
      resultVersionId: v2.id,
    });
    expect(await quotaOf(site)).toMatchObject({ used: 1 });
    state = await revisionState(a);
    expect(state).toMatchObject({ active: null, failed: null, pending: null });
    const [ev] = await eventsOf(site);
    expect(ev).toMatchObject({ code: "revision_done", articleId: article.id });
    expect(ev.params).toEqual({ title: expect.any(String), pending: false });
  });

  it("gives the customer a day to read it when the publish date is close", async () => {
    const { article, requestId } = await requested({ publishIn: 0.2 });
    const { send } = fakeSend();
    const { versionId } = await reviseArticle(requestId, {
      sdk: fakeAnthropic(() => revised()).sdk,
      send,
    });
    const before = Date.now();
    await factCheckRevision(article.id, versionId, requestId, { sdk: passingCheck().sdk, send });
    const a = await reload(articles, article.id);
    expect(a.approvalDueAt.getTime()).toBeGreaterThanOrEqual(before + REVIEW_GRACE_MS);
  });

  it("one targeted repair, then the revision fails: the unit goes back, the text stays", async () => {
    const { site, article, version, requestId } = await requested();
    // A meta description too short to pass lint, both times.
    const bad = revised({ meta_description: "Za krótko." });
    const writer = fakeAnthropic(() => bad);
    const { sent, send } = fakeSend();
    expect(await reviseArticle(requestId, { sdk: writer.sdk, send })).toMatchObject({
      outcome: "repair",
      cause: "lint",
    });
    expect(sent.at(-1)).toMatchObject({ queue: QUEUES.ARTICLE_REVISE, requestId });
    const repair = (await runsOf(article.id)).at(-1);
    expect(repair).toMatchObject({ kind: "lint_retry", revisionRequestId: requestId });
    expect(repair.input.mode).toBe("repair");
    expect(repair.input.writer_input.revision.customer_request).toBe(SHORTER);

    expect(await reviseArticle(requestId, { sdk: writer.sdk, send })).toMatchObject({
      outcome: "revision_failed",
      reason: "lint",
    });
    expect(writer.sent).toHaveLength(2);
    // The repair continued the conversation with the failures.
    expect(writer.sent[1].params.messages).toHaveLength(3);
    const a = await reload(articles, article.id);
    expect(a).toMatchObject({ status: "in_review", currentVersionId: version.id });
    expect(a.approvalDueAt).not.toBeNull();
    expect(await reload(revisionRequests, requestId)).toMatchObject({
      status: "failed",
      error: "lint",
    });
    expect(await quotaOf(site)).toMatchObject({ used: 0 });
    const state = await revisionState(a);
    expect(state.failed?.id).toBe(requestId);
    expect(state.active).toBeNull();
  });

  it("after the job's last retry the revision fails the same way", async () => {
    const { site, article, version, requestId } = await requested();
    expect(await failRevision(requestId, "article revise: overloaded")).toMatchObject({
      outcome: "revision_failed",
    });
    expect(await reload(articles, article.id)).toMatchObject({
      status: "in_review",
      currentVersionId: version.id,
    });
    expect(await quotaOf(site)).toMatchObject({ used: 0 });
    expect(await failRevision(requestId, "again")).toEqual({ skipped: "settled" });
    expect(await quotaOf(site)).toMatchObject({ used: 0 });
    // One event, not one per call.
    const evs = await eventsOf(site);
    expect(evs.map((e) => e.code)).toEqual(["revision_failed"]);
    expect(evs[0].params.title).toBe(version.title);
  });
});

describe("an AI version after the customer's own edit (R10)", () => {
  async function editedWhileRevising() {
    const g = goodArticle();
    const ctx = await reviewArticle({
      body: `${g.body_markdown}\n\nPrzegląd kosztuje [TK: cena] zł. Umów się telefonicznie.`,
    });
    const { site, user, article, version } = ctx;
    const { requestId } = await requestRevision(
      {
        siteId: site.id,
        articleId: article.id,
        baseVersionId: version.id,
        text: SHORTER,
        userId: user.id,
      },
      { send: fakeSend().send },
    );
    // The customer fills the marker in while the AI works.
    const { version: mine } = await resolveTkMarker({
      siteId: site.id,
      articleId: article.id,
      baseVersionId: version.id,
      raw: "[TK: cena]",
      value: "200",
      userId: user.id,
    });
    expect((await reload(articles, article.id)).status).toBe("revising");
    const { send } = fakeSend();
    const { versionId } = await reviseArticle(requestId, {
      sdk: fakeAnthropic(() => revised()).sdk,
      send,
    });
    expect(
      await factCheckRevision(article.id, versionId, requestId, { sdk: passingCheck().sdk, send }),
    ).toEqual({ outcome: "pending", versionId });
    return { ...ctx, mine, aiVersionId: versionId };
  }

  it("keeps the customer's text and offers the AI version; applying it replaces their text", async () => {
    const { site, user, article, mine, aiVersionId } = await editedWhileRevising();
    let a = await reload(articles, article.id);
    expect(a).toMatchObject({
      status: "in_review",
      currentVersionId: mine.id,
      pendingAiVersionId: aiVersionId,
    });
    expect((await revisionState(a)).pending.id).toBe(aiVersionId);
    const dueBefore = a.approvalDueAt.getTime();

    const args = { siteId: site.id, articleId: article.id, userId: user.id };
    await expect(applyPendingVersion({ ...args, versionId: mine.id })).rejects.toMatchObject({
      code: "conflict",
    });
    await applyPendingVersion({ ...args, versionId: aiVersionId });
    a = await reload(articles, article.id);
    expect(a).toMatchObject({
      status: "in_review",
      currentVersionId: aiVersionId,
      pendingAiVersionId: null,
      approvedVersionId: null,
    });
    expect(a.approvalDueAt.getTime()).toBe(dueBefore);
  });

  it("approving keeps the customer's text and drops the waiting AI version (D93)", async () => {
    const { site, user, article, mine, aiVersionId } = await editedWhileRevising();
    await approveArticle({
      siteId: site.id,
      articleId: article.id,
      versionId: mine.id,
      userId: user.id,
    });
    expect(await reload(articles, article.id)).toMatchObject({
      status: "approved",
      approvedVersionId: mine.id,
      approvedBy: "customer",
      pendingAiVersionId: null,
    });
    const args = { siteId: site.id, articleId: article.id, userId: user.id };
    await expect(applyPendingVersion({ ...args, versionId: aiVersionId })).rejects.toMatchObject({
      code: "conflict",
    });
    const actions = (await db().select().from(auditLog).where(eq(auditLog.siteId, site.id))).map(
      (r) => r.action,
    );
    expect(actions).toContain("article.ai_version_discarded");
  });

  it("when the window ends, an auto-publish site publishes the customer's text (D93)", async () => {
    const { site, article, mine } = await editedWhileRevising();
    const past = new Date(Date.now() - 60 * 60 * 1000);
    await db().update(sites).set({ connectionStatus: "connected" }).where(eq(sites.id, site.id));
    await db()
      .update(articles)
      .set({ publishAt: past, approvalDueAt: past })
      .where(eq(articles.id, article.id));
    const out = await startPublish(article.id, { wakeup: async () => {} });
    expect(out.outcome).toBe("queued");
    expect(await reload(articles, article.id)).toMatchObject({
      status: "publishing",
      approvedVersionId: mine.id,
      approvedBy: "system",
      pendingAiVersionId: null,
    });
  });

  it("discarding keeps the customer's text", async () => {
    const { site, user, article, mine, aiVersionId } = await editedWhileRevising();
    await discardPendingVersion({
      siteId: site.id,
      articleId: article.id,
      versionId: aiVersionId,
      userId: user.id,
    });
    expect(await reload(articles, article.id)).toMatchObject({
      currentVersionId: mine.id,
      pendingAiVersionId: null,
    });
  });
});
