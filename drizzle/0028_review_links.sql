CREATE TABLE "review_comments" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"link_id" uuid NOT NULL,
	"article_id" uuid NOT NULL,
	"version_id" uuid,
	"body" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"handled_at" timestamp with time zone,
	"handled_by" text,
	"handled_kind" text,
	"revision_request_id" uuid,
	CONSTRAINT "review_comments_handled_kind_check" CHECK ("review_comments"."handled_kind" IS NULL OR "review_comments"."handled_kind" IN ('revision', 'done'))
);
--> statement-breakpoint
CREATE TABLE "review_links" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"article_id" uuid NOT NULL,
	"site_id" uuid NOT NULL,
	"customer_id" uuid NOT NULL,
	"site_author_id" uuid,
	"name" text NOT NULL,
	"email" text,
	"can_approve" boolean DEFAULT false NOT NULL,
	"recipient_key" text NOT NULL,
	"token_hash" text NOT NULL,
	"created_by" text,
	"expires_at" timestamp with time zone NOT NULL,
	"sent_count" smallint DEFAULT 1 NOT NULL,
	"last_sent_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_viewed_at" timestamp with time zone,
	"approved_at" timestamp with time zone,
	"approved_version_id" uuid,
	"revoked_at" timestamp with time zone,
	"revoked_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "review_links_token_hash_unique" UNIQUE("token_hash")
);
--> statement-breakpoint
ALTER TABLE "articles" DROP CONSTRAINT "articles_approved_by_check";--> statement-breakpoint
ALTER TABLE "audit_log" DROP CONSTRAINT "audit_log_actor_kind_check";--> statement-breakpoint
ALTER TABLE "site_events" DROP CONSTRAINT "site_events_code_check";--> statement-breakpoint
ALTER TABLE "site_authors" ADD COLUMN "review_email" text;--> statement-breakpoint
ALTER TABLE "site_authors" ADD COLUMN "review_can_approve" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "sites" ADD COLUMN "review_link_mode" text DEFAULT 'authors' NOT NULL;--> statement-breakpoint
ALTER TABLE "review_comments" ADD CONSTRAINT "review_comments_link_id_review_links_id_fk" FOREIGN KEY ("link_id") REFERENCES "public"."review_links"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "review_comments" ADD CONSTRAINT "review_comments_article_id_articles_id_fk" FOREIGN KEY ("article_id") REFERENCES "public"."articles"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "review_comments" ADD CONSTRAINT "review_comments_version_id_article_versions_id_fk" FOREIGN KEY ("version_id") REFERENCES "public"."article_versions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "review_comments" ADD CONSTRAINT "review_comments_handled_by_auth_users_id_fk" FOREIGN KEY ("handled_by") REFERENCES "public"."auth_users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "review_comments" ADD CONSTRAINT "review_comments_revision_request_id_revision_requests_id_fk" FOREIGN KEY ("revision_request_id") REFERENCES "public"."revision_requests"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "review_links" ADD CONSTRAINT "review_links_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "review_links" ADD CONSTRAINT "review_links_site_author_id_site_authors_id_fk" FOREIGN KEY ("site_author_id") REFERENCES "public"."site_authors"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "review_links" ADD CONSTRAINT "review_links_created_by_auth_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."auth_users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "review_links" ADD CONSTRAINT "review_links_approved_version_id_article_versions_id_fk" FOREIGN KEY ("approved_version_id") REFERENCES "public"."article_versions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "review_links" ADD CONSTRAINT "review_links_revoked_by_auth_users_id_fk" FOREIGN KEY ("revoked_by") REFERENCES "public"."auth_users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "review_links" ADD CONSTRAINT "review_links_article_site_fk" FOREIGN KEY ("article_id","site_id") REFERENCES "public"."articles"("id","site_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "review_comments_article_idx" ON "review_comments" USING btree ("article_id","created_at");--> statement-breakpoint
CREATE INDEX "review_comments_link_idx" ON "review_comments" USING btree ("link_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "review_links_one_open" ON "review_links" USING btree ("article_id","recipient_key") WHERE revoked_at IS NULL;--> statement-breakpoint
CREATE INDEX "review_links_article_idx" ON "review_links" USING btree ("article_id","created_at");--> statement-breakpoint
ALTER TABLE "sites" ADD CONSTRAINT "sites_review_link_mode_check" CHECK ("sites"."review_link_mode" IN ('authors', 'anyone'));--> statement-breakpoint
ALTER TABLE "articles" ADD CONSTRAINT "articles_approved_by_check" CHECK ("articles"."approved_by" IS NULL OR "articles"."approved_by" IN ('customer', 'reviewer', 'system'));--> statement-breakpoint
ALTER TABLE "audit_log" ADD CONSTRAINT "audit_log_actor_kind_check" CHECK ("audit_log"."actor_kind" IN ('user', 'admin', 'system', 'ai', 'reviewer'));--> statement-breakpoint
ALTER TABLE "site_events" ADD CONSTRAINT "site_events_code_check" CHECK ("site_events"."code" IN ('brief_ready', 'plan_done', 'plan_no_fit', 'plan_failed', 'own_title_checked', 'topic_swapped_unapproved', 'topic_to_reserve_unapproved', 'topic_moved_late', 'article_ready', 'article_delayed', 'article_swapped', 'revision_done', 'revision_failed', 'article_published', 'article_publish_retry', 'site_offline', 'site_online', 'article_tk_repaired', 'article_tk_waiting', 'article_updated', 'article_wp_edited', 'article_wp_status', 'article_index_ok', 'article_index_problem', 'material_ready', 'article_approved', 'article_edited', 'revision_requested', 'review_sent', 'review_comment', 'review_approved'));