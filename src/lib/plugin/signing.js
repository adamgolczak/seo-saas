// HMAC-SHA256 request signing between the app and the WordPress plugin
// (D15). Pure functions, no I/O; the PHP side is
// wordpress-plugin/seo-articles/includes/class-seoa-signer.php and must
// produce the same string to sign. Spec: docs/plugin-protocol.md.
//
// String to sign (lines joined with "\n"):
//   seoa-v1
//   <direction>   p2a | a2p | a2p-res | p2a-res
//   <route>       logical endpoint name the receiver knows (pull, ack, ping...)
//   <site id>
//   <key version>
//   <unix time>
//   <nonce>       the request's nonce (responses reuse it)
//   <sha256 hex of the raw body>
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

export const SIGNATURE_VERSION = "seoa-v1";
export const TIMESTAMP_WINDOW_SECONDS = 300;
export const NONCE_PATTERN = /^[A-Za-z0-9_-]{16,64}$/;
export const DIRECTIONS = ["p2a", "a2p", "a2p-res", "p2a-res"];

export const HEADERS = {
  site: "x-seoa-site",
  key: "x-seoa-key",
  time: "x-seoa-time",
  nonce: "x-seoa-nonce",
  signature: "x-seoa-signature",
};

export function sha256Hex(body) {
  return createHash("sha256")
    .update(body ?? "")
    .digest("hex");
}

export function newNonce() {
  return randomBytes(18).toString("base64url"); // 24 chars
}

export function stringToSign({ direction, route, siteId, keyVersion, time, nonce, bodyHash }) {
  if (!DIRECTIONS.includes(direction)) throw new Error(`bad direction ${direction}`);
  return [
    SIGNATURE_VERSION,
    direction,
    route,
    siteId,
    String(keyVersion),
    String(time),
    nonce,
    bodyHash,
  ].join("\n");
}

/** Hex HMAC-SHA256 of the string to sign. `secret` is the string the plugin stores. */
export function sign(secret, parts) {
  return createHmac("sha256", Buffer.from(secret, "utf8"))
    .update(stringToSign(parts), "utf8")
    .digest("hex");
}

/** Constant-time comparison of two hex signatures. */
export function signaturesEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  if (!/^[0-9a-f]{64}$/.test(a) || !/^[0-9a-f]{64}$/.test(b)) return false;
  return timingSafeEqual(Buffer.from(a, "hex"), Buffer.from(b, "hex"));
}

/**
 * Parse the signing headers of a request. Returns { ok, error?, ...fields }.
 * Errors: missing_headers, bad_headers.
 */
export function parseSignedHeaders(getHeader) {
  const siteId = getHeader(HEADERS.site);
  const key = getHeader(HEADERS.key);
  const time = getHeader(HEADERS.time);
  const nonce = getHeader(HEADERS.nonce);
  const signature = getHeader(HEADERS.signature);
  if (!siteId || !key || !time || !nonce || !signature) {
    return { ok: false, error: "missing_headers" };
  }
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
  if (
    !uuid.test(siteId) ||
    !/^[1-9][0-9]{0,8}$/.test(key) ||
    !/^[0-9]{1,12}$/.test(time) ||
    !NONCE_PATTERN.test(nonce) ||
    !/^[0-9a-f]{64}$/.test(signature)
  ) {
    return { ok: false, error: "bad_headers" };
  }
  return { ok: true, siteId, keyVersion: Number(key), time: Number(time), nonce, signature };
}

/** Is `time` (unix seconds) within the window around `now`? */
export function timestampFresh(time, now = Date.now()) {
  return Math.abs(Math.floor(now / 1000) - time) <= TIMESTAMP_WINDOW_SECONDS;
}

/** Headers for a signed request or response. */
export function signedHeaders({
  secret,
  direction,
  route,
  siteId,
  keyVersion,
  body,
  nonce,
  now = Date.now(),
}) {
  const time = Math.floor(now / 1000);
  const n = nonce ?? newNonce();
  const signature = sign(secret, {
    direction,
    route,
    siteId,
    keyVersion,
    time,
    nonce: n,
    bodyHash: sha256Hex(body),
  });
  return {
    [HEADERS.site]: siteId,
    [HEADERS.key]: String(keyVersion),
    [HEADERS.time]: String(time),
    [HEADERS.nonce]: n,
    [HEADERS.signature]: signature,
  };
}
