// Keyword planning (M4, SCHEMA.md §5):
//
//   plan-topup  → fill free slots from reserve; if slots stay free, start the
//                 next run: a `plan` run for a fresh seed, or a `seeds` run
//                 when no fresh seed is left
//   plan-seeds  → keyword-planner seeds mode (Haiku) → `seeds` rows → top-up
//   plan-run    → DataForSEO for the seed → keyword-planner plan/manual mode
//                 → checkPlan gate (Haiku; one retry on Sonnet with the
//                 failures appended, D6) → keyword bank + calendar → top-up
//
// Costs (D49, D51): about $0.026 DataForSEO + $0.006 Haiku per seed. The
// caps in ../limits.js keep a confused loop from spending more than a few
// cents a day. A plan run whose data fits nothing on the site ends `no_fit`
// (D57): it isn't counted against the plan-run caps, so the next top-up
// tries the next seed at once (with its own, separate cap).
import { and, asc, desc, eq, inArray, isNull, lt, ne, or, sql } from "drizzle-orm";
import { getDb } from "../../db/index.js";
import {
  briefRuns,
  calendarItems,
  keywordClusters,
  keywords,
  moneyPagePhrases,
  planAttempts,
  planRuns,
  seeds,
  sites,
  wpPosts,
} from "../../db/schema/index.js";
import { sendJob } from "../../jobs/producer.js";
import { toPublicUrl } from "../site-address.js";
import { QUEUES } from "../../jobs/queues.js";
import { MODELS, runSkill } from "../ai/claude.js";
import { renderBrief } from "../brief/runs.js";
import { briefForModel } from "../brief/merge.js";
import { churchInputs, promptPresetsFor } from "../brief/presets.js";
import { checkPublishBefore, upcomingFeasts } from "./feasts.js";
import { getAccess } from "../customers.js";
import { marketFromBrief } from "../dataforseo/market.js";
import { researchSeed } from "../dataforseo/research.js";
import { checkPlan, fold, queryKey } from "../gates.js";
import { LIMITS, lastLimitReset } from "../limits.js";
import { itemTitle, logEvent, planParams } from "../events.js";
import { logger } from "../logger.js";
import { clashWarnings, countFreeSlots, fillFromReserve, placeNewItems } from "./calendar.js";
import { localDate, topicApprovalRequired } from "./schedule.js";
import { requestTopUp } from "./topup.js";
import { checkIntent } from "./intent.js";
import { manualExtras, materialForItem } from "./material.js";
import { nearPhrasesInput } from "../google/results.js";

export { requestTopUp };

export const ACTIVE_STATUSES = ["queued", "fetching_data", "planning"];
export const SEED_FRESH_DAYS = 30;
export const PLAN_KEYWORDS = 100;
export const MANUAL_KEYWORDS = 50;
const BANK_LIMIT = 1500;
const PAGES_LIMIT = 300;
const DEFAULT_SETTINGS = { max_new_items: 4, min_volume: 20, max_kd: 35 };

const log = logger.child({ mod: "planning" });

export class PlanError extends Error {
  constructor(code, message = code) {
    super(message);
    this.code = code;
    this.permanent = true;
  }
}

// ---------------------------------------------------------------------------
// Who gets planned

/** A site plans when its brief is approved, it isn't archived and the customer has access. */
export async function planningBlocker(site, db = getDb()) {
  if (!site || site.archivedAt) return "archived";
  if (!site.activeBriefVersionId || site.status !== "active") return "no_brief";
  const access = await getAccess(site.customerId, db);
  if (!access?.hasAccess) return "no_access";
  return null;
}

/**
 * Daily: every site that plans and is connected (or stale) gets a top-up.
 * Admin-only sites without the plugin (D45) plan only when started by hand.
 */
export async function enqueueDailyTopUps(db = getDb()) {
  const rows = await db
    .select({ id: sites.id })
    .from(sites)
    .where(
      and(
        isNull(sites.archivedAt),
        eq(sites.status, "active"),
        sql`${sites.activeBriefVersionId} IS NOT NULL`,
        inArray(sites.connectionStatus, ["connected", "stale"]),
      ),
    );
  for (const r of rows) await requestTopUp(r.id, "daily");
  return rows.length;
}

/**
 * Runs of these modes in the window, counted only after the newest admin
 * reset (`since`, D58). `noFit`: true counts only `no_fit` runs, false all
 * others.
 */
export async function countRuns(db, siteId, modes, interval, { since = null, noFit } = {}) {
  const [{ n }] = await db
    .select({ n: sql`count(*)::int` })
    .from(planRuns)
    .where(
      and(
        eq(planRuns.siteId, siteId),
        inArray(planRuns.mode, modes),
        sql`${planRuns.createdAt} > now() - ${interval}::interval`,
        since
          ? sql`${planRuns.createdAt} > ${new Date(since).toISOString()}::timestamptz`
          : undefined,
        noFit === true ? eq(planRuns.status, "no_fit") : undefined,
        noFit === false ? ne(planRuns.status, "no_fit") : undefined,
      ),
    );
  return n;
}

/**
 * Which planning cap stops a new plan run now, or null (D52, D57, D58).
 * `plan_day` / `plan_30d`: useful runs; `empty_day` / `empty_30d`: runs whose
 * data fitted nothing.
 */
export async function planCap(siteId, db = getDb()) {
  const since = await lastLimitReset(siteId, db);
  const count = (interval, noFit) => countRuns(db, siteId, ["plan"], interval, { since, noFit });
  if ((await count("1 day", false)) >= LIMITS.planRunsPerDay) return "plan_day";
  if ((await count("30 days", false)) >= LIMITS.planRunsPer30Days) return "plan_30d";
  if ((await count("1 day", true)) >= LIMITS.emptyPlanRunsPerDay) return "empty_day";
  if ((await count("30 days", true)) >= LIMITS.emptyPlanRunsPer30Days) return "empty_30d";
  return null;
}

async function activeRun(db, siteId) {
  const [r] = await db
    .select()
    .from(planRuns)
    .where(
      and(
        eq(planRuns.siteId, siteId),
        ne(planRuns.mode, "manual"),
        inArray(planRuns.status, ACTIVE_STATUSES),
      ),
    )
    .limit(1);
  return r ?? null;
}

async function freshSeed(db, siteId) {
  const [s] = await db
    .select()
    .from(seeds)
    .where(
      and(
        eq(seeds.siteId, siteId),
        or(
          isNull(seeds.lastResearchedAt),
          lt(seeds.lastResearchedAt, sql`now() - ${`${SEED_FRESH_DAYS} days`}::interval`),
        ),
      ),
    )
    .orderBy(sql`${seeds.lastResearchedAt} ASC NULLS FIRST`, asc(seeds.id))
    .limit(1);
  return s ?? null;
}

/**
 * Why no further plan run can start today, or null: a cap (planCap), or
 * `no_seeds` when no fresh seed is left and today's seeds run is used up.
 */
export async function planningStopped(siteId, db = getDb()) {
  const cap = await planCap(siteId, db);
  if (cap) return cap;
  if (await freshSeed(db, siteId)) return null;
  const since = await lastLimitReset(siteId, db);
  const seedsToday = await countRuns(db, siteId, ["seeds"], "1 day", { since });
  return seedsToday >= LIMITS.seedsRunsPerDay ? "no_seeds" : null;
}

/**
 * `plan-topup` job. Returns what it did: { filled, started: "plan"|"seeds"|null, reason }.
 */
export async function runTopUp(siteId, { reason = "daily", userId = null, db = getDb() } = {}) {
  const [site] = await db.select().from(sites).where(eq(sites.id, siteId));
  const blocker = await planningBlocker(site, db);
  if (blocker) return { skipped: blocker };

  return db.transaction(async (tx) => {
    const [locked] = await tx.select().from(sites).where(eq(sites.id, siteId)).for("update");
    const filled = await fillFromReserve(tx, locked);
    const free = await countFreeSlots(tx, locked);
    if (!free) return { filled, started: null, reason: "full" };
    if (await activeRun(tx, siteId)) return { filled, started: null, reason: "running" };

    const cap = await planCap(siteId, tx);
    if (cap) return { filled, started: null, reason: "capped", cap, free };

    const seed = await freshSeed(tx, siteId);
    if (seed) {
      const [run] = await tx
        .insert(planRuns)
        .values({
          siteId,
          mode: "plan",
          seed: seed.seed,
          briefVersionId: locked.activeBriefVersionId,
          reason,
          requestedBy: userId,
        })
        .returning();
      await sendJob(QUEUES.PLAN_RUN, { runId: run.id }, { singletonKey: run.id }, tx);
      return { filled, started: "plan", runId: run.id, free };
    }
    const since = await lastLimitReset(siteId, tx);
    if ((await countRuns(tx, siteId, ["seeds"], "1 day", { since })) >= LIMITS.seedsRunsPerDay) {
      return { filled, started: null, reason: "no_fresh_seeds", free };
    }
    const [run] = await tx
      .insert(planRuns)
      .values({
        siteId,
        mode: "seeds",
        briefVersionId: locked.activeBriefVersionId,
        reason,
        requestedBy: userId,
      })
      .returning();
    await sendJob(QUEUES.PLAN_SEEDS, { runId: run.id }, { singletonKey: run.id }, tx);
    return { filled, started: "seeds", runId: run.id, free };
  });
}

// ---------------------------------------------------------------------------
// Inputs

async function loadRun(runId, db) {
  const [row] = await db
    .select({ run: planRuns, site: sites })
    .from(planRuns)
    .innerJoin(sites, eq(sites.id, planRuns.siteId))
    .where(eq(planRuns.id, runId));
  return row ?? null;
}

export async function failRun(runId, error, db = getDb()) {
  const [run] = await db
    .update(planRuns)
    .set({ status: "failed", error: String(error).slice(0, 2000), finishedAt: new Date() })
    .where(and(eq(planRuns.id, runId), inArray(planRuns.status, ACTIVE_STATUSES)))
    .returning();
  if (run?.mode === "manual" && run.calendarItemId) {
    await addItemWarning(db, run.calendarItemId, { code: "plan_failed" });
  }
}

async function addItemWarning(db, itemId, warning) {
  await db
    .update(calendarItems)
    .set({
      warnings: sql`${calendarItems.warnings} || ${JSON.stringify([warning])}::jsonb`,
      updatedAt: new Date(),
    })
    .where(eq(calendarItems.id, itemId));
}

/** The brief as the planner sees it: guidelines in (D19), review-screen parts out. */
export async function plannerBrief(siteId, db) {
  const brief = await renderBrief(siteId, {}, db);
  if (!brief) throw new PlanError("no_brief");
  const out = { ...brief };
  delete out.questions;
  delete out.conflicts;
  delete out.skipped_users;
  return out;
}

/**
 * Church sites (D105): `today` and the feasts ahead, for seasonal seeds and
 * topics. Nothing for other sites or when no feast is near.
 */
export function seasonalInput(site, brief, now = new Date()) {
  if (site?.industryCode !== "church") return {};
  const today = localDate(now, site.timezone ?? "Europe/Warsaw");
  const feasts = upcomingFeasts(churchInputs(brief).tradition, today);
  return feasts.length ? { today, feasts } : {};
}

/** The brief's city and service areas: not topic words (relatedToSeed). */
export function placeWordsOf(brief) {
  const v = (f) => f?.value;
  const areas = Array.isArray(v(brief?.location?.areas)) ? v(brief.location.areas) : [];
  return [v(brief?.search?.location), ...areas].filter((x) => typeof x === "string");
}

function siteSettings(site) {
  return { ...DEFAULT_SETTINGS, ...(site.plannerSettings ?? {}) };
}

/** `queue`: everything planned, written or published (dedup, SKILL.md step 3). */
export async function queueFor(db, siteId) {
  const rows = await db
    .select({
      id: calendarItems.id,
      plannerItemId: calendarItems.plannerItemId,
      primaryKeyword: calendarItems.primaryKeyword,
      status: calendarItems.status,
      cluster: keywordClusters.name,
      customerTitle: calendarItems.customerTitle,
      job: calendarItems.job,
    })
    .from(calendarItems)
    .leftJoin(keywordClusters, eq(keywordClusters.id, calendarItems.clusterId))
    .where(and(eq(calendarItems.siteId, siteId), ne(calendarItems.status, "skipped")))
    .orderBy(asc(calendarItems.id));
  const status = { scheduled: "planned", reserve: "planned", handed_off: "written" };
  return rows.map((r) => ({
    id: r.plannerItemId ?? r.id,
    primary_keyword: r.primaryKeyword,
    status: status[r.status] ?? r.status,
    cluster: r.cluster ?? null,
    title: r.customerTitle ?? r.job?.suggested_title ?? null,
    secondary_keywords: Array.isArray(r.job?.secondary_keywords) ? r.job.secondary_keywords : [],
  }));
}

/** `site_pages`: the plugin's synced posts and pages, or the onboarding crawl. */
export async function sitePages(db, siteId) {
  const posts = await db
    .select({ url: wpPosts.permalink, title: wpPosts.title, postType: wpPosts.postType })
    .from(wpPosts)
    .where(
      and(
        eq(wpPosts.siteId, siteId),
        eq(wpPosts.wpStatus, "publish"),
        isNull(wpPosts.removedAt),
        inArray(wpPosts.postType, ["post", "page"]),
      ),
    )
    .orderBy(desc(wpPosts.modifiedGmt))
    .limit(PAGES_LIMIT);
  if (posts.length) {
    // Headless sites (D137): WordPress's permalinks on the public address.
    const [site] = await db
      .select({ url: sites.url, homeUrlKey: sites.homeUrlKey, postsPath: sites.postsPath })
      .from(sites)
      .where(eq(sites.id, siteId));
    return posts
      .filter((p) => p.url)
      .map((p) => ({ url: toPublicUrl(site, p.url, { type: p.postType }), title: p.title }));
  }
  const [crawl] = await db
    .select({ crawl: briefRuns.crawl })
    .from(briefRuns)
    .where(
      and(
        eq(briefRuns.siteId, siteId),
        eq(briefRuns.request, "full"),
        sql`${briefRuns.crawl} IS NOT NULL`,
      ),
    )
    .orderBy(desc(briefRuns.createdAt))
    .limit(1);
  return (crawl?.crawl?.pages ?? []).map((p) => ({ url: p.url, title: p.title }));
}

async function bankFor(db, siteId) {
  const rows = await db
    .select({ keyword: keywords.keyword, cluster: keywordClusters.name })
    .from(keywords)
    .leftJoin(keywordClusters, eq(keywordClusters.id, keywords.clusterId))
    .where(eq(keywords.siteId, siteId))
    .orderBy(desc(keywords.updatedAt))
    .limit(BANK_LIMIT);
  return rows.map((r) => ({ keyword: r.keyword, cluster: r.cluster ?? null }));
}

// ---------------------------------------------------------------------------
// Seeds mode

/** What a researched seed gave, for seeds mode's `seeds_researched[].result`. */
export function seedResult({ status, placed }) {
  if (status === "no_fit" || (status === "ok" && !placed)) return "no_fit";
  return status === "ok" ? "planned" : "failed";
}

/** `plan-seeds` job: ask for 3 to 8 seeds, store them, then top up again. */
export async function runSeeds(runId, { pgbossJobId, sdk, db = getDb() } = {}) {
  const row = await loadRun(runId, db);
  if (!row || !ACTIVE_STATUSES.includes(row.run.status)) return { skipped: true };
  const { run, site } = row;
  const brief = await plannerBrief(site.id, db);
  const researched = await db
    .select({
      seed: seeds.seed,
      last: seeds.lastResearchedAt,
      status: planRuns.status,
      // Runs from before `no_fit` existed: "ok" with nothing placed.
      placed: sql`(SELECT count(*)::int FROM ${calendarItems} WHERE ${calendarItems.planRunId} = ${planRuns.id})`,
    })
    .from(seeds)
    .leftJoin(planRuns, eq(planRuns.id, seeds.lastPlanRunId))
    .where(and(eq(seeds.siteId, site.id), sql`${seeds.lastResearchedAt} IS NOT NULL`))
    .orderBy(desc(seeds.lastResearchedAt))
    .limit(200);
  const near = await nearPhrasesInput(site, await sitePages(db, site.id), db);
  const input = {
    mode: "seeds",
    ...seasonalInput(site, brief),
    brief,
    seeds_researched: researched.map((s) => ({
      seed: s.seed,
      last_researched: s.last.toISOString().slice(0, 10),
      result: seedResult(s),
    })),
    // D173: phrases at positions 11–20 (Search Console), only when there are some.
    ...(near.length ? { near_first_page: near } : {}),
  };
  await db
    .update(planRuns)
    .set({ status: "planning", input, error: null })
    .where(eq(planRuns.id, runId));

  const done = await db
    .select()
    .from(planAttempts)
    .where(eq(planAttempts.planRunId, runId))
    .orderBy(asc(planAttempts.attemptNo));
  const { json, apiCallId } = await runSkill({
    skill: "keyword-planner",
    input,
    model: MODELS.planner,
    sdk,
    presets: promptPresetsFor(site, input?.brief),
    meta: {
      purpose: "seeds",
      customerId: site.customerId,
      siteId: site.id,
      planRunId: run.id,
      pgbossJobId,
    },
  });
  const list = Array.isArray(json?.seeds) ? json.seeds : [];
  const clean = [];
  for (const s of list) {
    const seed = typeof s?.seed === "string" ? s.seed.replace(/\s+/g, " ").trim().slice(0, 80) : "";
    const key = queryKey(seed);
    if (seed && key && !clean.some((c) => c.key === key)) clean.push({ seed, key });
  }
  const ok = clean.length > 0;

  return db.transaction(async (tx) => {
    const [attempt] = await tx
      .insert(planAttempts)
      .values({
        planRunId: runId,
        attemptNo: done.length + 1,
        model: MODELS.planner,
        output: json,
        checkOk: ok,
        checkFailures: ok ? [] : ["no seeds returned"],
        apiCallId,
      })
      .returning();
    for (const s of clean.slice(0, 8)) {
      await tx
        .insert(seeds)
        .values({ siteId: site.id, seed: s.seed, queryKey: s.key })
        .onConflictDoNothing();
    }
    await tx
      .update(planRuns)
      .set({
        status: ok ? "ok" : "failed_check",
        acceptedAttemptId: ok ? attempt.id : null,
        error: ok ? null : "no seeds returned",
        finishedAt: new Date(),
      })
      .where(eq(planRuns.id, runId));
    if (ok) await requestTopUp(site.id, "after_seeds", tx);
    return { seeds: clean.length };
  });
}

// ---------------------------------------------------------------------------
// Plan and manual modes

/** checkPlan, adjusted for manual mode (D17): the customer's choices only warn. */
export function gatePlan(plan, input) {
  if (!plan || typeof plan !== "object") {
    return { ok: false, failures: ["reply is not a JSON object"], warnings: [] };
  }
  const result = checkPlan(plan, input);
  const failures = [...result.failures];
  const warnings = [...result.warnings];
  if (plan.status === "ok" && !Array.isArray(plan.clusters)) failures.push("clusters missing");
  if (plan.status === "ok" && !Array.isArray(plan.new_items)) failures.push("new_items missing");
  if (input.mode === "manual" && plan.status === "ok") {
    const n = plan.new_items?.length ?? 0;
    if (n !== 1) failures.push(`manual mode needs exactly 1 new item, got ${n}`);
    const customerChoice =
      /cannibalises|keyword missing from suggested_title|is not a blog intent|already in queue|near-first-page phrase/;
    return {
      ok: failures.every((f) => customerChoice.test(f)),
      failures: failures.filter((f) => !customerChoice.test(f)),
      warnings: [...warnings, ...failures.filter((f) => customerChoice.test(f))],
    };
  }
  return { ok: failures.length === 0, failures, warnings };
}

/** Fetch the data (once; a job retry reuses it) and build the planner input. */
async function prepareInput(row, { pgbossJobId, db, research = researchSeed }) {
  const { run, site } = row;
  if (run.input?.keyword_data) return run.input;
  const brief = await plannerBrief(site.id, db);
  const market = marketFromBrief(brief);
  await db
    .update(planRuns)
    .set({
      status: "fetching_data",
      dataMarket: { country: market.country, language: market.language },
      dfsLocationCode: market.locationCode,
      dfsLanguageCode: market.languageCode,
      error: null,
    })
    .where(eq(planRuns.id, run.id));

  let manual = null;
  let bought = null;
  if (run.mode === "manual") {
    const [item] = await db
      .select()
      .from(calendarItems)
      .where(eq(calendarItems.id, run.calendarItemId));
    if (!item) throw new PlanError("no_item");
    manual = { title: item.customerTitle, keyword: item.customerKeyword, notes: item.notes };
    // An item made from the customer's material (D78): the topic's angle
    // and word count, and the phrase data bought for the suggestion.
    const extras = manualExtras(await materialForItem(db, item.id), run.seed);
    if (extras) {
      manual.notes = [extras.notes, item.notes].filter(Boolean).join("\n\n") || null;
      manual.target_word_count = extras.target_word_count;
      bought = extras.research;
    }
  }
  const seed = run.seed;
  const data =
    bought ??
    (await research({
      seed,
      market,
      limit: run.mode === "manual" ? MANUAL_KEYWORDS : PLAN_KEYWORDS,
      placeWords: placeWordsOf(brief),
      meta: { customerId: site.customerId, siteId: site.id, planRunId: run.id, pgbossJobId },
    }));
  const settings = siteSettings(site);
  const pages = await sitePages(db, site.id);
  // D173: plan mode only (a manual job keeps the customer's own topic).
  const near = run.mode === "plan" ? await nearPhrasesInput(site, pages, db) : [];
  const input = {
    mode: run.mode,
    brief,
    seed,
    data_market: { country: market.country, language: market.language },
    keyword_data: data.keyword_data,
    paa_questions: data.paa_questions,
    serp_top: data.serp_top,
    keyword_bank: await bankFor(db, site.id),
    queue: (await queueFor(db, site.id)).filter((q) => q.id !== run.calendarItemId),
    site_pages: pages,
    settings: run.mode === "manual" ? { ...settings, max_new_items: 1 } : settings,
    ...(run.mode === "plan" ? seasonalInput(site, brief) : {}),
    ...(near.length ? { near_first_page: near } : {}),
  };
  if (manual) input.manual = manual;
  await db.update(planRuns).set({ input }).where(eq(planRuns.id, run.id));
  return input;
}

async function attemptOnce({ run, site, input, model, retry, pgbossJobId, sdk }) {
  const meta = {
    purpose: "plan",
    customerId: site.customerId,
    siteId: site.id,
    planRunId: run.id,
    pgbossJobId,
  };
  try {
    const { json, text, apiCallId } = await runSkill({
      skill: "keyword-planner",
      input,
      model,
      sdk,
      retry,
      presets: promptPresetsFor(site, input?.brief),
      meta,
      maxTokens: 64_000,
    });
    return { json, text, apiCallId, gate: gatePlan(json, input) };
  } catch (err) {
    // A reply that isn't JSON or was cut off is a failed attempt, not a
    // failed job: it goes to the retry model like a failed check.
    if (err.code === "bad_json" || err.code === "max_tokens") {
      return {
        json: null,
        text: err.text ?? "",
        apiCallId: err.apiCallId ?? null,
        gate: { ok: false, failures: [`reply rejected: ${err.message}`], warnings: [] },
      };
    }
    throw err;
  }
}

/**
 * `plan-run` job (plan and manual modes). Attempt 1 on Haiku; if the gate
 * fails, attempt 2 on Sonnet with the failures appended (D6); if that fails
 * too, the run is `failed_check` and nothing reaches the calendar.
 */
export async function runPlan(runId, { pgbossJobId, sdk, research, serp, db = getDb() } = {}) {
  const row = await loadRun(runId, db);
  if (!row || !ACTIVE_STATUSES.includes(row.run.status)) return { skipped: true };
  const { run, site } = row;
  const input = await prepareInput(row, { pgbossJobId, db, research });
  await db.update(planRuns).set({ status: "planning" }).where(eq(planRuns.id, runId));

  const previous = await db
    .select()
    .from(planAttempts)
    .where(eq(planAttempts.planRunId, runId))
    .orderBy(asc(planAttempts.attemptNo));
  const models = [MODELS.planner, MODELS.plannerRetry];
  let last = previous.at(-1) ?? null;
  // A job retry after an accepted answer (e.g. the D64 SERP step failed)
  // reuses it: the model is never asked or paid twice for the same run.
  const accepted = previous.find((a) => a.checkOk);
  let result = accepted
    ? {
        attempt: accepted,
        plan: accepted.output,
        gate: { ok: true, failures: [], warnings: accepted.checkWarnings ?? [] },
      }
    : null;
  for (let no = previous.length + 1; !result && no <= models.length; no += 1) {
    const retry = last
      ? {
          previousText: last.output?.__text ?? JSON.stringify(last.output),
          failures: last.checkFailures,
        }
      : null;
    const out = await attemptOnce({
      run,
      site,
      input,
      model: models[no - 1],
      retry,
      pgbossJobId,
      sdk,
    });
    const [attempt] = await db
      .insert(planAttempts)
      .values({
        planRunId: runId,
        attemptNo: no,
        model: models[no - 1],
        output: out.json ?? { __text: out.text },
        checkOk: out.gate.ok,
        checkFailures: out.gate.failures,
        checkWarnings: out.gate.warnings,
        apiCallId: out.apiCallId,
      })
      .returning();
    log.info("plan attempt", {
      runId,
      no,
      model: models[no - 1],
      ok: out.gate.ok,
      failures: out.gate.failures.length,
    });
    if (out.gate.ok) {
      result = { attempt, plan: out.json, gate: out.gate };
      break;
    }
    last = attempt;
  }

  if (!result) {
    const failures = last?.checkFailures ?? [];
    await db
      .update(planRuns)
      .set({
        status: "failed_check",
        error: `checkPlan failed twice: ${failures.slice(0, 5).join("; ")}`.slice(0, 2000),
        finishedAt: new Date(),
      })
      .where(eq(planRuns.id, runId));
    await markSeedResearched(db, run);
    await planFailedEvent(db, run, "check");
    if (run.mode === "manual")
      await addItemWarning(db, run.calendarItemId, { code: "plan_failed" });
    return { status: "failed_check" };
  }

  if (result.plan.status === "wrong_market") {
    await db
      .update(planRuns)
      .set({ status: "wrong_market", acceptedAttemptId: result.attempt.id, finishedAt: new Date() })
      .where(eq(planRuns.id, runId));
    await markSeedResearched(db, run);
    await planFailedEvent(db, run, "market");
    if (run.mode === "manual")
      await addItemWarning(db, run.calendarItemId, { code: "plan_failed" });
    return { status: "wrong_market" };
  }

  // Same search intent as a live article, or the site already ranks (D64).
  const clashes = await checkIntent({
    db,
    site,
    market: marketFromBrief(input.brief),
    jobs: Array.isArray(result.plan.new_items) ? result.plan.new_items : [],
    meta: { customerId: site.customerId, siteId: site.id, planRunId: run.id, pgbossJobId },
    exceptItemId: run.mode === "manual" ? run.calendarItemId : null,
    serp,
  });
  return applyPlan({ run, site, input, ...result, clashes }, db);
}

/** A run that put nothing on the calendar because the plan failed. */
async function planFailedEvent(db, run, reason) {
  let title = null;
  if (run.calendarItemId) {
    const [item] = await db
      .select()
      .from(calendarItems)
      .where(eq(calendarItems.id, run.calendarItemId));
    title = item ? itemTitle(item) : null;
  }
  await logEvent(db, {
    siteId: run.siteId,
    code: "plan_failed",
    calendarItemId: run.calendarItemId ?? null,
    params: { seed: run.seed ?? null, title, reason, manual: run.mode === "manual" },
  });
}

function asInt(v) {
  return typeof v === "number" && Number.isFinite(v) ? Math.round(v) : null;
}
function asCpc(v) {
  return typeof v === "number" && Number.isFinite(v) ? v.toFixed(2) : null;
}
const INTENTS = ["informational", "commercial", "transactional", "navigational"];
const ROLES = ["primary", "secondary", "support", "skip"];

/**
 * The seed's data was bought: don't research it again for 30 days, whatever
 * the outcome (a failed gate or wrong market would fail the same way).
 */
async function markSeedResearched(db, run) {
  if (run.mode !== "plan" || !run.seed) return;
  const now = new Date();
  await db
    .insert(seeds)
    .values({
      siteId: run.siteId,
      seed: run.seed,
      queryKey: queryKey(run.seed),
      lastResearchedAt: now,
      lastPlanRunId: run.id,
    })
    .onConflictDoUpdate({
      target: [seeds.siteId, seeds.queryKey],
      set: { lastResearchedAt: now, lastPlanRunId: run.id },
    });
}

const hostOf = (u) => {
  try {
    const url = new URL(u);
    if (!/^https?:$/.test(url.protocol)) return null;
    return url.hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return null;
  }
};

/**
 * Rows for `money_page_phrases` from a plan's `money_page_opportunities`:
 * the volume from the fetched data (as in the keyword bank), the page only
 * when it is on the site's host, one row per query.
 */
export function moneyPageRows(plan, { site, byFold = new Map() }) {
  const host = hostOf(site.url);
  const seen = new Set();
  const out = [];
  for (const o of Array.isArray(plan?.money_page_opportunities)
    ? plan.money_page_opportunities
    : []) {
    const keyword = String(o?.keyword ?? "")
      .trim()
      .slice(0, 200);
    const key = queryKey(keyword);
    const page = typeof o?.money_page === "string" ? o.money_page.trim().slice(0, 500) : "";
    if (!keyword || !key || seen.has(key) || !host || hostOf(page) !== host) continue;
    seen.add(key);
    const src = byFold.get(fold(keyword));
    out.push({
      keyword,
      queryKey: key,
      searchVolume: asInt(src ? src.search_volume : o.search_volume),
      moneyPage: page,
      note: typeof o.note === "string" && o.note.trim() ? o.note.trim().slice(0, 300) : null,
    });
  }
  return out;
}

/** Store an accepted plan: clusters, keyword bank, calendar items (or the manual item's job). */
async function applyPlan({ run, site, input, attempt, plan, gate, clashes = new Map() }, db) {
  const byFold = new Map((input.keyword_data ?? []).map((k) => [fold(k.keyword), k]));
  return db.transaction(async (tx) => {
    const [locked] = await tx.select().from(sites).where(eq(sites.id, site.id)).for("update");
    const now = new Date();

    // Clusters: one per topic per site. A cluster the planner attaches to
    // an existing one (`attach_to_existing`), or one with the name of an
    // existing cluster, joins it; otherwise one row per pillar query.
    const clusterIds = new Map();
    const byName = new Map();
    for (const c of await tx
      .select({ id: keywordClusters.id, name: keywordClusters.name })
      .from(keywordClusters)
      .where(eq(keywordClusters.siteId, site.id))
      .orderBy(asc(keywordClusters.createdAt))) {
      if (!byName.has(fold(c.name))) byName.set(fold(c.name), c.id);
    }
    for (const c of plan.clusters ?? []) {
      const name = String(c?.name ?? c?.pillar_keyword ?? "")
        .trim()
        .slice(0, 200);
      if (!name) continue;
      const attach = typeof c.attach_to_existing === "string" ? fold(c.attach_to_existing) : "";
      let id = (attach && byName.get(attach)) || byName.get(fold(name)) || null;
      if (!id) {
        const pillar = String(c.pillar_keyword ?? name)
          .trim()
          .slice(0, 200);
        const key = queryKey(pillar) || queryKey(name);
        const [row] = await tx
          .insert(keywordClusters)
          .values({ siteId: site.id, name, pillarKeyword: pillar, pillarQueryKey: key })
          .onConflictDoUpdate({
            target: [keywordClusters.siteId, keywordClusters.pillarQueryKey],
            set: { name: sql`keyword_clusters.name` },
          })
          .returning({ id: keywordClusters.id });
        id = row.id;
        byName.set(fold(name), id);
      }
      clusterIds.set(fold(name), id);
    }

    // Keyword bank, deduplicated on queryKey (newest judgement wins; the
    // numbers always come from the data the run fetched).
    for (const c of plan.clusters ?? []) {
      const clusterId = clusterIds.get(fold(c?.name ?? c?.pillar_keyword ?? "")) ?? null;
      for (const k of c?.keywords ?? []) {
        const kw = String(k?.keyword ?? "")
          .trim()
          .slice(0, 200);
        const key = queryKey(kw);
        if (!kw || !key) continue;
        const src = byFold.get(fold(kw)) ?? {};
        const values = {
          siteId: site.id,
          clusterId,
          keyword: kw,
          queryKey: key,
          variants: Array.isArray(k.variants) ? k.variants.map(String).slice(0, 20) : [],
          dataCountry: input.data_market.country,
          dataLanguage: input.data_market.language,
          searchVolume: asInt(src.search_volume),
          aiSearchVolume: asInt(src.ai_search_volume),
          keywordDifficulty: asInt(src.keyword_difficulty),
          cpc: asCpc(src.cpc),
          competition: src.competition ?? null,
          dfsIntent: src.dfs_intent ?? null,
          intent: INTENTS.includes(k.intent) ? k.intent : null,
          role: ROLES.includes(k.role) ? k.role : null,
          priority: [1, 2, 3].includes(k.priority) ? k.priority : null,
          coveredByUrl: typeof k.covered_by === "string" ? k.covered_by.slice(0, 500) : null,
          skipReason: typeof k.skip_reason === "string" ? k.skip_reason.slice(0, 500) : null,
          firstPlanRunId: run.id,
          lastPlanRunId: run.id,
          dataFetchedAt: src.keyword ? now : null,
        };
        const { firstPlanRunId: _first, siteId: _site, queryKey: _key, ...update } = values;
        await tx
          .insert(keywords)
          .values(values)
          .onConflictDoUpdate({
            target: [keywords.siteId, keywords.queryKey],
            set: { ...update, updatedAt: now },
          });
      }
    }

    // "Frazy dla Twoich stron": only pages on the site's own host.
    for (const o of moneyPageRows(plan, { site, byFold })) {
      await tx
        .insert(moneyPagePhrases)
        .values({ ...o, siteId: site.id, planRunId: run.id })
        .onConflictDoUpdate({
          target: [moneyPagePhrases.siteId, moneyPagePhrases.queryKey],
          set: {
            keyword: o.keyword,
            searchVolume: o.searchVolume,
            moneyPage: o.moneyPage,
            note: o.note,
            planRunId: run.id,
            updatedAt: now,
          },
        });
    }

    const items = Array.isArray(plan.new_items) ? plan.new_items : [];
    let placed = [];
    const skippedDup = [];
    const sameIntent = [];
    const dropped = [];
    if (run.mode === "manual") {
      const it = items[0];
      const [item] = await tx
        .select()
        .from(calendarItems)
        .where(eq(calendarItems.id, run.calendarItemId))
        .for("update");
      if (item && item.status !== "handed_off") {
        const primary = String(it.primary_keyword ?? item.primaryKeyword)
          .trim()
          .slice(0, 200);
        const job = { ...it, id: item.id, suggested_title: item.customerTitle };
        const warnings = [
          ...(await clashWarnings(tx, site.id, { keyword: primary, exceptItemId: item.id })),
          ...gate.warnings
            .filter((w) => w !== "no new items queued")
            .map((text) => ({ code: "gate", text })),
        ];
        if (plan.summary?.note)
          warnings.push({ code: "planner_note", text: String(plan.summary.note) });
        const clash = clashes.get(fold(primary));
        if (clash?.code === "same_intent")
          warnings.push({ code: "same_intent", title: clash.title });
        if (clash?.code === "covered") warnings.push({ code: "serp_covered", title: clash.url });
        await tx
          .update(calendarItems)
          .set({
            planRunId: run.id,
            plannerItemId: typeof it.id === "string" ? it.id.slice(0, 200) : null,
            plannerJob: it,
            job,
            primaryKeyword: primary,
            primaryQueryKey: queryKey(primary) || item.primaryQueryKey,
            clusterId: clusterIds.get(fold(it.cluster ?? "")) ?? null,
            warnings,
            updatedAt: now,
          })
          .where(eq(calendarItems.id, item.id));
        placed = [item];
      }
    } else {
      // Never two planner items on one query (EXCLUDE constraint): a job
      // whose query is already planned is dropped and noted on the run.
      const live = await tx
        .select({ key: calendarItems.primaryQueryKey })
        .from(calendarItems)
        .where(
          and(
            eq(calendarItems.siteId, site.id),
            eq(calendarItems.origin, "planner"),
            ne(calendarItems.status, "skipped"),
          ),
        );
      const taken = new Set(live.map((l) => l.key));
      const pending = topicApprovalRequired(locked) ? "pending" : "not_required";
      const values = [];
      for (const it of items) {
        const primary = String(it?.primary_keyword ?? "")
          .trim()
          .slice(0, 200);
        const key = queryKey(primary);
        if (!primary || !key || taken.has(key)) {
          skippedDup.push(primary);
          continue;
        }
        const clash = clashes.get(fold(primary));
        if (clash) {
          dropped.push({
            code: clash.code,
            keyword: primary,
            with: clash.title ?? clash.keyword ?? null,
            url: clash.url ?? null,
          });
          sameIntent.push(
            clash.code === "covered"
              ? `${primary} (site ranks: ${clash.url})`
              : `${primary} ~ ${clash.keyword} (${clash.shared}/10)`,
          );
          continue;
        }
        taken.add(key);
        values.push({
          siteId: site.id,
          customerId: site.customerId,
          origin: "planner",
          plannerItemId: typeof it.id === "string" ? it.id.slice(0, 200) : null,
          planRunId: run.id,
          plannerJob: it,
          // `publish_before` only when it names a feast the planner was given (D105).
          job: checkPublishBefore(it, input.feasts),
          primaryKeyword: primary,
          primaryQueryKey: key,
          clusterId: clusterIds.get(fold(it.cluster ?? "")) ?? null,
          topicApproval: pending,
        });
      }
      placed = await placeNewItems(tx, locked, values, now);
      await markSeedResearched(tx, run);
    }

    // Nothing new reached the calendar (no fitting data, D57, or every job
    // already planned or the same intent as a live article, D64): the run
    // doesn't count against the plan-run caps; the top-up tries the next seed.
    const noFit = run.mode !== "manual" && placed.length === 0;
    await tx
      .update(planRuns)
      .set({
        status: noFit ? "no_fit" : "ok",
        acceptedAttemptId: attempt.id,
        error:
          [
            skippedDup.length ? `already planned: ${skippedDup.join(", ")}` : null,
            sameIntent.length ? `same intent or covered: ${sameIntent.join(", ")}` : null,
          ]
            .filter(Boolean)
            .join("; ")
            .slice(0, 2000) || null,
        finishedAt: now,
      })
      .where(eq(planRuns.id, run.id));
    if (run.mode === "manual") {
      if (placed[0]) {
        const job = items[0] ?? {};
        await logEvent(tx, {
          siteId: site.id,
          code: "own_title_checked",
          calendarItemId: placed[0].id,
          params: {
            title: itemTitle(placed[0]),
            keyword: String(job.primary_keyword ?? placed[0].primaryKeyword ?? ""),
            volume: asInt(job.search_volume),
          },
          at: now,
        });
      }
    } else {
      await logEvent(tx, {
        siteId: site.id,
        code: noFit ? "plan_no_fit" : "plan_done",
        params: planParams({
          seed: run.seed,
          plan,
          planned: placed.length,
          alreadyPlanned: skippedDup,
          clashes: dropped,
        }),
        at: now,
      });
      await requestTopUp(site.id, noFit ? "after_no_fit" : "after_plan", tx);
    }
    return {
      status: noFit ? "no_fit" : "ok",
      items: placed.length,
      scheduled: placed.filter((p) => p.status === "scheduled").length,
    };
  });
}

// ---------------------------------------------------------------------------
// Manual mode entry point (D17)

/** Start the manual planner for a customer title (after addCustomerTitle / a keyword edit). */
export async function startManualRun({ siteId, itemId, userId = null }, db = getDb()) {
  return db.transaction(async (tx) => {
    const [site] = await tx.select().from(sites).where(eq(sites.id, siteId)).for("update");
    const [item] = await tx
      .select()
      .from(calendarItems)
      .where(and(eq(calendarItems.id, itemId), eq(calendarItems.siteId, siteId)));
    if (!site || !item || item.origin !== "customer") throw new PlanError("bad_request");
    // A newer run replaces an unfinished older one for the same item.
    await tx
      .update(planRuns)
      .set({ status: "failed", error: "replaced by a newer run", finishedAt: new Date() })
      .where(and(eq(planRuns.calendarItemId, itemId), inArray(planRuns.status, ACTIVE_STATUSES)));
    await tx
      .update(calendarItems)
      .set({
        warnings: sql`(SELECT COALESCE(jsonb_agg(w), '[]'::jsonb) FROM jsonb_array_elements(${calendarItems.warnings}) w WHERE w->>'code' NOT IN ('plan_failed', 'gate', 'planner_note'))`,
      })
      .where(eq(calendarItems.id, itemId));
    const [run] = await tx
      .insert(planRuns)
      .values({
        siteId,
        mode: "manual",
        seed: item.customerKeyword ?? item.customerTitle,
        calendarItemId: itemId,
        briefVersionId: site.activeBriefVersionId,
        reason: "manual",
        requestedBy: userId,
      })
      .returning();
    await sendJob(QUEUES.PLAN_RUN, { runId: run.id }, { singletonKey: run.id }, tx);
    return run;
  });
}

// ---------------------------------------------------------------------------
// Reads for the UI

export async function latestRuns(siteId, limit = 10, db = getDb()) {
  return db
    .select()
    .from(planRuns)
    .where(eq(planRuns.siteId, siteId))
    .orderBy(desc(planRuns.createdAt))
    .limit(limit);
}

export async function attemptsFor(runIds, db = getDb()) {
  if (!runIds.length) return [];
  return db
    .select({
      planRunId: planAttempts.planRunId,
      attemptNo: planAttempts.attemptNo,
      model: planAttempts.model,
      checkOk: planAttempts.checkOk,
      checkFailures: planAttempts.checkFailures,
      checkWarnings: planAttempts.checkWarnings,
      summary: sql`${planAttempts.output}->'summary'`,
    })
    .from(planAttempts)
    .where(inArray(planAttempts.planRunId, runIds))
    .orderBy(asc(planAttempts.attemptNo));
}
