-- Docs pasted or uploaded in the dashboard: a source that holds its own text.
ALTER TYPE "SourceKind" ADD VALUE 'text';
ALTER TABLE "Source" ADD COLUMN "title" TEXT, ADD COLUMN "content" TEXT;
