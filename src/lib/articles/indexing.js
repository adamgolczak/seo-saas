// Indexing check after publishing (D10, M5 step 7d): can Google find and
// index the article? Four checks on the live post, all from the outside,
// like a crawler sees it:
// - the page answers 200 (same-site redirects are followed; a redirect to
//   another page counts as a problem),
// - no noindex: `<meta name="robots|googlebot">` or an `X-Robots-Tag`
//   header with `noindex` or `none` (Google's robots meta tag docs; several
//   headers combine, the most restrictive rule wins),
// - the canonical points at the post itself. A missing canonical is fine
//   (Google picks one itself), so only a canonical to another page fails,
// - the post is in the sitemap: the `Sitemap:` lines of robots.txt, then
//   WordPress core (/wp-sitemap.xml; off while "discourage search engines"
//   is on), Yoast and Rank Math (/sitemap_index.xml), /sitemap.xml. In an
//   index the post sub-sitemaps are read newest-first (the last ones hold
//   the newest posts).
// It does not ask Google whether the page is indexed: that needs Search
// Console (a separate step after M7). Wording for the customer says "ready
// to be indexed", never "indexed".
//
// When: `index_check_due_at` is set 10 minutes after a publish or update
// ack (and when WordPress publishes the post again or changes its address).
// The `article-index-check` sweep (every 5 minutes) runs the due checks. A
// failed check is repeated after 1 h, 6 h and 24 h; the customer is told
// after two failures in a row (a sitemap cache or a page cache may lag a
// few minutes) and again when the result changes. "Sprawdź ponownie" runs
// it at once and reports the result straight away.
//
// Every request is an `api_calls` row (provider wordpress, purpose
// page_fetch, cost 0) through the crawler's guarded fetch (private
// addresses refused, redirects only on the site).
import { and, asc, desc, eq, isNotNull, lte } from "drizzle-orm";
import { parse } from "node-html-parser";
import { getDb } from "../../db/index.js";
import { articles, indexingChecks, sites } from "../../db/schema/index.js";
import { fetchSiteUrl } from "../crawl/site.js";
import { onSite, pageKey } from "../crawl/select.js";
import { articleTitle, logEvent } from "../events.js";
import { sendJob } from "../../jobs/producer.js";
import { QUEUES } from "../../jobs/queues.js";
import { toPublicUrl } from "../site-address.js";
import { siteAuth } from "../site-auth.js";

/** First check after the ack, in minutes (page caches, sitemap caches). */
export const FIRST_CHECK_MIN = 10;
/** Next check after the 1st, 2nd and 3rd failed check in a row, in minutes. */
export const RECHECK_DELAYS_MIN = [60, 360, 1440];
/** Failed checks in a row before the customer is told. */
export const REPORT_AFTER_FAILS = 2;
/** A claimed check that crashed is picked up again after this, in minutes. */
const CLAIM_MIN = 30;
/** Articles per sweep (each check is a handful of requests, 15 s timeout each). */
export const SWEEP_LIMIT = 5;
/** "Sprawdź ponownie": not more often than this. */
export const MANUAL_GAP_MS = 2 * 60 * 1000;

const SITEMAP_PATHS = ["/wp-sitemap.xml", "/sitemap_index.xml", "/sitemap.xml"];
const SITEMAP_MAX_BYTES = 5_000_000;
/** Sitemap requests per check (robots.txt included). */
const SITEMAP_FETCHES = 10;
/** Sub-sitemaps read from one index. */
const CHILDREN_PER_INDEX = 6;

// ---------------------------------------------------------------------------
// Pure parts

const NOINDEX = /(^|[\s,])(noindex|none)([\s,]|$)/i;

/**
 * `X-Robots-Tag` headers (string or list; Node joins repeated headers with
 * ", ") that keep Google out. "googlebot: noindex" applies to Google,
 * "otherbot: noindex" doesn't; rules after a user agent belong to it until
 * the next one; rules without one apply to every crawler.
 * "unavailable_after: <date>" is a rule, not a user agent.
 */
export function headerNoindex(headers = {}) {
  const raw = headers["x-robots-tag"];
  for (const value of Array.isArray(raw) ? raw : raw ? [raw] : []) {
    let agent = null;
    for (const token of String(value).split(",")) {
      let rule = token.trim();
      const m = /^([a-z0-9_-]+)\s*:\s*(.*)$/i.exec(rule);
      if (m && m[1].toLowerCase() !== "unavailable_after") {
        agent = m[1].toLowerCase();
        rule = m[2];
      }
      if (agent && agent !== "googlebot") continue;
      if (/^(noindex|none)$/i.test(rule.trim())) return true;
    }
  }
  return false;
}

/** From the page HTML: `{ metaNoindex, canonical }` (canonical absolute or null). */
export function readPageHead(html, baseUrl) {
  const root = parse(String(html ?? ""), { comment: false });
  let metaNoindex = false;
  for (const meta of root.querySelectorAll("meta[name]")) {
    const name = String(meta.getAttribute("name")).trim().toLowerCase();
    if (name !== "robots" && name !== "googlebot") continue;
    if (NOINDEX.test(String(meta.getAttribute("content") ?? ""))) metaNoindex = true;
  }
  let canonical = null;
  for (const link of root.querySelectorAll("link[rel][href]")) {
    const rel = String(link.getAttribute("rel")).toLowerCase().split(/\s+/);
    if (!rel.includes("canonical")) continue;
    try {
      canonical = new URL(link.getAttribute("href"), baseUrl).toString();
    } catch {
      canonical = null;
    }
    break;
  }
  return { metaNoindex, canonical };
}

/** Same page? Host without www, path without trailing slash, case ignored. */
export const samePage = (a, b) => {
  const ka = pageKey(a);
  return ka !== null && ka === pageKey(b);
};

/** A canonical is fine when missing or when it names the page itself. */
export const canonicalOk = (canonical, pageUrl) => !canonical || samePage(canonical, pageUrl);

/** `{ isIndex, locs }` of a sitemap, or null when the body isn't one. */
export function sitemapLocs(body) {
  const text = String(body ?? "");
  const isIndex = /<sitemapindex\b/i.test(text);
  if (!isIndex && !/<urlset\b/i.test(text)) return null;
  const locs = [
    ...text.matchAll(/<loc>\s*(?:<!\[CDATA\[)?\s*([^<\s\]]+)\s*(?:\]\]>)?\s*<\/loc>/gi),
  ].map((m) => m[1].replace(/&amp;/g, "&"));
  return { isIndex, locs };
}

/** Sitemap URLs listed in robots.txt that are on the site. */
export function sitemapsFromRobots(text, homeUrl) {
  return [...String(text ?? "").matchAll(/^\s*sitemap\s*:\s*(\S+)/gim)]
    .map((m) => m[1])
    .filter((u) => onSite(u, homeUrl));
}

/**
 * The sub-sitemaps of an index worth reading for a blog post, newest first:
 * post sitemaps (core `wp-sitemap-posts-post-N`, Yoast and Rank Math
 * `post-sitemapN`) from the last to the first; when none look like posts,
 * every sub-sitemap from the last.
 */
export function postSitemapOrder(locs) {
  const posts = locs.filter(
    (u) => /post/i.test(u) && !/page|tag|categor|author|user|taxonom|attachment|product/i.test(u),
  );
  return [...(posts.length ? posts : locs)].reverse();
}

/** What the customer is told, from a check result (in this order). */
export function problemsOf(r) {
  const out = [];
  if (r.error) out.push({ code: "unreachable" });
  else if (r.offsite) out.push({ code: "redirect", url: r.redirectedTo });
  else if (r.httpStatus !== 200) out.push({ code: "http", status: r.httpStatus });
  else if (r.redirectedTo) out.push({ code: "redirect", url: r.redirectedTo });
  if (r.hasNoindex) out.push({ code: "noindex" });
  if (r.canonicalOk === false) out.push({ code: "canonical", url: r.canonicalUrl });
  if (r.inSitemap === false) {
    out.push(r.sitemapUrl ? { code: "not_in_sitemap", url: r.sitemapUrl } : { code: "no_sitemap" });
  }
  return out;
}

/**
 * What the screens show for a published article: `{ state, problems?,
 * checkedAt? }` with state `ok`, `problem`, `pending` (a check is coming)
 * or `none` (never checked, e.g. published before step 7d). Null when the
 * article isn't live.
 */
export function indexingState(article, latest) {
  if (article.status !== "published") return null;
  const checkedAt = latest?.checkedAt ?? null;
  if (latest?.ok) return { state: "ok", checkedAt };
  if (latest && (article.indexCheckAttempts >= REPORT_AFTER_FAILS || !article.indexCheckDueAt)) {
    return { state: "problem", problems: latest.details?.problems ?? [], checkedAt };
  }
  if (article.indexCheckDueAt) return { state: "pending", checkedAt };
  return { state: "none", checkedAt };
}

/** Columns that (re)start the checks: the first one in 10 minutes. */
export const indexCheckSoon = (now = new Date()) => ({
  indexCheckDueAt: new Date(now.getTime() + FIRST_CHECK_MIN * 60 * 1000),
  indexCheckAttempts: 0,
});

/** Columns after a check: the next due time and the failures in a row. */
export function afterCheck(ok, attempts, now = new Date()) {
  if (ok) return { indexCheckDueAt: null, indexCheckAttempts: 0 };
  const fails = attempts + 1;
  const delay = RECHECK_DELAYS_MIN[fails - 1];
  return {
    indexCheckAttempts: Math.min(fails, 100),
    indexCheckDueAt: delay ? new Date(now.getTime() + delay * 60 * 1000) : null,
  };
}

// ---------------------------------------------------------------------------
// The check

/**
 * Check one live post. `homeUrl`: the site's address (redirects stay on
 * it). Never throws for the site's own failures: they are the result.
 */
export async function checkIndexing({ url, homeUrl, meta = {}, request, auth = null }) {
  const home = new URL(homeUrl).toString();
  const fetchOpts = {
    homeUrl: home,
    auth,
    meta: { ...meta, purpose: "page_fetch", operation: "indexing.get" },
    ...(request ? { request } : {}),
  };
  const r = {
    url,
    httpStatus: null,
    hasNoindex: null,
    canonicalUrl: null,
    canonicalOk: null,
    inSitemap: null,
    sitemapUrl: null,
    details: {},
  };

  try {
    const page = await fetchSiteUrl(url, fetchOpts);
    if (page.status === "offsite" || page.status === "too_many_redirects") {
      r.offsite = true;
      r.redirectedTo = page.url;
      r.details.redirect = page.status;
    } else {
      r.httpStatus = page.status;
      if (!samePage(page.url, url)) r.redirectedTo = page.url;
      if (page.status === 200) {
        const head = readPageHead(page.body, page.url);
        const inHeader = headerNoindex(page.headers);
        r.hasNoindex = head.metaNoindex || inHeader;
        if (r.hasNoindex) r.details.noindexSource = inHeader ? "header" : "meta";
        r.canonicalUrl = head.canonical;
        r.canonicalOk = canonicalOk(head.canonical, page.url);
      }
    }
  } catch (err) {
    r.error = err.code ?? err.message;
    r.details.error = String(r.error).slice(0, 200);
  }

  const sm = await findInSitemaps({ keys: [url, r.redirectedTo].filter(Boolean), home, fetchOpts });
  r.inSitemap = sm.inSitemap;
  r.sitemapUrl = sm.sitemapUrl;
  r.details.sitemapsRead = sm.read;

  r.problems = problemsOf(r);
  r.ok = r.problems.length === 0;
  r.details.problems = r.problems;
  return r;
}

/**
 * Look for the post in the site's sitemaps. `inSitemap`: true, false (no
 * sitemap: `sitemapUrl` null) or null (gave up before reading them all:
 * not a problem). `match(loc)` replaces `keys` (the article folder
 * detection, D156); `loc` is the address that matched.
 */
export async function findInSitemaps({ keys = [], match, home, fetchOpts }) {
  const origin = `${new URL(home).origin}/`;
  const base = home.replace(/\/+$/, "");
  const read = [];
  let budget = SITEMAP_FETCHES;
  let gaveUp = false;
  const get = async (u) => {
    if (budget <= 0) {
      gaveUp = true;
      return null;
    }
    budget -= 1;
    read.push(u);
    try {
      // robots.txt and sitemaps may sit at the domain root above a
      // WordPress in a subfolder, so redirects may go anywhere on the host.
      const res = await fetchSiteUrl(u, {
        ...fetchOpts,
        homeUrl: origin,
        maxBytes: SITEMAP_MAX_BYTES,
      });
      return res.status === 200 ? res : null;
    } catch {
      return null;
    }
  };
  const matches = match ?? ((loc) => keys.some((k) => samePage(loc, k)));
  const hit = (locs, url) => {
    const loc = locs.find(matches);
    return loc ? { inSitemap: true, sitemapUrl: url, loc, read } : null;
  };

  const robots = await get(`${origin}robots.txt`);
  const candidates = [
    ...(robots ? sitemapsFromRobots(robots.body, origin) : []),
    ...SITEMAP_PATHS.map((p) => `${base}${p}`),
  ];
  const seen = new Set();
  let firstSitemap = null;
  for (const candidate of candidates) {
    if (seen.has(pageKey(candidate))) continue;
    seen.add(pageKey(candidate));
    const res = await get(candidate);
    if (!res) continue;
    // /wp-sitemap.xml redirects to /sitemap_index.xml under Yoast: read once.
    if (seen.has(`final:${pageKey(res.url)}`)) continue;
    seen.add(`final:${pageKey(res.url)}`);
    const parsed = sitemapLocs(res.body);
    if (!parsed) continue;
    firstSitemap ??= res.url;
    if (!parsed.isIndex) {
      const found = hit(parsed.locs, res.url);
      if (found) return found;
      continue;
    }
    const ordered = postSitemapOrder(parsed.locs.filter((u) => onSite(u, origin)));
    if (ordered.length > CHILDREN_PER_INDEX) gaveUp = true;
    for (const child of ordered.slice(0, CHILDREN_PER_INDEX)) {
      if (seen.has(`final:${pageKey(child)}`)) continue;
      seen.add(`final:${pageKey(child)}`);
      const sub = await get(child);
      const subParsed = sub && sitemapLocs(sub.body);
      if (!subParsed || subParsed.isIndex) continue;
      const found = hit(subParsed.locs, sub.url);
      if (found) return found;
    }
  }
  if (!firstSitemap) return { inSitemap: false, sitemapUrl: null, read };
  return { inSitemap: gaveUp ? null : false, sitemapUrl: firstSitemap, read };
}

// ---------------------------------------------------------------------------
// Jobs and actions

const problemParams = (problems) => ({
  problems: problems.map((p) => p.code),
  status: problems.find((p) => p.code === "http")?.status ?? null,
  canonical: problems.find((p) => p.code === "canonical")?.url ?? null,
  sitemap: problems.find((p) => p.code === "not_in_sitemap")?.url ?? null,
});

/**
 * Run the check of one article and store it. The article's row is not
 * locked during the requests; the result is written only if the article is
 * still live at the same address.
 */
export async function runIndexCheck(
  articleId,
  { db = getDb(), now = () => new Date(), request, jobId = null } = {},
) {
  const [row] = await db
    .select({ article: articles, site: sites })
    .from(articles)
    .innerJoin(sites, eq(sites.id, articles.siteId))
    .where(eq(articles.id, articleId));
  if (!row) return { outcome: "missing" };
  const { article, site } = row;
  if (article.status !== "published" || !/^https?:\/\//i.test(article.wpPermalink ?? "")) {
    await db.update(articles).set({ indexCheckDueAt: null }).where(eq(articles.id, article.id));
    return { outcome: "not_live" };
  }

  const result = await checkIndexing({
    // Headless sites (D137): the page Google sees is on the public address.
    url: toPublicUrl(site, article.wpPermalink),
    homeUrl: site.url,
    auth: siteAuth(site), // D139
    meta: {
      customerId: article.customerId,
      siteId: article.siteId,
      articleId: article.id,
      pgbossJobId: jobId,
    },
    request,
  });

  return db.transaction(async (tx) => {
    const [a] = await tx.select().from(articles).where(eq(articles.id, articleId)).for("update");
    if (a?.status !== "published" || a.wpPermalink !== article.wpPermalink) {
      return { outcome: "changed" };
    }
    const at = now();
    const [check] = await tx
      .insert(indexingChecks)
      .values({
        articleId: a.id,
        url: result.url,
        checkedAt: at,
        httpStatus: result.httpStatus,
        hasNoindex: result.hasNoindex,
        canonicalUrl: result.canonicalUrl,
        canonicalOk: result.canonicalOk,
        inSitemap: result.inSitemap,
        sitemapUrl: result.sitemapUrl,
        ok: result.ok,
        details: result.details,
      })
      .returning();
    const set = afterCheck(result.ok, a.indexCheckAttempts, at);
    // A publish, an update or "Sprawdź ponownie" re-armed the check while
    // this one ran: keep its due time and count.
    if (a.indexCheckDueAt?.getTime() !== article.indexCheckDueAt?.getTime()) {
      set.indexCheckDueAt = a.indexCheckDueAt;
      set.indexCheckAttempts = a.indexCheckAttempts;
    }
    const reportable = result.ok || set.indexCheckAttempts >= REPORT_AFTER_FAILS;
    if (reportable && a.indexReportedOk !== result.ok) {
      set.indexReportedOk = result.ok;
      const title = await articleTitle(tx, a);
      await logEvent(tx, {
        siteId: a.siteId,
        code: result.ok ? "article_index_ok" : "article_index_problem",
        articleId: a.id,
        params: result.ok
          ? { title, url: result.url }
          : { title, url: result.url, ...problemParams(result.problems) },
        at,
      });
    }
    await tx.update(articles).set(set).where(eq(articles.id, a.id));
    return { outcome: result.ok ? "ok" : "problem", checkId: check.id };
  });
}

/** Claim due checks: their due time moves ahead so a crashed run is retried. */
export async function claimDueChecks(db, now, limit = SWEEP_LIMIT) {
  return db.transaction(async (tx) => {
    const rows = await tx
      .select({ id: articles.id })
      .from(articles)
      .where(and(isNotNull(articles.indexCheckDueAt), lte(articles.indexCheckDueAt, now)))
      .orderBy(asc(articles.indexCheckDueAt))
      .limit(limit)
      .for("update", { skipLocked: true });
    const until = new Date(now.getTime() + CLAIM_MIN * 60 * 1000);
    for (const { id } of rows) {
      await tx.update(articles).set({ indexCheckDueAt: until }).where(eq(articles.id, id));
    }
    return rows.map((r) => r.id);
  });
}

/** `article-index-check` sweep: run the due checks one after another. */
export async function indexChecksDue({
  db = getDb(),
  now = () => new Date(),
  request,
  jobId,
  log,
} = {}) {
  const ids = await claimDueChecks(db, now());
  const out = { checked: 0, ok: 0, problem: 0 };
  for (const id of ids) {
    try {
      const { outcome } = await runIndexCheck(id, { db, now, request, jobId });
      if (outcome === "ok" || outcome === "problem") {
        out.checked += 1;
        out[outcome] += 1;
      }
    } catch (err) {
      // One broken article doesn't stop the others; its claim expires and
      // the next sweep tries again.
      log?.error("index check failed", { article: id, err: err.message });
    }
  }
  return out;
}

/** The newest check of an article, or null. */
export async function latestIndexCheck(articleId, db = getDb()) {
  const [row] = await db
    .select()
    .from(indexingChecks)
    .where(eq(indexingChecks.articleId, articleId))
    .orderBy(desc(indexingChecks.checkedAt))
    .limit(1);
  return row ?? null;
}

/**
 * "Sprawdź ponownie": check a live article as soon as the sweep runs and
 * report the result at once. Returns `{ outcome }`: `queued`, `not_live` or
 * `too_soon` (checked or queued within the last two minutes).
 */
export async function requestIndexCheck({
  siteId,
  articleId,
  db = getDb(),
  now = new Date(),
  send = () => sendJob(QUEUES.ARTICLE_INDEX_CHECK, {}),
}) {
  const outcome = await db.transaction(async (tx) => {
    const [a] = await tx
      .select()
      .from(articles)
      .where(and(eq(articles.id, articleId), eq(articles.siteId, siteId)))
      .for("update");
    if (a?.status !== "published") return "not_live";
    if (a.indexCheckDueAt && a.indexCheckDueAt.getTime() <= now.getTime() + MANUAL_GAP_MS) {
      return "queued"; // already on its way
    }
    const latest = await latestIndexCheck(a.id, tx);
    if (latest && now.getTime() - latest.checkedAt.getTime() < MANUAL_GAP_MS) return "too_soon";
    await tx
      .update(articles)
      .set({
        indexCheckDueAt: now,
        // One more failure is reported straight away.
        indexCheckAttempts: Math.max(a.indexCheckAttempts, REPORT_AFTER_FAILS - 1),
      })
      .where(eq(articles.id, a.id));
    return "queued";
  });
  if (outcome === "queued") await send();
  return { outcome };
}
