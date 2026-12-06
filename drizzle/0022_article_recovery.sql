ALTER TABLE "site_events" DROP CONSTRAINT "site_events_code_check";--> statement-breakpoint
ALTER TABLE "articles" ADD COLUMN "failure_kind" text;--> statement-breakpoint
ALTER TABLE "articles" ADD COLUMN "failed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "articles" ADD COLUMN "recovery_attempts" smallint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "articles" ADD COLUMN "recovery_due_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "revision_requests" ADD COLUMN "swept_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "articles_recovery_due_idx" ON "articles" USING btree ("recovery_due_at") WHERE recovery_due_at IS NOT NULL;--> statement-breakpoint
ALTER TABLE "articles" ADD CONSTRAINT "articles_failure_kind_check" CHECK ("articles"."failure_kind" IS NULL OR "articles"."failure_kind" IN ('outage', 'permanent', 'stuck', 'content'));--> statement-breakpoint
ALTER TABLE "site_events" ADD CONSTRAINT "site_events_code_check" CHECK ("site_events"."code" IN ('brief_ready', 'plan_done', 'plan_no_fit', 'plan_failed', 'own_title_checked', 'topic_swapped_unapproved', 'topic_to_reserve_unapproved', 'article_ready', 'article_delayed', 'article_swapped', 'revision_done', 'revision_failed', 'article_published', 'article_publish_retry', 'site_offline', 'site_online', 'article_tk_repaired', 'article_tk_waiting', 'article_updated', 'article_wp_edited', 'article_wp_status', 'article_index_ok', 'article_index_problem'));