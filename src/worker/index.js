// Background worker: its own process (`npm run worker`), never inside API routes.
import { getConfig } from "../lib/config.js";
import { logger } from "../lib/logger.js";
import { closeDb } from "../db/index.js";
import { ensureConfiguredProductMapped } from "../lib/billing.js";
import { createBoss } from "../jobs/boss.js";
import { QUEUES, ensureQueues } from "../jobs/queues.js";
import { systemPing } from "../jobs/handlers/system-ping.js";
import { emailSend } from "../jobs/handlers/email-send.js";
import { maintenance } from "../jobs/handlers/maintenance.js";
import { polarWebhook } from "../jobs/handlers/polar-webhook.js";
import { wpWakeup } from "../jobs/handlers/wp-wakeup.js";
import { briefCrawl, briefGenerate } from "../jobs/handlers/brief.js";

const log = logger.child({ proc: "worker" });

async function main() {
  getConfig(); // fail fast on bad env
  const boss = createBoss();
  await boss.start();
  await ensureQueues(boss);
  await ensureConfiguredProductMapped();

  await boss.work(QUEUES.SYSTEM_PING, systemPing(log));
  await boss.work(QUEUES.EMAIL_SEND, emailSend(log.child({ queue: QUEUES.EMAIL_SEND })));
  await boss.work(QUEUES.MAINTENANCE, maintenance(log.child({ queue: QUEUES.MAINTENANCE })));
  await boss.work(QUEUES.POLAR_WEBHOOK, polarWebhook(log.child({ queue: QUEUES.POLAR_WEBHOOK })));
  await boss.work(
    QUEUES.WP_WAKEUP,
    { batchSize: 1, localConcurrency: 4 },
    wpWakeup(log.child({ queue: QUEUES.WP_WAKEUP })),
  );
  await boss.work(
    QUEUES.BRIEF_CRAWL,
    { batchSize: 1, localConcurrency: 2 },
    briefCrawl(log.child({ queue: QUEUES.BRIEF_CRAWL })),
  );
  await boss.work(
    QUEUES.BRIEF_GENERATE,
    { batchSize: 1, localConcurrency: 2 },
    briefGenerate(log.child({ queue: QUEUES.BRIEF_GENERATE })),
  );
  await boss.schedule(QUEUES.MAINTENANCE, "*/10 * * * *");

  const jobId = await boss.send(QUEUES.SYSTEM_PING, { sentAt: new Date().toISOString() });
  log.info("worker started", { testJobId: jobId });

  let stopping = false;
  const shutdown = async (signal) => {
    if (stopping) return;
    stopping = true;
    log.info("worker stopping", { signal });
    await boss.stop({ graceful: true, timeout: 30_000 });
    await closeDb();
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
