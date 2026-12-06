-- Every member message gets an embedding, so the team chat can search what members said by meaning (DECISIONS.md, November 19, 2026).
-- IF NOT EXISTS: the column may already be there on local databases it was added to by hand.
ALTER TABLE "CommunityMessage" ADD COLUMN IF NOT EXISTS "embedding" vector(1536);
