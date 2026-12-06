-- Lower the minimum retrieval score from 0.35 to 0.30 for workspaces still on the old default.
-- Short pasted doc sections that answer the question scored just under 0.35. Custom values are left alone.
UPDATE "Workspace"
SET "settings" = "settings" || '{"minRetrievalScore": 0.3}'::jsonb
WHERE ("settings"->>'minRetrievalScore')::numeric = 0.35;
