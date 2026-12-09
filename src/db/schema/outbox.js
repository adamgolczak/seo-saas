// Plugin commands (outbox) and WordPress edits (SCHEMA.md §7).
import { sql } from "drizzle-orm";
import {
  bigint,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { createdAt, id, inCheck, tstz } from "./_helpers.js";
import { sites } from "./sites.js";
import { articles, articleVersions } from "./articles.js";

export const outboxCommands = pgTable(
  "outbox_commands",
  {
    // Command ID the plugin acks (idempotent ack).
    id: id(),
    siteId: uuid("site_id")
      .notNull()
      .references(() => sites.id, { onDelete: "restrict" }),
    seq: bigint("seq", { mode: "number" }).notNull().generatedAlwaysAsIdentity(),
    articleId: uuid("article_id"),
    articleVersionId: uuid("article_version_id"),
    kind: text("kind").notNull(),
    payload: jsonb("payload").notNull(),
    status: text("status").notNull().default("pending"),
    expectedWpModifiedGmt: tstz("expected_wp_modified_gmt"),
    expectedContentHash: text("expected_content_hash"),
    leaseExpiresAt: tstz("lease_expires_at"),
    leaseCount: integer("lease_count").notNull().default(0),
    ackedAt: tstz("acked_at"),
    ackResult: jsonb("ack_result"),
    error: text("error"),
    createdAt: createdAt(),
  },
  (t) => [
    foreignKey({
      name: "outbox_commands_article_site_fk",
      columns: [t.articleId, t.siteId],
      foreignColumns: [articles.id, articles.siteId],
    }).onDelete("restrict"),
    foreignKey({
      name: "outbox_commands_version_article_fk",
      columns: [t.articleVersionId, t.articleId],
      foreignColumns: [articleVersions.id, articleVersions.articleId],
    }).onDelete("restrict"),
    // R12: only the newest desired state per article is pending.
    uniqueIndex("outbox_commands_one_pending_per_article")
      .on(t.articleId)
      .where(sql`status = 'pending' AND article_id IS NOT NULL`),
    index("outbox_commands_site_status_seq_idx").on(t.siteId, t.status, t.seq),
    inCheck("outbox_commands_kind_check", t.kind, [
      "upsert_post",
      "unpublish_post",
      "upload_media",
      "sync_request",
      "upsert_author",
      "upsert_category",
      "delete_category",
      "adopt_post",
      "set_site_verification",
    ]),
    inCheck("outbox_commands_status_check", t.status, [
      "pending",
      "leased",
      "acked",
      "failed",
      "superseded",
    ]),
  ],
);

export const wpChangeReports = pgTable(
  "wp_change_reports",
  {
    id: id(),
    siteId: uuid("site_id")
      .notNull()
      .references(() => sites.id, { onDelete: "restrict" }),
    wpPostId: bigint("wp_post_id", { mode: "number" }).notNull(),
    articleId: uuid("article_id").references(() => articles.id, { onDelete: "restrict" }),
    modifiedGmt: tstz("modified_gmt").notNull(),
    contentHash: text("content_hash").notNull(),
    payload: jsonb("payload").notNull(),
    receivedAt: tstz("received_at").notNull().defaultNow(),
    processedAt: tstz("processed_at"),
    resultVersionId: uuid("result_version_id").references(() => articleVersions.id, {
      onDelete: "restrict",
    }),
    ignoredReason: text("ignored_reason"),
  },
  (t) => [
    unique("wp_change_reports_dedupe_unique").on(
      t.siteId,
      t.wpPostId,
      t.modifiedGmt,
      t.contentHash,
    ),
    index("wp_change_reports_unprocessed_idx")
      .on(t.receivedAt)
      .where(sql`processed_at IS NULL`),
  ],
);
