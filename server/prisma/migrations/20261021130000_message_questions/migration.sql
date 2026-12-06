-- Separate questions found in a message by the classifier, each rewritten to stand alone.
ALTER TABLE "CommunityMessage" ADD COLUMN "questions" JSONB NOT NULL DEFAULT '[]';
