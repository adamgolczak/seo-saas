// Google Search Console (D165, D168, D170 to D172, step 17b).
//
//   google_connections  one per site (D171): the Google account's refresh
//                       token (AES-256-GCM, SITE_SECRET_KEYS), the chosen
//                       Search Console property, and the verification steps
//                       when the app adds the property itself (D170).
//   gsc_weeks           one row per site and complete week (Monday–Sunday,
//                       Google's dates, Pacific time): clicks, impressions,
//                       average position, phrases with impressions.
//   gsc_lists           per site: the last 28 days (and the 28 before) by
//                       phrase and by page, replaced on each sync.
//   ga_connections      Google Analytics 4 (D176, D177, L.1): one per site,
//                       its own Google grant (GA4 may sit in another Google
//                       account than Search Console), the chosen property.
//   ga_page_stats       per site, page path and period: views, users,
//                       engagement time, sessions, key events, views by
//                       channel; replaced on each sync.
// Written by src/lib/google/ only; read by src/lib/google/results.js.
import {
  boolean,
  date,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  primaryKey,
  smallint,
  text,
  uuid,
} from "drizzle-orm/pg-core";
import { createdAt, id, inCheck, inCheckNullable, tstz, updatedAt } from "./_helpers.js";
import { authUsers } from "./auth.js";
import { customers } from "./billing.js";
import { bytea, sites } from "./sites.js";

// authorizing  the customer is on Google's consent screen
// locating     authorized; the app looks for the property (job)
// verifying    no property: token → plugin meta tag → verify → add (job)
// connected    property chosen, data syncing
// reconnect    Google refused the refresh token (revoked, expired): the
//              customer connects again
// failed       verification or property search gave up (error says why)
// disconnected the customer disconnected; tokens and data removed
export const GOOGLE_STATUSES = [
  "authorizing",
  "locating",
  "verifying",
  "connected",
  "reconnect",
  "failed",
  "disconnected",
];
// token      ask Google for the META token
// sent       the plugin command is queued; waiting for its ack
// placed     the plugin printed the tag; ask Google to verify
// verified   verified; add the property to Search Console
export const VERIFY_STEPS = ["token", "sent", "placed", "verified"];

export const googleConnections = pgTable(
  "google_connections",
  {
    id: id(),
    siteId: uuid("site_id")
      .notNull()
      .unique()
      .references(() => sites.id, { onDelete: "restrict" }),
    customerId: uuid("customer_id")
      .notNull()
      .references(() => customers.id, { onDelete: "restrict" }),
    status: text("status").notNull().default("authorizing"),
    googleSub: text("google_sub"),
    googleEmail: text("google_email"),
    scopes: text("scopes"),
    refreshCiphertext: bytea("refresh_ciphertext"),
    refreshKeyId: text("refresh_key_id"),
    // The Search Console siteUrl as sites.list gives it
    // ("sc-domain:example.pl" or "https://www.example.pl/").
    property: text("property"),
    permissionLevel: text("permission_level"),
    // Other usable properties for the site, for the choice in Połączenia:
    // [{ siteUrl, permissionLevel }].
    candidates: jsonb("candidates"),
    verifyUrl: text("verify_url"),
    verifyToken: text("verify_token"),
    verifyStep: text("verify_step"),
    verifyAttempts: smallint("verify_attempts").notNull().default(0),
    verifyCommandId: uuid("verify_command_id"),
    // True when the app added the property (data only from that day on).
    addedByApp: boolean("added_by_app").notNull().default(false),
    error: text("error"),
    connectedBy: text("connected_by").references(() => authUsers.id, { onDelete: "set null" }),
    connectedAt: tstz("connected_at"),
    disconnectedAt: tstz("disconnected_at"),
    // Newest day with final data, and the last sync.
    dataThrough: date("data_through"),
    syncedAt: tstz("synced_at"),
    syncError: text("sync_error"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("google_connections_status_idx").on(t.status),
    inCheck("google_connections_status_check", t.status, GOOGLE_STATUSES),
    inCheckNullable("google_connections_verify_step_check", t.verifyStep, VERIFY_STEPS),
  ],
);

export const gscWeeks = pgTable(
  "gsc_weeks",
  {
    siteId: uuid("site_id")
      .notNull()
      .references(() => sites.id, { onDelete: "cascade" }),
    // Monday of the week (Google's dates).
    weekStart: date("week_start").notNull(),
    clicks: integer("clicks").notNull(),
    impressions: integer("impressions").notNull(),
    // Average position weighted by impressions; NULL without impressions.
    position: numeric("position", { precision: 7, scale: 2 }),
    // Phrases with at least one impression in the week (Google may leave
    // out rare and anonymized ones).
    queries: integer("queries"),
    fetchedAt: tstz("fetched_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.siteId, t.weekStart] })],
);

export const gscLists = pgTable("gsc_lists", {
  siteId: uuid("site_id")
    .primaryKey()
    .references(() => sites.id, { onDelete: "cascade" }),
  periodStart: date("period_start").notNull(),
  periodEnd: date("period_end").notNull(),
  // [{ query, clicks, impressions, position, prevPosition }] by clicks,
  // then impressions; at most LIST_ROWS.
  queries: jsonb("queries").notNull(),
  queryCount: integer("query_count").notNull(),
  // [{ page, clicks, impressions, position, prevClicks, prevImpressions }].
  pages: jsonb("pages").notNull(),
  pageCount: integer("page_count").notNull(),
  // D174, the tiles: { current, previous: { clicks, impressions, position,
  // queries } | null, before: { startDate, queries } | null }. `previous`
  // is null when Search Console has no data for all of it; `before` is the
  // number of phrases in the 28 days before the subscription started.
  totals: jsonb("totals"),
  // L.2: our articles in the same 28 days, by path key: { clicks,
  // impressions, position, prevPosition, queries: [{ query, clicks,
  // impressions, position }] } (articleSearch in weeks.js).
  articlePages: jsonb("article_pages"),
  fetchedAt: tstz("fetched_at").notNull().defaultNow(),
});

// GA4 (D176, D177). authorizing → locating (job) → connected, or choose
// (several properties fit and the page's tag didn't settle it) or failed
// (none fits: error `no_property`). reconnect / disconnected as above.
export const GA_STATUSES = [
  "authorizing",
  "locating",
  "choose",
  "connected",
  "reconnect",
  "failed",
  "disconnected",
];

export const gaConnections = pgTable(
  "ga_connections",
  {
    id: id(),
    siteId: uuid("site_id")
      .notNull()
      .unique()
      .references(() => sites.id, { onDelete: "restrict" }),
    customerId: uuid("customer_id")
      .notNull()
      .references(() => customers.id, { onDelete: "restrict" }),
    status: text("status").notNull().default("authorizing"),
    googleSub: text("google_sub"),
    googleEmail: text("google_email"),
    scopes: text("scopes"),
    refreshCiphertext: bytea("refresh_ciphertext"),
    refreshKeyId: text("refresh_key_id"),
    // "properties/123456", its name and its account's name.
    property: text("property"),
    propertyName: text("property_name"),
    accountName: text("account_name"),
    // The web stream's "G-…" ID and address.
    measurementId: text("measurement_id"),
    streamUri: text("stream_uri"),
    // Web streams that fit the site, best first, for the choice in
    // Połączenia: [{ property, propertyName, accountName, measurementId,
    // defaultUri }].
    candidates: jsonb("candidates"),
    // "G-…" IDs seen on the public home page at the last search (D178).
    pageTagIds: jsonb("page_tag_ids"),
    error: text("error"),
    connectedBy: text("connected_by").references(() => authUsers.id, { onDelete: "set null" }),
    connectedAt: tstz("connected_at"),
    disconnectedAt: tstz("disconnected_at"),
    // Last day in the stored numbers (the property's "yesterday"), the
    // first day of the "since" period, and the last sync.
    dataThrough: date("data_through"),
    sinceDate: date("since_date"),
    syncedAt: tstz("synced_at"),
    syncError: text("sync_error"),
    // Whole-site numbers: { last28, prev28, last90, prev90, since: { views,
    // users, engagementSeconds, sessions, keyEvents } | null }.
    totals: jsonb("totals"),
    // ga_daily (L.2): the last day fetched, and the path keys whose history
    // is complete (a path added later, e.g. an adopted post, is backfilled).
    dailyThrough: date("daily_through"),
    dailyPaths: jsonb("daily_paths"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("ga_connections_status_idx").on(t.status),
    inCheck("ga_connections_status_check", t.status, GA_STATUSES),
  ],
);

// last28 / last90 end yesterday; prev28 / prev90 are the same length just
// before; since starts a day before the oldest published article (L.2).
export const GA_PERIODS = ["last28", "prev28", "last90", "prev90", "since"];

// Step 18 (D181): "ours" = rows limited to our published articles; "site" =
// the whole site (Analityka's "Cała strona", no path filter, top rows only).
export const GA_SCOPES = ["ours", "site"];

export const gaPageStats = pgTable(
  "ga_page_stats",
  {
    siteId: uuid("site_id")
      .notNull()
      .references(() => sites.id, { onDelete: "cascade" }),
    // GA4 `pagePath` as reported (no host, no query string).
    scope: text("scope").notNull().default("ours"),
    pagePath: text("page_path").notNull(),
    period: text("period").notNull(),
    views: integer("views").notNull(),
    users: integer("users").notNull(),
    engagementSeconds: integer("engagement_seconds").notNull(),
    sessions: integer("sessions").notNull(),
    keyEvents: integer("key_events").notNull(),
    // { "Organic Search": 12, "Direct": 3, … } views by the session's
    // default channel group; NULL for prev28 (not fetched).
    channels: jsonb("channels"),
    // Users who scrolled to 90% of the page ("Do końca", D180).
    scrolledUsers: integer("scrolled_users").notNull().default(0),
    // Sessions that started on this page (GA4 `landingPage`, D179): their
    // count, the engaged ones, page views and key events anywhere on the
    // site during them.
    landingSessions: integer("landing_sessions").notNull().default(0),
    landingEngaged: integer("landing_engaged").notNull().default(0),
    landingViews: integer("landing_views").notNull().default(0),
    landingKeyEvents: integer("landing_key_events").notNull().default(0),
    fetchedAt: tstz("fetched_at").notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.siteId, t.scope, t.pagePath, t.period] }),
    inCheck("ga_page_stats_period_check", t.period, GA_PERIODS),
    inCheck("ga_page_stats_scope_check", t.scope, GA_SCOPES),
  ],
);

// L.2: one row per day per article path (and `page_path` '' for the whole
// site), kept 13 months. Periods, weeks and sparklines are sums of these;
// users are per day (they don't add up across days, distinct users come
// from ga_page_stats and the "ours" report).
export const gaDaily = pgTable(
  "ga_daily",
  {
    siteId: uuid("site_id")
      .notNull()
      .references(() => sites.id, { onDelete: "cascade" }),
    pagePath: text("page_path").notNull(),
    day: date("day").notNull(),
    views: integer("views").notNull(),
    users: integer("users").notNull(),
    engagementSeconds: integer("engagement_seconds").notNull(),
    sessions: integer("sessions").notNull(),
    keyEvents: integer("key_events").notNull(),
    // Views by the session's default channel group (as in ga_page_stats).
    channels: jsonb("channels"),
  },
  (t) => [
    primaryKey({ columns: [t.siteId, t.pagePath, t.day] }),
    index("ga_daily_site_day_idx").on(t.siteId, t.day),
  ],
);

// L.2: the subpages' per-period reports. Scope "ours": rows already limited
// to our articles (D180); "site": the whole site (step 18, D181). One row per
// site, scope, period and kind; `rows` is the parsed report ([{ dims: [...],
// values: [...] }]) in the order its request names. Site-only kinds:
// landing_total (sessions, engaged, views, key events of every visit),
// ai_pages (pages reached from AI assistants), titles (page titles).
export const GA_REPORT_KINDS = [
  "ours",
  "sources",
  "landing_sources",
  "campaigns",
  "devices",
  "returning",
  "cities",
  "page_cities",
  "hours",
  "links",
  "landing_actions",
  "next_pages",
  "landing_key_events",
  "site_key_events",
  "landing_total",
  "ai_pages",
  "titles",
];

export const gaReports = pgTable(
  "ga_reports",
  {
    siteId: uuid("site_id")
      .notNull()
      .references(() => sites.id, { onDelete: "cascade" }),
    scope: text("scope").notNull().default("ours"),
    period: text("period").notNull(),
    kind: text("kind").notNull(),
    rows: jsonb("rows").notNull(),
    fetchedAt: tstz("fetched_at").notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.siteId, t.scope, t.period, t.kind] }),
    inCheck("ga_reports_period_check", t.period, GA_PERIODS),
    inCheck("ga_reports_kind_check", t.kind, GA_REPORT_KINDS),
    inCheck("ga_reports_scope_check", t.scope, GA_SCOPES),
  ],
);
