-- Raise the per-channel answer limits from 1/30s and 20/hour to 3/30s and 60/hour for
-- workspaces still on the old defaults. Workspaces with custom values are left alone.
UPDATE "Workspace"
SET "settings" = "settings" || '{"channelAnswersPer30s": 3, "channelAnswersPerHour": 60}'::jsonb
WHERE ("settings"->>'channelAnswersPer30s')::int = 1
  AND ("settings"->>'channelAnswersPerHour')::int = 20;
