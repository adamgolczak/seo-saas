// Background worker: its own process (`npm run worker`), never inside API routes.
import { getConfig } from "../lib/config.js";
import { logger } from "../lib/logger.js";
import { closeDb, getDb } from "../db/index.js";
import { ensureBible } from "../lib/bible/load.js";
import { ensureConfiguredProductMapped } from "../lib/billing.js";
import { createBoss } from "../jobs/boss.js";
import { QUEUES, ensureQueues } from "../jobs/queues.js";
import { systemPing } from "../jobs/handlers/system-ping.js";
import { emailSend } from "../jobs/handlers/email-send.js";
import { maintenance } from "../jobs/handlers/maintenance.js";
import { notify } from "../jobs/handlers/notify.js";
import { polarWebhook } from "../jobs/handlers/polar-webhook.js";
import { wpWakeup } from "../jobs/handlers/wp-wakeup.js";
import { siteHeadlessCheck } from "../jobs/handlers/headless.js";
import { fxRate } from "../jobs/handlers/fx-rate.js";
import { rankCheck, rankCollect, rankSnapshot } from "../jobs/handlers/ranks.js";
import { gaConnect, gaSync, googleConnect, gscSync } from "../jobs/handlers/google.js";
import { latestUsdPln } from "../lib/fx.js";
import { briefCrawl, briefGenerate } from "../jobs/handlers/brief.js";
import { materialTopics, planRun, planSeeds, planTopUp } from "../jobs/handlers/planning.js";
import {
  articleFactCheck,
  articleIndexCheck,
  articleImage,
  articlePublish,
  articleResearch,
  articleRevise,
  articleWrite,
  batchPoll,
  imageRequest,
} from "../jobs/handlers/articles.js";

const log = logger.child({ proc: "worker" });

async function main() {
  getConfig(); // fail fast on bad env
  // The UBG text (M6): loaded once from the committed download, then a no-op.
  await ensureBible(getDb(), { log });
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
  await boss.work(
    QUEUES.PLAN_TOPUP,
    { batchSize: 1, localConcurrency: 2 },
    planTopUp(log.child({ queue: QUEUES.PLAN_TOPUP })),
  );
  await boss.work(
    QUEUES.PLAN_SEEDS,
    { batchSize: 1, localConcurrency: 2 },
    planSeeds(log.child({ queue: QUEUES.PLAN_SEEDS })),
  );
  // DataForSEO Live allows 30 simultaneous calls; 2 runs at a time is plenty.
  await boss.work(
    QUEUES.PLAN_RUN,
    { batchSize: 1, localConcurrency: 2 },
    planRun(log.child({ queue: QUEUES.PLAN_RUN })),
  );
  await boss.work(
    QUEUES.MATERIAL_TOPICS,
    { batchSize: 1, localConcurrency: 2 },
    materialTopics(log.child({ queue: QUEUES.MATERIAL_TOPICS })),
  );
  // Page fetches and one Haiku call per article; 2 at a time is plenty.
  await boss.work(
    QUEUES.ARTICLE_RESEARCH,
    { batchSize: 1, localConcurrency: 2 },
    articleResearch(log.child({ queue: QUEUES.ARTICLE_RESEARCH })),
  );
  await boss.work(
    QUEUES.ARTICLE_WRITE,
    { batchSize: 1, localConcurrency: 2 },
    articleWrite(log.child({ queue: QUEUES.ARTICLE_WRITE })),
  );
  await boss.work(
    QUEUES.ARTICLE_FACT_CHECK,
    { batchSize: 1, localConcurrency: 2 },
    articleFactCheck(log.child({ queue: QUEUES.ARTICLE_FACT_CHECK })),
  );
  // Pixabay allows 100 requests a minute per key; 2 at a time is plenty.
  await boss.work(
    QUEUES.ARTICLE_IMAGE,
    { batchSize: 1, localConcurrency: 2 },
    articleImage(log.child({ queue: QUEUES.ARTICLE_IMAGE })),
  );
  // The customer waits on these; Pixabay allows 100 requests a minute.
  await boss.work(
    QUEUES.IMAGE_REQUEST,
    { batchSize: 1, localConcurrency: 4, pollingIntervalSeconds: 1 },
    imageRequest(log.child({ queue: QUEUES.IMAGE_REQUEST })),
  );
  await boss.work(
    QUEUES.ARTICLE_REVISE,
    { batchSize: 1, localConcurrency: 2 },
    articleRevise(log.child({ queue: QUEUES.ARTICLE_REVISE })),
  );
  await boss.work(QUEUES.BATCH_POLL, batchPoll(log.child({ queue: QUEUES.BATCH_POLL })));
  await boss.work(
    QUEUES.ARTICLE_PUBLISH,
    articlePublish(log.child({ queue: QUEUES.ARTICLE_PUBLISH })),
  );
  await boss.work(
    QUEUES.ARTICLE_INDEX_CHECK,
    articleIndexCheck(log.child({ queue: QUEUES.ARTICLE_INDEX_CHECK })),
  );
  await boss.work(QUEUES.NOTIFY, notify(log.child({ queue: QUEUES.NOTIFY })));
  await boss.work(
    QUEUES.SITE_HEADLESS_CHECK,
    siteHeadlessCheck(log.child({ queue: QUEUES.SITE_HEADLESS_CHECK })),
  );
  await boss.work(QUEUES.FX_RATE, fxRate(log.child({ queue: QUEUES.FX_RATE })));
  // Progress reporting (D165): one DataForSEO call per job.
  await boss.work(
    QUEUES.RANK_SNAPSHOT,
    { batchSize: 1, localConcurrency: 2 },
    rankSnapshot(log.child({ queue: QUEUES.RANK_SNAPSHOT })),
  );
  await boss.work(
    QUEUES.RANK_CHECK,
    { batchSize: 1, localConcurrency: 2 },
    rankCheck(log.child({ queue: QUEUES.RANK_CHECK })),
  );
  await boss.work(QUEUES.RANK_COLLECT, rankCollect(log.child({ queue: QUEUES.RANK_COLLECT })));
  // Search Console (D170, D172): free Google calls.
  await boss.work(
    QUEUES.GOOGLE_CONNECT,
    { batchSize: 1, localConcurrency: 2 },
    googleConnect(log.child({ queue: QUEUES.GOOGLE_CONNECT })),
  );
  await boss.work(
    QUEUES.GSC_SYNC,
    { batchSize: 1, localConcurrency: 2 },
    gscSync(log.child({ queue: QUEUES.GSC_SYNC })),
  );
  // Google Analytics 4 (D176): free Google calls.
  await boss.work(
    QUEUES.GA_CONNECT,
    { batchSize: 1, localConcurrency: 2 },
    gaConnect(log.child({ queue: QUEUES.GA_CONNECT })),
  );
  await boss.work(
    QUEUES.GA_SYNC,
    { batchSize: 1, localConcurrency: 2 },
    gaSync(log.child({ queue: QUEUES.GA_SYNC })),
  );
  await boss.schedule(QUEUES.MAINTENANCE, "*/10 * * * *");
  // Customer e-mails and admin alerts (M7 minimum).
  await boss.schedule(QUEUES.NOTIFY, "* * * * *");
  await boss.schedule(QUEUES.BATCH_POLL, "*/5 * * * *");
  // Publishing (D60: the hour + 0–30 min): checked every minute.
  await boss.schedule(QUEUES.ARTICLE_PUBLISH, "* * * * *");
  // Indexing checks after publishing (D10).
  await boss.schedule(QUEUES.ARTICLE_INDEX_CHECK, "*/5 * * * *");
  // Weekly position checks (D165): finished SERP tasks are fetched every 10 minutes.
  await boss.schedule(QUEUES.RANK_COLLECT, "*/10 * * * *");
  // Daily calendar top-up (fills free slots ~5 weeks ahead), early morning in Poland.
  await boss.schedule(QUEUES.PLAN_TOPUP, "15 5 * * *", {}, { tz: "Europe/Warsaw" });
  // CPC in złoty (D151): NBP publishes table A on working days around noon.
  await boss.schedule(QUEUES.FX_RATE, "30 13 * * 1-5", {}, { tz: "Europe/Warsaw" });
  if (!(await latestUsdPln())) await boss.send(QUEUES.FX_RATE, {});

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
