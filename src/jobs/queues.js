// Every queue the worker knows about, with its retry policy.
// Each external call (Anthropic, DataForSEO, Polar, Pixabay, WordPress,
// Resend) runs in a job on its own queue, with retries and cost logging.
export const QUEUES = {
  SYSTEM_PING: "system-ping",
  EMAIL_SEND: "email-send",
  MAINTENANCE: "maintenance",
  POLAR_WEBHOOK: "polar-webhook",
  WP_WAKEUP: "wp-wakeup",
};

export const QUEUE_OPTIONS = {
  [QUEUES.SYSTEM_PING]: { retryLimit: 2, retryDelay: 5, retryBackoff: true },
  // Resend idempotency keys last 24 h; retries stay well inside that.
  [QUEUES.EMAIL_SEND]: { retryLimit: 5, retryDelay: 10, retryBackoff: true, retryDelayMax: 600 },
  [QUEUES.MAINTENANCE]: { retryLimit: 1, retryDelay: 60 },
  [QUEUES.POLAR_WEBHOOK]: {
    retryLimit: 10,
    retryDelay: 10,
    retryBackoff: true,
    retryDelayMax: 3600,
  },
  // One queued nudge per site (singletonKey = site ID); a failed nudge isn't
  // worth retrying, the next command or maintenance run sends another.
  [QUEUES.WP_WAKEUP]: { policy: "short", retryLimit: 1, retryDelay: 60 },
};

/** Create every queue (idempotent). Run at worker and producer start. */
export async function ensureQueues(boss) {
  for (const name of Object.values(QUEUES)) {
    await boss.createQueue(name, QUEUE_OPTIONS[name] ?? {});
  }
}
