CREATE TABLE "slow_notices" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"site_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"ref_id" uuid NOT NULL,
	"noticed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"closed_at" timestamp with time zone,
	"outcome" text,
	CONSTRAINT "slow_notices_kind_check" CHECK ("slow_notices"."kind" IN ('brief', 'plan', 'manual', 'material'))
);
--> statement-breakpoint
ALTER TABLE "site_events" ADD COLUMN "notified_at" timestamp with time zone;--> statement-breakpoint
-- Hand-written: events from before the e-mails existed never send one.
UPDATE "site_events" SET "notified_at" = "at";--> statement-breakpoint
ALTER TABLE "slow_notices" ADD CONSTRAINT "slow_notices_site_id_sites_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."sites"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "slow_notices_one_open" ON "slow_notices" USING btree ("kind","ref_id") WHERE closed_at IS NULL;--> statement-breakpoint
CREATE INDEX "site_events_unnotified_idx" ON "site_events" USING btree ("at") WHERE notified_at IS NULL;