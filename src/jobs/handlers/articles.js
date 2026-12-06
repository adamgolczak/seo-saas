// Article pipeline jobs (M5). On a permanent error or after its last retry an
// article fails and waits for automatic recovery (D92, failure.js); until
// then pg-boss retries.
import { QUEUE_OPTIONS, QUEUES } from "../queues.js";
import { failResearch, researchArticle } from "../../lib/articles/research.js";
import {
  acceptBatchResult,
  factCheckArticle,
  failArticle,
  WRITER_MAX_TOKENS,
  writeArticle,
} from "../../lib/articles/writer.js";
import { imageArticle, passWithoutImage } from "../../lib/articles/image.js";
import { failImageRequest, runImageRequest } from "../../lib/articles/image-change.js";
import { factCheckRevision, failRevision, reviseArticle } from "../../lib/articles/revision.js";
import { pollBatches } from "../../lib/ai/batch.js";
import { publishDue } from "../../lib/articles/publish.js";
import { indexChecksDue } from "../../lib/articles/indexing.js";
import { getConfig } from "../../lib/config.js";
import { failureKindOf } from "../../lib/articles/failure.js";

export const articleResearch = (log) => {
  const limit = QUEUE_OPTIONS[QUEUES.ARTICLE_RESEARCH].retryLimit;
  return async ([job]) => {
    const { articleId } = job.data;
    try {
      const result = await researchArticle(articleId, { pgbossJobId: job.id });
      log.info("article research done", { articleId, ...result });
      return result;
    } catch (err) {
      const last = err.permanent || (job.retryCount ?? 0) >= limit;
      log.warn("article research failed", { articleId, err: err.message, code: err.code, last });
      if (last) {
        await failResearch(articleId, err.code ? `${err.code}: ${err.message}` : err.message, {
          kind: failureKindOf(err),
        });
        return { failed: true };
      }
      throw err;
    }
  };
};

/**
 * Shared shape: run, and on the last try or a permanent error fail the
 * article (or, for a revision, the revision: the text stays as it was).
 */
function articleJob(
  log,
  queue,
  name,
  run,
  onLast = (job, message, err) =>
    failArticle(job.data.articleId, message, { kind: failureKindOf(err) }),
) {
  const limit = QUEUE_OPTIONS[queue].retryLimit;
  return async ([job]) => {
    const { articleId } = job.data;
    try {
      const result = await run(job);
      log.info(`${name} done`, { articleId, ...result });
      return result;
    } catch (err) {
      const last = err.permanent || (job.retryCount ?? 0) >= limit;
      log.warn(`${name} failed`, { articleId, err: err.message, code: err.code, last });
      if (last) {
        await onLast(job, `${name}: ${err.code ? `${err.code}: ` : ""}${err.message}`, err);
        return { failed: true };
      }
      throw err;
    }
  };
}

export const articleWrite = (log) =>
  articleJob(log, QUEUES.ARTICLE_WRITE, "article write", (job) =>
    writeArticle(job.data.articleId, {
      pgbossJobId: job.id,
      retrying: (job.retryCount ?? 0) > 0,
    }),
  );

const failRevisionOf = (job, message) =>
  failRevision(job.data.revisionRequestId ?? job.data.requestId, message);

export const articleFactCheck = (log) =>
  articleJob(
    log,
    QUEUES.ARTICLE_FACT_CHECK,
    "fact check",
    (job) =>
      job.data.revisionRequestId
        ? factCheckRevision(job.data.articleId, job.data.versionId, job.data.revisionRequestId, {
            pgbossJobId: job.id,
          })
        : factCheckArticle(job.data.articleId, job.data.versionId, { pgbossJobId: job.id }),
    (job, message, err) =>
      job.data.revisionRequestId
        ? failRevisionOf(job, message)
        : failArticle(job.data.articleId, message, { kind: failureKindOf(err) }),
  );

export const articleRevise = (log) =>
  articleJob(
    log,
    QUEUES.ARTICLE_REVISE,
    "article revise",
    (job) =>
      reviseArticle(job.data.requestId, {
        pgbossJobId: job.id,
        retrying: (job.retryCount ?? 0) > 0,
      }),
    failRevisionOf,
  );

/** Featured image. Giving up never fails the article: it goes to review without one. */
export const articleImage = (log) => {
  const limit = QUEUE_OPTIONS[QUEUES.ARTICLE_IMAGE].retryLimit;
  return async ([job]) => {
    const { articleId, versionId } = job.data;
    try {
      const result = await imageArticle(articleId, versionId, { pgbossJobId: job.id });
      log.info("article image done", { articleId, ...result });
      return result;
    } catch (err) {
      const last = err.permanent || (job.retryCount ?? 0) >= limit;
      log.warn("article image failed", { articleId, err: err.message, code: err.code, last });
      if (!last) throw err;
      const message = `${err.code ? `${err.code}: ` : ""}${err.message}`;
      return passWithoutImage(articleId, versionId, message);
    }
  };
};

/** "Zmień obraz": one Pixabay search or pick from the editor. */
export const imageRequest = (log) => {
  const limit = QUEUE_OPTIONS[QUEUES.IMAGE_REQUEST].retryLimit;
  return async ([job]) => {
    const { requestId } = job.data;
    try {
      const result = await runImageRequest(requestId, { pgbossJobId: job.id });
      log.info("image request done", { requestId, ...result });
      return result;
    } catch (err) {
      const last = err.permanent || (job.retryCount ?? 0) >= limit;
      log.warn("image request failed", { requestId, err: err.message, code: err.code, last });
      if (!last) throw err;
      await failImageRequest(requestId, `${err.code ?? "generic"}: ${err.message}`);
      return { failed: err.code ?? "generic" };
    }
  };
};

/** Every 5 minutes: collect finished Anthropic batches. */
export const batchPoll = (log) => async () => {
  const count = await pollBatches({
    onResult: async (out) => {
      const res = await acceptBatchResult(out);
      log.info("batch result", { customId: out.customId, type: out.type, ...res });
    },
    maxTokensFor: () => WRITER_MAX_TOKENS,
  });
  if (count) log.info("batch poll", { results: count });
  return { results: count };
};

/** Every minute: approved (or auto-approved) articles whose time came go to WordPress. */
/** Indexing checks after publishing (D10, step 7d), every 5 minutes. */
export const articleIndexCheck =
  (log) =>
  async ([job] = []) => {
    if (!getConfig().articlePipeline) return { checked: 0 };
    const out = await indexChecksDue({ jobId: job?.id ?? null, log });
    if (out.checked) log.info("index checks", out);
    return out;
  };

export const articlePublish = (log) => async () => {
  if (!getConfig().articlePipeline) return { queued: 0 };
  const queued = await publishDue();
  if (queued) log.info("article publish", { queued });
  return { queued };
};
