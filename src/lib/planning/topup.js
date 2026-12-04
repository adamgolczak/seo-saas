// Queue a calendar top-up for one site (at most one queued per site: the
// `plan-topup` queue uses the "short" policy with the site ID as key).
import { sendJob } from "../../jobs/producer.js";
import { QUEUES } from "../../jobs/queues.js";

export async function requestTopUp(siteId, reason, tx) {
  return sendJob(QUEUES.PLAN_TOPUP, { siteId, reason }, { singletonKey: siteId }, tx);
}
