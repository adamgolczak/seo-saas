// Optional HTTP Basic Auth in front of the whole app (SITE_BASIC_AUTH =
// "login:password"), for a test instance on a public address. Not customer
// security: it keeps bots off a dev server. Plugin and webhook routes stay
// open, they sign their own requests.

const OPEN_PREFIXES = ["/api/plugin/", "/api/webhooks/"];

/** Paths that skip the Basic Auth check (server-to-server calls). */
export function isBasicAuthExempt(pathname) {
  return OPEN_PREFIXES.some((p) => pathname.startsWith(p));
}

/**
 * True when the Authorization header carries the expected "login:password".
 * Always true when no credentials are configured.
 */
export function basicAuthOk(header, expected) {
  if (!expected) return true;
  if (!header || !header.startsWith("Basic ")) return false;
  let given;
  try {
    given = atob(header.slice(6).trim());
  } catch {
    return false;
  }
  return safeEqual(given, expected);
}

function safeEqual(a, b) {
  const x = new TextEncoder().encode(a);
  const y = new TextEncoder().encode(b);
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}
