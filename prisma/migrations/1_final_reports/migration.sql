-- Only adds things, so the version that is already running keeps working during an update.
ALTER TABLE "Session"
  ADD COLUMN "used" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "finalisedAt" TIMESTAMP(3),
  ADD COLUMN "report" JSONB;

-- Tests that were already running.
UPDATE "Session" s SET "used" = a.n FROM (SELECT "sessionId", count(*)::int AS n FROM "Attempt" GROUP BY 1) a WHERE a."sessionId" = s.id;

-- Attempt IDs are unique already. With a unique index here, Postgres treated setting this column as changing a key,
-- which waits for every open booking in the test.
DROP INDEX "Session_faultedBy_key";
