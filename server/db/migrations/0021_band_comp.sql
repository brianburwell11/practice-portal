CREATE TABLE "band_comp" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"band_id" uuid NOT NULL,
	"tier_id" smallint NOT NULL,
	"starts_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"ended_at" timestamp with time zone,
	"reason" text NOT NULL,
	"granted_by" uuid,
	"comp_notified" smallint,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "band_comp_ends_after_start" CHECK ("band_comp"."ends_at" > "band_comp"."starts_at")
);
--> statement-breakpoint
ALTER TABLE "band_comp" ADD CONSTRAINT "band_comp_band_id_band_id_fk" FOREIGN KEY ("band_id") REFERENCES "public"."band"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "band_comp" ADD CONSTRAINT "band_comp_granted_by_app_user_id_fk" FOREIGN KEY ("granted_by") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "band_comp_band_idx" ON "band_comp" USING btree ("band_id");