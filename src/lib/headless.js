// Headless WordPress checks (D137). WordPress on one address (wp.example.pl),
// a separate frontend on the public one (example.pl). Two things go wrong
// that the app can see from the outside, like Google does:
// - WordPress's own address is open to Google: its pages compete with the
//   public ones as duplicates. Fine when it answers with noindex (meta tag
//   or X-Robots-Tag), redirects elsewhere, or doesn't answer at all.
// - The public page lacks what our plugin sets through Yoast or Rank Math:
//   title, meta description, JSON-LD, or its canonical and og:url still
//   name the WordPress address. A headless frontend only shows them if it
//   renders the SEO plugin's REST output (`yoast_head_json`).
// Both are warnings: publishing goes on. Pages checked: the newest published
// article (its WordPress and its public address), or the two home pages
// when nothing is published yet.
//
// Article folder (D156): while `sites.posts_path` is unset, the check also
// looks for where the frontend serves posts: the public sitemaps, then the
// public home page's links, for an address ending in the slug of a recent
// post. Found: stored as the site's folder (the customer can change it).
//
// When: once a day per headless site (maintenance queues the due ones), at
// once after the public address changes, and on "Sprawdź teraz". Each check
// is its own `site-headless-check` job; every request is an `api_calls` row
// (provider wordpress, purpose page_fetch, cost 0) through the crawler's
// guarded fetch.
import { and, desc, eq, isNotNull, isNull, lt, or } from "drizzle-orm";
import { parse } from "node-html-parser";
import { getDb } from "../db/index.js";
import { articles, sites, wpPosts } from "../db/schema/index.js";
import { fetchSiteUrl } from "./crawl/site.js";
import { siteAuth } from "./site-auth.js";
import { onSite } from "./crawl/select.js";
import { findInSitemaps, headerNoindex, readPageHead } from "./articles/indexing.js";
import { extractPage } from "./crawl/extract.js";
import { logEvent } from "./events.js";
import { isHeadless, templateFromUrl, toPublicUrl, wpHomeUrl } from "./site-address.js";
import { homeUrlKey } from "./plugin/url-key.js";
import { sendJob } from "../jobs/producer.js";
import { QUEUES } from "../jobs/queues.js";

/** Hours between automatic checks of one site. */
export const CHECK_EVERY_HOURS = 24;
/** "Sprawdź teraz": not more often than this. */
export const MANUAL_GAP_MS = 2 * 60 * 1000;
/** Sites queued per maintenance run. */
const SWEEP_LIMIT = 20;

// ---------------------------------------------------------------------------
// Pure parts

/** What the public page's head shows. */
export function readSeoHead(html, baseUrl) {
  const root = parse(String(html ?? ""), { comment: false });
  const abs = (href) => {
    if (!href) return null;
    try {
      return new URL(href, baseUrl).toString();
    } catch {
      return null;
    }
  };
  const meta = (sel) => root.querySelector(sel)?.getAttribute("content")?.trim() || null;
  const { canonical } = readPageHead(html, baseUrl);
  return {
    title: root.querySelector("title")?.text.replace(/\s+/g, " ").trim() || null,
    description: meta('meta[name="description"]'),
    canonical,
    ogUrl: abs(meta('meta[property="og:url"]')),
    jsonLd: root.querySelectorAll('script[type="application/ld+json"]').length,
  };
}

/** Problem codes from a check result, in the order the customer reads them. */
export function headlessProblems(r) {
  const out = [];
  if (r.wp?.state === "indexable") out.push("wp_indexable");
  const p = r.public;
  if (p?.state === "unreachable") out.push("public_unreachable");
  else if (p?.state === "ok") {
    if (p.noindex) out.push("public_noindex");
    if (!p.title) out.push("public_no_title");
    if (!p.description) out.push("public_no_description");
    if (p.isArticle && !p.jsonLd) out.push("public_no_schema");
    if (p.wpLinks) out.push("public_wp_address");
  }
  return out;
}

const sameSet = (a = [], b = []) =>
  a.length === b.length && [...a].sort().join() === [...b].sort().join();

// ---------------------------------------------------------------------------
// The check

/**
 * Check both addresses. `wpUrl`/`publicUrl`: the pages to read. Never throws
 * for the sites' own failures: they are the result.
 */
export async function checkHeadless({ site, wpUrl, publicUrl, isArticle, meta = {}, request }) {
  const auth = siteAuth(site); // D139: the site's .htaccess login, if any
  const opts = (homeUrl, operation) => ({
    homeUrl,
    auth,
    meta: { ...meta, purpose: "page_fetch", operation },
    ...(request ? { request } : {}),
  });
  const wpHome = `${wpHomeUrl(site)}/`;
  const pubHome = new URL(site.url).toString();

  // WordPress's address: open to Google?
  const wp = { url: wpUrl, state: null };
  try {
    const res = await fetchSiteUrl(wpUrl, opts(wpHome, "headless.wp"));
    if (res.status === "offsite" || res.status === "too_many_redirects") {
      wp.state = "redirect";
      wp.redirectedTo = res.url;
    } else if (res.status !== 200) {
      wp.state = "blocked";
      wp.httpStatus = res.status;
    } else {
      const head = readPageHead(res.body, res.url);
      const inHeader = headerNoindex(res.headers);
      wp.state = head.metaNoindex || inHeader ? "noindex" : "indexable";
      if (wp.state === "noindex") wp.source = inHeader ? "header" : "meta";
    }
  } catch (err) {
    wp.state = "blocked";
    wp.error = String(err.code ?? err.message).slice(0, 200);
  }

  // The public page: does it carry the SEO tags?
  const pub = { url: publicUrl, state: null, isArticle };
  try {
    const res = await fetchSiteUrl(publicUrl, opts(pubHome, "headless.public"));
    if (res.status !== 200) {
      pub.state = "unreachable";
      pub.httpStatus = typeof res.status === "number" ? res.status : null;
      if (typeof res.status !== "number") pub.redirectedTo = res.url;
    } else {
      pub.state = "ok";
      const head = readSeoHead(res.body, res.url);
      Object.assign(pub, head);
      pub.noindex = readPageHead(res.body, res.url).metaNoindex || headerNoindex(res.headers);
      // Canonical or og:url still on WordPress's address: Google is sent there.
      pub.wpLinks = [head.canonical, head.ogUrl].some((u) => u && onSite(u, wpHome));
    }
  } catch (err) {
    pub.state = "unreachable";
    pub.error = String(err.code ?? err.message).slice(0, 200);
  }

  const result = { wp, public: pub };
  result.problems = headlessProblems(result);
  return result;
}

/** Slugs and WordPress permalinks of the newest published posts. */
async function recentPosts(db, siteId, limit = 20) {
  const rows = await db
    .select({ slug: wpPosts.slug, permalink: wpPosts.permalink })
    .from(wpPosts)
    .where(
      and(
        eq(wpPosts.siteId, siteId),
        eq(wpPosts.postType, "post"),
        eq(wpPosts.wpStatus, "publish"),
        isNull(wpPosts.removedAt),
        isNotNull(wpPosts.slug),
        isNotNull(wpPosts.permalink),
      ),
    )
    .orderBy(desc(wpPosts.modifiedGmt))
    .limit(limit);
  return rows.filter((r) => r.slug && /^https?:\/\//i.test(r.permalink));
}

/**
 * Where the public site serves posts (D156): `{ postsPath, url }` from the
 * first public address ending in a known slug (sitemaps, then the home
 * page's links), `postsPath` '' when that is WordPress's own path; null when
 * nothing matched.
 */
export async function detectPostsPath({ site, posts, meta = {}, request }) {
  if (!posts.length) return null;
  const home = new URL(site.url).toString();
  const fetchOpts = {
    homeUrl: home,
    auth: siteAuth(site),
    meta: { ...meta, purpose: "page_fetch", operation: "headless.posts_path" },
    ...(request ? { request } : {}),
  };
  const found = (loc) => {
    for (const p of posts) {
      const tpl = templateFromUrl(site, loc, p.slug);
      if (!tpl) continue;
      // The same address WordPress's path gives: no folder needed.
      const same = toPublicUrl({ ...site, postsPath: "" }, p.permalink) === loc;
      return { postsPath: same ? "" : tpl, url: loc };
    }
    return null;
  };
  const sm = await findInSitemaps({ match: (loc) => !!found(loc), home, fetchOpts });
  if (sm.loc) return found(sm.loc);
  try {
    const res = await fetchSiteUrl(home, fetchOpts);
    if (res.status !== 200) return null;
    for (const l of extractPage(res.body, { baseUrl: res.url, isHome: true }).links) {
      const hit = found(l.url);
      if (hit) return hit;
    }
  } catch {
    // the site's own failure: nothing detected
  }
  return null;
}

/** The pages to check: the newest live article or post, or the home pages. */
async function pagesFor(db, site, posts = []) {
  const [a] = await db
    .select({ wpPermalink: articles.wpPermalink })
    .from(articles)
    .where(
      and(
        eq(articles.siteId, site.id),
        eq(articles.status, "published"),
        isNotNull(articles.wpPermalink),
      ),
    )
    .orderBy(desc(articles.updatedAt))
    .limit(1);
  if (a && /^https?:\/\//i.test(a.wpPermalink) && homeUrlKey(a.wpPermalink)) {
    const pub = toPublicUrl(site, a.wpPermalink);
    if (pub !== a.wpPermalink) return { wpUrl: a.wpPermalink, publicUrl: pub, isArticle: true };
  }
  const p = posts.find((x) => homeUrlKey(x.permalink));
  if (p) {
    const pub = toPublicUrl(site, p.permalink);
    if (pub !== p.permalink) return { wpUrl: p.permalink, publicUrl: pub, isArticle: true };
  }
  return {
    wpUrl: `${wpHomeUrl(site)}/`,
    publicUrl: new URL(site.url).toString(),
    isArticle: false,
  };
}

// ---------------------------------------------------------------------------
// Jobs and actions

/**
 * `site-headless-check` job: check one site and store the result. A site
 * that isn't headless (any more) has its old result cleared. Dziennik pracy
 * gets an entry when the problems change, and one when they're all gone.
 */
export async function runHeadlessCheck(
  siteId,
  { db = getDb(), now = () => new Date(), request, jobId = null } = {},
) {
  const [site] = await db.select().from(sites).where(eq(sites.id, siteId));
  if (!site || site.archivedAt) return { outcome: "missing" };
  if (!isHeadless(site)) {
    if (site.headlessCheck) {
      await db
        .update(sites)
        .set({ headlessCheck: null, headlessCheckedAt: null })
        .where(eq(sites.id, site.id));
    }
    return { outcome: "not_headless" };
  }
  const meta = { customerId: site.customerId, siteId: site.id, pgbossJobId: jobId };
  const posts = await recentPosts(db, site.id);
  // D156: no folder set yet: look for it first, so the check reads the right page.
  const detected =
    site.postsPath == null ? await detectPostsPath({ site, posts, meta, request }) : null;
  const checked = detected ? { ...site, postsPath: detected.postsPath } : site;
  const pages = await pagesFor(db, checked, posts);
  const result = await checkHeadless({ site: checked, ...pages, meta, request });
  if (detected) result.postsPathDetected = detected;

  return db.transaction(async (tx) => {
    const [s] = await tx.select().from(sites).where(eq(sites.id, site.id)).for("update");
    // The address changed while the check ran: its own check is queued.
    if (!s || s.url !== site.url || s.homeUrlKey !== site.homeUrlKey) return { outcome: "changed" };
    const at = now();
    const before = s.headlessCheck?.problems;
    await tx
      .update(sites)
      .set({
        headlessCheck: { ...result, checkedAt: at.toISOString() },
        headlessCheckedAt: at,
        // Never over a folder the customer set meanwhile.
        ...(detected && s.postsPath == null ? { postsPath: detected.postsPath } : {}),
      })
      .where(eq(sites.id, s.id));
    if (result.problems.length && !sameSet(before, result.problems)) {
      await logEvent(tx, {
        siteId: s.id,
        code: "headless_problem",
        params: { problems: result.problems, wpUrl: result.wp.url, url: result.public.url },
        at,
      });
    } else if (!result.problems.length && before?.length) {
      await logEvent(tx, { siteId: s.id, code: "headless_ok", params: {}, at });
    }
    return { outcome: result.problems.length ? "problem" : "ok", problems: result.problems };
  });
}

/** Maintenance step: queue the checks of headless sites not checked for a day. */
export async function queueDueHeadlessChecks({
  db = getDb(),
  now = new Date(),
  send = (siteId) => sendJob(QUEUES.SITE_HEADLESS_CHECK, { siteId }, { singletonKey: siteId }),
} = {}) {
  const due = new Date(now.getTime() - CHECK_EVERY_HOURS * 3600_000);
  const rows = await db
    .select({ id: sites.id, url: sites.url, homeUrlKey: sites.homeUrlKey })
    .from(sites)
    .where(
      and(
        isNull(sites.archivedAt),
        isNotNull(sites.homeUrlKey),
        eq(sites.connectionStatus, "connected"),
        or(isNull(sites.headlessCheckedAt), lt(sites.headlessCheckedAt, due)),
      ),
    );
  let queued = 0;
  for (const s of rows.filter(isHeadless).slice(0, SWEEP_LIMIT)) {
    await send(s.id);
    queued += 1;
  }
  return queued;
}

/**
 * "Sprawdź teraz" in Ustawienia. Returns `{ outcome }`: `queued`,
 * `not_headless` or `too_soon` (checked within the last two minutes).
 */
export async function requestHeadlessCheck(
  site,
  {
    now = new Date(),
    send = (siteId) => sendJob(QUEUES.SITE_HEADLESS_CHECK, { siteId }, { singletonKey: siteId }),
  } = {},
) {
  if (!isHeadless(site)) return { outcome: "not_headless" };
  if (site.headlessCheckedAt && now.getTime() - site.headlessCheckedAt.getTime() < MANUAL_GAP_MS) {
    return { outcome: "too_soon" };
  }
  await send(site.id);
  return { outcome: "queued" };
}
