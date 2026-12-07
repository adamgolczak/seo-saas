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
import { and, asc, eq, gt, inArray, isNull, lte, ne } from "drizzle-orm";
import { getDb } from "../../db/index.js";
import { articles, auditLog, calendarItems, customerAccess, sites } from "../../db/schema/index.js";
import { getConfig } from "../config.js";
import { manualApproval, nextFreeSlots, scheduleOf } from "../planning/schedule.js";
import { sendJob } from "../../jobs/producer.js";
import { QUEUES } from "../../jobs/queues.js";
import { itemTitle, logEvent } from "../events.js";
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
async function createArticle(tx, site, item, send) {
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
    })
    .returning({ id: articles.id });
  await tx
    .update(calendarItems)
    .set({ status: "handed_off", updatedAt: new Date() })
    .where(eq(calendarItems.id, item.id));
  await send(QUEUES.ARTICLE_RESEARCH, { articleId: article.id }, { singletonKey: article.id }, tx);
  return article.id;
}

/**
 * Hand off one due item. Returns `{ outcome, articleId? }` with outcome
 * `handed_off`, `swapped` (another item was written in its place),
 * `to_reserve`, `moved_late` (D94), or a reason it waits: `not_due`,
 * `no_brief`, `no_job`.
 */
export async function handOffItem(itemId, { db = getDb(), now = new Date(), send = sendJob } = {}) {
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
    if (
      !site ||
      site.archivedAt ||
      !item ||
      item.status !== "scheduled" ||
      !item.writeStartAt ||
      new Date(item.writeStartAt) > now
    ) {
      return { outcome: "not_due" };
    }
    if (!site.activeBriefVersionId) return { outcome: "no_brief" };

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
      const articleId = await createArticle(tx, site, moved, send);
      return { outcome: "swapped", articleId };
    }

    // An own title whose data lookup hasn't finished has no job yet.
    if (!item.job) return { outcome: "no_job" };
    const articleId = await createArticle(tx, site, item, send);
    return { outcome: "handed_off", articleId };
  });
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
