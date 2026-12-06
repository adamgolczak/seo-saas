// [TK] repair at the auto-publish date (D74, D75, step 7b): a Sonnet repair
// through the revision path, then removing the sentences with markers, then
// waiting for the customer. Never on manual sites, at most once per article.
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import {
  articleChecks,
  articles,
  articleVersions,
  outboxCommands,
  revisionQuota,
  revisionRequests,
  siteEvents,
  sites,
} from "@/db/schema/index.js";
import { startPublish } from "@/lib/articles/publish.js";
import { saveApprovalSettings } from "@/lib/planning/calendar.js";
import { factCheckRevision, failRevision, reviseArticle } from "@/lib/articles/revision.js";
import { findTk } from "@/lib/articles/markdown.js";
import { QUEUES } from "@/jobs/queues.js";
import { closeDb, getDb, resetDb } from "../helpers/db.js";
import { reviewArticle } from "../helpers/review.js";
import { fakeAnthropic, goodArticle } from "../helpers/writer.js";

beforeEach(resetDb);
afterAll(closeDb);

const HOUR = 60 * 60 * 1000;
const TK_SENTENCE = "Przegląd w naszej firmie kosztuje [TK: cena przeglądu] zł.";
// After a sentence no FAQ answer copies (FAQ answers match the body, D95).
const bodyWithTk = () =>
  goodArticle().body_markdown.replace(
    "odprowadzenie spalin.",
    `odprowadzenie spalin. ${TK_SENTENCE}`,
  );

const reload = async (table, id) => (await getDb().select().from(table).where(eq(table.id, id)))[0];

function fakeSend() {
  const sent = [];
  return { sent, send: async (queue, data) => sent.push({ queue, ...data }) };
}

const passingCheck = () =>
  fakeAnthropic(() => ({
    claims: [{ id: "c1", claim: "Przegląd robi się raz w roku.", verdict: "supported" }],
    red_flags: [],
    style_notes: [],
  }));

/** An auto-publish article with a [TK] marker, its publish hour an hour ago. */
async function dueWithTk({ manual = false, body = bodyWithTk() } = {}) {
  const ctx = await reviewArticle({ manual, body });
  const publishAt = new Date(Date.now() - HOUR);
  await getDb()
    .update(sites)
    .set({ connectionStatus: "connected" })
    .where(eq(sites.id, ctx.site.id));
  await getDb()
    .update(articles)
    .set({ publishAt, approvalDueAt: manual ? null : publishAt })
    .where(eq(articles.id, ctx.article.id));
  return ctx;
}

const noWakeup = async () => {};
const repairRequest = async (articleId) =>
  (
    await getDb()
      .select()
      .from(revisionRequests)
      .where(and(eq(revisionRequests.articleId, articleId), eq(revisionRequests.kind, "tk_repair")))
  )[0];
const eventCodes = async (siteId) =>
  (await getDb().select().from(siteEvents).where(eq(siteEvents.siteId, siteId))).map((e) => e.code);

describe("starting the repair", () => {
  it("turns a due article with markers into a tk_repair revision, without quota", async () => {
    const { article, version, site } = await dueWithTk();
    const { sent, send } = fakeSend();
    expect((await startPublish(article.id, { send, wakeup: noWakeup })).outcome).toBe("tk_repair");
    const req = await repairRequest(article.id);
    expect(req).toMatchObject({ status: "queued", requestedBy: null, baseVersionId: version.id });
    expect(await reload(articles, article.id)).toMatchObject({
      status: "revising",
      approvalDueAt: null,
    });
    expect(sent).toEqual([
      { queue: QUEUES.ARTICLE_REVISE, articleId: article.id, requestId: req.id },
    ]);
    expect(
      await getDb().select().from(revisionQuota).where(eq(revisionQuota.siteId, site.id)),
    ).toEqual([]);
    expect(
      await getDb().select().from(outboxCommands).where(eq(outboxCommands.articleId, article.id)),
    ).toEqual([]);
  });

  it("never on manual sites: they wait for the customer (D74)", async () => {
    const { article, version, site } = await dueWithTk({ manual: true });
    // Manual, approved with a marker typed in later: still no repair.
    await getDb()
      .update(articles)
      .set({ status: "approved", approvedVersionId: version.id })
      .where(eq(articles.id, article.id));
    const { sent, send } = fakeSend();
    expect((await startPublish(article.id, { send, wakeup: noWakeup })).outcome).toBe("tk");
    expect(sent).toEqual([]);
    expect(await eventCodes(site.id)).not.toContain("article_tk_waiting");
  });
});

describe("the repair", () => {
  async function repairing(opts) {
    const ctx = await dueWithTk(opts);
    await startPublish(ctx.article.id, { send: fakeSend().send, wakeup: noWakeup });
    return { ...ctx, req: await repairRequest(ctx.article.id) };
  }

  it("a clean Sonnet repair is approved and publishes at the next sweep", async () => {
    const { article, site, req } = await repairing();
    const writer = fakeAnthropic(() => goodArticle());
    const { send } = fakeSend();
    const res = await reviseArticle(req.id, { sdk: writer.sdk, send });
    expect(res).toMatchObject({ outcome: "lint_passed" });
    // The writer got the repair instruction in revision mode.
    expect(JSON.stringify(writer.sent[0].params.messages)).toContain(
      "Before publishing, remove every [TK: ...] marker",
    );

    await factCheckRevision(article.id, res.versionId, req.id, { sdk: passingCheck().sdk, send });
    const a = await reload(articles, article.id);
    expect(a).toMatchObject({
      status: "approved",
      currentVersionId: res.versionId,
      approvedVersionId: res.versionId,
    });
    expect(await eventCodes(site.id)).toContain("article_tk_repaired");
    expect((await startPublish(article.id, { wakeup: noWakeup })).outcome).toBe("queued");
  });

  it("a site that switched to manual while the repair ran waits for the customer (M5 review #6)", async () => {
    const { article, site, req } = await repairing();
    const writer = fakeAnthropic(() => goodArticle());
    const { send } = fakeSend();
    const res = await reviseArticle(req.id, { sdk: writer.sdk, send });
    // The customer switches to "always wait" before the repair's fact check ends.
    await getDb().update(sites).set({ approvalMode: "always_manual" }).where(eq(sites.id, site.id));
    await factCheckRevision(article.id, res.versionId, req.id, { sdk: passingCheck().sdk, send });
    const a = await reload(articles, article.id);
    expect(a).toMatchObject({
      status: "in_review",
      currentVersionId: res.versionId,
      approvedVersionId: null,
      approvalDueAt: null,
      requiresManualApproval: true,
    });
    // Nothing due: it waits for the customer.
    expect((await startPublish(article.id, { wakeup: noWakeup })).outcome).toBe("status");
  });

  it("switching to manual sends a system approval back to review; publishing refuses it", async () => {
    const { article, site, req, user } = await repairing();
    await failRevision(req.id, "article revise: overloaded"); // fallback approves it
    let a = await reload(articles, article.id);
    expect(a).toMatchObject({ status: "approved", approvedBy: "system" });

    // Publishing refuses a system approval on a site that turned manual.
    await getDb().update(sites).set({ approvalMode: "always_manual" }).where(eq(sites.id, site.id));
    expect((await startPublish(article.id, { wakeup: noWakeup })).outcome).toBe("manual");
    await getDb()
      .update(sites)
      .set({ approvalMode: "auto_after_days" })
      .where(eq(sites.id, site.id));

    // Saving "always wait" moves it back to review.
    await saveApprovalSettings({ siteId: site.id, approvalMode: "always_manual", userId: user.id });
    a = await reload(articles, article.id);
    expect(a).toMatchObject({
      status: "in_review",
      approvedVersionId: null,
      approvedBy: null,
      requiresManualApproval: true,
    });
  });

  it("a failed repair falls back to removing the sentences with markers (D75)", async () => {
    const { article, version, site, req } = await repairing();
    await failRevision(req.id, "article revise: overloaded");
    const a = await reload(articles, article.id);
    expect(a.status).toBe("approved");
    expect(a.approvedVersionId).not.toBe(version.id);
    const v = await reload(articleVersions, a.approvedVersionId);
    expect(v).toMatchObject({
      origin: "ai_revision",
      gateStatus: "passed",
      parentVersionId: version.id,
    });
    expect(v.bodyMarkdown).not.toContain("[TK:");
    expect(v.bodyMarkdown).not.toContain("kosztuje");
    expect(v.bodyMarkdown).toContain("Zwykle około godziny.");
    const [check] = await getDb()
      .select()
      .from(articleChecks)
      .where(eq(articleChecks.articleVersionId, v.id));
    expect(check).toMatchObject({ kind: "lint", ok: true });
    expect(
      await getDb().select().from(revisionQuota).where(eq(revisionQuota.siteId, site.id)),
    ).toEqual([]);
    expect(await eventCodes(site.id)).toContain("article_tk_repaired");
    expect((await startPublish(article.id, { wakeup: noWakeup })).outcome).toBe("queued");
  });

  it("a repair that keeps a marker gets the same fallback", async () => {
    const { article, req } = await repairing();
    const writer = fakeAnthropic(() => goodArticle({ body_markdown: bodyWithTk() }));
    const { send } = fakeSend();
    const res = await reviseArticle(req.id, { sdk: writer.sdk, send });
    await factCheckRevision(article.id, res.versionId, req.id, { sdk: passingCheck().sdk, send });
    const a = await reload(articles, article.id);
    expect(a.status).toBe("approved");
    const v = await reload(articleVersions, a.approvedVersionId);
    expect(v.parentVersionId).toBe(res.versionId);
    expect(findTk(v)).toEqual([]);
  });

  it("with nothing left to publish, the article waits for the customer", async () => {
    const { article, site, req } = await repairing({ body: "[TK: cały tekst]" });
    await failRevision(req.id, "article revise: overloaded");
    const a = await reload(articles, article.id);
    expect(a).toMatchObject({ status: "in_review", approvalDueAt: null, approvedVersionId: null });
    expect((await reload(revisionRequests, req.id)).status).toBe("failed");
    expect(await eventCodes(site.id)).toContain("article_tk_waiting");
    // No second repair: the sweep leaves it alone.
    expect((await startPublish(article.id, { wakeup: noWakeup })).outcome).toBe("status");
  });

  it("the customer's edit during the repair stands", async () => {
    const { article, version, req, user, site } = await repairing();
    const [mine] = await getDb()
      .insert(articleVersions)
      .values({
        articleId: article.id,
        versionNo: 2,
        origin: "customer_edit",
        title: version.title,
        bodyMarkdown: goodArticle().body_markdown,
        gateStatus: "passed",
        createdBy: user.id,
      })
      .returning();
    await getDb()
      .update(articles)
      .set({ currentVersionId: mine.id })
      .where(eq(articles.id, article.id));
    await failRevision(req.id, "article revise: overloaded");
    const a = await reload(articles, article.id);
    expect(a).toMatchObject({ status: "in_review", currentVersionId: mine.id });
    expect(await eventCodes(site.id)).not.toContain("article_tk_repaired");
  });
});
