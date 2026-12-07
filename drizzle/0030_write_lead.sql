-- D136: writing starts 7 days before publishing (or approval window + 1 day
-- when longer). Scheduled topics move their write start earlier, but only
-- when the new start is still at least an hour away: topics already inside
-- the new lead keep their old start, so nothing is written all at once and
-- topics waiting for approval keep their time.
UPDATE "calendar_items" ci
SET "write_start_at" = ci."scheduled_publish_at" - make_interval(days => l."days"),
    "updated_at" = now()
FROM (
  SELECT s."id", GREATEST(7, (CASE
    WHEN s."approval_mode" = 'always_manual' OR s."preset_force_manual_approval" THEN 3
    ELSE LEAST(7, GREATEST(1, s."auto_after_days"))
  END) + 1) AS "days"
  FROM "sites" s
) l
WHERE l."id" = ci."site_id"
  AND ci."status" = 'scheduled'
  AND ci."scheduled_publish_at" IS NOT NULL
  AND ci."scheduled_publish_at" - make_interval(days => l."days") > now() + interval '1 hour'
  AND ci."scheduled_publish_at" - make_interval(days => l."days") < ci."write_start_at";
