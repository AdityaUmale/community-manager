-- A message keeps the area its channel was in when it was posted, so every step uses the same one.
-- Escalation.areaId was never read: a team answer is learned through its message.

-- AlterTable
ALTER TABLE "CommunityMessage" ADD COLUMN "areaId" TEXT;

-- AlterTable
ALTER TABLE "Escalation" DROP COLUMN "areaId";
