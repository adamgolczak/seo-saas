CREATE TABLE "image_requests" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"site_id" uuid NOT NULL,
	"article_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"query" text NOT NULL,
	"lang" text NOT NULL,
	"query_key" text NOT NULL,
	"pixabay_id" bigint,
	"status" text DEFAULT 'queued' NOT NULL,
	"error" text,
	"media_id" uuid,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	CONSTRAINT "image_requests_kind_check" CHECK ("image_requests"."kind" IN ('search', 'pick')),
	CONSTRAINT "image_requests_status_check" CHECK ("image_requests"."status" IN ('queued', 'done', 'failed'))
);
--> statement-breakpoint
ALTER TABLE "image_requests" ADD CONSTRAINT "image_requests_site_id_sites_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."sites"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "image_requests" ADD CONSTRAINT "image_requests_article_id_articles_id_fk" FOREIGN KEY ("article_id") REFERENCES "public"."articles"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "image_requests" ADD CONSTRAINT "image_requests_media_id_media_id_fk" FOREIGN KEY ("media_id") REFERENCES "public"."media"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "image_requests" ADD CONSTRAINT "image_requests_created_by_auth_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."auth_users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "image_requests_site_created_idx" ON "image_requests" USING btree ("site_id","created_at");