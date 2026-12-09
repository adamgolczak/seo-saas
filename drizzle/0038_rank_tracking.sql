CREATE TABLE "rank_checks" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"site_id" uuid NOT NULL,
	"customer_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"status" text DEFAULT 'posting' NOT NULL,
	"target" text NOT NULL,
	"location_code" integer NOT NULL,
	"language_code" text NOT NULL,
	"depth" smallint NOT NULL,
	"phrase_count" integer DEFAULT 0 NOT NULL,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"posted_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	CONSTRAINT "rank_checks_kind_check" CHECK ("rank_checks"."kind" IN ('baseline', 'regular')),
	CONSTRAINT "rank_checks_status_check" CHECK ("rank_checks"."status" IN ('posting', 'queued', 'done', 'failed'))
);
--> statement-breakpoint
CREATE TABLE "rank_positions" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"check_id" uuid NOT NULL,
	"site_id" uuid NOT NULL,
	"keyword" text NOT NULL,
	"query_key" text NOT NULL,
	"source" text NOT NULL,
	"search_volume" integer,
	"task_id" text,
	"status" text DEFAULT 'queued' NOT NULL,
	"position" smallint,
	"url" text,
	"collected_at" timestamp with time zone,
	CONSTRAINT "rank_positions_task_id_unique" UNIQUE("task_id"),
	CONSTRAINT "rank_positions_check_query_unique" UNIQUE("check_id","query_key"),
	CONSTRAINT "rank_positions_source_check" CHECK ("rank_positions"."source" IN ('topic', 'money_page')),
	CONSTRAINT "rank_positions_status_check" CHECK ("rank_positions"."status" IN ('queued', 'done', 'failed'))
);
--> statement-breakpoint
CREATE TABLE "rank_snapshots" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"site_id" uuid NOT NULL,
	"customer_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"target" text NOT NULL,
	"location_code" integer NOT NULL,
	"language_code" text NOT NULL,
	"total_count" integer,
	"top3" integer,
	"top10" integer,
	"top30" integer,
	"metrics" jsonb,
	"items" jsonb,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	CONSTRAINT "rank_snapshots_kind_check" CHECK ("rank_snapshots"."kind" IN ('baseline', 'regular')),
	CONSTRAINT "rank_snapshots_status_check" CHECK ("rank_snapshots"."status" IN ('pending', 'done', 'failed'))
);
--> statement-breakpoint
ALTER TABLE "api_calls" DROP CONSTRAINT "api_calls_purpose_check";--> statement-breakpoint
ALTER TABLE "rank_checks" ADD CONSTRAINT "rank_checks_site_id_sites_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."sites"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rank_checks" ADD CONSTRAINT "rank_checks_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rank_positions" ADD CONSTRAINT "rank_positions_check_id_rank_checks_id_fk" FOREIGN KEY ("check_id") REFERENCES "public"."rank_checks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rank_positions" ADD CONSTRAINT "rank_positions_site_id_sites_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."sites"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rank_snapshots" ADD CONSTRAINT "rank_snapshots_site_id_sites_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."sites"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rank_snapshots" ADD CONSTRAINT "rank_snapshots_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "rank_checks_site_idx" ON "rank_checks" USING btree ("site_id","created_at");--> statement-breakpoint
CREATE INDEX "rank_checks_status_idx" ON "rank_checks" USING btree ("status");--> statement-breakpoint
CREATE INDEX "rank_positions_site_query_idx" ON "rank_positions" USING btree ("site_id","query_key");--> statement-breakpoint
CREATE INDEX "rank_positions_status_idx" ON "rank_positions" USING btree ("status");--> statement-breakpoint
CREATE INDEX "rank_snapshots_site_idx" ON "rank_snapshots" USING btree ("site_id","created_at");--> statement-breakpoint
ALTER TABLE "api_calls" ADD CONSTRAINT "api_calls_purpose_check" CHECK ("api_calls"."purpose" IN ('brief', 'seeds', 'keyword_data', 'plan', 'material_topics', 'serp', 'page_fetch', 'summary', 'write', 'lint_retry', 'revision', 'fact_check', 'image', 'email', 'billing', 'rank_tracking', 'other'));