// "Dziennik pracy" (docs/ux-plan.md 3.7, D67). Jobs call `logEvent` inside
// the transaction that makes the change, so a rolled-back job leaves no
// event and a retried one writes it once. Params hold what the customer
// reads (titles, counts, reasons as codes), never costs or limits (D58).
import { and, desc, eq, lt } from "drizzle-orm";
import { getDb } from "../db/index.js";
import { articleVersions, authUsers, SITE_EVENT_CODES, siteEvents } from "../db/schema/index.js";

const MAX_LIST = 5;

export async function logEvent(
  tx,
  { siteId, code, params = {}, articleId = null, calendarItemId = null, at },
) {
  if (!SITE_EVENT_CODES.includes(code)) throw new Error(`unknown site event: ${code}`);
  await tx.insert(siteEvents).values({
    siteId,
    code,
    params,
    articleId,
    calendarItemId,
    ...(at ? { at } : {}),
  });
}

// Edits by one person to one article within this window are one entry.
const EDIT_WINDOW_MS = 60 * 60 * 1000;

/**
 * What a person in the account did (D108 "who did what"): approvals, edits
 * and revision requests, with their name as it was then (`by`) and their
 * login (`byId`). `coalesce`: skip when the article's newest entry is the
 * same thing by the same person within the hour (each save is a version,
 * one entry is enough). No-op without a user.
 */
export async function logPersonEvent(
  tx,
  { siteId, articleId, code, userId, params = {}, coalesce = false, now = new Date() },
) {
  if (!userId) return;
  if (coalesce) {
    const [last] = await tx
      .select({ code: siteEvents.code, params: siteEvents.params, at: siteEvents.at })
      .from(siteEvents)
      .where(and(eq(siteEvents.siteId, siteId), eq(siteEvents.articleId, articleId)))
      .orderBy(desc(siteEvents.at), desc(siteEvents.id))
      .limit(1);
    if (
      last?.code === code &&
      last.params?.byId === userId &&
      now.getTime() - last.at.getTime() < EDIT_WINDOW_MS
    ) {
      return;
    }
  }
  const [u] = await tx
    .select({ name: authUsers.name })
    .from(authUsers)
    .where(eq(authUsers.id, userId));
  await logEvent(tx, {
    siteId,
    code,
    articleId,
    params: { ...params, by: u?.name ?? "", byId: userId },
    at: now,
  });
}

/** The title a customer knows a calendar item by. */
export function itemTitle(item) {
  return item?.customerTitle ?? item?.job?.suggested_title ?? item?.primaryKeyword ?? "";
}

/** The current title of an article (its current version, else the topic's). */
export async function articleTitle(tx, article) {
  if (article.currentVersionId) {
    const [v] = await tx
      .select({ title: articleVersions.title })
      .from(articleVersions)
      .where(eq(articleVersions.id, article.currentVersionId));
    if (v?.title) return v.title;
  }
  return article.job?.suggested_title ?? "";
}

const int = (v) => (typeof v === "number" && Number.isFinite(v) ? Math.round(v) : null);

/**
 * Params of a planning event from the accepted plan: the planner's own
 * counts (fetched, filtered, duplicates), what reached the calendar, and
 * the topics we dropped with the reason (a few examples, the rest counted).
 */
export function planParams({ seed, plan, planned, alreadyPlanned = [], clashes = [] }) {
  const s = plan?.summary ?? {};
  const skipped = (plan?.clusters ?? []).flatMap((c) =>
    (c?.keywords ?? []).filter((k) => k?.role === "skip" || k?.covered_by),
  );
  const covered = clashes.filter((c) => c.code === "covered");
  const same = clashes.filter((c) => c.code !== "covered");
  return {
    seed: seed ?? null,
    fetched: int(s.fetched),
    filtered: int(s.dropped_filtered),
    duplicates: int(s.dropped_duplicates),
    newInBank: int(s.new_in_bank),
    planned,
    skippedKeywords: skipped.length,
    alreadyPlanned: alreadyPlanned.length,
    sameIntent: same.length,
    sameIntentExamples: same
      .slice(0, MAX_LIST)
      .map((c) => ({ keyword: c.keyword, with: c.with ?? null })),
    covered: covered.length,
    coveredExamples: covered.slice(0, MAX_LIST).map((c) => ({ keyword: c.keyword, url: c.url })),
  };
}

/** The newest event of one code for a site, or null (e.g. the open `site_offline`). */
export async function latestEvent(siteId, code, db = getDb()) {
  const [row] = await db
    .select()
    .from(siteEvents)
    .where(and(eq(siteEvents.siteId, siteId), eq(siteEvents.code, code)))
    .orderBy(desc(siteEvents.at), desc(siteEvents.id))
    .limit(1);
  return row ?? null;
}

/** Newest first, `before` (an event's `at`) pages back. */
export async function listEvents(siteId, { limit = 50, before = null } = {}, db = getDb()) {
  const rows = await db
    .select()
    .from(siteEvents)
    .where(
      and(eq(siteEvents.siteId, siteId), before ? lt(siteEvents.at, new Date(before)) : undefined),
    )
    .orderBy(desc(siteEvents.at), desc(siteEvents.id))
    .limit(limit + 20);
  return dedupeEvents(rows).slice(0, limit);
}

const REPEAT_MS = 60 * 60 * 1000;

/**
 * The same event again within an hour (e.g. "Połączono z Google
 * Analytics" three times while reconnecting) shows once, the newest (F31).
 * `events` newest first. Pure.
 */
export function dedupeEvents(events) {
  const kept = [];
  for (const ev of events) {
    const twin = kept.findLast(
      (k) =>
        k.code === ev.code &&
        (k.articleId ?? null) === (ev.articleId ?? null) &&
        (k.calendarItemId ?? null) === (ev.calendarItemId ?? null) &&
        JSON.stringify(k.params ?? {}) === JSON.stringify(ev.params ?? {}) &&
        new Date(k.at) - new Date(ev.at) < REPEAT_MS,
    );
    if (!twin) kept.push(ev);
  }
  return kept;
}
