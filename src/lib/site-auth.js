// HTTP password protection of a customer's site (.htaccess Basic auth,
// D139). The owner or a member enters a login and password in Ustawienia;
// the password is stored AES-256-GCM encrypted (SITE_SECRET_KEYS, like the
// plugin secret) and is never shown again. Every request the app makes to
// the site's own hosts (the WordPress address and the public one) carries
// `Authorization: Basic …`; requests to any other host never do.
import { eq } from "drizzle-orm";
import { getDb } from "../db/index.js";
import { auditLog, sites } from "../db/schema/index.js";
import { decryptSecret, encryptSecret } from "./plugin/secrets.js";

export const HTTP_AUTH_MAX = 200;

export class SiteAuthError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}

const hostOf = (url) => {
  try {
    return new URL(/^https?:\/\//i.test(url) ? url : `https://${url}`).hostname
      .toLowerCase()
      .replace(/^www\./, "");
  } catch {
    return null;
  }
};

/** A profile run that stopped because the homepage asked for a password. */
export const failedOnPassword = (run) =>
  run?.status === "failed" && /returned 401\b/.test(run.error ?? "");

/** Does the site have a login set? */
export const hasSiteAuth = (site) =>
  Boolean(site?.httpAuthUser && site?.httpAuthCiphertext && site?.httpAuthKeyId);

/**
 * The site's Basic auth for outbound requests, or null: { hosts, header }.
 * `hosts`: the public address's host and WordPress's (from home_url_key),
 * without "www.". Throws only when the stored key is gone from the keyring.
 */
export function siteAuth(site) {
  if (!hasSiteAuth(site)) return null;
  const password = decryptSecret(site.httpAuthCiphertext, site.httpAuthKeyId);
  const hosts = new Set([hostOf(site.url), hostOf(site.homeUrlKey ?? "")].filter(Boolean));
  const header = `Basic ${Buffer.from(`${site.httpAuthUser}:${password}`, "utf8").toString("base64")}`;
  return { hosts, header };
}

/** `{ authorization }` when `url` is on one of the site's hosts, else {}. */
export function authHeaders(auth, url) {
  if (!auth) return {};
  const host = hostOf(url);
  return host && auth.hosts.has(host) ? { authorization: auth.header } : {};
}

/** Parse the form: trimmed login, password as typed. */
export function parseSiteAuth({ user, password }) {
  const login = String(user ?? "").trim();
  const pass = String(password ?? "");
  if (!login || !pass) throw new SiteAuthError("missing");
  // RFC 7617: the user-id can't contain a colon.
  if (login.includes(":")) throw new SiteAuthError("colon");
  if (login.length > HTTP_AUTH_MAX || pass.length > HTTP_AUTH_MAX) {
    throw new SiteAuthError("too_long");
  }
  if (/[\r\n]/.test(login) || /[\r\n]/.test(pass)) throw new SiteAuthError("missing");
  return { login, pass };
}

/** Save (or replace) the site's login. Audited without the password. */
export async function setSiteAuth({ site, userId, user, password }, { db = getDb() } = {}) {
  const { login, pass } = parseSiteAuth({ user, password });
  const { ciphertext, keyId } = encryptSecret(pass);
  await db.transaction(async (tx) => {
    await tx
      .update(sites)
      .set({ httpAuthUser: login, httpAuthCiphertext: ciphertext, httpAuthKeyId: keyId })
      .where(eq(sites.id, site.id));
    await tx.insert(auditLog).values({
      actorKind: "user",
      actorUserId: userId,
      customerId: site.customerId,
      action: "site.http_auth_set",
      data: { site: site.id, user: login },
    });
  });
}

/** Remove the site's login. */
export async function clearSiteAuth({ site, userId }, { db = getDb() } = {}) {
  await db.transaction(async (tx) => {
    await tx
      .update(sites)
      .set({ httpAuthUser: null, httpAuthCiphertext: null, httpAuthKeyId: null })
      .where(eq(sites.id, site.id));
    await tx.insert(auditLog).values({
      actorKind: "user",
      actorUserId: userId,
      customerId: site.customerId,
      action: "site.http_auth_cleared",
      data: { site: site.id },
    });
  });
}
