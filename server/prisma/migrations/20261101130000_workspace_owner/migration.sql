-- The owner is the person who set the workspace up: its first admin. Nothing wrote this column before.
UPDATE "Workspace" w
SET "ownerUserId" = (
  SELECT m."userId" FROM "WorkspaceMember" m
  WHERE m."workspaceId" = w.id AND m.role = 'admin'
  ORDER BY m."createdAt" ASC, m.id ASC
  LIMIT 1
);
