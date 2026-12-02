// Sites (SCHEMA.md §3): creation with the plan's site limit, lookups scoped
// to a customer, and disconnecting from the app side.
import { and, asc, desc, eq, isNull, sql } from "drizzle-orm";
import { getDb } from "../db/index.js";
import {
  auditLog,
  customerAccess,
  customers,
  plans,
  siteCredentials,
  sites,
  wpPosts,
  wpTerms,
  wpUsers,
} from "../db/schema/index.js";
import { homeUrlKey, parseSiteUrl } from "./plugin/url-key.js";

export class SiteLimitError extends Error {
  constructor(max) {
    super(`site limit reached (${max})`);
    this.code = "site_limit";
    this.max = max;
  }
}

/** Display name for a new site: its host without "www.", plus path. */
export function defaultSiteName(url) {
  return homeUrlKey(url) ?? String(url);
}

/**
 * Create a site for a customer. The plan's max_sites is enforced after
 * locking the customer row, so two quick creations can't both pass (R27).
 * Archived sites don't count.
 */
export async function createSite({ customerId, url, name, userId = null }, db = getDb()) {
  const parsed = parseSiteUrl(url);
  if (!parsed) throw Object.assign(new Error("invalid site url"), { code: "invalid_url" });
  return db.transaction(async (tx) => {
    await tx
      .select({ id: customers.id })
      .from(customers)
      .where(eq(customers.id, customerId))
      .for("update");
    const [limit] = await tx
      .select({ maxSites: plans.maxSites })
      .from(customerAccess)
      .innerJoin(plans, eq(plans.code, customerAccess.planCode))
      .where(eq(customerAccess.customerId, customerId));
    const max = limit?.maxSites ?? 1;
    const [{ count }] = await tx
      .select({ count: sql`count(*)::int` })
      .from(sites)
      .where(and(eq(sites.customerId, customerId), isNull(sites.archivedAt)));
    if (count >= max) throw new SiteLimitError(max);
    const cleanUrl = `${parsed.protocol}//${parsed.host}${parsed.pathname.replace(/\/+$/, "")}`;
    const [site] = await tx
      .insert(sites)
      .values({ customerId, url: cleanUrl, name: name || defaultSiteName(cleanUrl) })
      .returning();
    await tx.insert(auditLog).values({
      actorKind: userId ? "user" : "system",
      actorUserId: userId,
      customerId,
      siteId: site.id,
      action: "site.created",
      data: { url: cleanUrl },
    });
    return site;
  });
}

export async function listCustomerSites(customerId, db = getDb()) {
  return db
    .select()
    .from(sites)
    .where(and(eq(sites.customerId, customerId), isNull(sites.archivedAt)))
    .orderBy(asc(sites.createdAt));
}

/** A site of this customer (not archived), or null. */
export async function getCustomerSite(customerId, siteId, db = getDb()) {
  if (!/^[0-9a-f-]{36}$/.test(String(siteId))) return null;
  const [site] = await db
    .select()
    .from(sites)
    .where(and(eq(sites.id, siteId), eq(sites.customerId, customerId), isNull(sites.archivedAt)));
  return site ?? null;
}

/** The customer's non-archived site with this normalised URL, if any. */
export async function findCustomerSiteByUrl(customerId, url, db = getDb()) {
  const key = homeUrlKey(url);
  if (!key) return null;
  const rows = await listCustomerSites(customerId, db);
  return (
    rows.find((s) => s.homeUrlKey === key) ??
    rows.find((s) => !s.homeUrlKey && homeUrlKey(s.url) === key) ??
    null
  );
}

/**
 * Disconnect from the app: revoke the credential and mark the site
 * disconnected. The plugin learns it on its next request (signed
 * `key_revoked` answer). Reconnecting goes through the connect flow again.
 */
export async function disconnectSite(
  { siteId, actorKind, actorUserId = null, reason },
  db = getDb(),
) {
  return db.transaction(async (tx) => {
    const [site] = await tx.select().from(sites).where(eq(sites.id, siteId)).for("update");
    if (!site) return null;
    await tx
      .update(siteCredentials)
      .set({ revokedAt: new Date() })
      .where(and(eq(siteCredentials.siteId, siteId), isNull(siteCredentials.revokedAt)));
    await tx.update(sites).set({ connectionStatus: "disconnected" }).where(eq(sites.id, siteId));
    await tx.insert(auditLog).values({
      actorKind,
      actorUserId,
      customerId: site.customerId,
      siteId,
      action: "site.disconnected",
      data: { reason: reason ?? null, before: site.connectionStatus },
    });
    return site;
  });
}

/** Synced WordPress data for the site page. */
export async function getSyncedData(siteId, db = getDb()) {
  const [users, terms, posts, [counts]] = await Promise.all([
    db
      .select()
      .from(wpUsers)
      .where(and(eq(wpUsers.siteId, siteId), isNull(wpUsers.removedAt)))
      .orderBy(asc(wpUsers.displayName)),
    db
      .select()
      .from(wpTerms)
      .where(and(eq(wpTerms.siteId, siteId), isNull(wpTerms.removedAt)))
      .orderBy(desc(wpTerms.postCount), asc(wpTerms.name)),
    db
      .select()
      .from(wpPosts)
      .where(and(eq(wpPosts.siteId, siteId), isNull(wpPosts.removedAt)))
      .orderBy(desc(wpPosts.modifiedGmt))
      .limit(20),
    db
      .select({
        posts: sql`count(*) FILTER (WHERE post_type = 'post')::int`,
        pages: sql`count(*) FILTER (WHERE post_type = 'page')::int`,
      })
      .from(wpPosts)
      .where(and(eq(wpPosts.siteId, siteId), isNull(wpPosts.removedAt))),
  ]);
  return {
    users,
    categories: terms.filter((t) => t.taxonomy === "category"),
    tags: terms.filter((t) => t.taxonomy === "post_tag"),
    recentPosts: posts,
    counts,
  };
}
