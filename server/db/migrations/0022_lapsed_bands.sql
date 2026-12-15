ALTER TABLE "band_comp" DROP CONSTRAINT "band_comp_band_id_band_id_fk";
--> statement-breakpoint
ALTER TABLE "band_subscription" DROP CONSTRAINT "band_subscription_band_id_band_id_fk";
--> statement-breakpoint
ALTER TABLE "billing_consent" DROP CONSTRAINT "billing_consent_band_id_band_id_fk";
--> statement-breakpoint
ALTER TABLE "billing_consent" ALTER COLUMN "band_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "band" ADD COLUMN "last_active_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "band" ADD COLUMN "lapse_deletes_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "band" ADD COLUMN "lapse_notified" smallint;--> statement-breakpoint
ALTER TABLE "band_comp" ADD CONSTRAINT "band_comp_band_id_band_id_fk" FOREIGN KEY ("band_id") REFERENCES "public"."band"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "band_subscription" ADD CONSTRAINT "band_subscription_band_id_band_id_fk" FOREIGN KEY ("band_id") REFERENCES "public"."band"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_consent" ADD CONSTRAINT "billing_consent_band_id_band_id_fk" FOREIGN KEY ("band_id") REFERENCES "public"."band"("id") ON DELETE set null ON UPDATE no action;