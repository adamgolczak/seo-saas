// Test job: proves the queue round trip works. Sent once at worker start.
export function systemPing(log) {
  return async (jobs) => {
    for (const job of jobs) {
      log.info("test job processed", { queue: job.name, jobId: job.id, data: job.data });
    }
  };
}
