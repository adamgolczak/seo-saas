// pg-boss instance factory. The worker process runs the queues; API routes
// only send jobs (later milestones), never process them.
import { PgBoss } from "pg-boss";
import { getConfig } from "../lib/config.js";
import { logger } from "../lib/logger.js";

export function createBoss(options = {}) {
  const boss = new PgBoss({ connectionString: getConfig().databaseUrl, ...options });
  boss.on("error", (err) => logger.error("pg-boss error", { err: err.message }));
  return boss;
}
