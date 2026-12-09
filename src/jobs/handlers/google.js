// Search Console and GA4 jobs (D170, D172, D176). A step that throws is retried by
// pg-boss; after the last retry (or a permanent error) the connection or
// the sync keeps the reason, shown in Połączenia → Google.
import { QUEUE_OPTIONS, QUEUES } from "../queues.js";
import { failConnectStep, runConnectStep } from "../../lib/google/connection.js";
import { failSync, syncSite } from "../../lib/google/sync.js";
import { failGaStep, failGaSync, runGaConnectStep, syncGa } from "../../lib/google/ga.js";

function siteHandler(queue, step, fail, log) {
  const limit = QUEUE_OPTIONS[queue].retryLimit;
  return async ([job]) => {
    const { siteId, action } = job.data;
    try {
      const result = await step(siteId, { action, pgbossJobId: job.id });
      log.info("google step done", { siteId, action, ...result });
      return result;
    } catch (err) {
      const last = err.permanent || (job.retryCount ?? 0) >= limit;
      log.warn("google step failed", { siteId, action, err: err.message, code: err.code, last });
      if (err.code === "reconnect") return { reconnect: true };
      if (last) {
        if (action !== "revoke")
          await fail(siteId, err.code ? `${err.code}: ${err.message}` : err.message);
        return { failed: true };
      }
      throw err;
    }
  };
}

export const googleConnect = (log) =>
  siteHandler(QUEUES.GOOGLE_CONNECT, runConnectStep, failConnectStep, log);
export const gscSync = (log) => siteHandler(QUEUES.GSC_SYNC, syncSite, failSync, log);
// Google Analytics 4 (D176, L.1).
export const gaConnect = (log) => siteHandler(QUEUES.GA_CONNECT, runGaConnectStep, failGaStep, log);
export const gaSync = (log) => siteHandler(QUEUES.GA_SYNC, syncGa, failGaSync, log);
