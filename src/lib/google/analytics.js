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

// ---------------------------------------------------------------------------
// L.2: the daily store and the subpages' period reports (D179, D180)

// Rows per daily request: 13 months × a few hundred articles fit; larger
// answers are paged with `offset` (the API allows up to 250,000 a page).
export const DAILY_ROWS = 100_000;
// Days of history kept in ga_daily (13 months).
export const DAILY_KEEP_DAYS = 400;
// Days fetched again every sync (GA4 still adds late hits for a day or two).
export const DAILY_REFETCH_DAYS = 3;

/**
 * A filter on a page dimension (`pagePath` or `landingPage`) for our
 * articles' path keys, with and without the trailing slash and encoded,
 * case ignored (pathKey lower-cases and decodes).
 */
export function pathFilter(fieldName, keys) {
  const values = new Set();
  for (const k of keys) {
    for (const v of [k, encodeURI(k)]) {
      values.add(v);
      values.add(`${v}/`);
    }
  }
  return { filter: { fieldName, inListFilter: { values: [...values], caseSensitive: false } } };
}

const eventFilter = (names) => ({
  filter: { fieldName: "eventName", inListFilter: { values: names } },
});
const both = (...expressions) => ({ andGroup: { expressions } });
const positive = (fieldName) => ({
  filter: {
    fieldName,
    numericFilter: { operation: "GREATER_THAN", value: { int64Value: "0" } },
  },
});

const dims = (names) => names.map((name) => ({ name }));
const byMetric = (name) => [{ metric: { metricName: name }, desc: true }];

/** The five periods' date ranges (see GA_PERIODS); `since` null without a date. */
export function periodRanges(sinceDate) {
  return {
    last28: { startDate: "28daysAgo", endDate: "yesterday" },
    prev28: { startDate: "56daysAgo", endDate: "29daysAgo" },
    last90: { startDate: "90daysAgo", endDate: "yesterday" },
    prev90: { startDate: "180daysAgo", endDate: "91daysAgo" },
    since: sinceDate ? { startDate: sinceDate, endDate: "yesterday" } : null,
  };
}

// Periods the subpages switch between; the "prev" ones only feed changes.
export const MAIN_PERIODS = ["last28", "last90", "since"];
export const PREV_PERIODS = ["prev28", "prev90"];

// Page-level metrics: METRICS plus users who scrolled to 90% (D180).
export const PAGE_METRICS = [...METRICS, "scrolledUsers"];
export const LANDING_METRICS = ["sessions", "engagedSessions", "screenPageViews", "keyEvents"];

/**
 * Report definitions of one period, by kind: [{ kind, request }]. `keys`
 * are our articles' path keys. Kinds stored per page (ga_page_stats):
 * pages, landing, channels; per site (totals): site; the rest go to
 * ga_reports (GA_REPORT_KINDS). Prev periods get only what changes need.
 */
export function periodReports(range, keys, { prev = false } = {}) {
  const page = pathFilter("pagePath", keys);
  const landing = pathFilter("landingPage", keys);
  const r = (dimensions, metricNames, extra = {}) => ({
    dateRanges: [range],
    ...(dimensions.length ? { dimensions: dims(dimensions) } : {}),
    metrics: metrics(metricNames),
    limit: String(REPORT_ROWS),
    ...extra,
  });
  const out = [
    { kind: "site", request: r([], METRICS) },
    { kind: "ours", request: r([], PAGE_METRICS, { dimensionFilter: page }) },
    {
      kind: "pages",
      request: r(["pagePath"], PAGE_METRICS, { dimensionFilter: page, orderBys: byViews }),
    },
    {
      kind: "landing",
      request: r(["landingPage"], LANDING_METRICS, {
        dimensionFilter: landing,
        orderBys: byMetric("sessions"),
      }),
    },
    {
      kind: "sources",
      request: r(
        ["pagePath", "sessionSource", "sessionDefaultChannelGroup"],
        ["screenPageViews", "activeUsers", "userEngagementDuration"],
        { dimensionFilter: page, orderBys: byViews },
      ),
    },
  ];
  if (prev) return keys.length ? out : out.slice(0, 1);
  out.push(
    {
      kind: "channels",
      request: r(["pagePath", "sessionDefaultChannelGroup"], ["screenPageViews"], {
        dimensionFilter: page,
        orderBys: byViews,
      }),
    },
    {
      kind: "landing_sources",
      request: r(
        ["landingPage", "sessionSource", "sessionDefaultChannelGroup"],
        ["sessions", "keyEvents"],
        {
          dimensionFilter: landing,
          orderBys: byMetric("sessions"),
        },
      ),
    },
    {
      kind: "campaigns",
      request: r(["sessionCampaignName", "sessionSource"], ["sessions", "keyEvents"], {
        dimensionFilter: landing,
        orderBys: byMetric("sessions"),
      }),
    },
    {
      kind: "devices",
      request: r(["deviceCategory"], ["activeUsers", "userEngagementDuration", "screenPageViews"], {
        dimensionFilter: page,
      }),
    },
    {
      kind: "returning",
      request: r(["newVsReturning"], ["activeUsers", "userEngagementDuration", "sessions"], {
        dimensionFilter: page,
      }),
    },
    {
      kind: "cities",
      request: r(["city", "region", "countryId"], ["activeUsers", "userEngagementDuration"], {
        dimensionFilter: page,
        orderBys: byMetric("activeUsers"),
      }),
    },
    {
      kind: "page_cities",
      request: r(["pagePath", "city", "countryId"], ["activeUsers"], {
        dimensionFilter: page,
        orderBys: byMetric("activeUsers"),
      }),
    },
    {
      kind: "hours",
      request: r(["dayOfWeek", "hour"], ["screenPageViews"], { dimensionFilter: page }),
    },
    {
      kind: "links",
      request: r(["pagePath", "eventName", "linkUrl"], ["eventCount"], {
        dimensionFilter: both(page, eventFilter(["click", "file_download"])),
        orderBys: byMetric("eventCount"),
      }),
    },
    {
      kind: "landing_actions",
      request: r(["landingPage", "eventName", "linkUrl"], ["eventCount"], {
        dimensionFilter: both(landing, eventFilter(["click", "file_download", "form_start"])),
        orderBys: byMetric("eventCount"),
      }),
    },
    {
      kind: "next_pages",
      request: r(["landingPage", "pagePath"], ["screenPageViews", "activeUsers", "keyEvents"], {
        dimensionFilter: landing,
        orderBys: byViews,
      }),
    },
    {
      kind: "landing_key_events",
      request: r(["landingPage", "eventName"], ["keyEvents"], {
        dimensionFilter: landing,
        metricFilter: positive("keyEvents"),
      }),
    },
  );
  // Without articles only the whole site's numbers make sense.
  return keys.length ? out : out.slice(0, 1);
}

// Site scope (step 18, D181): rows kept per page-level report. GA4 sorts
// them by the main metric, so these are the pages that matter; the long
// tail of single views is left out.
export const SITE_PAGE_ROWS = 500;
export const SITE_LIST_ROWS = 2000;

/**
 * Report definitions of one period for the whole site (no path filter):
 * [{ kind, request, maxRows?, pad? }]. `pad`: the stored rows get an empty
 * path as their first dimension, so they read like the "ours" kind of the
 * same name ([path, source, channel] for sources). `maxRows` stops the
 * paging (runReports) at that many rows. Prev periods get only what the
 * changes need.
 */
export function siteReports(range, { prev = false, titles = false } = {}) {
  const r = (dimensions, metricNames, extra = {}) => ({
    dateRanges: [range],
    ...(dimensions.length ? { dimensions: dims(dimensions) } : {}),
    metrics: metrics(metricNames),
    limit: String(REPORT_ROWS),
    ...extra,
  });
  const top = (n, order) => ({ limit: String(n), orderBys: order });
  const out = [
    { kind: "ours", request: r([], PAGE_METRICS) },
    { kind: "landing_total", request: r([], LANDING_METRICS) },
    {
      kind: "pages",
      request: r(["pagePath"], PAGE_METRICS, top(SITE_PAGE_ROWS, byViews)),
      maxRows: SITE_PAGE_ROWS,
    },
    {
      kind: "landing",
      request: r(["landingPage"], LANDING_METRICS, top(SITE_PAGE_ROWS, byMetric("sessions"))),
      maxRows: SITE_PAGE_ROWS,
    },
    {
      kind: "sources",
      request: r(
        ["sessionSource", "sessionDefaultChannelGroup"],
        ["screenPageViews", "activeUsers", "userEngagementDuration"],
        { orderBys: byViews },
      ),
      pad: true,
    },
    {
      kind: "site_key_events",
      request: r(["eventName", "pagePath", "sessionSource"], ["keyEvents"], {
        metricFilter: positive("keyEvents"),
        orderBys: byMetric("keyEvents"),
      }),
    },
  ];
  if (prev) return out;
  out.push(
    {
      kind: "landing_sources",
      request: r(["sessionSource", "sessionDefaultChannelGroup"], ["sessions", "keyEvents"], {
        orderBys: byMetric("sessions"),
      }),
      pad: true,
    },
    {
      kind: "ai_pages",
      request: r(
        ["pagePath", "sessionSource", "sessionDefaultChannelGroup"],
        ["screenPageViews", "activeUsers", "userEngagementDuration"],
        {
          dimensionFilter: {
            filter: {
              fieldName: "sessionDefaultChannelGroup",
              stringFilter: { matchType: "EXACT", value: "AI Assistant" },
            },
          },
          ...top(SITE_PAGE_ROWS, byViews),
        },
      ),
      maxRows: SITE_PAGE_ROWS,
    },
    {
      kind: "campaigns",
      request: r(["sessionCampaignName", "sessionSource"], ["sessions", "keyEvents"], {
        orderBys: byMetric("sessions"),
      }),
    },
    {
      kind: "devices",
      request: r(["deviceCategory"], ["activeUsers", "userEngagementDuration", "screenPageViews"]),
    },
    {
      kind: "returning",
      request: r(["newVsReturning"], ["activeUsers", "userEngagementDuration", "sessions"]),
    },
    {
      kind: "cities",
      request: r(
        ["city", "region", "countryId"],
        ["activeUsers", "userEngagementDuration"],
        top(SITE_LIST_ROWS, byMetric("activeUsers")),
      ),
      maxRows: SITE_LIST_ROWS,
    },
    { kind: "hours", request: r(["dayOfWeek", "hour"], ["screenPageViews"]) },
    {
      kind: "links",
      request: r(["eventName", "linkUrl"], ["eventCount"], {
        dimensionFilter: eventFilter(["click", "file_download"]),
        ...top(SITE_LIST_ROWS, byMetric("eventCount")),
      }),
      maxRows: SITE_LIST_ROWS,
      pad: true,
    },
    {
      kind: "landing_actions",
      request: r(["landingPage", "eventName", "linkUrl"], ["eventCount"], {
        dimensionFilter: eventFilter(["click", "file_download", "form_start"]),
        ...top(SITE_LIST_ROWS, byMetric("eventCount")),
      }),
      maxRows: SITE_LIST_ROWS,
    },
    {
      kind: "next_pages",
      request: r(
        ["landingPage", "pagePath"],
        ["screenPageViews", "activeUsers", "keyEvents"],
        top(SITE_LIST_ROWS, byViews),
      ),
      maxRows: SITE_LIST_ROWS,
    },
    {
      kind: "landing_key_events",
      request: r(["landingPage", "eventName"], ["keyEvents"], {
        metricFilter: positive("keyEvents"),
        ...top(SITE_LIST_ROWS, byMetric("keyEvents")),
      }),
      maxRows: SITE_LIST_ROWS,
    },
  );
  if (titles) {
    out.push({
      kind: "titles",
      request: r(["pagePath", "pageTitle"], ["screenPageViews"], top(SITE_LIST_ROWS, byViews)),
      maxRows: SITE_LIST_ROWS,
    });
  }
  return out;
}

/**
 * Every period's reports for one sync: [{ scope, period, kind, request,
 * maxRows?, pad? }], our articles ("ours") and the whole site ("site").
 * Page titles come once, with the 3 months.
 */
export function syncPlan(sinceDate, keys) {
  const ranges = periodRanges(sinceDate);
  const list = [];
  for (const period of [...MAIN_PERIODS, ...PREV_PERIODS]) {
    if (!ranges[period]) continue;
    const prev = PREV_PERIODS.includes(period);
    for (const r of periodReports(ranges[period], keys, { prev })) {
      list.push({ scope: "ours", period, ...r });
    }
    for (const r of siteReports(ranges[period], { prev, titles: period === "last90" })) {
      list.push({ scope: "site", period, ...r });
    }
  }
  return list;
}

/** Split into batchRunReports-sized groups. */
export function batches(list, size = 5) {
  const out = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

/**
 * The daily requests: per article path and day (metrics, and views by
 * channel), and the whole site per day (metrics and views by channel, for
 * "Cała strona"; `site: false` leaves those out). Dates are "YYYY-MM-DD";
 * the end is "yesterday" in the property's time zone.
 */
export function dailyReports(startDate, keys, { site = true } = {}) {
  const range = { startDate, endDate: "yesterday" };
  const page = pathFilter("pagePath", keys);
  const base = { dateRanges: [range], limit: String(DAILY_ROWS) };
  return [
    ...(site
      ? [
          {
            kind: "site_daily",
            request: { ...base, dimensions: dims(["date"]), metrics: metrics(METRICS) },
          },
          {
            kind: "site_daily_channels",
            request: {
              ...base,
              dimensions: dims(["date", "sessionDefaultChannelGroup"]),
              metrics: metrics(["screenPageViews"]),
            },
          },
        ]
      : []),
    ...(keys.length
      ? [
          {
            kind: "daily",
            request: {
              ...base,
              dimensions: dims(["date", "pagePath"]),
              metrics: metrics(METRICS),
              dimensionFilter: page,
            },
          },
          {
            kind: "daily_channels",
            request: {
              ...base,
              dimensions: dims(["date", "pagePath", "sessionDefaultChannelGroup"]),
              metrics: metrics(["screenPageViews"]),
              dimensionFilter: page,
            },
          },
        ]
      : []),
  ];
}

/** "20261208" → "2026-12-08". */
export const gaDate = (d) => `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`;

/**
 * Daily reports → ga_daily rows [{ pagePath, day, views, users,
 * engagementSeconds, sessions, keyEvents, channels }]: our paths by path
 * key (variants added together) and the whole site as pagePath "" (its
 * channels from `siteChannels`).
 */
export function dailyRows({ site, siteChannels, daily, channels }, wanted) {
  const out = new Map();
  const row = (pagePath, day) => {
    const k = `${pagePath}|${day}`;
    if (!out.has(k)) out.set(k, { pagePath, day, ...zero(), channels: {} });
    return out.get(k);
  };
  for (const { dims: d, values } of reportRows(site)) {
    const r = row("", gaDate(d[0]));
    KEYS.forEach((k, i) => (r[k] += values[i] ?? 0));
  }
  for (const { dims: d, values } of reportRows(siteChannels)) {
    const r = out.get(`|${gaDate(d[0])}`);
    if (!r) continue;
    const channel = d[1] || "Unassigned";
    r.channels[channel] = (r.channels[channel] ?? 0) + (values[0] ?? 0);
  }
  for (const { dims: d, values } of reportRows(daily)) {
    const key = pathKey(d[1]);
    if (!wanted.has(key)) continue;
    const r = row(key, gaDate(d[0]));
    KEYS.forEach((k, i) => (r[k] += values[i] ?? 0));
  }
  for (const { dims: d, values } of reportRows(channels)) {
    const key = pathKey(d[1]);
    if (!wanted.has(key)) continue;
    const r = out.get(`${key}|${gaDate(d[0])}`);
    if (!r) continue;
    const channel = d[2] || "Unassigned";
    r.channels[channel] = (r.channels[channel] ?? 0) + (values[0] ?? 0);
  }
  return [...out.values()];
}

// Which dimension of each stored kind is a page path (normalized to a key
// and limited to our articles); -1: none.
const PATH_DIM = {
  ours: -1,
  sources: 0,
  landing_sources: 0,
  campaigns: -1,
  devices: -1,
  returning: -1,
  cities: -1,
  page_cities: 0,
  hours: -1,
  links: 0,
  landing_actions: 0,
  next_pages: 0,
  landing_key_events: 0,
  site_key_events: -1,
  landing_total: -1,
  ai_pages: 0,
  titles: 0,
};

/**
 * One stored report: path dimensions as path keys, rows of other pages
 * dropped (GA4's filter ignores our key normalization), duplicates added
 * together. `next_pages` keeps the second path (any page of the site) as a
 * key too. `wanted` null (site scope): every page kept. `pad`: an empty
 * path put first (see siteReports).
 */
export function storedRows(kind, report, wanted, { pad = false } = {}) {
  const at = PATH_DIM[kind] ?? -1;
  const out = new Map();
  for (const { dims: d, values } of reportRows(report)) {
    const ds = pad ? ["", ...d] : [...d];
    if (at >= 0 && !pad) {
      ds[at] = pathKey(ds[at]);
      if (wanted && !wanted.has(ds[at])) continue;
    }
    if (kind === "next_pages") ds[1] = pathKey(ds[1]);
    if (kind === "site_key_events") ds[1] = ds[1] === "(not set)" ? ds[1] : pathKey(ds[1]);
    const k = JSON.stringify(ds);
    const r = out.get(k);
    if (r) r.values = r.values.map((v, i) => v + (values[i] ?? 0));
    else out.set(k, { dims: ds, values: [...values] });
  }
  return [...out.values()];
}

/**
 * Per-page period stats (ga_page_stats) from the pages, landing and
 * channels reports of one period: Map(pathKey → { views, users,
 * engagementSeconds, sessions, keyEvents, scrolledUsers, landingSessions,
 * landingEngaged, landingViews, landingKeyEvents, channels }). `wanted`
 * null (site scope): every page in the reports.
 */
export function periodPageStats({ pages, landing, channels }, wanted) {
  const out = new Map();
  const blank = () => ({
    ...zero(),
    scrolledUsers: 0,
    landingSessions: 0,
    landingEngaged: 0,
    landingViews: 0,
    landingKeyEvents: 0,
    channels: channels ? {} : null,
  });
  const get = (key) => {
    if (!out.has(key)) out.set(key, blank());
    return out.get(key);
  };
  for (const { dims: d, values } of reportRows(pages)) {
    const key = pathKey(d[0]);
    if (wanted && !wanted.has(key)) continue;
    const s = get(key);
    KEYS.forEach((k, i) => (s[k] += values[i] ?? 0));
    s.scrolledUsers += values[KEYS.length] ?? 0;
  }
  for (const { dims: d, values } of reportRows(landing)) {
    const key = pathKey(d[0]);
    if (wanted && !wanted.has(key)) continue;
    const s = get(key);
    s.landingSessions += values[0] ?? 0;
    s.landingEngaged += values[1] ?? 0;
    s.landingViews += values[2] ?? 0;
    s.landingKeyEvents += values[3] ?? 0;
  }
  for (const { dims: d, values } of reportRows(channels)) {
    const s = out.get(pathKey(d[0]));
    if (!s) continue;
    const channel = d[1] || "Unassigned";
    s.channels[channel] = (s.channels[channel] ?? 0) + (values[0] ?? 0);
  }
  return out;
}
