CREATE TABLE "money_page_phrases" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"site_id" uuid NOT NULL,
	"keyword" text NOT NULL,
	"query_key" text NOT NULL,
	"search_volume" integer,
	"money_page" text NOT NULL,
	"note" text,
	"plan_run_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "money_page_phrases_site_query_key_unique" UNIQUE("site_id","query_key")
);
--> statement-breakpoint
ALTER TABLE "money_page_phrases" ADD CONSTRAINT "money_page_phrases_site_id_sites_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."sites"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "money_page_phrases" ADD CONSTRAINT "money_page_phrases_plan_run_id_plan_runs_id_fk" FOREIGN KEY ("plan_run_id") REFERENCES "public"."plan_runs"("id") ON DELETE restrict ON UPDATE no action;