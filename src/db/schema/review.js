// Review links (D108 session b, D122, D124): a private link per article and
// recipient, no account needed. The recipient reads the current version,
// leaves comments, and approves when allowed. Only a hash of the token is
// stored. A link is open while neither revoked nor expired, and only while
// the article isn't published (checked when it is used, src/lib/review-links.js).
import { sql } from "drizzle-orm";
import {
  boolean,
  foreignKey,
  index,
  pgTable,
  smallint,
  text,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { createdAt, id, inCheckNullable, tstz } from "./_helpers.js";
import { authUsers } from "./auth.js";
import { customers } from "./billing.js";
import { siteAuthors } from "./sites.js";
import { articles, articleVersions, revisionRequests } from "./articles.js";

export const reviewLinks = pgTable(
  "review_links",
  {
    id: id(),
    articleId: uuid("article_id").notNull(),
    siteId: uuid("site_id").notNull(),
    customerId: uuid("customer_id")
      .notNull()
      .references(() => customers.id, { onDelete: "restrict" }),
    // The credited author (`site_authors`), or null for anyone else the
    // customer named ("Każdy" mode). An author's "Może akceptować" is read
    // from `site_authors` when the link is used; `can_approve` is for others.
    siteAuthorId: uuid("site_author_id").references(() => siteAuthors.id, {
      onDelete: "restrict",
    }),
    name: text("name").notNull(),
    // Null: the customer copies the link and sends it themselves.
    email: text("email"),
    canApprove: boolean("can_approve").notNull().default(false),
    // One open link per article and person: `a:<author id>`, `e:<email>` or
    // `n:<lower(name)>` (a named person with no e-mail).
    recipientKey: text("recipient_key").notNull(),
    tokenHash: text("token_hash").notNull().unique(),
    createdBy: text("created_by").references(() => authUsers.id, { onDelete: "set null" }),
    expiresAt: tstz("expires_at").notNull(),
    sentCount: smallint("sent_count").notNull().default(1),
    lastSentAt: tstz("last_sent_at").notNull().defaultNow(),
    lastViewedAt: tstz("last_viewed_at"),
    approvedAt: tstz("approved_at"),
    approvedVersionId: uuid("approved_version_id").references(() => articleVersions.id, {
      onDelete: "restrict",
    }),
    // D145: the author whose consent is needed said no to this version (the
    // reason is a review comment with `refusal`). Cleared when they approve.
    refusedAt: tstz("refused_at"),
    refusedVersionId: uuid("refused_version_id").references(() => articleVersions.id, {
      onDelete: "restrict",
    }),
    revokedAt: tstz("revoked_at"),
    revokedBy: text("revoked_by").references(() => authUsers.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [
    foreignKey({
      name: "review_links_article_site_fk",
      columns: [t.articleId, t.siteId],
      foreignColumns: [articles.id, articles.siteId],
    }).onDelete("restrict"),
    uniqueIndex("review_links_one_open")
      .on(t.articleId, t.recipientKey)
      .where(sql`revoked_at IS NULL`),
    index("review_links_article_idx").on(t.articleId, t.createdAt),
  ],
);

export const reviewComments = pgTable(
  "review_comments",
  {
    id: id(),
    linkId: uuid("link_id")
      .notNull()
      .references(() => reviewLinks.id, { onDelete: "restrict" }),
    articleId: uuid("article_id")
      .notNull()
      .references(() => articles.id, { onDelete: "restrict" }),
    // The version the recipient was reading.
    versionId: uuid("version_id").references(() => articleVersions.id, { onDelete: "restrict" }),
    body: text("body").notNull(),
    // D145: the reason of the author's refusal to consent, not a plain comment.
    refusal: boolean("refusal").notNull().default(false),
    createdAt: createdAt(),
    // The customer handled it: `revision` (turned into a revision request)
    // or `done` (marked as dealt with). The recipient sees which.
    handledAt: tstz("handled_at"),
    handledBy: text("handled_by").references(() => authUsers.id, { onDelete: "set null" }),
    handledKind: text("handled_kind"),
    revisionRequestId: uuid("revision_request_id").references(() => revisionRequests.id, {
      onDelete: "restrict",
    }),
  },
  (t) => [
    index("review_comments_article_idx").on(t.articleId, t.createdAt),
    index("review_comments_link_idx").on(t.linkId, t.createdAt),
    inCheckNullable("review_comments_handled_kind_check", t.handledKind, ["revision", "done"]),
  ],
);
