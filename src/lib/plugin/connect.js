// Plugin connect flow (D15, SCHEMA.md connect_codes [C16]).
//
// 1. WordPress admin clicks "Połącz": the plugin sends the browser to
//    /app/connect with its home URL, a return URL, a CSRF state and a PKCE
//    challenge (base64url(sha256(verifier))).
// 2. The logged-in customer confirms; the app stores a one-time code (hash
//    only, 10 minutes) and redirects back to WordPress with code + state.
// 3. The plugin exchanges code + verifier + install ID server-to-server
//    (POST /api/plugin/v1/connect) for the site ID and a fresh secret.
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { and, eq, isNull, ne, sql } from "drizzle-orm";
import { getDb } from "../../db/index.js";
import { auditLog, connectCodes, siteCredentials, sites } from "../../db/schema/index.js";
import { getConfig } from "../config.js";
import { archiveSiteInTx, findOtherCustomerSiteByKey } from "../sites.js";
import { decryptSecret, encryptSecret, newSiteSecret } from "./secrets.js";
import { homeUrlKey, isIpHost, parseSiteUrl, sameHost } from "./url-key.js";
import { enqueueCommand } from "./outbox.js";
import { applyCheckin, resolveSiteOffline } from "./checkin.js";

export const CODE_TTL_MS = 10 * 60 * 1000;
const B64URL = /^[A-Za-z0-9_-]+$/;

export class ConnectError extends Error {
  constructor(code, status = 400) {
    super(code);
    this.code = code;
    this.status = status;
  }
}

const hashCode = (code) => createHash("sha256").update(code, "utf8").digest();

export function challengeFor(verifier) {
  return createHash("sha256").update(verifier, "utf8").digest("base64url");
}

export function validChallenge(value) {
  return typeof value === "string" && value.length === 43 && B64URL.test(value);
}

/** Step 2: a one-time code for this site. Returns the plain code (shown once, in the redirect). */
export async function createConnectCode(
  { customerId, siteId, userId, siteUrl, codeChallenge },
  db = getDb(),
) {
  if (!validChallenge(codeChallenge)) throw new ConnectError("bad_challenge");
  const code = randomBytes(32).toString("base64url");
  await db.insert(connectCodes).values({
    codeHash: hashCode(code),
    customerId,
    siteId,
    createdBy: userId,
    siteUrl,
    codeChallenge,
    expiresAt: new Date(Date.now() + CODE_TTL_MS),
  });
  return code;
}

function challengeMatches(verifier, stored) {
  if (typeof verifier !== "string" || verifier.length < 43 || verifier.length > 128) return false;
  if (!B64URL.test(verifier)) return false;
  const a = Buffer.from(challengeFor(verifier));
  const b = Buffer.from(stored);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Step 3: exchange a code for credentials. Single use; the same plugin
 * install may retry before expiry and gets the same secret (lost response).
 * `env` is what the plugin reports (home_url, versions, endpoints...).
 * A URL that another customer's site holds is refused (`url_taken`, D43).
 * Returns { siteId, secret, keyVersion }.
 */
export async function exchangeConnectCode(
  { code, verifier, installId, env, allowIpHost = getConfig().allowPrivateSiteUrls },
  db = getDb(),
) {
  if (typeof code !== "string" || !B64URL.test(code) || code.length !== 43) {
    throw new ConnectError("invalid_code");
  }
  if (typeof installId !== "string" || !/^[A-Za-z0-9_-]{16,64}$/.test(installId)) {
    throw new ConnectError("bad_install_id");
  }
  const key = homeUrlKey(env?.home_url);
  if (!key) throw new ConnectError("bad_home_url");
  if (!allowIpHost && isIpHost(env.home_url)) throw new ConnectError("ip_host");

  return db.transaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(connectCodes)
      .where(eq(connectCodes.codeHash, hashCode(code)))
      .for("update");
    if (!row || row.expiresAt <= new Date()) throw new ConnectError("invalid_code");
    if (!challengeMatches(verifier, row.codeChallenge)) throw new ConnectError("invalid_code");

    if (row.usedAt) {
      // Retry after a lost response: same install, same credential, if still active.
      if (row.pluginInstallId !== installId || !row.credentialId) {
        throw new ConnectError("invalid_code");
      }
      const [cred] = await tx
        .select()
        .from(siteCredentials)
        .where(and(eq(siteCredentials.id, row.credentialId), isNull(siteCredentials.revokedAt)));
      if (!cred) throw new ConnectError("invalid_code");
      return {
        siteId: row.siteId,
        secret: decryptSecret(cred.secretCiphertext, cred.encKeyId),
        keyVersion: cred.secretVersion,
        retried: true,
      };
    }

    // The site that asked must be the site the customer approved.
    if (homeUrlKey(row.siteUrl) !== key) throw new ConnectError("url_mismatch");

    // One exchange per URL at a time, so two customers can't both pass the
    // check below and connect the same WordPress.
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`connect:${key}`}))`);

    const [site] = await tx.select().from(sites).where(eq(sites.id, row.siteId)).for("update");
    if (!site || site.archivedAt) throw new ConnectError("site_gone");

    // D43: the code and env.home_url pass through whoever confirms, so a
    // connect proves nothing about owning the WordPress. Another customer's
    // row for this URL (any connection status) blocks it and stays untouched;
    // Adam checks who owns the site and archives the old row in /admin.
    if (await findOtherCustomerSiteByKey(key, site.customerId, tx)) {
      throw new ConnectError("url_taken", 409);
    }

    // The same customer's other rows for this URL are duplicates: archive
    // them (their data stays).
    const dupes = await tx
      .select()
      .from(sites)
      .where(
        and(
          eq(sites.homeUrlKey, key),
          eq(sites.customerId, site.customerId),
          ne(sites.id, site.id),
          isNull(sites.archivedAt),
        ),
      )
      .for("update");
    for (const dupe of dupes) {
      await archiveSiteInTx(tx, dupe, {
        actorKind: "system",
        action: "site.archived_by_reconnect",
        data: { claimed_by_site: site.id, home_url_key: key },
      });
    }

    // New credential version; revoke the old one (reconnect, D5).
    await tx
      .update(siteCredentials)
      .set({ revokedAt: new Date() })
      .where(and(eq(siteCredentials.siteId, site.id), isNull(siteCredentials.revokedAt)));
    const [{ next }] = await tx
      .select({ next: sql`COALESCE(max(secret_version), 0)::int + 1` })
      .from(siteCredentials)
      .where(eq(siteCredentials.siteId, site.id));
    const secret = newSiteSecret();
    const { ciphertext, keyId } = encryptSecret(secret);
    const [cred] = await tx
      .insert(siteCredentials)
      .values({
        siteId: site.id,
        secretVersion: next,
        secretCiphertext: ciphertext,
        encKeyId: keyId,
      })
      .returning({ id: siteCredentials.id });

    await tx
      .update(connectCodes)
      .set({ usedAt: new Date(), pluginInstallId: installId, credentialId: cred.id })
      .where(eq(connectCodes.id, row.id));

    await tx
      .update(sites)
      .set({ homeUrlKey: key, connectionStatus: "connected" })
      .where(eq(sites.id, site.id));
    await applyCheckin(tx, site.id, env);
    // A reconnect after `stale`: the old outage is over (M2 review #5).
    await resolveSiteOffline(tx, site.id);

    // First full sync of users, terms and posts.
    await enqueueCommand(tx, {
      siteId: site.id,
      kind: "sync_request",
      payload: { reason: "connect" },
    });

    await tx.insert(auditLog).values({
      actorKind: "system",
      customerId: site.customerId,
      siteId: site.id,
      action: "site.connected",
      data: {
        key_version: next,
        home_url_key: key,
        reconnect: site.connectionStatus !== "pending",
        archived_sites: dupes.map((d) => d.id),
      },
    });

    return { siteId: site.id, secret, keyVersion: next, retried: false };
  });
}

/**
 * Validate the parameters the plugin puts in the browser redirect (step 1).
 * The return URL must be on the site's own host, so a code is never sent
 * anywhere else. IP-address site URLs only where private site URLs are
 * allowed (local development). Returns { ok, siteUrl, returnUrl, state,
 * challenge } or { ok: false, error }.
 */
export function parseConnectRequest(
  params,
  { allowIpHost = getConfig().allowPrivateSiteUrls } = {},
) {
  const get = (k) => {
    const v = typeof params.get === "function" ? params.get(k) : params[k];
    return typeof v === "string" ? v : null;
  };
  const siteUrl = parseSiteUrl(get("site_url"));
  const returnUrl = parseSiteUrl(get("return_url"));
  const state = get("state");
  const challenge = get("challenge");
  if (!siteUrl || !returnUrl || !state || !challenge) return { ok: false, error: "missing" };
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(state) || !validChallenge(challenge)) {
    return { ok: false, error: "invalid" };
  }
  if (!sameHost(siteUrl.toString(), returnUrl.toString()))
    return { ok: false, error: "returnHost" };
  if (!allowIpHost && isIpHost(siteUrl)) return { ok: false, error: "ipHost" };
  return {
    ok: true,
    siteUrl: siteUrl.toString().replace(/\/$/, ""),
    returnUrl: returnUrl.toString(),
    state,
    challenge,
  };
}

/** Back to WordPress with extra query parameters (code, state or error). */
export function returnTo(returnUrl, params) {
  const u = new URL(returnUrl);
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
  return u.toString();
}
