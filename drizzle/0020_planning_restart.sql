CREATE TABLE "planning_archives" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"site_id" uuid NOT NULL,
	"archived_by" text,
	"reason" text NOT NULL,
	"counts" jsonb NOT NULL,
	"content" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "planning_archives" ADD CONSTRAINT "planning_archives_site_id_sites_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."sites"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "planning_archives" ADD CONSTRAINT "planning_archives_archived_by_auth_users_id_fk" FOREIGN KEY ("archived_by") REFERENCES "public"."auth_users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "planning_archives_site_idx" ON "planning_archives" USING btree ("site_id","created_at");--> statement-breakpoint
-- One-time repair (2026-12-06): plan runs used to create a second cluster
-- with the name of an existing one (other pillar query) and ignored
-- `attach_to_existing`. Merge clusters with the same name per site into the
-- oldest one; keywords and topics move with it.
CREATE TEMP TABLE "cluster_merge" ON COMMIT DROP AS
SELECT c.id AS from_id, k.id AS to_id
FROM "keyword_clusters" c
JOIN LATERAL (
	SELECT o.id FROM "keyword_clusters" o
	WHERE o.site_id = c.site_id AND lower(btrim(o.name)) = lower(btrim(c.name))
	ORDER BY o.created_at, o.id LIMIT 1
) k ON k.id <> c.id;--> statement-breakpoint
UPDATE "keywords" SET "cluster_id" = m.to_id FROM "cluster_merge" m WHERE "keywords"."cluster_id" = m.from_id;--> statement-breakpoint
UPDATE "calendar_items" SET "cluster_id" = m.to_id FROM "cluster_merge" m WHERE "calendar_items"."cluster_id" = m.from_id;--> statement-breakpoint
DELETE FROM "keyword_clusters" USING "cluster_merge" m WHERE "keyword_clusters"."id" = m.from_id;
