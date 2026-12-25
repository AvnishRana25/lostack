-- When something other than LostAck confirmed that an answer arrived, and what. Empty for everything recorded before.
ALTER TABLE "Attempt" ADD COLUMN "confirmedAt" TIMESTAMP(3);
ALTER TABLE "Attempt" ADD COLUMN "confirmedBy" TEXT;
