ALTER TABLE "invite" ALTER COLUMN "expires_at" DROP NOT NULL;--> statement-breakpoint
-- Invites waiting to be used no longer expire either. Ones that already
-- expired stay expired.
UPDATE "invite" SET "expires_at" = NULL
WHERE "accepted_at" IS NULL AND "revoked_at" IS NULL AND "expires_at" > now();
