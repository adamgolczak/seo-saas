// `notify` job (every minute): customer e-mails and admin alerts (M7
// minimum, D111 to D115). Each step is idempotent (the `email_log` key) and
// one failing step doesn't stop the others.
import { notifyEvents } from "../../lib/notify/events.js";
import { sendPublishStuck, sendReviewReminders } from "../../lib/notify/reminders.js";
import { closeSlowNotices, openSlowNotices } from "../../lib/notify/slow.js";
import { alertFailedJobs, alertIncidents } from "../../lib/notify/admin.js";
import { sendConsentLinks } from "../../lib/notify/consent.js";
import { sendMonthlySummaries } from "../../lib/notify/monthly.js";
import { reportSweepError } from "../../lib/incidents.js";

export function notify(log, steps = defaultSteps()) {
  return async () => {
    for (const [name, step] of Object.entries(steps)) {
      try {
        const count = await step();
        if (count) log.info("notify", { step: name, count });
      } catch (err) {
        log.error("notify step failed", { step: name, err: err.message });
        await reportSweepError(`notify:${name}`, { err });
      }
    }
  };
}

function defaultSteps() {
  return {
    events: () => notifyEvents(),
    slowOpen: () => openSlowNotices(),
    slowClose: () => closeSlowNotices(),
    reviewReminders: () => sendReviewReminders(),
    consentLinks: () => sendConsentLinks(),
    publishStuck: () => sendPublishStuck(),
    monthlySummaries: () => sendMonthlySummaries(),
    adminIncidents: () => alertIncidents(),
    adminFailedJobs: () => alertFailedJobs(),
  };
}
