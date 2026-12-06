-- Actions from the team's chat: the card a message replies to, what the bot offered to do (waiting
-- for a confirm button), and the facts a turn saved, so "forget that" knows which.

-- AlterTable
ALTER TABLE "TeamChatTurn" ADD COLUMN "cardId" TEXT,
ADD COLUMN "action" TEXT,
ADD COLUMN "actionRef" TEXT,
ADD COLUMN "memoryIds" TEXT[] DEFAULT ARRAY[]::TEXT[];
