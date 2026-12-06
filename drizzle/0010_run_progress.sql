ALTER TABLE "brief_runs" ADD COLUMN "updated_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "brief_runs" ADD COLUMN "swept_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "plan_runs" ADD COLUMN "updated_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "plan_runs" ADD COLUMN "swept_at" timestamp with time zone;--> statement-breakpoint
UPDATE "brief_runs" SET "updated_at" = COALESCE("finished_at", "created_at");--> statement-breakpoint
UPDATE "plan_runs" SET "updated_at" = COALESCE("finished_at", "created_at");
