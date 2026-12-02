// Ask the worker to nudge a site (pg-boss job, one queued per site).
import { sendJob } from "../../jobs/producer.js";
import { QUEUES } from "../../jobs/queues.js";

export async function requestWakeup(siteId, reason, tx) {
  return sendJob(QUEUES.WP_WAKEUP, { siteId, reason }, { singletonKey: siteId }, tx);
}
