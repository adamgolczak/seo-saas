// `polar-webhook` job: apply one stored Polar event.
import { applyWebhookEvent, noteWebhookError } from "../../lib/polar-webhooks.js";

export function polarWebhook(log) {
  return async (jobs) => {
    for (const job of jobs) {
      try {
        const result = await applyWebhookEvent(job.data.eventId);
        log.info("polar event applied", { eventId: job.data.eventId, ...result });
      } catch (err) {
        await noteWebhookError(job.data.eventId, err);
        throw err; // pg-boss retries with backoff
      }
    }
  };
}
