// Automatic recovery of articles that failed for a reason other than their
// content (D92, M5 review #2 and #3), part of the 10-minute `maintenance`
// job. When `recovery_due_at` comes:
//
//   - retries left and the publish date still ahead: the step that failed is
//     queued again from its stored input (research, write or fix, fact check
//     or image), so nothing already bought is bought twice;
//   - otherwise the topic swaps out like D70 (swapOut): the next approved
//     topic takes the date and this one goes back to reserve.
//
// Nothing happens while `ARTICLE_PIPELINE` is off, for customers without
// access or on sites that aren't active (the article waits).
import { and, desc, eq, isNull, lte } from "drizzle-orm";
import { getDb } from "../../db/index.js";
import {
  articleRuns,
  articles,
  articleVersions,
  auditLog,
  customerAccess,
  sites,
} from "../../db/schema/index.js";
import { getConfig } from "../config.js";
import { logger } from "../logger.js";
import { sendJob } from "../../jobs/producer.js";
import { QUEUES } from "../../jobs/queues.js";
import { RECOVERY_DELAYS_MS } from "./failure.js";
import { loadArticle, swapOut } from "./writer.js";
import { reportSweepError } from "../incidents.js";

/** Failed articles whose recovery is due, on sites that may work now. */
export async function recoveryDueArticles(db, now) {
  const rows = await db
    .select({ id: articles.id })
    .from(articles)
    .innerJoin(sites, eq(sites.id, articles.siteId))
    .innerJoin(customerAccess, eq(customerAccess.customerId, sites.customerId))
    .where(
      and(
        eq(articles.status, "failed"),
        lte(articles.recoveryDueAt, now),
        eq(sites.status, "active"),
        isNull(sites.archivedAt),
        eq(customerAccess.hasAccess, true),
      ),
    )
    .orderBy(articles.recoveryDueAt);
  return rows.map((r) => r.id);
}

/**
 * The step to run again: `{ status, queue, data, options, runId }` (`runId`:
 * the failed run to set back to `queued`), or null when there's nothing to
 * resume (the topic then swaps out).
 */
export async function resumeStep(tx, article) {
  const [last] = await tx
    .select()
    .from(articleRuns)
    .where(and(eq(articleRuns.articleId, article.id), isNull(articleRuns.revisionRequestId)))
    .orderBy(desc(articleRuns.createdAt))
    .limit(1);
  const articleId = article.id;
  if (!article.researchPackId) {
    // A summary run with its input is reused (SERP and pages aren't bought again).
    return {
      status: "researching",
      queue: QUEUES.ARTICLE_RESEARCH,
      data: { articleId },
      options: { singletonKey: articleId },
      runId: last?.kind === "summary" && last.input && last.status !== "done" ? last.id : null,
    };
  }
  const writing = (queue, data, options = {}, runId = null) => ({
    status: "writing",
    queue,
    data: { articleId, ...data },
    options,
    runId,
  });
  if (!last || last.kind === "summary") return writing(QUEUES.ARTICLE_WRITE);
  if (last.kind === "write" || last.kind === "lint_retry") {
    if (last.status !== "done") return writing(QUEUES.ARTICLE_WRITE, {}, {}, last.id);
    // The reply is stored; its version waits for the fact check.
    const [version] = await tx
      .select({ id: articleVersions.id })
      .from(articleVersions)
      .where(eq(articleVersions.articleRunId, last.id));
    if (!version) return null;
    return writing(
      QUEUES.ARTICLE_FACT_CHECK,
      { versionId: version.id },
      { singletonKey: version.id },
    );
  }
  if (last.kind === "fact_check") {
    const versionId = last.baseVersionId;
    if (last.status !== "done") {
      return writing(
        QUEUES.ARTICLE_FACT_CHECK,
        { versionId },
        { singletonKey: versionId },
        last.id,
      );
    }
    // Passed (red flags would have queued a fix run after it): the image step.
    return writing(QUEUES.ARTICLE_IMAGE, { versionId }, { singletonKey: versionId });
  }
  return null;
}

/** Recover one article. Returns `{ outcome }`: `requeued`, `swapped_out` or skipped. */
export async function recoverArticle(
  articleId,
  { db = getDb(), now = new Date(), send = sendJob } = {},
) {
  return db.transaction(async (tx) => {
    const row = await loadArticle(tx, articleId, { lock: true });
    const a = row.article;
    if (a.status !== "failed" || !a.recoveryDueAt || new Date(a.recoveryDueAt) > now) {
      return { skipped: a.status };
    }
    const audit = (action, data) =>
      tx.insert(auditLog).values({
        actorKind: "system",
        customerId: a.customerId,
        siteId: a.siteId,
        action,
        data: { article: a.id, kind: a.failureKind, ...data },
      });
    const step =
      a.recoveryAttempts < RECOVERY_DELAYS_MS.length && new Date(a.publishAt) > now
        ? await resumeStep(tx, a)
        : null;
    if (!step) {
      const out = await swapOut(
        tx,
        row,
        `recovery: ${a.failureKind ?? "outage"}`,
        { now },
        {
          kind: a.failureKind ?? "outage",
        },
      );
      await audit("article.recovery_gave_up", { attempts: a.recoveryAttempts });
      return out;
    }
    await tx
      .update(articles)
      .set({ status: step.status, recoveryAttempts: a.recoveryAttempts + 1, recoveryDueAt: null })
      .where(eq(articles.id, a.id));
    if (step.runId) {
      await tx
        .update(articleRuns)
        .set({ status: "queued", finishedAt: null })
        .where(eq(articleRuns.id, step.runId));
    }
    await send(step.queue, step.data, step.options, tx);
    await audit("article.recovery_retry", { attempt: a.recoveryAttempts + 1, queue: step.queue });
    return { outcome: "requeued", queue: step.queue, attempt: a.recoveryAttempts + 1 };
  });
}

/**
 * Maintenance step: recover every due article. One article that throws is
 * logged and skipped, so it can't stop the others (M5 review #12).
 */
export async function recoverFailedArticles({
  db = getDb(),
  now = new Date(),
  send = sendJob,
  enabled,
  log = logger,
} = {}) {
  if (!(enabled ?? getConfig().articlePipeline)) return 0;
  let count = 0;
  for (const id of await recoveryDueArticles(db, now)) {
    try {
      const out = await recoverArticle(id, { db, now, send });
      if (out.outcome) count += 1;
    } catch (err) {
      log.error("article recovery failed", { articleId: id, err: err.message });
      await reportSweepError("recovery", { articleId: id, err }, db);
    }
  }
  return count;
}
