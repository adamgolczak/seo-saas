ALTER TABLE "outbox_commands" DROP CONSTRAINT "outbox_commands_kind_check";--> statement-breakpoint
ALTER TABLE "articles" ALTER COLUMN "calendar_item_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "articles" ADD COLUMN "origin" text DEFAULT 'app' NOT NULL;--> statement-breakpoint
ALTER TABLE "articles" ADD CONSTRAINT "articles_origin_check" CHECK ("articles"."origin" IN ('app', 'wordpress'));--> statement-breakpoint
ALTER TABLE "articles" ADD CONSTRAINT "articles_calendar_item_present" CHECK ("articles"."origin" = 'wordpress' OR "articles"."calendar_item_id" IS NOT NULL);--> statement-breakpoint
ALTER TABLE "outbox_commands" ADD CONSTRAINT "outbox_commands_kind_check" CHECK ("outbox_commands"."kind" IN ('upsert_post', 'unpublish_post', 'upload_media', 'sync_request', 'upsert_author', 'upsert_category', 'delete_category', 'adopt_post'));