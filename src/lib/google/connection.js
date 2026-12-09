// "Połącz z Google" (D170, D171): one Google connection per site.
//
//   callback   the route exchanges the code (the customer waits), stores
//              the refresh token encrypted, status `locating`, and queues
//              `google-connect`.
//   locate     sites.list → the site's property (src/lib/google/match.js).
//              Found: `connected`, data import queued (gsc-sync). None: the
//              app verifies the site itself:
//   verify     getToken (META) → plugin command `set_site_verification`
//              (the plugin prints the tag in <head>) → ack → we check the
//              tag is on the home page (caches can hide it) → Google
//              verifies → sites.add. Data starts from that day: Google only
//              collects data once a property exists (D170).
//   revoke     disconnect: data deleted at once, the token revoked in a job
//              (unless another site uses the same Google account: revoking
//              ends Google's whole grant), then wiped.
// Every Google call is an `api_calls` row (src/lib/google/client.js).
import { and, eq, ne, sql } from "drizzle-orm";
import { getDb } from "../../db/index.js";
import {
  googleConnections,
  gscLists,
  gscWeeks,
  outboxCommands,
  sites,
} from "../../db/schema/index.js";
import { decryptSecret, encryptSecret } from "../plugin/secrets.js";
import { enqueueCommand } from "../plugin/outbox.js";
import { requestWakeup } from "../plugin/nudge.js";
import { fetchSiteUrl } from "../crawl/site.js";
import { hasSiteAuth, siteAuth } from "../site-auth.js";
import { isHeadless } from "../site-address.js";
import { versionAtLeast } from "../plugin/releases.js";
import { sendJob } from "../../jobs/producer.js";
import { QUEUES } from "../../jobs/queues.js";
import { logEvent } from "../events.js";
import {
  GoogleError,
  addProperty,
  listProperties,
  refreshAccess,
  revokeToken,
  verificationToken,
  verifySite,
} from "./client.js";
import { hasVerificationTag, pickProperty, verifyIdentifier } from "./match.js";

// Statuses in which the connection holds a token we may use.
export const LIVE_STATUSES = ["locating", "verifying", "connected"];

export class ConnectError extends Error {
  constructor(code, { retry = false } = {}) {
    super(code);
    this.code = code;
    this.permanent = !retry;
  }
}

/** The site's connection row, or null. */
export async function getConnection(siteId, db = getDb()) {
  const [row] = await db
    .select()
    .from(googleConnections)
    .where(eq(googleConnections.siteId, siteId));
  return row ?? null;
}

const meta = (conn, extra = {}) => ({ customerId: conn.customerId, siteId: conn.siteId, ...extra });

/**
 * A fresh access token for the connection. Google refusing the refresh
 * token (revoked, or the 7-day limit while the app is in Testing) puts the
 * connection in `reconnect`.
 */
export async function accessToken(conn, { pgbossJobId, db = getDb(), opts } = {}) {
  if (!conn.refreshCiphertext) throw new ConnectError("no_token");
  const refresh = decryptSecret(conn.refreshCiphertext, conn.refreshKeyId);
  try {
    return await refreshAccess(refresh, meta(conn, { pgbossJobId }), opts);
  } catch (err) {
    if (err instanceof GoogleError && err.reconnect) {
      await db
        .update(googleConnections)
        .set({ status: "reconnect", error: err.code ?? "invalid_grant" })
        .where(eq(googleConnections.id, conn.id));
      await logEvent(db, { siteId: conn.siteId, code: "google_reconnect" });
      throw new ConnectError("reconnect");
    }
    throw err;
  }
}

/**
 * After Google's consent: store the grant and start looking for the
 * property. Another Google account than before starts from scratch (its
 * data is removed).
 */
export async function saveAuthorization({ site, userId, tokens }, db = getDb()) {
  const { ciphertext, keyId } = encryptSecret(tokens.refreshToken);
  return db.transaction(async (tx) => {
    const [old] = await tx
      .select()
      .from(googleConnections)
      .where(eq(googleConnections.siteId, site.id))
      .for("update");
    const sameAccount = old && old.googleSub && old.googleSub === tokens.sub;
    const values = {
      customerId: site.customerId,
      status: "locating",
      googleSub: tokens.sub,
      googleEmail: tokens.email,
      scopes: tokens.scope,
      refreshCiphertext: ciphertext,
      refreshKeyId: keyId,
      connectedBy: userId,
      error: null,
      disconnectedAt: null,
      verifyAttempts: 0,
      ...(sameAccount
        ? {}
        : {
            property: null,
            permissionLevel: null,
            candidates: null,
            verifyUrl: null,
            verifyToken: null,
            verifyStep: null,
            verifyCommandId: null,
            addedByApp: false,
            dataThrough: null,
            syncedAt: null,
            syncError: null,
          }),
    };
    if (!sameAccount) await clearData(tx, site.id);
    if (old) {
      await tx.update(googleConnections).set(values).where(eq(googleConnections.id, old.id));
    } else {
      await tx.insert(googleConnections).values({ siteId: site.id, ...values });
    }
    await sendJob(QUEUES.GOOGLE_CONNECT, { siteId: site.id }, { singletonKey: site.id }, tx);
    return { sameAccount: Boolean(sameAccount) };
  });
}

async function clearData(tx, siteId) {
  await tx.delete(gscWeeks).where(eq(gscWeeks.siteId, siteId));
  await tx.delete(gscLists).where(eq(gscLists.siteId, siteId));
}

async function setConnected(tx, conn, { property, permissionLevel, candidates, addedByApp }) {
  if (conn.property && conn.property !== property) await clearData(tx, conn.siteId);
  await tx
    .update(googleConnections)
    .set({
      status: "connected",
      property,
      permissionLevel,
      ...(candidates ? { candidates } : {}),
      ...(addedByApp != null ? { addedByApp } : {}),
      connectedAt: new Date(),
      error: null,
      ...(conn.property !== property ? { dataThrough: null, syncedAt: null, syncError: null } : {}),
    })
    .where(eq(googleConnections.id, conn.id));
  if (conn.status !== "connected") {
    await logEvent(tx, {
      siteId: conn.siteId,
      code: "google_connected",
      params: { property, added: Boolean(addedByApp) },
    });
  }
  await sendJob(QUEUES.GSC_SYNC, { siteId: conn.siteId }, { singletonKey: conn.siteId }, tx);
}

async function fail(db, conn, code) {
  await db
    .update(googleConnections)
    .set({ status: "failed", error: code })
    .where(eq(googleConnections.id, conn.id));
}

/**
 * `google-connect` job: one step of the connection (locate, verify, revoke).
 * Throws to be retried; ConnectError with `permanent` ends it.
 */
export async function runConnectStep(siteId, { action, pgbossJobId, db = getDb(), opts } = {}) {
  const conn = await getConnection(siteId, db);
  if (!conn) return { outcome: "no_connection" };
  if (action === "revoke") return revokeStep(conn, { pgbossJobId, db, opts });
  const [site] = await db.select().from(sites).where(eq(sites.id, siteId));
  if (!site) return { outcome: "no_site" };
  if (conn.status === "locating") return locate(conn, site, { pgbossJobId, db, opts });
  if (conn.status === "verifying") return verify(conn, site, { pgbossJobId, db, opts });
  return { outcome: "nothing_to_do", status: conn.status };
}

async function locate(conn, site, { pgbossJobId, db, opts }) {
  const token = await accessToken(conn, { pgbossJobId, db, opts });
  const entries = await listProperties(token, meta(conn, { pgbossJobId }), opts);
  const { best, candidates } = pickProperty(entries, site.url);
  if (best) {
    await db.transaction((tx) =>
      setConnected(tx, conn, {
        property: best.siteUrl,
        permissionLevel: best.permissionLevel,
        candidates,
        addedByApp: false,
      }),
    );
    return { outcome: "connected", property: best.siteUrl };
  }
  // No property: the app verifies the site and adds it.
  if (hasSiteAuth(site)) {
    await fail(db, conn, "site_password");
    return { outcome: "failed", error: "site_password" };
  }
  const home = await fetchSiteUrl(site.url, {
    homeUrl: site.url,
    meta: meta(conn, { purpose: "search_console", operation: "gsc.verify_home", pgbossJobId }),
    auth: siteAuth(site),
    ...(opts?.request ? { request: opts.request } : {}),
  });
  const identifier = home.status === 200 ? verifyIdentifier(home.url) : null;
  if (!identifier) {
    await fail(db, conn, "home_unreachable");
    return { outcome: "failed", error: "home_unreachable" };
  }
  const content = await verificationToken(token, identifier, meta(conn, { pgbossJobId }), opts);
  // Headless (D137): the plugin's <head> isn't the public one; the customer
  // (or their developer) adds the tag and presses "Sprawdź".
  const pluginLive = ["connected", "stale"].includes(site.connectionStatus);
  const pluginOld = pluginLive && !versionAtLeast(site.pluginVersion, "0.1.8");
  const viaPlugin = !isHeadless(site) && pluginLive && !pluginOld;
  await db.transaction(async (tx) => {
    let commandId = null;
    if (viaPlugin) {
      const cmd = await enqueueCommand(tx, {
        siteId: site.id,
        kind: "set_site_verification",
        payload: { google: content },
      });
      commandId = cmd.id;
      await requestWakeup(site.id, "google_verification", tx);
    }
    await tx
      .update(googleConnections)
      .set({
        status: viaPlugin ? "verifying" : "failed",
        error: viaPlugin
          ? null
          : isHeadless(site)
            ? "headless"
            : pluginOld
              ? "plugin_old"
              : "no_plugin",
        candidates,
        verifyUrl: identifier,
        verifyToken: content,
        verifyStep: "sent",
        verifyCommandId: commandId,
        verifyAttempts: 0,
      })
      .where(eq(googleConnections.id, conn.id));
  });
  return { outcome: viaPlugin ? "verifying" : "manual", identifier };
}

/** Plugin acked `set_site_verification`: check the tag, then verify. */
export async function onVerificationAck(tx, siteId, cmd) {
  const [conn] = await tx
    .select()
    .from(googleConnections)
    .where(
      and(eq(googleConnections.siteId, siteId), eq(googleConnections.verifyCommandId, cmd.id)),
    );
  if (!conn || conn.status !== "verifying") return;
  await tx
    .update(googleConnections)
    .set({ verifyStep: "placed" })
    .where(eq(googleConnections.id, conn.id));
  await sendJob(QUEUES.GOOGLE_CONNECT, { siteId }, { singletonKey: siteId }, tx);
}

/** The plugin couldn't run it (an older plugin answers `unknown_kind`). */
export async function onVerificationFailed(tx, cmd, error) {
  const code = /unknown_kind/.test(String(error)) ? "plugin_old" : "plugin_failed";
  await tx
    .update(googleConnections)
    .set({ status: "failed", error: code })
    .where(
      and(
        eq(googleConnections.siteId, cmd.siteId),
        eq(googleConnections.verifyCommandId, cmd.id),
        eq(googleConnections.status, "verifying"),
      ),
    );
}

// Tag checks before giving up: the job's retries (backoff, about an hour).
export const VERIFY_TRIES = 6;

async function verify(conn, site, { pgbossJobId, db, opts }) {
  if (conn.verifyStep === "sent") return { outcome: "waiting_for_plugin" };
  const m = meta(conn, { pgbossJobId });
  if (conn.verifyStep === "placed") {
    const home = await fetchSiteUrl(conn.verifyUrl, {
      homeUrl: site.url,
      meta: { ...m, purpose: "search_console", operation: "gsc.verify_home" },
      auth: siteAuth(site),
      ...(opts?.request ? { request: opts.request } : {}),
    });
    const tries = conn.verifyAttempts + 1;
    await db
      .update(googleConnections)
      .set({ verifyAttempts: tries })
      .where(eq(googleConnections.id, conn.id));
    if (!hasVerificationTag(home.body, conn.verifyToken)) {
      if (tries >= VERIFY_TRIES) {
        await fail(db, conn, "tag_missing");
        return { outcome: "failed", error: "tag_missing" };
      }
      // Page caches often serve the old <head> for a while.
      throw new ConnectError("tag_not_visible_yet", { retry: true });
    }
    const token = await accessToken(conn, { pgbossJobId, db, opts });
    try {
      await verifySite(token, conn.verifyUrl, m, opts);
    } catch (err) {
      if (err instanceof GoogleError && err.permanent && tries < VERIFY_TRIES) {
        throw new ConnectError(`verify_refused: ${err.message}`, { retry: true });
      }
      if (err instanceof GoogleError && err.permanent) {
        await fail(db, conn, "verify_refused");
        return { outcome: "failed", error: "verify_refused" };
      }
      throw err;
    }
    await db
      .update(googleConnections)
      .set({ verifyStep: "verified" })
      .where(eq(googleConnections.id, conn.id));
    conn = { ...conn, verifyStep: "verified" };
  }
  if (conn.verifyStep === "verified") {
    const token = await accessToken(conn, { pgbossJobId, db, opts });
    await addProperty(token, conn.verifyUrl, m, opts);
    await db.transaction((tx) =>
      setConnected(tx, conn, {
        property: conn.verifyUrl,
        permissionLevel: "siteOwner",
        addedByApp: true,
      }),
    );
    return { outcome: "connected", property: conn.verifyUrl };
  }
  return { outcome: "nothing_to_do" };
}

/** The job gave up (last retry): say why on the connection. */
export async function failConnectStep(siteId, message, db = getDb()) {
  await db
    .update(googleConnections)
    .set({ status: "failed", error: String(message).slice(0, 500) })
    .where(and(eq(googleConnections.siteId, siteId), sql`status IN ('locating', 'verifying')`));
}

/**
 * "Sprawdź ponownie" after a failed verification (the customer added the
 * tag by hand, or cleared the page cache): check the tag again.
 */
export async function retryVerification(siteId, db = getDb()) {
  return db.transaction(async (tx) => {
    const [conn] = await tx
      .select()
      .from(googleConnections)
      .where(eq(googleConnections.siteId, siteId))
      .for("update");
    if (!conn?.verifyToken || !["failed", "verifying"].includes(conn.status)) return false;
    await tx
      .update(googleConnections)
      .set({ status: "verifying", verifyStep: "placed", verifyAttempts: 0, error: null })
      .where(eq(googleConnections.id, conn.id));
    await sendJob(QUEUES.GOOGLE_CONNECT, { siteId }, { singletonKey: siteId }, tx);
    return true;
  });
}

/** Another usable property picked in Połączenia → Google. */
export async function chooseProperty(siteId, siteUrl, db = getDb()) {
  return db.transaction(async (tx) => {
    const [conn] = await tx
      .select()
      .from(googleConnections)
      .where(eq(googleConnections.siteId, siteId))
      .for("update");
    const pick = (conn?.candidates ?? []).find((c) => c.siteUrl === siteUrl);
    if (!conn || conn.status !== "connected" || !pick) return false;
    if (conn.property === siteUrl) return true;
    await setConnected(tx, conn, { property: pick.siteUrl, permissionLevel: pick.permissionLevel });
    return true;
  });
}

/** Disconnect: data removed now, the token revoked by the job. */
export async function disconnect(siteId, db = getDb()) {
  return db.transaction(async (tx) => {
    const [conn] = await tx
      .select()
      .from(googleConnections)
      .where(eq(googleConnections.siteId, siteId))
      .for("update");
    if (!conn || conn.status === "disconnected") return false;
    await clearData(tx, siteId);
    await tx
      .update(googleConnections)
      .set({
        status: "disconnected",
        disconnectedAt: new Date(),
        property: null,
        permissionLevel: null,
        candidates: null,
        dataThrough: null,
        syncedAt: null,
        syncError: null,
        error: null,
      })
      .where(eq(googleConnections.id, conn.id));
    // Stop a pending verification command.
    if (conn.verifyCommandId) {
      await tx
        .update(outboxCommands)
        .set({ status: "superseded" })
        .where(
          and(eq(outboxCommands.id, conn.verifyCommandId), eq(outboxCommands.status, "pending")),
        );
    }
    await sendJob(QUEUES.GOOGLE_CONNECT, { siteId, action: "revoke" }, {}, tx);
    return true;
  });
}

async function revokeStep(conn, { pgbossJobId, db, opts }) {
  // Connected again in the meantime: that token is in use.
  if (conn.status !== "disconnected" || !conn.refreshCiphertext) return { outcome: "kept" };
  const [other] = await db
    .select({ id: googleConnections.id })
    .from(googleConnections)
    .where(
      and(
        eq(googleConnections.googleSub, conn.googleSub ?? ""),
        ne(googleConnections.id, conn.id),
        ne(googleConnections.status, "disconnected"),
      ),
    )
    .limit(1);
  if (!other) {
    const refresh = decryptSecret(conn.refreshCiphertext, conn.refreshKeyId);
    await revokeToken(refresh, meta(conn, { pgbossJobId }), opts);
  }
  await db
    .update(googleConnections)
    .set({ refreshCiphertext: null, refreshKeyId: null, scopes: null })
    .where(and(eq(googleConnections.id, conn.id), eq(googleConnections.status, "disconnected")));
  return { outcome: other ? "wiped" : "revoked" };
}
