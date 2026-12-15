ALTER TABLE "band_subscription" ADD COLUMN "plan_hours" smallint;--> statement-breakpoint
ALTER TABLE "band_subscription" ADD COLUMN "hours_warned_limit" smallint;--> statement-breakpoint
-- Bands already on the usage plan keep what Stripe bills them for as their chosen hours.
-- Their old cap meant "stop here"; it now means "grow up to here", which is what they had.
UPDATE "band_subscription" SET "plan_hours" = "billed_hours" WHERE "billed_hours" IS NOT NULL;
