ALTER TABLE "site_events" DROP CONSTRAINT "site_events_code_check";--> statement-breakpoint
ALTER TABLE "customers" ADD COLUMN "first_article_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "plans" ADD COLUMN "instant_writing" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "articles" ADD COLUMN "instant" text;--> statement-breakpoint
ALTER TABLE "articles" ADD CONSTRAINT "articles_instant_check" CHECK ("articles"."instant" IS NULL OR "articles"."instant" IN ('first', 'write_now'));--> statement-breakpoint
ALTER TABLE "site_events" ADD CONSTRAINT "site_events_code_check" CHECK ("site_events"."code" IN ('brief_ready', 'plan_done', 'plan_no_fit', 'plan_failed', 'own_title_checked', 'topic_swapped_unapproved', 'topic_to_reserve_unapproved', 'topic_moved_late', 'article_ready', 'article_delayed', 'article_swapped', 'revision_done', 'revision_failed', 'article_published', 'article_publish_retry', 'site_offline', 'site_online', 'article_tk_repaired', 'article_tk_waiting', 'article_updated', 'article_wp_edited', 'article_wp_status', 'article_index_ok', 'article_index_problem', 'material_ready', 'article_approved', 'article_edited', 'revision_requested', 'review_sent', 'review_comment', 'review_approved', 'article_writing_now'));--> statement-breakpoint
UPDATE "plans" SET "instant_writing" = true WHERE "code" = 'pro';
--> statement-breakpoint
-- Customers who already have articles had their first one (D125).
UPDATE "customers" c SET "first_article_at" = a."first" FROM (SELECT "customer_id", min("created_at") AS "first" FROM "articles" GROUP BY "customer_id") a WHERE a."customer_id" = c."id" AND c."first_article_at" IS NULL;
