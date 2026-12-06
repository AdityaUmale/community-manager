import {
  ActionRowBuilder,
  Client,
  Events,
  GatewayIntentBits,
  MessageFlags,
  ModalBuilder,
  Partials,
  Routes,
  TextInputBuilder,
  TextInputStyle,
  type Guild,
  type Interaction,
  type Message,
  type PartialMessage,
} from 'discord.js';
import { logger } from '../../config/logger';
import { handleCardAction, modalPrefill, MODAL_ACTIONS, parseCustomId } from '../../core/actions';
import { onReaction } from '../../core/answer';
import { COMMANDS, handleCommand } from '../../core/commands';
import { communityByExternal } from '../../core/community';
import type { Ctx } from '../../core/context';
import { onMessage, onMessageEdited } from '../../core/intake';
import { onCommunityJoined, onCommunityLeft } from '../../core/workspace';
import type { Community } from '../../generated/prisma/client';
import type { PlatformMessage } from '../../ports';
import type { DiscordRestPlatform } from './rest';

export function toPlatformMessage(msg: Message, botUserId: string): PlatformMessage | null {
  if (!msg.guildId) return null;
  const inThread = msg.channel.isThread();
  return {
    id: msg.id,
    channelId: msg.channelId,
    threadId: inThread ? msg.channelId : null,
    authorId: msg.author.id,
    authorName: msg.member?.displayName ?? msg.author.globalName ?? msg.author.username,
    authorIsBot: msg.author.bot,
    content: msg.content,
    postedAt: msg.createdAt,
    mentionsBot: msg.mentions.users.has(botUserId),
    referenceMessageId: msg.reference?.messageId ?? null,
    attachments: msg.attachments.map((a) => ({ url: a.url, name: a.name, contentType: a.contentType, size: a.size })),
  };
}

/** The community for a Discord server, or null when the bot has no workspace there. */
const serverCommunity = (ctx: Ctx, guildId: string): Promise<Community | null> => communityByExternal(ctx, 'discord', guildId);

/**
 * The bot process: holds the gateway connection, validates events and hands
 * them to core. Heavy work runs in the worker through the queue.
 */
export async function startGateway(ctx: Ctx, platform: DiscordRestPlatform, token: string, appId: string): Promise<Client> {
  const client = new Client({
    intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages, GatewayIntentBits.MessageContent, GatewayIntentBits.GuildMessageReactions],
    partials: [Partials.Message, Partials.Reaction, Partials.Channel],
  });

  // The server's name and icon, kept current: the dashboard shows them as the workspace's.
  const joined = (guild: Guild) => onCommunityJoined(ctx, 'discord', guild.id, guild.name, { meta: { iconUrl: guild.iconURL({ extension: 'png', size: 128, forceStatic: true }) } });

  client.once(Events.ClientReady, async (c) => {
    logger.info({ user: c.user.tag, guilds: c.guilds.cache.size }, 'gateway ready');
    await platform.rest.put(Routes.applicationCommands(appId), { body: COMMANDS }).catch((err) => logger.error({ err: String(err) }, 'command registration failed'));
    for (const guild of c.guilds.cache.values()) await joined(guild);
  });

  client.on(Events.GuildCreate, (guild) => void joined(guild).catch((err) => logger.error({ err: String(err) }, 'guildCreate failed')));
  client.on(Events.GuildUpdate, (old, guild) => {
    if (old.name !== guild.name || old.icon !== guild.icon) void joined(guild).catch((err) => logger.error({ err: String(err) }, 'guildUpdate failed'));
  });
  client.on(Events.GuildDelete, (guild) => void onCommunityLeft(ctx, 'discord', guild.id).catch((err) => logger.error({ err: String(err) }, 'guildDelete failed')));

  client.on(Events.MessageCreate, async (msg) => {
    const pm = toPlatformMessage(msg, appId);
    if (!pm || !msg.guildId) return;
    try {
      const community = await serverCommunity(ctx, msg.guildId);
      if (community) await onMessage(ctx, community, pm);
    } catch (err) {
      logger.error({ err: String(err), messageId: msg.id }, 'intake failed');
    }
  });

  client.on(Events.MessageUpdate, (_old, msg: Message | PartialMessage) => {
    if (!msg.guildId || msg.partial) return;
    void syncStoredMessage(ctx, msg.guildId, msg.id, { content: msg.content });
  });
  client.on(Events.MessageDelete, (msg) => {
    if (msg.guildId) void syncStoredMessage(ctx, msg.guildId, msg.id, { deletedAt: ctx.clock.now() });
  });

  const reaction = (delta: 1 | -1) => async (r: { message: { id: string; guildId: string | null }; emoji: { name: string | null } }, user: { id: string; bot?: boolean | null }) => {
    if (user.bot || !r.message.guildId || !r.emoji.name) return;
    const community = await serverCommunity(ctx, r.message.guildId).catch(() => null);
    if (community) await onReaction(ctx, community.id, r.message.id, r.emoji.name, delta).catch(() => undefined);
  };
  client.on(Events.MessageReactionAdd, reaction(1));
  client.on(Events.MessageReactionRemove, reaction(-1));

  client.on(Events.InteractionCreate, (i) => void handleInteraction(ctx, i).catch((err) => logger.error({ err: String(err) }, 'interaction failed')));

  await client.login(token);
  return client;
}

/** Mirrors an edit or delete onto the stored message. Errors are logged: a rejection here would be unhandled and stop the bot. */
async function syncStoredMessage(ctx: Ctx, guildId: string, messageId: string, data: { content?: string; deletedAt?: Date }): Promise<void> {
  try {
    const community = await serverCommunity(ctx, guildId);
    if (!community) return;
    // An edit goes through the same rules as a new message (a seed phrase added in an edit is removed too).
    if (data.content !== undefined) await onMessageEdited(ctx, community, messageId, data.content);
    if (data.deletedAt) await ctx.db.communityMessage.updateMany({ where: { workspaceId: community.workspaceId, communityId: community.id, platformMessageId: messageId }, data: { deletedAt: data.deletedAt } });
  } catch (err) {
    logger.error({ err: String(err), messageId }, 'message sync failed');
  }
}

async function handleInteraction(ctx: Ctx, i: Interaction): Promise<void> {
  const guildId = i.guildId;
  if (!guildId) return;
  // Looked up after the reply is deferred: Discord wants an answer within 3 seconds.
  const community = () => serverCommunity(ctx, guildId);
  const cardAction = async (customId: string, fields?: Record<string, string>) => {
    const c = await community();
    return c ? handleCardAction(ctx, { communityId: c.id, userId: i.user.id, customId, fields }) : { message: 'This card no longer exists.' };
  };
  if (i.isChatInputCommand()) {
    await i.deferReply({ flags: MessageFlags.Ephemeral });
    const c = await community();
    if (!c) {
      await i.editReply('This server is not set up yet.');
      return;
    }
    const options: Record<string, string | number | undefined> = {};
    for (const o of i.options.data) options[o.name] = o.value as string | number | undefined;
    await i.editReply(await handleCommand(ctx, { communityId: c.id, userId: i.user.id, name: i.commandName, options }));
    return;
  }
  if (i.isButton()) {
    const parsed = parseCustomId(i.customId);
    const modal = parsed ? MODAL_ACTIONS[parsed.action] : undefined;
    if (parsed && modal) {
      const builder = new ModalBuilder().setCustomId(i.customId).setTitle(modal.title);
      const c = modal.inputs.some((input) => input.prefill) ? await community() : null;
      for (const input of modal.inputs) {
        const field = new TextInputBuilder().setCustomId(input.id).setLabel(input.label).setStyle(input.long ? TextInputStyle.Paragraph : TextInputStyle.Short).setRequired(!input.optional);
        if (input.prefill && c) {
          const value = await modalPrefill(ctx, c.workspaceId, parsed.cardId, input.prefill);
          if (value) field.setValue(value.slice(0, 4_000));
        }
        builder.addComponents(new ActionRowBuilder<TextInputBuilder>().addComponents(field));
      }
      await i.showModal(builder);
      return;
    }
    await i.deferReply({ flags: MessageFlags.Ephemeral });
    await i.editReply((await cardAction(i.customId)).message);
    return;
  }
  if (i.isModalSubmit()) {
    await i.deferReply({ flags: MessageFlags.Ephemeral });
    const fields: Record<string, string> = {};
    for (const row of i.components) {
      if (!('components' in row)) continue;
      for (const c of row.components) if ('customId' in c && 'value' in c) fields[c.customId] = String(c.value);
    }
    await i.editReply((await cardAction(i.customId, fields)).message);
  }
}
