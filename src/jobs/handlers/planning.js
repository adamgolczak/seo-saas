// Keyword planning jobs (M4). A run is marked failed on a permanent error or
// after its last retry; until then the error is recorded and pg-boss retries.
import { QUEUE_OPTIONS, QUEUES } from "../queues.js";
import {
  enqueueDailyTopUps,
  failRun,
  runPlan,
  runSeeds,
  runTopUp,
} from "../../lib/planning/runs.js";
import { failMaterial, suggestTopics } from "../../lib/planning/material.js";
import { writeFirstArticles } from "../../lib/articles/handoff.js";

/**
 * After planning put topics in a calendar: start a new customer's first
 * article now instead of at the next maintenance run (D125). Never fails
 * the planning job; the maintenance sweep tries again.
 */
async function firstArticleSoon(log) {
  try {
    const started = await writeFirstArticles({ log });
    if (started) log.info("first article started", { started });
  } catch (err) {
    log.warn("first article check failed", { err: err.message });
  }
}

function runHandler(queue, step, log, after = null) {
  const limit = QUEUE_OPTIONS[queue].retryLimit;
  return async ([job]) => {
    const { runId } = job.data;
    try {
      const result = await step(runId, { pgbossJobId: job.id });
      log.info("planning step done", { runId, ...result });
      if (after) await after(log);
      return result;
    } catch (err) {
      const last = err.permanent || (job.retryCount ?? 0) >= limit;
      log.warn("planning step failed", { runId, err: err.message, code: err.code, last });
      if (last) {
        await failRun(runId, err.code ? `${err.code}: ${err.message}` : err.message);
        return { failed: true };
      }
      throw err;
    }
  };
}

export const planSeeds = (log) => runHandler(QUEUES.PLAN_SEEDS, runSeeds, log);
export const planRun = (log) => runHandler(QUEUES.PLAN_RUN, runPlan, log, firstArticleSoon);

/** `plan-topup`: one site ({ siteId }) or, from the daily schedule, every site. */
export const planTopUp =
  (log) =>
  async ([job]) => {
    const { siteId, reason } = job.data ?? {};
    if (!siteId) {
      const count = await enqueueDailyTopUps();
      log.info("daily top-ups queued", { count });
      return { count };
    }
    const result = await runTopUp(siteId, { reason });
    log.info("top-up", { siteId, reason, ...result });
    await firstArticleSoon(log);
    return result;
  };

/** `material-topics` ({ materialId }): topics from the customer's material (D78). */
export const materialTopics =
  (log) =>
  async ([job]) => {
    const { materialId } = job.data;
    const limit = QUEUE_OPTIONS[QUEUES.MATERIAL_TOPICS].retryLimit;
    try {
      const result = await suggestTopics(materialId, { pgbossJobId: job.id });
      log.info("material topics", { materialId, ...result });
      return result;
    } catch (err) {
      const last = err.permanent || (job.retryCount ?? 0) >= limit;
      log.warn("material topics failed", { materialId, err: err.message, code: err.code, last });
      if (last) {
        await failMaterial(materialId, err.code ? `${err.code}: ${err.message}` : err.message);
        return { failed: true };
      }
      throw err;
    }
  };
