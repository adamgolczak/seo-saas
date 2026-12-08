// Onboarding crawl (D44): read the public pages of a customer's site.
// Every request goes through the private-address guard (the site URL is
// customer-controlled) and is logged in `api_calls` (cost 0). Redirects are
// followed only on the same site. The text sent to the model is capped so a
// brief run stays far below Haiku 5.5's 100K-token price threshold.
import { and, desc, eq, isNull } from "drizzle-orm";
import { getDb } from "../../db/index.js";
import { wpPosts } from "../../db/schema/index.js";
import { getConfig } from "../config.js";
import { withApiCall } from "../costs.js";
import { guardedRequest } from "../plugin/wakeup.js";
import { capText, extractPage } from "./extract.js";
import { choosePages, onSite, pageKey } from "./select.js";
import { toPublicUrl } from "../site-address.js";
import { authHeaders, siteAuth } from "../site-auth.js";

// Characters per page type, and for the whole crawl. Polish runs at roughly
// 3 to 4 characters per token, so 110K characters ≈ 30 to 40K tokens.
export const PAGE_CHARS = {
  home: 15_000,
  service: 10_000,
  about: 8_000,
  contact: 4_000,
  post: 6_000,
  other: 5_000,
};
export const TOTAL_CHARS = 110_000;

const HTML_MAX_BYTES = 3_000_000;
const SITEMAP_MAX_BYTES = 1_000_000;
const MAX_REDIRECTS = 4;
const CONCURRENCY = 3;

function decode(bytes, contentType) {
  const fromHeader = /charset=([\w-]+)/i.exec(contentType ?? "")?.[1];
  const head = bytes.subarray(0, 2048).toString("latin1");
  const fromMeta = /<meta[^>]+charset=["']?([\w-]+)/i.exec(head)?.[1];
  for (const label of [fromHeader, fromMeta, "utf-8"]) {
    if (!label) continue;
    try {
      return new TextDecoder(label.toLowerCase()).decode(bytes);
    } catch {
      // unknown label: try the next one
    }
  }
  return bytes.toString("utf8");
}

/**
 * GET one URL of the site, following same-site redirects. `auth`: the
 * site's Basic auth (src/lib/site-auth.js), sent only to its own hosts. Resolves
 * { url (final), status, contentType, headers, body } or { url, status: "offsite" }.
 * `meta.operation` names the call in `api_calls` (default "crawl.get").
 */
export async function fetchSiteUrl(
  url,
  { homeUrl, meta, maxBytes = HTML_MAX_BYTES, request = guardedRequest, auth = null },
) {
  const allowPrivate = getConfig().allowPrivateSiteUrls;
  let current = url;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const res = await withApiCall(
      { provider: "wordpress", ...meta, operation: meta?.operation ?? "crawl.get" },
      async () => {
        const r = await request(current, {
          headers: {
            accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.5",
            "user-agent": `seo-articles-app/1 (+${getConfig().appUrl})`,
            ...authHeaders(auth, current), // D139: only on the site's own hosts
          },
          allowPrivate,
          maxBytes,
          timeoutMs: 15_000,
        });
        return { result: r, httpStatus: r.status };
      },
    );
    if (res.status >= 300 && res.status < 400 && res.headers?.location) {
      const next = new URL(res.headers.location, current).toString();
      if (!onSite(next, homeUrl)) return { url: next, status: "offsite" };
      current = next;
      continue;
    }
    const contentType = String(res.headers?.["content-type"] ?? "");
    return {
      url: current,
      status: res.status,
      contentType,
      headers: res.headers ?? {},
      body: decode(res.bytes, contentType),
    };
  }
  return { url: current, status: "too_many_redirects" };
}

const isHtml = (ct, body) =>
  /html/i.test(ct) || (!ct && /^\s*(<!doctype html|<html)/i.test(body.slice(0, 500)));

/** Sitemap check: WordPress core, then Yoast/Rank Math, then the classic name. */
async function readSitemap(homeUrl, fetchOpts) {
  const base = homeUrl.replace(/\/+$/, "");
  for (const path of ["/wp-sitemap.xml", "/sitemap_index.xml", "/sitemap.xml"]) {
    let res;
    try {
      res = await fetchSiteUrl(`${base}${path}`, { ...fetchOpts, maxBytes: SITEMAP_MAX_BYTES });
    } catch {
      continue;
    }
    if (res.status !== 200) continue;
    if (isHtml(res.contentType, res.body) && !/<(urlset|sitemapindex)\b/i.test(res.body)) {
      return { status: "html", url: res.url, locs: [] };
    }
    const locs = [...res.body.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/gi)].map((m) =>
      m[1].replace(/&amp;/g, "&"),
    );
    return { status: "ok", url: res.url, locs, isIndex: /<sitemapindex\b/i.test(res.body) };
  }
  return { status: "missing", url: `${base}/wp-sitemap.xml`, locs: [] };
}

/**
 * Page URLs from a sitemap: [{ url, postType? }]. For an index, the page
 * and post sub-sitemaps (two at most); URLs from a post sitemap count as
 * posts (WordPress core: wp-sitemap-posts-post-1.xml, Yoast: post-sitemap.xml).
 */
async function sitemapPageUrls(sitemap, fetchOpts) {
  if (!sitemap.isIndex) return sitemap.locs.map((url) => ({ url }));
  const subs = sitemap.locs
    .filter((u) => /page|post/i.test(u) && !/category|tag|author|user|taxonom/i.test(u))
    .slice(0, 2);
  const out = [];
  for (const sub of subs) {
    const isPosts = /posts?-post|(^|\/)post-sitemap/i.test(sub);
    try {
      const res = await fetchSiteUrl(sub, { ...fetchOpts, maxBytes: SITEMAP_MAX_BYTES });
      if (res.status === 200) {
        for (const m of res.body.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/gi)) {
          out.push({ url: m[1].replace(/&amp;/g, "&"), ...(isPosts ? { postType: "post" } : {}) });
        }
      }
    } catch {
      // a broken sub-sitemap only means fewer candidates
    }
  }
  return out;
}

async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i], i);
    }
  });
  await Promise.all(workers);
  return out;
}

/**
 * Crawl a site. `meta` is the api_calls attribution. Returns
 * { pages: [{url, title, type, text}], findings: [{code, url}], skipped: [{url, reason}], chars }.
 * Throws when the homepage can't be read (the job retries).
 */
export async function crawlSite({
  homeUrl: rawHome,
  siteId,
  site = null,
  meta,
  db = getDb(),
  request,
}) {
  const homeUrl = new URL(rawHome).toString(); // "https://firma.pl" → "https://firma.pl/"
  const fetchOpts = {
    homeUrl,
    meta: { ...meta, purpose: "page_fetch" },
    request,
    auth: siteAuth(site),
  };
  const findings = [];

  const home = await fetchSiteUrl(homeUrl, fetchOpts);
  if (home.status !== 200 || !isHtml(home.contentType, home.body ?? "")) {
    throw Object.assign(new Error(`homepage returned ${home.status}`), {
      code: "home_unreachable",
      // D139: a password-protected site won't open on a retry; say so now.
      permanent: home.status === 401,
    });
  }
  const homePage = extractPage(home.body, { baseUrl: home.url, isHome: true });
  if (homePage.jsonLdCount === 0) findings.push({ code: "no_schema", url: home.url });
  if (homePage.noindex) findings.push({ code: "home_noindex", url: home.url });

  const candidates = homePage.links.map((l) => ({ url: l.url, title: l.text, source: "home" }));
  if (siteId) {
    const synced = await db
      .select({
        permalink: wpPosts.permalink,
        title: wpPosts.title,
        postType: wpPosts.postType,
        modifiedGmt: wpPosts.modifiedGmt,
      })
      .from(wpPosts)
      .where(
        and(eq(wpPosts.siteId, siteId), eq(wpPosts.wpStatus, "publish"), isNull(wpPosts.removedAt)),
      )
      .orderBy(desc(wpPosts.modifiedGmt))
      .limit(300);
    for (const p of synced) {
      if (!p.permalink) continue;
      candidates.push({
        // Headless sites (D137): read the public page, not WordPress's.
        url: toPublicUrl(site, p.permalink, { type: p.postType }),
        title: p.title ?? "",
        postType: p.postType,
        date: p.modifiedGmt ? p.modifiedGmt.getTime() : 0,
        source: "wordpress",
      });
    }
  }

  const sitemap = await readSitemap(home.url, fetchOpts);
  if (sitemap.status === "missing") findings.push({ code: "sitemap_missing", url: sitemap.url });
  if (sitemap.status === "html") findings.push({ code: "sitemap_html", url: sitemap.url });
  // The sitemap adds pages the menu doesn't link to, and tells posts apart
  // when the plugin hasn't synced the site (admin test sites, D45).
  const hasWpPosts = candidates.some((c) => c.source === "wordpress");
  if (sitemap.status === "ok" && (candidates.length < 10 || !hasWpPosts)) {
    for (const c of await sitemapPageUrls(sitemap, fetchOpts))
      candidates.push({ ...c, source: "sitemap" });
  }
  // A menu link to a post is still a post: copy what WordPress or the
  // sitemap knows onto every candidate with the same address.
  const known = new Map(candidates.filter((c) => c.postType).map((c) => [pageKey(c.url), c]));
  for (const c of candidates) {
    const k = known.get(pageKey(c.url));
    if (k && !c.postType) Object.assign(c, { postType: k.postType, date: k.date });
  }

  const chosen = choosePages(home.url, candidates);
  const skipped = [];
  const fetched = await mapLimit(chosen.slice(1), CONCURRENCY, async (c) => {
    try {
      const res = await fetchSiteUrl(c.url, fetchOpts);
      if (res.status !== 200 || !isHtml(res.contentType, res.body ?? "")) {
        skipped.push({ url: c.url, reason: String(res.status) });
        return null;
      }
      const page = extractPage(res.body, { baseUrl: res.url });
      return { url: res.url, title: page.title, type: c.type, text: page.text };
    } catch (err) {
      skipped.push({ url: c.url, reason: err.code ?? err.message });
      return null;
    }
  });

  const pages = [{ url: home.url, title: homePage.title, type: "home", text: homePage.text }];
  const seen = new Set([home.url]);
  for (const p of fetched) {
    if (!p || seen.has(p.url) || !p.text) continue; // redirects can land on the same page
    seen.add(p.url);
    pages.push(p);
  }

  let budget = TOTAL_CHARS;
  for (const p of pages) {
    const limit = Math.min(PAGE_CHARS[p.type] ?? 5000, budget);
    p.text = limit >= 300 ? capText(p.text, limit) : "";
    budget -= p.text.length;
  }
  const kept = pages.filter((p) => p.text);
  return {
    pages: kept,
    findings,
    skipped,
    chars: kept.reduce((n, p) => n + p.text.length, 0),
  };
}
