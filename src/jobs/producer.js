// Send-only pg-boss instance for the Next.js server: it creates jobs but
// never processes them (the worker does), and runs no maintenance.
import { fromDrizzle } from "pg-boss";
import { sql } from "drizzle-orm";
import { createBoss } from "./boss.js";
import { ensureQueues } from "./queues.js";

let starting;

async function start() {
  const boss = createBoss({ supervise: false, schedule: false });
  await boss.start();
  await ensureQueues(boss);
  return boss;
}

/** The started producer (one per process, survives dev hot reloads). */
export function getProducer() {
  starting ??= globalThis.__seoProducer ??= start().catch((err) => {
    starting = globalThis.__seoProducer = undefined;
    throw err;
  });
  return starting;
}

/**
 * Create a job. Pass `tx` (a Drizzle transaction) to create it atomically
 * with the caller's own writes.
 */
export async function sendJob(name, data, options = {}, tx) {
  const boss = await getProducer();
  return boss.send(name, data, tx ? { ...options, db: fromDrizzle(tx, sql) } : options);
}
