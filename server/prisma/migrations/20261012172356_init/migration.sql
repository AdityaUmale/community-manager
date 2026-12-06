-- CreateExtension
CREATE EXTENSION IF NOT EXISTS "vector";

-- CreateEnum
CREATE TYPE "WorkspaceStatus" AS ENUM ('active', 'removed', 'deleting');

-- CreateEnum
CREATE TYPE "SourceKind" AS ENUM ('docs_site', 'github_repo');

-- CreateEnum
CREATE TYPE "MemoryKind" AS ENUM ('verified_answer', 'correction', 'team_fact');

-- CreateEnum
CREATE TYPE "MemoryStatus" AS ENUM ('active', 'superseded', 'deleted');

-- CreateEnum
CREATE TYPE "MessageClass" AS ENUM ('question', 'bug', 'request', 'praise', 'other');

-- CreateEnum
CREATE TYPE "AnswerDecision" AS ENUM ('posted', 'silent', 'escalated');

-- CreateEnum
CREATE TYPE "FeedbackKind" AS ENUM ('bug', 'request');

-- CreateEnum
CREATE TYPE "FeedbackStatus" AS ENUM ('pending_approval', 'skipped', 'tracked', 'shipped', 'closed');

-- CreateTable
CREATE TABLE "user" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "emailVerified" BOOLEAN NOT NULL DEFAULT false,
    "image" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "user_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "session" (
    "id" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "token" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "ipAddress" TEXT,
    "userAgent" TEXT,
    "userId" TEXT NOT NULL,

    CONSTRAINT "session_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "account" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "providerId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "accessToken" TEXT,
    "refreshToken" TEXT,
    "idToken" TEXT,
    "accessTokenExpiresAt" TIMESTAMP(3),
    "refreshTokenExpiresAt" TIMESTAMP(3),
    "scope" TEXT,
    "password" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "account_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "verification" (
    "id" TEXT NOT NULL,
    "identifier" TEXT NOT NULL,
    "value" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "verification_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Workspace" (
    "id" TEXT NOT NULL,
    "platform" TEXT NOT NULL DEFAULT 'discord',
    "guildId" TEXT NOT NULL,
    "guildName" TEXT NOT NULL DEFAULT '',
    "ownerUserId" TEXT,
    "status" "WorkspaceStatus" NOT NULL DEFAULT 'active',
    "removedAt" TIMESTAMP(3),
    "approvalChannelId" TEXT,
    "settings" JSONB NOT NULL DEFAULT '{}',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Workspace_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProductProfile" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "name" TEXT NOT NULL DEFAULT '',
    "oneLiner" TEXT NOT NULL DEFAULT '',
    "audience" TEXT NOT NULL DEFAULT '',
    "pricing" TEXT NOT NULL DEFAULT '',
    "links" JSONB NOT NULL DEFAULT '[]',
    "tone" TEXT NOT NULL DEFAULT '',
    "team" JSONB NOT NULL DEFAULT '[]',
    "extra" TEXT NOT NULL DEFAULT '',
    "draftedAt" TIMESTAMP(3),
    "editedAt" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ProductProfile_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Source" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "kind" "SourceKind" NOT NULL,
    "url" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "lastSyncedAt" TIMESTAMP(3),
    "error" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Source_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Document" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "sourceId" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "contentHash" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Document_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Chunk" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "documentId" TEXT NOT NULL,
    "ordinal" INTEGER NOT NULL,
    "heading" TEXT NOT NULL DEFAULT '',
    "text" TEXT NOT NULL,
    "embedding" vector(1536),
    "tsv" tsvector,

    CONSTRAINT "Chunk_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Memory" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "kind" "MemoryKind" NOT NULL,
    "question" TEXT,
    "content" TEXT NOT NULL,
    "sourceMessageUrl" TEXT,
    "createdByDiscordId" TEXT,
    "status" "MemoryStatus" NOT NULL DEFAULT 'active',
    "supersededById" TEXT,
    "answerId" TEXT,
    "embedding" vector(1536),
    "tsv" tsvector,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Memory_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CommunityMessage" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "platformMessageId" TEXT NOT NULL,
    "channelId" TEXT NOT NULL,
    "threadId" TEXT,
    "parentMessageId" TEXT,
    "authorId" TEXT NOT NULL,
    "authorName" TEXT NOT NULL,
    "isTeam" BOOLEAN NOT NULL DEFAULT false,
    "content" TEXT NOT NULL,
    "postedAt" TIMESTAMP(3) NOT NULL,
    "imported" BOOLEAN NOT NULL DEFAULT false,
    "mentionedBot" BOOLEAN NOT NULL DEFAULT false,
    "classification" "MessageClass",
    "isQuestion" BOOLEAN NOT NULL DEFAULT false,
    "summary" TEXT,
    "factCandidate" BOOLEAN NOT NULL DEFAULT false,
    "classifiedAt" TIMESTAMP(3),
    "deletedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CommunityMessage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Answer" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "messageId" TEXT NOT NULL,
    "decision" "AnswerDecision" NOT NULL,
    "text" TEXT,
    "citations" JSONB NOT NULL DEFAULT '[]',
    "confidence" TEXT NOT NULL DEFAULT 'low',
    "retrievalTopScore" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "outboundId" TEXT,
    "thumbsUp" INTEGER NOT NULL DEFAULT 0,
    "thumbsDown" INTEGER NOT NULL DEFAULT 0,
    "correctedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Answer_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Escalation" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "messageId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'open',
    "cardId" TEXT,
    "answerText" TEXT,
    "answeredBy" TEXT,
    "memoryId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Escalation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FeedbackItem" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "kind" "FeedbackKind" NOT NULL,
    "title" TEXT NOT NULL,
    "summary" TEXT NOT NULL,
    "status" "FeedbackStatus" NOT NULL DEFAULT 'pending_approval',
    "reporterCount" INTEGER NOT NULL DEFAULT 1,
    "imported" BOOLEAN NOT NULL DEFAULT false,
    "embedding" vector(1536),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FeedbackItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FeedbackReport" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "feedbackItemId" TEXT NOT NULL,
    "messageId" TEXT NOT NULL,
    "platformMessageId" TEXT NOT NULL,
    "authorId" TEXT NOT NULL,
    "authorName" TEXT NOT NULL,
    "channelId" TEXT NOT NULL,
    "threadId" TEXT,
    "threadKey" TEXT NOT NULL,
    "messageUrl" TEXT NOT NULL,
    "quote" TEXT NOT NULL,
    "commentedOnIssueAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FeedbackReport_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MergeSuggestion" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "candidateItemId" TEXT NOT NULL,
    "messageId" TEXT NOT NULL,
    "similarity" DOUBLE PRECISION NOT NULL,
    "judgeVerdict" TEXT NOT NULL,
    "summary" TEXT NOT NULL,
    "kind" "FeedbackKind" NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'open',
    "cardId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MergeSuggestion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TrackerConnection" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "composioConnectionId" TEXT NOT NULL,
    "destination" JSONB NOT NULL,
    "shippedRule" TEXT NOT NULL,
    "shippedLabel" TEXT,
    "alwaysCreate" BOOLEAN NOT NULL DEFAULT false,
    "alwaysCreateGrantedBy" TEXT,
    "isDefault" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TrackerConnection_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LinkedIssue" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "feedbackItemId" TEXT NOT NULL,
    "connectionId" TEXT NOT NULL,
    "externalId" TEXT NOT NULL,
    "identifier" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "state" TEXT NOT NULL DEFAULT 'open',
    "completedAt" TIMESTAMP(3),
    "closingRef" TEXT,
    "releasedAt" TIMESTAMP(3),
    "releaseTag" TEXT,
    "releaseUrl" TEXT,
    "shippedVia" TEXT,
    "lastCheckedAt" TIMESTAMP(3),
    "nextCheckAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "claimToken" TEXT,
    "claimExpiresAt" TIMESTAMP(3),
    "checkFailures" INTEGER NOT NULL DEFAULT 0,
    "failing" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LinkedIssue_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ShippedNotice" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "feedbackItemId" TEXT NOT NULL,
    "threadKey" TEXT NOT NULL,
    "channelId" TEXT NOT NULL,
    "threadId" TEXT,
    "replyToMessageId" TEXT,
    "mentionUserIds" TEXT[],
    "draftText" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "skipReason" TEXT,
    "cardId" TEXT,
    "outboundId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ShippedNotice_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ApprovalCard" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "refId" TEXT NOT NULL,
    "platformMessageId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'open',
    "decision" TEXT,
    "decidedBy" TEXT,
    "decidedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ApprovalCard_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OutboundMessage" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "idempotencyKey" TEXT NOT NULL,
    "purpose" TEXT NOT NULL,
    "channelId" TEXT NOT NULL,
    "threadId" TEXT,
    "replyToMessageId" TEXT,
    "createThreadName" TEXT,
    "content" TEXT NOT NULL,
    "embeds" JSONB NOT NULL DEFAULT '[]',
    "components" JSONB NOT NULL DEFAULT '[]',
    "allowedUserIds" TEXT[],
    "status" TEXT NOT NULL DEFAULT 'pending',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "version" INTEGER NOT NULL DEFAULT 0,
    "platformMessageId" TEXT,
    "sentThreadId" TEXT,
    "lastError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sentAt" TIMESTAMP(3),

    CONSTRAINT "OutboundMessage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MentionOptOut" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MentionOptOut_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LlmUsage" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "route" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "inputTokens" INTEGER NOT NULL,
    "outputTokens" INTEGER NOT NULL,
    "costUsd" DOUBLE PRECISION NOT NULL,
    "day" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LlmUsage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AuditEvent" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "actor" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "refId" TEXT,
    "data" JSONB NOT NULL DEFAULT '{}',
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AuditEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "user_email_key" ON "user"("email");

-- CreateIndex
CREATE UNIQUE INDEX "session_token_key" ON "session"("token");

-- CreateIndex
CREATE UNIQUE INDEX "Workspace_guildId_key" ON "Workspace"("guildId");

-- CreateIndex
CREATE UNIQUE INDEX "ProductProfile_workspaceId_key" ON "ProductProfile"("workspaceId");

-- CreateIndex
CREATE UNIQUE INDEX "Source_workspaceId_kind_url_key" ON "Source"("workspaceId", "kind", "url");

-- CreateIndex
CREATE INDEX "Document_workspaceId_idx" ON "Document"("workspaceId");

-- CreateIndex
CREATE UNIQUE INDEX "Document_sourceId_url_key" ON "Document"("sourceId", "url");

-- CreateIndex
CREATE INDEX "Chunk_workspaceId_idx" ON "Chunk"("workspaceId");

-- CreateIndex
CREATE INDEX "Chunk_documentId_idx" ON "Chunk"("documentId");

-- CreateIndex
CREATE INDEX "Memory_workspaceId_status_idx" ON "Memory"("workspaceId", "status");

-- CreateIndex
CREATE INDEX "CommunityMessage_workspaceId_channelId_idx" ON "CommunityMessage"("workspaceId", "channelId");

-- CreateIndex
CREATE UNIQUE INDEX "CommunityMessage_workspaceId_platformMessageId_key" ON "CommunityMessage"("workspaceId", "platformMessageId");

-- CreateIndex
CREATE UNIQUE INDEX "Answer_messageId_key" ON "Answer"("messageId");

-- CreateIndex
CREATE INDEX "Answer_workspaceId_idx" ON "Answer"("workspaceId");

-- CreateIndex
CREATE UNIQUE INDEX "Escalation_messageId_key" ON "Escalation"("messageId");

-- CreateIndex
CREATE INDEX "Escalation_workspaceId_status_idx" ON "Escalation"("workspaceId", "status");

-- CreateIndex
CREATE INDEX "FeedbackItem_workspaceId_status_idx" ON "FeedbackItem"("workspaceId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "FeedbackItem_workspaceId_number_key" ON "FeedbackItem"("workspaceId", "number");

-- CreateIndex
CREATE INDEX "FeedbackReport_workspaceId_idx" ON "FeedbackReport"("workspaceId");

-- CreateIndex
CREATE UNIQUE INDEX "FeedbackReport_feedbackItemId_messageId_key" ON "FeedbackReport"("feedbackItemId", "messageId");

-- CreateIndex
CREATE UNIQUE INDEX "MergeSuggestion_candidateItemId_messageId_key" ON "MergeSuggestion"("candidateItemId", "messageId");

-- CreateIndex
CREATE INDEX "TrackerConnection_workspaceId_idx" ON "TrackerConnection"("workspaceId");

-- CreateIndex
CREATE UNIQUE INDEX "LinkedIssue_feedbackItemId_key" ON "LinkedIssue"("feedbackItemId");

-- CreateIndex
CREATE INDEX "LinkedIssue_workspaceId_idx" ON "LinkedIssue"("workspaceId");

-- CreateIndex
CREATE INDEX "LinkedIssue_nextCheckAt_idx" ON "LinkedIssue"("nextCheckAt");

-- CreateIndex
CREATE INDEX "ShippedNotice_workspaceId_idx" ON "ShippedNotice"("workspaceId");

-- CreateIndex
CREATE UNIQUE INDEX "ShippedNotice_feedbackItemId_threadKey_key" ON "ShippedNotice"("feedbackItemId", "threadKey");

-- CreateIndex
CREATE INDEX "ApprovalCard_workspaceId_status_idx" ON "ApprovalCard"("workspaceId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "ApprovalCard_kind_refId_key" ON "ApprovalCard"("kind", "refId");

-- CreateIndex
CREATE UNIQUE INDEX "OutboundMessage_idempotencyKey_key" ON "OutboundMessage"("idempotencyKey");

-- CreateIndex
CREATE INDEX "OutboundMessage_workspaceId_status_idx" ON "OutboundMessage"("workspaceId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "MentionOptOut_workspaceId_userId_key" ON "MentionOptOut"("workspaceId", "userId");

-- CreateIndex
CREATE INDEX "LlmUsage_workspaceId_day_idx" ON "LlmUsage"("workspaceId", "day");

-- CreateIndex
CREATE INDEX "AuditEvent_workspaceId_idx" ON "AuditEvent"("workspaceId");

-- AddForeignKey
ALTER TABLE "session" ADD CONSTRAINT "session_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "account" ADD CONSTRAINT "account_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Document" ADD CONSTRAINT "Document_sourceId_fkey" FOREIGN KEY ("sourceId") REFERENCES "Source"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Chunk" ADD CONSTRAINT "Chunk_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "Document"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FeedbackReport" ADD CONSTRAINT "FeedbackReport_feedbackItemId_fkey" FOREIGN KEY ("feedbackItemId") REFERENCES "FeedbackItem"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Vector and full-text indexes (raw SQL; Prisma cannot express them).
CREATE INDEX "Chunk_embedding_hnsw" ON "Chunk" USING hnsw ("embedding" vector_cosine_ops);
CREATE INDEX "Chunk_tsv_gin" ON "Chunk" USING gin ("tsv");
CREATE INDEX "Memory_embedding_hnsw" ON "Memory" USING hnsw ("embedding" vector_cosine_ops);
CREATE INDEX "Memory_tsv_gin" ON "Memory" USING gin ("tsv");
CREATE INDEX "FeedbackItem_embedding_hnsw" ON "FeedbackItem" USING hnsw ("embedding" vector_cosine_ops);
