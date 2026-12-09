// Google APIs for "Połącz z Google" (D170): OAuth 2.0 for web server
// apps, Search Console API v3 and Site Verification API v1. Plain fetch;
// every call goes through withApiCall() (provider google, purpose
// search_console, cost 0: these APIs are free).
//
// Shapes read in Google's docs on 2026-12-09:
// - developers.google.com/identity/protocols/oauth2/web-server
// - developers.google.com/webmaster-tools/v1/ (sites, searchanalytics)
// - developers.google.com/site-verification/v1/ (getToken, insert)
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { getConfig } from "../config.js";
import { withApiCall } from "../costs.js";

export const AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
export const TOKEN_URL = "https://oauth2.googleapis.com/token";
export const REVOKE_URL = "https://oauth2.googleapis.com/revoke";
const GSC = "https://www.googleapis.com/webmasters/v3";
const SV = "https://www.googleapis.com/siteVerification/v1";

export const SCOPES = Object.freeze({
  webmasters: "https://www.googleapis.com/auth/webmasters",
  verify: "https://www.googleapis.com/auth/siteverification.verify_only",
});
// GA4 (D176, D177): read-only, asked only on "Dodaj Google Analytics".
export const GA_SCOPE = "https://www.googleapis.com/auth/analytics.readonly";
// openid + email: which Google account is connected (id_token claims).
export const REQUESTED_SCOPES = ["openid", "email", SCOPES.webmasters, SCOPES.verify];
export const GA_REQUESTED_SCOPES = ["openid", "email", GA_SCOPE];
// What "Połącz z Google" connects: Search Console (`gsc`) or GA4 (`ga`).
export const PRODUCTS = ["gsc", "ga"];

const TIMEOUT_MS = 60_000;

export class GoogleError extends Error {
  constructor(
    message,
    { code = null, status = null, permanent = false, reconnect = false, ours = false } = {},
  ) {
    super(message);
    this.code = code;
    this.status = status;
    this.permanent = permanent;
    // The refresh token no longer works: the customer must connect again.
    this.reconnect = reconnect;
    // Our Google Cloud project's fault, not the customer's access (an API
    // not enabled for our OAuth client): retry, tell the admin.
    this.ours = ours;
  }
}

export function redirectUri() {
  return `${getConfig().appUrl}/api/google/callback`;
}

/** Is the OAuth client configured? */
export function googleConfigured() {
  const { google } = getConfig();
  return Boolean(google.clientId && google.clientSecret);
}

function credentials() {
  const { google } = getConfig();
  if (!google.clientId || !google.clientSecret) {
    throw new GoogleError("GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET are not set", {
      code: "no_credentials",
      permanent: true,
    });
  }
  return google;
}

// ---------------------------------------------------------------------------
// OAuth state: a signed, short-lived value in a cookie, echoed by Google.

export const STATE_COOKIE = "seo_google_oauth";
const STATE_TTL_MS = 15 * 60_000;
const stateKey = () =>
  createHmac("sha256", getConfig().authSecret).update("google-oauth-state").digest();

/** `{ value, cookie }`: `value` goes to Google as `state`, `cookie` to the browser. */
export function newState({ siteId, userId, back = null, product = "gsc", now = Date.now() }) {
  const nonce = randomBytes(18).toString("base64url");
  const payload = { n: nonce, s: siteId, u: userId, b: back, p: product, e: now + STATE_TTL_MS };
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const sig = createHmac("sha256", stateKey()).update(body).digest("base64url");
  return { value: nonce, cookie: `${body}.${sig}` };
}

/**
 * Check the callback: the cookie is ours, not expired, for this user, and
 * its nonce equals Google's `state`. Returns `{ siteId, back, product }` or null.
 */
export function readState(cookie, state, { userId, now = Date.now() }) {
  if (typeof cookie !== "string" || typeof state !== "string") return null;
  const [body, sig] = cookie.split(".");
  if (!body || !sig) return null;
  const want = createHmac("sha256", stateKey()).update(body).digest();
  const got = Buffer.from(sig, "base64url");
  if (got.length !== want.length || !timingSafeEqual(got, want)) return null;
  let data;
  try {
    data = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
  } catch {
    return null;
  }
  if (!data || data.e < now || data.u !== userId) return null;
  const a = Buffer.from(String(data.n));
  const b = Buffer.from(state);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  return {
    siteId: data.s,
    back: data.b ?? null,
    product: PRODUCTS.includes(data.p) ? data.p : "gsc",
  };
}

/**
 * Google's consent URL. `prompt=consent` so every site gets its own refresh
 * token (Google returns one only on consent, D171).
 */
export function authUrl({ state, loginHint, product = "gsc" } = {}) {
  const { clientId } = credentials();
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri(),
    response_type: "code",
    scope: (product === "ga" ? GA_REQUESTED_SCOPES : REQUESTED_SCOPES).join(" "),
    access_type: "offline",
    include_granted_scopes: "true",
    prompt: "consent",
    state,
  });
  if (loginHint) params.set("login_hint", loginHint);
  return `${AUTH_URL}?${params}`;
}

/** The claims of an id_token received straight from Google's token endpoint. */
export function idTokenClaims(idToken) {
  try {
    const part = String(idToken).split(".")[1];
    return JSON.parse(Buffer.from(part, "base64url").toString("utf8"));
  } catch {
    return {};
  }
}

/** Which of the scopes we need were granted (granular consent may untick some). */
export function missingScopes(scope, product = "gsc") {
  const granted = new Set(
    String(scope ?? "")
      .split(/\s+/)
      .filter(Boolean),
  );
  const wanted = product === "ga" ? [GA_SCOPE] : Object.values(SCOPES);
  return wanted.filter((s) => !granted.has(s));
}

async function tokenCall(operation, form, meta, { fetchImpl = fetch, db } = {}) {
  return withApiCall(
    { provider: "google", operation, purpose: "search_console", ...meta },
    async () => {
      const res = await fetchImpl(TOKEN_URL, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams(form),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        const code = body?.error ?? `http_${res.status}`;
        throw new GoogleError(
          `${operation}: ${code}${body?.error_description ? ` (${body.error_description})` : ""}`,
          {
            code,
            status: res.status,
            permanent: res.status >= 400 && res.status < 500,
            reconnect: code === "invalid_grant" && operation === "oauth.refresh",
          },
        );
      }
      return { result: body, httpStatus: res.status };
    },
    db,
  );
}

/**
 * Code → tokens: `{ refreshToken, accessToken, expiresIn, scope, sub, email }`.
 * Runs in the callback route: the customer waits and the code is short-lived.
 */
export async function exchangeCode(code, meta, opts) {
  const { clientId, clientSecret } = credentials();
  const body = await tokenCall(
    "oauth.code",
    {
      code,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: redirectUri(),
      grant_type: "authorization_code",
    },
    meta,
    opts,
  );
  const claims = idTokenClaims(body.id_token);
  return {
    refreshToken: body.refresh_token ?? null,
    accessToken: body.access_token,
    expiresIn: body.expires_in,
    scope: body.scope ?? "",
    sub: claims.sub ?? null,
    email: claims.email ?? null,
  };
}

/** Refresh token → access token. `invalid_grant` → GoogleError.reconnect. */
export async function refreshAccess(refreshToken, meta, opts) {
  const { clientId, clientSecret } = credentials();
  const body = await tokenCall(
    "oauth.refresh",
    {
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: refreshToken,
      grant_type: "refresh_token",
    },
    meta,
    opts,
  );
  return body.access_token;
}

/** Revoke a token (Google ends the whole grant). 400 = already invalid: fine. */
export async function revokeToken(token, meta, { fetchImpl = fetch, db } = {}) {
  return withApiCall(
    { provider: "google", operation: "oauth.revoke", purpose: "search_console", ...meta },
    async () => {
      const res = await fetchImpl(`${REVOKE_URL}?${new URLSearchParams({ token })}`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!res.ok && res.status !== 400) {
        throw new GoogleError(`revoke: HTTP ${res.status}`, { status: res.status });
      }
      return { result: res.ok, httpStatus: res.status };
    },
    db,
  );
}

// ---------------------------------------------------------------------------
// API calls with an access token

/** Google API error → GoogleError (quota and server errors are retried). */
export function apiError(operation, status, body) {
  const err = body?.error ?? {};
  const reason = err.errors?.[0]?.reason ?? err.status ?? null;
  const message = err.message ?? `HTTP ${status}`;
  const quota = status === 429 || /quota|rateLimit/i.test(`${reason} ${message}`);
  // 403 "… API has not been used in project … before or it is disabled"
  // (ErrorInfo reason SERVICE_DISABLED): seen 2026-12-10 when the Data API
  // was not yet enabled in our Cloud project.
  const ours =
    status === 403 &&
    ((err.details ?? []).some((d) => d?.reason === "SERVICE_DISABLED") ||
      /has not been used in project|SERVICE_DISABLED/i.test(message));
  return new GoogleError(`${operation}: ${message}`, {
    code: ours ? "service_disabled" : (reason ?? `http_${status}`),
    status,
    permanent: status >= 400 && status < 500 && !quota && status !== 408 && !ours,
    reconnect: status === 401,
    ours,
  });
}

export async function apiCall(
  operation,
  url,
  { method = "GET", body, token, meta, fetchImpl = fetch, db },
) {
  return withApiCall(
    { provider: "google", operation, purpose: "search_console", ...meta },
    async () => {
      const res = await fetchImpl(url, {
        method,
        headers: {
          authorization: `Bearer ${token}`,
          ...(body ? { "content-type": "application/json" } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      const text = await res.text();
      let json = {};
      try {
        json = text ? JSON.parse(text) : {};
      } catch {
        // sites.add answers with an empty body
      }
      if (!res.ok) throw apiError(operation, res.status, json);
      return {
        result: json,
        httpStatus: res.status,
        usageRaw: json?.rows ? { rows: json.rows.length } : null,
      };
    },
    db,
  );
}

const sitePath = (siteUrl) => `${GSC}/sites/${encodeURIComponent(siteUrl)}`;

/** sites.list → [{ siteUrl, permissionLevel }]. */
export async function listProperties(token, meta, opts = {}) {
  const body = await apiCall("searchconsole.sites.list", `${GSC}/sites`, { token, meta, ...opts });
  return (body.siteEntry ?? []).map((e) => ({
    siteUrl: e.siteUrl,
    permissionLevel: e.permissionLevel,
  }));
}

/** sites.add: adds a (verified) URL-prefix property to the user's Search Console. */
export async function addProperty(token, siteUrl, meta, opts = {}) {
  await apiCall("searchconsole.sites.add", sitePath(siteUrl), {
    method: "PUT",
    token,
    meta,
    ...opts,
  });
}

/** searchanalytics.query → rows [{ keys, clicks, impressions, ctr, position }]. */
export async function searchAnalytics(token, siteUrl, request, meta, opts = {}) {
  const body = await apiCall(
    "searchconsole.searchanalytics.query",
    `${sitePath(siteUrl)}/searchAnalytics/query`,
    {
      method: "POST",
      body: request,
      token,
      meta,
      ...opts,
    },
  );
  return body.rows ?? [];
}

/**
 * The META token's `content` value. The docs show the tag; accept both the
 * whole `<meta … content="…">` and the bare value.
 */
export function metaContent(token) {
  const m = /content\s*=\s*["']([^"']+)["']/i.exec(String(token ?? ""));
  const value = (m ? m[1] : String(token ?? "")).trim();
  return /^[\w-]{10,200}$/.test(value) ? value : null;
}

/** webResource.getToken (META) for a URL-prefix site → the content value. */
export async function verificationToken(token, identifier, meta, opts = {}) {
  const body = await apiCall("siteverification.getToken", `${SV}/token`, {
    method: "POST",
    body: { site: { type: "SITE", identifier }, verificationMethod: "META" },
    token,
    meta,
    ...opts,
  });
  const value = metaContent(body.token);
  if (!value) {
    throw new GoogleError("siteverification.getToken: unexpected token", {
      code: "bad_token",
      permanent: true,
    });
  }
  return value;
}

/** webResource.insert (META): Google fetches the page and looks for the tag. */
export async function verifySite(token, identifier, meta, opts = {}) {
  return apiCall("siteverification.insert", `${SV}/webResource?verificationMethod=META`, {
    method: "POST",
    body: { site: { type: "SITE", identifier } },
    token,
    meta,
    ...opts,
  });
}
