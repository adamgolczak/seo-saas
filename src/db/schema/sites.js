// Sites and the WordPress connection (SCHEMA.md §3).
import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  customType,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  smallint,
  text,
  time,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { createdAt, id, inCheck, tstz, updatedAt } from "./_helpers.js";
import { authUsers } from "./auth.js";
import { customers } from "./billing.js";
import { briefVersions } from "./brief.js";
import { bibleTranslations } from "./bible.js";

export const bytea = customType({ dataType: () => "bytea" });

export const sites = pgTable(
  "sites",
  {
    id: id(),
    customerId: uuid("customer_id")
      .notNull()
      .references(() => customers.id, { onDelete: "restrict" }),
    url: text("url").notNull(),
    homeUrlKey: text("home_url_key"),
    name: text("name").notNull(),
    language: text("language").notNull().default("pl"),
    status: text("status").notNull().default("onboarding"),
    connectionStatus: text("connection_status").notNull().default("pending"),
    lastCheckinAt: tstz("last_checkin_at"),
    pluginVersion: text("plugin_version"),
    wpVersion: text("wp_version"),
    phpVersion: text("php_version"),
    seoPlugin: text("seo_plugin"),
    // URLs the plugin reports at every check-in (home, siteurl, ajax, cron,
    // admin); the wake-up job only calls hosts matching home_url_key.
    wpEndpoints: jsonb("wp_endpoints"),
    lastWakeupAt: tstz("last_wakeup_at"),
    // Headless sites (D137): the newest check of both addresses
    // (src/lib/headless.js), shown in Ustawienia; NULL when not headless.
    headlessCheck: jsonb("headless_check"),
    headlessCheckedAt: tstz("headless_checked_at"),
    // Headless sites (D156): where the frontend serves posts, as a path
    // template with `{slug}` (`/czytelnia/{slug}`). NULL: not set yet (the
    // headless check may detect it); '': the same path as in WordPress.
    postsPath: text("posts_path"),
    // HTTP password protection (.htaccess, D139): sent as Basic auth on
    // every request the app makes to the site's addresses. The password is
    // AES-256-GCM encrypted with SITE_SECRET_KEYS (src/lib/plugin/secrets.js).
    httpAuthUser: text("http_auth_user"),
    httpAuthCiphertext: bytea("http_auth_ciphertext"),
    httpAuthKeyId: text("http_auth_key_id"),
    lastSyncedAt: tstz("last_synced_at"),
    activeBriefVersionId: uuid("active_brief_version_id").references(() => briefVersions.id, {
      onDelete: "restrict",
    }),
    // Presets: app-owned, only switched off by an admin (SCHEMA.md [B8]).
    industryCode: text("industry_code"),
    presetForceManualApproval: boolean("preset_force_manual_approval").notNull().default(false),
    presetVersePlaceholders: boolean("preset_verse_placeholders").notNull().default(false),
    presetDoctrinalCheck: boolean("preset_doctrinal_check").notNull().default(false),
    presetNoMedicalAdvice: boolean("preset_no_medical_advice").notNull().default(false),
    presetNoIndividualAdvice: boolean("preset_no_individual_advice").notNull().default(false),
    presetAllergenCaution: boolean("preset_allergen_caution").notNull().default(false),
    presetLocalSeo: boolean("preset_local_seo").notNull().default(false),
    bibleTranslationCode: text("bible_translation_code").references(() => bibleTranslations.code),
    // Approval
    approvalMode: text("approval_mode").notNull().default("auto_after_days"),
    autoAfterDays: smallint("auto_after_days").notNull().default(3),
    topicApprovalRequired: boolean("topic_approval_required").notNull().default(false),
    // "Tylko moje kategorie" (D142): the AI never adds a category.
    onlyOwnCategories: boolean("only_own_categories").notNull().default(false),
    // Review links (D122): `authors` = only the article's credited author
    // gets one; `anyone` = also any person the customer names.
    reviewLinkMode: text("review_link_mode").notNull().default("authors"),
    // Schedule (D9): ISO weekdays, 1 = Monday.
    publishDays: smallint("publish_days")
      .array()
      .notNull()
      .default(sql`'{2,4}'`),
    publishTime: time("publish_time").notNull().default("09:00"),
    timezone: text("timezone").notNull().default("Europe/Warsaw"),
    guidelines: text("guidelines"),
    guidelinesUpdatedAt: tstz("guidelines_updated_at"),
    guidelinesUpdatedBy: text("guidelines_updated_by").references(() => authUsers.id, {
      onDelete: "set null",
    }),
    plannerSettings: jsonb("planner_settings")
      .notNull()
      .default(sql`'{"max_new_items": 4, "min_volume": 20, "max_kd": 35}'::jsonb`),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    archivedAt: tstz("archived_at"),
  },
  (t) => [
    unique("sites_id_customer_unique").on(t.id, t.customerId),
    uniqueIndex("sites_home_url_key_connected")
      .on(t.homeUrlKey)
      .where(sql`connection_status = 'connected' AND archived_at IS NULL`),
    index("sites_customer_idx").on(t.customerId),
    inCheck("sites_status_check", t.status, ["onboarding", "active", "paused", "archived"]),
    inCheck("sites_connection_status_check", t.connectionStatus, [
      "pending",
      "connected",
      "stale",
      "disconnected",
    ]),
    check(
      "sites_seo_plugin_check",
      sql`${t.seoPlugin} IS NULL OR ${t.seoPlugin} IN ('yoast', 'rank_math', 'none')`,
    ),
    inCheck("sites_approval_mode_check", t.approvalMode, ["auto_after_days", "always_manual"]),
    inCheck("sites_review_link_mode_check", t.reviewLinkMode, ["authors", "anyone"]),
    check("sites_auto_after_days_check", sql`${t.autoAfterDays} BETWEEN 1 AND 7`),
    check(
      "sites_publish_days_check",
      sql`cardinality(${t.publishDays}) >= 1 AND ${t.publishDays} <@ '{1,2,3,4,5,6,7}'::smallint[]`,
    ),
  ],
);

export const siteCredentials = pgTable(
  "site_credentials",
  {
    id: id(),
    siteId: uuid("site_id")
      .notNull()
      .references(() => sites.id, { onDelete: "restrict" }),
    secretVersion: integer("secret_version").notNull(),
    secretCiphertext: bytea("secret_ciphertext").notNull(),
    encKeyId: text("enc_key_id").notNull(),
    createdAt: createdAt(),
    revokedAt: tstz("revoked_at"),
  },
  (t) => [
    unique("site_credentials_site_version_unique").on(t.siteId, t.secretVersion),
    uniqueIndex("site_credentials_one_active")
      .on(t.siteId)
      .where(sql`revoked_at IS NULL`),
  ],
);

export const connectCodes = pgTable(
  "connect_codes",
  {
    id: id(),
    codeHash: bytea("code_hash").notNull().unique(),
    customerId: uuid("customer_id")
      .notNull()
      .references(() => customers.id, { onDelete: "restrict" }),
    siteId: uuid("site_id")
      .notNull()
      .references(() => sites.id, { onDelete: "restrict" }),
    createdBy: text("created_by").references(() => authUsers.id, { onDelete: "set null" }),
    siteUrl: text("site_url").notNull(),
    expiresAt: tstz("expires_at").notNull(),
    usedAt: tstz("used_at"),
    pluginInstallId: text("plugin_install_id"),
    // PKCE: base64url(sha256(verifier)) sent by the plugin when the flow
    // starts; the exchange must present the verifier, so a code leaked
    // through a redirect, log or Referer is useless on its own.
    codeChallenge: text("code_challenge").notNull(),
    // Credential created by the exchange, so a retried exchange (lost
    // response) returns the same secret.
    credentialId: uuid("credential_id").references(() => siteCredentials.id, {
      onDelete: "restrict",
    }),
    createdAt: createdAt(),
  },
  (t) => [
    foreignKey({
      name: "connect_codes_site_customer_fk",
      columns: [t.siteId, t.customerId],
      foreignColumns: [sites.id, sites.customerId],
    }),
  ],
);

export const requestNonces = pgTable(
  "request_nonces",
  {
    siteId: uuid("site_id")
      .notNull()
      .references(() => sites.id, { onDelete: "cascade" }),
    nonce: text("nonce").notNull(),
    direction: text("direction").notNull(),
    receivedAt: tstz("received_at").notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.siteId, t.nonce] }),
    index("request_nonces_received_idx").on(t.receivedAt),
    inCheck("request_nonces_direction_check", t.direction, ["plugin_to_app", "app_to_plugin"]),
  ],
);

export const wpUsers = pgTable(
  "wp_users",
  {
    id: id(),
    siteId: uuid("site_id")
      .notNull()
      .references(() => sites.id, { onDelete: "restrict" }),
    wpUserId: bigint("wp_user_id", { mode: "number" }).notNull(),
    displayName: text("display_name").notNull(),
    roles: text("roles")
      .array()
      .notNull()
      .default(sql`'{}'`),
    bio: text("bio"),
    profileUrl: text("profile_url"),
    removedAt: tstz("removed_at"),
    syncedAt: tstz("synced_at").notNull().defaultNow(),
  },
  (t) => [unique("wp_users_site_wp_user_unique").on(t.siteId, t.wpUserId)],
);

export const wpTerms = pgTable(
  "wp_terms",
  {
    id: id(),
    siteId: uuid("site_id")
      .notNull()
      .references(() => sites.id, { onDelete: "restrict" }),
    taxonomy: text("taxonomy").notNull(),
    wpTermId: bigint("wp_term_id", { mode: "number" }).notNull(),
    name: text("name").notNull(),
    slug: text("slug").notNull(),
    parentWpTermId: bigint("parent_wp_term_id", { mode: "number" }),
    postCount: integer("post_count"),
    // Category description (plugin 0.1.4+; NULL from older plugins), shown in
    // "Kategorie" and given to the writer (D142).
    description: text("description"),
    // WordPress's default category (option default_category): can't be
    // deleted; posts of a deleted category move there (D142).
    isDefault: boolean("is_default").notNull().default(false),
    removedAt: tstz("removed_at"),
    syncedAt: tstz("synced_at").notNull().defaultNow(),
  },
  (t) => [
    unique("wp_terms_site_taxonomy_term_unique").on(t.siteId, t.taxonomy, t.wpTermId),
    inCheck("wp_terms_taxonomy_check", t.taxonomy, ["category", "post_tag"]),
  ],
);

export const wpPosts = pgTable(
  "wp_posts",
  {
    id: id(),
    siteId: uuid("site_id")
      .notNull()
      .references(() => sites.id, { onDelete: "restrict" }),
    wpPostId: bigint("wp_post_id", { mode: "number" }).notNull(),
    postType: text("post_type").notNull(),
    wpStatus: text("wp_status").notNull(),
    title: text("title"),
    permalink: text("permalink"),
    slug: text("slug"),
    // WordPress post_author (plugin 0.1.2+; NULL from older plugins). Shows
    // the brief builder what each author has written.
    authorWpUserId: bigint("author_wp_user_id", { mode: "number" }),
    modifiedGmt: tstz("modified_gmt"),
    contentHash: text("content_hash"),
    lastSyncedAt: tstz("last_synced_at").notNull().defaultNow(),
    removedAt: tstz("removed_at"),
  },
  (t) => [
    unique("wp_posts_site_wp_post_unique").on(t.siteId, t.wpPostId),
    inCheck("wp_posts_post_type_check", t.postType, ["post", "page"]),
  ],
);

export const siteAuthors = pgTable(
  "site_authors",
  {
    id: id(),
    siteId: uuid("site_id")
      .notNull()
      .references(() => sites.id, { onDelete: "restrict" }),
    // NULL while the app is creating the WordPress account (D47).
    wpUserId: bigint("wp_user_id", { mode: "number" }),
    // `ok` (linked to a WordPress user), `creating` (upsert_author queued),
    // `failed` (WordPress refused it; wp_error says why).
    wpState: text("wp_state").notNull().default("ok"),
    wpError: text("wp_error"),
    name: text("name").notNull(),
    roleText: text("role_text"),
    expertise: text("expertise")
      .array()
      .notNull()
      .default(sql`'{}'`),
    styleNotes: text("style_notes"),
    expertiseSource: text("expertise_source").notNull().default("ai"),
    styleSource: text("style_source").notNull().default("ai"),
    isDefault: boolean("is_default").notNull().default(false),
    active: boolean("active").notNull().default(true),
    // Review links (D108): where the author's link goes (typed by the
    // customer; WordPress e-mails are never synced, C17), and whether the
    // author may approve through it ("Może akceptować", off by default).
    reviewEmail: text("review_email"),
    reviewCanApprove: boolean("review_can_approve").notNull().default(false),
    // D145: articles credited to this author publish only after the author
    // approves them through their review link (Pro; needs review_email).
    consentRequired: boolean("consent_required").notNull().default(false),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("site_authors_site_wp_user_unique").on(t.siteId, t.wpUserId),
    uniqueIndex("site_authors_one_default")
      .on(t.siteId)
      .where(sql`is_default`),
    foreignKey({
      name: "site_authors_wp_user_fk",
      columns: [t.siteId, t.wpUserId],
      foreignColumns: [wpUsers.siteId, wpUsers.wpUserId],
    }),
    inCheck("site_authors_wp_state_check", t.wpState, ["ok", "creating", "failed"]),
    check("site_authors_linked_check", sql`(${t.wpState} = 'ok') = (${t.wpUserId} IS NOT NULL)`),
    check(
      "site_authors_default_linked_check",
      sql`NOT ${t.isDefault} OR ${t.wpUserId} IS NOT NULL`,
    ),
    inCheck("site_authors_expertise_source_check", t.expertiseSource, ["ai", "customer"]),
    inCheck("site_authors_style_source_check", t.styleSource, ["ai", "customer"]),
  ],
);

export const pluginReleases = pgTable(
  "plugin_releases",
  {
    version: text("version").primaryKey(),
    zipPath: text("zip_path").notNull(),
    sha256: text("sha256").notNull(),
    minWp: text("min_wp"),
    minPhp: text("min_php"),
    changelog: text("changelog"),
    releasedAt: tstz("released_at").notNull().defaultNow(),
    isCurrent: boolean("is_current").notNull().default(false),
  },
  (t) => [
    uniqueIndex("plugin_releases_one_current")
      .on(t.isCurrent)
      .where(sql`is_current`),
  ],
);
