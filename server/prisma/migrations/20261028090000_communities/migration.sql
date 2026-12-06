-- A workspace is one product. Its communities are the places it talks: a Discord server today,
-- a Slack workspace or Telegram group later. Each existing workspace gets its Discord server as
-- its first community, which also holds the approvals channel.
CREATE TABLE "Community" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "platform" TEXT NOT NULL,
    "externalId" TEXT NOT NULL,
    "name" TEXT NOT NULL DEFAULT '',
    "status" TEXT NOT NULL DEFAULT 'active',
    "removedAt" TIMESTAMP(3),
    "approvalChannelId" TEXT,
    "credentials" TEXT,
    "meta" JSONB NOT NULL DEFAULT '{}',
    "settings" JSONB NOT NULL DEFAULT '{}',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "Community_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "Community_platform_externalId_key" ON "Community"("platform", "externalId");
CREATE INDEX "Community_workspaceId_idx" ON "Community"("workspaceId");

INSERT INTO "Community" ("id", "workspaceId", "platform", "externalId", "name", "status", "removedAt", "approvalChannelId", "createdAt", "updatedAt")
SELECT gen_random_uuid()::text, w."id", 'discord', w."guildId", w."guildName",
       CASE WHEN w."status" = 'removed' THEN 'removed' ELSE 'active' END, w."removedAt", w."approvalChannelId", w."createdAt", CURRENT_TIMESTAMP
FROM "Workspace" w;

ALTER TABLE "Workspace" ADD COLUMN "approvalCommunityId" TEXT;
UPDATE "Workspace" w SET "approvalCommunityId" = c."id" FROM "Community" c WHERE c."workspaceId" = w."id";
-- Kept one release for rollback; new workspaces on other platforms have no guild.
ALTER TABLE "Workspace" ALTER COLUMN "guildId" DROP NOT NULL;

-- Rows that point at a place in a chat belong to a community.
ALTER TABLE "CommunityMessage" ADD COLUMN "communityId" TEXT;
UPDATE "CommunityMessage" t SET "communityId" = c.id FROM "Community" c WHERE c."workspaceId" = t."workspaceId";
ALTER TABLE "CommunityMessage" ALTER COLUMN "communityId" SET NOT NULL;
ALTER TABLE "FeedbackReport" ADD COLUMN "communityId" TEXT;
UPDATE "FeedbackReport" t SET "communityId" = c.id FROM "Community" c WHERE c."workspaceId" = t."workspaceId";
ALTER TABLE "FeedbackReport" ALTER COLUMN "communityId" SET NOT NULL;
ALTER TABLE "ShippedNotice" ADD COLUMN "communityId" TEXT;
UPDATE "ShippedNotice" t SET "communityId" = c.id FROM "Community" c WHERE c."workspaceId" = t."workspaceId";
ALTER TABLE "ShippedNotice" ALTER COLUMN "communityId" SET NOT NULL;
ALTER TABLE "OutboundMessage" ADD COLUMN "communityId" TEXT;
UPDATE "OutboundMessage" t SET "communityId" = c.id FROM "Community" c WHERE c."workspaceId" = t."workspaceId";
ALTER TABLE "OutboundMessage" ALTER COLUMN "communityId" SET NOT NULL;
ALTER TABLE "MentionOptOut" ADD COLUMN "communityId" TEXT;
UPDATE "MentionOptOut" t SET "communityId" = c.id FROM "Community" c WHERE c."workspaceId" = t."workspaceId";
ALTER TABLE "MentionOptOut" ALTER COLUMN "communityId" SET NOT NULL;

-- Memories name who taught them by platform user id, and the stored message they came from.
ALTER TABLE "Memory" RENAME COLUMN "createdByDiscordId" TO "createdByUserId";
ALTER TABLE "Memory" ADD COLUMN "sourceMessageId" TEXT;
