-- Milestone 22: tell people what happened.
--
-- The "events" and "community" preferences existed but no screen ever showed
-- them, so every stored false is a default nobody chose. They now govern
-- RSVPs, event changes, replies, reactions and giveaway claims, so they start
-- on, and existing rows are turned on to match.
ALTER TABLE "NotificationPreference" ALTER COLUMN "events" SET DEFAULT true;
ALTER TABLE "NotificationPreference" ALTER COLUMN "community" SET DEFAULT true;
UPDATE "NotificationPreference" SET "events" = true, "community" = true;

-- Whether the few notifications that need the member are also emailed.
ALTER TABLE "NotificationPreference" ADD COLUMN "email" BOOLEAN NOT NULL DEFAULT true;
