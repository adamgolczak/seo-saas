-- D140: an approval preset (church, health, legal_finance) no longer locks
-- manual approval; it is the default the customer may change. Sites that
-- had it keep the same behaviour by storing it as their setting.
UPDATE "sites"
SET "approval_mode" = 'always_manual', "topic_approval_required" = true
WHERE "preset_force_manual_approval";
