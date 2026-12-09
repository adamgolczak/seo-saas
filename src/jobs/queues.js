// Every queue the worker knows about, with its retry policy.
// Each external call (Anthropic, DataForSEO, Polar, Pixabay, WordPress,
// Resend) runs in a job on its own queue, with retries and cost logging.
export const QUEUES = {
  SYSTEM_PING: "system-ping",
  EMAIL_SEND: "email-send",
  MAINTENANCE: "maintenance",
  POLAR_WEBHOOK: "polar-webhook",
  WP_WAKEUP: "wp-wakeup",
  BRIEF_CRAWL: "brief-crawl",
  BRIEF_GENERATE: "brief-generate",
  PLAN_TOPUP: "plan-topup",
  PLAN_SEEDS: "plan-seeds",
  PLAN_RUN: "plan-run",
  MATERIAL_TOPICS: "material-topics",
  ARTICLE_RESEARCH: "article-research",
  ARTICLE_WRITE: "article-write",
  ARTICLE_FACT_CHECK: "article-fact-check",
  ARTICLE_IMAGE: "article-image",
  ARTICLE_REVISE: "article-revise",
  IMAGE_REQUEST: "image-request",
  BATCH_POLL: "batch-poll",
  ARTICLE_PUBLISH: "article-publish",
  ARTICLE_INDEX_CHECK: "article-index-check",
  NOTIFY: "notify",
  SITE_HEADLESS_CHECK: "site-headless-check",
  FX_RATE: "fx-rate",
  RANK_SNAPSHOT: "rank-snapshot",
  RANK_CHECK: "rank-check",
  RANK_COLLECT: "rank-collect",
  GOOGLE_CONNECT: "google-connect",
  GSC_SYNC: "gsc-sync",
  GA_CONNECT: "ga-connect",
  GA_SYNC: "ga-sync",
};

export const QUEUE_OPTIONS = {
  [QUEUES.SYSTEM_PING]: { retryLimit: 2, retryDelay: 5, retryBackoff: true },
  // Resend idempotency keys last 24 h; retries stay well inside that.
  [QUEUES.EMAIL_SEND]: { retryLimit: 5, retryDelay: 10, retryBackoff: true, retryDelayMax: 600 },
  [QUEUES.MAINTENANCE]: { retryLimit: 1, retryDelay: 60 },
  [QUEUES.POLAR_WEBHOOK]: {
    retryLimit: 10,
    retryDelay: 10,
    retryBackoff: true,
    retryDelayMax: 3600,
  },
  // One queued nudge per site (singletonKey = site ID); a failed nudge isn't
  // worth retrying, the next command or maintenance run sends another.
  [QUEUES.WP_WAKEUP]: { policy: "short", retryLimit: 1, retryDelay: 60 },
  // Onboarding (M3). A crawl retry re-reads the site (free); a generate
  // retry is one more Haiku call (about $0.01), so only one.
  [QUEUES.BRIEF_CRAWL]: { retryLimit: 2, retryDelay: 30, retryBackoff: true },
  [QUEUES.BRIEF_GENERATE]: { retryLimit: 1, retryDelay: 30 },
  // Keyword planning (M4). Top-up is database work only. A plan run stores
  // its DataForSEO data before the AI step, so a retry doesn't buy it twice;
  // DataForSEO rate limits (40202) and timeouts are worth a few retries.
  // "short": at most one queued top-up per site (singletonKey = site ID).
  [QUEUES.PLAN_TOPUP]: { policy: "short", retryLimit: 3, retryDelay: 30, retryBackoff: true },
  [QUEUES.PLAN_SEEDS]: { retryLimit: 1, retryDelay: 60 },
  [QUEUES.PLAN_RUN]: { retryLimit: 3, retryDelay: 60, retryBackoff: true, retryDelayMax: 900 },
  // "Artykuł z Twoich materiałów" (D78): one Haiku call, then DataForSEO for
  // the 3 suggested phrases (about $0.02 each). Each step is stored as it
  // finishes, so a retry never asks or buys twice. The customer waits.
  [QUEUES.MATERIAL_TOPICS]: {
    retryLimit: 3,
    retryDelay: 30,
    retryBackoff: true,
    retryDelayMax: 600,
  },
  // Article research (M5): SERP (stored, bought once), page fetches (free)
  // and one Haiku summary (about $0.01). The pages and the SERP are stored
  // before the AI step, so a retry doesn't buy them twice.
  [QUEUES.ARTICLE_RESEARCH]: {
    retryLimit: 3,
    retryDelay: 60,
    retryBackoff: true,
    retryDelayMax: 900,
  },
  // Writer (M5): a batch submit (nothing billed until the result) or a
  // direct Sonnet call (about $0.10 to $0.15). The run's input is stored
  // first; a retry resubmits it. Content problems (lint, bad JSON) are not
  // job retries: they go through the D70 recovery.
  [QUEUES.ARTICLE_WRITE]: { retryLimit: 2, retryDelay: 120, retryBackoff: true },
  // Fact check (Haiku, about $0.005 a try).
  [QUEUES.ARTICLE_FACT_CHECK]: { retryLimit: 2, retryDelay: 60, retryBackoff: true },
  // Featured image (Pixabay, free; 100 requests a minute per key). After the
  // last try the article goes to review without an image instead of failing.
  [QUEUES.ARTICLE_IMAGE]: { retryLimit: 3, retryDelay: 60, retryBackoff: true },
  // Customer revision (M5): one direct Sonnet call (about $0.12; the
  // customer waits, so no batch). The run's input is stored first; content
  // problems go through one targeted repair, not job retries. After the
  // last try the revision fails and its unit goes back to the quota.
  [QUEUES.ARTICLE_REVISE]: { retryLimit: 2, retryDelay: 60, retryBackoff: true },
  // "Zmień obraz" in the editor (Pixabay search or download, free). The
  // customer is waiting, so short delays; after the last try the request is
  // marked failed and the editor offers to try again.
  [QUEUES.IMAGE_REQUEST]: { retryLimit: 2, retryDelay: 3, retryBackoff: true },
  // Every 5 minutes; a failed poll is simply done again by the next one.
  [QUEUES.BATCH_POLL]: { policy: "short", retryLimit: 0 },
  // Every minute: due articles become plugin commands (database work only;
  // the plugin's pull is the external call). A failed sweep is simply done
  // again by the next one.
  [QUEUES.ARTICLE_PUBLISH]: { policy: "short", retryLimit: 0 },
  // Every 5 minutes (and at once for "Sprawdź ponownie"): due indexing
  // checks, a few free requests to the customer's site each (D10). The
  // checks repeat themselves on a schedule, so a failed sweep isn't retried.
  [QUEUES.ARTICLE_INDEX_CHECK]: { policy: "short", retryLimit: 0 },
  // Every minute: e-mails from new "Dziennik pracy" entries, reminders,
  // slow-run notices and admin alerts (D111 to D115). Database work only
  // (the e-mails go out as their own email-send jobs); a failed sweep is
  // simply done again by the next one.
  [QUEUES.NOTIFY]: { policy: "short", retryLimit: 0 },
  // Headless sites (D137): a few free requests to both addresses, once a
  // day (queued by maintenance), after an address change and on "Sprawdź
  // teraz". One queued check per site (singletonKey = site ID); the next
  // day's check repeats a failed one.
  [QUEUES.SITE_HEADLESS_CHECK]: { policy: "short", retryLimit: 0 },
  // NBP USD/PLN rate (D151): one free request a working day. Retries over
  // about an hour; if all fail the panel keeps yesterday's rate.
  [QUEUES.FX_RATE]: {
    policy: "short",
    retryLimit: 4,
    retryDelay: 300,
    retryBackoff: true,
    retryDelayMax: 1800,
  },
  // Progress reporting (D165). A snapshot is one Labs call (about $0.05);
  // a check posts up to 30 SERP tasks at once (about $0.054, charged at
  // posting). A failed DataForSEO answer isn't charged, so a few retries
  // are fine; after the last one the row fails and the sweep tries again
  // the next day. "short": one queued job per site (singletonKey).
  [QUEUES.RANK_SNAPSHOT]: {
    policy: "short",
    retryLimit: 3,
    retryDelay: 120,
    retryBackoff: true,
    retryDelayMax: 1800,
  },
  [QUEUES.RANK_CHECK]: {
    policy: "short",
    retryLimit: 3,
    retryDelay: 120,
    retryBackoff: true,
    retryDelayMax: 1800,
  },
  // Every 10 minutes; a failed collection is simply done again by the next.
  [QUEUES.RANK_COLLECT]: { policy: "short", retryLimit: 0 },
  // "Połącz z Google" (D170): free Google calls. The verify step waits for
  // the tag through retries (page caches): 1, 2, 4 … minutes, about an hour
  // in all (VERIFY_TRIES in src/lib/google/connection.js). Not "short":
  // a revoke job must not be dropped behind a locate job of the same site.
  [QUEUES.GOOGLE_CONNECT]: {
    retryLimit: 6,
    retryDelay: 60,
    retryBackoff: true,
    retryDelayMax: 1800,
  },
  // Search Console sync (D172): import, then daily. Quota errors wait 15
  // minutes as Google asks.
  [QUEUES.GSC_SYNC]: {
    policy: "short",
    retryLimit: 3,
    retryDelay: 900,
    retryBackoff: true,
    retryDelayMax: 3600,
  },
  // Google Analytics 4 (D176, L.1): free calls. The property search and the
  // revoke share a queue (not "short", like google-connect); the daily sync
  // waits 15 minutes after quota errors.
  [QUEUES.GA_CONNECT]: { retryLimit: 3, retryDelay: 60, retryBackoff: true, retryDelayMax: 900 },
  [QUEUES.GA_SYNC]: {
    policy: "short",
    retryLimit: 3,
    retryDelay: 900,
    retryBackoff: true,
    retryDelayMax: 3600,
  },
};

/** Create every queue (idempotent). Run at worker and producer start. */
export async function ensureQueues(boss) {
  for (const name of Object.values(QUEUES)) {
    await boss.createQueue(name, QUEUE_OPTIONS[name] ?? {});
  }
}
