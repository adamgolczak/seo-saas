// Read-only questions about pg-boss jobs, for the waiting pattern
// (docs/ux-plan.md section 4) and the stuck-run sweep.
import { getProducer } from "./producer.js";
import { QUEUES } from "./queues.js";

const LIVE = new Set(["created", "retry", "active"]);

/**
 * When the site's queued calendar top-up was created, or null. A queued
 * top-up counts as "working": it starts the next plan run.
 */
export async function queuedTopUpSince(siteId) {
  const boss = await getProducer();
  const [job] = await boss.findJobs(QUEUES.PLAN_TOPUP, { key: siteId, queued: true, limit: 1 });
  return job?.createdOn ?? null;
}

/** True when a job for this run (singletonKey = run ID) is waiting, retrying or running. */
export async function hasLiveJob(queue, runId) {
  const boss = await getProducer();
  const jobs = await boss.findJobs(queue, { key: runId });
  return jobs.some((j) => LIVE.has(j.state));
}

/** Queues an article's pipeline jobs run on (each job's data has `articleId`). */
export const ARTICLE_QUEUES = [
  QUEUES.ARTICLE_RESEARCH,
  QUEUES.ARTICLE_WRITE,
  QUEUES.ARTICLE_FACT_CHECK,
  QUEUES.ARTICLE_IMAGE,
  QUEUES.ARTICLE_REVISE,
];

/** True when any pipeline job of this article is waiting, retrying or running. */
export async function hasLiveArticleJob(articleId) {
  const boss = await getProducer();
  for (const queue of ARTICLE_QUEUES) {
    const jobs = await boss.findJobs(queue, { data: { articleId } });
    if (jobs.some((j) => LIVE.has(j.state))) return true;
  }
  return false;
}
