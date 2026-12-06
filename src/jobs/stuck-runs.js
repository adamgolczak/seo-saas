// Stuck-run sweep (docs/ux-plan.md section 4), part of the 10-minute
// `maintenance` job. A brief or plan run that made no progress for 15 min
// and has no live job left (a worker crash, a job that expired on its last
// attempt) is queued once more; if it gets stuck again it is marked failed,
// which the customer sees as a calm error and the admin with the reason.
// Runs whose job is still waiting or retrying are left to pg-boss.
import { and, desc, eq, inArray, isNull, lt, max, sql } from "drizzle-orm";
import { getDb } from "../db/index.js";
import {
  articleRuns,
  articles,
  articleVersions,
  briefRuns,
  planRuns,
  revisionRequests,
} from "../db/schema/index.js";
import { markFailed } from "../lib/articles/failure.js";
import { inBatch } from "../lib/articles/writer.js";
import { failRevision } from "../lib/articles/revision.js";
import { ACTIVE_STATUSES as BRIEF_ACTIVE, failRun as failBriefRun } from "../lib/brief/runs.js";
import { ACTIVE_STATUSES as PLAN_ACTIVE, failRun as failPlanRun } from "../lib/planning/runs.js";
import { STUCK_AFTER_MS } from "../lib/progress.js";
import { hasLiveArticleJob, hasLiveJob } from "./live.js";
import { sendJob } from "./producer.js";
import { QUEUES } from "./queues.js";

export const STUCK_ERROR = "stuck: no progress for 15 minutes after one retry";

/** The queue a brief run's next step runs on. */
const briefQueue = (run) =>
  run.request.startsWith("field:") || run.crawl || run.status === "running"
    ? QUEUES.BRIEF_GENERATE
    : QUEUES.BRIEF_CRAWL;

/** The queue a plan run runs on. */
const planQueue = (run) => (run.mode === "seeds" ? QUEUES.PLAN_SEEDS : QUEUES.PLAN_RUN);

const KINDS = [
  { table: briefRuns, active: BRIEF_ACTIVE, queue: briefQueue, fail: failBriefRun },
  { table: planRuns, active: PLAN_ACTIVE, queue: planQueue, fail: failPlanRun },
];

/** Returns how many runs it re-queued or failed. */
export async function sweepStuckRuns({
  db = getDb(),
  now = Date.now(),
  liveJob = hasLiveJob,
  send = sendJob,
} = {}) {
  const before = new Date(now - STUCK_AFTER_MS);
  let count = 0;
  for (const kind of KINDS) {
    const rows = await db
      .select()
      .from(kind.table)
      .where(and(inArray(kind.table.status, kind.active), lt(kind.table.updatedAt, before)));
    for (const run of rows) {
      const queue = kind.queue(run);
      if (await liveJob(queue, run.id)) continue;
      if (run.sweptAt) {
        await kind.fail(run.id, STUCK_ERROR, db);
      } else {
        await db.transaction(async (tx) => {
          await tx
            .update(kind.table)
            .set({ sweptAt: new Date(now) })
            .where(and(eq(kind.table.id, run.id), inArray(kind.table.status, kind.active)));
          await send(queue, { runId: run.id }, { singletonKey: run.id }, tx);
        });
      }
      count += 1;
    }
  }
  return count;
}

// ---------------------------------------------------------------------------
// Articles (M5 review #3)

export const STUCK_ARTICLE_ERROR = "stuck: no progress for 15 minutes and no live job";

/** Newest activity of an article's runs (created or finished), or null. */
async function lastRunActivity(db, articleId) {
  const [row] = await db
    .select({
      at: max(
        sql`greatest(${articleRuns.createdAt}, coalesce(${articleRuns.finishedAt}, ${articleRuns.createdAt}))`,
      ),
    })
    .from(articleRuns)
    .where(eq(articleRuns.articleId, articleId));
  return row?.at ? new Date(row.at) : null;
}

/** True while the article's latest write or fix run waits in an Anthropic batch (up to 24 h). */
async function writeInBatch(db, articleId) {
  const [run] = await db
    .select()
    .from(articleRuns)
    .where(
      and(
        eq(articleRuns.articleId, articleId),
        inArray(articleRuns.kind, ["write", "lint_retry"]),
        isNull(articleRuns.revisionRequestId),
      ),
    )
    .orderBy(desc(articleRuns.createdAt))
    .limit(1);
  return run?.status === "running" && (await inBatch(db, run));
}

/**
 * A revision (or `[TK]` repair) with no live job: its pending run is queued
 * once more; stuck again, it fails (the unit goes back, the article returns
 * to review with the text it had).
 */
async function sweepStuckRevision(db, article, { now, send }) {
  const [req] = await db
    .select()
    .from(revisionRequests)
    .where(
      and(
        eq(revisionRequests.articleId, article.id),
        inArray(revisionRequests.status, ["queued", "running"]),
      ),
    );
  if (!req) return false;
  if (req.sweptAt) {
    await failRevision(req.id, STUCK_ERROR, { now: new Date(now), db });
    return true;
  }
  await db.transaction(async (tx) => {
    const swept = await tx
      .update(revisionRequests)
      .set({ sweptAt: new Date(now) })
      .where(and(eq(revisionRequests.id, req.id), isNull(revisionRequests.sweptAt)))
      .returning({ id: revisionRequests.id });
    if (!swept.length) return;
    const [run] = await tx
      .select()
      .from(articleRuns)
      .where(eq(articleRuns.revisionRequestId, req.id))
      .orderBy(desc(articleRuns.createdAt))
      .limit(1);
    if (run && (run.status === "running" || run.status === "queued")) {
      await tx.update(articleRuns).set({ status: "queued" }).where(eq(articleRuns.id, run.id));
    }
    // The version waiting for its fact check: the checked one, or the one a
    // finished revision or fix run stored.
    let checkVersionId = run?.kind === "fact_check" ? run.baseVersionId : null;
    if (run && run.kind !== "fact_check" && run.status === "done") {
      const [version] = await tx
        .select({ id: articleVersions.id })
        .from(articleVersions)
        .where(eq(articleVersions.articleRunId, run.id));
      checkVersionId = version?.id ?? null;
    }
    if (checkVersionId) {
      await send(
        QUEUES.ARTICLE_FACT_CHECK,
        { articleId: article.id, versionId: checkVersionId, revisionRequestId: req.id },
        { singletonKey: checkVersionId },
        tx,
      );
    } else {
      await send(
        QUEUES.ARTICLE_REVISE,
        { articleId: article.id, requestId: req.id },
        { singletonKey: req.id },
        tx,
      );
    }
  });
  return true;
}

/**
 * Articles in `researching`, `writing` or `revising` with no activity for
 * 15 min and no live job on any article queue (a worker died during a job's
 * last attempt, so pg-boss expired it without running the handler). Writing
 * and research fail as `stuck` and are queued again at once by automatic
 * recovery (recovery.js); revisions are queued once more here. Runs waiting
 * in a batch are left alone. Returns how many articles it handled.
 */
export async function sweepStuckArticles({
  db = getDb(),
  now = Date.now(),
  liveJob = hasLiveArticleJob,
  send = sendJob,
} = {}) {
  const before = new Date(now - STUCK_AFTER_MS);
  const rows = await db
    .select()
    .from(articles)
    .where(
      and(
        inArray(articles.status, ["researching", "writing", "revising"]),
        lt(articles.updatedAt, before),
      ),
    );
  let count = 0;
  for (const article of rows) {
    const last = await lastRunActivity(db, article.id);
    if (last && last >= before) continue;
    if (await liveJob(article.id)) continue;
    if (article.status === "revising") {
      if (await sweepStuckRevision(db, article, { now, send })) count += 1;
      continue;
    }
    if (await writeInBatch(db, article.id)) continue;
    const out = await markFailed(article.id, STUCK_ARTICLE_ERROR, {
      kind: "stuck",
      immediate: true,
      now: new Date(now),
      db,
    });
    if (out.outcome) count += 1;
  }
  return count;
}
