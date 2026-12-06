-- No daily AI spending limit by default until pricing is decided: drop the stored default ($2), so
-- the setting reads as null (no limit). Any other value was set on purpose (0 pauses the bot) and stays.
-- A workspace can still be given a limit through the settings API.
UPDATE "Workspace" SET "settings" = "settings" - 'dailyBudgetUsd' WHERE "settings" -> 'dailyBudgetUsd' = '2'::jsonb;
