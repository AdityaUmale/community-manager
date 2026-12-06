-- CreateTable
CREATE TABLE "LinkCode" (
    "id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "platform" TEXT NOT NULL,
    "userId" TEXT,
    "workspaceId" TEXT,
    "secretHash" TEXT,
    "platformUserId" TEXT,
    "platformName" TEXT,
    "confirmedAt" TIMESTAMP(3),
    "resultId" TEXT,
    "usedAt" TIMESTAMP(3),
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LinkCode_pkey" PRIMARY KEY ("id")
);
