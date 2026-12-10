ALTER TABLE "ga_reports" DROP CONSTRAINT "ga_reports_kind_check";--> statement-breakpoint
ALTER TABLE "ga_page_stats" DROP CONSTRAINT "ga_page_stats_site_id_page_path_period_pk";--> statement-breakpoint
ALTER TABLE "ga_reports" DROP CONSTRAINT "ga_reports_site_id_period_kind_pk";--> statement-breakpoint
ALTER TABLE "ga_page_stats" ADD COLUMN "scope" text DEFAULT 'ours' NOT NULL;--> statement-breakpoint
ALTER TABLE "ga_reports" ADD COLUMN "scope" text DEFAULT 'ours' NOT NULL;--> statement-breakpoint
ALTER TABLE "ga_page_stats" ADD CONSTRAINT "ga_page_stats_site_id_scope_page_path_period_pk" PRIMARY KEY("site_id","scope","page_path","period");--> statement-breakpoint
ALTER TABLE "ga_reports" ADD CONSTRAINT "ga_reports_site_id_scope_period_kind_pk" PRIMARY KEY("site_id","scope","period","kind");--> statement-breakpoint
ALTER TABLE "ga_page_stats" ADD CONSTRAINT "ga_page_stats_scope_check" CHECK ("ga_page_stats"."scope" IN ('ours', 'site'));--> statement-breakpoint
ALTER TABLE "ga_reports" ADD CONSTRAINT "ga_reports_scope_check" CHECK ("ga_reports"."scope" IN ('ours', 'site'));--> statement-breakpoint
ALTER TABLE "ga_reports" ADD CONSTRAINT "ga_reports_kind_check" CHECK ("ga_reports"."kind" IN ('ours', 'sources', 'landing_sources', 'campaigns', 'devices', 'returning', 'cities', 'page_cities', 'hours', 'links', 'landing_actions', 'next_pages', 'landing_key_events', 'site_key_events', 'landing_total', 'ai_pages', 'titles'));--> statement-breakpoint
-- site_key_events was always the whole site; it now lives in the site scope.
UPDATE "ga_reports" SET "scope" = 'site' WHERE "kind" = 'site_key_events';--> statement-breakpoint
-- Connected properties sync again at the next sweep, to fetch the site scope.
UPDATE "ga_connections" SET "synced_at" = now() - interval '2 days' WHERE "status" = 'connected' AND "synced_at" IS NOT NULL;
