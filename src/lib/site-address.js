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
// where they are used: the same path on the public domain, or for posts
// the site's article folder (`sites.posts_path`, D156: `/czytelnia/{slug}`).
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
 * `https://example.pl/porady/x/`). A post (`type` "post", the default) on a
 * site with an article folder takes it instead (`https://example.pl/czytelnia/x`);
 * a WordPress page keeps its path. URLs elsewhere, and every URL of a site
 * that isn't headless, come back unchanged.
 */
export function toPublicUrl(site, url, { type = "post" } = {}) {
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
  if (type === "post" && site.postsPath) {
    const slug = path.split("/").filter(Boolean).pop();
    if (slug) path = site.postsPath.replace("{slug}", slug);
  }
  return `${base}${path}${u.search}${u.hash}`;
}

// ---------------------------------------------------------------------------
// The article folder (D156)

/**
 * A post's address pattern for previews (`https://example.pl/czytelnia/{slug}`):
 * the article folder on a headless site that has one, else the public
 * address followed by the slug.
 */
export function postUrlPattern(site) {
  const base = String(site?.url ?? "").replace(/\/+$/, "");
  return isHeadless(site) && site.postsPath ? `${base}${site.postsPath}` : `${base}/{slug}`;
}

/** Folder names: letters, digits, `-`, `_`, `.`, `%`, nested with `/`. */
const FOLDER_RE = /^[\p{L}\p{N}._%-]+(?:\/[\p{L}\p{N}._%-]+)*$/u;

/**
 * The template stored in `sites.posts_path` for a folder the customer
 * typed (`czytelnia`, `/blog/wpisy/`): `/czytelnia/{slug}`, with a trailing
 * slash when `slash`. Empty folder: '' (same path as in WordPress). Null:
 * not a valid folder.
 */
export function postsPathFor(folder, { slash = false } = {}) {
  const f = String(folder ?? "")
    .trim()
    .replace(/^\/+|\/+$/g, "");
  if (!f) return "";
  if (f.length > 200 || !FOLDER_RE.test(f) || f.split("/").some((x) => x === "." || x === "..")) {
    return null;
  }
  return `/${f}/{slug}${slash ? "/" : ""}`;
}

/** The folder part of a stored template (`/czytelnia/{slug}` → `czytelnia`), '' for none. */
export function postsFolder(postsPath) {
  return String(postsPath ?? "")
    .replace(/\{slug\}\/?$/, "")
    .replace(/^\/+|\/+$/g, "");
}

/** Does the template end with a slash (`/czytelnia/{slug}/`)? */
export const postsSlash = (postsPath) => /\{slug\}\/$/.test(String(postsPath ?? ""));

/**
 * The template a public URL of a post with `slug` shows
 * (`https://example.pl/czytelnia/x/` → `/czytelnia/{slug}/`), relative to
 * the public address's own path. Null when the URL doesn't end in the slug
 * or lies outside the public address.
 */
export function templateFromUrl(site, url, slug) {
  const u = parseSiteUrl(url);
  const pub = parseSiteUrl(site?.url);
  if (!u || !pub || hostKey(u) !== hostKey(pub)) return null;
  const pubPath = pub.pathname.replace(/\/+$/, "");
  let path = u.pathname;
  if (pubPath) {
    if (path !== pubPath && !path.startsWith(`${pubPath}/`)) return null;
    path = path.slice(pubPath.length) || "/";
  }
  const parts = path.split("/");
  const slash = parts.at(-1) === "";
  if (slash) parts.pop();
  const last = parts.pop();
  if (!last || decodeSafe(last).toLowerCase() !== decodeSafe(String(slug)).toLowerCase())
    return null;
  return `${parts.join("/")}/{slug}${slash ? "/" : ""}`;
}

function decodeSafe(s) {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}
