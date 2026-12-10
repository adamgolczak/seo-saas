// Analityka (L.2, D179, D180): the read side of the GA4 subpages
// (Podsumowanie, Źródła ruchu, Czytelnicy, Zaangażowanie, Konwersje,
// Artykuły, one article). Everything comes from what the daily sync stored
// (src/lib/google/ga.js): `ga_daily` (views per article and day, and the
// whole site as path "", summed into days, weeks and sparklines),
// `ga_page_stats` (per page and period) and `ga_reports` (per site, period
// and kind). Both come in two scopes (step 18, D181): "ours" (cut to our
// articles) and "site" (the whole site, top pages only); the first five
// subpages switch between them, Artykuły and one article are "ours" only.
// Users are never summed over days or articles where a period report has
// them: a person who reads two articles is one reader.
//
// The pure helpers at the top are tested in tests/ga-analytics.test.js.
import { and, asc, eq, gte, inArray } from "drizzle-orm";
import { getDb } from "../../db/index.js";
import {
  articles,
  articleVersions,
  calendarItems,
  gaDaily,
  gaPageStats,
  gaReports,
  googleConnections,
  gscLists,
  keywordClusters,
} from "../../db/schema/index.js";
import { toPublicUrl } from "../site-address.js";
import { DAILY_KEEP_DAYS, urlPathKey } from "./analytics.js";
import { gaState } from "./ga-results.js";
import { addDays, mondayOf } from "./weeks.js";

// ---------------------------------------------------------------------------
// Periods

// The switch on every subpage: 28 dni, 3 miesiące, Od startu (since the
// day before the first article). `prev` feeds the changes; "Od startu" has
// nothing to compare with.
export const PERIODS = {
  28: { cur: "last28", prev: "prev28", days: 28 },
  90: { cur: "last90", prev: "prev90", days: 90 },
  all: { cur: "since", prev: null, days: null },
};
// "Od startu" shows once the first article is this many days old.
export const ALL_AFTER_DAYS = 90;
// Weeks in the table sparklines.
export const SPARK_WEEKS = 12;
// "Tracą czytelników" needs this many views in the 28 days before.
export const LOSING_MIN_VIEWS = 50;
// "Rosną najszybciej" needs this many views in the 28 days before.
export const GROWING_MIN_VIEWS = 5;
// Konwersje: per-article rows need this many sessions that started there.
export const CONVERSION_MIN_SESSIONS = 20;

const toUtc = (ymd) => {
  const [y, m, d] = String(ymd).split("-").map(Number);
  return Date.UTC(y, m - 1, d);
};
export const daysBetween = (a, b) => Math.round((toUtc(b) - toUtc(a)) / 86_400_000);

/**
 * The period of `param` ("28", "90" or "all") for data through `through`
 * ("YYYY-MM-DD"): `{ key, cur, prev, start, end, prevStart, prevEnd,
 * allowAll }`. "all" falls back to 28 days until the first article is
 * ALL_AFTER_DAYS old.
 */
export function pickPeriod(param, { sinceDate, through }) {
  const allowAll = Boolean(
    sinceDate && through && daysBetween(sinceDate, through) >= ALL_AFTER_DAYS,
  );
  const key = param === "90" ? "90" : param === "all" && allowAll ? "all" : "28";
  const p = PERIODS[key];
  const start = key === "all" ? sinceDate : addDays(through, -(p.days - 1));
  return {
    key,
    cur: p.cur,
    prev: p.prev,
    start,
    end: through,
    prevStart: p.days ? addDays(start, -p.days) : null,
    prevEnd: p.days ? addDays(start, -1) : null,
    allowAll,
  };
}

// ---------------------------------------------------------------------------
// Numbers

/** Change in percent (rounded), or null when there is nothing to compare with. */
export function changePct(now, before) {
  if (before == null || !(before > 0) || now == null) return null;
  return Math.round(((now - before) / before) * 100);
}

/** Share 0..1, or null without a whole. */
export const share = (part, whole) => (whole > 0 ? part / whole : null);

/** Average engagement time per user, in seconds (GA4's definition). */
export const perUser = (s) => (s?.users > 0 ? Math.round(s.engagementSeconds / s.users) : 0);

const METRIC_KEYS = ["views", "users", "engagementSeconds", "sessions", "keyEvents"];

/** The stored "ours" report (one row, PAGE_METRICS order) → totals. */
export function oursTotals(rows) {
  const v = rows?.[0]?.values ?? [];
  return {
    views: v[0] ?? 0,
    users: v[1] ?? 0,
    engagementSeconds: v[2] ?? 0,
    sessions: v[3] ?? 0,
    keyEvents: v[4] ?? 0,
    scrolledUsers: v[5] ?? 0,
  };
}

/** Sum of ga_page_stats rows (users added up: use only where no report has them). */
export function sumStats(rows) {
  const out = {
    views: 0,
    users: 0,
    engagementSeconds: 0,
    sessions: 0,
    keyEvents: 0,
    scrolledUsers: 0,
    landingSessions: 0,
    landingEngaged: 0,
    landingViews: 0,
    landingKeyEvents: 0,
  };
  for (const r of rows ?? []) {
    if (!r) continue;
    for (const k of Object.keys(out)) out[k] += Number(r[k]) || 0;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Days and weeks (from ga_daily rows: { pagePath, day, views, … })

/** Rows of several paths → Map day → summed metrics (and channels). */
export function byDay(rows) {
  const out = new Map();
  for (const r of rows ?? []) {
    const day = ymd(r.day);
    let a = out.get(day);
    if (!a) {
      a = { views: 0, users: 0, engagementSeconds: 0, sessions: 0, keyEvents: 0, channels: {} };
      out.set(day, a);
    }
    for (const k of METRIC_KEYS) a[k] += Number(r[k]) || 0;
    for (const [c, v] of Object.entries(r.channels ?? {})) {
      a.channels[c] = (a.channels[c] ?? 0) + (Number(v) || 0);
    }
  }
  return out;
}

const isWeekend = (ymd) => {
  const dow = new Date(toUtc(ymd)).getUTCDay();
  return dow === 0 || dow === 6;
};

/**
 * The 28-day line: `days` days ending on `end`, each with the views of the
 * same position in the period before. `[{ day, views, prev, weekend }]`.
 */
export function dailyLine(days, end, n = 28) {
  const out = [];
  for (let i = n - 1; i >= 0; i--) {
    const day = addDays(end, -i);
    out.push({
      day,
      views: days.get(day)?.views ?? 0,
      prev: days.get(addDays(day, -n))?.views ?? 0,
      weekend: isWeekend(day),
    });
  }
  return out;
}

/**
 * Weeks (Monday–Sunday) from the week holding `from` through the week
 * holding `end`: `[{ weekStart, views, days, partial }]`. The last week is
 * `partial` when it runs past `end` (`days` = how many of its days are in).
 */
export function weeklyBars(days, from, end, metric = "views") {
  const out = [];
  if (!from || !end || from > end) return out;
  for (let w = mondayOf(from); w <= end; w = addDays(w, 7)) {
    let sum = 0;
    let n = 0;
    for (let i = 0; i < 7; i++) {
      const d = addDays(w, i);
      if (d > end) break;
      n += 1;
      sum += days.get(d)?.[metric] ?? 0;
    }
    out.push({ weekStart: w, views: sum, days: n, partial: n < 7 });
  }
  return out;
}

/** Views of the last `n` complete weeks ending on or before `end`. */
export function sparkWeeks(days, end, n = SPARK_WEEKS) {
  const dow = new Date(toUtc(end)).getUTCDay();
  const lastSunday = dow === 0 ? end : addDays(end, -dow);
  const firstMonday = addDays(lastSunday, -(7 * n - 1));
  return weeklyBars(days, firstMonday, lastSunday).map((w) => w.views);
}

/**
 * Weekly views by channel group: `[{ weekStart, partial, search, social, ai, … }]`.
 * A week that starts before `from` has days with no data, so it is partial too.
 */
export function weeklyChannels(days, from, end) {
  return weeklyBars(days, from, end).map((w) => {
    const out = { weekStart: w.weekStart, partial: w.partial || w.weekStart < from, days: w.days };
    for (const g of CHANNELS) out[g] = 0;
    for (let i = 0; i < w.days; i++) {
      const d = days.get(addDays(w.weekStart, i));
      for (const [c, v] of Object.entries(d?.channels ?? {})) out[channelOf(c)] += v;
    }
    return out;
  });
}

// ---------------------------------------------------------------------------
// Channels and sources

// GA4 default channel groups → our groups. Everything not named here
// (e-mail, paid, unassigned, …) is "other".
export const CHANNELS = ["search", "direct", "social", "ai", "referral", "other"];
const CHANNEL_OF = {
  "Organic Search": "search",
  Direct: "direct",
  "Organic Social": "social",
  "Paid Social": "social",
  "AI Assistant": "ai",
  Referral: "referral",
};
export const channelOf = (name) => CHANNEL_OF[name] ?? "other";

/** `sources` rows ([path, source, channel] → [views, users, seconds]) → views by group. */
export function channelViews(rows, path = null) {
  const out = Object.fromEntries(CHANNELS.map((g) => [g, 0]));
  for (const { dims, values } of rows ?? []) {
    if (path && dims[0] !== path) continue;
    out[channelOf(dims[2])] += values[0] ?? 0;
  }
  return out;
}

/** A channel map ({ "Organic Search": 12, … }) → views by group. */
export function groupChannels(channels) {
  const out = Object.fromEntries(CHANNELS.map((g) => [g, 0]));
  for (const [name, v] of Object.entries(channels ?? {})) out[channelOf(name)] += Number(v) || 0;
  return out;
}

const AI_NAMES = [
  [/chatgpt|openai/, "ChatGPT"],
  [/perplexity/, "Perplexity"],
  [/gemini|bard/, "Gemini"],
  [/copilot|bing\.com\/chat/, "Copilot"],
  [/claude/, "Claude"],
  [/deepseek/, "DeepSeek"],
  [/meta\.ai/, "Meta AI"],
  [/you\.com/, "You.com"],
  [/mistral/, "Mistral"],
];
/** A session source of the AI channel → the assistant's name. */
export function aiName(source) {
  const s = String(source ?? "").toLowerCase();
  return AI_NAMES.find(([re]) => re.test(s))?.[1] ?? source;
}

const SOURCE_NAMES = [
  [/^google(\.|$)/, "Google"],
  [/^bing(\.|$)/, "Bing"],
  [/^duckduckgo(\.|$)/, "DuckDuckGo"],
  [/^yahoo(\.|$)/, "Yahoo"],
  [/^ecosia(\.|$)/, "Ecosia"],
  [/^yandex(\.|$)/, "Yandex"],
  [/^baidu(\.|$)/, "Baidu"],
  [/^brave(\.|$)|^search\.brave\.com$/, "Brave"],
  [/^onet(\.|$)/, "Onet"],
  [/^wp\.pl$/, "WP.pl"],
  [/^(facebook|fb)(\.|$)/, "Facebook"],
  [/^instagram(\.|$)/, "Instagram"],
  [/^youtube(\.|$)|^youtu\.be$/, "YouTube"],
  [/^linkedin(\.|$)|^lnkd\.in$/, "LinkedIn"],
  [/^(t\.co|x\.com|twitter\.com)$/, "X (Twitter)"],
  [/^pinterest(\.|$)/, "Pinterest"],
  [/^tiktok(\.|$)/, "TikTok"],
  [/^threads\.net$/, "Threads"],
];

/**
 * A GA4 session source in words (F13): "google" → "Google",
 * "l.instagram.com" → "Instagram", "chatgpt.com" → "ChatGPT"; any other
 * host without "www.", "m.", "l.", "lm.". "(direct)" and "(not set)" stay
 * for the caller, which words them per page.
 */
export function sourceLabel(source) {
  const raw = String(source ?? "").trim();
  if (!raw || raw.startsWith("(")) return raw;
  const host = raw.toLowerCase().replace(/^(www|m|l|lm|mobile)\./, "");
  const ai = AI_NAMES.find(([re]) => re.test(host));
  if (ai) return ai[1];
  return SOURCE_NAMES.find(([re]) => re.test(host))?.[1] ?? host;
}

/**
 * Sources of our articles: `[{ source, channel, views, users, seconds,
 * prevViews, keyEvents }]` by views. `keyEvents` come from the sessions
 * that started on an article (landing_sources).
 */
export function sourceTable(rows, prevRows, landingSources) {
  const agg = (list) => {
    const m = new Map();
    for (const { dims, values } of list ?? []) {
      const source = dims[1] || "(not set)";
      const a = m.get(source) ?? {
        source,
        channel: channelOf(dims[2]),
        views: 0,
        users: 0,
        seconds: 0,
      };
      a.views += values[0] ?? 0;
      a.users += values[1] ?? 0;
      a.seconds += values[2] ?? 0;
      m.set(source, a);
    }
    return m;
  };
  const now = agg(rows);
  const before = prevRows ? agg(prevRows) : null;
  const events = new Map();
  for (const { dims, values } of landingSources ?? []) {
    events.set(dims[1], (events.get(dims[1]) ?? 0) + (values[1] ?? 0));
  }
  return [...now.values()]
    .map((a) => ({
      ...a,
      prevViews: before ? (before.get(a.source)?.views ?? 0) : null,
      keyEvents: events.get(a.source) ?? 0,
    }))
    .sort((x, y) => y.views - x.views);
}

// ---------------------------------------------------------------------------
// Actions found from the clicked link (Konwersje, D179)

const SOCIAL =
  /(^|\.)(facebook\.com|fb\.com|fb\.me|instagram\.com|linkedin\.com|youtube\.com|youtu\.be|tiktok\.com|x\.com|twitter\.com|pinterest\.[a-z.]+|threads\.net)$/;
const SIGNUP =
  /(^|\.)(forms\.gle|typeform\.com|tally\.so|calendly\.com|cal\.com|booksy\.com|jotform\.com|eventbrite\.[a-z.]+|zcal\.co|forms\.office\.com|znanylekarz\.pl)$/;
const MESSAGE = /(^|\.)(wa\.me|whatsapp\.com|m\.me|t\.me|telegram\.me|signal\.me)$/;

/**
 * What a GA4 event says the reader did: form | file | phone | email |
 * maps | social | signup | message (all actions) or outbound (a plain
 * outbound link, not counted as an action).
 */
export function actionKind(eventName, linkUrl) {
  if (eventName === "form_start") return "form";
  if (eventName === "file_download") return "file";
  const u = String(linkUrl ?? "")
    .trim()
    .toLowerCase();
  if (u.startsWith("tel:") || u.startsWith("callto:")) return "phone";
  if (u.startsWith("mailto:")) return "email";
  if (u.startsWith("sms:")) return "message";
  let url;
  try {
    url = new URL(u.startsWith("http") ? u : `https://${u}`);
  } catch {
    return "outbound";
  }
  const host = url.hostname.replace(/^www\./, "");
  const path = url.pathname;
  if (
    host === "maps.app.goo.gl" ||
    host.startsWith("maps.google.") ||
    (/^google\.[a-z.]+$/.test(host) && path.startsWith("/maps")) ||
    (host === "goo.gl" && path.startsWith("/maps")) ||
    host === "waze.com" ||
    host === "ul.waze.com"
  ) {
    return "maps";
  }
  if (host === "docs.google.com" && path.startsWith("/forms")) return "signup";
  if (SIGNUP.test(host)) return "signup";
  if (MESSAGE.test(host)) return "message";
  if (SOCIAL.test(host)) return "social";
  return "outbound";
}
export const ACTION_KINDS = [
  "form",
  "phone",
  "email",
  "maps",
  "file",
  "social",
  "signup",
  "message",
];

/**
 * `landing_actions` rows ([landing, event, linkUrl] → [count]) → counts by
 * action kind, for all articles or one `path`: `{ total, byKind: { phone: 3,
 * … }, byPath: Map path → { total, byKind } }`.
 */
export function actionCounts(rows, path = null) {
  const blank = () => ({ total: 0, byKind: {} });
  const out = { ...blank(), byPath: new Map() };
  for (const { dims, values } of rows ?? []) {
    if (path && dims[0] !== path) continue;
    const kind = actionKind(dims[1], dims[2]);
    if (!ACTION_KINDS.includes(kind)) continue;
    const n = values[0] ?? 0;
    out.total += n;
    out.byKind[kind] = (out.byKind[kind] ?? 0) + n;
    const p = out.byPath.get(dims[0]) ?? blank();
    p.total += n;
    p.byKind[kind] = (p.byKind[kind] ?? 0) + n;
    out.byPath.set(dims[0], p);
  }
  return out;
}

/** Kinds sorted by count: [[kind, n], …]. */
export const topKinds = (byKind) => Object.entries(byKind ?? {}).sort((a, b) => b[1] - a[1]);

/**
 * The links clicked in articles (`links` rows: [path, event, linkUrl] →
 * [count]) by link: `[{ url, kind, clicks }]`.
 */
export function clickedLinks(rows) {
  const m = new Map();
  for (const { dims, values } of rows ?? []) {
    const url = dims[2] || "";
    if (!url || url === "(not set)") continue;
    const a = m.get(url) ?? { url, kind: actionKind(dims[1], url), clicks: 0 };
    a.clicks += values[0] ?? 0;
    m.set(url, a);
  }
  return [...m.values()].sort((a, b) => b.clicks - a.clicks);
}

// ---------------------------------------------------------------------------
// Key events (Konwersje)

const NOT_SET = "(not set)";

// GA4's recommended key event names the panel names in words
// (Analytics.subpages.events); any other name shows as it is.
export const KNOWN_EVENTS = [
  "generate_lead",
  "purchase",
  "sign_up",
  "contact",
  "form_submit",
  "close_convert_lead",
  "qualify_lead",
  "begin_checkout",
  "add_to_cart",
  "phone_call",
  "click_to_call",
];

/**
 * The customer's key events: `[{ name, ours, site, counted }]`. `site`:
 * the whole site (site_key_events: [event, page, source] → [n]); `ours`:
 * in sessions that started on an article (landing_key_events: [landing,
 * event] → [n]). An event is not counted when none of it has a page (D179:
 * imported into Analytics from outside the site, e.g. "purchase" with
 * source "(unassigned imported)").
 */
export function keyEventTable(siteRows, landingRows) {
  const m = new Map();
  const get = (name) => {
    if (!m.has(name)) m.set(name, { name, ours: 0, site: 0, withPage: 0 });
    return m.get(name);
  };
  for (const { dims, values } of siteRows ?? []) {
    const e = get(dims[0]);
    const n = values[0] ?? 0;
    e.site += n;
    if (dims[1] && dims[1] !== NOT_SET) e.withPage += n;
  }
  for (const { dims, values } of landingRows ?? []) {
    // Visits without a known landing page are not "after an article" or a
    // page of the site (imported key events land there on the whole site).
    if (isNotSetPath(dims[0])) continue;
    get(dims[1]).ours += values[0] ?? 0;
  }
  return [...m.values()]
    .map(({ withPage, ...e }) => ({ ...e, counted: withPage > 0 || e.ours > 0 }))
    .sort((a, b) => b.ours - a.ours || b.site - a.site);
}

/** GA4's "(not set)" as a page, before or after pathKey. */
export const isNotSetPath = (p) => p === NOT_SET || p === `/${NOT_SET}`;

/**
 * Counted key events (imported ones left out) by session source, from
 * site_key_events ([event, page, source] → [n]): Map source → n.
 */
export function countedBySource(siteRows) {
  const counted = new Set(
    keyEventTable(siteRows, null)
      .filter((e) => e.counted)
      .map((e) => e.name),
  );
  const out = new Map();
  for (const { dims, values } of siteRows ?? []) {
    if (!counted.has(dims[0])) continue;
    const source = dims[2] || NOT_SET;
    out.set(source, (out.get(source) ?? 0) + (values[0] ?? 0));
  }
  return out;
}

/** Map source → n as `landing_sources`-shaped rows ([path, source] → [0, n]) for sourceTable. */
export const sourceEventRows = (bySource) =>
  [...(bySource ?? [])].map(([source, n]) => ({ dims: ["", source], values: [0, n] }));

/** Key events per article (landing_key_events), counted events only: Map path → n. */
export function keyEventsByPath(landingRows, counted = null) {
  const out = new Map();
  for (const { dims, values } of landingRows ?? []) {
    if (counted && !counted.has(dims[1])) continue;
    out.set(dims[0], (out.get(dims[0]) ?? 0) + (values[0] ?? 0));
  }
  return out;
}

// ---------------------------------------------------------------------------
// Readers

// Cities that are data centres or known bot traffic in GA4 (D180), lower case.
export const BOT_CITIES = new Set([
  "kashgar",
  "lanzhou",
  "boardman",
  "prineville",
  "ashburn",
  "the dalles",
  "council bluffs",
  "moncks corner",
  "lenoir",
  "pryor",
  "quincy",
  "forest city",
  "altoona",
  "papillion",
]);
export const isBotCity = (city) => BOT_CITIES.has(String(city ?? "").toLowerCase());

// GA4 names Polish places in English; the panel shows them in Polish.
const PLACE_PL = {
  warsaw: "Warszawa",
  krakow: "Kraków",
  cracow: "Kraków",
  wroclaw: "Wrocław",
  poznan: "Poznań",
  gdansk: "Gdańsk",
  lodz: "Łódź",
  bialystok: "Białystok",
  czestochowa: "Częstochowa",
  torun: "Toruń",
  rzeszow: "Rzeszów",
  "bielsko-biala": "Bielsko-Biała",
  "zielona gora": "Zielona Góra",
  "ruda slaska": "Ruda Śląska",
  "gorzow wielkopolski": "Gorzów Wielkopolski",
  elblag: "Elbląg",
  plock: "Płock",
  walbrzych: "Wałbrzych",
  wloclawek: "Włocławek",
  tarnow: "Tarnów",
  chorzow: "Chorzów",
  swarzedz: "Swarzędz",
  lubon: "Luboń",
  kornik: "Kórnik",
  pila: "Piła",
  "ostrow wielkopolski": "Ostrów Wielkopolski",
  "jastrzebie-zdroj": "Jastrzębie-Zdrój",
  "dabrowa gornicza": "Dąbrowa Górnicza",
  "nowy sacz": "Nowy Sącz",
  "jelenia gora": "Jelenia Góra",
  slupsk: "Słupsk",
  "piotrkow trybunalski": "Piotrków Trybunalski",
  suwalki: "Suwałki",
  zamosc: "Zamość",
  "starogard gdanski": "Starogard Gdański",
  swinoujscie: "Świnoujście",
  swietochlowice: "Świętochłowice",
  london: "Londyn",
  vienna: "Wiedeń",
  prague: "Praga",
  munich: "Monachium",
  cologne: "Kolonia",
  brussels: "Bruksela",
  copenhagen: "Kopenhaga",
  rome: "Rzym",
  paris: "Paryż",
  "greater poland voivodeship": "wielkopolskie",
  "masovian voivodeship": "mazowieckie",
  "lesser poland voivodeship": "małopolskie",
  "silesian voivodeship": "śląskie",
  "lower silesian voivodeship": "dolnośląskie",
  "pomeranian voivodeship": "pomorskie",
  "west pomeranian voivodeship": "zachodniopomorskie",
  "kuyavian-pomeranian voivodeship": "kujawsko-pomorskie",
  "lodz voivodeship": "łódzkie",
  "lublin voivodeship": "lubelskie",
  "subcarpathian voivodeship": "podkarpackie",
  "podkarpackie voivodeship": "podkarpackie",
  "podlaskie voivodeship": "podlaskie",
  "warmian-masurian voivodeship": "warmińsko-mazurskie",
  "lubusz voivodeship": "lubuskie",
  "opole voivodeship": "opolskie",
  "holy cross voivodeship": "świętokrzyskie",
  "swietokrzyskie voivodeship": "świętokrzyskie",
  "świętokrzyskie voivodeship": "świętokrzyskie",
};
/** A GA4 city or region in Polish when we know it, else as given. */
export const placeName = (name) => PLACE_PL[String(name ?? "").toLowerCase()] ?? name;

/**
 * `cities` rows ([city, region, country] → [users, seconds]) without bots
 * and unknown places: `{ cities: [{ city, region, users, seconds }], total,
 * known, topRegion: { region, users } | null }`. `total` counts everyone
 * except bots (unknown places included), so shares add up to the readers.
 */
export function cityTable(rows) {
  const m = new Map();
  let total = 0;
  const regions = new Map();
  for (const { dims, values } of rows ?? []) {
    const [city, region] = dims;
    if (isBotCity(city)) continue;
    const users = values[0] ?? 0;
    total += users;
    if (!city || city === NOT_SET) continue;
    const key = `${city}|${region}`;
    const a = m.get(key) ?? {
      city: placeName(city),
      region: placeName(region),
      users: 0,
      seconds: 0,
    };
    a.users += users;
    a.seconds += values[1] ?? 0;
    m.set(key, a);
    if (region && region !== NOT_SET) {
      regions.set(region, (regions.get(region) ?? 0) + users);
    }
  }
  const cities = [...m.values()].sort((a, b) => b.users - a.users);
  const [top] = [...regions].sort((a, b) => b[1] - a[1]);
  return {
    cities,
    total,
    topRegion: top ? { region: placeName(top[0]), users: top[1] } : null,
  };
}

/** `page_cities` rows ([path, city, country] → [users]) of one article, bots left out. */
export function pageCities(rows, path) {
  const m = new Map();
  let total = 0;
  for (const { dims, values } of rows ?? []) {
    if (dims[0] !== path || isBotCity(dims[1])) continue;
    const users = values[0] ?? 0;
    total += users;
    if (!dims[1] || dims[1] === NOT_SET) continue;
    const city = placeName(dims[1]);
    m.set(city, (m.get(city) ?? 0) + users);
  }
  return {
    total,
    cities: [...m].map(([city, users]) => ({ city, users })).sort((a, b) => b.users - a.users),
  };
}

/** `hours` rows ([dayOfWeek "0"=Sunday, hour "00"]) → 7×24 views, Monday first. */
export function hourGrid(rows) {
  const grid = Array.from({ length: 7 }, () => Array(24).fill(0));
  for (const { dims, values } of rows ?? []) {
    const dow = Number(dims[0]);
    const hour = Number(dims[1]);
    if (!(dow >= 0 && dow <= 6 && hour >= 0 && hour <= 23)) continue;
    grid[(dow + 6) % 7][hour] += values[0] ?? 0;
  }
  return grid;
}

// ---------------------------------------------------------------------------
// Loading

/**
 * Our published articles with a public address: `[{ id, title, url, key,
 * publishAt, publishDay, keyword, groupId, groupName }]`, newest first.
 */
export async function ourArticles(site, db = getDb()) {
  const rows = await db
    .select({
      id: articles.id,
      wpPermalink: articles.wpPermalink,
      publishAt: articles.publishAt,
      title: articleVersions.title,
      primaryKeyword: calendarItems.primaryKeyword,
      customerKeyword: calendarItems.customerKeyword,
      groupId: keywordClusters.id,
      groupName: keywordClusters.name,
    })
    .from(articles)
    .leftJoin(articleVersions, eq(articleVersions.id, articles.publishedVersionId))
    .leftJoin(calendarItems, eq(calendarItems.id, articles.calendarItemId))
    .leftJoin(keywordClusters, eq(keywordClusters.id, calendarItems.clusterId))
    // A post taken over from WordPress isn't ours (D158).
    .where(
      and(
        eq(articles.siteId, site.id),
        eq(articles.status, "published"),
        eq(articles.origin, "app"),
      ),
    )
    .orderBy(asc(articles.publishAt));
  const out = [];
  const seen = new Set();
  for (const r of rows) {
    if (!r.wpPermalink) continue;
    const url = toPublicUrl(site, r.wpPermalink);
    const key = urlPathKey(url);
    if (!key || key === "/" || seen.has(key)) continue;
    seen.add(key);
    out.push({
      id: r.id,
      title: r.title || key,
      url,
      key,
      publishAt: r.publishAt,
      publishDay: ymd(r.publishAt ? new Date(r.publishAt) : null),
      keyword: r.customerKeyword || r.primaryKeyword || null,
      groupId: r.groupId ?? null,
      groupName: r.groupName ?? null,
    });
  }
  return out.reverse();
}

/** ga_page_stats of the site and scope → Map path → { [period]: row }. */
async function pageStats(siteId, periods, db, scope = "ours") {
  const rows = await db
    .select()
    .from(gaPageStats)
    .where(
      and(
        eq(gaPageStats.siteId, siteId),
        eq(gaPageStats.scope, scope),
        inArray(gaPageStats.period, periods),
      ),
    );
  const out = new Map();
  for (const r of rows) {
    if (!out.has(r.pagePath)) out.set(r.pagePath, {});
    out.get(r.pagePath)[r.period] = r;
  }
  return out;
}

/** ga_reports of the site and scope → { [period]: { [kind]: rows } }. */
async function reports(siteId, periods, kinds, db, scope = "ours") {
  const rows = await db
    .select({ period: gaReports.period, kind: gaReports.kind, rows: gaReports.rows })
    .from(gaReports)
    .where(
      and(
        eq(gaReports.siteId, siteId),
        eq(gaReports.scope, scope),
        inArray(gaReports.period, periods),
        inArray(gaReports.kind, kinds),
      ),
    );
  const out = Object.fromEntries(periods.map((p) => [p, {}]));
  for (const r of rows) out[r.period][r.kind] = r.rows ?? [];
  return out;
}

/** ga_daily rows of `paths` from `from` on ("" = the whole site). */
async function daily(siteId, paths, from, db) {
  if (!paths.length) return [];
  return db
    .select({
      pagePath: gaDaily.pagePath,
      day: gaDaily.day,
      views: gaDaily.views,
      users: gaDaily.users,
      engagementSeconds: gaDaily.engagementSeconds,
      sessions: gaDaily.sessions,
      keyEvents: gaDaily.keyEvents,
      channels: gaDaily.channels,
    })
    .from(gaDaily)
    .where(
      and(eq(gaDaily.siteId, siteId), inArray(gaDaily.pagePath, paths), gte(gaDaily.day, from)),
    );
}

/** Search Console's numbers of our articles (null without Search Console). */
async function searchConsole(siteId, db) {
  const [row] = await db
    .select({
      articlePages: gscLists.articlePages,
      periodEnd: gscLists.periodEnd,
      status: googleConnections.status,
      dataThrough: googleConnections.dataThrough,
    })
    .from(gscLists)
    .innerJoin(googleConnections, eq(googleConnections.siteId, gscLists.siteId))
    .where(eq(gscLists.siteId, siteId));
  if (!row || row.status !== "connected") return null;
  return {
    pages: row.articlePages ?? {},
    through: ymd(row.dataThrough) ?? ymd(row.periodEnd),
  };
}

const DAY_MS = 86_400_000;

/** A `date` column as "YYYY-MM-DD", whether the driver gives a string or a Date. */
export function ymd(v) {
  if (v == null) return null;
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v.toISOString().slice(0, 10);
  const s = String(v).slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null;
}
const keepFrom = (through) => addDays(through, -(DAILY_KEEP_DAYS - 1));

// ---------------------------------------------------------------------------
// Scope (step 18, D181): "site" = the whole site, "ours" = our articles.

// The subpages with the "Cała strona / Nasze artykuły" switch.
export const SCOPES = ["site", "ours"];
// The default once an article is out (D181: the whole site).
export const DEFAULT_SCOPE = "site";
// "Rosną najszybciej" on the whole site: pages need this many views before.
export const SITE_GROWING_MIN_VIEWS = 20;

/**
 * The scope a subpage shows: always the whole site before our first
 * article; after it the one asked for (URL or cookie), else DEFAULT_SCOPE.
 */
export function pickScope(asked, articleCount) {
  if (!articleCount) return "site";
  return SCOPES.includes(asked) ? asked : DEFAULT_SCOPE;
}

// Separators between a page's title and the site's name ("Tytuł – Firma").
const TITLE_TAIL = /\s+[-–—|·•]\s+([^-–—|·•]+)$/;

/**
 * `titles` rows ([path, title] → [views]) → Map path → title: the title
 * most views had, without the site's name at the end when most titles end
 * with the same one.
 */
export function pageTitles(rows) {
  const best = new Map();
  for (const { dims, values } of rows ?? []) {
    const [path, title] = dims;
    if (!title || title === NOT_SET) continue;
    const views = values[0] ?? 0;
    const b = best.get(path);
    if (!b || views > b.views) best.set(path, { title: String(title).trim(), views });
  }
  const tails = new Map();
  for (const { title } of best.values()) {
    const m = title.match(TITLE_TAIL);
    if (m) tails.set(m[1], (tails.get(m[1]) ?? 0) + 1);
  }
  const [common] = [...tails].sort((a, b) => b[1] - a[1]);
  const cut = common && common[1] >= Math.max(2, best.size / 2) ? common[0] : null;
  const out = new Map();
  for (const [path, { title }] of best) {
    const m = cut ? title.match(TITLE_TAIL) : null;
    const short = m && m[1] === cut ? title.slice(0, m.index).trim() : title;
    out.set(path, short || title);
  }
  return out;
}

/** The public address of a path on the site, or null. */
function pageUrl(site, key) {
  try {
    return new URL(key, site.url).href;
  } catch {
    return null;
  }
}

/**
 * Site pages as list items, by path: our article when the path is one
 * (it opens its Analityka page), else `{ id: path, key, title, url,
 * isPage: true }` (it opens the page on the site).
 */
export function sitePageItems(site, articlesList, paths, titles) {
  const ours = new Map(articlesList.map((a) => [a.key, a]));
  const out = new Map();
  for (const key of paths) {
    if (key == null || out.has(key) || isNotSetPath(key)) continue;
    out.set(
      key,
      ours.get(key) ?? {
        id: key,
        key,
        title: titles?.get(key) ?? key,
        url: pageUrl(site, key),
        isPage: true,
        publishDay: null,
      },
    );
  }
  return out;
}

/** Counted key events of a site_key_events report (imported ones left out). */
export function countedKeyEvents(rows) {
  return keyEventTable(rows, null)
    .filter((e) => e.counted)
    .reduce((n, e) => n + e.site, 0);
}

/** The site-scope `landing_total` row → { landingSessions, landingEngaged, landingViews, landingKeyEvents }. */
export function landingTotals(rows) {
  const v = rows?.[0]?.values ?? [];
  return {
    landingSessions: v[0] ?? 0,
    landingEngaged: v[1] ?? 0,
    landingViews: v[2] ?? 0,
    landingKeyEvents: v[3] ?? 0,
  };
}

/** Page titles of the site (from the 3-month report). */
async function siteTitles(siteId, db) {
  const rep = await reports(siteId, ["last90"], ["titles"], db, "site");
  return pageTitles(rep.last90?.titles);
}

/**
 * What every subpage needs: `{ state, conn }` when GA4 isn't ready, else
 * `{ state: "ready", conn, articles, through, sinceDate, period, gsc,
 * scope, canSwitch }` (`period` from pickPeriod). `scoped`: a subpage with
 * the scope switch (D181); the others (Artykuły, one article) are about our
 * articles only and `empty` when there is no published article.
 */
export async function analyticsBase(
  site,
  periodParam,
  db = getDb(),
  { scoped = false, scope = null } = {},
) {
  const { state, conn } = await gaState(site, db);
  if (state !== "ready") return { state, conn };
  const list = await ourArticles(site, db);
  const through =
    ymd(conn.dailyThrough) ?? ymd(conn.dataThrough) ?? ymd(new Date(Date.now() - DAY_MS));
  const sinceDate = ymd(conn.sinceDate);
  const chosen = scoped ? pickScope(scope, list.length) : "ours";
  return {
    state,
    conn,
    articles: list,
    empty: chosen === "ours" && list.length === 0,
    scope: chosen,
    canSwitch: scoped && list.length > 0,
    through,
    sinceDate,
    period: pickPeriod(periodParam, { sinceDate, through }),
    gsc: await searchConsole(site.id, db),
    gaThrough: ymd(conn.dataThrough) ?? through,
  };
}

const periodsOf = (p) => [p.cur, ...(p.prev ? [p.prev] : [])];

/** Per-article numbers of a period: { stats, prevStats, conversions, change, … }. */
function articleRows(base, stats, extra = {}) {
  const { period, gsc } = base;
  return base.articles.map((a) => {
    const s = stats.get(a.key) ?? {};
    const cur = s[period.cur] ?? null;
    const prev = period.prev ? (s[period.prev] ?? null) : null;
    const views = cur?.views ?? 0;
    // A change only for articles that were out for all of the period before.
    const comparable = period.prev && a.publishDay && a.publishDay < period.prevStart;
    const search = gsc?.pages?.[a.key] ?? null;
    const channels = groupChannels(cur?.channels);
    return {
      ...a,
      views,
      users: cur?.users ?? 0,
      seconds: cur?.engagementSeconds ?? 0,
      perUser: perUser(cur),
      prevViews: prev?.views ?? null,
      change: comparable ? changePct(views, prev?.views ?? 0) : null,
      isNew: Boolean(period.prev && a.publishDay && a.publishDay >= period.start),
      done: cur?.users ? share(cur.scrolledUsers, cur.users) : null,
      searchShare: views ? share(channels.search, views) : null,
      position: search?.position ?? null,
      prevPosition: search?.prevPosition ?? null,
      conversions: cur?.landingKeyEvents ?? 0,
      landingSessions: cur?.landingSessions ?? 0,
      since: s.since ?? null,
      ...extra[a.key],
    };
  });
}

/** Per-page numbers of the whole site (items from sitePageItems). */
function siteRows(base, stats, items) {
  const { period } = base;
  return [...items.values()].map((p) => {
    const s = stats.get(p.key) ?? {};
    const cur = s[period.cur] ?? null;
    const prev = period.prev ? (s[period.prev] ?? null) : null;
    const views = cur?.views ?? 0;
    return {
      ...p,
      views,
      users: cur?.users ?? 0,
      seconds: cur?.engagementSeconds ?? 0,
      perUser: perUser(cur),
      prevViews: prev?.views ?? null,
      // Below the top pages before (or new): no change to show.
      change: prev?.views ? changePct(views, prev.views) : null,
      isNew: false,
      done: cur?.users ? share(cur.scrolledUsers, cur.users) : null,
      position: null,
      prevPosition: null,
      conversions: cur?.landingKeyEvents ?? 0,
      landingSessions: cur?.landingSessions ?? 0,
      since: s.since ?? null,
    };
  });
}

// ---------------------------------------------------------------------------
// Pages

/** Podsumowanie (scope: "site" or "ours", D181). */
export async function getOverview(site, periodParam, scopeParam, db = getDb()) {
  const base = await analyticsBase(site, periodParam, db, { scoped: true, scope: scopeParam });
  if (base.state !== "ready" || base.empty) return base;
  const { period, through, conn, scope } = base;
  const isSite = scope === "site";
  const keys = base.articles.map((a) => a.key);
  const periods = [...new Set([...periodsOf(period), "last28", "prev28"])];
  const [stats, rep, keyRep, titles, oursRep] = await Promise.all([
    pageStats(site.id, periods, db, scope),
    reports(site.id, periodsOf(period), ["ours", "sources", "landing_actions"], db, scope),
    isSite ? reports(site.id, periodsOf(period), ["site_key_events"], db, "site") : null,
    isSite ? siteTitles(site.id, db) : null,
    isSite && keys.length ? reports(site.id, [period.cur], ["ours"], db) : null,
  ]);
  // Weeks reach back at most as far as ga_daily keeps days.
  const chartFrom = [period.start, keepFrom(through)].sort().at(-1);
  const from = period.key === "28" ? addDays(through, -55) : mondayOf(chartFrom);
  const sparkFrom = addDays(through, -(SPARK_WEEKS * 7 + 7));
  const rows = isSite
    ? await daily(site.id, [""], from, db)
    : await daily(site.id, keys, from < sparkFrom ? from : sparkFrom, db);
  const days = byDay(rows);

  const ours = oursTotals(rep[period.cur]?.ours);
  const prevOurs = period.prev ? oursTotals(rep[period.prev]?.ours) : null;
  const siteTotals = isSite ? ours : (conn.totals?.[period.cur] ?? null);
  const items = isSite
    ? sitePageItems(site, base.articles, stats.keys(), titles)
    : new Map(base.articles.map((a) => [a.key, a]));
  const list = [...items.values()];
  const all = isSite ? siteRows(base, stats, items) : articleRows(base, stats);
  const conversions = isSite
    ? countedKeyEvents(keyRep[period.cur]?.site_key_events)
    : all.reduce((n, a) => n + a.conversions, 0);
  const prevConversions = !period.prev
    ? null
    : isSite
      ? countedKeyEvents(keyRep[period.prev]?.site_key_events)
      : base.articles.reduce(
          (n, a) => n + (stats.get(a.key)?.[period.prev]?.landingKeyEvents ?? 0),
          0,
        );
  const actions = actionCounts(rep[period.cur]?.landing_actions);

  // "Co się zmieniło": always the last 28 days against the 28 before.
  const p28 = pickPeriod("28", base);
  const moves = list
    // Our articles only when out for all of the 28 days before; other pages always.
    .filter((a) => (isSite && !a.publishDay) || (a.publishDay && a.publishDay < p28.prevStart))
    .map((a) => {
      const s = stats.get(a.key) ?? {};
      const now = s.last28?.views ?? 0;
      const before = s.prev28?.views ?? 0;
      return { ...a, now, before, change: changePct(now, before) };
    })
    .filter((m) => m.change != null);
  const growMin = isSite ? SITE_GROWING_MIN_VIEWS : GROWING_MIN_VIEWS;
  const growing = moves
    .filter((m) => m.before >= growMin && m.change > 0)
    .sort((a, b) => b.change - a.change)
    .slice(0, 3);
  const losing = moves
    .filter((m) => m.before >= LOSING_MIN_VIEWS && m.change < 0)
    .sort((a, b) => a.change - b.change)
    .slice(0, 3);
  const leading = list
    .map((a) => ({ ...a, count: stats.get(a.key)?.last28?.landingKeyEvents ?? 0 }))
    .filter((a) => a.count > 0)
    .sort((a, b) => b.count - a.count)
    .slice(0, 3);

  const byPath = new Map();
  for (const r of rows) {
    if (!byPath.has(r.pagePath)) byPath.set(r.pagePath, []);
    byPath.get(r.pagePath).push(r);
  }
  const top = all
    .sort((a, b) => b.views - a.views || (b.since?.views ?? 0) - (a.since?.views ?? 0))
    .slice(0, 7)
    .map((a) => ({ ...a, spark: isSite ? null : sparkWeeks(byDay(byPath.get(a.key)), through) }));

  // Our articles' share of the site: always against the whole site.
  const oursForShare = isSite ? (oursRep ? oursTotals(oursRep[period.cur]?.ours) : null) : ours;

  return {
    ...base,
    kpis: {
      views: ours.views,
      prevViews: prevOurs?.views ?? null,
      users: ours.users,
      prevUsers: prevOurs?.users ?? null,
      perUser: perUser(ours),
      sitePerUser: perUser(siteTotals),
      conversions,
      prevConversions,
      actions: actions.total,
    },
    chart:
      period.key === "28"
        ? {
            kind: "daily",
            days: dailyLine(days, through),
            published: base.articles
              .map((a) => a.publishDay)
              .filter((d) => d && d >= period.start && d <= through),
          }
        : {
            kind: "weekly",
            weeks: weeklyBars(days, chartFrom, through),
            cut: chartFrom > period.start,
          },
    growing,
    losing,
    leading,
    channels: channelViews(rep[period.cur]?.sources),
    share: oursForShare
      ? {
          ours: oursForShare.views,
          site: siteTotals?.views ?? 0,
          oursPerUser: perUser(oursForShare),
          sitePerUser: perUser(siteTotals),
        }
      : null,
    top,
    count: base.articles.length,
  };
}

/** Artykuły: every article with its numbers, and the topic groups. */
export async function getArticles(site, periodParam, db = getDb()) {
  const base = await analyticsBase(site, periodParam, db);
  if (base.state !== "ready" || base.empty) return base;
  const { period, through } = base;
  const stats = await pageStats(site.id, [...periodsOf(period), "since"], db);
  const rows = articleRows(base, stats);
  const groups = new Map();
  for (const a of rows) {
    const k = a.groupId ?? "";
    const g = groups.get(k) ?? {
      id: a.groupId,
      name: a.groupName,
      count: 0,
      views: 0,
      prevViews: 0,
      comparable: 0,
      users: 0,
      seconds: 0,
      conversions: 0,
    };
    g.count += 1;
    g.views += a.views;
    if (a.change != null) {
      g.comparable += a.views;
      g.prevViews += a.prevViews ?? 0;
    }
    g.users += a.users;
    g.seconds += a.seconds;
    g.conversions += a.conversions;
    groups.set(k, g);
  }
  const p28start = addDays(through, -27);
  return {
    ...base,
    rows,
    groups: [...groups.values()]
      .map((g) => ({
        ...g,
        change: period.prev ? changePct(g.comparable, g.prevViews) : null,
        perUser: g.users ? Math.round(g.seconds / g.users) : 0,
      }))
      .sort((a, b) => b.views - a.views),
    hasGroups: rows.some((a) => a.groupId),
    kpis: {
      published: rows.length,
      recent: rows.filter((a) => a.publishDay && a.publishDay >= p28start).length,
      read: rows.filter((a) => a.views > 0).length,
      firstPage: base.gsc
        ? rows.filter((a) => a.position != null && a.position <= 10).length
        : null,
      withConversions: rows.filter((a) => a.conversions > 0).length,
      conversions: rows.reduce((n, a) => n + a.conversions, 0),
    },
  };
}

/** One article: numbers, weeks since publication, phrases, sources, cities. */
export async function getArticle(site, articleId, db = getDb()) {
  const base = await analyticsBase(site, "28", db);
  if (base.state !== "ready") return base;
  const article = base.articles.find((a) => a.id === articleId);
  if (!article) return { ...base, article: null };
  const { through } = base;
  const [stats, rep, siteRep] = await Promise.all([
    pageStats(site.id, ["last28", "prev28", "since"], db),
    reports(
      site.id,
      ["last28"],
      ["sources", "page_cities", "landing_key_events", "landing_actions"],
      db,
    ),
    reports(site.id, ["last28"], ["site_key_events"], db, "site"),
  ]);
  const [row] = articleRows({ ...base, articles: [article] }, stats);
  const from = article.publishDay
    ? [article.publishDay, keepFrom(through)].sort().at(-1)
    : keepFrom(through);
  const days = byDay(await daily(site.id, [article.key], from, db));
  const r = rep.last28 ?? {};
  const table = keyEventTable(siteRep.last28?.site_key_events, r.landing_key_events);
  const counted = new Set(table.filter((e) => e.counted).map((e) => e.name));
  const events = new Map();
  for (const { dims, values } of r.landing_key_events ?? []) {
    if (dims[0] !== article.key || !counted.has(dims[1])) continue;
    events.set(dims[1], (events.get(dims[1]) ?? 0) + (values[0] ?? 0));
  }
  const stat = stats.get(article.key) ?? {};
  return {
    ...base,
    article: row,
    sinceViews: stat.since?.views ?? null,
    sinceUsers: stat.since?.users ?? null,
    sitePerUser: perUser(base.conn.totals?.last28),
    weeks: weeklyBars(days, from, through),
    search: base.gsc?.pages?.[article.key] ?? null,
    channels: channelViews(r.sources, article.key),
    cities: pageCities(r.page_cities, article.key),
    events: [...events].sort((a, b) => b[1] - a[1]),
    actions: actionCounts(r.landing_actions, article.key),
  };
}

/** Źródła ruchu (scope: "site" or "ours"). */
export async function getSources(site, periodParam, scopeParam, db = getDb()) {
  const base = await analyticsBase(site, periodParam, db, { scoped: true, scope: scopeParam });
  if (base.state !== "ready" || base.empty) return base;
  const { period, through, scope } = base;
  const isSite = scope === "site";
  const [rep, titles, keyRep] = await Promise.all([
    reports(
      site.id,
      periodsOf(period),
      ["sources", "landing_sources", "campaigns", ...(isSite ? ["ai_pages"] : [])],
      db,
      scope,
    ),
    isSite ? siteTitles(site.id, db) : null,
    isSite ? reports(site.id, [period.cur], ["site_key_events"], db, "site") : null,
  ]);
  const cur = rep[period.cur] ?? {};
  const prev = period.prev ? (rep[period.prev] ?? {}) : null;
  const channels = channelViews(cur.sources);
  const prevChannels = prev ? channelViews(prev.sources) : null;
  // From a Monday, so the first week of "Kanały w czasie" is whole (F3).
  const from = mondayOf(
    period.key === "all"
      ? [period.start, keepFrom(through)].sort().at(-1)
      : addDays(through, -(SPARK_WEEKS * 7 + 6)),
  );
  const days = byDay(
    await daily(site.id, isSite ? [""] : base.articles.map((a) => a.key), from, db),
  );
  // AI assistants by page: the site's ai_pages, or our articles' sources.
  const aiRows = isSite ? (cur.ai_pages ?? []) : (cur.sources ?? []);
  const titlesOf = isSite
    ? sitePageItems(
        site,
        base.articles,
        aiRows.map((r) => r.dims[0]),
        titles,
      )
    : new Map(base.articles.map((a) => [a.key, a]));
  const ai = new Map();
  for (const { dims, values } of aiRows) {
    if (channelOf(dims[2]) !== "ai") continue;
    const a = titlesOf.get(dims[0]);
    if (!a) continue;
    const e = ai.get(a.key) ?? { ...a, views: 0, names: new Map() };
    e.views += values[0] ?? 0;
    const name = aiName(dims[1]);
    e.names.set(name, (e.names.get(name) ?? 0) + (values[0] ?? 0));
    ai.set(a.key, e);
  }
  const campaigns = (cur.campaigns ?? [])
    .filter(({ dims }) => dims[0] && !/^\(.*\)$/.test(dims[0]))
    .map(({ dims, values }) => ({
      name: dims[0],
      source: dims[1],
      sessions: values[0] ?? 0,
      keyEvents: values[1] ?? 0,
    }))
    .sort((a, b) => b.sessions - a.sessions);
  return {
    ...base,
    channels,
    prevChannels,
    total: Object.values(channels).reduce((n, v) => n + v, 0),
    sources: sourceTable(
      cur.sources,
      prev?.sources ?? null,
      // The whole site: counted key events by source (imported ones left out).
      isSite
        ? sourceEventRows(countedBySource(keyRep?.[period.cur]?.site_key_events))
        : cur.landing_sources,
    ),
    weeks: weeklyChannels(days, from, through),
    ai: [...ai.values()]
      .map((e) => ({ ...e, names: [...e.names].sort((a, b) => b[1] - a[1]).map(([n]) => n) }))
      .sort((a, b) => b.views - a.views),
    campaigns,
  };
}

/** Czytelnicy (scope: "site" or "ours"). */
export async function getReaders(site, periodParam, scopeParam, db = getDb()) {
  const base = await analyticsBase(site, periodParam, db, { scoped: true, scope: scopeParam });
  if (base.state !== "ready" || base.empty) return base;
  const { period, scope } = base;
  const rep = await reports(
    site.id,
    periodsOf(period),
    ["ours", "devices", "returning", "cities", "hours"],
    db,
    scope,
  );
  const cur = rep[period.cur] ?? {};
  const ours = oursTotals(cur.ours);
  const prevOurs = period.prev ? oursTotals(rep[period.prev]?.ours) : null;
  const pick = (rows, map) =>
    (rows ?? [])
      .map(({ dims, values }) => ({
        key: map(dims[0]),
        users: values[0] ?? 0,
        seconds: values[1] ?? 0,
        third: values[2] ?? 0,
      }))
      .filter((r) => r.key && r.users > 0);
  const merge = (list) => {
    const m = new Map();
    for (const r of list) {
      const a = m.get(r.key) ?? { key: r.key, users: 0, seconds: 0, third: 0 };
      a.users += r.users;
      a.seconds += r.seconds;
      a.third += r.third;
      m.set(r.key, a);
    }
    return [...m.values()].sort((a, b) => b.users - a.users);
  };
  const devices = merge(
    pick(cur.devices, (d) =>
      ["mobile", "desktop", "tablet", "smart tv"].includes(d) ? d : "other",
    ),
  );
  const returning = merge(
    pick(cur.returning, (d) => (d === "new" || d === "returning" ? d : null)),
  );
  return {
    ...base,
    users: ours.users,
    prevUsers: prevOurs?.users ?? null,
    devices,
    returning,
    cities: cityTable(cur.cities),
    hours: hourGrid(cur.hours),
  };
}

/** Zaangażowanie (scope: "site" or "ours"). */
export async function getEngagement(site, periodParam, scopeParam, db = getDb()) {
  const base = await analyticsBase(site, periodParam, db, { scoped: true, scope: scopeParam });
  if (base.state !== "ready" || base.empty) return base;
  const { period, conn, scope } = base;
  const isSite = scope === "site";
  const [stats, rep, titles] = await Promise.all([
    pageStats(site.id, periodsOf(period), db, scope),
    reports(
      site.id,
      periodsOf(period),
      ["ours", "next_pages", "links", ...(isSite ? ["landing_total"] : [])],
      db,
      scope,
    ),
    isSite ? siteTitles(site.id, db) : null,
  ]);
  const cur = rep[period.cur] ?? {};
  const ours = oursTotals(cur.ours);
  const prevOurs = period.prev ? oursTotals(rep[period.prev]?.ours) : null;
  const land = isSite
    ? landingTotals(cur.landing_total)
    : sumStats(base.articles.map((a) => stats.get(a.key)?.[period.cur]));
  const prevLand = !period.prev
    ? null
    : isSite
      ? landingTotals(rep[period.prev]?.landing_total)
      : sumStats(base.articles.map((a) => stats.get(a.key)?.[period.prev]));
  const byKey = isSite
    ? sitePageItems(site, base.articles, stats.keys(), titles)
    : new Map(base.articles.map((a) => [a.key, a]));
  const next = (cur.next_pages ?? [])
    .filter(({ dims }) => dims[0] !== dims[1] && byKey.has(dims[0]))
    .map(({ dims, values }) => ({
      from: byKey.get(dims[0]),
      to: byKey.get(dims[1]) ?? null,
      path: dims[1],
      views: values[0] ?? 0,
      users: values[1] ?? 0,
    }))
    .sort((a, b) => b.users - a.users || b.views - a.views)
    .slice(0, 12);
  const rows = (isSite ? siteRows(base, stats, byKey) : articleRows(base, stats))
    .filter((a) => a.users >= 10 && a.done != null)
    .sort((a, b) => b.done - a.done);
  return {
    ...base,
    perUser: perUser(ours),
    sitePerUser: perUser(isSite ? ours : conn.totals?.[period.cur]),
    done: share(ours.scrolledUsers, ours.users),
    prevDone: prevOurs ? share(prevOurs.scrolledUsers, prevOurs.users) : null,
    pagesPerVisit: land.landingSessions ? land.landingViews / land.landingSessions : null,
    prevPagesPerVisit: prevLand?.landingSessions
      ? prevLand.landingViews / prevLand.landingSessions
      : null,
    bounce: land.landingSessions ? 1 - land.landingEngaged / land.landingSessions : null,
    prevBounce: prevLand?.landingSessions
      ? 1 - prevLand.landingEngaged / prevLand.landingSessions
      : null,
    readToEnd: rows,
    next,
    links: clickedLinks(cur.links).slice(0, 15),
  };
}

/** Konwersje (scope: "site" or "ours"). */
export async function getConversions(site, periodParam, scopeParam, db = getDb()) {
  const base = await analyticsBase(site, periodParam, db, { scoped: true, scope: scopeParam });
  if (base.state !== "ready" || base.empty) return base;
  const { period, scope } = base;
  const isSite = scope === "site";
  const [stats, rep, keyRep, titles] = await Promise.all([
    pageStats(site.id, periodsOf(period), db, scope),
    reports(
      site.id,
      [period.cur],
      [
        "landing_key_events",
        "landing_actions",
        "landing_sources",
        ...(isSite ? ["landing_total"] : []),
      ],
      db,
      scope,
    ),
    reports(site.id, periodsOf(period), ["site_key_events"], db, "site"),
    isSite ? siteTitles(site.id, db) : null,
  ]);
  const cur = rep[period.cur] ?? {};
  const events = keyEventTable(keyRep[period.cur]?.site_key_events, cur.landing_key_events);
  if (isSite) events.sort((a, b) => b.site - a.site);
  const counted = new Set(events.filter((e) => e.counted).map((e) => e.name));
  const perPath = keyEventsByPath(cur.landing_key_events, counted);
  const actions = actionCounts(cur.landing_actions);
  const items = isSite
    ? sitePageItems(site, base.articles, stats.keys(), titles)
    : new Map(base.articles.map((a) => [a.key, a]));
  const sessions = isSite
    ? landingTotals(cur.landing_total).landingSessions
    : sumStats(base.articles.map((a) => stats.get(a.key)?.[period.cur])).landingSessions;
  const keyTotal = isSite
    ? countedKeyEvents(keyRep[period.cur]?.site_key_events)
    : [...perPath.values()].reduce((n, v) => n + v, 0);
  const prevKey = !period.prev
    ? null
    : isSite
      ? countedKeyEvents(keyRep[period.prev]?.site_key_events)
      : base.articles.reduce(
          (n, a) => n + (stats.get(a.key)?.[period.prev]?.landingKeyEvents ?? 0),
          0,
        );
  const pageRowsOut = [...items.values()]
    .map((a) => {
      const s = stats.get(a.key)?.[period.cur];
      const act = actions.byPath.get(a.key) ?? { total: 0, byKind: {} };
      return {
        ...a,
        sessions: s?.landingSessions ?? 0,
        keyEvents: perPath.get(a.key) ?? 0,
        actions: act.total,
        top: topKinds(act.byKind)
          .slice(0, 2)
          .map(([k]) => k),
      };
    })
    .filter((a) => a.sessions >= CONVERSION_MIN_SESSIONS)
    .sort((a, b) => b.keyEvents + b.actions - (a.keyEvents + a.actions) || b.sessions - a.sessions);
  const best = [...pageRowsOut].sort(
    (a, b) => b.keyEvents + b.actions - (a.keyEvents + a.actions),
  )[0];
  // The whole site: counted key events by source (imported ones left out);
  // our articles: key events of visits that started on one.
  const sources = isSite ? countedBySource(keyRep[period.cur]?.site_key_events) : new Map();
  for (const { dims, values } of isSite ? [] : (cur.landing_sources ?? [])) {
    const n = values[1] ?? 0;
    if (!n) continue;
    const name = dims[1] || "(not set)";
    sources.set(name, (sources.get(name) ?? 0) + n);
  }
  return {
    ...base,
    events,
    keyTotal,
    prevKey,
    actions,
    sessions,
    rows: isSite ? pageRowsOut.slice(0, 20) : pageRowsOut,
    best: best && best.keyEvents + best.actions > 0 ? best : null,
    sources: [...sources].map(([source, n]) => ({ source, n })).sort((a, b) => b.n - a.n),
  };
}

/**
 * Is `articleId` a post of this site taken over from WordPress (D158)? Its
 * Analityka address has no page of its own; it says where its numbers are
 * instead of "Nie ma takiej strony" (F26).
 */
export async function isAdoptedPost(siteId, articleId, db = getDb()) {
  const [row] = await db
    .select({ origin: articles.origin })
    .from(articles)
    .where(and(eq(articles.siteId, siteId), eq(articles.id, articleId)));
  return row?.origin === "wordpress";
}
