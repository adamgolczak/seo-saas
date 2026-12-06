// Stuck-run sweep (docs/ux-plan.md section 4), part of the 10-minute
// `maintenance` job. A brief or plan run that made no progress for 15 min
// and has no live job left (a worker crash, a job that expired on its last
// attempt) is queued once more; if it gets stuck again it is marked failed,
// which the customer sees as a calm error and the admin with the reason.
// Runs whose job is still waiting or retrying are left to pg-boss.
import { and, eq, inArray, lt } from "drizzle-orm";
import { getDb } from "../db/index.js";
import { briefRuns, planRuns } from "../db/schema/index.js";
import { ACTIVE_STATUSES as BRIEF_ACTIVE, failRun as failBriefRun } from "../lib/brief/runs.js";
import { ACTIVE_STATUSES as PLAN_ACTIVE, failRun as failPlanRun } from "../lib/planning/runs.js";
import { STUCK_AFTER_MS } from "../lib/progress.js";
import { hasLiveJob } from "./live.js";
import { sendJob } from "./producer.js";
import { QUEUES } from "./queues.js";

export const STUCK_ERROR = "stuck: no progress for 15 minutes after one retry";

/** The queue a brief run's next step runs on. */
const briefQueue = (run) =>
  run.request.startsWith("field:") || run.crawl || run.status === "running"
    ? QUEUES.BRIEF_GENERATE
    : QUEUES.BRIEF_CRAWL;

/** The queue a plan run runs on. */
const planQueue = (run) => (run.mode === "seeds" ? QUEUES.PLAN_SEEDS : QUEUES.PLAN_RUN);

const KINDS = [
  { table: briefRuns, active: BRIEF_ACTIVE, queue: briefQueue, fail: failBriefRun },
  { table: planRuns, active: PLAN_ACTIVE, queue: planQueue, fail: failPlanRun },
];

/** Returns how many runs it re-queued or failed. */
export async function sweepStuckRuns({
  db = getDb(),
  now = Date.now(),
  liveJob = hasLiveJob,
  send = sendJob,
} = {}) {
  const before = new Date(now - STUCK_AFTER_MS);
  let count = 0;
  for (const kind of KINDS) {
    const rows = await db
      .select()
      .from(kind.table)
      .where(and(inArray(kind.table.status, kind.active), lt(kind.table.updatedAt, before)));
    for (const run of rows) {
      const queue = kind.queue(run);
      if (await liveJob(queue, run.id)) continue;
      if (run.sweptAt) {
        await kind.fail(run.id, STUCK_ERROR, db);
      } else {
        await db.transaction(async (tx) => {
          await tx
            .update(kind.table)
            .set({ sweptAt: new Date(now) })
            .where(and(eq(kind.table.id, run.id), inArray(kind.table.status, kind.active)));
          await send(queue, { runId: run.id }, { singletonKey: run.id }, tx);
        });
      }
      count += 1;
    }
  }
  return count;
}
