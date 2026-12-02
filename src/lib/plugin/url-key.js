// Normalised home URL (SCHEMA.md sites.home_url_key, R14): lower-case host
// without "www.", port when not the default, plus path without trailing
// slash. Scheme is dropped, so http and https are the same site, while
// firma.pl and firma.pl/blog are different sites.

/** Parse a URL a customer or plugin gave us; adds https:// when missing. Null if invalid. */
export function parseSiteUrl(input) {
  if (typeof input !== "string") return null;
  let s = input.trim();
  if (!s || s.length > 2000) return null;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) s = `https://${s}`;
  let url;
  try {
    url = new URL(s);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  if (!url.hostname || url.username || url.password) return null;
  return url;
}

export function homeUrlKey(input) {
  const url = parseSiteUrl(input);
  if (!url) return null;
  const host = url.hostname
    .toLowerCase()
    .replace(/^www\./, "")
    .replace(/\.$/, "");
  const port = url.port ? `:${url.port}` : "";
  let path = decodeURIComponentSafe(url.pathname).replace(/\/+$/, "").toLowerCase();
  if (path === "/") path = "";
  return `${host}${port}${path}`;
}

/** Same host (ignoring "www." and case) and port. Used to validate return URLs. */
export function sameHost(a, b) {
  const ua = parseSiteUrl(a);
  const ub = parseSiteUrl(b);
  if (!ua || !ub) return false;
  const h = (u) => u.hostname.toLowerCase().replace(/^www\./, "");
  return h(ua) === h(ub) && ua.port === ub.port;
}

function decodeURIComponentSafe(s) {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}
