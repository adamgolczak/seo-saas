CREATE TABLE "plan_limit_resets" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"site_id" uuid NOT NULL,
	"reset_by" text,
	"reason" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "plan_runs" DROP CONSTRAINT "plan_runs_status_check";--> statement-breakpoint
ALTER TABLE "plan_limit_resets" ADD CONSTRAINT "plan_limit_resets_site_id_sites_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."sites"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plan_limit_resets" ADD CONSTRAINT "plan_limit_resets_reset_by_auth_users_id_fk" FOREIGN KEY ("reset_by") REFERENCES "public"."auth_users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "plan_limit_resets_site_idx" ON "plan_limit_resets" USING btree ("site_id","created_at");--> statement-breakpoint
ALTER TABLE "plan_runs" ADD CONSTRAINT "plan_runs_status_check" CHECK ("plan_runs"."status" IN ('queued', 'fetching_data', 'planning', 'ok', 'no_fit', 'wrong_market', 'failed_check', 'failed'));