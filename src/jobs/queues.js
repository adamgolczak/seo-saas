// Every queue the worker knows about, with its retry policy.
// Each external call (Anthropic, DataForSEO, Polar, Pixabay, WordPress) gets
// its own queue in later milestones, with retries and cost logging.
export const QUEUES = {
  SYSTEM_PING: "system-ping",
};

export const QUEUE_OPTIONS = {
  [QUEUES.SYSTEM_PING]: { retryLimit: 2, retryDelay: 5, retryBackoff: true },
};

/** Create every queue (idempotent). Run at worker start. */
export async function ensureQueues(boss) {
  for (const name of Object.values(QUEUES)) {
    await boss.createQueue(name, QUEUE_OPTIONS[name] ?? {});
  }
}
