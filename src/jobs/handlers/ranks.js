// Progress reporting jobs (D165, step 17a). Snapshot and check fail their
// row after the last retry (or a permanent error); the maintenance sweep
// queues them again the next day.
import { QUEUE_OPTIONS, QUEUES } from "../queues.js";
import {
  collectChecks,
  failPostingCheck,
  failSnapshot,
  hasQueuedChecks,
  postCheck,
  takeSnapshot,
} from "../../lib/ranks/tracking.js";

function siteHandler(queue, step, fail, log) {
  const limit = QUEUE_OPTIONS[queue].retryLimit;
  return async ([job]) => {
    const { siteId } = job.data;
    try {
      const result = await step(siteId, { pgbossJobId: job.id });
      log.info("rank step done", { siteId, ...result });
      return result;
    } catch (err) {
      const last = err.permanent || (job.retryCount ?? 0) >= limit;
      log.warn("rank step failed", { siteId, err: err.message, code: err.code, last });
      if (last) {
        await fail(siteId, err.code ? `${err.code}: ${err.message}` : err.message);
        return { failed: true };
      }
      throw err;
    }
  };
}

export const rankSnapshot = (log) =>
  siteHandler(QUEUES.RANK_SNAPSHOT, takeSnapshot, failSnapshot, log);
export const rankCheck = (log) => siteHandler(QUEUES.RANK_CHECK, postCheck, failPostingCheck, log);

/** `rank-collect` (every 10 minutes): fetch finished SERP tasks, if any wait. */
export const rankCollect =
  (log) =>
  async ([job]) => {
    if (!(await hasQueuedChecks())) return { collected: 0 };
    const result = await collectChecks({ pgbossJobId: job.id });
    if (result.collected || result.finished) log.info("rank collect", result);
    return result;
  };
