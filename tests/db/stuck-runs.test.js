// Stuck-run sweep (docs/ux-plan.md section 4): a run with no progress for
// 15 min and no live job is queued once more, then marked failed.
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { briefRuns, planRuns } from "@/db/schema/index.js";
import { STUCK_ERROR, sweepStuckRuns } from "@/jobs/stuck-runs.js";
import { QUEUES } from "@/jobs/queues.js";
import { hasLiveJob, queuedTopUpSince } from "@/jobs/live.js";
import { sendJob } from "@/jobs/producer.js";
import { requestTopUp } from "@/lib/planning/topup.js";
import { closeDb, getDb, resetDb } from "../helpers/db.js";
import { plannedSite } from "../helpers/planning.js";

beforeEach(resetDb);
afterAll(closeDb);

const MIN = 60_000;

async function stuckRun(table, values, minutesAgo) {
  const at = new Date(Date.now() - minutesAgo * MIN);
  const [run] = await getDb()
    .insert(table)
    .values({ ...values, createdAt: at, updatedAt: at })
    .returning();
  return run;
}

function fakeSend() {
  const sent = [];
  return { sent, send: async (queue, data) => sent.push({ queue, ...data }) };
}

describe("sweepStuckRuns", () => {
  it("re-queues a stuck run once on the queue of its step, then fails it", async () => {
    const { site } = await plannedSite();
    const crawling = await stuckRun(
      briefRuns,
      { siteId: site.id, request: "full", status: "crawling" },
      20,
    );
    const planning = await stuckRun(
      planRuns,
      { siteId: site.id, mode: "plan", seed: "piece", status: "planning" },
      20,
    );
    const { sent, send } = fakeSend();
    const liveJob = async () => false;

    expect(await sweepStuckRuns({ liveJob, send })).toBe(2);
    expect(sent).toEqual([
      { queue: QUEUES.BRIEF_CRAWL, runId: crawling.id },
      { queue: QUEUES.PLAN_RUN, runId: planning.id },
    ]);
    const [b] = await getDb().select().from(briefRuns).where(eq(briefRuns.id, crawling.id));
    expect(b.status).toBe("crawling");
    expect(b.sweptAt).toBeTruthy();

    // Not stuck again until 15 more minutes pass (the retry bumped updated_at).
    expect(await sweepStuckRuns({ liveJob, send })).toBe(0);

    const later = Date.now() + 16 * MIN;
    expect(await sweepStuckRuns({ liveJob, send, now: later })).toBe(2);
    expect(sent).toHaveLength(2);
    const [b2] = await getDb().select().from(briefRuns).where(eq(briefRuns.id, crawling.id));
    const [p2] = await getDb().select().from(planRuns).where(eq(planRuns.id, planning.id));
    expect([b2.status, b2.error]).toEqual(["failed", STUCK_ERROR]);
    expect([p2.status, p2.error]).toEqual(["failed", STUCK_ERROR]);
  });

  it("leaves runs with a live job, recent progress or a finished status alone", async () => {
    const { site } = await plannedSite();
    await stuckRun(briefRuns, { siteId: site.id, request: "full", status: "running" }, 20);
    await stuckRun(planRuns, { siteId: site.id, mode: "seeds", status: "planning" }, 5);
    await stuckRun(planRuns, { siteId: site.id, mode: "plan", status: "ok" }, 60);
    const { sent, send } = fakeSend();

    expect(await sweepStuckRuns({ liveJob: async () => true, send })).toBe(0);
    expect(await sweepStuckRuns({ liveJob: async () => false, send })).toBe(1);
    // A full run past the crawl, or a field run, resumes at the AI step.
    expect(sent[0].queue).toBe(QUEUES.BRIEF_GENERATE);
  });

  it("asks pg-boss for the run's own job by its singleton key", async () => {
    const { site } = await plannedSite();
    const run = await stuckRun(planRuns, { siteId: site.id, mode: "seeds", status: "queued" }, 20);
    const asked = [];
    await sweepStuckRuns({
      liveJob: async (queue, id) => {
        asked.push([queue, id]);
        return true;
      },
    });
    expect(asked).toEqual([[QUEUES.PLAN_SEEDS, run.id]]);
  });
});

describe("live jobs (pg-boss)", () => {
  it("sees a queued top-up and a run's waiting job", async () => {
    const siteId = crypto.randomUUID();
    expect(await queuedTopUpSince(siteId)).toBeNull();
    await requestTopUp(siteId, "test");
    const since = await queuedTopUpSince(siteId);
    expect(Date.now() - new Date(since).getTime()).toBeLessThan(60_000);

    const runId = crypto.randomUUID();
    expect(await hasLiveJob(QUEUES.PLAN_RUN, runId)).toBe(false);
    await sendJob(QUEUES.PLAN_RUN, { runId }, { singletonKey: runId });
    expect(await hasLiveJob(QUEUES.PLAN_RUN, runId)).toBe(true);
  });
});
