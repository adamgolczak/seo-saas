// Data for the panel shell (top bar, sidebar): the signed-in user, their
// sites, plan name and this month's usage per site. One cached call per
// request, shared by the top bar and the sidebar.
import "server-only";
import { cache } from "react";
import { and, eq, inArray, isNull, notInArray, sql } from "drizzle-orm";
import { getDb } from "../db/index.js";
import { articles, plans, revisionQuota, sites } from "../db/schema/index.js";
import { getConfig } from "./config.js";
import { planLimits } from "./limits.js";
import { requireCustomer } from "./session.js";

// Articles that don't count against the month (never reached the customer).
const NOT_COUNTED = ["failed", "rejected_duplicate"];

export const getShellData = cache(async () => {
  const { user, customerId, access } = await requireCustomer();
  const db = getDb();
  const siteRows = await db
    .select({
      id: sites.id,
      name: sites.name,
      url: sites.url,
      connectionStatus: sites.connectionStatus,
      timezone: sites.timezone,
    })
    .from(sites)
    .where(and(eq(sites.customerId, customerId), isNull(sites.archivedAt)))
    .orderBy(sites.createdAt);
  const ids = siteRows.map((s) => s.id);

  const [limits, planRow, articleCounts, revisionRows, waitingRows] = await Promise.all([
    planLimits(customerId, db),
    access?.planCode
      ? db
          .select({ name: plans.name })
          .from(plans)
          .where(eq(plans.code, access.planCode))
          .then((r) => r[0] ?? null)
      : null,
    ids.length
      ? db
          .select({ siteId: articles.siteId, n: sql`count(*)::int` })
          .from(articles)
          .innerJoin(sites, eq(sites.id, articles.siteId))
          .where(
            and(
              inArray(articles.siteId, ids),
              notInArray(articles.status, NOT_COUNTED),
              sql`date_trunc('month', ${articles.publishAt} AT TIME ZONE ${sites.timezone})
                = date_trunc('month', now() AT TIME ZONE ${sites.timezone})`,
            ),
          )
          .groupBy(articles.siteId)
      : [],
    ids.length
      ? db
          .select({
            siteId: revisionQuota.siteId,
            used: revisionQuota.used,
            allowed: revisionQuota.allowed,
          })
          .from(revisionQuota)
          .innerJoin(sites, eq(sites.id, revisionQuota.siteId))
          .where(
            and(
              inArray(revisionQuota.siteId, ids),
              sql`${revisionQuota.periodMonth} = date_trunc('month', now() AT TIME ZONE ${sites.timezone})::date`,
            ),
          )
      : [],
    ids.length
      ? db
          .select({ siteId: articles.siteId, n: sql`count(*)::int` })
          .from(articles)
          .where(and(inArray(articles.siteId, ids), eq(articles.status, "in_review")))
          .groupBy(articles.siteId)
      : [],
  ]);

  const byId = (rows, key = "n") => Object.fromEntries(rows.map((r) => [r.siteId, r[key]]));
  const written = byId(articleCounts);
  const revised = byId(revisionRows, "used");
  const revisedAllowed = byId(revisionRows, "allowed");
  const waiting = byId(waitingRows);

  return {
    user: {
      name: user.name,
      email: user.email,
      isAdmin: user.role === "admin",
    },
    planName: planRow?.name ?? null,
    supportEmail: getConfig().supportEmail ?? null,
    hasAccess: Boolean(access?.hasAccess),
    sites: siteRows.map((s) => ({
      id: s.id,
      name: s.name,
      url: s.url,
      connectionStatus: s.connectionStatus,
      usage: {
        articles: written[s.id] ?? 0,
        articlesAllowed: limits.articlesPerMonth,
        revisions: revised[s.id] ?? 0,
        revisionsAllowed: revisedAllowed[s.id] ?? limits.revisionsPerSiteMonth,
      },
      waiting: waiting[s.id] ?? 0,
    })),
  };
});
