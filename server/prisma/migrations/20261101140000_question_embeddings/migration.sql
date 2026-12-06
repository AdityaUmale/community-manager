-- Questions grouped into topics on the Overview. Filled in batches by the insights.embed job.
ALTER TABLE "CommunityMessage" ADD COLUMN "questionEmbedding" vector(1536);
