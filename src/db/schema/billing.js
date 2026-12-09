// Customers and billing (SCHEMA.md §2).
import { sql } from "drizzle-orm";
import {
  boolean,
  char,
  date,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  pgView,
  primaryKey,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import { createdAt, id, inCheck, tstz, updatedAt } from "./_helpers.js";
import { authUsers } from "./auth.js";

export const plans = pgTable("plans", {
  code: text("code").primaryKey(),
  name: text("name").notNull(),
  active: boolean("active").notNull().default(true),
  articlesPerMonth: smallint("articles_per_month").notNull(),
  revisionsPerSiteMonth: smallint("revisions_per_site_month").notNull(),
  maxSites: smallint("max_sites").notNull(),
  // Collaboration (D108, D122): logins in the account, owner included, and
  // the no-account review link (step 11 b). Gating as data; prices in D110.
  maxMembers: smallint("max_members").notNull().default(1),
  reviewLinks: boolean("review_links").notNull().default(false),
  // "Napisz teraz" (D109): write a calendar topic at once, regular API.
  instantWriting: boolean("instant_writing").notNull().default(false),
  // Google Analytics 4 statistics in the panel (D176, L.1).
  analytics: boolean("analytics").notNull().default(false),
  createdAt: createdAt(),
});

export const customers = pgTable(
  "customers",
  {
    id: id(),
    name: text("name").notNull(),
    planOverrideCode: text("plan_override_code").references(() => plans.code),
    polarCustomerId: text("polar_customer_id").unique(),
    complimentaryUntil: tstz("complimentary_until"),
    complimentaryNote: text("complimentary_note"),
    // When the first article after onboarding was handed off for instant
    // writing (D125): once per customer, whatever the plan.
    firstArticleAt: tstz("first_article_at"),
    complimentarySetBy: text("complimentary_set_by").references(() => authUsers.id, {
      onDelete: "set null",
    }),
    locale: text("locale").notNull().default("pl"),
    status: text("status").notNull().default("active"),
    anonymisedAt: tstz("anonymised_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [inCheck("customers_status_check", t.status, ["active", "anonymised"])],
);

export const customerMembers = pgTable(
  "customer_members",
  {
    customerId: uuid("customer_id")
      .notNull()
      .references(() => customers.id, { onDelete: "restrict" }),
    userId: text("user_id")
      .notNull()
      .references(() => authUsers.id, { onDelete: "cascade" }),
    role: text("role").notNull().default("owner"),
    // Per-site access (D139): NULL = every site, also ones added later; a
    // list = only those sites. Always NULL for the owner.
    siteIds: uuid("site_ids").array(),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ columns: [t.customerId, t.userId] }),
    // D34: one customer per login in v1.
    unique("customer_members_user_id_unique").on(t.userId),
    uniqueIndex("customer_members_one_owner")
      .on(t.customerId)
      .where(sql`role = 'owner'`),
    inCheck("customer_members_role_check", t.role, ["owner", "member"]),
  ],
);

// Team invitations (D108): the owner invites by e-mail; the link is single
// use and expires after 7 days. Only a hash of the token is stored. An
// invitation is open while neither accepted nor cancelled; at most one open
// invitation per address and customer (a resend gets a new token).
export const customerInvitations = pgTable(
  "customer_invitations",
  {
    id: id(),
    customerId: uuid("customer_id")
      .notNull()
      .references(() => customers.id, { onDelete: "restrict" }),
    email: text("email").notNull(),
    tokenHash: text("token_hash").notNull().unique(),
    invitedBy: text("invited_by").references(() => authUsers.id, { onDelete: "set null" }),
    expiresAt: tstz("expires_at").notNull(),
    sentCount: smallint("sent_count").notNull().default(1),
    lastSentAt: tstz("last_sent_at").notNull().defaultNow(),
    acceptedAt: tstz("accepted_at"),
    acceptedBy: text("accepted_by").references(() => authUsers.id, { onDelete: "set null" }),
    cancelledAt: tstz("cancelled_at"),
    // Sites the member will see (D139): NULL = every site; copied to
    // customer_members.site_ids on joining.
    siteIds: uuid("site_ids").array(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("customer_invitations_one_open")
      .on(t.customerId, sql`lower(${t.email})`)
      .where(sql`accepted_at IS NULL AND cancelled_at IS NULL`),
    index("customer_invitations_email_idx").on(sql`lower(${t.email})`),
  ],
);

export const planProducts = pgTable("plan_products", {
  polarProductId: text("polar_product_id").primaryKey(),
  planCode: text("plan_code")
    .notNull()
    .references(() => plans.code),
  note: text("note"),
  createdAt: createdAt(),
});

export const SUBSCRIPTION_STATUSES = [
  "incomplete",
  "incomplete_expired",
  "trialing",
  "active",
  "past_due",
  "canceled",
  "unpaid",
  "paused",
  "trial_ended",
];

export const subscriptions = pgTable(
  "subscriptions",
  {
    id: id(),
    customerId: uuid("customer_id")
      .notNull()
      .references(() => customers.id, { onDelete: "restrict" }),
    polarSubscriptionId: text("polar_subscription_id").notNull().unique(),
    polarCustomerId: text("polar_customer_id").notNull(),
    polarProductId: text("polar_product_id").notNull(),
    status: text("status").notNull(),
    amount: integer("amount"),
    currency: char("currency", { length: 3 }),
    currentPeriodStart: tstz("current_period_start"),
    currentPeriodEnd: tstz("current_period_end"),
    cancelAtPeriodEnd: boolean("cancel_at_period_end").notNull().default(false),
    canceledAt: tstz("canceled_at"),
    startedAt: tstz("started_at"),
    endsAt: tstz("ends_at"),
    endedAt: tstz("ended_at"),
    pastDueAt: tstz("past_due_at"),
    polarModifiedAt: tstz("polar_modified_at"),
    raw: jsonb("raw").notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("subscriptions_customer_status_idx").on(t.customerId, t.status),
    inCheck("subscriptions_status_check", t.status, SUBSCRIPTION_STATUSES),
  ],
);

export const polarOrders = pgTable(
  "polar_orders",
  {
    id: id(),
    polarOrderId: text("polar_order_id").notNull().unique(),
    customerId: uuid("customer_id")
      .notNull()
      .references(() => customers.id, { onDelete: "restrict" }),
    subscriptionId: uuid("subscription_id").references(() => subscriptions.id, {
      onDelete: "restrict",
    }),
    status: text("status").notNull(),
    billingReason: text("billing_reason"),
    currency: char("currency", { length: 3 }).notNull(),
    subtotalAmount: integer("subtotal_amount").notNull(),
    discountAmount: integer("discount_amount").notNull().default(0),
    netAmount: integer("net_amount").notNull(),
    taxAmount: integer("tax_amount").notNull().default(0),
    totalAmount: integer("total_amount").notNull(),
    refundedAmount: integer("refunded_amount").notNull().default(0),
    platformFeeAmount: integer("platform_fee_amount"),
    paidAt: tstz("paid_at"),
    polarModifiedAt: tstz("polar_modified_at"),
    raw: jsonb("raw").notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("polar_orders_customer_idx").on(t.customerId, t.paidAt)],
);

export const polarWebhookEvents = pgTable(
  "polar_webhook_events",
  {
    id: id(),
    webhookId: text("webhook_id").notNull().unique(),
    customerId: uuid("customer_id").references(() => customers.id, { onDelete: "restrict" }),
    eventType: text("event_type").notNull(),
    objectId: text("object_id"),
    payload: jsonb("payload").notNull(),
    receivedAt: tstz("received_at").notNull().defaultNow(),
    processedAt: tstz("processed_at"),
    failedAt: tstz("failed_at"),
    attempts: integer("attempts").notNull().default(0),
    lastError: text("last_error"),
  },
  (t) => [
    index("polar_webhook_events_unprocessed_idx")
      .on(t.receivedAt)
      .where(sql`processed_at IS NULL`),
  ],
);

export const fxRates = pgTable(
  "fx_rates",
  {
    rateDate: date("rate_date").notNull(),
    base: char("base", { length: 3 }).notNull(),
    quote: char("quote", { length: 3 }).notNull(),
    rate: numeric("rate", { precision: 18, scale: 8 }).notNull(),
    source: text("source").notNull(),
  },
  (t) => [primaryKey({ columns: [t.rateDate, t.base, t.quote] })],
);

/**
 * One place that decides access (SCHEMA.md "customer_access"). Created by
 * hand-written SQL in a custom migration; Drizzle only reads it.
 */
export const customerAccess = pgView("customer_access", {
  customerId: uuid("customer_id").notNull(),
  hasAccess: boolean("has_access").notNull(),
  reason: text("reason"),
  planCode: text("plan_code"),
  accessUntil: timestamp("access_until", { withTimezone: true }),
  pastDue: boolean("past_due").notNull(),
}).existing();
