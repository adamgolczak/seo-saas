CREATE TABLE "customer_invitations" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"customer_id" uuid NOT NULL,
	"email" text NOT NULL,
	"token_hash" text NOT NULL,
	"invited_by" text,
	"expires_at" timestamp with time zone NOT NULL,
	"sent_count" smallint DEFAULT 1 NOT NULL,
	"last_sent_at" timestamp with time zone DEFAULT now() NOT NULL,
	"accepted_at" timestamp with time zone,
	"accepted_by" text,
	"cancelled_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "customer_invitations_token_hash_unique" UNIQUE("token_hash")
);
--> statement-breakpoint
ALTER TABLE "site_events" DROP CONSTRAINT "site_events_code_check";--> statement-breakpoint
ALTER TABLE "plans" ADD COLUMN "max_members" smallint DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "plans" ADD COLUMN "review_links" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "customer_invitations" ADD CONSTRAINT "customer_invitations_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_invitations" ADD CONSTRAINT "customer_invitations_invited_by_auth_users_id_fk" FOREIGN KEY ("invited_by") REFERENCES "public"."auth_users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_invitations" ADD CONSTRAINT "customer_invitations_accepted_by_auth_users_id_fk" FOREIGN KEY ("accepted_by") REFERENCES "public"."auth_users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "customer_invitations_one_open" ON "customer_invitations" USING btree ("customer_id",lower("email")) WHERE accepted_at IS NULL AND cancelled_at IS NULL;--> statement-breakpoint
CREATE INDEX "customer_invitations_email_idx" ON "customer_invitations" USING btree (lower("email"));--> statement-breakpoint
ALTER TABLE "site_events" ADD CONSTRAINT "site_events_code_check" CHECK ("site_events"."code" IN ('brief_ready', 'plan_done', 'plan_no_fit', 'plan_failed', 'own_title_checked', 'topic_swapped_unapproved', 'topic_to_reserve_unapproved', 'topic_moved_late', 'article_ready', 'article_delayed', 'article_swapped', 'revision_done', 'revision_failed', 'article_published', 'article_publish_retry', 'site_offline', 'site_online', 'article_tk_repaired', 'article_tk_waiting', 'article_updated', 'article_wp_edited', 'article_wp_status', 'article_index_ok', 'article_index_problem', 'material_ready', 'article_approved', 'article_edited', 'revision_requested'));--> statement-breakpoint

-- Collaboration gating as data (D122). Pro as decided in D110: 12 articles,
-- 16 revisions per site, 1 site (+ paid extra sites later), up to 5 logins,
-- review links. Its Polar product comes with D110.
UPDATE "plans" SET "max_members" = 1, "review_links" = false WHERE "code" = 'starter';--> statement-breakpoint
INSERT INTO "plans" ("code", "name", "articles_per_month", "revisions_per_site_month", "max_sites", "max_members", "review_links")
VALUES ('pro', 'Pro', 12, 16, 1, 5, true)
ON CONFLICT ("code") DO NOTHING;--> statement-breakpoint

-- Complimentary accounts (testers, D21) get Pro unless an override is set
-- (D110, D122). Otherwise the same view as 0002.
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
    WHEN c.complimentary_until > now() THEN COALESCE(c.plan_override_code, 'pro')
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
