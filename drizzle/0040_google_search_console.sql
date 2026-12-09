CREATE TABLE "google_connections" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"site_id" uuid NOT NULL,
	"customer_id" uuid NOT NULL,
	"status" text DEFAULT 'authorizing' NOT NULL,
	"google_sub" text,
	"google_email" text,
	"scopes" text,
	"refresh_ciphertext" "bytea",
	"refresh_key_id" text,
	"property" text,
	"permission_level" text,
	"candidates" jsonb,
	"verify_url" text,
	"verify_token" text,
	"verify_step" text,
	"verify_attempts" smallint DEFAULT 0 NOT NULL,
	"verify_command_id" uuid,
	"added_by_app" boolean DEFAULT false NOT NULL,
	"error" text,
	"connected_by" text,
	"connected_at" timestamp with time zone,
	"disconnected_at" timestamp with time zone,
	"data_through" date,
	"synced_at" timestamp with time zone,
	"sync_error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "google_connections_site_id_unique" UNIQUE("site_id"),
	CONSTRAINT "google_connections_status_check" CHECK ("google_connections"."status" IN ('authorizing', 'locating', 'verifying', 'connected', 'reconnect', 'failed', 'disconnected')),
	CONSTRAINT "google_connections_verify_step_check" CHECK ("google_connections"."verify_step" IS NULL OR "google_connections"."verify_step" IN ('token', 'sent', 'placed', 'verified'))
);
--> statement-breakpoint
CREATE TABLE "gsc_lists" (
	"site_id" uuid PRIMARY KEY NOT NULL,
	"period_start" date NOT NULL,
	"period_end" date NOT NULL,
	"queries" jsonb NOT NULL,
	"query_count" integer NOT NULL,
	"pages" jsonb NOT NULL,
	"page_count" integer NOT NULL,
	"fetched_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "gsc_weeks" (
	"site_id" uuid NOT NULL,
	"week_start" date NOT NULL,
	"clicks" integer NOT NULL,
	"impressions" integer NOT NULL,
	"position" numeric(7, 2),
	"queries" integer,
	"fetched_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "gsc_weeks_site_id_week_start_pk" PRIMARY KEY("site_id","week_start")
);
--> statement-breakpoint
ALTER TABLE "outbox_commands" DROP CONSTRAINT "outbox_commands_kind_check";--> statement-breakpoint
ALTER TABLE "api_calls" DROP CONSTRAINT "api_calls_provider_check";--> statement-breakpoint
ALTER TABLE "api_calls" DROP CONSTRAINT "api_calls_purpose_check";--> statement-breakpoint
ALTER TABLE "price_book" DROP CONSTRAINT "price_book_provider_check";--> statement-breakpoint
ALTER TABLE "provider_batches" DROP CONSTRAINT "provider_batches_provider_check";--> statement-breakpoint
ALTER TABLE "site_events" DROP CONSTRAINT "site_events_code_check";--> statement-breakpoint
ALTER TABLE "google_connections" ADD CONSTRAINT "google_connections_site_id_sites_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."sites"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "google_connections" ADD CONSTRAINT "google_connections_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "google_connections" ADD CONSTRAINT "google_connections_connected_by_auth_users_id_fk" FOREIGN KEY ("connected_by") REFERENCES "public"."auth_users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gsc_lists" ADD CONSTRAINT "gsc_lists_site_id_sites_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."sites"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gsc_weeks" ADD CONSTRAINT "gsc_weeks_site_id_sites_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."sites"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "google_connections_status_idx" ON "google_connections" USING btree ("status");--> statement-breakpoint
ALTER TABLE "outbox_commands" ADD CONSTRAINT "outbox_commands_kind_check" CHECK ("outbox_commands"."kind" IN ('upsert_post', 'unpublish_post', 'upload_media', 'sync_request', 'upsert_author', 'upsert_category', 'delete_category', 'adopt_post', 'set_site_verification'));--> statement-breakpoint
ALTER TABLE "api_calls" ADD CONSTRAINT "api_calls_provider_check" CHECK ("api_calls"."provider" IN ('anthropic', 'dataforseo', 'pixabay', 'resend', 'polar', 'wordpress', 'google', 'other'));--> statement-breakpoint
ALTER TABLE "api_calls" ADD CONSTRAINT "api_calls_purpose_check" CHECK ("api_calls"."purpose" IN ('brief', 'seeds', 'keyword_data', 'plan', 'material_topics', 'serp', 'page_fetch', 'summary', 'write', 'lint_retry', 'revision', 'fact_check', 'image', 'email', 'billing', 'rank_tracking', 'search_console', 'other'));--> statement-breakpoint
ALTER TABLE "price_book" ADD CONSTRAINT "price_book_provider_check" CHECK ("price_book"."provider" IN ('anthropic', 'dataforseo', 'pixabay', 'resend', 'polar', 'wordpress', 'google', 'other'));--> statement-breakpoint
ALTER TABLE "provider_batches" ADD CONSTRAINT "provider_batches_provider_check" CHECK ("provider_batches"."provider" IN ('anthropic', 'dataforseo', 'pixabay', 'resend', 'polar', 'wordpress', 'google', 'other'));--> statement-breakpoint
ALTER TABLE "site_events" ADD CONSTRAINT "site_events_code_check" CHECK ("site_events"."code" IN ('brief_ready', 'plan_done', 'plan_no_fit', 'plan_failed', 'own_title_checked', 'topic_swapped_unapproved', 'topic_to_reserve_unapproved', 'topic_moved_late', 'article_ready', 'article_delayed', 'article_swapped', 'revision_done', 'revision_failed', 'article_published', 'article_publish_retry', 'site_offline', 'site_online', 'article_tk_repaired', 'article_tk_waiting', 'article_updated', 'article_wp_edited', 'article_wp_status', 'article_index_ok', 'article_index_problem', 'material_ready', 'article_approved', 'article_edited', 'revision_requested', 'review_sent', 'review_comment', 'review_approved', 'consent_sent', 'consent_waiting', 'consent_refused', 'article_writing_now', 'headless_problem', 'headless_ok', 'google_connected', 'google_reconnect'));