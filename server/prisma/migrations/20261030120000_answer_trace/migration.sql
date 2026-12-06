-- Every answer records why the bot replied or stayed quiet, what it searched and saw, and whether
-- all of its effects were queued, so an interrupted answer can be finished (docs/agent-quality-plan.md).
ALTER TABLE "Answer" ADD COLUMN "reason" TEXT;
ALTER TABLE "Answer" ADD COLUMN "reply" TEXT;
ALTER TABLE "Answer" ADD COLUMN "unanswered" JSONB NOT NULL DEFAULT '[]';
ALTER TABLE "Answer" ADD COLUMN "trace" JSONB NOT NULL DEFAULT '{}';
ALTER TABLE "Answer" ADD COLUMN "completedAt" TIMESTAMP(3);
UPDATE "Answer" SET "completedAt" = "createdAt";
-- Classification also writes other phrasings to search the knowledge with.
ALTER TABLE "CommunityMessage" ADD COLUMN "searchQueries" JSONB NOT NULL DEFAULT '[]';
