ALTER TABLE "brief_runs" ADD COLUMN "crawl" jsonb;--> statement-breakpoint
ALTER TABLE "brief_runs" ADD COLUMN "requested_by" text;--> statement-breakpoint
ALTER TABLE "brief_runs" ADD CONSTRAINT "brief_runs_requested_by_auth_users_id_fk" FOREIGN KEY ("requested_by") REFERENCES "public"."auth_users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "brief_runs_one_active" ON "brief_runs" USING btree ("site_id") WHERE status IN ('queued', 'crawling', 'running');--> statement-breakpoint
-- Claude Haiku 5.5 prices (USD per token), from
-- https://platform.claude.com/docs/en/about-claude/pricing, checked 2026-12-04.
-- A request whose prompt is over 100,000 tokens pays the `:long` prices for
-- the whole request (src/lib/ai/claude.js usageUnits()).
INSERT INTO "price_book" ("provider", "item", "unit", "usd_per_unit", "valid_from", "source_url", "note") VALUES
  ('anthropic', 'claude-haiku-5-5', 'input_token', 0.0000001, '2026-11-01', 'https://platform.claude.com/docs/en/about-claude/pricing', '$0.10 / MTok, prompts up to 100K tokens; checked 2026-12-04'),
  ('anthropic', 'claude-haiku-5-5', 'output_token', 0.0000005, '2026-11-01', 'https://platform.claude.com/docs/en/about-claude/pricing', '$0.50 / MTok'),
  ('anthropic', 'claude-haiku-5-5', 'cache_write_5m_token', 0.000000125, '2026-11-01', 'https://platform.claude.com/docs/en/about-claude/pricing', '$0.125 / MTok'),
  ('anthropic', 'claude-haiku-5-5', 'cache_read_token', 0.00000001, '2026-11-01', 'https://platform.claude.com/docs/en/about-claude/pricing', '$0.01 / MTok'),
  ('anthropic', 'claude-haiku-5-5:long', 'input_token', 0.0000005, '2026-11-01', 'https://platform.claude.com/docs/en/about-claude/pricing', '$0.50 / MTok, prompts over 100K tokens'),
  ('anthropic', 'claude-haiku-5-5:long', 'output_token', 0.0000025, '2026-11-01', 'https://platform.claude.com/docs/en/about-claude/pricing', '$2.50 / MTok'),
  ('anthropic', 'claude-haiku-5-5:long', 'cache_write_5m_token', 0.000000625, '2026-11-01', 'https://platform.claude.com/docs/en/about-claude/pricing', '$0.625 / MTok'),
  ('anthropic', 'claude-haiku-5-5:long', 'cache_read_token', 0.00000005, '2026-11-01', 'https://platform.claude.com/docs/en/about-claude/pricing', '$0.05 / MTok')
ON CONFLICT DO NOTHING;
