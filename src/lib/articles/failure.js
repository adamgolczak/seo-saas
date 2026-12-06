// An article that couldn't be prepared because of an outage, an error that
// repeats or a stuck job (D92, M5 review #2 and #3). The calendar stays as it
// is: the article waits for automatic recovery (recovery.js), which picks the
// work up again after about 1 h, 6 h and 24 h while the publish date is still
// ahead, and only then swaps the topic out like D70. Content failures never
// come here: they go through D70 recovery and swapOut (writer.js).
import { and, eq, inArray } from "drizzle-orm";
import { getDb } from "../../db/index.js";
import { articleRuns, articles, siteEvents } from "../../db/schema/index.js";
import { articleTitle, logEvent } from "../events.js";

const HOUR = 60 * 60 * 1000;

/** Waits before each automatic retry; after the last one the topic swaps out. */
export const RECOVERY_DELAYS_MS = [HOUR, 6 * HOUR, 24 * HOUR];

/** Statuses the article pipeline moves through before the customer sees it. */
export const PREPARING = ["researching", "writing"];

/**
 * When recovery looks at the article next. `attempts`: automatic retries
 * already made. Used up: now (the sweep swaps the topic out). `immediate`:
 * the first retry of a stuck article runs at once (a deploy or restart
 * killed it, nothing is broken).
 */
export function recoveryDue(attempts, now, { immediate = false } = {}) {
  if (attempts >= RECOVERY_DELAYS_MS.length) return now;
  const wait = immediate && attempts === 0 ? 0 : RECOVERY_DELAYS_MS[attempts];
  return new Date(now.getTime() + wait);
}

/** `outage` or `permanent` from the error that ended the job. */
export const failureKindOf = (err) => (err?.permanent ? "permanent" : "outage");

/**
 * The article fails until recovery picks it up: its open runs end with
 * `error`, and the customer gets one "Dziennik pracy" entry the first time
 * it is delayed (not for an immediate retry of a stuck job). Only from
 * `from` statuses; otherwise nothing changes.
 */
export async function markFailed(
  articleId,
  error,
  { kind = "outage", from = PREPARING, immediate = false, now = new Date(), db = getDb() } = {},
) {
  return db.transaction(async (tx) => {
    const [a] = await tx.select().from(articles).where(eq(articles.id, articleId)).for("update");
    if (!a || !from.includes(a.status)) return { skipped: a?.status ?? "missing" };
    const dueAt = recoveryDue(a.recoveryAttempts, now, { immediate });
    await tx
      .update(articles)
      .set({ status: "failed", failureKind: kind, failedAt: now, recoveryDueAt: dueAt })
      .where(eq(articles.id, a.id));
    await tx
      .update(articleRuns)
      .set({ status: "failed", error: String(error).slice(0, 2000), finishedAt: now })
      .where(
        and(eq(articleRuns.articleId, a.id), inArray(articleRuns.status, ["queued", "running"])),
      );
    if (dueAt > now) {
      const [told] = await tx
        .select({ id: siteEvents.id })
        .from(siteEvents)
        .where(and(eq(siteEvents.articleId, a.id), eq(siteEvents.code, "article_delayed")))
        .limit(1);
      if (!told) {
        await logEvent(tx, {
          siteId: a.siteId,
          code: "article_delayed",
          articleId: a.id,
          params: { title: await articleTitle(tx, a) },
          at: now,
        });
      }
    }
    return { outcome: "failed", kind, recoveryDueAt: dueAt };
  });
}
