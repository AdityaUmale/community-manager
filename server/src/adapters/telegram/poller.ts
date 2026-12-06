import { brand } from '../../config/brand';
import { logger } from '../../config/logger';
import { COMMANDS } from '../../core/commands';
import type { Ctx } from '../../core/context';
import { PlatformError } from '../../ports';
import type { TelegramApi, TgUpdate } from './api';
import { handleUpdate } from './updates';

/** The chat an update belongs to, so updates from one chat run in order and different chats run side by side. */
function chatOf(u: TgUpdate): string {
  const chat = u.message?.chat ?? u.edited_message?.chat ?? u.callback_query?.message?.chat ?? u.my_chat_member?.chat ?? u.chat_member?.chat ?? u.message_reaction?.chat;
  return String(chat?.id ?? u.callback_query?.from.id ?? 'none');
}

/** The slash commands, as Telegram spells them (/cm_remember), visible only to the sender in groups. */
export async function registerCommands(tg: TelegramApi): Promise<void> {
  const commands = COMMANDS.map((c) => ({ command: c.name.replace(/-/g, '_'), description: c.description }));
  await tg.setMyCommands(commands.map((c) => ({ ...c, is_ephemeral: true })), { type: 'all_group_chats' });
  await tg.setMyCommands(commands.filter((c) => c.command !== `${brand.commandPrefix}_optout`), { type: 'all_private_chats' });
}

/**
 * Long polling (decision P7). Telegram keeps each update until a later `getUpdates` call moves
 * the offset past it, so the offset only moves after a batch is handled: a crash means the batch
 * comes again, and every handler is safe to run twice. Only one poller may run per bot token;
 * a second one gets 409 Conflict, which is logged and retried.
 */
export function startPoller(ctx: Ctx, tg: TelegramApi, opts: { onPoll?: () => void; timeoutSec?: number } = {}): { stop: () => Promise<void> } {
  let running = true;
  let offset: number | undefined;
  const loop = (async () => {
    await tg.call('deleteWebhook', { drop_pending_updates: false }).catch(() => undefined);
    await registerCommands(tg).catch((err) => logger.warn({ err: String(err) }, 'telegram command registration failed'));
    while (running) {
      let updates: TgUpdate[];
      try {
        updates = await tg.getUpdates(offset, opts.timeoutSec ?? 30);
        opts.onPoll?.();
      } catch (err) {
        const conflict = err instanceof PlatformError && err.message.includes('Conflict');
        logger.warn({ err: String(err) }, conflict ? 'another process is polling this Telegram bot' : 'telegram poll failed');
        await new Promise((r) => setTimeout(r, conflict ? 10_000 : 3_000));
        continue;
      }
      const byChat = new Map<string, TgUpdate[]>();
      for (const u of updates) byChat.set(chatOf(u), [...(byChat.get(chatOf(u)) ?? []), u]);
      await Promise.all(
        [...byChat.values()].map(async (list) => {
          for (const u of list) {
            await handleUpdate(ctx, tg, u).catch((err) => logger.error({ err: err instanceof Error ? err.stack : String(err), updateId: u.update_id }, 'telegram update failed'));
          }
        }),
      );
      if (updates.length) offset = updates[updates.length - 1].update_id + 1;
    }
  })();
  return {
    stop: async () => {
      running = false;
      await Promise.race([loop, new Promise((r) => setTimeout(r, 1_000))]);
    },
  };
}
