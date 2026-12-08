// Content calendar (SCHEMA.md §5 `calendar_items`, D17, D20, D24, D33).
//
// Every change locks the site row first (SELECT ... FOR UPDATE), so two
// clicks or a planning run finishing at the same time can't double-book a
// slot. The slot constraints are deferrable, so swaps happen in one
// transaction.
//
// States: `scheduled` (has a date), `reserve` (planned topic waiting for a
// free slot), `skipped`, `handed_off` (M5: an article exists). Only items
// whose writing hasn't started can change (D24, `editable()`).
import { and, asc, desc, eq, gt, inArray, isNull, ne, sql } from "drizzle-orm";
import { getDb } from "../../db/index.js";
import {
  articles,
  auditLog,
  briefCustomerFields,
  calendarItems,
  customerMaterials,
  keywordClusters,
  keywords,
  planRuns,
  sites,
  wpPosts,
} from "../../db/schema/index.js";
import { queryKey } from "../gates.js";
import {
  HORIZON_DAYS,
  editable,
  freeSlots,
  nextFreeSlots,
  manualApproval,
  scheduleOf,
  slotOnDate,
  spreadTopics,
  topicApprovalRequired,
  upcomingSlots,
  zonedTime,
} from "./schedule.js";
import { SEASON_DAYS } from "./feasts.js";
import { vacantDate } from "../articles/handoff.js";
import { toPublicUrl } from "../site-address.js";
import { LIMITS, lastLimitReset } from "../limits.js";

export class CalendarError extends Error {
  constructor(code, message = code) {
    super(message);
    this.code = code;
  }
}

export const LIVE_STATUSES = ["scheduled", "handed_off"];
export const MAX_TITLE = 200;
export const MAX_KEYWORD = 100;
export const MAX_NOTES = 2000;
// A customer adding many own titles in one day costs a DataForSEO lookup
// each (~$0.03, D51); more than LIMITS.ownTitlesPerDay per site and day
// waits for tomorrow (or an admin reset, D58).

async function lockSite(tx, siteId) {
  const [site] = await tx.select().from(sites).where(eq(sites.id, siteId)).for("update");
  if (!site || site.archivedAt) throw new CalendarError("no_site");
  return site;
}

async function lockItem(tx, siteId, itemId) {
  const [item] = await tx
    .select()
    .from(calendarItems)
    .where(and(eq(calendarItems.id, itemId), eq(calendarItems.siteId, siteId)))
    .for("update");
  if (!item) throw new CalendarError("no_item");
  return item;
}

function audit(tx, site, userId, action, data) {
  return tx.insert(auditLog).values({
    actorKind: userId ? "user" : "system",
    actorUserId: userId ?? null,
    customerId: site.customerId,
    siteId: site.id,
    action,
    data,
  });
}

/** Publish instants (ms) already taken on the site. */
async function takenSlots(tx, siteId) {
  const rows = await tx
    .select({ at: calendarItems.scheduledPublishAt })
    .from(calendarItems)
    .where(and(eq(calendarItems.siteId, siteId), inArray(calendarItems.status, LIVE_STATUSES)));
  return new Set(rows.map((r) => r.at.getTime()));
}

/**
 * Give free slots inside the horizon to reserve topics and spread planner
 * topics by seed (D61, `spreadTopics`): at most LIMITS.topicsPerSeed dated
 * topics from one plan run, never two on neighbouring dates. Moves only
 * planner topics the customer hasn't moved or edited and whose writing
 * hasn't started, plus anything in reserve; a dated topic keeps its date
 * when the rules allow. Returns the number of reserve items scheduled.
 */
export async function fillFromReserve(tx, site, now = new Date()) {
  const rows = await tx
    .select()
    .from(calendarItems)
    .where(
      and(
        eq(calendarItems.siteId, site.id),
        inArray(calendarItems.status, ["scheduled", "handed_off", "reserve"]),
      ),
    )
    .orderBy(asc(calendarItems.id))
    .for("update");
  const movable = (r) =>
    r.status === "reserve" ||
    (r.status === "scheduled" && r.origin === "planner" && !r.customerEditedAt && editable(r, now));
  const groupOf = (r) => (r.origin === "planner" ? (r.planRunId ?? null) : null);
  const ms = (r) => r.scheduledPublishAt.getTime();
  // A seasonal planner topic (D105): out before its feast, local midnight.
  const timezone = scheduleOf(site).timezone;
  const beforeOf = (r) => {
    const date = r.origin === "planner" ? r.job?.publish_before : null;
    if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
    const at = zonedTime(date, "00:00", timezone).getTime();
    return Number.isNaN(at) ? null : at;
  };

  // Its feast is over and it never got a date: it is skipped, not written late.
  for (const r of rows.filter((x) => x.status === "reserve")) {
    const before = beforeOf(r);
    if (before == null || before > now.getTime()) continue;
    await tx
      .update(calendarItems)
      .set({ status: "skipped", skipReason: "season_passed", updatedAt: now })
      .where(eq(calendarItems.id, r.id));
    r.status = "skipped";
  }

  const dated = rows
    .filter((r) => movable(r) && r.status === "scheduled")
    .sort((a, b) => ms(a) - ms(b));
  const reserve = rows.filter((r) => r.status === "reserve");
  const horizonEnd = now.getTime() + HORIZON_DAYS * 24 * 60 * 60 * 1000;
  const until = Math.max(horizonEnd, ...dated.map(ms));
  const fixed = rows.filter(
    (r) => !movable(r) && r.scheduledPublishAt && ms(r) >= now.getTime() && ms(r) <= until,
  );
  const fixedAt = new Set(fixed.map(ms));
  const usable = upcomingSlots(scheduleOf(site), { now, until: new Date(until) }).filter(
    (s) => !fixedAt.has(s.publishAt.getTime()),
  );
  const writeStart = new Map(usable.map((s) => [s.publishAt.getTime(), s.writeStartAt]));
  const slots = [
    ...fixed.map((r) => ({ at: ms(r), fixed: true, group: groupOf(r) })),
    ...usable.map((s) => ({ at: s.publishAt.getTime(), fixed: false })),
  ].sort((a, b) => a.at - b.at);

  const placed = spreadTopics(
    slots,
    [
      ...dated.map((r) => ({ id: r.id, group: groupOf(r), at: ms(r), before: beforeOf(r) })),
      ...reserve.map((r) => ({ id: r.id, group: groupOf(r), at: null, before: beforeOf(r) })),
    ],
    {
      maxPerGroup: LIMITS.topicsPerSeed,
      fillUntil: horizonEnd,
      seasonMs: SEASON_DAYS * 24 * 60 * 60 * 1000,
    },
  );

  let filled = 0;
  for (const r of [...dated, ...reserve]) {
    const at = placed.get(r.id);
    if (at != null && r.status === "scheduled" && ms(r) === at) continue;
    if (at == null && r.status === "reserve") continue;
    if (at != null && r.status === "reserve") filled += 1;
    await tx
      .update(calendarItems)
      .set(
        at != null
          ? {
              status: "scheduled",
              scheduledPublishAt: new Date(at),
              writeStartAt: writeStart.get(at),
              updatedAt: now,
            }
          : { status: "reserve", scheduledPublishAt: null, writeStartAt: null, updatedAt: now },
      )
      .where(eq(calendarItems.id, r.id));
  }
  return filled;
}

/** Number of free slots inside the horizon (what top-up tries to fill). */
export async function countFreeSlots(tx, site, now = new Date()) {
  return freeSlots(scheduleOf(site), await takenSlots(tx, site.id), { now }).length;
}

/**
 * Place new planner jobs: they go into reserve, then `fillFromReserve`
 * dates them on free slots in the horizon under the D61 spread rules. The
 * rest stays in reserve. `items` are insert values without dates. Returns
 * the rows as placed.
 */
export async function placeNewItems(tx, site, items, now = new Date()) {
  const ids = [];
  for (const item of items) {
    const [row] = await tx
      .insert(calendarItems)
      .values({ ...item, status: "reserve", scheduledPublishAt: null, writeStartAt: null })
      .returning();
    // The writer gets the app's id as job.id (SCHEMA.md `calendar_items`).
    if (row.job) {
      await tx
        .update(calendarItems)
        .set({ job: { ...row.job, id: row.id } })
        .where(eq(calendarItems.id, row.id));
    }
    ids.push(row.id);
  }
  if (!ids.length) return [];
  await fillFromReserve(tx, site, now);
  const rows = await tx.select().from(calendarItems).where(inArray(calendarItems.id, ids));
  const byId = new Map(rows.map((r) => [r.id, r]));
  return ids.map((id) => byId.get(id));
}

// ---------------------------------------------------------------------------
// Clash warnings (D17): a customer title never blocks, it only warns.

function stemsCover(keyKey, titleKey) {
  const t = titleKey.split(" ").filter(Boolean);
  const k = keyKey.split(" ").filter(Boolean);
  return k.length > 0 && k.every((s) => t.some((w) => w.startsWith(s) || s.startsWith(w)));
}

/** Planned items and published posts that target the same query. */
export async function clashWarnings(tx, siteId, { keyword, exceptItemId = null }) {
  const key = queryKey(keyword);
  if (!key) return [];
  const warnings = [];
  const items = await tx
    .select({
      id: calendarItems.id,
      key: calendarItems.primaryQueryKey,
      keyword: calendarItems.primaryKeyword,
      title: calendarItems.customerTitle,
      job: calendarItems.job,
    })
    .from(calendarItems)
    .where(and(eq(calendarItems.siteId, siteId), ne(calendarItems.status, "skipped")));
  for (const it of items) {
    if (it.id === exceptItemId) continue;
    if (it.key === key) {
      warnings.push({
        code: "clash_item",
        title: it.title ?? it.job?.suggested_title ?? it.keyword,
      });
    }
  }
  const posts = await tx
    .select({ title: wpPosts.title, url: wpPosts.permalink, postType: wpPosts.postType })
    .from(wpPosts)
    .where(
      and(
        eq(wpPosts.siteId, siteId),
        eq(wpPosts.wpStatus, "publish"),
        isNull(wpPosts.removedAt),
        inArray(wpPosts.postType, ["post", "page"]),
      ),
    );
  const [site] = posts.length
    ? await tx
        .select({ url: sites.url, homeUrlKey: sites.homeUrlKey, postsPath: sites.postsPath })
        .from(sites)
        .where(eq(sites.id, siteId))
    : [];
  for (const p of posts) {
    if (p.title && stemsCover(key, queryKey(p.title))) {
      warnings.push({
        code: "clash_post",
        title: p.title,
        url: toPublicUrl(site, p.url, { type: p.postType }),
      });
    }
  }
  return warnings.slice(0, 5);
}

// ---------------------------------------------------------------------------
// Reads

/**
 * Calendar for the UI: dated items, reserve, recently skipped, and
 * `vacant`: future dates a failed article left empty (D130), each once,
 * shown as one row in the schedule (J.1, F2).
 */
export async function listCalendar(siteId, db = getDb(), { now = new Date() } = {}) {
  const rows = await db
    .select({
      item: calendarItems,
      cluster: keywordClusters.name,
      searchVolume: keywords.searchVolume,
      keywordDifficulty: keywords.keywordDifficulty,
      materialId: customerMaterials.id,
    })
    .from(calendarItems)
    .leftJoin(keywordClusters, eq(keywordClusters.id, calendarItems.clusterId))
    .leftJoin(customerMaterials, eq(customerMaterials.calendarItemId, calendarItems.id))
    .leftJoin(
      keywords,
      and(
        eq(keywords.siteId, calendarItems.siteId),
        eq(keywords.queryKey, calendarItems.primaryQueryKey),
      ),
    )
    .where(
      and(
        eq(calendarItems.siteId, siteId),
        sql`(${calendarItems.status} <> 'skipped' OR ${calendarItems.updatedAt} > now() - interval '30 days')`,
        // Topics an admin restart archived are gone for the customer.
        sql`${calendarItems.skipReason} IS DISTINCT FROM 'archived'`,
      ),
    )
    .orderBy(sql`${calendarItems.scheduledPublishAt} ASC NULLS LAST`, asc(calendarItems.id));
  const out = { scheduled: [], reserve: [], skipped: [], handedOff: [] };
  for (const r of rows) {
    const row = {
      ...r.item,
      cluster: r.cluster,
      searchVolume: r.searchVolume,
      keywordDifficulty: r.keywordDifficulty,
      fromMaterial: Boolean(r.materialId),
      title: r.item.customerTitle ?? r.item.job?.suggested_title ?? r.item.primaryKeyword,
      editable: editable(r.item),
    };
    if (row.status === "scheduled") out.scheduled.push(row);
    else if (row.status === "reserve") out.reserve.push(row);
    else if (row.status === "handed_off") out.handedOff.push(row);
    else out.skipped.push(row);
  }
  out.vacant = vacantDates(
    rows.map((r) => r.item),
    now,
  );
  return out;
}

/** Same rule as `vacantDate` (handoff.js), every date: what the schedule shows as empty. */
export function vacantDates(items, now = new Date()) {
  const held = new Set(
    items
      .filter((i) => i.status !== "skipped" && i.scheduledPublishAt)
      .map((i) => new Date(i.scheduledPublishAt).getTime()),
  );
  const out = new Set();
  for (const i of items) {
    if (i.status !== "skipped" || i.skipReason !== "write_failed" || !i.scheduledPublishAt)
      continue;
    const at = new Date(i.scheduledPublishAt).getTime();
    if (at > now.getTime() && !held.has(at)) out.add(at);
  }
  return [...out].sort((a, b) => a - b).map((at) => new Date(at));
}

/** Keyword bank for the UI, best first. */
export async function listKeywordBank(siteId, db = getDb()) {
  return db
    .select({
      id: keywords.id,
      keyword: keywords.keyword,
      queryKey: keywords.queryKey,
      variants: keywords.variants,
      searchVolume: keywords.searchVolume,
      aiSearchVolume: keywords.aiSearchVolume,
      keywordDifficulty: keywords.keywordDifficulty,
      cpc: keywords.cpc,
      intent: keywords.intent,
      role: keywords.role,
      priority: keywords.priority,
      coveredByUrl: keywords.coveredByUrl,
      skipReason: keywords.skipReason,
      cluster: keywordClusters.name,
    })
    .from(keywords)
    .leftJoin(keywordClusters, eq(keywordClusters.id, keywords.clusterId))
    .where(eq(keywords.siteId, siteId))
    .orderBy(
      sql`${keywords.priority} ASC NULLS LAST`,
      sql`${keywords.searchVolume} DESC NULLS LAST`,
      asc(keywords.keyword),
    )
    .limit(1000);
}

// ---------------------------------------------------------------------------
// Customer actions

function requireEditable(item) {
  if (!editable(item)) throw new CalendarError("locked");
}

/** Move one slot earlier (`up`) or later (`down`): the two items swap dates. */
export async function moveItem({ siteId, itemId, direction, userId }, db = getDb()) {
  return db.transaction(async (tx) => {
    const site = await lockSite(tx, siteId);
    const item = await lockItem(tx, siteId, itemId);
    if (item.status !== "scheduled") throw new CalendarError("not_scheduled");
    requireEditable(item);
    const [other] = await tx
      .select()
      .from(calendarItems)
      .where(
        and(
          eq(calendarItems.siteId, siteId),
          eq(calendarItems.status, "scheduled"),
          direction === "up"
            ? sql`${calendarItems.scheduledPublishAt} < ${item.scheduledPublishAt}`
            : gt(calendarItems.scheduledPublishAt, item.scheduledPublishAt),
        ),
      )
      .orderBy(
        direction === "up"
          ? desc(calendarItems.scheduledPublishAt)
          : asc(calendarItems.scheduledPublishAt),
      )
      .limit(1)
      .for("update");
    if (!other) throw new CalendarError("no_neighbour");
    requireEditable(other);
    const now = new Date();
    await tx
      .update(calendarItems)
      .set({
        scheduledPublishAt: other.scheduledPublishAt,
        writeStartAt: other.writeStartAt,
        customerEditedAt: now,
        updatedAt: now,
      })
      .where(eq(calendarItems.id, item.id));
    await tx
      .update(calendarItems)
      .set({
        scheduledPublishAt: item.scheduledPublishAt,
        writeStartAt: item.writeStartAt,
        customerEditedAt: now,
        updatedAt: now,
      })
      .where(eq(calendarItems.id, other.id));
    await audit(tx, site, userId, "calendar.moved", { item: item.id, other: other.id, direction });
  });
}

/**
 * Drag and drop (ux-plan §3.9): put `itemId` on the date of `targetId`; the
 * topics in between shift by one slot. The slots themselves stay where they
 * are, only the order of topics on them changes. Every topic in the range
 * must still be editable (D24), and each one counts as moved by the
 * customer (D61: planning never moves it back).
 */
export async function reorderItem({ siteId, itemId, targetId, userId }, db = getDb()) {
  if (itemId === targetId) return { moved: 0 };
  return db.transaction(async (tx) => {
    const site = await lockSite(tx, siteId);
    const items = await tx
      .select()
      .from(calendarItems)
      .where(and(eq(calendarItems.siteId, siteId), eq(calendarItems.status, "scheduled")))
      .orderBy(asc(calendarItems.scheduledPublishAt))
      .for("update");
    const from = items.findIndex((i) => i.id === itemId);
    const to = items.findIndex((i) => i.id === targetId);
    if (from < 0 || to < 0) throw new CalendarError("not_scheduled");
    const lo = Math.min(from, to);
    const hi = Math.max(from, to);
    const range = items.slice(lo, hi + 1);
    const now = new Date();
    for (const i of range) {
      if (!editable(i, now)) throw new CalendarError("locked");
    }
    const slots = range.map((i) => ({ publishAt: i.scheduledPublishAt, writeAt: i.writeStartAt }));
    const order = [...range];
    const [moved] = order.splice(from - lo, 1);
    order.splice(to - lo, 0, moved);
    for (let k = 0; k < order.length; k += 1) {
      await tx
        .update(calendarItems)
        .set({
          scheduledPublishAt: slots[k].publishAt,
          writeStartAt: slots[k].writeAt,
          customerEditedAt: now,
          updatedAt: now,
        })
        .where(eq(calendarItems.id, order[k].id));
    }
    await audit(tx, site, userId, "calendar.reordered", {
      item: itemId,
      target: targetId,
      shifted: range.length - 1,
    });
    return { moved: range.length };
  });
}

/**
 * Take an item off the calendar.
 *   skip   ("Pomiń"): later planner items move up one slot each; the free
 *          slot at the end is filled from reserve or the next planning
 *   swap   ("Zamień temat"): another topic takes this date (reserve first,
 *          otherwise the next planning fills it) (D50)
 *   reject (topic not approved, D20): like swap
 * Returns { refill: true } when the caller should start a top-up.
 */
export async function removeItem({ siteId, itemId, kind, userId }, db = getDb()) {
  if (!["skip", "swap", "reject"].includes(kind)) throw new CalendarError("bad_request");
  return db.transaction(async (tx) => {
    const site = await lockSite(tx, siteId);
    const item = await lockItem(tx, siteId, itemId);
    if (item.status !== "scheduled" && item.status !== "reserve") {
      throw new CalendarError("not_scheduled");
    }
    requireEditable(item);
    if (kind === "reject" && item.topicApproval !== "pending")
      throw new CalendarError("bad_request");
    const now = new Date();
    await tx
      .update(calendarItems)
      .set({
        status: "skipped",
        skipReason: kind === "skip" ? "skipped" : kind === "swap" ? "swapped" : "rejected",
        topicApproval: kind === "reject" ? "rejected" : item.topicApproval,
        topicApprovedBy: kind === "reject" ? userId : item.topicApprovedBy,
        topicApprovedAt: kind === "reject" ? now : item.topicApprovedAt,
        customerEditedAt: now,
        updatedAt: now,
      })
      .where(eq(calendarItems.id, item.id));

    if (kind === "skip" && item.status === "scheduled") {
      await shiftLaterPlannerItems(tx, site, item, now);
    }
    const filled = await fillFromReserve(tx, site, now);
    await audit(tx, site, userId, `calendar.${kind}`, { item: item.id, filled });
    return { refill: true };
  });
}

/**
 * After a skip: planner items after the freed date, still editable and not
 * moved by the customer, take the next slot earlier each. Customer titles
 * and items the customer moved keep their dates.
 */
async function shiftLaterPlannerItems(tx, site, skipped, now) {
  const later = await tx
    .select()
    .from(calendarItems)
    .where(
      and(
        eq(calendarItems.siteId, site.id),
        eq(calendarItems.status, "scheduled"),
        eq(calendarItems.origin, "planner"),
        isNull(calendarItems.customerEditedAt),
        gt(calendarItems.scheduledPublishAt, skipped.scheduledPublishAt),
      ),
    )
    .orderBy(asc(calendarItems.scheduledPublishAt))
    .for("update");
  const movable = later.filter((i) => editable(i, now));
  if (!movable.length) return;
  const slots = [
    { publishAt: skipped.scheduledPublishAt, writeStartAt: skipped.writeStartAt },
    ...movable.map((i) => ({ publishAt: i.scheduledPublishAt, writeStartAt: i.writeStartAt })),
  ].sort((a, b) => a.publishAt - b.publishAt);
  for (let i = 0; i < movable.length; i += 1) {
    await tx
      .update(calendarItems)
      .set({
        scheduledPublishAt: slots[i].publishAt,
        writeStartAt: slots[i].writeStartAt,
        updatedAt: now,
      })
      .where(eq(calendarItems.id, movable[i].id));
  }
}

/** "Przywróć": a skipped item comes back on its old date if free, else the next free slot. */
export async function restoreItem({ siteId, itemId, userId }, db = getDb()) {
  return db.transaction(async (tx) => {
    const site = await lockSite(tx, siteId);
    const item = await lockItem(tx, siteId, itemId);
    if (item.status !== "skipped" || item.skipReason === "archived")
      throw new CalendarError("bad_request");
    const now = new Date();
    if (item.origin === "planner") {
      const [clash] = await tx
        .select({ id: calendarItems.id })
        .from(calendarItems)
        .where(
          and(
            eq(calendarItems.siteId, siteId),
            eq(calendarItems.origin, "planner"),
            ne(calendarItems.status, "skipped"),
            eq(calendarItems.primaryQueryKey, item.primaryQueryKey),
          ),
        );
      if (clash) throw new CalendarError("duplicate_topic");
    }
    const schedule = scheduleOf(site);
    const taken = await takenSlots(tx, siteId);
    let slot = null;
    if (item.scheduledPublishAt && !taken.has(item.scheduledPublishAt.getTime())) {
      const s = { publishAt: item.scheduledPublishAt, writeStartAt: item.writeStartAt };
      if (editable({ status: "scheduled", writeStartAt: s.writeStartAt }, now)) slot = s;
    }
    slot ??= nextFreeSlots(schedule, taken, 1, { now })[0];
    await tx
      .update(calendarItems)
      .set({
        status: "scheduled",
        skipReason: null,
        topicApproval: item.topicApproval === "rejected" ? "approved" : item.topicApproval,
        topicApprovedBy: item.topicApproval === "rejected" ? userId : item.topicApprovedBy,
        topicApprovedAt: item.topicApproval === "rejected" ? now : item.topicApprovedAt,
        scheduledPublishAt: slot.publishAt,
        writeStartAt: slot.writeStartAt,
        customerEditedAt: now,
        updatedAt: now,
      })
      .where(eq(calendarItems.id, item.id));
    await audit(tx, site, userId, "calendar.restored", { item: item.id });
  });
}

/** "Zaplanuj": a reserve topic takes the next free slot (beyond the horizon if needed). */
export async function scheduleReserveItem({ siteId, itemId, userId }, db = getDb()) {
  return db.transaction(async (tx) => {
    const site = await lockSite(tx, siteId);
    const item = await lockItem(tx, siteId, itemId);
    if (item.status !== "reserve") throw new CalendarError("bad_request");
    const [slot] = nextFreeSlots(scheduleOf(site), await takenSlots(tx, siteId), 1);
    const now = new Date();
    await tx
      .update(calendarItems)
      .set({
        status: "scheduled",
        scheduledPublishAt: slot.publishAt,
        writeStartAt: slot.writeStartAt,
        customerEditedAt: now,
        updatedAt: now,
      })
      .where(eq(calendarItems.id, item.id));
    await audit(tx, site, userId, "calendar.reserve_scheduled", { item: item.id });
  });
}

/**
 * Topic approval (D20). Rejecting is `removeItem({ kind: "reject" })`.
 * A date a failed article left empty (D130) takes the approved topic when
 * it is earlier and the topic may move (a planner topic the customer hasn't
 * moved or edited, writing not started): it gets that date and writes at
 * once. Returns `{ filled }`: the date it moved to, or null.
 */
export async function approveTopic({ siteId, itemId, userId }, db = getDb()) {
  return db.transaction(async (tx) => {
    const site = await lockSite(tx, siteId);
    const item = await lockItem(tx, siteId, itemId);
    if (item.topicApproval !== "pending") throw new CalendarError("bad_request");
    const now = new Date();
    const movable =
      item.origin === "planner" &&
      (item.status === "reserve" ||
        (item.status === "scheduled" && !item.customerEditedAt && editable(item, now)));
    const filled = movable
      ? await vacantDate(tx, siteId, {
          now,
          before: item.status === "scheduled" ? item.scheduledPublishAt : null,
        })
      : null;
    await tx
      .update(calendarItems)
      .set({
        topicApproval: "approved",
        topicApprovedBy: userId,
        topicApprovedAt: now,
        ...(filled ? { status: "scheduled", scheduledPublishAt: filled, writeStartAt: now } : {}),
        updatedAt: now,
      })
      .where(eq(calendarItems.id, item.id));
    await audit(tx, site, userId, "calendar.topic_approved", {
      item: item.id,
      ...(filled ? { filled_vacant: filled.toISOString() } : {}),
    });
    return { filled };
  });
}

function cleanText(v, max) {
  const s = typeof v === "string" ? v.replace(/\s+/g, " ").trim() : "";
  return s ? s.slice(0, max) : null;
}

function cleanNotes(v) {
  const s = typeof v === "string" ? v.trim() : "";
  return s ? s.slice(0, MAX_NOTES) : null;
}

/**
 * Edit an item that isn't being written yet (D24): title (kept word for
 * word from then on), notes for the writer (D19), sources mode (D18).
 * A new keyword on a customer title re-runs the manual planner (returns
 * { replan: true }).
 */
export async function editItem(
  { siteId, itemId, title, notes, sourceMode, keyword, userId },
  db = getDb(),
) {
  return db.transaction(async (tx) => {
    const site = await lockSite(tx, siteId);
    const item = await lockItem(tx, siteId, itemId);
    requireEditable(item);
    const now = new Date();
    const set = { customerEditedAt: now, updatedAt: now };
    const currentTitle = item.customerTitle ?? item.job?.suggested_title ?? null;
    const newTitle = cleanText(title, MAX_TITLE);
    if (title !== undefined) {
      if (!newTitle || newTitle.length < 3) throw new CalendarError("title_required");
      if (newTitle !== currentTitle) {
        set.customerTitle = newTitle;
        if (item.job) set.job = { ...item.job, suggested_title: newTitle };
      }
    }
    if (notes !== undefined) set.notes = cleanNotes(notes);
    if (sourceMode !== undefined) {
      if (!["mixed", "only_mine"].includes(sourceMode)) throw new CalendarError("bad_request");
      set.sourceMode = sourceMode;
    }
    let replan = false;
    if (keyword !== undefined && item.origin === "customer") {
      const kw = cleanText(keyword, MAX_KEYWORD);
      if (kw !== item.customerKeyword) {
        set.customerKeyword = kw;
        replan = true;
      }
    }
    await tx.update(calendarItems).set(set).where(eq(calendarItems.id, item.id));
    await audit(tx, site, userId, "calendar.edited", {
      item: item.id,
      fields: Object.keys(set).filter((k) => !["customerEditedAt", "updatedAt"].includes(k)),
    });
    return { replan };
  });
}

/**
 * The customer's own title (D17): goes on the calendar at once (approved,
 * D20), then the manual planner builds its job. `date` "YYYY-MM-DD" or
 * empty for the next free slot. A planner topic on that date moves to
 * reserve; another customer title there is an error.
 */
export async function addCustomerTitle(
  { siteId, userId, title, keyword, notes, date, sourceMode = "mixed", material = null },
  db = getDb(),
) {
  const cleanTitle = cleanText(title, MAX_TITLE);
  if (!cleanTitle || cleanTitle.length < 3) throw new CalendarError("title_required");
  const kw = cleanText(keyword, MAX_KEYWORD);
  if (!["mixed", "only_mine"].includes(sourceMode)) throw new CalendarError("bad_request");
  return db.transaction(async (tx) => {
    const site = await lockSite(tx, siteId);
    if (!site.activeBriefVersionId) throw new CalendarError("no_brief");
    const since = await lastLimitReset(siteId, tx);
    const [{ n }] = await tx
      .select({ n: sql`count(*)::int` })
      .from(planRuns)
      .where(
        and(
          eq(planRuns.siteId, siteId),
          eq(planRuns.mode, "manual"),
          sql`${planRuns.createdAt} > now() - interval '1 day'`,
          since
            ? sql`${planRuns.createdAt} > ${new Date(since).toISOString()}::timestamptz`
            : undefined,
        ),
      );
    if (n >= LIMITS.ownTitlesPerDay) throw new CalendarError("too_many_today");

    const schedule = scheduleOf(site);
    const now = new Date();
    let slot;
    if (date) {
      slot = slotOnDate(schedule, date, { now });
      if (!slot) throw new CalendarError("date_too_soon");
      const [occupant] = await tx
        .select()
        .from(calendarItems)
        .where(
          and(
            eq(calendarItems.siteId, siteId),
            inArray(calendarItems.status, LIVE_STATUSES),
            eq(calendarItems.scheduledPublishAt, slot.publishAt),
          ),
        )
        .for("update");
      if (occupant) {
        if (occupant.origin !== "planner" || !editable(occupant, now)) {
          throw new CalendarError("date_taken");
        }
        await tx
          .update(calendarItems)
          .set({ status: "reserve", scheduledPublishAt: null, writeStartAt: null, updatedAt: now })
          .where(eq(calendarItems.id, occupant.id));
      }
    } else {
      [slot] = nextFreeSlots(schedule, await takenSlots(tx, siteId), 1, { now });
    }

    const primary = kw ?? cleanTitle;
    const warnings = await clashWarnings(tx, siteId, { keyword: primary });
    const [item] = await tx
      .insert(calendarItems)
      .values({
        siteId,
        customerId: site.customerId,
        origin: "customer",
        primaryKeyword: primary,
        primaryQueryKey: queryKey(primary),
        customerTitle: cleanTitle,
        customerKeyword: kw,
        notes: cleanNotes(notes),
        customerEditedAt: now,
        sourceMode,
        topicApproval: "approved",
        topicApprovedBy: userId,
        topicApprovedAt: now,
        status: "scheduled",
        scheduledPublishAt: slot.publishAt,
        writeStartAt: slot.writeStartAt,
        warnings,
      })
      .returning();
    if (material) {
      // From the customer's material (D78): the pick takes the material, once.
      const used = await tx
        .update(customerMaterials)
        .set({ status: "used", calendarItemId: item.id, pick: material.pick })
        .where(
          and(
            eq(customerMaterials.id, material.id),
            eq(customerMaterials.siteId, siteId),
            inArray(customerMaterials.status, ["ready", "failed"]),
          ),
        )
        .returning({ id: customerMaterials.id });
      if (!used.length) throw new CalendarError("material_gone");
    }
    await audit(tx, site, userId, "calendar.customer_title_added", {
      item: item.id,
      ...(material ? { material: material.id } : {}),
    });
    return item;
  });
}

/**
 * Topic approval switched (D20): on, AI topics not yet approved wait; off,
 * the ones waiting no longer need it. Own titles are always approved.
 */
async function applyTopicApproval(tx, siteId, before, after) {
  const was = topicApprovalRequired(before);
  const now = topicApprovalRequired(after);
  if (was === now) return;
  await tx
    .update(calendarItems)
    .set({ topicApproval: now ? "pending" : "not_required", updatedAt: new Date() })
    .where(
      and(
        eq(calendarItems.siteId, siteId),
        eq(calendarItems.origin, "planner"),
        eq(calendarItems.topicApproval, now ? "not_required" : "pending"),
        inArray(calendarItems.status, ["scheduled", "reserve"]),
      ),
    );
}

/**
 * Publishing days, hour and topic approval (D9, D20). Items not being
 * written keep their order and move onto the new days; then top-up fills
 * whatever is free.
 */
export async function saveScheduleSettings(
  { siteId, publishDays, publishTime, topicApproval, userId },
  db = getDb(),
) {
  const days = [...new Set((publishDays ?? []).map(Number))].filter(
    (d) => Number.isInteger(d) && d >= 1 && d <= 7,
  );
  if (!days.length) throw new CalendarError("no_days");
  if (days.length > 7) throw new CalendarError("bad_request");
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(String(publishTime))) throw new CalendarError("bad_time");
  return db.transaction(async (tx) => {
    const site = await lockSite(tx, siteId);
    const changes = { publishDays: days.sort(), publishTime, updatedAt: new Date() };
    if (typeof topicApproval === "boolean") changes.topicApprovalRequired = topicApproval;
    await tx.update(sites).set(changes).where(eq(sites.id, siteId));
    const updated = { ...site, ...changes };
    const moved = await reslot(tx, updated);
    await applyTopicApproval(tx, siteId, site, updated);
    await audit(tx, site, userId, "site.schedule_saved", {
      days,
      publishTime,
      topicApproval,
      moved,
    });
    return { moved };
  });
}

const REVIEW_STATUSES = ["needs_review", "in_review", "revising"];

/**
 * Approval (Ustawienia): article approval mode and window, topic approval
 * (D20, D33). Sites with an approval preset keep manual approval and topic
 * approval whatever is sent (R8). The values are also stored as the
 * customer's brief fields, so a later profile run can't change them back.
 * A new window moves the write start of items not being written (`reslot`).
 * Switching to manual stops auto-publishing of articles waiting for review
 * now; switching to automatic only applies to articles written from now on
 * (the manual flag is never lowered).
 */
export async function saveApprovalSettings(
  { siteId, approvalMode, autoAfterDays, topicApproval, userId },
  db = getDb(),
) {
  if (approvalMode !== "auto_after_days" && approvalMode !== "always_manual") {
    throw new CalendarError("bad_request");
  }
  const days = Number(autoAfterDays);
  if (approvalMode === "auto_after_days" && !(Number.isInteger(days) && days >= 1 && days <= 7)) {
    throw new CalendarError("bad_request");
  }
  return db.transaction(async (tx) => {
    const site = await lockSite(tx, siteId);
    const changes = { approvalMode, updatedAt: new Date() };
    if (approvalMode === "auto_after_days") changes.autoAfterDays = days;
    if (typeof topicApproval === "boolean") changes.topicApprovalRequired = topicApproval;
    await tx.update(sites).set(changes).where(eq(sites.id, siteId));
    const updated = { ...site, ...changes };
    const windowChanged = scheduleOf(updated).windowDays !== scheduleOf(site).windowDays;
    const moved = windowChanged ? await reslot(tx, updated) : 0;
    await applyTopicApproval(tx, siteId, site, updated);
    let held = 0;
    if (manualApproval(updated) && !manualApproval(site)) {
      const rows = await tx
        .update(articles)
        .set({ requiresManualApproval: true, approvalDueAt: null, updatedAt: new Date() })
        .where(and(eq(articles.siteId, siteId), inArray(articles.status, REVIEW_STATUSES)))
        .returning({ id: articles.id });
      // Approved by the app (window end, [TK] repair), not by the customer:
      // back to review (M5 review #6). The row lock makes a repair that
      // finishes meanwhile land here too.
      const back = await tx
        .update(articles)
        .set({
          status: "in_review",
          approvedVersionId: null,
          approvedBy: null,
          requiresManualApproval: true,
          approvalDueAt: null,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(articles.siteId, siteId),
            eq(articles.status, "approved"),
            eq(articles.approvedBy, "system"),
          ),
        )
        .returning({ id: articles.id });
      held = rows.length + back.length;
    }
    const fields = [["publishing.approval", approvalMode]];
    if (approvalMode === "auto_after_days") fields.push(["publishing.auto_after_days", days]);
    for (const [jsonPath, value] of fields) {
      await tx
        .insert(briefCustomerFields)
        .values({ siteId, jsonPath, value, setBy: userId, setAt: new Date() })
        .onConflictDoUpdate({
          target: [briefCustomerFields.siteId, briefCustomerFields.jsonPath],
          set: { value, setBy: userId, setAt: new Date() },
        });
    }
    await audit(tx, site, userId, "site.approval_saved", {
      before: { approvalMode: site.approvalMode, autoAfterDays: site.autoAfterDays },
      approvalMode,
      autoAfterDays: approvalMode === "auto_after_days" ? days : site.autoAfterDays,
      topicApproval,
      moved,
      held,
    });
    return { moved, held };
  });
}

/** Re-place every editable scheduled item, in order, on the site's current slots. */
export async function reslot(tx, site, now = new Date()) {
  const items = await tx
    .select()
    .from(calendarItems)
    .where(and(eq(calendarItems.siteId, site.id), eq(calendarItems.status, "scheduled")))
    .orderBy(asc(calendarItems.scheduledPublishAt))
    .for("update");
  const movable = items.filter((i) => editable(i, now));
  const fixed = new Set(
    items.filter((i) => !editable(i, now)).map((i) => i.scheduledPublishAt.getTime()),
  );
  const handed = await tx
    .select({ at: calendarItems.scheduledPublishAt })
    .from(calendarItems)
    .where(and(eq(calendarItems.siteId, site.id), eq(calendarItems.status, "handed_off")));
  for (const h of handed) fixed.add(h.at.getTime());
  const slots = nextFreeSlots(scheduleOf(site), fixed, movable.length, { now });
  for (let i = 0; i < movable.length; i += 1) {
    await tx
      .update(calendarItems)
      .set({
        scheduledPublishAt: slots[i].publishAt,
        writeStartAt: slots[i].writeStartAt,
        updatedAt: now,
      })
      .where(eq(calendarItems.id, movable[i].id));
  }
  return movable.length;
}
