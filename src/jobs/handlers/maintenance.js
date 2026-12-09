// `maintenance` job (every 10 minutes): sweepers for rows that a crash left
// half-done. Each step is idempotent.
import { markStaleApiCalls } from "../../lib/costs.js";
import { requeueStaleWebhooks } from "../../lib/polar-webhooks.js";
import { enqueueDailySyncs, markStaleSites, sitesToNudge } from "../../lib/plugin/checkin.js";
import { pruneNonces } from "../../lib/plugin/verify.js";
import { requestWakeup } from "../../lib/plugin/nudge.js";
import { sweepStuckArticles, sweepStuckRuns } from "../stuck-runs.js";
import { handOffDue, writeFirstArticles } from "../../lib/articles/handoff.js";
import { recoverFailedArticles } from "../../lib/articles/recovery.js";
import { reportSweepError } from "../../lib/incidents.js";
import { queueDueHeadlessChecks } from "../../lib/headless.js";
import { queueDueRankWork } from "../../lib/ranks/tracking.js";
import { queueDueGoogleWork } from "../../lib/google/sync.js";
import { queueDueGaWork } from "../../lib/google/ga.js";

export function maintenance(log, steps = defaultSteps()) {
  return async () => {
    // One failing step is logged and the others still run (M5 review #12).
    for (const [name, step] of Object.entries(steps)) {
      try {
        const count = await step();
        if (count) log.info("maintenance", { step: name, count });
      } catch (err) {
        log.error("maintenance step failed", { step: name, err: err.message });
        await reportSweepError(`maintenance:${name}`, { err });
      }
    }
  };
}

function defaultSteps() {
  return {
    staleApiCalls: () => markStaleApiCalls(),
    staleWebhooks: () => requeueStaleWebhooks(),
    staleSites: () => markStaleSites(),
    oldNonces: () => pruneNonces(),
    // Brief and plan runs with no progress for 15 min: re-queue once, then fail.
    stuckRuns: () => sweepStuckRuns(),
    // Articles with no progress and no live job: fail as `stuck` (or, for a
    // revision, re-queue once), then automatic recovery picks them up.
    stuckArticles: () => sweepStuckArticles(),
    // Failed articles whose retry time came: run the failed step again, or
    // swap the topic out once retries are used up (D92).
    recovery: () => recoverFailedArticles(),
    // A new customer's first article is written at once, any plan (D125).
    // Usually started right after planning; this catches the rest (a topic
    // approved later, a site that came back online, a crash in between).
    firstArticles: () => writeFirstArticles(),
    // Calendar items whose write time came become articles (ARTICLE_PIPELINE=1).
    handOff: () => handOffDue(),
    // Daily re-sync, then nudge quiet sites so WP-Cron runs even without visitors.
    dailySyncs: async () => {
      const ids = await enqueueDailySyncs();
      for (const id of ids) await requestWakeup(id, "daily_sync");
      return ids.length;
    },
    // Headless sites (D137): both addresses checked once a day.
    headlessChecks: () => queueDueHeadlessChecks(),
    // Progress reporting (D165): baseline at the start, weekly position
    // checks and a monthly snapshot of every phrase the site shows for.
    rankWork: () => queueDueRankWork(),
    // Search Console (D172): daily sync of connected sites.
    googleWork: () => queueDueGoogleWork(),
    // GA4 (D176): daily sync of connected sites.
    gaWork: () => queueDueGaWork(),
    nudges: async () => {
      const ids = await sitesToNudge();
      for (const id of ids) await requestWakeup(id, "quiet");
      return ids.length;
    },
  };
}
