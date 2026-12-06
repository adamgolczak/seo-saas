CREATE TABLE "image_searches" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"query_key" text NOT NULL,
	"params" jsonb NOT NULL,
	"hits" jsonb NOT NULL,
	"total_hits" integer,
	"fetched_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "image_searches_query_key_unique" ON "image_searches" USING btree ("query_key");