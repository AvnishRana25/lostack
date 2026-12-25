-- Only adds things, so the version that is already running keeps working during an update.
ALTER TABLE "Session"
  ADD COLUMN "ownerKey" TEXT NOT NULL DEFAULT gen_random_uuid()::text,
  ADD COLUMN "sharing" TEXT NOT NULL DEFAULT 'redacted',
  ADD COLUMN "callKey" TEXT,
  ADD COLUMN "probing" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "connections" JSONB NOT NULL DEFAULT '{}';
ALTER TABLE "Attempt" ADD COLUMN "authenticated" BOOLEAN NOT NULL DEFAULT false;

-- People may still have a page open whose address holds the old, single secret. Keep those pages working.
UPDATE "Session" SET "ownerKey" = "token";
CREATE UNIQUE INDEX "Session_ownerKey_key" ON "Session"("ownerKey");
