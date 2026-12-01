// Background worker: its own process (`npm run worker`), never inside API routes.
import { getConfig } from "../lib/config.js";
import { logger } from "../lib/logger.js";
import { createBoss } from "../jobs/boss.js";
import { QUEUES, ensureQueues } from "../jobs/queues.js";
import { systemPing } from "../jobs/handlers/system-ping.js";

const log = logger.child({ proc: "worker" });

async function main() {
  getConfig(); // fail fast on bad env
  const boss = createBoss();
  await boss.start();
  await ensureQueues(boss);

  await boss.work(QUEUES.SYSTEM_PING, systemPing(log));

  const jobId = await boss.send(QUEUES.SYSTEM_PING, { sentAt: new Date().toISOString() });
  log.info("worker started", { testJobId: jobId });

  let stopping = false;
  const shutdown = async (signal) => {
    if (stopping) return;
    stopping = true;
    log.info("worker stopping", { signal });
    await boss.stop({ graceful: true, timeout: 30_000 });
    log.info("worker stopped");
    process.exit(0);
  };
  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));
}

main().catch((err) => {
  log.error("worker failed to start", { err: err.message });
  process.exit(1);
});
