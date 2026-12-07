// Calendar → article (SCHEMA.md §5 `calendar_items`, §6 `articles`). When a
// scheduled item's `write_start_at` comes, the 10-minute `maintenance` job
// creates its article (status `researching`), marks the item `handed_off`
// and queues `article-research`, all in one transaction.
//
// Topic not approved at write time (D30): the item swaps dates with the next
// approved planner item further ahead (never one the customer added, moved
// or edited), and that one is written. With none, the unapproved topic goes
// back to reserve (the slot stays empty); the reminder e-mail comes with the
// pipeline e-mails (docs/ux-plan.md section 5).
//
// Nothing happens while `ARTICLE_PIPELINE` is off, for customers without
// access, on sites that aren't active, or before a brief is approved.
//
// Late items (D94, M5 review #5): an item whose write start passed more than
// LATE_AFTER_MS ago (the pipeline was off, no access, site inactive, no
// brief, a D70 partner on an old date) isn't written for a date it can't
// keep. It moves to the site's next free date and is written from there;
// the rest of the calendar stays as it is.
//
// Instant writing (D109, D125): the same handoff, started early for one
// approved item. The article is marked `instant`, so the writer calls the
// regular Messages API instead of the Batch API (writer.js writeMode); the
// publish date stays. Two ways in: "Napisz teraz" (writeNow, Pro plans) and
// every customer's first article after onboarding (writeFirstArticles, any
// plan, once per customer).
import { and, asc, eq, gt, inArray, isNotNull, isNull, lte, ne, notExists, sql } from "drizzle-orm";
import { getDb } from "../../db/index.js";
import {
  articles,
  auditLog,
  calendarItems,
  customerAccess,
  customers,
  sites,
} from "../../db/schema/index.js";
import { getConfig } from "../config.js";
import { manualApproval, nextFreeSlots, scheduleOf } from "../planning/schedule.js";
import { sendJob } from "../../jobs/producer.js";
import { QUEUES } from "../../jobs/queues.js";
import { itemTitle, logEvent, logPersonEvent } from "../events.js";
import { planLimits } from "../limits.js";
import { logger } from "../logger.js";
import { reportSweepError } from "../incidents.js";

const APPROVED = ["approved", "not_required"];

/**
 * Writing gets about a day before the approval window starts; once half of
 * it is gone the item takes the next free date instead. Every window keeps
 * at least the 24 h minimum review this way.
 */
export const LATE_AFTER_MS = 12 * 60 * 60 * 1000;

/** Move a late item to the site's next free date (the caller holds the site lock). */
async function moveLate(tx, site, item, now) {
  const others = await tx
    .select({ at: calendarItems.scheduledPublishAt })
    .from(calendarItems)
    .where(
      and(
        eq(calendarItems.siteId, site.id),
        inArray(calendarItems.status, ["scheduled", "handed_off"]),
        ne(calendarItems.id, item.id),
      ),
    );
  const taken = new Set(others.filter((o) => o.at).map((o) => o.at.getTime()));
  const [slot] = nextFreeSlots(scheduleOf(site), taken, 1, { now });
  if (!slot) return null;
  await tx
    .update(calendarItems)
    .set({ scheduledPublishAt: slot.publishAt, writeStartAt: slot.writeStartAt, updatedAt: now })
    .where(eq(calendarItems.id, item.id));
  await audit(tx, site, "calendar.late_moved", {
    item: item.id,
    from: item.scheduledPublishAt?.toISOString() ?? null,
    to: slot.publishAt.toISOString(),
  });
  await logEvent(tx, {
    siteId: site.id,
    code: "topic_moved_late",
    calendarItemId: item.id,
    params: { title: itemTitle(item), date: slot.publishAt.toISOString() },
    at: now,
  });
  return slot;
}

function audit(tx, site, action, data) {
  return tx.insert(auditLog).values({
    actorKind: "system",
    customerId: site.customerId,
    siteId: site.id,
    action,
    data,
  });
}

/** Items whose writing should start now: `[{ id, siteId }]`. */
export async function dueItems(db, now) {
  return db
    .select({ id: calendarItems.id, siteId: calendarItems.siteId })
    .from(calendarItems)
    .innerJoin(sites, eq(sites.id, calendarItems.siteId))
    .innerJoin(customerAccess, eq(customerAccess.customerId, sites.customerId))
    .where(
      and(
        eq(calendarItems.status, "scheduled"),
        lte(calendarItems.writeStartAt, now),
        eq(sites.status, "active"),
        isNull(sites.archivedAt),
        eq(customerAccess.hasAccess, true),
      ),
    )
    .orderBy(asc(calendarItems.writeStartAt));
}

/**
 * The earliest future date a failed article left empty (D130): its item was
 * skipped as `write_failed` and no live item holds that date. `before`:
 * only dates earlier than this one.
 */
export async function vacantDate(tx, siteId, { now = new Date(), before = null } = {}) {
  const { rows } = await tx.execute(sql`
    SELECT ci.scheduled_publish_at AS at
    FROM calendar_items ci
    WHERE ci.site_id = ${siteId}
      AND ci.status = 'skipped' AND ci.skip_reason = 'write_failed'
      AND ci.scheduled_publish_at > ${now}
      ${before ? sql`AND ci.scheduled_publish_at < ${before}` : sql``}
      AND NOT EXISTS (
        SELECT 1 FROM calendar_items o
        WHERE o.site_id = ci.site_id AND o.status <> 'skipped'
          AND o.scheduled_publish_at = ci.scheduled_publish_at
      )
    ORDER BY ci.scheduled_publish_at
    LIMIT 1
  `);
  return rows[0]?.at ? new Date(rows[0].at) : null;
}

/** Topics of a site waiting for the customer's approval (D20), dated or in reserve. */
export async function pendingTopicCount(tx, siteId) {
  const { rows } = await tx.execute(sql`
    SELECT count(*)::int AS n FROM calendar_items
    WHERE site_id = ${siteId} AND topic_approval = 'pending'
      AND status IN ('scheduled', 'reserve')
  `);
  return rows[0]?.n ?? 0;
}

/** The approved planner item that can take an unapproved item's date (D30). */
export async function swapPartner(tx, item) {
  const [other] = await tx
    .select()
    .from(calendarItems)
    .where(
      and(
        eq(calendarItems.siteId, item.siteId),
        eq(calendarItems.status, "scheduled"),
        gt(calendarItems.scheduledPublishAt, item.scheduledPublishAt),
        inArray(calendarItems.topicApproval, APPROVED),
        eq(calendarItems.origin, "planner"),
        isNull(calendarItems.customerEditedAt),
      ),
    )
    .orderBy(asc(calendarItems.scheduledPublishAt))
    .limit(1)
    .for("update");
  return other ?? null;
}

/** Create the article for an approved item and queue its research. */
async function createArticle(tx, site, item, send, { instant = null, now = new Date() } = {}) {
  const [article] = await tx
    .insert(articles)
    .values({
      siteId: site.id,
      customerId: site.customerId,
      calendarItemId: item.id,
      briefVersionId: site.activeBriefVersionId,
      job: { ...item.job, id: item.id, notes: item.notes ?? item.job?.notes ?? null },
      status: "researching",
      requiresManualApproval: manualApproval(site),
      publishAt: item.scheduledPublishAt,
      instant,
    })
    .returning({ id: articles.id });
  await tx
    .update(calendarItems)
    .set({ status: "handed_off", updatedAt: now })
    .where(eq(calendarItems.id, item.id));
  await send(QUEUES.ARTICLE_RESEARCH, { articleId: article.id }, { singletonKey: article.id }, tx);
  return article.id;
}

/**
 * Hand off one due item. Returns `{ outcome, articleId? }` with outcome
 * `handed_off`, `swapped` (another item was written in its place),
 * `to_reserve`, `moved_late` (D94), or a reason it waits: `not_due`,
 * `no_brief`, `no_job`.
 *
 * `instant` ("first" or "write_now"): hand it off now, whatever its write
 * start, and only this item (no swap, no late move). Extra reasons it
 * doesn't happen: `not_approved`, `no_access`, `not_first` (the customer
 * already has an article, D125). `userId`: who clicked "Napisz teraz".
 */
export async function handOffItem(
  itemId,
  { db = getDb(), now = new Date(), send = sendJob, instant = null, userId = null } = {},
) {
  return db.transaction(async (tx) => {
    const [first] = await tx
      .select({ siteId: calendarItems.siteId })
      .from(calendarItems)
      .where(eq(calendarItems.id, itemId));
    if (!first) return { outcome: "not_due" };
    // Lock order everywhere in planning: site, then items.
    const [site] = await tx.select().from(sites).where(eq(sites.id, first.siteId)).for("update");
    const [item] = await tx
      .select()
      .from(calendarItems)
      .where(eq(calendarItems.id, itemId))
      .for("update");
    if (!site || site.archivedAt || !item || item.status !== "scheduled") {
      return { outcome: "not_due" };
    }
    if (!instant && (!item.writeStartAt || new Date(item.writeStartAt) > now)) {
      return { outcome: "not_due" };
    }
    if (!site.activeBriefVersionId) return { outcome: "no_brief" };

    if (instant) return handOffInstant(tx, site, item, { instant, userId, now, send });

    if (new Date(item.writeStartAt).getTime() < now.getTime() - LATE_AFTER_MS) {
      if (await moveLate(tx, site, item, now)) return { outcome: "moved_late" };
    }

    if (!APPROVED.includes(item.topicApproval)) {
      const other = await swapPartner(tx, item);
      if (!other) {
        await tx
          .update(calendarItems)
          .set({ status: "reserve", scheduledPublishAt: null, writeStartAt: null, updatedAt: now })
          .where(eq(calendarItems.id, item.id));
        await audit(tx, site, "calendar.unapproved_to_reserve", { item: item.id });
        await logEvent(tx, {
          siteId: site.id,
          code: "topic_to_reserve_unapproved",
          calendarItemId: item.id,
          params: { title: itemTitle(item) },
          at: now,
        });
        return { outcome: "to_reserve" };
      }
      if (!other.job) return { outcome: "no_job" };
      // The exclusion constraint on publish dates is deferred, so the two
      // items can exchange dates inside this transaction.
      await tx
        .update(calendarItems)
        .set({
          scheduledPublishAt: other.scheduledPublishAt,
          writeStartAt: other.writeStartAt,
          updatedAt: now,
        })
        .where(eq(calendarItems.id, item.id));
      const moved = {
        ...other,
        scheduledPublishAt: item.scheduledPublishAt,
        writeStartAt: item.writeStartAt,
      };
      await tx
        .update(calendarItems)
        .set({
          scheduledPublishAt: moved.scheduledPublishAt,
          writeStartAt: moved.writeStartAt,
          updatedAt: now,
        })
        .where(eq(calendarItems.id, other.id));
      await audit(tx, site, "calendar.unapproved_swapped", { item: item.id, written: other.id });
      await logEvent(tx, {
        siteId: site.id,
        code: "topic_swapped_unapproved",
        calendarItemId: item.id,
        params: { title: itemTitle(item), written: itemTitle(other) },
        at: now,
      });
      const articleId = await createArticle(tx, site, moved, send, { now });
      return { outcome: "swapped", articleId };
    }

    // An own title whose data lookup hasn't finished has no job yet.
    if (!item.job) return { outcome: "no_job" };
    const articleId = await createArticle(tx, site, item, send, { now });
    return { outcome: "handed_off", articleId };
  });
}

/** The instant branch of handOffItem (site and item locked, item scheduled). */
async function handOffInstant(tx, site, item, { instant, userId, now, send }) {
  if (site.status !== "active") return { outcome: "not_due" };
  if (!APPROVED.includes(item.topicApproval)) return { outcome: "not_approved" };
  if (!item.job) return { outcome: "no_job" };
  const [access] = await tx
    .select({ hasAccess: customerAccess.hasAccess })
    .from(customerAccess)
    .where(eq(customerAccess.customerId, site.customerId));
  if (!access?.hasAccess) return { outcome: "no_access" };
  if (instant === "first") {
    // Once per customer: claimed with the marker, and only while the
    // customer has no article at all. The row lock serialises two sites.
    const claimed = await tx
      .update(customers)
      .set({ firstArticleAt: now })
      .where(
        and(
          eq(customers.id, site.customerId),
          isNull(customers.firstArticleAt),
          notExists(
            tx
              .select({ one: sql`1` })
              .from(articles)
              .where(eq(articles.customerId, site.customerId)),
          ),
        ),
      )
      .returning({ id: customers.id });
    if (!claimed.length) return { outcome: "not_first" };
  }
  const articleId = await createArticle(tx, site, item, send, { instant, now });
  await tx.insert(auditLog).values({
    actorKind: userId ? "user" : "system",
    actorUserId: userId,
    customerId: site.customerId,
    siteId: site.id,
    action: instant === "first" ? "article.first_instant" : "article.write_now",
    data: { item: item.id, article: articleId },
  });
  const params = { title: itemTitle(item), first: instant === "first" };
  if (userId) {
    await logPersonEvent(tx, {
      siteId: site.id,
      articleId,
      code: "article_writing_now",
      userId,
      params,
      now,
    });
  } else {
    await logEvent(tx, {
      siteId: site.id,
      code: "article_writing_now",
      articleId,
      params,
      at: now,
    });
  }
  return { outcome: "handed_off", articleId };
}

/**
 * Whether a calendar item offers "Napisz teraz": scheduled, still editable
 * (its writing hasn't started), topic approved and its data ready. Plan,
 * access and the pipeline switch are checked by the page.
 */
export function canWriteNow(item) {
  return (
    item?.status === "scheduled" &&
    Boolean(item.editable) &&
    APPROVED.includes(item.topicApproval) &&
    Boolean(item.job)
  );
}

/** Why "Napisz teraz" was refused (shown through the Calendar errors). */
export class WriteNowError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}

/**
 * "Napisz teraz" (D109): write one scheduled, approved topic at once with
 * the regular API. Pro plans only (`plans.instant_writing`); the article
 * keeps its publish date and counts toward the month it publishes in, as
 * every article does. Returns `{ articleId }` or throws WriteNowError.
 */
export async function writeNow(
  { siteId, itemId, userId },
  { db = getDb(), now = new Date(), send = sendJob, enabled } = {},
) {
  if (!(enabled ?? getConfig().articlePipeline)) throw new WriteNowError("pipeline_off");
  const [site] = await db
    .select({ id: sites.id, customerId: sites.customerId })
    .from(sites)
    .where(eq(sites.id, siteId));
  if (!site) throw new WriteNowError("no_site");
  const { instantWriting } = await planLimits(site.customerId, db);
  if (!instantWriting) throw new WriteNowError("pro_only");
  const [item] = await db
    .select({ siteId: calendarItems.siteId })
    .from(calendarItems)
    .where(eq(calendarItems.id, itemId));
  if (!item || item.siteId !== siteId) throw new WriteNowError("no_item");
  const { outcome, articleId } = await handOffItem(itemId, {
    db,
    now,
    send,
    instant: "write_now",
    userId,
  });
  if (outcome !== "handed_off") {
    throw new WriteNowError(
      {
        not_due: "not_scheduled",
        no_brief: "no_brief",
        no_job: "not_ready",
        not_approved: "not_approved",
        no_access: "no_access",
      }[outcome] ?? "generic",
    );
  }
  return { articleId };
}

/**
 * Customers whose first article can start now (D125): no article yet, marker
 * unset, access, pipeline on. One candidate item per customer, the earliest
 * approved scheduled topic with its data ready, on an active site with an
 * approved brief. Optional `customerId` narrows it to one customer.
 */
export async function firstArticleCandidates(db, { customerId = null } = {}) {
  const rows = await db
    .select({
      id: calendarItems.id,
      customerId: sites.customerId,
    })
    .from(calendarItems)
    .innerJoin(sites, eq(sites.id, calendarItems.siteId))
    .innerJoin(customers, eq(customers.id, sites.customerId))
    .innerJoin(customerAccess, eq(customerAccess.customerId, sites.customerId))
    .where(
      and(
        eq(calendarItems.status, "scheduled"),
        inArray(calendarItems.topicApproval, APPROVED),
        isNotNull(calendarItems.job),
        eq(sites.status, "active"),
        isNull(sites.archivedAt),
        isNotNull(sites.activeBriefVersionId),
        eq(customerAccess.hasAccess, true),
        isNull(customers.firstArticleAt),
        notExists(
          db
            .select({ one: sql`1` })
            .from(articles)
            .where(eq(articles.customerId, sites.customerId)),
        ),
        customerId ? eq(sites.customerId, customerId) : undefined,
      ),
    )
    .orderBy(asc(calendarItems.scheduledPublishAt));
  const seen = new Set();
  return rows.filter((r) => !seen.has(r.customerId) && seen.add(r.customerId));
}

/**
 * Every new customer's first article is written at once, whatever the plan
 * (D125). Runs in the maintenance sweep and right after planning puts topics
 * in a calendar. Returns how many started.
 */
export async function writeFirstArticles({
  db = getDb(),
  now = new Date(),
  send = sendJob,
  enabled,
  customerId = null,
  log = logger,
} = {}) {
  if (!(enabled ?? getConfig().articlePipeline)) return 0;
  let count = 0;
  for (const { id } of await firstArticleCandidates(db, { customerId })) {
    try {
      const { outcome } = await handOffItem(id, { db, now, send, instant: "first" });
      if (outcome === "handed_off") count += 1;
    } catch (err) {
      log.error("first article failed", { itemId: id, err: err.message });
      await reportSweepError("first_article", { itemId: id, err }, db);
    }
  }
  return count;
}

/** Maintenance step: hand off every due item. Returns how many changed. */
export async function handOffDue({
  db = getDb(),
  now = new Date(),
  send = sendJob,
  enabled,
  log = logger,
} = {}) {
  if (!(enabled ?? getConfig().articlePipeline)) return 0;
  let count = 0;
  for (const { id } of await dueItems(db, now)) {
    // One item that throws is logged and skipped (M5 review #12).
    try {
      const { outcome } = await handOffItem(id, { db, now, send });
      if (["handed_off", "swapped", "to_reserve", "moved_late"].includes(outcome)) count += 1;
    } catch (err) {
      log.error("handoff failed", { itemId: id, err: err.message });
      await reportSweepError("handoff", { itemId: id, err }, db);
    }
  }
  return count;
}
