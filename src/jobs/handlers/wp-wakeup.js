// `wp-wakeup` job: nudge one WordPress site to pull its commands now.
import { wakeSite } from "../../lib/plugin/wakeup.js";

export function wpWakeup(log) {
  return async ([job]) => {
    const result = await wakeSite(job.data.siteId, { pgbossJobId: job.id });
    log.info("site nudged", { siteId: job.data.siteId, reason: job.data.reason, ...result });
    return result;
  };
}
