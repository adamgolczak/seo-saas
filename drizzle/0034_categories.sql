ALTER TABLE "outbox_commands" DROP CONSTRAINT "outbox_commands_kind_check";--> statement-breakpoint
ALTER TABLE "sites" ADD COLUMN "only_own_categories" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "wp_terms" ADD COLUMN "description" text;--> statement-breakpoint
ALTER TABLE "wp_terms" ADD COLUMN "is_default" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "outbox_commands" ADD CONSTRAINT "outbox_commands_kind_check" CHECK ("outbox_commands"."kind" IN ('upsert_post', 'unpublish_post', 'upload_media', 'sync_request', 'upsert_author', 'upsert_category', 'delete_category'));