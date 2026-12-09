// Every limit in one place (D58). Customers never see these numbers, only a
// friendly message; the admin "Limity" view (M7) will read them from here.
//
// App caps keep a confused loop from spending money (D52, D51): each plan
// run costs about $0.03 in DataForSEO + Haiku, an own title about $0.02.
// Plan limits (articles, revisions, sites) belong to the customer's plan and
// live in the `plans` table; read them with planLimits().
import { desc, eq } from "drizzle-orm";
import { getDb } from "../db/index.js";
import { auditLog, customerAccess, planLimitResets, plans, sites } from "../db/schema/index.js";

export const LIMITS = Object.freeze({
  // Plan runs that planned something (or failed), per site.
  planRunsPerDay: 2,
  planRunsPer30Days: 8,
  // Runs whose data didn't fit the site (`no_fit`, D57): not counted above,
  // so the next seed is tried at once, but capped on their own.
  emptyPlanRunsPerDay: 4,
  emptyPlanRunsPer30Days: 12,
  // Seed proposals (keyword-planner seeds mode), per site.
  seedsRunsPerDay: 1,
  // Customer's own titles (manual planner runs), per site.
  ownTitlesPerDay: 10,
  // "Artykuł z Twoich materiałów" (D78): topic suggestions, per site. Each
  // is one Haiku call plus 3 DataForSEO lookups (about $0.08).
  materialsPerDay: 5,
  // Planner topics from one seed (one plan run) dated in the calendar at
  // once; never two of them on neighbouring dates (D61). The rest waits in
  // reserve.
  topicsPerSeed: 2,
  // Team invitation e-mails (new and resent) per customer per 24 h (D108).
  invitesPerDay: 20,
  // Review links (D108): links sent or renewed per customer per 24 h, and
  // comments one link may leave per 24 h (a public page: keeps a leaked
  // link from flooding the customer's inbox).
  reviewLinksPerDay: 30,
  reviewCommentsPerDay: 30,
});

// The starter plan as seeded in drizzle/0001 (D8, D16, D27). Only a fallback
// for a customer without a plan row; the `plans` table is the truth.
export const PLAN_DEFAULTS = Object.freeze({
  articlesPerMonth: 8,
  revisionsPerSiteMonth: 8,
  maxSites: 1,
  maxMembers: 1,
  reviewLinks: false,
  instantWriting: false,
  analytics: false,
});

/**
 * Articles per month, revisions per site per month, sites, logins, review
 * links, instant writing ("Napisz teraz", D109) and GA4 statistics (D176) for a customer's plan (no access: the starter fallback).
 */
export async function planLimits(customerId, db = getDb()) {
  const [row] = await db
    .select({
      articlesPerMonth: plans.articlesPerMonth,
      revisionsPerSiteMonth: plans.revisionsPerSiteMonth,
      maxSites: plans.maxSites,
      maxMembers: plans.maxMembers,
      reviewLinks: plans.reviewLinks,
      instantWriting: plans.instantWriting,
      analytics: plans.analytics,
    })
    .from(customerAccess)
    .innerJoin(plans, eq(plans.code, customerAccess.planCode))
    .where(eq(customerAccess.customerId, customerId));
  return { ...PLAN_DEFAULTS, ...(row ?? {}) };
}

/** When the newest admin reset of a site's planning caps happened (D58), or null. */
export async function lastLimitReset(siteId, db = getDb()) {
  const [row] = await db
    .select({ at: planLimitResets.createdAt })
    .from(planLimitResets)
    .where(eq(planLimitResets.siteId, siteId))
    .orderBy(desc(planLimitResets.createdAt))
    .limit(1);
  return row?.at ?? null;
}

/**
 * Admin "Resetuj limit" (D58): from now on the site's planning caps count
 * only newer runs. Plan runs, keyword data and costs are kept; the customer
 * sees nothing. Returns the reset row, or null when the site doesn't exist.
 */
export async function resetPlanLimits({ siteId, adminUserId, reason }, db = getDb()) {
  const why = typeof reason === "string" ? reason.trim().slice(0, 500) : "";
  if (!why) throw Object.assign(new Error("reason required"), { code: "reason_required" });
  return db.transaction(async (tx) => {
    const [site] = await tx.select().from(sites).where(eq(sites.id, siteId)).for("update");
    if (!site) return null;
    const [row] = await tx
      .insert(planLimitResets)
      .values({ siteId, resetBy: adminUserId, reason: why })
      .returning();
    await tx.insert(auditLog).values({
      actorKind: "user",
      actorUserId: adminUserId,
      customerId: site.customerId,
      siteId,
      action: "site.plan_limits_reset",
      data: { reason: why, reset_id: row.id },
    });
    return row;
  });
}
