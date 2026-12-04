// Onboarding jobs (M3): `brief-crawl` reads the site, `brief-generate` runs
// site-brief-builder. A run is marked failed on a permanent error or after
// its last retry; until then the error is recorded and pg-boss retries.
import { QUEUE_OPTIONS, QUEUES } from "../queues.js";
import { BriefError, failRun, runCrawl, runGenerate } from "../../lib/brief/runs.js";

function handler(queue, step, log) {
  const limit = QUEUE_OPTIONS[queue].retryLimit;
  return async ([job]) => {
    const { runId } = job.data;
    try {
      const result = await step(runId, { pgbossJobId: job.id });
      log.info("brief step done", { runId, ...result });
      return result;
    } catch (err) {
      const last = err.permanent || err instanceof BriefError || (job.retryCount ?? 0) >= limit;
      log.warn("brief step failed", { runId, err: err.message, code: err.code, last });
      if (last) {
        await failRun(runId, err.code ? `${err.code}: ${err.message}` : err.message);
        return { failed: true };
      }
      throw err;
    }
  };
}

export const briefCrawl = (log) => handler(QUEUES.BRIEF_CRAWL, runCrawl, log);
export const briefGenerate = (log) => handler(QUEUES.BRIEF_GENERATE, runGenerate, log);
