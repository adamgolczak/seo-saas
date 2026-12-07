// `site-headless-check` job: check both addresses of one headless site (D137).
import { runHeadlessCheck } from "../../lib/headless.js";

export function siteHeadlessCheck(log) {
  return async ([job]) => {
    const result = await runHeadlessCheck(job.data.siteId, { jobId: job.id });
    log.info("headless check", { siteId: job.data.siteId, ...result });
    return result;
  };
}
