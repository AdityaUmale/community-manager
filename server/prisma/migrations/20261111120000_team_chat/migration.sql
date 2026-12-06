-- The team's chat with the bot in the approvals channel: one row per message a team member typed,
-- with what the bot said back. Kept apart from CommunityMessage so it's never counted or searched.

-- CreateTable
CREATE TABLE "TeamChatTurn" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "communityId" TEXT NOT NULL,
    "channelId" TEXT NOT NULL,
    "threadId" TEXT,
    "platformMessageId" TEXT NOT NULL,
    "authorId" TEXT NOT NULL,
    "authorName" TEXT NOT NULL DEFAULT '',
    "text" TEXT NOT NULL,
    "outcome" TEXT,
    "reply" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TeamChatTurn_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "TeamChatTurn_communityId_platformMessageId_key" ON "TeamChatTurn"("communityId", "platformMessageId");

-- CreateIndex
CREATE INDEX "TeamChatTurn_workspaceId_channelId_createdAt_idx" ON "TeamChatTurn"("workspaceId", "channelId", "createdAt");
