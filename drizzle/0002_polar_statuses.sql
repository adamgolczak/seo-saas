ALTER TABLE "subscriptions" DROP CONSTRAINT "subscriptions_status_check";--> statement-breakpoint
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_status_check" CHECK ("subscriptions"."status" IN ('incomplete', 'incomplete_expired', 'trialing', 'active', 'past_due', 'canceled', 'unpaid', 'paused', 'trial_ended'));--> statement-breakpoint

-- Polar API 2026-10: paused and trial_ended statuses (no access); a revoked
-- subscription loses access at once (SCHEMA.md customer_access).
CREATE OR REPLACE VIEW "customer_access" AS
WITH live AS (
  SELECT DISTINCT ON (s.customer_id)
    s.customer_id,
    s.status,
    s.current_period_end,
    pp.plan_code
  FROM subscriptions s
  LEFT JOIN plan_products pp ON pp.polar_product_id = s.polar_product_id
  WHERE s.status IN ('active', 'trialing', 'past_due')
     -- Canceled at period end: paid until then. A revoke ends it at once
     -- (ended_at set), even if the period end is still ahead.
     OR (s.status = 'canceled' AND s.current_period_end > now()
         AND (s.ended_at IS NULL OR s.ended_at > now()))
  ORDER BY s.customer_id,
    (s.status IN ('active', 'trialing')) DESC,
    s.current_period_end DESC NULLS LAST
)
SELECT
  c.id AS customer_id,
  (c.status = 'active'
    AND (COALESCE(c.complimentary_until > now(), false)
      OR l.customer_id IS NOT NULL)) AS has_access,
  CASE
    WHEN c.status <> 'active' THEN 'anonymised'
    WHEN c.complimentary_until > now() THEN 'complimentary'
    WHEN l.customer_id IS NOT NULL THEN 'subscription_' || l.status
    ELSE 'none'
  END AS reason,
  CASE
    WHEN c.status <> 'active' THEN NULL
    WHEN c.complimentary_until > now() THEN COALESCE(c.plan_override_code, 'starter')
    -- A live subscription on a product missing from plan_products still gets
    -- access (never lock out a payer); the webhook handler opens an incident.
    WHEN l.customer_id IS NOT NULL THEN COALESCE(l.plan_code, 'starter')
  END AS plan_code,
  CASE
    WHEN c.complimentary_until > now() THEN c.complimentary_until
    ELSE l.current_period_end
  END AS access_until,
  COALESCE(l.status = 'past_due', false) AS past_due
FROM customers c
LEFT JOIN live l ON l.customer_id = c.id;
