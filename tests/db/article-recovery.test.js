// Automatic recovery (D92, M5 review #2 and #3): an article that failed for a
// technical reason waits, is picked up again at 1 h, 6 h and 24 h from the
// step that failed, and only then swaps out; stuck articles (no progress, no
// live job) fail as `stuck` and are retried at once; stuck revisions are
// queued once more, then fail.
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { and, asc, eq } from "drizzle-orm";
import {
  apiCalls,
  articleRuns,
  articles,
  articleVersions,
  auditLog,
  calendarItems,
  providerBatches,
  researchPacks,
  revisionRequests,
  siteEvents,
  sites,
} from "@/db/schema/index.js";
import { handOffItem } from "@/lib/articles/handoff.js";
import { failArticle } from "@/lib/articles/writer.js";
import { failResearch } from "@/lib/articles/research.js";
import { RECOVERY_DELAYS_MS } from "@/lib/articles/failure.js";
import { recoverFailedArticles } from "@/lib/articles/recovery.js";
import { requestRevision } from "@/lib/articles/revision.js";
import { sweepStuckArticles } from "@/jobs/stuck-runs.js";
import { QUEUES } from "@/jobs/queues.js";
import { queryKey } from "@/lib/gates.js";
import { closeDb, getDb, resetDb } from "../helpers/db.js";
import { plannedSite } from "../helpers/planning.js";
import { reviewArticle } from "../helpers/review.js";

beforeEach(resetDb);
afterAll(closeDb);

const db = () => getDb();
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const reload = async (table, id) => (await db().select().from(table).where(eq(table.id, id)))[0];

function fakeSend() {
  const sent = [];
  return { sent, send: async (queue, data, opts) => sent.push({ queue, ...data, opts }) };
}

const runsOf = (articleId) =>
  db()
    .select()
    .from(articleRuns)
    .where(eq(articleRuns.articleId, articleId))
    .orderBy(asc(articleRuns.createdAt));
const eventsOf = (siteId, code) =>
  db()
    .select()
    .from(siteEvents)
    .where(and(eq(siteEvents.siteId, siteId), eq(siteEvents.code, code)));

/** A handed-off article (`researching`); `pack`: research done, now `writing`. */
async function pipelineArticle({ publishIn = 3, pack = true } = {}) {
  const ctx = await plannedSite();
  await db().update(sites).set({ status: "active" }).where(eq(sites.id, ctx.site.id));
  const now = new Date();
  const [it] = await db()
    .insert(calendarItems)
    .values({
      siteId: ctx.site.id,
      customerId: ctx.site.customerId,
      origin: "planner",
      primaryKeyword: "przegląd pieca",
      primaryQueryKey: queryKey("przegląd pieca"),
      job: { id: "x", primary_keyword: "przegląd pieca", suggested_title: "Przegląd pieca" },
      status: "scheduled",
      scheduledPublishAt: new Date(now.getTime() + publishIn * DAY),
      writeStartAt: new Date(now.getTime() - 0.1 * DAY),
    })
    .returning();
  await handOffItem(it.id, { send: fakeSend().send });
  const [a] = await db().select().from(articles).where(eq(articles.calendarItemId, it.id));
  if (pack) {
    const [p] = await db()
      .insert(researchPacks)
      .values({ articleId: a.id, sourceMode: "mixed", serpNotes: "", sources: [], serpRaw: {} })
      .returning();
    await db()
      .update(articles)
      .set({ status: "writing", researchPackId: p.id })
      .where(eq(articles.id, a.id));
  }
  return { ...ctx, article: await reload(articles, a.id), item: it };
}

async function writeRun(articleId, values = {}) {
  const [run] = await db()
    .insert(articleRuns)
    .values({ articleId, kind: "write", input: { job: {} }, status: "running", ...values })
    .returning();
  return run;
}

describe("automatic recovery of technical failures (D92)", () => {
  it("retries the failed step at 1 h, 6 h and 24 h, then swaps the topic out", async () => {
    const { site, article, item } = await pipelineArticle();
    const run = await writeRun(article.id);
    const t0 = new Date();
    await failArticle(article.id, "article write: overloaded", { now: t0 });

    let a = await reload(articles, article.id);
    expect(a).toMatchObject({ status: "failed", failureKind: "outage", recoveryAttempts: 0 });
    expect(a.recoveryDueAt.getTime()).toBe(t0.getTime() + HOUR);
    expect((await reload(calendarItems, item.id)).status).toBe("handed_off");
    expect(await eventsOf(site.id, "article_delayed")).toHaveLength(1);

    // Not due yet: nothing happens.
    const { sent, send } = fakeSend();
    expect(await recoverFailedArticles({ now: t0, send, enabled: true })).toBe(0);

    let at = t0;
    for (let i = 0; i < RECOVERY_DELAYS_MS.length; i += 1) {
      at = new Date(at.getTime() + RECOVERY_DELAYS_MS[i]);
      expect(await recoverFailedArticles({ now: at, send, enabled: true })).toBe(1);
      a = await reload(articles, article.id);
      expect(a).toMatchObject({ status: "writing", recoveryAttempts: i + 1, recoveryDueAt: null });
      expect((await reload(articleRuns, run.id)).status).toBe("queued");
      expect(sent.at(-1)).toMatchObject({ queue: QUEUES.ARTICLE_WRITE, articleId: article.id });
      await failArticle(article.id, "article write: overloaded", { now: at });
    }
    // Retries used up: swapped out at the next sweep, the topic back in reserve.
    a = await reload(articles, article.id);
    expect(a.recoveryDueAt.getTime()).toBe(at.getTime());
    expect(await recoverFailedArticles({ now: at, send, enabled: true })).toBe(1);
    a = await reload(articles, article.id);
    expect(a).toMatchObject({ status: "failed", failureKind: "outage", recoveryDueAt: null });
    expect(await reload(calendarItems, item.id)).toMatchObject({
      status: "skipped",
      skipReason: "write_failed",
    });
    const reserve = await db()
      .select()
      .from(calendarItems)
      .where(and(eq(calendarItems.siteId, site.id), eq(calendarItems.status, "reserve")));
    expect(reserve).toHaveLength(1);
    const [swapped] = await eventsOf(site.id, "article_swapped");
    expect(swapped.params).toMatchObject({ technical: true, toReserve: true });
    // The customer was told once that it's delayed.
    expect(await eventsOf(site.id, "article_delayed")).toHaveLength(1);
    const actions = (await db().select().from(auditLog)).map((r) => r.action);
    expect(actions.filter((x) => x === "article.recovery_retry")).toHaveLength(3);
    expect(actions).toContain("article.recovery_gave_up");
  });

  it("swaps out at once when the publish date has passed, and waits while the pipeline is off", async () => {
    const { article, item } = await pipelineArticle({ publishIn: 0.02 }); // about 30 min
    await failArticle(article.id, "boom", { kind: "permanent" });
    const later = new Date(Date.now() + 2 * HOUR);
    const { send } = fakeSend();
    expect(await recoverFailedArticles({ now: later, send, enabled: false })).toBe(0);
    expect(await recoverFailedArticles({ now: later, send, enabled: true })).toBe(1);
    expect(await reload(articles, article.id)).toMatchObject({
      status: "failed",
      failureKind: "permanent",
      recoveryDueAt: null,
    });
    expect((await reload(calendarItems, item.id)).status).toBe("skipped");
  });

  it("resumes research with its stored input", async () => {
    const { article } = await pipelineArticle({ pack: false });
    const [summary] = await db()
      .insert(articleRuns)
      .values({ articleId: article.id, kind: "summary", input: { pages: [] }, status: "running" })
      .returning();
    await failResearch(article.id, "summary: timeout");
    expect((await reload(articleRuns, summary.id)).status).toBe("failed");
    const { sent, send } = fakeSend();
    await recoverFailedArticles({ now: new Date(Date.now() + 2 * HOUR), send, enabled: true });
    expect((await reload(articles, article.id)).status).toBe("researching");
    expect((await reload(articleRuns, summary.id)).status).toBe("queued");
    expect(sent).toEqual([
      expect.objectContaining({ queue: QUEUES.ARTICLE_RESEARCH, articleId: article.id }),
    ]);
  });

  it("resumes a fact check, or the image step after a passed one", async () => {
    const { article } = await pipelineArticle();
    const write = await writeRun(article.id, { status: "done" });
    const [v] = await db()
      .insert(articleVersions)
      .values({
        articleId: article.id,
        versionNo: 1,
        origin: "ai_draft",
        articleRunId: write.id,
        title: "Przegląd pieca",
        bodyMarkdown: "Tekst.",
      })
      .returning();
    const later = () => new Date(Date.now() + 2 * HOUR);

    // The write is stored but its fact check never started.
    await failArticle(article.id, "stuck");
    let { sent, send } = fakeSend();
    await recoverFailedArticles({ now: later(), send, enabled: true });
    expect(sent.at(-1)).toMatchObject({ queue: QUEUES.ARTICLE_FACT_CHECK, versionId: v.id });

    // The fact check failed on its last retry: the same run again.
    const [check] = await db()
      .insert(articleRuns)
      .values({ articleId: article.id, kind: "fact_check", baseVersionId: v.id, status: "running" })
      .returning();
    await failArticle(article.id, "fact check: overloaded");
    ({ sent, send } = fakeSend());
    await db()
      .update(articles)
      .set({ recoveryDueAt: new Date() })
      .where(eq(articles.id, article.id));
    await recoverFailedArticles({ now: later(), send, enabled: true });
    expect(sent.at(-1)).toMatchObject({ queue: QUEUES.ARTICLE_FACT_CHECK, versionId: v.id });
    expect((await reload(articleRuns, check.id)).status).toBe("queued");

    // The fact check passed and the image step died: the image step again.
    await db().update(articleRuns).set({ status: "done" }).where(eq(articleRuns.id, check.id));
    await failArticle(article.id, "stuck");
    ({ sent, send } = fakeSend());
    await db()
      .update(articles)
      .set({ recoveryDueAt: new Date() })
      .where(eq(articles.id, article.id));
    await recoverFailedArticles({ now: later(), send, enabled: true });
    expect(sent.at(-1)).toMatchObject({ queue: QUEUES.ARTICLE_IMAGE, versionId: v.id });
  });
});

describe("stuck articles (M5 review #3)", () => {
  const in20 = () => Date.now() + 20 * MIN;

  it("an article with no live job fails as stuck and is retried at once, without a delay notice", async () => {
    const { site, article } = await pipelineArticle();
    const run = await writeRun(article.id);
    const { sent, send } = fakeSend();

    // A live job: left alone. Recent activity: left alone.
    expect(await sweepStuckArticles({ now: in20(), liveJob: async () => true, send })).toBe(0);
    expect(await sweepStuckArticles({ liveJob: async () => false, send })).toBe(0);

    const now = in20();
    expect(await sweepStuckArticles({ now, liveJob: async () => false, send })).toBe(1);
    const a = await reload(articles, article.id);
    expect(a).toMatchObject({ status: "failed", failureKind: "stuck" });
    expect(a.recoveryDueAt.getTime()).toBe(now);
    expect(await eventsOf(site.id, "article_delayed")).toHaveLength(0);

    await recoverFailedArticles({ now: new Date(now), send, enabled: true });
    expect((await reload(articles, article.id)).status).toBe("writing");
    expect((await reload(articleRuns, run.id)).status).toBe("queued");
    expect(sent.at(-1)).toMatchObject({ queue: QUEUES.ARTICLE_WRITE });
  });

  it("leaves a write that waits in a batch alone", async () => {
    const { site, article } = await pipelineArticle();
    const [batch] = await db()
      .insert(providerBatches)
      .values({
        provider: "anthropic",
        providerBatchId: "msgbatch_1",
        status: "in_progress",
        requestCount: 1,
      })
      .returning();
    const [call] = await db()
      .insert(apiCalls)
      .values({
        customerId: site.customerId,
        siteId: site.id,
        articleId: article.id,
        provider: "anthropic",
        operation: "messages.batch",
        purpose: "write",
        costScope: "customer",
        model: "claude-sonnet-5-5",
        providerBatchId: batch.id,
        outcome: "pending",
      })
      .returning();
    await writeRun(article.id, { apiCallId: call.id });
    const { send } = fakeSend();
    expect(await sweepStuckArticles({ now: in20(), liveJob: async () => false, send })).toBe(0);
    expect((await reload(articles, article.id)).status).toBe("writing");
  });

  it("a stuck revision is queued once more, then fails and gives the unit back", async () => {
    const { site, user, article, version } = await reviewArticle();
    const { send: quiet } = fakeSend();
    const { requestId } = await requestRevision(
      {
        siteId: site.id,
        articleId: article.id,
        baseVersionId: version.id,
        text: "Krótszy wstęp.",
        userId: user.id,
      },
      { send: quiet },
    );
    const [run] = await db()
      .insert(articleRuns)
      .values({
        articleId: article.id,
        kind: "revision",
        revisionRequestId: requestId,
        baseVersionId: version.id,
        input: {},
        status: "running",
      })
      .returning();
    const { sent, send } = fakeSend();
    const liveJob = async () => false;

    expect(await sweepStuckArticles({ now: in20(), liveJob, send })).toBe(1);
    expect((await reload(revisionRequests, requestId)).sweptAt).not.toBeNull();
    expect((await reload(articleRuns, run.id)).status).toBe("queued");
    expect(sent).toEqual([
      expect.objectContaining({ queue: QUEUES.ARTICLE_REVISE, requestId, articleId: article.id }),
    ]);
    expect((await reload(articles, article.id)).status).toBe("revising");

    expect(await sweepStuckArticles({ now: in20(), liveJob, send })).toBe(1);
    expect((await reload(revisionRequests, requestId)).status).toBe("failed");
    expect((await reload(articles, article.id)).status).toBe("in_review");
  });
});
