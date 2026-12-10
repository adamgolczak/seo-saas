// Which Search Console property belongs to a site (D170). Pure, tested in
// tests/google.test.js.
//
// Usable: a Domain property of the site's domain (best: every host and
// scheme), else a URL-prefix property at the root of the same host (with or
// without www), https before http, the site's own host first. Subfolder
// properties and parent domains are left out: they would show a part of
// the site, or other sites. Unverified entries don't count.

export const USABLE_PERMISSIONS = ["siteOwner", "siteFullUser", "siteRestrictedUser"];

const bareHost = (host) =>
  String(host ?? "")
    .toLowerCase()
    .replace(/^www\./, "")
    .replace(/\.$/, "");

function parse(url) {
  try {
    return new URL(/^https?:\/\//i.test(url) ? url : `https://${url}`);
  } catch {
    return null;
  }
}

/** Score of one property for the site, or 0 when it doesn't fit. */
export function propertyScore(entry, siteUrl) {
  if (!entry || !USABLE_PERMISSIONS.includes(entry.permissionLevel)) return 0;
  const site = parse(siteUrl);
  if (!site) return 0;
  const domain = bareHost(site.hostname);
  const p = String(entry.siteUrl ?? "");
  if (p.toLowerCase().startsWith("sc-domain:")) {
    return bareHost(p.slice("sc-domain:".length)) === domain ? 100 : 0;
  }
  const u = parse(p);
  if (!u || !/^https?:\/\/[^/]+\/$/i.test(p) || u.port || bareHost(u.hostname) !== domain) return 0;
  let score = 50;
  if (u.protocol === "https:") score += 10;
  if (u.hostname.toLowerCase() === site.hostname.toLowerCase()) score += 5;
  // Owners can add users and see everything; restricted users see most.
  if (entry.permissionLevel !== "siteRestrictedUser") score += 1;
  return score;
}

/**
 * `{ best, candidates }`: the best usable property (or null) and every
 * usable one, best first, for the choice in Połączenia.
 */
export function pickProperty(entries, siteUrl) {
  const scored = (entries ?? [])
    .map((e) => ({
      siteUrl: e.siteUrl,
      permissionLevel: e.permissionLevel,
      score: propertyScore(e, siteUrl),
    }))
    .filter((e) => e.score > 0)
    .sort((a, b) => b.score - a.score || a.siteUrl.localeCompare(b.siteUrl));
  const candidates = scored.map(({ siteUrl, permissionLevel }) => ({ siteUrl, permissionLevel }));
  return { best: candidates[0] ?? null, candidates };
}

/** The URL-prefix property the app verifies and adds: the final home URL's origin + "/". */
export function verifyIdentifier(finalUrl) {
  const u = parse(finalUrl);
  if (!u) return null;
  return `${u.protocol}//${u.hostname.toLowerCase()}${u.port ? `:${u.port}` : ""}/`;
}

/** Does this HTML carry our verification tag (Google looks for exactly this)? */
export function hasVerificationTag(html, content) {
  if (!html || !content) return false;
  const re = /<meta\b[^>]*>/gi;
  for (const tag of String(html).match(re) ?? []) {
    if (!/name\s*=\s*["']google-site-verification["']/i.test(tag)) continue;
    const m = /content\s*=\s*["']([^"']*)["']/i.exec(tag);
    if (m && m[1].trim() === content) return true;
  }
  return false;
}

/** "sc-domain:example.pl" → "example.pl (cała domena)"-style parts for the UI. */
export function propertyLabel(siteUrl) {
  const p = String(siteUrl ?? "");
  if (p.toLowerCase().startsWith("sc-domain:")) return { kind: "domain", name: p.slice(10) };
  // The address without "https://", like everywhere else in the panel (F28).
  return { kind: "prefix", name: p.replace(/^https?:\/\//, "").replace(/\/$/, "") };
}
