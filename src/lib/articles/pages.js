// Article research, step 1 (no AI): which pages to read and reading them.
// Pages come from the organic top 10 (D64 snapshot), from official-looking
// pages those results link to, and from the customer's own sources (D18).
// Every request goes through the private-address guard with private
// networks always refused (customer URLs are untrusted), follows at most
// MAX_REDIRECTS redirects to any public host, and is logged in `api_calls`
// (purpose `page_fetch`, cost 0).
import { parse } from "node-html-parser";
import { getConfig } from "../config.js";
import { withApiCall } from "../costs.js";
import { capText, extractPage } from "../crawl/extract.js";
import { guardedRequest } from "../plugin/wakeup.js";
import { authHeaders } from "../site-auth.js";
import { hostOf, normalizeUrl } from "../planning/intent.js";

export const SERP_PAGES = 8; // top results read per article
export const LINKED_PAGES = 3; // official pages they link to
export const PAGE_CHARS = 12_000; // per research page
export const CUSTOMER_CHARS = 20_000; // per customer source
// Total sent to Haiku stays far below its 100K-token price threshold
// (Polish ≈ 3 to 4 characters per token).
export const TOTAL_CHARS = 140_000;

const HTML_MAX_BYTES = 3_000_000;
const MAX_REDIRECTS = 4;
const CONCURRENCY = 4;
const GOTO = /^https?:\/\/(www\.)?google\.[a-z.]+\/goto\b/i;

// Results that are never readable articles (video, social, marketplaces,
// maps) or can't be fetched without a login.
const SKIP_HOSTS = [
  "youtube.com",
  "youtu.be",
  "facebook.com",
  "instagram.com",
  "tiktok.com",
  "x.com",
  "twitter.com",
  "pinterest.com",
  "pinterest.pl",
  "linkedin.com",
  "reddit.com",
  "allegro.pl",
  "olx.pl",
  "amazon.com",
  "amazon.pl",
  "ceneo.pl",
  "google.com",
  "google.pl",
  "maps.google.com",
];

// Domains whose pages count as official or academic (source rank 1 to 3).
const OFFICIAL = [
  /(^|\.)gov\.pl$/,
  /(^|\.)gov$/,
  /(^|\.)edu$/,
  /(^|\.)edu\.pl$/,
  /(^|\.)ac\.uk$/,
  /(^|\.)europa\.eu$/,
  /(^|\.)who\.int$/,
  /(^|\.)oecd\.org$/,
  /(^|\.)sejm\.gov\.pl$/,
  /(^|\.)uw\.edu\.pl$/,
  /(^|\.)uj\.edu\.pl$/,
  /(^|\.)pan\.pl$/,
  /(^|\.)nbp\.pl$/,
  /(^|\.)zus\.pl$/,
  /(^|\.)nfz\.gov\.pl$/,
  /(^|\.)rpo\.gov\.pl$/,
  /(^|\.)uokik\.gov\.pl$/,
];

const FILE_EXT = /\.(pdf|docx?|xlsx?|pptx?|zip|rar|jpe?g|png|gif|webp|mp4|mp3)(\?|$)/i;

const bareHost = (u) => hostOf(u)?.replace(/^www\./, "") ?? null;
const hostMatches = (host, list) => list.some((h) => host === h || host.endsWith(`.${h}`));

export function isOfficialHost(host) {
  return Boolean(host) && OFFICIAL.some((re) => re.test(host));
}

/**
 * SERP results worth reading, best position first: not the customer's own
 * site, not unresolved Google redirects, social or video, nor a competitor
 * the brief forbids naming.
 */
export function pickSerpPages(top, { siteUrl, forbidden = [], max = SERP_PAGES }) {
  const own = bareHost(siteUrl);
  const names = forbidden.map((n) => String(n).toLowerCase()).filter((n) => n.length > 2);
  const seen = new Set();
  const out = [];
  for (const r of [...(top ?? [])].sort((a, b) => (a.position ?? 99) - (b.position ?? 99))) {
    if (!r?.url || GOTO.test(r.url) || FILE_EXT.test(r.url)) continue;
    const host = bareHost(r.url);
    if (!host || host === own || hostMatches(host, SKIP_HOSTS)) continue;
    const label = `${host} ${r.title ?? ""}`.toLowerCase();
    if (names.some((n) => label.includes(n))) continue;
    const key = normalizeUrl(r.url);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ url: r.url, title: r.title ?? null, position: r.position ?? null });
    if (out.length >= max) break;
  }
  return out;
}

/**
 * Official pages the read results link to, most-linked first (a primary
 * source several top pages cite is the one the article should cite).
 */
export function pickLinkedPages(pages, { siteUrl, exclude = [], max = LINKED_PAGES }) {
  const own = bareHost(siteUrl);
  const skip = new Set(exclude.map(normalizeUrl));
  const counts = new Map();
  for (const p of pages) {
    const from = bareHost(p.url);
    const perPage = new Set();
    for (const l of p.links ?? []) {
      if (!/^https?:/i.test(l.url) || FILE_EXT.test(l.url)) continue;
      const host = bareHost(l.url);
      if (!host || host === from || host === own || !isOfficialHost(host)) continue;
      let path;
      try {
        path = new URL(l.url).pathname;
      } catch {
        continue;
      }
      if (path === "/" || path === "") continue; // a homepage holds no fact
      const key = normalizeUrl(l.url);
      if (skip.has(key) || perPage.has(key)) continue;
      perPage.add(key);
      const c = counts.get(key) ?? { url: l.url, title: l.text || null, count: 0 };
      c.count += 1;
      counts.set(key, c);
    }
  }
  return [...counts.values()].sort((a, b) => b.count - a.count).slice(0, max);
}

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

/** First publication (or update) date the page declares, as YYYY-MM-DD, or null. */
export function publishedDate(html) {
  const root = parse(html.slice(0, 400_000), { comment: false });
  const metas = [
    'meta[property="article:published_time"]',
    'meta[name="article:published_time"]',
    'meta[itemprop="datePublished"]',
    'meta[name="date"]',
    'meta[name="dc.date"]',
    'meta[property="article:modified_time"]',
    'meta[property="og:updated_time"]',
  ];
  const candidates = metas.map((s) => root.querySelector(s)?.getAttribute("content"));
  for (const m of html.matchAll(/"date(?:Published|Modified)"\s*:\s*"([^"]+)"/g)) {
    candidates.push(m[1]);
  }
  candidates.push(root.querySelector("time[datetime]")?.getAttribute("datetime"));
  for (const c of candidates) {
    const m = /^\s*(\d{4})-(\d{2})-(\d{2})/.exec(c ?? "");
    if (m && Number(m[1]) >= 1990 && Number(m[1]) <= 2100) return `${m[1]}-${m[2]}-${m[3]}`;
  }
  return null;
}

/**
 * GET one public page, following redirects to any public host. Resolves
 * { url (final), status, html } or { url, status, error } (never throws for
 * HTTP or network trouble: one unreadable page only means one source fewer).
 */
export async function fetchPublicPage(url, { meta, request = guardedRequest, auth = null } = {}) {
  let current = url;
  try {
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const res = await withApiCall(
        { provider: "other", purpose: "page_fetch", ...meta, operation: "page.get" },
        async () => {
          const r = await request(current, {
            headers: {
              accept: "text/html,application/xhtml+xml;q=0.9,*/*;q=0.5",
              "accept-language": "pl,en;q=0.7",
              "user-agent": `seo-articles-app/1 (+${getConfig().appUrl})`,
              ...authHeaders(auth, current), // D139: only on the customer's own hosts
            },
            allowPrivate: false,
            maxBytes: HTML_MAX_BYTES,
            timeoutMs: 15_000,
          });
          return { result: r, httpStatus: r.status };
        },
      );
      if (res.status >= 300 && res.status < 400 && res.headers?.location) {
        current = new URL(res.headers.location, current).toString();
        if (!/^https?:/i.test(current)) return { url: current, status: "bad_redirect" };
        continue;
      }
      if (res.status !== 200) return { url: current, status: res.status };
      const contentType = String(res.headers?.["content-type"] ?? "");
      if (contentType && !/html/i.test(contentType)) {
        return { url: current, status: "not_html", contentType };
      }
      return { url: current, status: 200, html: decode(res.bytes, contentType) };
    }
    return { url: current, status: "too_many_redirects" };
  } catch (err) {
    return { url: current, status: "error", error: err.message };
  }
}

/** Read one page into `{ url, title, published, text, links }`, or `{ url, status }`. */
export async function readPage(url, { meta, maxChars = PAGE_CHARS, request, auth = null } = {}) {
  const res = await fetchPublicPage(url, { meta, request, auth });
  if (res.status !== 200) return { url: res.url, status: res.status };
  const page = extractPage(res.html, { baseUrl: res.url });
  if (page.text.length < 200) return { url: res.url, status: "thin" };
  return {
    url: res.url,
    status: 200,
    title: page.title,
    published: publishedDate(res.html),
    text: capText(page.text, maxChars),
    links: page.links,
  };
}

export async function mapLimit(items, limit, fn) {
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
 * Every page for one article. `customer`: rows of `customer_sources`
 * ({kind, url, text, title}). In `only_mine` mode only those are read.
 * Returns { pages: [{page_id, origin, url, title, published, text}],
 * skipped: [{origin, url, status}] }. Customer pages come first and keep
 * their full share; research pages are cut when the total would pass
 * TOTAL_CHARS.
 */
export async function gatherPages({
  top,
  customer = [],
  sourceMode,
  siteUrl,
  forbidden = [],
  meta,
  request,
  auth = null,
}) {
  const pages = [];
  const skipped = [];
  let used = 0;
  const add = (origin, p) => {
    pages.push({
      page_id: `p${pages.length + 1}`,
      origin,
      url: p.url ?? null,
      title: p.title ?? null,
      published: p.published ?? null,
      text: p.text,
    });
    used += p.text.length;
  };

  const sorted = [...customer].sort((a, b) => (a.position ?? 0) - (b.position ?? 0));
  const customerRead = await mapLimit(sorted, CONCURRENCY, (s) =>
    s.kind === "text"
      ? { status: 200, url: null, title: s.title, text: capText(s.text ?? "", CUSTOMER_CHARS) }
      : readPage(s.url, { meta, maxChars: CUSTOMER_CHARS, request, auth }),
  );
  customerRead.forEach((p, i) => {
    const origin = sorted[i].kind === "text" ? "customer_text" : "customer_url";
    if (p.status === 200 && p.text?.trim())
      add(origin, { ...p, title: sorted[i].title ?? p.title });
    else skipped.push({ origin, url: sorted[i].url ?? null, status: p.status ?? "empty" });
  });
  if (sourceMode === "only_mine") return { pages, skipped };

  const serp = pickSerpPages(top, { siteUrl, forbidden });
  const serpRead = await mapLimit(serp, CONCURRENCY, (r) => readPage(r.url, { meta, request }));
  const readOk = [];
  serpRead.forEach((p, i) => {
    if (p.status === 200) readOk.push(p);
    else skipped.push({ origin: "serp", url: serp[i].url, status: p.status });
  });

  const linked = pickLinkedPages(readOk, {
    siteUrl,
    exclude: [...serp.map((r) => r.url), ...pages.map((p) => p.url).filter(Boolean)],
  });
  const linkedRead = await mapLimit(linked, CONCURRENCY, (l) => readPage(l.url, { meta, request }));
  const linkedOk = [];
  linkedRead.forEach((p, i) => {
    if (p.status === 200) linkedOk.push(p);
    else skipped.push({ origin: "linked", url: linked[i].url, status: p.status });
  });

  // Official pages before the rest of the SERP when space runs out.
  for (const [origin, list] of [
    ["serp", readOk.slice(0, 3)],
    ["linked", linkedOk],
    ["serp", readOk.slice(3)],
  ]) {
    for (const p of list) {
      if (used + p.text.length > TOTAL_CHARS) {
        skipped.push({ origin, url: p.url, status: "over_budget" });
        continue;
      }
      add(origin, p);
    }
  }
  return { pages, skipped };
}
