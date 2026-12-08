ALTER TABLE "customer_invitations" ADD COLUMN "site_ids" uuid[];--> statement-breakpoint
ALTER TABLE "customer_members" ADD COLUMN "site_ids" uuid[];--> statement-breakpoint
ALTER TABLE "sites" ADD COLUMN "http_auth_user" text;--> statement-breakpoint
ALTER TABLE "sites" ADD COLUMN "http_auth_ciphertext" "bytea";--> statement-breakpoint
ALTER TABLE "sites" ADD COLUMN "http_auth_key_id" text;