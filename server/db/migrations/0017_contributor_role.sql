-- The Editor role is now called Contributor, and it may edit a song's timing
-- (beat map, tempo map, markers). The key stays `editor` so memberships and
-- invites don't move. Mirrors src/config/capabilities.ts (0002 is regenerated
-- from it for fresh databases; this brings existing ones along).
UPDATE "role" SET "label" = 'Contributor' WHERE "key" = 'editor';
--> statement-breakpoint
INSERT INTO "role_capability" ("role_key", "capability_key") VALUES
  ('editor', 'song.timing.write')
ON CONFLICT DO NOTHING;
