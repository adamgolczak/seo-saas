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
    // Whole-site numbers: { last28, prev28, since: { views, users,
    // engagementSeconds, sessions, keyEvents } | null }.
    totals: jsonb("totals"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("ga_connections_status_idx").on(t.status),
    inCheck("ga_connections_status_check", t.status, GA_STATUSES),
  ],
);

export const GA_PERIODS = ["last28", "prev28", "since"];

export const gaPageStats = pgTable(
  "ga_page_stats",
  {
    siteId: uuid("site_id")
      .notNull()
      .references(() => sites.id, { onDelete: "cascade" }),
    // GA4 `pagePath` as reported (no host, no query string).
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
    fetchedAt: tstz("fetched_at").notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.siteId, t.pagePath, t.period] }),
    inCheck("ga_page_stats_period_check", t.period, GA_PERIODS),
  ],
);
