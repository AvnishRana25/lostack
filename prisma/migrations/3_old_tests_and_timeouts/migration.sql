-- The version that is still running during an update doesn't know about owner keys. Tests it starts get none, and keep using their one secret.
ALTER TABLE "Session"
  ALTER COLUMN "ownerKey" DROP DEFAULT,
  ALTER COLUMN "ownerKey" DROP NOT NULL,
  -- How long this agent says it waits. Empty means the 5 seconds our instructions ask for.
  ADD COLUMN "timeoutMs" INTEGER;
