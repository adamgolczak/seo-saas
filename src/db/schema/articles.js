// Articles (SCHEMA.md §6).
import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  smallint,
  text,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { createdAt, id, inCheck, inCheckNullable, tstz, updatedAt } from "./_helpers.js";
import { authUsers } from "./auth.js";
import { customers } from "./billing.js";
import { sites } from "./sites.js";
import { briefVersions } from "./brief.js";
import { calendarItems } from "./planning.js";
import { apiCalls } from "./costs.js";

export const ARTICLE_STATUSES = [
  "researching",
  "writing",
  "needs_review",
  "in_review",
  "revising",
  "approved",
  "publishing",
  "published",
  "unpublished",
  "rejected_duplicate",
  "failed",
];

export const articles = pgTable(
  "articles",
  {
    id: id(),
    siteId: uuid("site_id").notNull(),
    customerId: uuid("customer_id")
      .notNull()
      .references(() => customers.id, { onDelete: "restrict" }),
    // NULL only for a post taken over from WordPress (D158, origin 'wordpress').
    calendarItemId: uuid("calendar_item_id").unique(),
    // `app`: planned and written by the app; `wordpress`: a post written
    // outside the app that the customer took over to edit here (D158). Such
    // an article never counts toward the plan, has no topic and no AI runs.
    origin: text("origin").notNull().default("app"),
    // Frozen inputs
    briefVersionId: uuid("brief_version_id").references(() => briefVersions.id, {
      onDelete: "restrict",
    }),
    job: jsonb("job").notNull(),
    researchPackId: uuid("research_pack_id"),
    internalLinkTargets: jsonb("internal_link_targets"),
    // Versions (each must belong to this article: composite FKs below)
    currentVersionId: uuid("current_version_id"),
    approvedVersionId: uuid("approved_version_id"),
    publishedVersionId: uuid("published_version_id"),
    pendingAiVersionId: uuid("pending_ai_version_id"),
    status: text("status").notNull().default("researching"),
    requiresManualApproval: boolean("requires_manual_approval").notNull().default(false),
    // Who approved `approved_version_id`: `customer`, `reviewer` (a review
    // link recipient allowed to approve, D108; counts as manual approval),
    // or `system` (the end of the approval window, the [TK] repair). A site that turns manual sends
    // system approvals back to review, and publishing refuses them there
    // (M5 review #6). Null while nothing is approved.
    approvedBy: text("approved_by"),
    approvalDueAt: tstz("approval_due_at"),
    publishAt: tstz("publish_at").notNull(),
    // Instant writing (D109, D125): written at once with the regular
    // Messages API, never the Batch API. `first`: the customer's first
    // article after onboarding (every plan, once); `write_now`: "Napisz
    // teraz" (Pro). Null: written on schedule. The publish date doesn't change.
    instant: text("instant"),
    // Publish step: failed pushes so far and when the next one may start.
    publishAttempts: smallint("publish_attempts").notNull().default(0),
    publishRetryAt: tstz("publish_retry_at"),
    // WordPress
    wpPostId: bigint("wp_post_id", { mode: "number" }),
    wpPermalink: text("wp_permalink"),
    wpSlug: text("wp_slug"),
    wpModifiedGmt: tstz("wp_modified_gmt"),
    wpContentHash: text("wp_content_hash"),
    wpChangedAt: tstz("wp_changed_at"),
    // Indexing check (D10, step 7d): when the next check is due, failed
    // checks in a row, and the last result told to the customer (null: none).
    indexCheckDueAt: tstz("index_check_due_at"),
    indexCheckAttempts: smallint("index_check_attempts").notNull().default(0),
    indexReportedOk: boolean("index_reported_ok"),
    // Failure and automatic recovery (D92, M5 review #2 and #3). `failure_kind`:
    // `outage` (a job ran out of retries), `permanent` (an error that repeats,
    // such as a revoked API key), `stuck` (no progress and no live job) or
    // `content` (D70 swap). Outage, permanent and stuck failures are picked
    // up again at `recovery_due_at` (1 h, 6 h, 24 h); after that the topic
    // swaps out. Null `recovery_due_at`: nothing more will happen.
    failureKind: text("failure_kind"),
    failedAt: tstz("failed_at"),
    recoveryAttempts: smallint("recovery_attempts").notNull().default(0),
    recoveryDueAt: tstz("recovery_due_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("articles_id_site_unique").on(t.id, t.siteId),
    foreignKey({
      name: "articles_calendar_item_fk",
      columns: [t.calendarItemId, t.siteId],
      foreignColumns: [calendarItems.id, calendarItems.siteId],
    }).onDelete("restrict"),
    foreignKey({
      name: "articles_site_customer_fk",
      columns: [t.siteId, t.customerId],
      foreignColumns: [sites.id, sites.customerId],
    }).onDelete("restrict"),
    foreignKey({
      name: "articles_research_pack_fk",
      columns: [t.researchPackId, t.id],
      foreignColumns: [researchPacks.id, researchPacks.articleId],
    }).onDelete("restrict"),
    foreignKey({
      name: "articles_current_version_fk",
      columns: [t.currentVersionId, t.id],
      foreignColumns: [articleVersions.id, articleVersions.articleId],
    }).onDelete("restrict"),
    foreignKey({
      name: "articles_approved_version_fk",
      columns: [t.approvedVersionId, t.id],
      foreignColumns: [articleVersions.id, articleVersions.articleId],
    }).onDelete("restrict"),
    foreignKey({
      name: "articles_published_version_fk",
      columns: [t.publishedVersionId, t.id],
      foreignColumns: [articleVersions.id, articleVersions.articleId],
    }).onDelete("restrict"),
    foreignKey({
      name: "articles_pending_ai_version_fk",
      columns: [t.pendingAiVersionId, t.id],
      foreignColumns: [articleVersions.id, articleVersions.articleId],
    }).onDelete("restrict"),
    uniqueIndex("articles_site_wp_post_unique")
      .on(t.siteId, t.wpPostId)
      .where(sql`wp_post_id IS NOT NULL`),
    index("articles_status_approval_due_idx").on(t.status, t.approvalDueAt),
    index("articles_status_publish_idx").on(t.status, t.publishAt),
    index("articles_customer_idx").on(t.customerId, t.createdAt),
    index("articles_index_check_due_idx")
      .on(t.indexCheckDueAt)
      .where(sql`index_check_due_at IS NOT NULL`),
    index("articles_recovery_due_idx")
      .on(t.recoveryDueAt)
      .where(sql`recovery_due_at IS NOT NULL`),
    inCheck("articles_status_check", t.status, ARTICLE_STATUSES),
    inCheck("articles_origin_check", t.origin, ["app", "wordpress"]),
    check(
      "articles_calendar_item_present",
      sql`${t.origin} = 'wordpress' OR ${t.calendarItemId} IS NOT NULL`,
    ),
    inCheckNullable("articles_approved_by_check", t.approvedBy, ["customer", "reviewer", "system"]),
    inCheckNullable("articles_failure_kind_check", t.failureKind, [
      "outage",
      "permanent",
      "stuck",
      "content",
    ]),
    inCheckNullable("articles_instant_check", t.instant, ["first", "write_now"]),
  ],
);

export const articleRuns = pgTable(
  "article_runs",
  {
    id: id(),
    articleId: uuid("article_id")
      .notNull()
      .references(() => articles.id, { onDelete: "restrict" }),
    kind: text("kind").notNull(),
    baseVersionId: uuid("base_version_id").references(() => articleVersions.id, {
      onDelete: "restrict",
    }),
    revisionRequestId: uuid("revision_request_id").references(() => revisionRequests.id, {
      onDelete: "restrict",
    }),
    input: jsonb("input"),
    output: jsonb("output"),
    model: text("model"),
    apiCallId: uuid("api_call_id").references(() => apiCalls.id, { onDelete: "restrict" }),
    status: text("status").notNull().default("queued"),
    error: text("error"),
    createdAt: createdAt(),
    finishedAt: tstz("finished_at"),
  },
  (t) => [
    index("article_runs_article_idx").on(t.articleId, t.createdAt),
    inCheck("article_runs_kind_check", t.kind, [
      "summary",
      "write",
      "lint_retry",
      "revision",
      "fact_check",
    ]),
    inCheck("article_runs_status_check", t.status, ["queued", "running", "done", "failed"]),
  ],
);

export const articleVersions = pgTable(
  "article_versions",
  {
    id: id(),
    articleId: uuid("article_id")
      .notNull()
      .references(() => articles.id, { onDelete: "restrict" }),
    versionNo: integer("version_no").notNull(),
    origin: text("origin").notNull(),
    parentVersionId: uuid("parent_version_id").references(() => articleVersions.id, {
      onDelete: "restrict",
    }),
    baseVersionId: uuid("base_version_id").references(() => articleVersions.id, {
      onDelete: "restrict",
    }),
    createdBy: text("created_by").references(() => authUsers.id, { onDelete: "set null" }),
    articleRunId: uuid("article_run_id").references(() => articleRuns.id, {
      onDelete: "restrict",
    }),
    revisionRequestId: uuid("revision_request_id").references(() => revisionRequests.id, {
      onDelete: "restrict",
    }),
    title: text("title").notNull(),
    slug: text("slug"),
    metaTitle: text("meta_title"),
    metaDescription: text("meta_description"),
    excerpt: text("excerpt"),
    authorWpUserId: bigint("author_wp_user_id", { mode: "number" }),
    faq: jsonb("faq"),
    featuredMediaId: uuid("featured_media_id").references(() => media.id, {
      onDelete: "restrict",
    }),
    // A featured image the customer set in WordPress that isn't one of ours
    // (D23 import): pushes leave WordPress's image alone.
    wpFeaturedMediaId: bigint("wp_featured_media_id", { mode: "number" }),
    categoryWpTermId: bigint("category_wp_term_id", { mode: "number" }),
    tagWpTermIds: bigint("tag_wp_term_ids", { mode: "number" })
      .array()
      .notNull()
      .default(sql`'{}'`),
    newCategoryName: text("new_category_name"),
    newTagNames: text("new_tag_names")
      .array()
      .notNull()
      .default(sql`'{}'`),
    // Body (D29)
    bodyFormat: text("body_format").notNull().default("markdown"),
    bodyMarkdown: text("body_markdown"),
    bodyHtml: text("body_html"),
    renderedHtml: text("rendered_html"),
    renderedHash: text("rendered_hash"),
    // AI extras
    writerOutput: jsonb("writer_output"),
    selfReview: jsonb("self_review"),
    tkFlags: jsonb("tk_flags"),
    verseRefs: text("verse_refs")
      .array()
      .notNull()
      .default(sql`'{}'`),
    wordCount: integer("word_count"),
    // Publish gate (R7)
    gateStatus: text("gate_status").notNull().default("pending"),
    gateUpdatedAt: tstz("gate_updated_at"),
    createdAt: createdAt(),
  },
  (t) => [
    unique("article_versions_article_version_unique").on(t.articleId, t.versionNo),
    unique("article_versions_id_article_unique").on(t.id, t.articleId),
    uniqueIndex("article_versions_article_run_unique")
      .on(t.articleRunId)
      .where(sql`article_run_id IS NOT NULL`),
    inCheck("article_versions_origin_check", t.origin, [
      "ai_draft",
      "ai_lint_retry",
      "ai_revision",
      "customer_edit",
      "wordpress_import",
    ]),
    inCheck("article_versions_body_format_check", t.bodyFormat, ["markdown", "html"]),
    check(
      "article_versions_body_present",
      sql`(${t.bodyFormat} = 'markdown' AND ${t.bodyMarkdown} IS NOT NULL) OR (${t.bodyFormat} = 'html' AND ${t.bodyHtml} IS NOT NULL)`,
    ),
    inCheck("article_versions_gate_status_check", t.gateStatus, ["pending", "passed", "blocked"]),
  ],
);

export const articleChecks = pgTable(
  "article_checks",
  {
    id: id(),
    articleVersionId: uuid("article_version_id")
      .notNull()
      .references(() => articleVersions.id, { onDelete: "restrict" }),
    kind: text("kind").notNull(),
    ok: boolean("ok").notNull(),
    blocking: boolean("blocking").notNull(),
    failures: jsonb("failures")
      .notNull()
      .default(sql`'[]'::jsonb`),
    warnings: jsonb("warnings")
      .notNull()
      .default(sql`'[]'::jsonb`),
    articleRunId: uuid("article_run_id").references(() => articleRuns.id, {
      onDelete: "restrict",
    }),
    createdAt: createdAt(),
  },
  (t) => [
    index("article_checks_version_idx").on(t.articleVersionId, t.kind),
    uniqueIndex("article_checks_run_kind_unique")
      .on(t.articleRunId, t.kind)
      .where(sql`article_run_id IS NOT NULL`),
    inCheck("article_checks_kind_check", t.kind, ["lint", "fact_check"]),
  ],
);

export const researchPacks = pgTable(
  "research_packs",
  {
    id: id(),
    articleId: uuid("article_id")
      .notNull()
      .references(() => articles.id, { onDelete: "restrict" }),
    sourceMode: text("source_mode").notNull(),
    serpNotes: text("serp_notes"),
    sources: jsonb("sources").notNull(),
    serpRaw: jsonb("serp_raw"),
    createdAt: createdAt(),
  },
  (t) => [
    unique("research_packs_id_article_unique").on(t.id, t.articleId),
    inCheck("research_packs_source_mode_check", t.sourceMode, ["mixed", "only_mine"]),
  ],
);

export const revisionRequests = pgTable(
  "revision_requests",
  {
    id: id(),
    articleId: uuid("article_id").notNull(),
    siteId: uuid("site_id").notNull(),
    requestedBy: text("requested_by").references(() => authUsers.id, { onDelete: "set null" }),
    requestText: text("request_text").notNull(),
    // `customer` (counts against the quota) or `tk_repair` (the app's own
    // repair at the auto-publish date, D74/D75: no quota, no requester).
    kind: text("kind").notNull().default("customer"),
    baseVersionId: uuid("base_version_id")
      .notNull()
      .references(() => articleVersions.id, { onDelete: "restrict" }),
    status: text("status").notNull().default("queued"),
    periodMonth: date("period_month").notNull(),
    resultVersionId: uuid("result_version_id").references(() => articleVersions.id, {
      onDelete: "restrict",
    }),
    error: text("error"),
    // The stuck sweep re-queued it once (M5 review #3); stuck again = failed.
    sweptAt: tstz("swept_at"),
    createdAt: createdAt(),
    finishedAt: tstz("finished_at"),
  },
  (t) => [
    foreignKey({
      name: "revision_requests_article_site_fk",
      columns: [t.articleId, t.siteId],
      foreignColumns: [articles.id, articles.siteId],
    }).onDelete("restrict"),
    uniqueIndex("revision_requests_one_active")
      .on(t.articleId)
      .where(sql`status IN ('queued', 'running')`),
    inCheck("revision_requests_kind_check", t.kind, ["customer", "tk_repair"]),
    inCheck("revision_requests_status_check", t.status, [
      "queued",
      "running",
      "done",
      "failed",
      "cancelled",
    ]),
    check(
      "revision_requests_period_month_check",
      sql`${t.periodMonth} = date_trunc('month', ${t.periodMonth})::date`,
    ),
  ],
);

export const revisionQuota = pgTable(
  "revision_quota",
  {
    siteId: uuid("site_id")
      .notNull()
      .references(() => sites.id, { onDelete: "restrict" }),
    periodMonth: date("period_month").notNull(),
    used: smallint("used").notNull().default(0),
    allowed: smallint("allowed").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.siteId, t.periodMonth] }),
    check("revision_quota_used_check", sql`${t.used} >= 0 AND ${t.used} <= ${t.allowed}`),
  ],
);

export const media = pgTable(
  "media",
  {
    id: id(),
    siteId: uuid("site_id")
      .notNull()
      .references(() => sites.id, { onDelete: "restrict" }),
    articleId: uuid("article_id").references(() => articles.id, { onDelete: "restrict" }),
    source: text("source").notNull(),
    pixabayId: bigint("pixabay_id", { mode: "number" }),
    pixabayPageUrl: text("pixabay_page_url"),
    sourceUrl: text("source_url"),
    originalMime: text("original_mime"),
    storagePath: text("storage_path").notNull(),
    fileName: text("file_name").notNull(),
    altText: text("alt_text"),
    width: integer("width"),
    height: integer("height"),
    bytes: integer("bytes"),
    sha256: text("sha256"),
    wpMediaId: bigint("wp_media_id", { mode: "number" }),
    wpUrl: text("wp_url"),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("media_site_wp_media_unique")
      .on(t.siteId, t.wpMediaId)
      .where(sql`wp_media_id IS NOT NULL`),
    inCheck("media_source_check", t.source, ["pixabay", "upload"]),
  ],
);

// Pixabay search answers, kept 24 hours: the API terms ask for requests to
// be cached that long (pixabay.com/api/docs, checked 2026-12-06). Shared by
// all sites; the hits hold no customer data.
export const imageSearches = pgTable(
  "image_searches",
  {
    id: id(),
    queryKey: text("query_key").notNull(),
    params: jsonb("params").notNull(),
    hits: jsonb("hits").notNull(),
    totalHits: integer("total_hits"),
    fetchedAt: tstz("fetched_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("image_searches_query_key_unique").on(t.queryKey)],
);

// The customer's "Zmień obraz" in the editor (M5 step 4d): a Pixabay search
// or a pick (download) runs as a job; the editor polls the row. The answer
// of a search is in `image_searches` (by `query_key`); a pick's file is the
// `media` row.
export const imageRequests = pgTable(
  "image_requests",
  {
    id: id(),
    siteId: uuid("site_id")
      .notNull()
      .references(() => sites.id, { onDelete: "restrict" }),
    articleId: uuid("article_id")
      .notNull()
      .references(() => articles.id, { onDelete: "restrict" }),
    kind: text("kind").notNull(),
    query: text("query").notNull(),
    lang: text("lang").notNull(),
    queryKey: text("query_key").notNull(),
    pixabayId: bigint("pixabay_id", { mode: "number" }),
    status: text("status").notNull().default("queued"),
    error: text("error"),
    mediaId: uuid("media_id").references(() => media.id, { onDelete: "set null" }),
    createdBy: text("created_by").references(() => authUsers.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    finishedAt: tstz("finished_at"),
  },
  (t) => [
    index("image_requests_site_created_idx").on(t.siteId, t.createdAt),
    inCheck("image_requests_kind_check", t.kind, ["search", "pick"]),
    inCheck("image_requests_status_check", t.status, ["queued", "done", "failed"]),
  ],
);

export const indexingChecks = pgTable(
  "indexing_checks",
  {
    id: id(),
    articleId: uuid("article_id")
      .notNull()
      .references(() => articles.id, { onDelete: "restrict" }),
    url: text("url").notNull(),
    checkedAt: tstz("checked_at").notNull().defaultNow(),
    httpStatus: smallint("http_status"),
    hasNoindex: boolean("has_noindex"),
    canonicalUrl: text("canonical_url"),
    canonicalOk: boolean("canonical_ok"),
    inSitemap: boolean("in_sitemap"),
    sitemapUrl: text("sitemap_url"),
    ok: boolean("ok").notNull(),
    details: jsonb("details"),
  },
  (t) => [index("indexing_checks_article_idx").on(t.articleId, t.checkedAt)],
);
