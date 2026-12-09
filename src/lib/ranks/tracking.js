// Progress reporting, data side (D165, D168). No customer work needed:
//
//   Snapshot  DataForSEO Labs "ranked keywords" of the domain: every phrase
//             the site already shows for, with positions. At the start
//             (baseline) and once a month from the 25th, so the monthly
//             e-mail on the 1st has fresh numbers. $0.012 + $0.00012 a row,
//             at most SNAPSHOT_ROWS rows (at most about $0.024).
//             Search Console is the main source (17b); these snapshots are
//             for sites without it.
//   Check     Weekly Standard-queue SERP check (top CHECK_DEPTH) of up to
//             MAX_PHRASES phrases. NOT SCHEDULED since D168 (Adam
//             2026-12-09: Search Console gives positions for free); kept
//             for a possible local-position option later. postCheck and
//             collectChecks still work when a check job is sent by hand.
//
// Prices and request shapes from docs.dataforseo.com and dataforseo.com/
// pricing, read 2026-12-09. Every call goes through the DataForSEO client,
// so it lands in `api_calls` with the customer's id (purpose rank_tracking).
import { and, desc, eq, inArray, isNotNull, isNull, lt, sql } from "drizzle-orm";
import { getDb } from "../../db/index.js";
import {
  articles,
  calendarItems,
  keywords,
  moneyPagePhrases,
  rankChecks,
  rankPositions,
  rankSnapshots,
  sites,
} from "../../db/schema/index.js";
import { queryKey } from "../gates.js";
import { COUNTRIES, marketFromBrief } from "../dataforseo/market.js";
import { dfsGet, dfsLive, dfsTaskPost } from "../dataforseo/client.js";
import { renderBrief } from "../brief/runs.js";
import { LIVE_STATUSES } from "../planning/calendar.js";
import { localDate, zonedTime } from "../planning/schedule.js";
import { sendJob } from "../../jobs/producer.js";
import { QUEUES } from "../../jobs/queues.js";
import { logger } from "../logger.js";
import { getSetting } from "../app-settings.js";
import { CHECK_DEPTH, MAX_MONEY_PHRASES, MAX_PHRASES, SNAPSHOT_ROWS } from "./constants.js";

export const PATHS = Object.freeze({
  ranked: "dataforseo_labs/google/ranked_keywords/live",
  post: "serp/google/organic/task_post",
  ready: "serp/google/organic/tasks_ready",
  get: (id) => `serp/google/organic/task_get/advanced/${id}`,
});

export { CHECK_DEPTH, MAX_MONEY_PHRASES, MAX_PHRASES, SNAPSHOT_ROWS };
const DAY = 86_400_000;
// A failed snapshot or check is tried again the next day, not every sweep.
const RETRY_FAILED_DAYS = 1;
// Crash leftovers: a snapshot still pending, or a check still posting.
const STUCK_MS = 60 * 60_000;
// Queued tasks: after this, ask for each one directly (tasks_ready lists a
// task once, so a lost answer would otherwise wait forever) ...
const DIRECT_GET_AFTER_MS = 2 * 3600_000;
// ... and after this, give up (tasks_ready keeps them 3 days).
const GIVE_UP_AFTER_MS = 3 * DAY;
const DIRECT_GETS_PER_RUN = 60;
const SWEEP_LIMIT = 50;

// Articles that never reached the site or left it.
const DEAD = ["failed", "rejected_duplicate", "unpublished"];

// ---------------------------------------------------------------------------
// Pure helpers (tested in tests/ranks.test.js)

/**
 * "https://www.Example.pl/blog/" → "example.pl" (DataForSEO `target`);
 * null for addresses Google can't rank (IP, localhost, .local, .test).
 */
export function siteDomain(url) {
  try {
    const u = new URL(/^https?:\/\//i.test(url) ? url : `https://${url}`);
    const host = u.hostname.toLowerCase().replace(/^www\./, "");
    // Google ranks public domains only: no IPs, localhost or LAN names.
    if (!host.includes(".") || /^[\d.]+$/.test(host) || host.startsWith("[")) return null;
    if (/\.(local|lan|test|localhost|internal)$/.test(host)) return null;
    return host;
  } catch {
    return null;
  }
}

/** A SERP item's domain is the site's: the same host, with or without www. */
export function sameDomain(domain, target) {
  if (!domain || !target) return false;
  return (
    String(domain)
      .toLowerCase()
      .replace(/^www\./, "") === target
  );
}

/**
 * The site's best organic position in one task_get/advanced result:
 * `{ position, url }`, or `{ position: null, url: null }` when it isn't
 * there. Position = `rank_group` (counted among organic results only).
 */
export function positionInSerp(result, target) {
  const items = Array.isArray(result?.items) ? result.items : [];
  let best = null;
  for (const it of items) {
    if (it?.type !== "organic" || !sameDomain(it.domain, target)) continue;
    const pos = Number(it.rank_group);
    if (!Number.isFinite(pos) || pos < 1) continue;
    if (!best || pos < best.position) best = { position: pos, url: it.url ?? null };
  }
  return best ?? { position: null, url: null };
}

const n = (v) => (typeof v === "number" && Number.isFinite(v) ? v : 0);

/** The Labs ranked_keywords result → snapshot columns. */
export function snapshotFromLabs(result) {
  const r = result?.[0] ?? {};
  const org = r.metrics?.organic ?? {};
  const top3 = n(org.pos_1) + n(org.pos_2_3);
  const top10 = top3 + n(org.pos_4_10);
  const top30 = top10 + n(org.pos_11_20) + n(org.pos_21_30);
  const items = [];
  const seen = new Set();
  for (const it of Array.isArray(r.items) ? r.items : []) {
    const keyword = String(it?.keyword_data?.keyword ?? "").trim();
    const serp = it?.ranked_serp_element?.serp_item ?? {};
    const position = Number(serp.rank_group);
    if (!keyword || !Number.isFinite(position)) continue;
    const key = queryKey(keyword);
    if (seen.has(key)) continue;
    seen.add(key);
    const volume = it?.keyword_data?.keyword_info?.search_volume;
    items.push({
      keyword,
      queryKey: key,
      position,
      url: serp.url ?? null,
      volume: typeof volume === "number" ? volume : null,
    });
  }
  items.sort((a, b) => a.position - b.position || (b.volume ?? 0) - (a.volume ?? 0));
  return {
    totalCount: typeof org.count === "number" ? org.count : n(r.total_count),
    top3,
    top10,
    top30,
    metrics: r.metrics ?? null,
    items,
  };
}

/**
 * The phrases a check measures, at most `max`: money-page phrases first
 * (biggest first, at most MAX_MONEY_PHRASES), then the main phrases of
 * published articles (oldest first, so the list stays stable), then
 * upcoming topics (soonest first). One row per query key.
 *
 * money: [{ keyword, queryKey, searchVolume }]
 * topics: [{ keyword, queryKey, published, at }]  (at = publish date)
 * volumes: Map<queryKey, number>
 */
export function pickPhrases({ money, topics, volumes = new Map() }, max = MAX_PHRASES) {
  const out = [];
  const seen = new Set();
  const add = (keyword, key, source, volume) => {
    if (out.length >= max || !keyword || !key || seen.has(key)) return;
    seen.add(key);
    out.push({ keyword, queryKey: key, source, searchVolume: volume ?? null });
  };
  const byVolume = [...money].sort((a, b) => (b.searchVolume ?? -1) - (a.searchVolume ?? -1));
  for (const m of byVolume.slice(0, MAX_MONEY_PHRASES)) {
    add(m.keyword, m.queryKey, "money_page", m.searchVolume);
  }
  const time = (t) => (t.at ? new Date(t.at).getTime() : Infinity);
  const published = topics.filter((t) => t.published).sort((a, b) => time(a) - time(b));
  const upcoming = topics.filter((t) => !t.published).sort((a, b) => time(a) - time(b));
  for (const t of [...published, ...upcoming]) {
    add(t.keyword, t.queryKey, "topic", volumes.get(t.queryKey));
  }
  return out;
}

// The monthly snapshot is taken from this day of the month (site time),
// so the summary e-mail on the 1st has numbers from the last week.
export const MONTHLY_FROM_DAY = 25;
const TZ = "Europe/Warsaw";

/**
 * Is a snapshot due? The baseline as soon as the site has none, then one
 * a month from the MONTHLY_FROM_DAY on. Never two at once; a failed one
 * waits a day. `latest` / `latestDone` = { status, createdAt } or null.
 */
export function dueSnapshot({ latest, latestDone }, now = new Date(), timeZone = TZ) {
  if (latest?.status === "pending") return false;
  if (latest?.status === "failed") {
    const age = now.getTime() - new Date(latest.createdAt).getTime();
    if (age < RETRY_FAILED_DAYS * DAY) return false;
  }
  if (!latestDone) return true; // the baseline (or its retry)
  const today = localDate(now, timeZone);
  if (Number(today.slice(8, 10)) < MONTHLY_FROM_DAY) return false;
  const windowStart = zonedTime(`${today.slice(0, 7)}-${MONTHLY_FROM_DAY}`, "00:00", timeZone);
  return new Date(latestDone.createdAt) < windowStart;
}

// ---------------------------------------------------------------------------
// Database side

async function siteRow(siteId, db) {
  const [site] = await db.select().from(sites).where(eq(sites.id, siteId));
  return site ?? null;
}

/** Labs and SERP codes for the site: from its profile, Poland until it has one. */
export async function siteMarket(siteId, db = getDb()) {
  const brief = await renderBrief(siteId, {}, db);
  if (brief) {
    try {
      return marketFromBrief(brief);
    } catch {
      // Unsupported country in the profile: fall through to the default.
    }
  }
  const pl = COUNTRIES.PL;
  return {
    locationCode: pl.locationCode,
    languageCode: pl.languages[0],
    serpLocationCode: pl.locationCode,
  };
}

/** The phrases to measure for a site now (see pickPhrases). */
export async function sitePhrases(siteId, db = getDb()) {
  const [money, topicRows] = await Promise.all([
    db
      .select({
        keyword: moneyPagePhrases.keyword,
        queryKey: moneyPagePhrases.queryKey,
        searchVolume: moneyPagePhrases.searchVolume,
      })
      .from(moneyPagePhrases)
      .where(eq(moneyPagePhrases.siteId, siteId)),
    db
      .select({
        keyword: calendarItems.primaryKeyword,
        queryKey: calendarItems.primaryQueryKey,
        scheduledAt: calendarItems.scheduledPublishAt,
        articleStatus: articles.status,
        publishAt: articles.publishAt,
      })
      .from(calendarItems)
      .leftJoin(articles, eq(articles.calendarItemId, calendarItems.id))
      .where(and(eq(calendarItems.siteId, siteId), inArray(calendarItems.status, LIVE_STATUSES))),
  ]);
  const topics = topicRows
    .filter((r) => !DEAD.includes(r.articleStatus ?? ""))
    .map((r) => ({
      keyword: r.keyword,
      queryKey: r.queryKey,
      published: r.articleStatus === "published",
      at: r.articleStatus === "published" ? r.publishAt : r.scheduledAt,
    }));
  const keys = topics.map((t) => t.queryKey).filter(Boolean);
  const volumes = new Map();
  if (keys.length) {
    const rows = await db
      .select({ queryKey: keywords.queryKey, searchVolume: keywords.searchVolume })
      .from(keywords)
      .where(and(eq(keywords.siteId, siteId), inArray(keywords.queryKey, keys)));
    for (const r of rows) volumes.set(r.queryKey, r.searchVolume);
  }
  return pickPhrases({ money, topics, volumes });
}

/**
 * Snapshot job: one Labs call. Reuses a pending row (a retry), else starts
 * one; `baseline` until the site has a finished snapshot.
 */
export async function takeSnapshot(siteId, { pgbossJobId, db = getDb(), opts } = {}) {
  const site = await siteRow(siteId, db);
  if (!site) return { outcome: "no_site" };
  const target = siteDomain(site.url);
  if (!target) return { outcome: "no_domain" };
  const market = await siteMarket(siteId, db);
  let [row] = await db
    .select()
    .from(rankSnapshots)
    .where(and(eq(rankSnapshots.siteId, siteId), eq(rankSnapshots.status, "pending")))
    .orderBy(desc(rankSnapshots.createdAt))
    .limit(1);
  if (!row) {
    const [done] = await db
      .select({ id: rankSnapshots.id })
      .from(rankSnapshots)
      .where(and(eq(rankSnapshots.siteId, siteId), eq(rankSnapshots.status, "done")))
      .limit(1);
    [row] = await db
      .insert(rankSnapshots)
      .values({
        siteId,
        customerId: site.customerId,
        kind: done ? "regular" : "baseline",
        target,
        locationCode: market.locationCode,
        languageCode: market.languageCode,
      })
      .returning();
  }
  const result = await dfsLive(
    PATHS.ranked,
    {
      target,
      location_code: row.locationCode,
      language_code: row.languageCode,
      item_types: ["organic"],
      limit: SNAPSHOT_ROWS,
    },
    { purpose: "rank_tracking", customerId: site.customerId, siteId, pgbossJobId },
    opts,
  );
  const snap = snapshotFromLabs(result);
  await db
    .update(rankSnapshots)
    .set({ ...snap, status: "done", finishedAt: new Date(), error: null })
    .where(eq(rankSnapshots.id, row.id));
  return { outcome: "done", snapshotId: row.id, totalCount: snap.totalCount };
}

export async function failSnapshot(siteId, message, db = getDb()) {
  await db
    .update(rankSnapshots)
    .set({ status: "failed", error: String(message).slice(0, 1000), finishedAt: new Date() })
    .where(and(eq(rankSnapshots.siteId, siteId), eq(rankSnapshots.status, "pending")));
}

/**
 * Check job: picks the phrases, stores them, posts one task per phrase
 * (tag = the position row's id) and marks the check `queued`. A retry
 * reuses a `posting` check, posting only the phrases without a task.
 */
export async function postCheck(siteId, { pgbossJobId, db = getDb(), opts } = {}) {
  const site = await siteRow(siteId, db);
  if (!site) return { outcome: "no_site" };
  const target = siteDomain(site.url);
  if (!target) return { outcome: "no_domain" };

  let [check] = await db
    .select()
    .from(rankChecks)
    .where(and(eq(rankChecks.siteId, siteId), eq(rankChecks.status, "posting")))
    .orderBy(desc(rankChecks.createdAt))
    .limit(1);
  if (!check) {
    const phrases = await sitePhrases(siteId, db);
    if (!phrases.length) return { outcome: "no_phrases" };
    const market = await siteMarket(siteId, db);
    const [done] = await db
      .select({ id: rankChecks.id })
      .from(rankChecks)
      .where(and(eq(rankChecks.siteId, siteId), eq(rankChecks.status, "done")))
      .limit(1);
    check = await db.transaction(async (tx) => {
      const [c] = await tx
        .insert(rankChecks)
        .values({
          siteId,
          customerId: site.customerId,
          kind: done ? "regular" : "baseline",
          target,
          locationCode: market.serpLocationCode,
          languageCode: market.languageCode,
          depth: CHECK_DEPTH,
          phraseCount: phrases.length,
        })
        .returning();
      await tx.insert(rankPositions).values(phrases.map((p) => ({ ...p, checkId: c.id, siteId })));
      return c;
    });
  }

  const open = await db
    .select({ id: rankPositions.id, keyword: rankPositions.keyword })
    .from(rankPositions)
    .where(and(eq(rankPositions.checkId, check.id), isNull(rankPositions.taskId)));
  if (open.length) {
    const tasks = open.map((p) => ({
      keyword: p.keyword,
      location_code: check.locationCode,
      language_code: check.languageCode,
      depth: check.depth,
      tag: p.id,
    }));
    const answer = await dfsTaskPost(
      PATHS.post,
      tasks,
      { purpose: "rank_tracking", customerId: site.customerId, siteId, pgbossJobId },
      opts,
    );
    const byTag = new Map(answer.map((t) => [t?.data?.tag, t]));
    for (const p of open) {
      const t = byTag.get(p.id);
      const created = t && t.status_code === 20100 && t.id;
      await db
        .update(rankPositions)
        .set(
          created ? { taskId: t.id } : { status: "failed", collectedAt: new Date(), taskId: null },
        )
        .where(eq(rankPositions.id, p.id));
    }
  }
  await db
    .update(rankChecks)
    .set({ status: "queued", postedAt: new Date() })
    .where(eq(rankChecks.id, check.id));
  await finishChecks(db, [check.id]);
  return { outcome: "queued", checkId: check.id, phrases: open.length };
}

export async function failPostingCheck(siteId, message, db = getDb()) {
  await db
    .update(rankChecks)
    .set({ status: "failed", error: String(message).slice(0, 1000), finishedAt: new Date() })
    .where(and(eq(rankChecks.siteId, siteId), eq(rankChecks.status, "posting")));
}

/** Store one task_get/advanced answer on its position row. */
async function storeTask(db, pos, task, target) {
  if (task?.status_code !== 20000) return false;
  const result = Array.isArray(task.result) ? task.result[0] : null;
  if (!result) return false;
  const { position, url } = positionInSerp(result, target);
  await db
    .update(rankPositions)
    .set({ status: "done", position, url, collectedAt: new Date() })
    .where(eq(rankPositions.id, pos.id));
  return true;
}

/** Checks with no queued phrase left become done (or failed when nothing came back). */
async function finishChecks(db, checkIds) {
  if (!checkIds.length) return 0;
  const { rows } = await db.execute(sql`
    UPDATE rank_checks c SET
      status = CASE WHEN EXISTS (SELECT 1 FROM rank_positions p
                                 WHERE p.check_id = c.id AND p.status = 'done')
                    THEN 'done' ELSE 'failed' END,
      finished_at = now(),
      error = CASE WHEN EXISTS (SELECT 1 FROM rank_positions p
                                WHERE p.check_id = c.id AND p.status = 'done')
                   THEN NULL ELSE 'no results' END
    WHERE c.id IN (${sql.join(
      checkIds.map((id) => sql`${id}`),
      sql`, `,
    )})
      AND c.status = 'queued'
      AND NOT EXISTS (SELECT 1 FROM rank_positions p
                      WHERE p.check_id = c.id AND p.status = 'queued')
    RETURNING c.id
  `);
  return rows?.length ?? 0;
}

/**
 * Collect job (every 10 minutes while anything is queued): asks tasks_ready
 * (free) which tasks finished, fetches those, then asks directly for tasks
 * waiting longer than DIRECT_GET_AFTER_MS, and gives up after 3 days.
 */
export async function collectChecks({ pgbossJobId, db = getDb(), now = new Date(), opts } = {}) {
  const queued = await db
    .select({
      id: rankPositions.id,
      taskId: rankPositions.taskId,
      checkId: rankPositions.checkId,
      siteId: rankPositions.siteId,
      customerId: rankChecks.customerId,
      target: rankChecks.target,
      postedAt: rankChecks.postedAt,
    })
    .from(rankPositions)
    .innerJoin(rankChecks, eq(rankChecks.id, rankPositions.checkId))
    .where(
      and(
        eq(rankPositions.status, "queued"),
        isNotNull(rankPositions.taskId),
        eq(rankChecks.status, "queued"),
      ),
    );
  if (!queued.length) return { collected: 0 };
  const byTask = new Map(queued.map((p) => [p.taskId, p]));
  const meta = (p) => ({
    purpose: "rank_tracking",
    customerId: p.customerId,
    siteId: p.siteId,
    pgbossJobId,
  });
  const touched = new Set();
  let collected = 0;

  const ready = await dfsGet(
    PATHS.ready,
    { purpose: "rank_tracking", costScope: "shared", pgbossJobId },
    opts,
  );
  const readyIds = (ready?.[0]?.result ?? []).map((r) => r?.id).filter((id) => byTask.has(id));
  const fetched = new Set();
  for (const id of readyIds) {
    const pos = byTask.get(id);
    const tasks = await dfsGet(PATHS.get(id), meta(pos), opts);
    fetched.add(id);
    if (await storeTask(db, pos, tasks?.[0], pos.target)) {
      collected += 1;
      touched.add(pos.checkId);
    }
  }

  // Lost from tasks_ready (listed once, 3 days): ask for each directly.
  let direct = 0;
  for (const pos of queued) {
    if (fetched.has(pos.taskId) || !pos.postedAt) continue;
    const waited = now.getTime() - new Date(pos.postedAt).getTime();
    if (waited < DIRECT_GET_AFTER_MS) continue;
    if (direct < DIRECT_GETS_PER_RUN) {
      direct += 1;
      try {
        const tasks = await dfsGet(PATHS.get(pos.taskId), meta(pos), opts);
        if (await storeTask(db, pos, tasks?.[0], pos.target)) {
          collected += 1;
          touched.add(pos.checkId);
          continue;
        }
      } catch (err) {
        logger.warn("rank task get failed", { taskId: pos.taskId, err: err.message });
      }
    }
    if (waited >= GIVE_UP_AFTER_MS) {
      await db
        .update(rankPositions)
        .set({ status: "failed", collectedAt: now })
        .where(eq(rankPositions.id, pos.id));
      touched.add(pos.checkId);
    }
  }
  const finished = await finishChecks(db, [...touched]);
  return { collected, finished };
}

/** The /admin switch (`app_settings.rank_tracking`); off when never set. */
export async function rankTrackingEnabled(db = getDb()) {
  return (await getSetting("rank_tracking", false, db)) === true;
}

/** Are there tasks waiting for collection? (The collect job skips work otherwise.) */
export async function hasQueuedChecks(db = getDb()) {
  const [row] = await db
    .select({ id: rankChecks.id })
    .from(rankChecks)
    .where(eq(rankChecks.status, "queued"))
    .limit(1);
  return Boolean(row);
}

/**
 * Maintenance sweep (every 10 minutes): crash leftovers fail, then sites
 * with access get the snapshot they are due: the baseline right away, so
 * the start is measured without the customer doing anything, then monthly.
 * Sites with Search Console connected are skipped (D168, 17b).
 */
export async function queueDueRankWork({
  db = getDb(),
  now = new Date(),
  send = (queue, siteId) => sendJob(queue, { siteId }, { singletonKey: siteId }),
  enabled,
} = {}) {
  // Off until Adam switches it on in /admin → Koszty (D165): new
  // measurements cost money. Checks already posted are still collected.
  if (!(enabled ?? (await rankTrackingEnabled(db)))) return 0;
  const stuck = new Date(now.getTime() - STUCK_MS);
  await db
    .update(rankSnapshots)
    .set({ status: "failed", error: "stuck", finishedAt: now })
    .where(and(eq(rankSnapshots.status, "pending"), lt(rankSnapshots.createdAt, stuck)));
  await db
    .update(rankChecks)
    .set({ status: "failed", error: "stuck", finishedAt: now })
    .where(and(eq(rankChecks.status, "posting"), lt(rankChecks.createdAt, stuck)));

  const { rows } = await db.execute(sql`
    SELECT s.id, s.url,
      (SELECT json_build_object('status', status, 'createdAt', created_at)
         FROM rank_snapshots WHERE site_id = s.id ORDER BY created_at DESC LIMIT 1) AS snap,
      (SELECT json_build_object('status', status, 'createdAt', created_at)
         FROM rank_snapshots WHERE site_id = s.id AND status = 'done'
         ORDER BY created_at DESC LIMIT 1) AS done_snap,
      s.timezone
    FROM sites s
    JOIN customer_access a ON a.customer_id = s.customer_id
    WHERE s.archived_at IS NULL
      AND s.status IN ('onboarding', 'active')
      AND a.has_access
      AND NOT EXISTS (SELECT 1 FROM google_connections g
                      WHERE g.site_id = s.id AND g.status = 'connected')
    ORDER BY s.created_at
  `);
  let queued = 0;
  for (const r of rows) {
    if (queued >= SWEEP_LIMIT) break;
    if (!siteDomain(r.url)) continue;
    if (dueSnapshot({ latest: r.snap, latestDone: r.done_snap }, now, r.timezone || TZ)) {
      await send(QUEUES.RANK_SNAPSHOT, r.id);
      queued += 1;
    }
  }
  return queued;
}

/** Sites the sweep would measure (access, public domain): for the /admin estimate. */
export async function trackableSiteCount(db = getDb()) {
  const { rows } = await db.execute(sql`
    SELECT s.url FROM sites s
    JOIN customer_access a ON a.customer_id = s.customer_id
    WHERE s.archived_at IS NULL AND s.status IN ('onboarding', 'active') AND a.has_access
      AND NOT EXISTS (SELECT 1 FROM google_connections g
                      WHERE g.site_id = s.id AND g.status = 'connected')
  `);
  return rows.filter((r) => siteDomain(r.url)).length;
}
