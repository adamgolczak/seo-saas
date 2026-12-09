-- D179: Google Analytics 4 in every plan.
UPDATE "plans" SET "analytics" = true WHERE "code" = 'starter';
