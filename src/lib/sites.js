// Sites (SCHEMA.md §3): creation with the plan's site limit, lookups scoped
// to a customer, disconnecting from the app side and archiving.
import { and, asc, desc, eq, inArray, isNotNull, isNull, ne, or, sql } from "drizzle-orm";
import { getDb } from "../db/index.js";
import {
  auditLog,
  customers,
  siteCredentials,
  sites,
  wpPosts,
  wpTerms,
  wpUsers,
} from "../db/schema/index.js";
import { getConfig } from "./config.js";
import { resolveSiteOffline } from "./plugin/checkin.js";
import { homeUrlKey, isIpHost, parseSiteUrl } from "./plugin/url-key.js";
import { planLimits } from "./limits.js";
import { postsPathFor, postsSlash } from "./site-address.js";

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
 * Archived sites don't count. IP-address URLs only where private site URLs
 * are allowed (local development).
 */
export async function createSite(
  {
    customerId,
    url,
    name,
    userId = null,
    allowIpHost = getConfig().allowPrivateSiteUrls,
    // Admin test sites for onboarding without the plugin (D45) don't count.
    skipLimit = false,
  },
  db = getDb(),
) {
  const parsed = parseSiteUrl(url);
  if (!parsed || (!allowIpHost && isIpHost(parsed))) {
    throw Object.assign(new Error("invalid site url"), { code: "invalid_url" });
  }
  return db.transaction(async (tx) => {
    await tx
      .select({ id: customers.id })
      .from(customers)
      .where(eq(customers.id, customerId))
      .for("update");
    const { maxSites: max } = await planLimits(customerId, tx);
    const [{ count }] = await tx
      .select({ count: sql`count(*)::int` })
      .from(sites)
      .where(and(eq(sites.customerId, customerId), isNull(sites.archivedAt)));
    if (count >= max && !skipLimit) throw new SiteLimitError(max);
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
      data: { url: cleanUrl, ...(skipLimit ? { admin_test: true } : {}) },
    });
    return site;
  });
}

/** "https://example.pl/" → "example.pl" (for labels). */
export function siteHost(url) {
  return String(url ?? "")
    .replace(/^https?:\/\//, "")
    .replace(/\/$/, "");
}

/**
 * The customer's sites WordPress could join, a subdomain match first
 * (wp.example.pl → example.pl), each with the WordPress it's connected to
 * now (if another).
 */
export function joinChoices(list, wpUrl) {
  const wpHost = hostOf(wpUrl);
  const out = list.map((s) => {
    const pub = hostOf(s.url);
    return {
      id: s.id,
      name: s.name,
      url: siteHost(s.url),
      match: Boolean(pub && wpHost && wpHost !== pub && wpHost.endsWith(`.${pub}`)),
      connectedTo:
        s.homeUrlKey && s.connectionStatus !== "disconnected" && s.homeUrlKey !== homeUrlKey(wpUrl)
          ? s.homeUrlKey
          : null,
    };
  });
  return [...out.filter((c) => c.match), ...out.filter((c) => !c.match)];
}

function hostOf(url) {
  try {
    return new URL(/^https?:\/\//i.test(url) ? url : `https://${url}`).hostname
      .toLowerCase()
      .replace(/^www\./, "");
  } catch {
    return null;
  }
}

/**
 * Who is asking (D139): a customer id (every site; workers, admin) or the
 * session's `scope` { customerId, siteIds } where siteIds null = every site
 * and a list = only those (a member with chosen sites).
 */
export function toScope(scope) {
  return typeof scope === "string" ? { customerId: scope, siteIds: null } : scope;
}

/** May this scope see the site? */
export function scopeAllows(scope, siteId) {
  const { siteIds } = toScope(scope);
  return siteIds == null || siteIds.includes(siteId);
}

/** SQL condition: the customer's sites this scope may see (not archived). */
export function scopeSitesWhere(scope) {
  const { customerId, siteIds } = toScope(scope);
  return and(
    eq(sites.customerId, customerId),
    isNull(sites.archivedAt),
    siteIds == null ? undefined : siteIds.length ? inArray(sites.id, siteIds) : sql`false`,
  );
}

export async function listCustomerSites(scope, db = getDb()) {
  return db.select().from(sites).where(scopeSitesWhere(scope)).orderBy(asc(sites.createdAt));
}

/** A site of this customer (not archived) the scope may see, or null. */
export async function getCustomerSite(scope, siteId, db = getDb()) {
  if (!/^[0-9a-f-]{36}$/.test(String(siteId))) return null;
  const [site] = await db
    .select()
    .from(sites)
    .where(and(eq(sites.id, siteId), scopeSitesWhere(scope)));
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

// `sites.url` as a home URL key, in SQL (createSite stores it clean:
// scheme, host with a non-default port, path without a trailing slash).
const urlKeySql = sql`lower(regexp_replace(regexp_replace(${sites.url}, '^https?://(www\\.)?', '', 'i'), '/+$', ''))`;

/**
 * Non-archived sites holding this address key: as their WordPress address
 * (`home_url_key`) or, once connected, as their public one (`url`, D137).
 * A site never connected doesn't hold its typed URL. `exceptSiteId`
 * leaves one site out.
 */
async function sitesHoldingKey(key, { exceptSiteId = null } = {}, db = getDb()) {
  if (!key) return [];
  const rows = await db
    .select({ id: sites.id, customerId: sites.customerId, url: sites.url })
    .from(sites)
    .where(
      and(
        isNull(sites.archivedAt),
        or(eq(sites.homeUrlKey, key), and(isNotNull(sites.homeUrlKey), sql`${urlKeySql} = ${key}`)),
        exceptSiteId ? ne(sites.id, exceptSiteId) : undefined,
      ),
    );
  return rows;
}

/**
 * A non-archived site of another customer that holds this address (its
 * WordPress or, once connected, its public one; any connection status), or
 * null. Such a URL can't be connected (D43): Adam checks who really owns it
 * and archives the old row in /admin.
 */
export async function findOtherCustomerSiteByKey(key, customerId, db = getDb()) {
  const rows = await sitesHoldingKey(key, {}, db);
  const row = rows.find((r) => r.customerId !== customerId);
  return row ? { id: row.id, customerId: row.customerId } : null;
}

export class SiteAddressError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}

/**
 * Ustawienia → "WordPress pod innym adresem" (D137): change the public
 * address of a connected site. WordPress's address changes only by
 * reconnecting. Refused: an invalid or IP address (`invalid_url`), one
 * another customer's site holds (`url_taken`), or one of the customer's
 * other sites (`url_own`). Returns `{ site, changed }`; a change queues the
 * headless check (`onChanged`).
 */
export async function setPublicUrl(
  { customerId, siteId, url, userId, allowIpHost = getConfig().allowPrivateSiteUrls, onChanged },
  db = getDb(),
) {
  const parsed = parseSiteUrl(url);
  if (!parsed || (!allowIpHost && isIpHost(parsed)) || parsed.search || parsed.hash) {
    throw new SiteAddressError("invalid_url");
  }
  const cleanUrl = `${parsed.protocol}//${parsed.host}${parsed.pathname.replace(/\/+$/, "")}`;
  const key = homeUrlKey(cleanUrl);
  const result = await db.transaction(async (tx) => {
    const [site] = await tx
      .select()
      .from(sites)
      .where(and(eq(sites.id, siteId), eq(sites.customerId, customerId), isNull(sites.archivedAt)))
      .for("update");
    if (!site) throw new SiteAddressError("not_found");
    if (!site.homeUrlKey) throw new SiteAddressError("not_connected");
    if (site.url === cleanUrl) return { site, changed: false };
    // Same lock as the connect exchange, so a connect can't take it meanwhile.
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`connect:${key}`}))`);
    const holders = await sitesHoldingKey(key, { exceptSiteId: site.id }, tx);
    if (holders.some((h) => h.customerId !== customerId)) throw new SiteAddressError("url_taken");
    if (holders.length) throw new SiteAddressError("url_own");
    const [updated] = await tx
      .update(sites)
      .set({ url: cleanUrl, headlessCheck: null, headlessCheckedAt: null })
      .where(eq(sites.id, site.id))
      .returning();
    await tx.insert(auditLog).values({
      actorKind: "user",
      actorUserId: userId ?? null,
      customerId,
      siteId: site.id,
      action: "site.public_url_changed",
      data: { before: site.url, after: cleanUrl, home_url_key: site.homeUrlKey },
    });
    return { site: updated, changed: true };
  });
  if (result.changed && onChanged) await onChanged(result.site);
  return result;
}

/**
 * Ustawienia → "Adres artykułów" (D156): the folder the frontend serves
 * posts under (`czytelnia`; empty: the same path as in WordPress). The
 * trailing slash follows the stored or detected template. Returns
 * `{ site, changed }`; throws SiteAddressError `invalid_folder`.
 */
export async function setPostsFolder({ customerId, siteId, folder, userId }, db = getDb()) {
  return db.transaction(async (tx) => {
    const [site] = await tx
      .select()
      .from(sites)
      .where(and(eq(sites.id, siteId), eq(sites.customerId, customerId), isNull(sites.archivedAt)))
      .for("update");
    if (!site) throw new SiteAddressError("not_found");
    const known = site.postsPath || site.headlessCheck?.postsPathDetected?.postsPath;
    const next = postsPathFor(folder, { slash: postsSlash(known) });
    if (next == null) throw new SiteAddressError("invalid_folder");
    if (site.postsPath === next) return { site, changed: false };
    const [updated] = await tx
      .update(sites)
      .set({ postsPath: next })
      .where(eq(sites.id, site.id))
      .returning();
    await tx.insert(auditLog).values({
      actorKind: "user",
      actorUserId: userId ?? null,
      customerId,
      siteId: site.id,
      action: "site.posts_path_changed",
      data: { before: site.postsPath, after: next },
    });
    return { site: updated, changed: true };
  });
}

/**
 * Archive a site inside the caller's transaction (row already locked):
 * revoke its key, mark it archived and disconnected, close its
 * `site_offline` incident and write the audit row. Its data stays.
 */
export async function archiveSiteInTx(tx, site, { actorKind, actorUserId = null, action, data }) {
  await tx
    .update(siteCredentials)
    .set({ revokedAt: new Date() })
    .where(and(eq(siteCredentials.siteId, site.id), isNull(siteCredentials.revokedAt)));
  await tx
    .update(sites)
    .set({ status: "archived", connectionStatus: "disconnected", archivedAt: new Date() })
    .where(eq(sites.id, site.id));
  await resolveSiteOffline(tx, site.id);
  await tx.insert(auditLog).values({
    actorKind,
    actorUserId,
    customerId: site.customerId,
    siteId: site.id,
    action,
    data: { before: { status: site.status, connection_status: site.connectionStatus }, ...data },
  });
}

/**
 * Admin "Archiwizuj stronę" (D43): frees the URL for its real owner after
 * Adam has checked who that is. Returns the site as it was, or null when it
 * doesn't exist or is already archived.
 */
export async function archiveSite({ siteId, adminUserId, reason = null }, db = getDb()) {
  return db.transaction(async (tx) => {
    const [site] = await tx.select().from(sites).where(eq(sites.id, siteId)).for("update");
    if (!site || site.archivedAt) return null;
    await archiveSiteInTx(tx, site, {
      actorKind: "admin",
      actorUserId: adminUserId,
      action: "site.archived",
      data: { reason, home_url_key: site.homeUrlKey },
    });
    return site;
  });
}

/** Non-archived sites of all customers, for /admin. */
export async function listSitesForAdmin(db = getDb()) {
  const rows = await db.execute(sql`
    SELECT s.id, s.url, s.home_url_key, s.name, s.connection_status, s.last_checkin_at,
           s.created_at, c.name AS customer_name, u.email AS owner_email,
           (SELECT max(r.created_at) FROM plan_limit_resets r WHERE r.site_id = s.id)
             AS last_limit_reset_at
    FROM sites s
    JOIN customers c ON c.id = s.customer_id
    LEFT JOIN customer_members m ON m.customer_id = c.id AND m.role = 'owner'
    LEFT JOIN auth_users u ON u.id = m.user_id
    WHERE s.archived_at IS NULL
    ORDER BY coalesce(s.home_url_key, s.url), s.created_at
  `);
  return rows.rows;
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
    await resolveSiteOffline(tx, siteId);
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

/** The newest published WordPress post (`{ slug, permalink }`), for address previews (D156). */
export async function newestPost(siteId, db = getDb()) {
  const [p] = await db
    .select({ slug: wpPosts.slug, permalink: wpPosts.permalink })
    .from(wpPosts)
    .where(
      and(
        eq(wpPosts.siteId, siteId),
        eq(wpPosts.postType, "post"),
        eq(wpPosts.wpStatus, "publish"),
        isNull(wpPosts.removedAt),
        isNotNull(wpPosts.slug),
      ),
    )
    .orderBy(desc(wpPosts.modifiedGmt))
    .limit(1);
  return p ?? null;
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
