CREATE TABLE "band_paid_period" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"band_id" uuid NOT NULL,
	"stripe_invoice_id" text NOT NULL,
	"period_start" timestamp with time zone NOT NULL,
	"period_end" timestamp with time zone NOT NULL,
	"hours" smallint NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "band_paid_period_stripe_invoice_id_unique" UNIQUE("stripe_invoice_id")
);
--> statement-breakpoint
ALTER TABLE "band" ADD COLUMN "over_since" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "band" ADD COLUMN "lock_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "band" ADD COLUMN "grace_used_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "band" ADD COLUMN "picks_changed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "band" ADD COLUMN "lock_notice" text;--> statement-breakpoint
ALTER TABLE "song" ADD COLUMN "kept" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "song" ADD COLUMN "locked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "song" ADD COLUMN "delete_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "song" ADD COLUMN "delete_notified" smallint;--> statement-breakpoint
ALTER TABLE "band_paid_period" ADD CONSTRAINT "band_paid_period_band_id_band_id_fk" FOREIGN KEY ("band_id") REFERENCES "public"."band"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "band_paid_period_band_idx" ON "band_paid_period" USING btree ("band_id","period_end");