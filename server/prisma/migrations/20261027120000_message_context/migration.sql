-- Screenshots and log files on community messages are read into text before classification,
-- along with the conversation just before the message.
ALTER TABLE "CommunityMessage" ADD COLUMN "attachments" JSONB NOT NULL DEFAULT '[]';
ALTER TABLE "CommunityMessage" ADD COLUMN "attachmentText" TEXT;
ALTER TABLE "CommunityMessage" ADD COLUMN "context" TEXT;
-- Vague bug reports ("it's so buggy") get a question back instead of an issue.
ALTER TABLE "CommunityMessage" ADD COLUMN "detailed" BOOLEAN NOT NULL DEFAULT true;
-- Issues are filed with drafted sections: what happened, expected, steps, error, environment.
ALTER TABLE "FeedbackItem" ADD COLUMN "details" JSONB;
