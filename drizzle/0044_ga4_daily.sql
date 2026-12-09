CREATE TABLE "ga_daily" (
	"site_id" uuid NOT NULL,
	"page_path" text NOT NULL,
	"day" date NOT NULL,
	"views" integer NOT NULL,
	"users" integer NOT NULL,
	"engagement_seconds" integer NOT NULL,
	"sessions" integer NOT NULL,
	"key_events" integer NOT NULL,
	"channels" jsonb,
	CONSTRAINT "ga_daily_site_id_page_path_day_pk" PRIMARY KEY("site_id","page_path","day")
);
--> statement-breakpoint
CREATE TABLE "ga_reports" (
	"site_id" uuid NOT NULL,
	"period" text NOT NULL,
	"kind" text NOT NULL,
	"rows" jsonb NOT NULL,
	"fetched_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ga_reports_site_id_period_kind_pk" PRIMARY KEY("site_id","period","kind"),
	CONSTRAINT "ga_reports_period_check" CHECK ("ga_reports"."period" IN ('last28', 'prev28', 'last90', 'prev90', 'since')),
	CONSTRAINT "ga_reports_kind_check" CHECK ("ga_reports"."kind" IN ('ours', 'sources', 'landing_sources', 'campaigns', 'devices', 'returning', 'cities', 'page_cities', 'hours', 'links', 'landing_actions', 'next_pages', 'landing_key_events', 'site_key_events'))
);
--> statement-breakpoint
ALTER TABLE "ga_page_stats" DROP CONSTRAINT "ga_page_stats_period_check";--> statement-breakpoint
ALTER TABLE "ga_connections" ADD COLUMN "daily_through" date;--> statement-breakpoint
ALTER TABLE "ga_connections" ADD COLUMN "daily_paths" jsonb;--> statement-breakpoint
ALTER TABLE "ga_page_stats" ADD COLUMN "scrolled_users" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "ga_page_stats" ADD COLUMN "landing_sessions" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "ga_page_stats" ADD COLUMN "landing_engaged" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "ga_page_stats" ADD COLUMN "landing_views" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "ga_page_stats" ADD COLUMN "landing_key_events" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "ga_daily" ADD CONSTRAINT "ga_daily_site_id_sites_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."sites"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ga_reports" ADD CONSTRAINT "ga_reports_site_id_sites_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."sites"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ga_daily_site_day_idx" ON "ga_daily" USING btree ("site_id","day");--> statement-breakpoint
ALTER TABLE "ga_page_stats" ADD CONSTRAINT "ga_page_stats_period_check" CHECK ("ga_page_stats"."period" IN ('last28', 'prev28', 'last90', 'prev90', 'since'));