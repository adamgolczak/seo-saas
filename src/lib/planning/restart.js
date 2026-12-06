// Admin "Zacznij planowanie od nowa" (roadmap step 1, A): a fresh first
// plan for a site without old data mixed in. Nothing is deleted for good:
// the keyword bank, clusters, seeds and money-page phrases go into
// `planning_archives`; unwritten planner topics leave the calendar as
// skipped with `skip_reason = 'archived'` (hidden from the customer, not
// restorable). Customer titles, topics being written, articles, plan runs,
// costs and SERP snapshots stay. Logged like the limit reset (D58), and
// the planning caps restart from here so the new plan can run at once.
import { and, eq, inArray, isNotNull, isNull, ne, notInArray } from "drizzle-orm";
import { getDb } from "../../db/index.js";
import {
  articles,
  auditLog,
  calendarItems,
  keywordClusters,
  keywords,
  moneyPagePhrases,
  planLimitResets,
  planningArchives,
  seeds,
  sites,
} from "../../db/schema/index.js";
import { requestTopUp } from "./topup.js";

/**
 * Returns `{ archive, counts }`, or null when the site doesn't exist.
 * Throws with `code = "reason_required"` without a reason.
 */
export async function restartPlanning({ siteId, adminUserId, reason }, db = getDb()) {
  const why = typeof reason === "string" ? reason.trim().slice(0, 500) : "";
  if (!why) throw Object.assign(new Error("reason required"), { code: "reason_required" });
  return db.transaction(async (tx) => {
    const [site] = await tx.select().from(sites).where(eq(sites.id, siteId)).for("update");
    if (!site) return null;

    // Unwritten planner topics: dated or in reserve, no article yet.
    const topics = await tx
      .select({ item: calendarItems })
      .from(calendarItems)
      .leftJoin(articles, eq(articles.calendarItemId, calendarItems.id))
      .where(
        and(
          eq(calendarItems.siteId, siteId),
          eq(calendarItems.origin, "planner"),
          inArray(calendarItems.status, ["scheduled", "reserve"]),
          isNull(articles.id),
        ),
      )
      .for("update", { of: calendarItems });
    const [bank, clusters, seedRows, phrases] = await Promise.all([
      tx.select().from(keywords).where(eq(keywords.siteId, siteId)),
      tx.select().from(keywordClusters).where(eq(keywordClusters.siteId, siteId)),
      tx.select().from(seeds).where(eq(seeds.siteId, siteId)),
      tx.select().from(moneyPagePhrases).where(eq(moneyPagePhrases.siteId, siteId)),
    ]);
    const counts = {
      topics: topics.length,
      keywords: bank.length,
      clusters: clusters.length,
      seeds: seedRows.length,
      moneyPagePhrases: phrases.length,
    };
    const [archive] = await tx
      .insert(planningArchives)
      .values({
        siteId,
        archivedBy: adminUserId,
        reason: why,
        counts,
        content: {
          topics: topics.map((t) => t.item),
          keywords: bank,
          clusters,
          seeds: seedRows,
          moneyPagePhrases: phrases,
        },
      })
      .returning();

    const now = new Date();
    if (topics.length) {
      await tx
        .update(calendarItems)
        .set({
          status: "skipped",
          skipReason: "archived",
          scheduledPublishAt: null,
          writeStartAt: null,
          updatedAt: now,
        })
        .where(
          inArray(
            calendarItems.id,
            topics.map((t) => t.item.id),
          ),
        );
    }
    await tx.delete(keywords).where(eq(keywords.siteId, siteId));
    await tx.delete(moneyPagePhrases).where(eq(moneyPagePhrases.siteId, siteId));
    await tx.delete(seeds).where(eq(seeds.siteId, siteId));
    // Clusters of kept topics (customer titles, articles) stay so the topic
    // map still groups them; a new plan with the same name joins them. The
    // rest go (all of them are in the archive).
    await tx.delete(keywordClusters).where(
      and(
        eq(keywordClusters.siteId, siteId),
        notInArray(
          keywordClusters.id,
          tx
            .select({ id: calendarItems.clusterId })
            .from(calendarItems)
            .where(
              and(
                eq(calendarItems.siteId, siteId),
                ne(calendarItems.status, "skipped"),
                isNotNull(calendarItems.clusterId),
              ),
            ),
        ),
      ),
    );

    await tx.insert(planLimitResets).values({
      siteId,
      resetBy: adminUserId,
      reason: `restart: ${why}`.slice(0, 500),
    });
    await tx.insert(auditLog).values({
      actorKind: "user",
      actorUserId: adminUserId,
      customerId: site.customerId,
      siteId,
      action: "site.planning_restarted",
      data: { reason: why, archive_id: archive.id, counts },
    });
    await requestTopUp(siteId, "restart", tx);
    return { archive, counts };
  });
}
