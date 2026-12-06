-- Message Batches API prices (M5, the content writer for scheduled articles).
-- From the Anthropic pricing page, checked 2026-12-06: batch input and output
-- are half price ($1 / $5 per MTok for Sonnet 5.5, $0.05 / $0.25 for Haiku 5.5).
-- The page doesn't list batch prices for cache writes or reads, so none are
-- entered: a batch row with cache units stays unpriced (visible) until checked.
INSERT INTO "price_book" ("provider", "item", "unit", "usd_per_unit", "valid_from", "source_url", "note") VALUES
  ('anthropic', 'claude-sonnet-5-5:batch', 'input_token', 0.000001, '2026-11-01', 'https://platform.claude.com/docs/en/about-claude/pricing', 'Batch API $1 / MTok; checked 2026-12-06'),
  ('anthropic', 'claude-sonnet-5-5:batch', 'output_token', 0.000005, '2026-11-01', 'https://platform.claude.com/docs/en/about-claude/pricing', 'Batch API $5 / MTok'),
  ('anthropic', 'claude-haiku-5-5:batch', 'input_token', 0.00000005, '2026-11-01', 'https://platform.claude.com/docs/en/about-claude/pricing', 'Batch API $0.05 / MTok'),
  ('anthropic', 'claude-haiku-5-5:batch', 'output_token', 0.00000025, '2026-11-01', 'https://platform.claude.com/docs/en/about-claude/pricing', 'Batch API $0.25 / MTok')
ON CONFLICT DO NOTHING;
