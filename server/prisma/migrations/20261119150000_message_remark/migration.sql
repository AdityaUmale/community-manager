-- An opinion about the product said to other members, kept as a card without a reply (DECISIONS.md, November 19, 2026).
ALTER TABLE "CommunityMessage" ADD COLUMN IF NOT EXISTS "remark" BOOLEAN NOT NULL DEFAULT false;
