ALTER TABLE "calendar_items" DROP CONSTRAINT "calendar_items_status_check";--> statement-breakpoint
ALTER TABLE "calendar_items" ALTER COLUMN "scheduled_publish_at" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "calendar_items" ALTER COLUMN "write_start_at" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "calendar_items" ADD COLUMN "skip_reason" text;--> statement-breakpoint
ALTER TABLE "calendar_items" ADD COLUMN "warnings" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "plan_runs" ADD COLUMN "reason" text;--> statement-breakpoint
ALTER TABLE "plan_runs" ADD COLUMN "requested_by" text;--> statement-breakpoint
ALTER TABLE "plan_runs" ADD CONSTRAINT "plan_runs_requested_by_auth_users_id_fk" FOREIGN KEY ("requested_by") REFERENCES "public"."auth_users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "plan_runs_one_active" ON "plan_runs" USING btree ("site_id") WHERE mode <> 'manual' AND status IN ('queued', 'fetching_data', 'planning');--> statement-breakpoint
ALTER TABLE "calendar_items" ADD CONSTRAINT "calendar_items_dates_check" CHECK (("calendar_items"."status" = 'reserve' AND "calendar_items"."scheduled_publish_at" IS NULL AND "calendar_items"."write_start_at" IS NULL) OR ("calendar_items"."status" IN ('scheduled', 'handed_off') AND "calendar_items"."scheduled_publish_at" IS NOT NULL AND "calendar_items"."write_start_at" IS NOT NULL) OR ("calendar_items"."status" = 'skipped' AND ("calendar_items"."scheduled_publish_at" IS NULL) = ("calendar_items"."write_start_at" IS NULL)));--> statement-breakpoint
ALTER TABLE "calendar_items" ADD CONSTRAINT "calendar_items_status_check" CHECK ("calendar_items"."status" IN ('scheduled', 'reserve', 'skipped', 'handed_off'));--> statement-breakpoint
-- Claude Sonnet 5.5, the keyword planner's retry model (D6). Prices from the
-- Anthropic pricing page, checked 2026-12-04; cache writes at the standard
-- 1.25x of input. DataForSEO calls are priced from the cost each response
-- reports (api_calls.provider_reported_cost), not from this table.
INSERT INTO "price_book" ("provider", "item", "unit", "usd_per_unit", "valid_from", "source_url", "note") VALUES
  ('anthropic', 'claude-sonnet-5-5', 'input_token', 0.000002, '2026-11-01', 'https://platform.claude.com/docs/en/about-claude/pricing', '$2 / MTok; checked 2026-12-04'),
  ('anthropic', 'claude-sonnet-5-5', 'output_token', 0.00001, '2026-11-01', 'https://platform.claude.com/docs/en/about-claude/pricing', '$10 / MTok'),
  ('anthropic', 'claude-sonnet-5-5', 'cache_write_5m_token', 0.0000025, '2026-11-01', 'https://platform.claude.com/docs/en/about-claude/pricing', '$2.50 / MTok'),
  ('anthropic', 'claude-sonnet-5-5', 'cache_read_token', 0.0000001, '2026-11-01', 'https://platform.claude.com/docs/en/about-claude/pricing', '$0.10 / MTok')
ON CONFLICT DO NOTHING;
