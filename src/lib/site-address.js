// Two addresses per site (D137, headless WordPress):
// - the public one, `sites.url`: what visitors and Google see. Crawling,
//   keyword research, internal links, article URLs and the indexing check
//   use it;
// - the WordPress one, `sites.home_url_key` (set by the plugin at connect):
//   identity checks of the plugin's requests and wake-ups only.
// Normally both are the same site. A headless site runs WordPress on, say,
// wp.example.pl while a separate frontend serves example.pl.
//
// The app stores WordPress's own permalinks (wp_posts.permalink,
// articles.wp_permalink) unchanged and turns them into public addresses
// where they are used: the same path on the public domain.
import { homeUrlKey, parseSiteUrl } from "./plugin/url-key.js";

const hostKey = (u) =>
  `${u.hostname
    .toLowerCase()
    .replace(/^www\./, "")
    .replace(/\.$/, "")}${u.port ? `:${u.port}` : ""}`;

/** The site's public address as a key (`example.pl`, `example.pl/blog`), or null. */
export const publicKey = (site) => homeUrlKey(site?.url);

/** Is WordPress on another address than the public site? Only once connected. */
export function isHeadless(site) {
  if (!site?.homeUrlKey) return false;
  return publicKey(site) !== site.homeUrlKey;
}

/** WordPress's home URL with its scheme (what the plugin reports), for links and checks. */
export function wpHomeUrl(site) {
  if (!site?.homeUrlKey) return null;
  const reported = site.wpEndpoints?.home;
  if (reported && homeUrlKey(reported) === site.homeUrlKey) return reported.replace(/\/+$/, "");
  return `https://${site.homeUrlKey}`;
}

/**
 * A WordPress URL on the public address: the part after WordPress's home
 * goes after the public address (`https://wp.example.pl/porady/x/` →
 * `https://example.pl/porady/x/`). URLs elsewhere, and every URL of a site
 * that isn't headless, come back unchanged.
 */
export function toPublicUrl(site, url) {
  if (!url || !isHeadless(site)) return url ?? null;
  const u = parseSiteUrl(url);
  const pub = parseSiteUrl(site.url);
  if (!u || !pub) return url;
  const key = site.homeUrlKey;
  const host = hostKey(u);
  if (!key.startsWith(host) || (key.length > host.length && key[host.length] !== "/")) return url;
  // WordPress in a subfolder (`wp.example.pl/cms`): drop that folder.
  const wpPath = key.slice(host.length);
  let path = u.pathname;
  if (wpPath) {
    const lower = decodeSafe(path).toLowerCase();
    if (lower !== wpPath && !lower.startsWith(`${wpPath}/`)) return url;
    // The key's path is decoded and lower-case; cut as many segments.
    const segments = wpPath.split("/").length - 1;
    path = `/${path
      .split("/")
      .slice(segments + 1)
      .join("/")}`;
  }
  const base = `${pub.protocol}//${pub.host}${pub.pathname.replace(/\/+$/, "")}`;
  return `${base}${path}${u.search}${u.hash}`;
}

function decodeSafe(s) {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}
