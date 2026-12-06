CREATE TABLE "customer_materials" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"site_id" uuid NOT NULL,
	"customer_id" uuid NOT NULL,
	"created_by" text,
	"text" text NOT NULL,
	"notes" text,
	"links" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"source_mode" text DEFAULT 'mixed' NOT NULL,
	"wanted_date" text,
	"status" text DEFAULT 'suggesting' NOT NULL,
	"suggestions" jsonb,
	"planner" jsonb,
	"pick" jsonb,
	"calendar_item_id" uuid,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "customer_materials_item_unique" UNIQUE("calendar_item_id"),
	CONSTRAINT "customer_materials_status_check" CHECK ("customer_materials"."status" IN ('suggesting', 'ready', 'failed', 'used', 'discarded')),
	CONSTRAINT "customer_materials_source_mode_check" CHECK ("customer_materials"."source_mode" IN ('mixed', 'only_mine')),
	CONSTRAINT "customer_materials_wanted_date_check" CHECK ("customer_materials"."wanted_date" IS NULL OR "customer_materials"."wanted_date" ~ '^\d{4}-\d{2}-\d{2}$'),
	CONSTRAINT "customer_materials_used_check" CHECK (("customer_materials"."status" = 'used') = ("customer_materials"."calendar_item_id" IS NOT NULL))
);
--> statement-breakpoint
ALTER TABLE "api_calls" DROP CONSTRAINT "api_calls_purpose_check";--> statement-breakpoint
ALTER TABLE "customer_materials" ADD CONSTRAINT "customer_materials_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_materials" ADD CONSTRAINT "customer_materials_created_by_auth_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."auth_users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_materials" ADD CONSTRAINT "customer_materials_calendar_item_id_calendar_items_id_fk" FOREIGN KEY ("calendar_item_id") REFERENCES "public"."calendar_items"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_materials" ADD CONSTRAINT "customer_materials_site_customer_fk" FOREIGN KEY ("site_id","customer_id") REFERENCES "public"."sites"("id","customer_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "customer_materials_site_idx" ON "customer_materials" USING btree ("site_id","created_at");--> statement-breakpoint
ALTER TABLE "api_calls" ADD CONSTRAINT "api_calls_purpose_check" CHECK ("api_calls"."purpose" IN ('brief', 'seeds', 'keyword_data', 'plan', 'material_topics', 'serp', 'page_fetch', 'summary', 'write', 'lint_retry', 'revision', 'fact_check', 'image', 'email', 'billing', 'other'));