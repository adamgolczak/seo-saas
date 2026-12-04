ALTER TABLE "outbox_commands" DROP CONSTRAINT "outbox_commands_kind_check";--> statement-breakpoint
ALTER TABLE "site_authors" ALTER COLUMN "wp_user_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "site_authors" ADD COLUMN "wp_state" text DEFAULT 'ok' NOT NULL;--> statement-breakpoint
ALTER TABLE "site_authors" ADD COLUMN "wp_error" text;--> statement-breakpoint
ALTER TABLE "site_authors" ADD CONSTRAINT "site_authors_wp_state_check" CHECK ("site_authors"."wp_state" IN ('ok', 'creating', 'failed'));--> statement-breakpoint
ALTER TABLE "site_authors" ADD CONSTRAINT "site_authors_linked_check" CHECK (("site_authors"."wp_state" = 'ok') = ("site_authors"."wp_user_id" IS NOT NULL));--> statement-breakpoint
ALTER TABLE "site_authors" ADD CONSTRAINT "site_authors_default_linked_check" CHECK (NOT "site_authors"."is_default" OR "site_authors"."wp_user_id" IS NOT NULL);--> statement-breakpoint
ALTER TABLE "outbox_commands" ADD CONSTRAINT "outbox_commands_kind_check" CHECK ("outbox_commands"."kind" IN ('upsert_post', 'unpublish_post', 'upload_media', 'sync_request', 'upsert_author'));