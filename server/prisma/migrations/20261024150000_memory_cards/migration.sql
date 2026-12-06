-- Memory cards: each memory is one standalone fact with a key (entity + attribute + scope),
-- the team's original words, search keywords, an optional validity window, and its history.
ALTER TABLE "Memory"
  ADD COLUMN "rawQuestion" TEXT,
  ADD COLUMN "rawContent" TEXT,
  ADD COLUMN "entity" TEXT,
  ADD COLUMN "attribute" TEXT,
  ADD COLUMN "scope" TEXT NOT NULL DEFAULT '',
  ADD COLUMN "keywords" TEXT NOT NULL DEFAULT '',
  ADD COLUMN "validFrom" TIMESTAMP(3),
  ADD COLUMN "validUntil" TIMESTAMP(3),
  ADD COLUMN "sourceAt" TIMESTAMP(3),
  ADD COLUMN "disputed" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "needsReview" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "writtenAt" TIMESTAMP(3),
  ADD COLUMN "supersededAt" TIMESTAMP(3),
  ADD COLUMN "changeReason" TEXT;

UPDATE "Memory" SET "sourceAt" = "createdAt", "rawQuestion" = question, "rawContent" = content;

CREATE INDEX "Memory_workspaceId_entity_attribute_idx" ON "Memory"("workspaceId", "entity", "attribute");

-- Doc chunks keep a fingerprint and the time their text first appeared, so re-pasting
-- unchanged text doesn't make it look new; a newer team note can mark a chunk outdated.
ALTER TABLE "Chunk"
  ADD COLUMN "contentHash" TEXT NOT NULL DEFAULT '',
  ADD COLUMN "firstSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  ADD COLUMN "overriddenByMemoryId" TEXT;

UPDATE "Chunk" c SET
  "contentHash" = encode(sha256(convert_to(c.heading || E'\n' || c.text, 'UTF8')), 'hex'),
  "firstSeenAt" = d."updatedAt"
FROM "Document" d WHERE d.id = c."documentId";

CREATE INDEX "Chunk_documentId_contentHash_idx" ON "Chunk"("documentId", "contentHash");
