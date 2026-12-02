// Operations (SCHEMA.md §9). The partial NULLS NOT DISTINCT unique index on
// open incidents is hand-written SQL in a custom migration (Drizzle's index
// builder has no NULLS NOT DISTINCT).
import { index, jsonb, pgTable, text, unique, uuid } from "drizzle-orm/pg-core";
import { createdAt, id, inCheck, tstz } from "./_helpers.js";
import { authUsers } from "./auth.js";
import { customers } from "./billing.js";
import { sites } from "./sites.js";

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
    inCheck("audit_log_actor_kind_check", t.actorKind, ["user", "admin", "system", "ai"]),
  ],
);
