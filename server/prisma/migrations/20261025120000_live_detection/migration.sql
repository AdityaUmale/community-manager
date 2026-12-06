-- "Shipped" means live in production, not merged: what a done issue is waiting for.
ALTER TABLE "LinkedIssue" ADD COLUMN "waitingFor" TEXT;
ALTER TABLE "LinkedIssue" ADD COLUMN "askAfter" TIMESTAMP(3);
ALTER TABLE "LinkedIssue" ADD COLUMN "liveAsks" INTEGER NOT NULL DEFAULT 0;

-- Done-means-shipped rules become "auto": a production deploy, else a release, else ask the team.
UPDATE "TrackerConnection" SET "shippedRule" = 'auto' WHERE "shippedRule" IN ('linear_completed', 'github_release');
