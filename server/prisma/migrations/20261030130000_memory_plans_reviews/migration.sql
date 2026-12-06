-- Memory cards keep a plan's expected date apart from when a fact takes effect (validFrom), carry
-- a date to check claims that can go stale, and record when the team last edited them.
ALTER TABLE "Memory"
  ADD COLUMN "expectedAt" TIMESTAMP(3),
  ADD COLUMN "reviewBy" TIMESTAMP(3),
  ADD COLUMN "revisedAt" TIMESTAMP(3);
