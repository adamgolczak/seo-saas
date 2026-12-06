// Article pipeline jobs (M5). An article fails visibly (to the admin) on a
// permanent error or after its last retry; until then pg-boss retries.
import { QUEUE_OPTIONS, QUEUES } from "../queues.js";
import { failResearch, researchArticle } from "../../lib/articles/research.js";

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
        await failResearch(articleId, err.code ? `${err.code}: ${err.message}` : err.message);
        return { failed: true };
      }
      throw err;
    }
  };
};
