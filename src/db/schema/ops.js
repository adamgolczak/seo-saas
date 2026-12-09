// Operations (SCHEMA.md §9). The partial NULLS NOT DISTINCT unique index on
// open incidents is hand-written SQL in a custom migration (Drizzle's index
// builder has no NULLS NOT DISTINCT).
import { sql } from "drizzle-orm";
import { index, jsonb, pgTable, text, unique, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { createdAt, id, inCheck, tstz } from "./_helpers.js";
import { authUsers } from "./auth.js";
import { customers } from "./billing.js";
import { sites } from "./sites.js";
import { calendarItems } from "./planning.js";
import { articles } from "./articles.js";

export const incidents = pgTable(
  "incidents",
  {
    id: id(),
    customerId: uuid("customer_id").references(() => customers.id, { onDelete: "restrict" }),
    siteId: uuid("site_id").references(() => sites.id, { onDelete: "restrict" }),
    kind: text("kind").notNull(),
    status: text("status").notNull().default("open"),
    openedAt: tstz("opened_at").notNull().defaultNow(),
    resolvedAt: tstz("resolved_at"),
    lastAlertedAt: tstz("last_alerted_at"),
    details: jsonb("details"),
  },
  (t) => [
    index("incidents_status_idx").on(t.status, t.openedAt),
    inCheck("incidents_status_check", t.status, ["open", "resolved"]),
  ],
);

export const emailLog = pgTable(
  "email_log",
  {
    id: id(),
    customerId: uuid("customer_id").references(() => customers.id, { onDelete: "restrict" }),
    userId: text("user_id").references(() => authUsers.id, { onDelete: "set null" }),
    kind: text("kind").notNull(),
    periodKey: text("period_key").notNull(),
    status: text("status").notNull().default("pending"),
    providerMessageId: text("provider_message_id"),
    error: text("error"),
    createdAt: createdAt(),
    sentAt: tstz("sent_at"),
  },
  (t) => [
    unique("email_log_dedupe_unique")
      .on(t.customerId, t.userId, t.kind, t.periodKey)
      .nullsNotDistinct(),
    inCheck("email_log_status_check", t.status, ["pending", "sent", "failed"]),
  ],
);

export const auditLog = pgTable(
  "audit_log",
  {
    id: id(),
    at: tstz("at").notNull().defaultNow(),
    actorKind: text("actor_kind").notNull(),
    actorUserId: text("actor_user_id").references(() => authUsers.id, { onDelete: "set null" }),
    customerId: uuid("customer_id").references(() => customers.id, { onDelete: "restrict" }),
    siteId: uuid("site_id").references(() => sites.id, { onDelete: "restrict" }),
    action: text("action").notNull(),
    data: jsonb("data"),
  },
  (t) => [
    index("audit_log_customer_idx").on(t.customerId, t.at),
    index("audit_log_site_idx").on(t.siteId, t.at),
    // `reviewer`: someone with a review link (D108), named in `data.link`.
    inCheck("audit_log_actor_kind_check", t.actorKind, [
      "user",
      "admin",
      "system",
      "ai",
      "reviewer",
    ]),
  ],
);

// "Dziennik pracy" (docs/ux-plan.md 3.7, D67): one row per thing the app did
// for a site, written in the same transaction as the change, so the reason
// is kept as it was at that moment. `code` + `params` are shown via i18n
// (`Activity.events.<code>`); never costs or limits (D58).
export const SITE_EVENT_CODES = [
  "brief_ready",
  "plan_done",
  "plan_no_fit",
  "plan_failed",
  "own_title_checked",
  "topic_swapped_unapproved",
  "topic_to_reserve_unapproved",
  "topic_moved_late",
  "article_ready",
  "article_delayed",
  "article_swapped",
  "revision_done",
  "revision_failed",
  "article_published",
  "article_publish_retry",
  "site_offline",
  "site_online",
  "article_tk_repaired",
  "article_tk_waiting",
  "article_updated",
  "article_wp_edited",
  "article_wp_status",
  "article_index_ok",
  "article_index_problem",
  "material_ready",
  // What people in the account did (D108 "who did what"): params.by = name.
  "article_approved",
  "article_edited",
  "revision_requested",
  // Review links (D108): sent by a person in the account (params.by), and
  // what the recipient did (params.by = the recipient's name).
  "review_sent",
  "review_comment",
  "review_approved",
  // Author consent (D145): the app sent the author their link (params.to,
  // params.again), and a publication held for it (once per version).
  "consent_sent",
  "consent_waiting",
  // The author refused (params.by, params.reason, params.linkId).
  "consent_refused",
  // Instant writing (D109, D125): params.first, or params.by for "Napisz teraz".
  "article_writing_now",
  // Headless WordPress (D137): what the daily check found, and all clear.
  "headless_problem",
  "headless_ok",
  // Search Console (D170): connected (params.property, params.added when
  // the app verified and added it), and Google refused the stored grant.
  "google_connected",
  "google_reconnect",
  // Google Analytics 4 (D176): connected (params.property = its name),
  // and Google refused the stored grant.
  "ga_connected",
  "ga_reconnect",
];

export const siteEvents = pgTable(
  "site_events",
  {
    id: id(),
    siteId: uuid("site_id")
      .notNull()
      .references(() => sites.id, { onDelete: "restrict" }),
    at: tstz("at").notNull().defaultNow(),
    code: text("code").notNull(),
    params: jsonb("params").notNull().default({}),
    articleId: uuid("article_id").references(() => articles.id, { onDelete: "set null" }),
    calendarItemId: uuid("calendar_item_id").references(() => calendarItems.id, {
      onDelete: "set null",
    }),
    // Set by the `notify` sweep once it has looked at the event (and queued
    // any e-mail it maps to, src/lib/notify/events.js). Every event gets it,
    // so the partial index below only holds the few not yet looked at.
    notifiedAt: tstz("notified_at"),
  },
  (t) => [
    index("site_events_site_at_idx").on(t.siteId, t.at),
    index("site_events_unnotified_idx")
      .on(t.at)
      .where(sql`notified_at IS NULL`),
    inCheck("site_events_code_check", t.code, SITE_EVENT_CODES),
  ],
);

// "Trwa to dłużej niż zwykle, damy znać" (D112): a run the customer can
// watch that made no progress for 5 minutes gets a notice; when it ends, the
// notice closes and the customer gets an e-mail (src/lib/notify/slow.js).
// `ref_id`: the brief run, the manual plan run, the material, or the site
// for planning (seeds and plan runs follow each other, so the whole chain).
export const SLOW_NOTICE_KINDS = ["brief", "plan", "manual", "material"];
export const slowNotices = pgTable(
  "slow_notices",
  {
    id: id(),
    siteId: uuid("site_id")
      .notNull()
      .references(() => sites.id, { onDelete: "restrict" }),
    kind: text("kind").notNull(),
    refId: uuid("ref_id").notNull(),
    noticedAt: tstz("noticed_at").notNull().defaultNow(),
    closedAt: tstz("closed_at"),
    // ok | failed | none (planning added nothing) | silent (no e-mail needed)
    outcome: text("outcome"),
  },
  (t) => [
    uniqueIndex("slow_notices_one_open")
      .on(t.kind, t.refId)
      .where(sql`closed_at IS NULL`),
    inCheck("slow_notices_kind_check", t.kind, SLOW_NOTICE_KINDS),
  ],
);

export const LEGAL_ACCEPTANCE_SOURCES = ["signup", "prompt"];

/**
 * Acceptance of the terms and privacy policy (step 8, D116): one row per
 * login and document version. `signup`: the checkbox when the account was
 * made; `prompt`: the one-time "Akceptuję" screen for older accounts and
 * after a new version.
 */
export const legalAcceptances = pgTable(
  "legal_acceptances",
  {
    id: id(),
    userId: text("user_id")
      .notNull()
      .references(() => authUsers.id, { onDelete: "cascade" }),
    version: text("version").notNull(),
    source: text("source").notNull(),
    acceptedAt: tstz("accepted_at").notNull().defaultNow(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
  },
  (t) => [
    unique("legal_acceptances_user_version_unique").on(t.userId, t.version),
    inCheck("legal_acceptances_source_check", t.source, LEGAL_ACCEPTANCE_SOURCES),
  ],
);

// Switches Adam flips in /admin (key → JSON value). One row per key; a
// missing row means the code's default. First use: `rank_tracking` (D165).
export const appSettings = pgTable("app_settings", {
  key: text("key").primaryKey(),
  value: jsonb("value").notNull(),
  updatedAt: tstz("updated_at").notNull().defaultNow(),
  updatedBy: text("updated_by").references(() => authUsers.id, { onDelete: "set null" }),
});
