-- Hand-written SQL that Drizzle can't express (SCHEMA.md).

-- One article per publish slot and site; deferrable so the D30 swap (two
-- items exchange their dates) works in one transaction (R19).
ALTER TABLE "calendar_items"
  ADD CONSTRAINT "calendar_items_one_per_slot"
  EXCLUDE USING btree ("site_id" WITH =, "scheduled_publish_at" WITH =)
  WHERE ("status" <> 'skipped')
  DEFERRABLE INITIALLY DEFERRED;
--> statement-breakpoint

-- Anti-cannibalisation among planner items; customer titles only warn (D17).
ALTER TABLE "calendar_items"
  ADD CONSTRAINT "calendar_items_planner_query_key"
  EXCLUDE USING btree ("site_id" WITH =, "primary_query_key" WITH =)
  WHERE ("origin" = 'planner' AND "status" <> 'skipped')
  DEFERRABLE INITIALLY DEFERRED;
--> statement-breakpoint

-- One open incident per (customer, site, kind), NULLs equal (R23).
CREATE UNIQUE INDEX "incidents_one_open"
  ON "incidents" ("customer_id", "site_id", "kind") NULLS NOT DISTINCT
  WHERE "status" = 'open';
--> statement-breakpoint

-- The one place that decides access (SCHEMA.md "customer_access", D21, D32).
-- Keep mode = NOT has_access; never stored.
CREATE VIEW "customer_access" AS
WITH live AS (
  SELECT DISTINCT ON (s.customer_id)
    s.customer_id,
    s.status,
    s.current_period_end,
    pp.plan_code
  FROM subscriptions s
  LEFT JOIN plan_products pp ON pp.polar_product_id = s.polar_product_id
  WHERE s.status IN ('active', 'trialing', 'past_due')
     OR (s.status = 'canceled' AND s.current_period_end > now())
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
--> statement-breakpoint

-- Starter plan (D16, D8, D27).
INSERT INTO "plans" ("code", "name", "articles_per_month", "revisions_per_site_month", "max_sites")
VALUES ('starter', 'Starter', 8, 8, 1)
ON CONFLICT ("code") DO NOTHING;
