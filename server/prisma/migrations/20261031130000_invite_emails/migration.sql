-- AlterTable
ALTER TABLE "WorkspaceInvite" ADD COLUMN     "email" TEXT;

-- CreateIndex
CREATE INDEX "account_providerId_accountId_idx" ON "account"("providerId", "accountId");
