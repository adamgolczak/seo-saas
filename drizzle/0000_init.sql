CREATE TABLE "auth_accounts" (
	"id" text PRIMARY KEY NOT NULL,
	"account_id" text NOT NULL,
	"provider_id" text NOT NULL,
	"user_id" text NOT NULL,
	"access_token" text,
	"refresh_token" text,
	"id_token" text,
	"access_token_expires_at" timestamp with time zone,
	"refresh_token_expires_at" timestamp with time zone,
	"scope" text,
	"password" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "auth_sessions" (
	"id" text PRIMARY KEY NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"token" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ip_address" text,
	"user_agent" text,
	"user_id" text NOT NULL,
	"impersonated_by" text,
	CONSTRAINT "auth_sessions_token_unique" UNIQUE("token")
);
--> statement-breakpoint
CREATE TABLE "auth_users" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"email" text NOT NULL,
	"email_verified" boolean DEFAULT false NOT NULL,
	"image" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"role" text DEFAULT 'user',
	"banned" boolean DEFAULT false,
	"ban_reason" text,
	"ban_expires" timestamp with time zone,
	CONSTRAINT "auth_users_email_unique" UNIQUE("email")
);
--> statement-breakpoint
CREATE TABLE "auth_verifications" (
	"id" text PRIMARY KEY NOT NULL,
	"identifier" text NOT NULL,
	"value" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "customer_members" (
	"customer_id" uuid NOT NULL,
	"user_id" text NOT NULL,
	"role" text DEFAULT 'owner' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "customer_members_customer_id_user_id_pk" PRIMARY KEY("customer_id","user_id"),
	CONSTRAINT "customer_members_user_id_unique" UNIQUE("user_id"),
	CONSTRAINT "customer_members_role_check" CHECK ("customer_members"."role" IN ('owner', 'member'))
);
--> statement-breakpoint
CREATE TABLE "customers" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"name" text NOT NULL,
	"plan_override_code" text,
	"polar_customer_id" text,
	"complimentary_until" timestamp with time zone,
	"complimentary_note" text,
	"complimentary_set_by" text,
	"locale" text DEFAULT 'pl' NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"anonymised_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "customers_polar_customer_id_unique" UNIQUE("polar_customer_id"),
	CONSTRAINT "customers_status_check" CHECK ("customers"."status" IN ('active', 'anonymised'))
);
--> statement-breakpoint
CREATE TABLE "fx_rates" (
	"rate_date" date NOT NULL,
	"base" char(3) NOT NULL,
	"quote" char(3) NOT NULL,
	"rate" numeric(18, 8) NOT NULL,
	"source" text NOT NULL,
	CONSTRAINT "fx_rates_rate_date_base_quote_pk" PRIMARY KEY("rate_date","base","quote")
);
--> statement-breakpoint
CREATE TABLE "plan_products" (
	"polar_product_id" text PRIMARY KEY NOT NULL,
	"plan_code" text NOT NULL,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "plans" (
	"code" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"articles_per_month" smallint NOT NULL,
	"revisions_per_site_month" smallint NOT NULL,
	"max_sites" smallint NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "polar_orders" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"polar_order_id" text NOT NULL,
	"customer_id" uuid NOT NULL,
	"subscription_id" uuid,
	"status" text NOT NULL,
	"billing_reason" text,
	"currency" char(3) NOT NULL,
	"subtotal_amount" integer NOT NULL,
	"discount_amount" integer DEFAULT 0 NOT NULL,
	"net_amount" integer NOT NULL,
	"tax_amount" integer DEFAULT 0 NOT NULL,
	"total_amount" integer NOT NULL,
	"refunded_amount" integer DEFAULT 0 NOT NULL,
	"platform_fee_amount" integer,
	"paid_at" timestamp with time zone,
	"polar_modified_at" timestamp with time zone,
	"raw" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "polar_orders_polar_order_id_unique" UNIQUE("polar_order_id")
);
--> statement-breakpoint
CREATE TABLE "polar_webhook_events" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"webhook_id" text NOT NULL,
	"customer_id" uuid,
	"event_type" text NOT NULL,
	"object_id" text,
	"payload" jsonb NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"processed_at" timestamp with time zone,
	"failed_at" timestamp with time zone,
	"attempts" integer DEFAULT 0 NOT NULL,
	"last_error" text,
	CONSTRAINT "polar_webhook_events_webhook_id_unique" UNIQUE("webhook_id")
);
--> statement-breakpoint
CREATE TABLE "subscriptions" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"customer_id" uuid NOT NULL,
	"polar_subscription_id" text NOT NULL,
	"polar_customer_id" text NOT NULL,
	"polar_product_id" text NOT NULL,
	"status" text NOT NULL,
	"amount" integer,
	"currency" char(3),
	"current_period_start" timestamp with time zone,
	"current_period_end" timestamp with time zone,
	"cancel_at_period_end" boolean DEFAULT false NOT NULL,
	"canceled_at" timestamp with time zone,
	"started_at" timestamp with time zone,
	"ends_at" timestamp with time zone,
	"ended_at" timestamp with time zone,
	"past_due_at" timestamp with time zone,
	"polar_modified_at" timestamp with time zone,
	"raw" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "subscriptions_polar_subscription_id_unique" UNIQUE("polar_subscription_id"),
	CONSTRAINT "subscriptions_status_check" CHECK ("subscriptions"."status" IN ('incomplete', 'incomplete_expired', 'trialing', 'active', 'past_due', 'canceled', 'unpaid'))
);
--> statement-breakpoint
CREATE TABLE "connect_codes" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"code_hash" "bytea" NOT NULL,
	"customer_id" uuid NOT NULL,
	"site_id" uuid NOT NULL,
	"created_by" text,
	"site_url" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone,
	"plugin_install_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "connect_codes_code_hash_unique" UNIQUE("code_hash")
);
--> statement-breakpoint
CREATE TABLE "plugin_releases" (
	"version" text PRIMARY KEY NOT NULL,
	"zip_path" text NOT NULL,
	"sha256" text NOT NULL,
	"min_wp" text,
	"min_php" text,
	"changelog" text,
	"released_at" timestamp with time zone DEFAULT now() NOT NULL,
	"is_current" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
CREATE TABLE "request_nonces" (
	"site_id" uuid NOT NULL,
	"nonce" text NOT NULL,
	"direction" text NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "request_nonces_site_id_nonce_pk" PRIMARY KEY("site_id","nonce"),
	CONSTRAINT "request_nonces_direction_check" CHECK ("request_nonces"."direction" IN ('plugin_to_app', 'app_to_plugin'))
);
--> statement-breakpoint
CREATE TABLE "site_authors" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"site_id" uuid NOT NULL,
	"wp_user_id" bigint NOT NULL,
	"name" text NOT NULL,
	"role_text" text,
	"expertise" text[] DEFAULT '{}' NOT NULL,
	"style_notes" text,
	"expertise_source" text DEFAULT 'ai' NOT NULL,
	"style_source" text DEFAULT 'ai' NOT NULL,
	"is_default" boolean DEFAULT false NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "site_authors_site_wp_user_unique" UNIQUE("site_id","wp_user_id"),
	CONSTRAINT "site_authors_expertise_source_check" CHECK ("site_authors"."expertise_source" IN ('ai', 'customer')),
	CONSTRAINT "site_authors_style_source_check" CHECK ("site_authors"."style_source" IN ('ai', 'customer'))
);
--> statement-breakpoint
CREATE TABLE "site_credentials" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"site_id" uuid NOT NULL,
	"secret_version" integer NOT NULL,
	"secret_ciphertext" "bytea" NOT NULL,
	"enc_key_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"revoked_at" timestamp with time zone,
	CONSTRAINT "site_credentials_site_version_unique" UNIQUE("site_id","secret_version")
);
--> statement-breakpoint
CREATE TABLE "sites" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"customer_id" uuid NOT NULL,
	"url" text NOT NULL,
	"home_url_key" text,
	"name" text NOT NULL,
	"language" text DEFAULT 'pl' NOT NULL,
	"status" text DEFAULT 'onboarding' NOT NULL,
	"connection_status" text DEFAULT 'pending' NOT NULL,
	"last_checkin_at" timestamp with time zone,
	"plugin_version" text,
	"wp_version" text,
	"php_version" text,
	"seo_plugin" text,
	"active_brief_version_id" uuid,
	"industry_code" text,
	"preset_force_manual_approval" boolean DEFAULT false NOT NULL,
	"preset_verse_placeholders" boolean DEFAULT false NOT NULL,
	"preset_doctrinal_check" boolean DEFAULT false NOT NULL,
	"preset_no_medical_advice" boolean DEFAULT false NOT NULL,
	"preset_no_individual_advice" boolean DEFAULT false NOT NULL,
	"preset_allergen_caution" boolean DEFAULT false NOT NULL,
	"preset_local_seo" boolean DEFAULT false NOT NULL,
	"bible_translation_code" text,
	"approval_mode" text DEFAULT 'auto_after_days' NOT NULL,
	"auto_after_days" smallint DEFAULT 3 NOT NULL,
	"topic_approval_required" boolean DEFAULT false NOT NULL,
	"publish_days" smallint[] DEFAULT '{2,4}' NOT NULL,
	"publish_time" time DEFAULT '09:00' NOT NULL,
	"timezone" text DEFAULT 'Europe/Warsaw' NOT NULL,
	"guidelines" text,
	"guidelines_updated_at" timestamp with time zone,
	"guidelines_updated_by" text,
	"planner_settings" jsonb DEFAULT '{"max_new_items": 4, "min_volume": 20, "max_kd": 35}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"archived_at" timestamp with time zone,
	CONSTRAINT "sites_id_customer_unique" UNIQUE("id","customer_id"),
	CONSTRAINT "sites_status_check" CHECK ("sites"."status" IN ('onboarding', 'active', 'paused', 'archived')),
	CONSTRAINT "sites_connection_status_check" CHECK ("sites"."connection_status" IN ('pending', 'connected', 'stale', 'disconnected')),
	CONSTRAINT "sites_seo_plugin_check" CHECK ("sites"."seo_plugin" IS NULL OR "sites"."seo_plugin" IN ('yoast', 'rank_math', 'none')),
	CONSTRAINT "sites_approval_mode_check" CHECK ("sites"."approval_mode" IN ('auto_after_days', 'always_manual')),
	CONSTRAINT "sites_auto_after_days_check" CHECK ("sites"."auto_after_days" BETWEEN 1 AND 7),
	CONSTRAINT "sites_publish_days_check" CHECK (cardinality("sites"."publish_days") >= 1 AND "sites"."publish_days" <@ '{1,2,3,4,5,6,7}'::smallint[])
);
--> statement-breakpoint
CREATE TABLE "wp_posts" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"site_id" uuid NOT NULL,
	"wp_post_id" bigint NOT NULL,
	"post_type" text NOT NULL,
	"wp_status" text NOT NULL,
	"title" text,
	"permalink" text,
	"slug" text,
	"modified_gmt" timestamp with time zone,
	"content_hash" text,
	"last_synced_at" timestamp with time zone DEFAULT now() NOT NULL,
	"removed_at" timestamp with time zone,
	CONSTRAINT "wp_posts_site_wp_post_unique" UNIQUE("site_id","wp_post_id"),
	CONSTRAINT "wp_posts_post_type_check" CHECK ("wp_posts"."post_type" IN ('post', 'page'))
);
--> statement-breakpoint
CREATE TABLE "wp_terms" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"site_id" uuid NOT NULL,
	"taxonomy" text NOT NULL,
	"wp_term_id" bigint NOT NULL,
	"name" text NOT NULL,
	"slug" text NOT NULL,
	"parent_wp_term_id" bigint,
	"post_count" integer,
	"removed_at" timestamp with time zone,
	"synced_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "wp_terms_site_taxonomy_term_unique" UNIQUE("site_id","taxonomy","wp_term_id"),
	CONSTRAINT "wp_terms_taxonomy_check" CHECK ("wp_terms"."taxonomy" IN ('category', 'post_tag'))
);
--> statement-breakpoint
CREATE TABLE "wp_users" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"site_id" uuid NOT NULL,
	"wp_user_id" bigint NOT NULL,
	"display_name" text NOT NULL,
	"roles" text[] DEFAULT '{}' NOT NULL,
	"bio" text,
	"profile_url" text,
	"removed_at" timestamp with time zone,
	"synced_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "wp_users_site_wp_user_unique" UNIQUE("site_id","wp_user_id")
);
--> statement-breakpoint
CREATE TABLE "brief_customer_fields" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"site_id" uuid NOT NULL,
	"json_path" text NOT NULL,
	"value" jsonb NOT NULL,
	"set_by" text,
	"set_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "brief_customer_fields_site_path_unique" UNIQUE("site_id","json_path")
);
--> statement-breakpoint
CREATE TABLE "brief_runs" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"site_id" uuid NOT NULL,
	"request" text NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"input" jsonb,
	"output" jsonb,
	"model" text,
	"api_call_id" uuid,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	CONSTRAINT "brief_runs_request_check" CHECK ("brief_runs"."request" = 'full' OR "brief_runs"."request" LIKE 'field:%'),
	CONSTRAINT "brief_runs_status_check" CHECK ("brief_runs"."status" IN ('queued', 'crawling', 'running', 'done', 'failed'))
);
--> statement-breakpoint
CREATE TABLE "brief_versions" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"site_id" uuid NOT NULL,
	"version_no" integer NOT NULL,
	"origin" text NOT NULL,
	"brief_run_id" uuid,
	"parent_version_id" uuid,
	"content" jsonb NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"approved_at" timestamp with time zone,
	"approved_by" text,
	CONSTRAINT "brief_versions_site_version_unique" UNIQUE("site_id","version_no"),
	CONSTRAINT "brief_versions_origin_check" CHECK ("brief_versions"."origin" IN ('ai_full', 'ai_field', 'customer_edit')),
	CONSTRAINT "brief_versions_status_check" CHECK ("brief_versions"."status" IN ('draft', 'approved', 'superseded'))
);
--> statement-breakpoint
CREATE TABLE "calendar_items" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"site_id" uuid NOT NULL,
	"customer_id" uuid NOT NULL,
	"origin" text NOT NULL,
	"planner_item_id" text,
	"plan_run_id" uuid,
	"planner_job" jsonb,
	"job" jsonb,
	"primary_keyword" text NOT NULL,
	"primary_query_key" text NOT NULL,
	"cluster_id" uuid,
	"customer_title" text,
	"customer_keyword" text,
	"notes" text,
	"customer_edited_at" timestamp with time zone,
	"source_mode" text DEFAULT 'mixed' NOT NULL,
	"topic_approval" text DEFAULT 'not_required' NOT NULL,
	"topic_approved_by" text,
	"topic_approved_at" timestamp with time zone,
	"status" text DEFAULT 'scheduled' NOT NULL,
	"scheduled_publish_at" timestamp with time zone NOT NULL,
	"write_start_at" timestamp with time zone NOT NULL,
	"reminded_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "calendar_items_id_site_unique" UNIQUE("id","site_id"),
	CONSTRAINT "calendar_items_origin_check" CHECK ("calendar_items"."origin" IN ('planner', 'customer')),
	CONSTRAINT "calendar_items_source_mode_check" CHECK ("calendar_items"."source_mode" IN ('mixed', 'only_mine')),
	CONSTRAINT "calendar_items_topic_approval_check" CHECK ("calendar_items"."topic_approval" IN ('not_required', 'pending', 'approved', 'rejected')),
	CONSTRAINT "calendar_items_status_check" CHECK ("calendar_items"."status" IN ('scheduled', 'skipped', 'handed_off')),
	CONSTRAINT "calendar_items_write_before_publish" CHECK ("calendar_items"."write_start_at" < "calendar_items"."scheduled_publish_at")
);
--> statement-breakpoint
CREATE TABLE "customer_sources" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"calendar_item_id" uuid NOT NULL,
	"position" smallint NOT NULL,
	"kind" text NOT NULL,
	"url" text,
	"text" text,
	"title" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "customer_sources_item_position_unique" UNIQUE("calendar_item_id","position"),
	CONSTRAINT "customer_sources_position_check" CHECK ("customer_sources"."position" BETWEEN 1 AND 10),
	CONSTRAINT "customer_sources_kind_check" CHECK ("customer_sources"."kind" IN ('url', 'text')),
	CONSTRAINT "customer_sources_kind_value_check" CHECK (("customer_sources"."kind" = 'url' AND "customer_sources"."url" IS NOT NULL) OR ("customer_sources"."kind" = 'text' AND "customer_sources"."text" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "keyword_clusters" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"site_id" uuid NOT NULL,
	"name" text NOT NULL,
	"pillar_keyword" text,
	"pillar_query_key" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "keyword_clusters_site_pillar_unique" UNIQUE("site_id","pillar_query_key")
);
--> statement-breakpoint
CREATE TABLE "keywords" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"site_id" uuid NOT NULL,
	"cluster_id" uuid,
	"keyword" text NOT NULL,
	"query_key" text NOT NULL,
	"query_key_version" smallint DEFAULT 1 NOT NULL,
	"variants" text[] DEFAULT '{}' NOT NULL,
	"data_country" text,
	"data_language" text,
	"search_volume" integer,
	"ai_search_volume" integer,
	"keyword_difficulty" smallint,
	"cpc" numeric(10, 2),
	"competition" text,
	"dfs_intent" text,
	"intent" text,
	"role" text,
	"priority" smallint,
	"covered_by_url" text,
	"skip_reason" text,
	"first_plan_run_id" uuid,
	"last_plan_run_id" uuid,
	"data_fetched_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "keywords_site_query_key_unique" UNIQUE("site_id","query_key")
);
--> statement-breakpoint
CREATE TABLE "plan_attempts" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"plan_run_id" uuid NOT NULL,
	"attempt_no" smallint NOT NULL,
	"model" text NOT NULL,
	"output" jsonb,
	"check_ok" boolean,
	"check_failures" jsonb,
	"check_warnings" jsonb,
	"api_call_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "plan_attempts_run_attempt_unique" UNIQUE("plan_run_id","attempt_no")
);
--> statement-breakpoint
CREATE TABLE "plan_runs" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"site_id" uuid NOT NULL,
	"mode" text NOT NULL,
	"seed" text,
	"calendar_item_id" uuid,
	"brief_version_id" uuid,
	"data_market" jsonb,
	"dfs_location_code" integer,
	"dfs_language_code" text,
	"input" jsonb,
	"status" text DEFAULT 'queued' NOT NULL,
	"accepted_attempt_id" uuid,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	CONSTRAINT "plan_runs_mode_check" CHECK ("plan_runs"."mode" IN ('seeds', 'plan', 'manual')),
	CONSTRAINT "plan_runs_status_check" CHECK ("plan_runs"."status" IN ('queued', 'fetching_data', 'planning', 'ok', 'wrong_market', 'failed_check', 'failed'))
);
--> statement-breakpoint
CREATE TABLE "seeds" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"site_id" uuid NOT NULL,
	"seed" text NOT NULL,
	"query_key" text NOT NULL,
	"query_key_version" smallint DEFAULT 1 NOT NULL,
	"last_researched_at" timestamp with time zone,
	"last_plan_run_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "seeds_site_query_key_unique" UNIQUE("site_id","query_key")
);
--> statement-breakpoint
CREATE TABLE "article_checks" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"article_version_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"ok" boolean NOT NULL,
	"blocking" boolean NOT NULL,
	"failures" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"warnings" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"article_run_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "article_checks_kind_check" CHECK ("article_checks"."kind" IN ('lint', 'fact_check'))
);
--> statement-breakpoint
CREATE TABLE "article_runs" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"article_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"base_version_id" uuid,
	"revision_request_id" uuid,
	"input" jsonb,
	"output" jsonb,
	"model" text,
	"api_call_id" uuid,
	"status" text DEFAULT 'queued' NOT NULL,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	CONSTRAINT "article_runs_kind_check" CHECK ("article_runs"."kind" IN ('summary', 'write', 'lint_retry', 'revision', 'fact_check')),
	CONSTRAINT "article_runs_status_check" CHECK ("article_runs"."status" IN ('queued', 'running', 'done', 'failed'))
);
--> statement-breakpoint
CREATE TABLE "article_versions" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"article_id" uuid NOT NULL,
	"version_no" integer NOT NULL,
	"origin" text NOT NULL,
	"parent_version_id" uuid,
	"base_version_id" uuid,
	"created_by" text,
	"article_run_id" uuid,
	"revision_request_id" uuid,
	"title" text NOT NULL,
	"slug" text,
	"meta_title" text,
	"meta_description" text,
	"excerpt" text,
	"author_wp_user_id" bigint,
	"faq" jsonb,
	"featured_media_id" uuid,
	"category_wp_term_id" bigint,
	"tag_wp_term_ids" bigint[] DEFAULT '{}' NOT NULL,
	"new_category_name" text,
	"new_tag_names" text[] DEFAULT '{}' NOT NULL,
	"body_format" text DEFAULT 'markdown' NOT NULL,
	"body_markdown" text,
	"body_html" text,
	"rendered_html" text,
	"rendered_hash" text,
	"writer_output" jsonb,
	"self_review" jsonb,
	"tk_flags" jsonb,
	"verse_refs" text[] DEFAULT '{}' NOT NULL,
	"word_count" integer,
	"gate_status" text DEFAULT 'pending' NOT NULL,
	"gate_updated_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "article_versions_article_version_unique" UNIQUE("article_id","version_no"),
	CONSTRAINT "article_versions_id_article_unique" UNIQUE("id","article_id"),
	CONSTRAINT "article_versions_origin_check" CHECK ("article_versions"."origin" IN ('ai_draft', 'ai_lint_retry', 'ai_revision', 'customer_edit', 'wordpress_import')),
	CONSTRAINT "article_versions_body_format_check" CHECK ("article_versions"."body_format" IN ('markdown', 'html')),
	CONSTRAINT "article_versions_body_present" CHECK (("article_versions"."body_format" = 'markdown' AND "article_versions"."body_markdown" IS NOT NULL) OR ("article_versions"."body_format" = 'html' AND "article_versions"."body_html" IS NOT NULL)),
	CONSTRAINT "article_versions_gate_status_check" CHECK ("article_versions"."gate_status" IN ('pending', 'passed', 'blocked'))
);
--> statement-breakpoint
CREATE TABLE "articles" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"site_id" uuid NOT NULL,
	"customer_id" uuid NOT NULL,
	"calendar_item_id" uuid NOT NULL,
	"brief_version_id" uuid,
	"job" jsonb NOT NULL,
	"research_pack_id" uuid,
	"internal_link_targets" jsonb,
	"current_version_id" uuid,
	"approved_version_id" uuid,
	"published_version_id" uuid,
	"pending_ai_version_id" uuid,
	"status" text DEFAULT 'researching' NOT NULL,
	"requires_manual_approval" boolean DEFAULT false NOT NULL,
	"approval_due_at" timestamp with time zone,
	"publish_at" timestamp with time zone NOT NULL,
	"wp_post_id" bigint,
	"wp_permalink" text,
	"wp_slug" text,
	"wp_modified_gmt" timestamp with time zone,
	"wp_content_hash" text,
	"wp_changed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "articles_calendar_item_id_unique" UNIQUE("calendar_item_id"),
	CONSTRAINT "articles_id_site_unique" UNIQUE("id","site_id"),
	CONSTRAINT "articles_status_check" CHECK ("articles"."status" IN ('researching', 'writing', 'needs_review', 'in_review', 'revising', 'approved', 'publishing', 'published', 'unpublished', 'rejected_duplicate', 'failed'))
);
--> statement-breakpoint
CREATE TABLE "indexing_checks" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"article_id" uuid NOT NULL,
	"url" text NOT NULL,
	"checked_at" timestamp with time zone DEFAULT now() NOT NULL,
	"http_status" smallint,
	"has_noindex" boolean,
	"canonical_url" text,
	"canonical_ok" boolean,
	"in_sitemap" boolean,
	"sitemap_url" text,
	"ok" boolean NOT NULL,
	"details" jsonb
);
--> statement-breakpoint
CREATE TABLE "media" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"site_id" uuid NOT NULL,
	"article_id" uuid,
	"source" text NOT NULL,
	"pixabay_id" bigint,
	"pixabay_page_url" text,
	"source_url" text,
	"original_mime" text,
	"storage_path" text NOT NULL,
	"file_name" text NOT NULL,
	"alt_text" text,
	"width" integer,
	"height" integer,
	"bytes" integer,
	"sha256" text,
	"wp_media_id" bigint,
	"wp_url" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "media_source_check" CHECK ("media"."source" IN ('pixabay', 'upload'))
);
--> statement-breakpoint
CREATE TABLE "research_packs" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"article_id" uuid NOT NULL,
	"source_mode" text NOT NULL,
	"serp_notes" text,
	"sources" jsonb NOT NULL,
	"serp_raw" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "research_packs_id_article_unique" UNIQUE("id","article_id"),
	CONSTRAINT "research_packs_source_mode_check" CHECK ("research_packs"."source_mode" IN ('mixed', 'only_mine'))
);
--> statement-breakpoint
CREATE TABLE "revision_quota" (
	"site_id" uuid NOT NULL,
	"period_month" date NOT NULL,
	"used" smallint DEFAULT 0 NOT NULL,
	"allowed" smallint NOT NULL,
	CONSTRAINT "revision_quota_site_id_period_month_pk" PRIMARY KEY("site_id","period_month"),
	CONSTRAINT "revision_quota_used_check" CHECK ("revision_quota"."used" >= 0 AND "revision_quota"."used" <= "revision_quota"."allowed")
);
--> statement-breakpoint
CREATE TABLE "revision_requests" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"article_id" uuid NOT NULL,
	"site_id" uuid NOT NULL,
	"requested_by" text,
	"request_text" text NOT NULL,
	"base_version_id" uuid NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"period_month" date NOT NULL,
	"result_version_id" uuid,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	CONSTRAINT "revision_requests_status_check" CHECK ("revision_requests"."status" IN ('queued', 'running', 'done', 'failed', 'cancelled')),
	CONSTRAINT "revision_requests_period_month_check" CHECK ("revision_requests"."period_month" = date_trunc('month', "revision_requests"."period_month")::date)
);
--> statement-breakpoint
CREATE TABLE "outbox_commands" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"site_id" uuid NOT NULL,
	"seq" bigint GENERATED ALWAYS AS IDENTITY (sequence name "outbox_commands_seq_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"article_id" uuid,
	"article_version_id" uuid,
	"kind" text NOT NULL,
	"payload" jsonb NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"expected_wp_modified_gmt" timestamp with time zone,
	"expected_content_hash" text,
	"lease_expires_at" timestamp with time zone,
	"lease_count" integer DEFAULT 0 NOT NULL,
	"acked_at" timestamp with time zone,
	"ack_result" jsonb,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "outbox_commands_kind_check" CHECK ("outbox_commands"."kind" IN ('upsert_post', 'unpublish_post', 'upload_media', 'sync_request')),
	CONSTRAINT "outbox_commands_status_check" CHECK ("outbox_commands"."status" IN ('pending', 'leased', 'acked', 'failed', 'superseded'))
);
--> statement-breakpoint
CREATE TABLE "wp_change_reports" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"site_id" uuid NOT NULL,
	"wp_post_id" bigint NOT NULL,
	"article_id" uuid,
	"modified_gmt" timestamp with time zone NOT NULL,
	"content_hash" text NOT NULL,
	"payload" jsonb NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"processed_at" timestamp with time zone,
	"result_version_id" uuid,
	"ignored_reason" text,
	CONSTRAINT "wp_change_reports_dedupe_unique" UNIQUE("site_id","wp_post_id","modified_gmt","content_hash")
);
--> statement-breakpoint
CREATE TABLE "api_calls" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"occurred_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	"priced_at" timestamp with time zone,
	"provider" text NOT NULL,
	"operation" text NOT NULL,
	"purpose" text NOT NULL,
	"cost_scope" text NOT NULL,
	"customer_id" uuid,
	"site_id" uuid,
	"article_id" uuid,
	"plan_run_id" uuid,
	"brief_run_id" uuid,
	"calendar_item_id" uuid,
	"attempt_no" smallint DEFAULT 1 NOT NULL,
	"outcome" text DEFAULT 'pending' NOT NULL,
	"http_status" smallint,
	"error" text,
	"latency_ms" integer,
	"pgboss_job_id" text,
	"model_requested" text,
	"model_served" text,
	"units" jsonb,
	"unit_prices" jsonb,
	"usage_raw" jsonb,
	"cost_usd" numeric(20, 10),
	"provider_reported_cost" numeric(20, 10),
	"provider_request_id" text,
	"provider_batch_id" uuid,
	"batch_custom_id" text,
	CONSTRAINT "api_calls_batch_custom_unique" UNIQUE("provider_batch_id","batch_custom_id"),
	CONSTRAINT "api_calls_provider_check" CHECK ("api_calls"."provider" IN ('anthropic', 'dataforseo', 'pixabay', 'resend', 'polar', 'wordpress', 'other')),
	CONSTRAINT "api_calls_purpose_check" CHECK ("api_calls"."purpose" IN ('brief', 'seeds', 'keyword_data', 'plan', 'serp', 'page_fetch', 'summary', 'write', 'lint_retry', 'revision', 'fact_check', 'image', 'email', 'billing', 'other')),
	CONSTRAINT "api_calls_cost_scope_check" CHECK ("api_calls"."cost_scope" IN ('customer', 'shared', 'internal')),
	CONSTRAINT "api_calls_outcome_check" CHECK ("api_calls"."outcome" IN ('pending', 'ok', 'error', 'timeout', 'expired', 'canceled', 'unknown')),
	CONSTRAINT "api_calls_customer_scope_check" CHECK (("api_calls"."cost_scope" = 'customer') = ("api_calls"."customer_id" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "price_book" (
	"provider" text NOT NULL,
	"item" text NOT NULL,
	"unit" text NOT NULL,
	"usd_per_unit" numeric(20, 12) NOT NULL,
	"valid_from" date NOT NULL,
	"source_url" text NOT NULL,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "price_book_provider_item_unit_valid_from_pk" PRIMARY KEY("provider","item","unit","valid_from"),
	CONSTRAINT "price_book_provider_check" CHECK ("price_book"."provider" IN ('anthropic', 'dataforseo', 'pixabay', 'resend', 'polar', 'wordpress', 'other'))
);
--> statement-breakpoint
CREATE TABLE "provider_batches" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"provider" text NOT NULL,
	"provider_batch_id" text NOT NULL,
	"status" text NOT NULL,
	"request_count" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ended_at" timestamp with time zone,
	"raw" jsonb,
	CONSTRAINT "provider_batches_provider_batch_id_unique" UNIQUE("provider_batch_id"),
	CONSTRAINT "provider_batches_provider_check" CHECK ("provider_batches"."provider" IN ('anthropic', 'dataforseo', 'pixabay', 'resend', 'polar', 'wordpress', 'other'))
);
--> statement-breakpoint
CREATE TABLE "audit_log" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"actor_kind" text NOT NULL,
	"actor_user_id" text,
	"customer_id" uuid,
	"site_id" uuid,
	"action" text NOT NULL,
	"data" jsonb,
	CONSTRAINT "audit_log_actor_kind_check" CHECK ("audit_log"."actor_kind" IN ('user', 'admin', 'system', 'ai'))
);
--> statement-breakpoint
CREATE TABLE "email_log" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"customer_id" uuid,
	"user_id" text,
	"kind" text NOT NULL,
	"period_key" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"provider_message_id" text,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"sent_at" timestamp with time zone,
	CONSTRAINT "email_log_dedupe_unique" UNIQUE NULLS NOT DISTINCT("customer_id","user_id","kind","period_key"),
	CONSTRAINT "email_log_status_check" CHECK ("email_log"."status" IN ('pending', 'sent', 'failed'))
);
--> statement-breakpoint
CREATE TABLE "incidents" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"customer_id" uuid,
	"site_id" uuid,
	"kind" text NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"opened_at" timestamp with time zone DEFAULT now() NOT NULL,
	"resolved_at" timestamp with time zone,
	"last_alerted_at" timestamp with time zone,
	"details" jsonb,
	CONSTRAINT "incidents_status_check" CHECK ("incidents"."status" IN ('open', 'resolved'))
);
--> statement-breakpoint
CREATE TABLE "bible_books" (
	"translation_code" text NOT NULL,
	"osis_code" text NOT NULL,
	"position" smallint NOT NULL,
	"name_pl" text NOT NULL,
	"abbrev_pl" text NOT NULL,
	"abbrev_source" text NOT NULL,
	"checked_at" timestamp with time zone,
	CONSTRAINT "bible_books_translation_code_osis_code_pk" PRIMARY KEY("translation_code","osis_code"),
	CONSTRAINT "bible_books_abbrev_source_check" CHECK ("bible_books"."abbrev_source" IN ('ubg', 'standard'))
);
--> statement-breakpoint
CREATE TABLE "bible_translations" (
	"code" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"language" text NOT NULL,
	"licence" text NOT NULL,
	"credit_line" text NOT NULL,
	"source_url" text NOT NULL,
	"source_sha256" text,
	"loaded_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "bible_verses" (
	"translation_code" text NOT NULL,
	"osis_book" text NOT NULL,
	"chapter" smallint NOT NULL,
	"verse" smallint NOT NULL,
	"text" text NOT NULL,
	CONSTRAINT "bible_verses_translation_code_osis_book_chapter_verse_pk" PRIMARY KEY("translation_code","osis_book","chapter","verse")
);
--> statement-breakpoint
ALTER TABLE "auth_accounts" ADD CONSTRAINT "auth_accounts_user_id_auth_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."auth_users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "auth_sessions" ADD CONSTRAINT "auth_sessions_user_id_auth_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."auth_users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_members" ADD CONSTRAINT "customer_members_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_members" ADD CONSTRAINT "customer_members_user_id_auth_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."auth_users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customers" ADD CONSTRAINT "customers_plan_override_code_plans_code_fk" FOREIGN KEY ("plan_override_code") REFERENCES "public"."plans"("code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customers" ADD CONSTRAINT "customers_complimentary_set_by_auth_users_id_fk" FOREIGN KEY ("complimentary_set_by") REFERENCES "public"."auth_users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plan_products" ADD CONSTRAINT "plan_products_plan_code_plans_code_fk" FOREIGN KEY ("plan_code") REFERENCES "public"."plans"("code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "polar_orders" ADD CONSTRAINT "polar_orders_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "polar_orders" ADD CONSTRAINT "polar_orders_subscription_id_subscriptions_id_fk" FOREIGN KEY ("subscription_id") REFERENCES "public"."subscriptions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "polar_webhook_events" ADD CONSTRAINT "polar_webhook_events_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "connect_codes" ADD CONSTRAINT "connect_codes_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "connect_codes" ADD CONSTRAINT "connect_codes_site_id_sites_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."sites"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "connect_codes" ADD CONSTRAINT "connect_codes_created_by_auth_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."auth_users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "connect_codes" ADD CONSTRAINT "connect_codes_site_customer_fk" FOREIGN KEY ("site_id","customer_id") REFERENCES "public"."sites"("id","customer_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "request_nonces" ADD CONSTRAINT "request_nonces_site_id_sites_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."sites"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "site_authors" ADD CONSTRAINT "site_authors_site_id_sites_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."sites"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "site_authors" ADD CONSTRAINT "site_authors_wp_user_fk" FOREIGN KEY ("site_id","wp_user_id") REFERENCES "public"."wp_users"("site_id","wp_user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "site_credentials" ADD CONSTRAINT "site_credentials_site_id_sites_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."sites"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sites" ADD CONSTRAINT "sites_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sites" ADD CONSTRAINT "sites_active_brief_version_id_brief_versions_id_fk" FOREIGN KEY ("active_brief_version_id") REFERENCES "public"."brief_versions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sites" ADD CONSTRAINT "sites_bible_translation_code_bible_translations_code_fk" FOREIGN KEY ("bible_translation_code") REFERENCES "public"."bible_translations"("code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sites" ADD CONSTRAINT "sites_guidelines_updated_by_auth_users_id_fk" FOREIGN KEY ("guidelines_updated_by") REFERENCES "public"."auth_users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wp_posts" ADD CONSTRAINT "wp_posts_site_id_sites_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."sites"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wp_terms" ADD CONSTRAINT "wp_terms_site_id_sites_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."sites"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wp_users" ADD CONSTRAINT "wp_users_site_id_sites_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."sites"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brief_customer_fields" ADD CONSTRAINT "brief_customer_fields_site_id_sites_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."sites"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brief_customer_fields" ADD CONSTRAINT "brief_customer_fields_set_by_auth_users_id_fk" FOREIGN KEY ("set_by") REFERENCES "public"."auth_users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brief_runs" ADD CONSTRAINT "brief_runs_site_id_sites_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."sites"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brief_runs" ADD CONSTRAINT "brief_runs_api_call_id_api_calls_id_fk" FOREIGN KEY ("api_call_id") REFERENCES "public"."api_calls"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brief_versions" ADD CONSTRAINT "brief_versions_site_id_sites_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."sites"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brief_versions" ADD CONSTRAINT "brief_versions_brief_run_id_brief_runs_id_fk" FOREIGN KEY ("brief_run_id") REFERENCES "public"."brief_runs"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brief_versions" ADD CONSTRAINT "brief_versions_parent_version_id_brief_versions_id_fk" FOREIGN KEY ("parent_version_id") REFERENCES "public"."brief_versions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brief_versions" ADD CONSTRAINT "brief_versions_created_by_auth_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."auth_users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brief_versions" ADD CONSTRAINT "brief_versions_approved_by_auth_users_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."auth_users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "calendar_items" ADD CONSTRAINT "calendar_items_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "calendar_items" ADD CONSTRAINT "calendar_items_plan_run_id_plan_runs_id_fk" FOREIGN KEY ("plan_run_id") REFERENCES "public"."plan_runs"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "calendar_items" ADD CONSTRAINT "calendar_items_cluster_id_keyword_clusters_id_fk" FOREIGN KEY ("cluster_id") REFERENCES "public"."keyword_clusters"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "calendar_items" ADD CONSTRAINT "calendar_items_topic_approved_by_auth_users_id_fk" FOREIGN KEY ("topic_approved_by") REFERENCES "public"."auth_users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "calendar_items" ADD CONSTRAINT "calendar_items_site_customer_fk" FOREIGN KEY ("site_id","customer_id") REFERENCES "public"."sites"("id","customer_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_sources" ADD CONSTRAINT "customer_sources_calendar_item_id_calendar_items_id_fk" FOREIGN KEY ("calendar_item_id") REFERENCES "public"."calendar_items"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "keyword_clusters" ADD CONSTRAINT "keyword_clusters_site_id_sites_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."sites"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "keywords" ADD CONSTRAINT "keywords_site_id_sites_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."sites"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "keywords" ADD CONSTRAINT "keywords_cluster_id_keyword_clusters_id_fk" FOREIGN KEY ("cluster_id") REFERENCES "public"."keyword_clusters"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "keywords" ADD CONSTRAINT "keywords_first_plan_run_id_plan_runs_id_fk" FOREIGN KEY ("first_plan_run_id") REFERENCES "public"."plan_runs"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "keywords" ADD CONSTRAINT "keywords_last_plan_run_id_plan_runs_id_fk" FOREIGN KEY ("last_plan_run_id") REFERENCES "public"."plan_runs"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plan_attempts" ADD CONSTRAINT "plan_attempts_plan_run_id_plan_runs_id_fk" FOREIGN KEY ("plan_run_id") REFERENCES "public"."plan_runs"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plan_attempts" ADD CONSTRAINT "plan_attempts_api_call_id_api_calls_id_fk" FOREIGN KEY ("api_call_id") REFERENCES "public"."api_calls"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plan_runs" ADD CONSTRAINT "plan_runs_site_id_sites_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."sites"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plan_runs" ADD CONSTRAINT "plan_runs_calendar_item_id_calendar_items_id_fk" FOREIGN KEY ("calendar_item_id") REFERENCES "public"."calendar_items"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plan_runs" ADD CONSTRAINT "plan_runs_brief_version_id_brief_versions_id_fk" FOREIGN KEY ("brief_version_id") REFERENCES "public"."brief_versions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plan_runs" ADD CONSTRAINT "plan_runs_accepted_attempt_id_plan_attempts_id_fk" FOREIGN KEY ("accepted_attempt_id") REFERENCES "public"."plan_attempts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "seeds" ADD CONSTRAINT "seeds_site_id_sites_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."sites"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "seeds" ADD CONSTRAINT "seeds_last_plan_run_id_plan_runs_id_fk" FOREIGN KEY ("last_plan_run_id") REFERENCES "public"."plan_runs"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "article_checks" ADD CONSTRAINT "article_checks_article_version_id_article_versions_id_fk" FOREIGN KEY ("article_version_id") REFERENCES "public"."article_versions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "article_checks" ADD CONSTRAINT "article_checks_article_run_id_article_runs_id_fk" FOREIGN KEY ("article_run_id") REFERENCES "public"."article_runs"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "article_runs" ADD CONSTRAINT "article_runs_article_id_articles_id_fk" FOREIGN KEY ("article_id") REFERENCES "public"."articles"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "article_runs" ADD CONSTRAINT "article_runs_base_version_id_article_versions_id_fk" FOREIGN KEY ("base_version_id") REFERENCES "public"."article_versions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "article_runs" ADD CONSTRAINT "article_runs_revision_request_id_revision_requests_id_fk" FOREIGN KEY ("revision_request_id") REFERENCES "public"."revision_requests"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "article_runs" ADD CONSTRAINT "article_runs_api_call_id_api_calls_id_fk" FOREIGN KEY ("api_call_id") REFERENCES "public"."api_calls"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "article_versions" ADD CONSTRAINT "article_versions_article_id_articles_id_fk" FOREIGN KEY ("article_id") REFERENCES "public"."articles"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "article_versions" ADD CONSTRAINT "article_versions_parent_version_id_article_versions_id_fk" FOREIGN KEY ("parent_version_id") REFERENCES "public"."article_versions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "article_versions" ADD CONSTRAINT "article_versions_base_version_id_article_versions_id_fk" FOREIGN KEY ("base_version_id") REFERENCES "public"."article_versions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "article_versions" ADD CONSTRAINT "article_versions_created_by_auth_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."auth_users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "article_versions" ADD CONSTRAINT "article_versions_article_run_id_article_runs_id_fk" FOREIGN KEY ("article_run_id") REFERENCES "public"."article_runs"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "article_versions" ADD CONSTRAINT "article_versions_revision_request_id_revision_requests_id_fk" FOREIGN KEY ("revision_request_id") REFERENCES "public"."revision_requests"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "article_versions" ADD CONSTRAINT "article_versions_featured_media_id_media_id_fk" FOREIGN KEY ("featured_media_id") REFERENCES "public"."media"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "articles" ADD CONSTRAINT "articles_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "articles" ADD CONSTRAINT "articles_brief_version_id_brief_versions_id_fk" FOREIGN KEY ("brief_version_id") REFERENCES "public"."brief_versions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "articles" ADD CONSTRAINT "articles_calendar_item_fk" FOREIGN KEY ("calendar_item_id","site_id") REFERENCES "public"."calendar_items"("id","site_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "articles" ADD CONSTRAINT "articles_site_customer_fk" FOREIGN KEY ("site_id","customer_id") REFERENCES "public"."sites"("id","customer_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "articles" ADD CONSTRAINT "articles_research_pack_fk" FOREIGN KEY ("research_pack_id","id") REFERENCES "public"."research_packs"("id","article_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "articles" ADD CONSTRAINT "articles_current_version_fk" FOREIGN KEY ("current_version_id","id") REFERENCES "public"."article_versions"("id","article_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "articles" ADD CONSTRAINT "articles_approved_version_fk" FOREIGN KEY ("approved_version_id","id") REFERENCES "public"."article_versions"("id","article_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "articles" ADD CONSTRAINT "articles_published_version_fk" FOREIGN KEY ("published_version_id","id") REFERENCES "public"."article_versions"("id","article_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "articles" ADD CONSTRAINT "articles_pending_ai_version_fk" FOREIGN KEY ("pending_ai_version_id","id") REFERENCES "public"."article_versions"("id","article_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "indexing_checks" ADD CONSTRAINT "indexing_checks_article_id_articles_id_fk" FOREIGN KEY ("article_id") REFERENCES "public"."articles"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "media" ADD CONSTRAINT "media_site_id_sites_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."sites"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "media" ADD CONSTRAINT "media_article_id_articles_id_fk" FOREIGN KEY ("article_id") REFERENCES "public"."articles"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "research_packs" ADD CONSTRAINT "research_packs_article_id_articles_id_fk" FOREIGN KEY ("article_id") REFERENCES "public"."articles"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "revision_quota" ADD CONSTRAINT "revision_quota_site_id_sites_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."sites"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "revision_requests" ADD CONSTRAINT "revision_requests_requested_by_auth_users_id_fk" FOREIGN KEY ("requested_by") REFERENCES "public"."auth_users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "revision_requests" ADD CONSTRAINT "revision_requests_base_version_id_article_versions_id_fk" FOREIGN KEY ("base_version_id") REFERENCES "public"."article_versions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "revision_requests" ADD CONSTRAINT "revision_requests_result_version_id_article_versions_id_fk" FOREIGN KEY ("result_version_id") REFERENCES "public"."article_versions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "revision_requests" ADD CONSTRAINT "revision_requests_article_site_fk" FOREIGN KEY ("article_id","site_id") REFERENCES "public"."articles"("id","site_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "outbox_commands" ADD CONSTRAINT "outbox_commands_site_id_sites_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."sites"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "outbox_commands" ADD CONSTRAINT "outbox_commands_article_site_fk" FOREIGN KEY ("article_id","site_id") REFERENCES "public"."articles"("id","site_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "outbox_commands" ADD CONSTRAINT "outbox_commands_version_article_fk" FOREIGN KEY ("article_version_id","article_id") REFERENCES "public"."article_versions"("id","article_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wp_change_reports" ADD CONSTRAINT "wp_change_reports_site_id_sites_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."sites"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wp_change_reports" ADD CONSTRAINT "wp_change_reports_article_id_articles_id_fk" FOREIGN KEY ("article_id") REFERENCES "public"."articles"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wp_change_reports" ADD CONSTRAINT "wp_change_reports_result_version_id_article_versions_id_fk" FOREIGN KEY ("result_version_id") REFERENCES "public"."article_versions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "api_calls" ADD CONSTRAINT "api_calls_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "api_calls" ADD CONSTRAINT "api_calls_site_id_sites_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."sites"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "api_calls" ADD CONSTRAINT "api_calls_article_id_articles_id_fk" FOREIGN KEY ("article_id") REFERENCES "public"."articles"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "api_calls" ADD CONSTRAINT "api_calls_plan_run_id_plan_runs_id_fk" FOREIGN KEY ("plan_run_id") REFERENCES "public"."plan_runs"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "api_calls" ADD CONSTRAINT "api_calls_brief_run_id_brief_runs_id_fk" FOREIGN KEY ("brief_run_id") REFERENCES "public"."brief_runs"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "api_calls" ADD CONSTRAINT "api_calls_calendar_item_id_calendar_items_id_fk" FOREIGN KEY ("calendar_item_id") REFERENCES "public"."calendar_items"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "api_calls" ADD CONSTRAINT "api_calls_provider_batch_id_provider_batches_id_fk" FOREIGN KEY ("provider_batch_id") REFERENCES "public"."provider_batches"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_log" ADD CONSTRAINT "audit_log_actor_user_id_auth_users_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."auth_users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_log" ADD CONSTRAINT "audit_log_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_log" ADD CONSTRAINT "audit_log_site_id_sites_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."sites"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "email_log" ADD CONSTRAINT "email_log_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "email_log" ADD CONSTRAINT "email_log_user_id_auth_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."auth_users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "incidents" ADD CONSTRAINT "incidents_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "incidents" ADD CONSTRAINT "incidents_site_id_sites_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."sites"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bible_books" ADD CONSTRAINT "bible_books_translation_code_bible_translations_code_fk" FOREIGN KEY ("translation_code") REFERENCES "public"."bible_translations"("code") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "auth_accounts_user_id_idx" ON "auth_accounts" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "auth_sessions_user_id_idx" ON "auth_sessions" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "auth_verifications_identifier_idx" ON "auth_verifications" USING btree ("identifier");--> statement-breakpoint
CREATE UNIQUE INDEX "customer_members_one_owner" ON "customer_members" USING btree ("customer_id") WHERE role = 'owner';--> statement-breakpoint
CREATE INDEX "polar_orders_customer_idx" ON "polar_orders" USING btree ("customer_id","paid_at");--> statement-breakpoint
CREATE INDEX "polar_webhook_events_unprocessed_idx" ON "polar_webhook_events" USING btree ("received_at") WHERE processed_at IS NULL;--> statement-breakpoint
CREATE INDEX "subscriptions_customer_status_idx" ON "subscriptions" USING btree ("customer_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "plugin_releases_one_current" ON "plugin_releases" USING btree ("is_current") WHERE is_current;--> statement-breakpoint
CREATE INDEX "request_nonces_received_idx" ON "request_nonces" USING btree ("received_at");--> statement-breakpoint
CREATE UNIQUE INDEX "site_authors_one_default" ON "site_authors" USING btree ("site_id") WHERE is_default;--> statement-breakpoint
CREATE UNIQUE INDEX "site_credentials_one_active" ON "site_credentials" USING btree ("site_id") WHERE revoked_at IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "sites_home_url_key_connected" ON "sites" USING btree ("home_url_key") WHERE connection_status = 'connected' AND archived_at IS NULL;--> statement-breakpoint
CREATE INDEX "sites_customer_idx" ON "sites" USING btree ("customer_id");--> statement-breakpoint
CREATE INDEX "brief_runs_site_idx" ON "brief_runs" USING btree ("site_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "brief_versions_brief_run_unique" ON "brief_versions" USING btree ("brief_run_id") WHERE brief_run_id IS NOT NULL;--> statement-breakpoint
CREATE INDEX "calendar_items_status_write_start_idx" ON "calendar_items" USING btree ("status","write_start_at");--> statement-breakpoint
CREATE INDEX "calendar_items_site_publish_idx" ON "calendar_items" USING btree ("site_id","scheduled_publish_at");--> statement-breakpoint
CREATE UNIQUE INDEX "plan_attempts_api_call_unique" ON "plan_attempts" USING btree ("api_call_id") WHERE api_call_id IS NOT NULL;--> statement-breakpoint
CREATE INDEX "plan_runs_site_idx" ON "plan_runs" USING btree ("site_id","created_at");--> statement-breakpoint
CREATE INDEX "article_checks_version_idx" ON "article_checks" USING btree ("article_version_id","kind");--> statement-breakpoint
CREATE UNIQUE INDEX "article_checks_run_kind_unique" ON "article_checks" USING btree ("article_run_id","kind") WHERE article_run_id IS NOT NULL;--> statement-breakpoint
CREATE INDEX "article_runs_article_idx" ON "article_runs" USING btree ("article_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "article_versions_article_run_unique" ON "article_versions" USING btree ("article_run_id") WHERE article_run_id IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "articles_site_wp_post_unique" ON "articles" USING btree ("site_id","wp_post_id") WHERE wp_post_id IS NOT NULL;--> statement-breakpoint
CREATE INDEX "articles_status_approval_due_idx" ON "articles" USING btree ("status","approval_due_at");--> statement-breakpoint
CREATE INDEX "articles_status_publish_idx" ON "articles" USING btree ("status","publish_at");--> statement-breakpoint
CREATE INDEX "articles_customer_idx" ON "articles" USING btree ("customer_id","created_at");--> statement-breakpoint
CREATE INDEX "indexing_checks_article_idx" ON "indexing_checks" USING btree ("article_id","checked_at");--> statement-breakpoint
CREATE UNIQUE INDEX "media_site_wp_media_unique" ON "media" USING btree ("site_id","wp_media_id") WHERE wp_media_id IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "revision_requests_one_active" ON "revision_requests" USING btree ("article_id") WHERE status IN ('queued', 'running');--> statement-breakpoint
CREATE UNIQUE INDEX "outbox_commands_one_pending_per_article" ON "outbox_commands" USING btree ("article_id") WHERE status = 'pending' AND article_id IS NOT NULL;--> statement-breakpoint
CREATE INDEX "outbox_commands_site_status_seq_idx" ON "outbox_commands" USING btree ("site_id","status","seq");--> statement-breakpoint
CREATE INDEX "wp_change_reports_unprocessed_idx" ON "wp_change_reports" USING btree ("received_at") WHERE processed_at IS NULL;--> statement-breakpoint
CREATE INDEX "api_calls_customer_idx" ON "api_calls" USING btree ("customer_id","occurred_at");--> statement-breakpoint
CREATE INDEX "api_calls_site_idx" ON "api_calls" USING btree ("site_id","occurred_at");--> statement-breakpoint
CREATE INDEX "api_calls_provider_idx" ON "api_calls" USING btree ("provider","occurred_at");--> statement-breakpoint
CREATE INDEX "api_calls_provider_request_idx" ON "api_calls" USING btree ("provider_request_id");--> statement-breakpoint
CREATE INDEX "api_calls_open_outcome_idx" ON "api_calls" USING btree ("outcome") WHERE outcome IN ('pending', 'unknown');--> statement-breakpoint
CREATE INDEX "audit_log_customer_idx" ON "audit_log" USING btree ("customer_id","at");--> statement-breakpoint
CREATE INDEX "audit_log_site_idx" ON "audit_log" USING btree ("site_id","at");--> statement-breakpoint
CREATE INDEX "incidents_status_idx" ON "incidents" USING btree ("status","opened_at");