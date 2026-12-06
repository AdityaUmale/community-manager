-- Done and Declined without a tracker, and areas (docs/communities-plan.md C4, § 6.6). New tables and nullable columns only.

-- AlterTable
ALTER TABLE "FeedbackItem" ADD COLUMN "outcome" TEXT, ADD COLUMN "declinedAt" TIMESTAMP(3), ADD COLUMN "areaId" TEXT;
ALTER TABLE "Source" ADD COLUMN "areaId" TEXT;
ALTER TABLE "Chunk" ADD COLUMN "areaId" TEXT;
ALTER TABLE "Memory" ADD COLUMN "areaId" TEXT;
ALTER TABLE "Escalation" ADD COLUMN "areaId" TEXT;

-- CreateTable
CREATE TABLE "Area" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Area_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AreaChannel" (
    "id" TEXT NOT NULL,
    "areaId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "communityId" TEXT NOT NULL,
    "channelId" TEXT NOT NULL,

    CONSTRAINT "AreaChannel_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Area_workspaceId_name_key" ON "Area"("workspaceId", "name");

-- CreateIndex
CREATE UNIQUE INDEX "AreaChannel_communityId_channelId_key" ON "AreaChannel"("communityId", "channelId");

-- CreateIndex
CREATE INDEX "AreaChannel_workspaceId_idx" ON "AreaChannel"("workspaceId");

-- AddForeignKey
ALTER TABLE "AreaChannel" ADD CONSTRAINT "AreaChannel_areaId_fkey" FOREIGN KEY ("areaId") REFERENCES "Area"("id") ON DELETE CASCADE ON UPDATE CASCADE;
