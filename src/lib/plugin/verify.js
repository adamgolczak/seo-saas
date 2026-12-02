// Verifying signed plugin requests and signing our answers (D15).
// Order: headers → credential → signature → revoked? → timestamp → nonce.
// Every answer after a valid signature is signed too (direction a2p-res,
// bound to the request's nonce), so the plugin can trust commands and
// `key_revoked` / `stale_timestamp` answers even if TLS were broken.
import { and, eq, sql } from "drizzle-orm";
import { getDb } from "../../db/index.js";
import { requestNonces, siteCredentials, sites } from "../../db/schema/index.js";
import { logger } from "../logger.js";
import { decryptSecret } from "./secrets.js";
import {
  parseSignedHeaders,
  sha256Hex,
  sign,
  signaturesEqual,
  signedHeaders,
  timestampFresh,
} from "./signing.js";

const log = logger.child({ mod: "plugin-auth" });

export const MAX_BODY_BYTES = 8 * 1024 * 1024;

/**
 * Check a plugin request. Returns either
 *   { ok: true, site, siteId, keyVersion, secret, nonce, body (string) }
 * or { ok: false, status, error, signer? } where `signer` (when present)
 * lets the caller sign the error answer.
 */
export async function verifyPluginRequest(request, route, { now = Date.now(), db = getDb() } = {}) {
  const length = Number(request.headers.get("content-length") ?? 0);
  if (length > MAX_BODY_BYTES) return { ok: false, status: 413, error: "too_large" };
  const h = parseSignedHeaders((name) => request.headers.get(name));
  if (!h.ok) return { ok: false, status: 401, error: h.error };

  const buf = Buffer.from(await request.arrayBuffer());
  if (buf.length > MAX_BODY_BYTES) return { ok: false, status: 413, error: "too_large" };

  const [row] = await db
    .select({ cred: siteCredentials, site: sites })
    .from(siteCredentials)
    .innerJoin(sites, eq(sites.id, siteCredentials.siteId))
    .where(
      and(eq(siteCredentials.siteId, h.siteId), eq(siteCredentials.secretVersion, h.keyVersion)),
    );
  if (!row) return { ok: false, status: 401, error: "unknown_site" };

  const secret = decryptSecret(row.cred.secretCiphertext, row.cred.encKeyId);
  const expected = sign(secret, {
    direction: "p2a",
    route,
    siteId: h.siteId,
    keyVersion: h.keyVersion,
    time: h.time,
    nonce: h.nonce,
    bodyHash: sha256Hex(buf),
  });
  if (!signaturesEqual(expected, h.signature)) {
    log.warn("bad plugin signature", { siteId: h.siteId, route });
    return { ok: false, status: 401, error: "bad_signature" };
  }
  const signer = { secret, siteId: h.siteId, keyVersion: h.keyVersion, nonce: h.nonce, route };

  if (row.cred.revokedAt || row.site.archivedAt) {
    return { ok: false, status: 401, error: "key_revoked", signer };
  }
  if (!timestampFresh(h.time, now)) {
    return { ok: false, status: 401, error: "stale_timestamp", signer };
  }
  const inserted = await db
    .insert(requestNonces)
    .values({ siteId: h.siteId, nonce: h.nonce, direction: "plugin_to_app" })
    .onConflictDoNothing()
    .returning({ nonce: requestNonces.nonce });
  if (!inserted.length) return { ok: false, status: 401, error: "replayed_nonce", signer };

  return {
    ok: true,
    site: row.site,
    siteId: h.siteId,
    keyVersion: h.keyVersion,
    secret,
    nonce: h.nonce,
    body: buf.toString("utf8"),
    signer,
  };
}

/** A signed answer: JSON or raw bytes, headers bound to the request's nonce. */
export function signedResponse(
  signer,
  { status = 200, json, bytes, contentType, now = Date.now() },
) {
  const body = bytes ?? Buffer.from(JSON.stringify(json ?? {}), "utf8");
  const headers = signedHeaders({
    secret: signer.secret,
    direction: "a2p-res",
    route: signer.route,
    siteId: signer.siteId,
    keyVersion: signer.keyVersion,
    nonce: signer.nonce,
    body,
    now,
  });
  return new Response(body, {
    status,
    headers: {
      ...headers,
      "content-type": contentType ?? "application/json; charset=utf-8",
      "cache-control": "no-store",
    },
  });
}

/** Answer for a failed verification: signed when we could check the signature. */
export function verifyFailureResponse(v) {
  const json = { error: v.error, server_time: Math.floor(Date.now() / 1000) };
  if (v.signer) return signedResponse(v.signer, { status: v.status, json });
  return Response.json(json, { status: v.status, headers: { "cache-control": "no-store" } });
}

/** Parse a verified request's JSON body; null if invalid. */
export function parseJsonBody(v) {
  if (!v.body) return {};
  try {
    const data = JSON.parse(v.body);
    return data && typeof data === "object" && !Array.isArray(data) ? data : null;
  } catch {
    return null;
  }
}

/** Maintenance: drop nonces older than the timestamp window plus margin. */
export async function pruneNonces(db = getDb()) {
  const res = await db.execute(
    sql`DELETE FROM request_nonces WHERE received_at < now() - interval '15 minutes'`,
  );
  return res.rowCount ?? 0;
}
