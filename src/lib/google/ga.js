// Google Analytics 4 (D176 to D178, L.1): one GA4 connection per site with
// its own Google grant, so GA4 may sit in another Google account than
// Search Console (D177).
//
//   callback   the route stores the grant (scope analytics.readonly),
//              status `locating`, and queues `ga-connect`.
//   locate     account summaries → web streams; a stream fits when its
//              address is on the site's domain or its "G-…" ID is on the
//              public home page (D178). One fits (or one of several is on
//              the page): `connected`, sync queued. Several: `choose`. None:
//              `failed` (no_ga / no_property).
//   sync       `ga-sync`, right after connecting and then daily: per page
//              path of our published articles, last 28 days, the 28 before
//              and since the oldest article's publication, plus views by
//              channel and the whole site's numbers (src/lib/google/
//              analytics.js builds the reports).
//   revoke     disconnect: numbers deleted at once, the token revoked in a
//              job unless another live connection uses the same Google
//              account (src/lib/google/grants.js).
// GA4 is in every plan (plans.analytics, D179; D176 made it Pro only). A
// plan without the flag stops the sync and shows the plan lock; stored
// numbers stay.
import { and, asc, eq, isNotNull, lt, or, isNull, sql } from "drizzle-orm";
import { getDb } from "../../db/index.js";
import { articles, gaConnections, gaPageStats, sites } from "../../db/schema/index.js";
import { decryptSecret, encryptSecret } from "../plugin/secrets.js";
import { fetchSiteUrl } from "../crawl/site.js";
import { siteAuth } from "../site-auth.js";
import { toPublicUrl } from "../site-address.js";
import { planLimits } from "../limits.js";
import { sendJob } from "../../jobs/producer.js";
import { QUEUES } from "../../jobs/queues.js";
import { logEvent } from "../events.js";
import { GoogleError, refreshAccess, revokeToken } from "./client.js";
import {
  MAX_STREAM_LOOKUPS,
  batchReports,
  listGaProperties,
  listWebStreams,
  pageStats,
  pickStream,
  rankProperties,
  scanTagIds,
  siteTotals,
  syncRequests,
  urlPathKey,
} from "./analytics.js";
import { accountInUse } from "./grants.js";
import { reportSweepError } from "../incidents.js";

export class GaError extends Error {
  constructor(code, { retry = false } = {}) {
    super(code);
    this.code = code;
    this.permanent = !retry;
  }
}

const meta = (conn, extra = {}) => ({
  customerId: conn.customerId,
  siteId: conn.siteId,
  purpose: "analytics",
  ...extra,
});

/** The site's GA4 connection row, or null. */
export async function getGaConnection(siteId, db = getDb()) {
  const [row] = await db.select().from(gaConnections).where(eq(gaConnections.siteId, siteId));
  return row ?? null;
}

/** May this customer use GA4 (plans.analytics: every plan since D179)? */
export async function gaAllowed(customerId, db = getDb()) {
  return Boolean((await planLimits(customerId, db)).analytics);
}

async function gaToken(conn, { pgbossJobId, db, opts }) {
  if (!conn.refreshCiphertext) throw new GaError("no_token");
  const refresh = decryptSecret(conn.refreshCiphertext, conn.refreshKeyId);
  try {
    return await refreshAccess(refresh, meta(conn, { pgbossJobId }), opts);
  } catch (err) {
    if (err instanceof GoogleError && err.reconnect) {
      await db
        .update(gaConnections)
        .set({ status: "reconnect", error: err.code ?? "invalid_grant" })
        .where(eq(gaConnections.id, conn.id));
      await logEvent(db, { siteId: conn.siteId, code: "ga_reconnect" });
      throw new GaError("reconnect");
    }
    throw err;
  }
}

/**
 * After Google's consent: store the grant and look for the property. Another
 * Google account than before starts from scratch.
 */
export async function saveGaAuthorization({ site, userId, tokens }, db = getDb()) {
  const { ciphertext, keyId } = encryptSecret(tokens.refreshToken);
  return db.transaction(async (tx) => {
    const [old] = await tx
      .select()
      .from(gaConnections)
      .where(eq(gaConnections.siteId, site.id))
      .for("update");
    const sameAccount = Boolean(old?.googleSub && old.googleSub === tokens.sub);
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
      ...(sameAccount
        ? {}
        : {
            property: null,
            propertyName: null,
            accountName: null,
            measurementId: null,
            streamUri: null,
            candidates: null,
            pageTagIds: null,
            dataThrough: null,
            sinceDate: null,
            syncedAt: null,
            syncError: null,
            totals: null,
          }),
    };
    if (!sameAccount) await tx.delete(gaPageStats).where(eq(gaPageStats.siteId, site.id));
    if (old) {
      await tx.update(gaConnections).set(values).where(eq(gaConnections.id, old.id));
    } else {
      await tx.insert(gaConnections).values({ siteId: site.id, ...values });
    }
    await sendJob(QUEUES.GA_CONNECT, { siteId: site.id }, { singletonKey: site.id }, tx);
    return { sameAccount };
  });
}

async function setGaConnected(tx, conn, pick, candidates) {
  const changed = conn.property !== pick.property;
  if (changed && conn.property)
    await tx.delete(gaPageStats).where(eq(gaPageStats.siteId, conn.siteId));
  await tx
    .update(gaConnections)
    .set({
      status: "connected",
      property: pick.property,
      propertyName: pick.propertyName ?? null,
      accountName: pick.accountName ?? null,
      measurementId: pick.measurementId ?? null,
      streamUri: pick.defaultUri || null,
      ...(candidates ? { candidates } : {}),
      connectedAt: new Date(),
      error: null,
      ...(changed
        ? { dataThrough: null, sinceDate: null, syncedAt: null, syncError: null, totals: null }
        : {}),
    })
    .where(eq(gaConnections.id, conn.id));
  if (conn.status !== "connected") {
    await logEvent(tx, {
      siteId: conn.siteId,
      code: "ga_connected",
      params: { property: pick.propertyName ?? pick.property },
    });
  }
  await sendJob(QUEUES.GA_SYNC, { siteId: conn.siteId }, { singletonKey: conn.siteId }, tx);
}

/** `ga-connect` job: locate the property, or revoke after a disconnect. */
export async function runGaConnectStep(siteId, { action, pgbossJobId, db = getDb(), opts } = {}) {
  const conn = await getGaConnection(siteId, db);
  if (!conn) return { outcome: "no_connection" };
  if (action === "revoke") return revokeGa(conn, { pgbossJobId, db, opts });
  if (conn.status !== "locating") return { outcome: "nothing_to_do", status: conn.status };
  const [site] = await db.select().from(sites).where(eq(sites.id, siteId));
  if (!site) return { outcome: "no_site" };
  try {
    return await locateGa(conn, site, { pgbossJobId, db, opts });
  } catch (err) {
    if (err instanceof GoogleError && err.ours)
      await reportSweepError("ga-connect", { siteId, err }, db);
    throw err;
  }
}

/** "G-…" IDs on the public home page; none when it can't be read. */
async function pageTags(conn, site, { pgbossJobId, opts }) {
  try {
    const home = await fetchSiteUrl(site.url, {
      homeUrl: site.url,
      meta: meta(conn, { operation: "ga.home_tags", pgbossJobId }),
      auth: siteAuth(site),
      ...(opts?.request ? { request: opts.request } : {}),
    });
    return home.status === 200 ? scanTagIds(home.body) : [];
  } catch {
    return [];
  }
}

async function locateGa(conn, site, { pgbossJobId, db, opts }) {
  const token = await gaToken(conn, { pgbossJobId, db, opts });
  const m = meta(conn, { pgbossJobId });
  const properties = await listGaProperties(token, m, opts);
  const tagIds = await pageTags(conn, site, { pgbossJobId, opts });
  const streams = [];
  for (const p of rankProperties(properties, site.url).slice(0, MAX_STREAM_LOOKUPS)) {
    for (const s of await listWebStreams(token, p.property, m, opts)) streams.push({ ...p, ...s });
  }
  const { best, candidates } = pickStream(streams, site.url, tagIds);
  if (best) {
    await db.transaction(async (tx) => {
      await tx
        .update(gaConnections)
        .set({ pageTagIds: tagIds })
        .where(eq(gaConnections.id, conn.id));
      await setGaConnected(tx, conn, best, candidates);
    });
    return { outcome: "connected", property: best.property };
  }
  const status = candidates.length ? "choose" : "failed";
  const error = candidates.length ? null : properties.length ? "no_property" : "no_ga";
  await db
    .update(gaConnections)
    .set({ status, error, candidates, pageTagIds: tagIds })
    .where(eq(gaConnections.id, conn.id));
  return { outcome: status, error, candidates: candidates.length };
}

/** The job gave up: say why on the connection. */
export async function failGaStep(siteId, message, db = getDb()) {
  await db
    .update(gaConnections)
    .set({ status: "failed", error: String(message).slice(0, 500) })
    .where(and(eq(gaConnections.siteId, siteId), eq(gaConnections.status, "locating")));
}

/** The customer picked a property (`property|measurementId`) in Połączenia → Google. */
export async function chooseGaProperty(siteId, key, db = getDb()) {
  return db.transaction(async (tx) => {
    const [conn] = await tx
      .select()
      .from(gaConnections)
      .where(eq(gaConnections.siteId, siteId))
      .for("update");
    if (!conn || !["choose", "connected"].includes(conn.status)) return false;
    const pick = (conn.candidates ?? []).find((c) => `${c.property}|${c.measurementId}` === key);
    if (!pick) return false;
    if (conn.status === "connected" && conn.property === pick.property) return true;
    await setGaConnected(tx, conn, pick, null);
    return true;
  });
}

/** "Szukaj ponownie": look for the property again (after a failed search). */
export async function relocateGa(siteId, db = getDb()) {
  return db.transaction(async (tx) => {
    const [conn] = await tx
      .select()
      .from(gaConnections)
      .where(eq(gaConnections.siteId, siteId))
      .for("update");
    if (!conn?.refreshCiphertext || !["failed", "choose"].includes(conn.status)) return false;
    await tx
      .update(gaConnections)
      .set({ status: "locating", error: null })
      .where(eq(gaConnections.id, conn.id));
    await sendJob(QUEUES.GA_CONNECT, { siteId }, { singletonKey: siteId }, tx);
    return true;
  });
}

/** Disconnect GA4: numbers removed now, the token revoked by the job. */
export async function disconnectGa(siteId, db = getDb()) {
  return db.transaction(async (tx) => {
    const [conn] = await tx
      .select()
      .from(gaConnections)
      .where(eq(gaConnections.siteId, siteId))
      .for("update");
    if (!conn || conn.status === "disconnected") return false;
    await tx.delete(gaPageStats).where(eq(gaPageStats.siteId, siteId));
    await tx
      .update(gaConnections)
      .set({
        status: "disconnected",
        disconnectedAt: new Date(),
        property: null,
        propertyName: null,
        accountName: null,
        measurementId: null,
        streamUri: null,
        candidates: null,
        dataThrough: null,
        sinceDate: null,
        syncedAt: null,
        syncError: null,
        totals: null,
        error: null,
      })
      .where(eq(gaConnections.id, conn.id));
    await sendJob(QUEUES.GA_CONNECT, { siteId, action: "revoke" }, {}, tx);
    return true;
  });
}

async function revokeGa(conn, { pgbossJobId, db, opts }) {
  if (conn.status !== "disconnected" || !conn.refreshCiphertext) return { outcome: "kept" };
  const other = await accountInUse(db, conn.googleSub, { table: "ga", id: conn.id });
  if (!other) {
    const refresh = decryptSecret(conn.refreshCiphertext, conn.refreshKeyId);
    await revokeToken(refresh, meta(conn, { pgbossJobId }), opts);
  }
  await db
    .update(gaConnections)
    .set({ refreshCiphertext: null, refreshKeyId: null, scopes: null })
    .where(and(eq(gaConnections.id, conn.id), eq(gaConnections.status, "disconnected")));
  return { outcome: other ? "wiped" : "revoked" };
}

// ---------------------------------------------------------------------------
// Sync

const SYNC_EVERY_MS = 20 * 3600_000;
const SWEEP_LIMIT = 100;

/**
 * Our published articles with a public address: [{ id, pathKey }], and the
 * first publication day (the "since" period starts there).
 */
export async function articlePaths(site, db = getDb()) {
  const rows = await db
    .select({ id: articles.id, wpPermalink: articles.wpPermalink, publishAt: articles.publishAt })
    .from(articles)
    .where(
      and(
        eq(articles.siteId, site.id),
        eq(articles.status, "published"),
        isNotNull(articles.wpPermalink),
      ),
    )
    .orderBy(asc(articles.publishAt));
  const out = [];
  for (const r of rows) {
    const key = urlPathKey(toPublicUrl(site, r.wpPermalink));
    if (key && key !== "/") out.push({ id: r.id, pathKey: key });
  }
  const first = rows[0]?.publishAt ? new Date(rows[0].publishAt) : null;
  // A day early: the property's time zone may be behind ours.
  const sinceDate = first
    ? new Date(first.getTime() - 86_400_000).toISOString().slice(0, 10)
    : null;
  return { paths: out, sinceDate };
}

/** `ga-sync` job for one site: two batchRunReports calls. */
export async function syncGa(siteId, { pgbossJobId, db = getDb(), now = new Date(), opts } = {}) {
  const conn = await getGaConnection(siteId, db);
  if (!conn || conn.status !== "connected" || !conn.property) return { outcome: "not_connected" };
  if (!(await gaAllowed(conn.customerId, db))) {
    // A plan without GA4: no sync, the stored numbers stay; the sweep looks
    // again tomorrow.
    await db.update(gaConnections).set({ syncedAt: now }).where(eq(gaConnections.id, conn.id));
    return { outcome: "not_on_plan" };
  }
  const [site] = await db.select().from(sites).where(eq(sites.id, siteId));
  if (!site) return { outcome: "no_site" };
  const token = await gaToken(conn, { pgbossJobId, db, opts });
  const m = meta(conn, { pgbossJobId });

  const { paths, sinceDate } = await articlePaths(site, db);
  // "since" can't start in the future of "yesterday"; a first article
  // published today has no full day yet.
  const yesterday = new Date(now.getTime() - 86_400_000).toISOString().slice(0, 10);
  const since = sinceDate && sinceDate <= yesterday ? sinceDate : null;
  const plan = syncRequests(since);
  let pageReports, siteReports;
  try {
    pageReports = await batchReports(
      token,
      conn.property,
      plan.pages.map((r) => r.request),
      m,
      opts,
    );
    siteReports = await batchReports(
      token,
      conn.property,
      plan.site.map((r) => r.request),
      m,
      opts,
    );
  } catch (err) {
    // An API not enabled in our Cloud project: our setup, not the
    // customer's access. Keep the connection, tell the admin (an incident
    // after a few), let the job retry.
    if (err instanceof GoogleError && err.ours) {
      await reportSweepError("ga-sync", { siteId, err }, db);
      throw err;
    }
    // No access any more (the customer lost the role, the property was
    // deleted): look for the property again.
    if (err instanceof GoogleError && err.status === 403) {
      await db
        .update(gaConnections)
        .set({ status: "failed", error: "no_access" })
        .where(eq(gaConnections.id, conn.id));
      return { outcome: "no_access" };
    }
    throw err;
  }

  const wanted = new Set(paths.map((p) => p.pathKey));
  const report = (list, reports, kind, period) => {
    const i = list.findIndex((r) => r.kind === kind && r.period === period);
    return i < 0 ? null : reports[i];
  };
  const rows = [];
  for (const period of ["last28", "prev28", "since"]) {
    const pages = report(plan.pages, pageReports, "pages", period);
    if (!pages) continue;
    const channels = report(plan.pages, pageReports, "channels", period);
    for (const [pagePath, s] of pageStats(pages, channels, wanted)) {
      rows.push({ siteId, pagePath, period, ...s, fetchedAt: now });
    }
  }
  const totals = {};
  for (const period of ["last28", "prev28", "since"]) {
    const r = report(plan.site, siteReports, "site", period);
    totals[period] = r ? siteTotals(r) : null;
  }

  await db.transaction(async (tx) => {
    await tx.delete(gaPageStats).where(eq(gaPageStats.siteId, siteId));
    if (rows.length) await tx.insert(gaPageStats).values(rows);
    await tx
      .update(gaConnections)
      .set({
        totals,
        sinceDate: since,
        dataThrough: yesterday,
        syncedAt: now,
        syncError: null,
      })
      .where(eq(gaConnections.id, conn.id));
  });
  return { outcome: "synced", pages: rows.length, articles: paths.length };
}

/** The sync job gave up: keep the reason (shown in Połączenia → Google). */
export async function failGaSync(siteId, message, db = getDb()) {
  await db
    .update(gaConnections)
    .set({ syncError: String(message).slice(0, 500), syncedAt: new Date() })
    .where(eq(gaConnections.siteId, siteId));
}

/** Maintenance sweep: connected sites not synced for 20 hours; stuck searches. */
export async function queueDueGaWork({
  db = getDb(),
  now = new Date(),
  send = (queue, siteId) => sendJob(queue, { siteId }, { singletonKey: siteId }),
} = {}) {
  const due = new Date(now.getTime() - SYNC_EVERY_MS);
  const rows = await db
    .select({ siteId: gaConnections.siteId, status: gaConnections.status })
    .from(gaConnections)
    .where(
      or(
        and(
          eq(gaConnections.status, "connected"),
          or(isNull(gaConnections.syncedAt), lt(gaConnections.syncedAt, due)),
        ),
        and(eq(gaConnections.status, "locating"), lt(gaConnections.updatedAt, due)),
      ),
    )
    .orderBy(sql`${gaConnections.syncedAt} NULLS FIRST`)
    .limit(SWEEP_LIMIT);
  for (const r of rows) {
    await send(r.status === "connected" ? QUEUES.GA_SYNC : QUEUES.GA_CONNECT, r.siteId);
  }
  return rows.length;
}
