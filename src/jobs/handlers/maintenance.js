// `maintenance` job (every 10 minutes): sweepers for rows that a crash left
// half-done. Each step is idempotent.
import { markStaleApiCalls } from "../../lib/costs.js";
import { requeueStaleWebhooks } from "../../lib/polar-webhooks.js";
import { enqueueDailySyncs, markStaleSites, sitesToNudge } from "../../lib/plugin/checkin.js";
import { pruneNonces } from "../../lib/plugin/verify.js";
import { requestWakeup } from "../../lib/plugin/nudge.js";

export function maintenance(log, steps = defaultSteps()) {
  return async () => {
    for (const [name, step] of Object.entries(steps)) {
      const count = await step();
      if (count) log.info("maintenance", { step: name, count });
    }
  };
}

function defaultSteps() {
  return {
    staleApiCalls: () => markStaleApiCalls(),
    staleWebhooks: () => requeueStaleWebhooks(),
    staleSites: () => markStaleSites(),
    oldNonces: () => pruneNonces(),
    // Daily re-sync, then nudge quiet sites so WP-Cron runs even without visitors.
    dailySyncs: async () => {
      const ids = await enqueueDailySyncs();
      for (const id of ids) await requestWakeup(id, "daily_sync");
      return ids.length;
    },
    nudges: async () => {
      const ids = await sitesToNudge();
      for (const id of ids) await requestWakeup(id, "quiet");
      return ids.length;
    },
  };
}
