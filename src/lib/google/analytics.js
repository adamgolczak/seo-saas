// Google Analytics 4 APIs (D176, L.1): Admin API v1beta (which properties
// and web streams the Google account sees) and Data API v1beta (reports).
// Calls go through client.js's apiCall (withApiCall, provider google,
// purpose analytics, cost 0: the APIs are free, only quotas apply).
//
// Shapes read in Google's docs on 2026-12-09:
// - developers.google.com/analytics/devguides/config/admin/v1/rest
//   (accountSummaries.list, properties.dataStreams.list)
// - developers.google.com/analytics/devguides/reporting/data/v1/rest/v1beta
//   (batchRunReports: at most 5 reports; runReport request and response;
//   OrderBy; errors 403 PERMISSION_DENIED and 429 RESOURCE_EXHAUSTED)
// - developers.google.com/analytics/devguides/reporting/data/v1/api-schema
//
// The pure helpers below (tag scan, stream matching, paths, report
// parsing) are tested in tests/analytics.test.js.
import { apiCall } from "./client.js";

const ADMIN = "https://analyticsadmin.googleapis.com/v1beta";
const DATA = "https://analyticsdata.googleapis.com/v1beta";
// accountSummaries pages of 200 (the maximum); agencies see many.
const PAGE_SIZE = 200;
const MAX_SUMMARY_PAGES = 5;
// dataStreams.list is one call per property: look at the likeliest first.
export const MAX_STREAM_LOOKUPS = 60;
// Rows per report (the API's default; enough for the pages people read).
export const REPORT_ROWS = 10_000;

const withPurpose = (meta) => ({ purpose: "analytics", ...meta });

/** accountSummaries.list → [{ property, propertyName, accountName }]. */
export async function listGaProperties(token, meta, opts = {}) {
  const out = [];
  let pageToken = null;
  for (let page = 0; page < MAX_SUMMARY_PAGES; page++) {
    const params = new URLSearchParams({ pageSize: String(PAGE_SIZE) });
    if (pageToken) params.set("pageToken", pageToken);
    const body = await apiCall(
      "analytics.accountSummaries.list",
      `${ADMIN}/accountSummaries?${params}`,
      { token, meta: withPurpose(meta), ...opts },
    );
    for (const acc of body.accountSummaries ?? []) {
      for (const p of acc.propertySummaries ?? []) {
        out.push({
          property: p.property,
          propertyName: p.displayName ?? null,
          accountName: acc.displayName ?? null,
        });
      }
    }
    pageToken = body.nextPageToken || null;
    if (!pageToken) break;
  }
  return out;
}

/** properties.dataStreams.list → web streams [{ measurementId, defaultUri }]. */
export async function listWebStreams(token, property, meta, opts = {}) {
  const body = await apiCall(
    "analytics.dataStreams.list",
    `${ADMIN}/${property}/dataStreams?pageSize=${PAGE_SIZE}`,
    { token, meta: withPurpose(meta), ...opts },
  );
  return (body.dataStreams ?? [])
    .filter((d) => d.type === "WEB_DATA_STREAM" && d.webStreamData)
    .map((d) => ({
      measurementId: d.webStreamData.measurementId ?? null,
      defaultUri: d.webStreamData.defaultUri ?? "",
    }));
}

/** batchRunReports (at most 5) → the reports, in request order. */
export async function batchReports(token, property, requests, meta, opts = {}) {
  if (requests.length > 5) throw new Error("batchRunReports takes at most 5 reports");
  const body = await apiCall("analytics.batchRunReports", `${DATA}/${property}:batchRunReports`, {
    method: "POST",
    body: { requests },
    token,
    meta: withPurpose(meta),
    ...opts,
  });
  return body.reports ?? [];
}

// ---------------------------------------------------------------------------
// Which property belongs to the site (D178)

const bareHost = (host) =>
  String(host ?? "")
    .toLowerCase()
    .replace(/^www\./, "")
    .replace(/\.$/, "");

function hostOf(url) {
  try {
    return bareHost(new URL(/^https?:\/\//i.test(url) ? url : `https://${url}`).hostname);
  } catch {
    return null;
  }
}

/** The GA4 measurement IDs ("G-…") in a page's HTML, without repeats. */
export function scanTagIds(html) {
  const ids = new Set();
  for (const m of String(html ?? "").matchAll(/\bG-[A-Z0-9]{6,14}\b/g)) ids.add(m[0]);
  return [...ids];
}

/** Likeliest properties first: the site's name in the property or account name. */
export function rankProperties(properties, siteUrl) {
  const host = hostOf(siteUrl) ?? "";
  const label = host.split(".")[0];
  const score = (p) => {
    const name = `${p.propertyName ?? ""} ${p.accountName ?? ""}`.toLowerCase();
    if (host && name.includes(host)) return 2;
    if (label.length >= 3 && name.includes(label)) return 1;
    return 0;
  };
  return [...properties]
    .map((p, i) => ({ p, s: score(p), i }))
    .sort((a, b) => b.s - a.s || a.i - b.i)
    .map((x) => x.p);
}

/**
 * Web streams that fit the site: the stream's address on the site's domain
 * (with or without www), or its "G-…" ID on the site's page. Returns
 * `{ best, candidates }`: `best` when exactly one fits, or when exactly one
 * of several carries an ID found on the page; otherwise null (the customer
 * picks among `candidates`).
 */
export function pickStream(streams, siteUrl, tagIds = []) {
  const host = hostOf(siteUrl);
  const tags = new Set(tagIds);
  const seen = new Set();
  const candidates = [];
  for (const s of streams ?? []) {
    const onDomain = host != null && s.defaultUri && hostOf(s.defaultUri) === host;
    const onPage = s.measurementId && tags.has(s.measurementId);
    const key = `${s.property}|${s.measurementId}`;
    if (!(onDomain || onPage) || seen.has(key)) continue;
    seen.add(key);
    candidates.push({ ...s, onPage: Boolean(onPage) });
  }
  candidates.sort((a, b) => Number(b.onPage) - Number(a.onPage));
  const tagged = candidates.filter((c) => c.onPage);
  const best = tagged.length === 1 ? tagged[0] : candidates.length === 1 ? candidates[0] : null;
  const strip = ({ onPage, ...c }) => c;
  return { best: best ? strip(best) : null, candidates: candidates.map(strip) };
}

// ---------------------------------------------------------------------------
// Reports

// The numbers per page and for the whole site.
export const METRICS = [
  "screenPageViews",
  "activeUsers",
  "userEngagementDuration",
  "sessions",
  "keyEvents",
];
const KEYS = ["views", "users", "engagementSeconds", "sessions", "keyEvents"];

const metrics = (names) => names.map((name) => ({ name }));
const byViews = [{ metric: { metricName: "screenPageViews" }, desc: true }];

/** The two periods ending yesterday (the property's time zone) and "since". */
export function reportRanges(sinceDate) {
  return {
    last28: { startDate: "28daysAgo", endDate: "yesterday" },
    prev28: { startDate: "56daysAgo", endDate: "29daysAgo" },
    since: sinceDate ? { startDate: sinceDate, endDate: "yesterday" } : null,
  };
}

/**
 * The sync's two batches. Pages: per page path for last28, prev28 and
 * since, and views by channel for last28 and since. Site: the whole site's
 * numbers for each period (users don't add up across pages).
 */
export function syncRequests(sinceDate) {
  const r = reportRanges(sinceDate);
  const periods = ["last28", "prev28", ...(r.since ? ["since"] : [])];
  const pageReport = (range) => ({
    dateRanges: [range],
    dimensions: [{ name: "pagePath" }],
    metrics: metrics(METRICS),
    orderBys: byViews,
    limit: String(REPORT_ROWS),
  });
  const channelReport = (range) => ({
    dateRanges: [range],
    dimensions: [{ name: "pagePath" }, { name: "sessionDefaultChannelGroup" }],
    metrics: metrics(["screenPageViews"]),
    orderBys: byViews,
    limit: String(REPORT_ROWS),
  });
  const channelPeriods = ["last28", ...(r.since ? ["since"] : [])];
  return {
    pages: [
      ...periods.map((p) => ({ kind: "pages", period: p, request: pageReport(r[p]) })),
      ...channelPeriods.map((p) => ({ kind: "channels", period: p, request: channelReport(r[p]) })),
    ],
    site: periods.map((p) => ({
      kind: "site",
      period: p,
      request: { dateRanges: [r[p]], metrics: metrics(METRICS) },
    })),
  };
}

const num = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.round(n) : 0;
};

/** One report's rows → [{ dims: [...], values: [...] }]. */
export function reportRows(report) {
  return (report?.rows ?? []).map((row) => ({
    dims: (row.dimensionValues ?? []).map((d) => d.value ?? ""),
    values: (row.metricValues ?? []).map((m) => num(m.value)),
  }));
}

const zero = () => Object.fromEntries(KEYS.map((k) => [k, 0]));

/** A dimensionless report → { views, users, engagementSeconds, sessions, keyEvents }. */
export function siteTotals(report) {
  const [row] = reportRows(report);
  const out = zero();
  if (row) KEYS.forEach((k, i) => (out[k] = row.values[i] ?? 0));
  return out;
}

/**
 * A page path as a key: decoded, lower case, without a trailing slash
 * ("/" stays). GA4 reports `pagePath` without host or query string.
 */
export function pathKey(path) {
  let p = String(path ?? "").split(/[?#]/)[0];
  try {
    p = decodeURI(p);
  } catch {
    // keep it encoded
  }
  p = p.toLowerCase().replace(/\/+$/, "");
  return p.startsWith("/") ? p : `/${p}`;
}

/** The path key of a public URL, or null. */
export function urlPathKey(url) {
  try {
    return pathKey(new URL(url).pathname);
  } catch {
    return null;
  }
}

/**
 * Page and channel reports → Map(pathKey → { views, …, channels }) for the
 * paths in `wanted` (a Set of path keys). Variants of one path (trailing
 * slash, case) are added together.
 */
export function pageStats(pageReport, channelReport, wanted) {
  const out = new Map();
  for (const { dims, values } of reportRows(pageReport)) {
    const key = pathKey(dims[0]);
    if (!wanted.has(key)) continue;
    const s = out.get(key) ?? { ...zero(), channels: channelReport ? {} : null };
    KEYS.forEach((k, i) => (s[k] += values[i] ?? 0));
    out.set(key, s);
  }
  if (channelReport) {
    for (const { dims, values } of reportRows(channelReport)) {
      const key = pathKey(dims[0]);
      const s = out.get(key);
      if (!s) continue;
      const channel = dims[1] || "Unassigned";
      s.channels[channel] = (s.channels[channel] ?? 0) + (values[0] ?? 0);
    }
  }
  return out;
}

// Channels the panel names; everything else is "Inne".
export const CHANNEL_GROUPS = {
  search: ["Organic Search"],
  direct: ["Direct"],
  ai: ["AI Assistant"],
};

/** Views by channel → { search, direct, ai, other } ("Organic Search" is every search engine). */
export function channelSplit(channels) {
  const out = { search: 0, direct: 0, ai: 0, other: 0 };
  for (const [name, views] of Object.entries(channels ?? {})) {
    const group = Object.keys(CHANNEL_GROUPS).find((g) => CHANNEL_GROUPS[g].includes(name));
    out[group ?? "other"] += views;
  }
  return out;
}
