-- Memory cards that disagree share a group until the team settles it.
ALTER TABLE "Memory" ADD COLUMN "disputeGroup" TEXT;
CREATE INDEX "Memory_workspaceId_disputeGroup_idx" ON "Memory"("workspaceId", "disputeGroup");

-- A card's open view, for the dashboard inbox (cards that never post to Discord) and Undo.
ALTER TABLE "ApprovalCard" ADD COLUMN "view" JSONB;
ALTER TABLE "ApprovalCard" ADD COLUMN "buttons" JSONB;
