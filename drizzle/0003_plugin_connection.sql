ALTER TABLE "connect_codes" ADD COLUMN "code_challenge" text NOT NULL;--> statement-breakpoint
ALTER TABLE "connect_codes" ADD COLUMN "credential_id" uuid;--> statement-breakpoint
ALTER TABLE "sites" ADD COLUMN "wp_endpoints" jsonb;--> statement-breakpoint
ALTER TABLE "sites" ADD COLUMN "last_wakeup_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "sites" ADD COLUMN "last_synced_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "connect_codes" ADD CONSTRAINT "connect_codes_credential_id_site_credentials_id_fk" FOREIGN KEY ("credential_id") REFERENCES "public"."site_credentials"("id") ON DELETE restrict ON UPDATE no action;