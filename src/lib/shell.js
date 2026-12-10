// Data for the panel shell (top bar, sidebar): the signed-in user, their
// sites, plan name and this month's usage per site. One cached call per
// request, shared by the top bar and the sidebar.
import "server-only";
import { cache } from "react";
import { cookies } from "next/headers";
import { and, eq, inArray, isNull, notInArray, sql } from "drizzle-orm";
import { getDb } from "../db/index.js";
import {
  articles,
  briefVersions,
  gaConnections,
  googleConnections,
  plans,
  revisionQuota,
  sites,
} from "../db/schema/index.js";
import { briefView } from "./brief/status.js";
import { getConfig } from "./config.js";
import { LAST_SITE_COOKIE } from "./last-site.js";
import { planLimits } from "./limits.js";
import { requireCustomer } from "./session.js";
import { scopeSitesWhere } from "./sites.js";
import { waitingBySite } from "./waiting.js";

// Articles that don't count against the month (never reached the customer).
const NOT_COUNTED = ["failed", "rejected_duplicate"];

export const getShellData = cache(async () => {
  const { user, customerId, isOwner, access, scope } = await requireCustomer();
  const db = getDb();
  const siteRows = await db
    .select({
      id: sites.id,
      name: sites.name,
      url: sites.url,
      connectionStatus: sites.connectionStatus,
      timezone: sites.timezone,
      activeBriefVersionId: sites.activeBriefVersionId,
    })
    .from(sites)
    .where(scopeSitesWhere(scope)) // D139: a member sees only their sites
    .orderBy(sites.createdAt);
  const ids = siteRows.map((s) => s.id);

  const [limits, planRow, articleCounts, revisionRows, waiting, briefRows, googleRows, gaRows] =
    await Promise.all([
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
                eq(articles.origin, "app"), // posts taken over from WordPress (D158)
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
      // What waits for the customer (J.1): sidebar badges and Przegląd.
      waitingBySite(db, ids),
      // Newest profile version per site, for the profile dots in the sidebar.
      ids.length
        ? db
            .selectDistinctOn([briefVersions.siteId], {
              siteId: briefVersions.siteId,
              status: briefVersions.status,
              content: briefVersions.content,
            })
            .from(briefVersions)
            .where(inArray(briefVersions.siteId, ids))
            .orderBy(briefVersions.siteId, sql`${briefVersions.versionNo} DESC`)
        : [],
      // Google connection per site, for the Połączenia → Google dot (D175).
      ids.length
        ? db
            .select({ siteId: googleConnections.siteId, status: googleConnections.status })
            .from(googleConnections)
            .where(inArray(googleConnections.siteId, ids))
        : [],
      // And Google Analytics, for its own dot.
      ids.length
        ? db
            .select({ siteId: gaConnections.siteId, status: gaConnections.status })
            .from(gaConnections)
            .where(inArray(gaConnections.siteId, ids))
        : [],
    ]);

  // The site opened last (F11), for pages outside a site.
  const lastSiteId = (await cookies()).get(LAST_SITE_COOKIE)?.value ?? null;
  const byId = (rows, key = "n") => Object.fromEntries(rows.map((r) => [r.siteId, r[key]]));
  const written = byId(articleCounts);
  const revised = byId(revisionRows, "used");
  const revisedAllowed = byId(revisionRows, "allowed");
  const briefs = Object.fromEntries(briefRows.map((r) => [r.siteId, r]));
  const google = byId(googleRows, "status");
  const ga = byId(gaRows, "status");
  const profileOf = (s) => {
    const v = briefs[s.id];
    if (!v?.content) return null;
    const view = briefView(v.content, { settingsMoved: Boolean(s.activeBriefVersionId) });
    return {
      draft: v.status === "draft",
      status: view.status,
      pages: Object.fromEntries(view.pages.map((p) => [p.key, p.status])),
    };
  };

  return {
    user: {
      name: user.name,
      email: user.email,
      isAdmin: user.role === "admin",
      // Billing is the owner's (D108); members don't see it.
      isOwner,
    },
    planName: planRow?.name ?? null,
    supportEmail: getConfig().supportEmail ?? null,
    hasAccess: Boolean(access?.hasAccess),
    sites: siteRows.map((s) => ({
      id: s.id,
      name: s.name,
      url: s.url,
      connectionStatus: s.connectionStatus,
      googleStatus: google[s.id] ?? null,
      gaStatus: ga[s.id] ?? null,
      usage: {
        articles: written[s.id] ?? 0,
        articlesAllowed: limits.articlesPerMonth,
        revisions: revised[s.id] ?? 0,
        revisionsAllowed: revisedAllowed[s.id] ?? limits.revisionsPerSiteMonth,
      },
      waiting: waiting[s.id],
      profile: profileOf(s),
      last: s.id === lastSiteId,
    })),
  };
});
