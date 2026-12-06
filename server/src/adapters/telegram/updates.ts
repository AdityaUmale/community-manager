import { brand } from '../../config/brand';
import { env } from '../../config/env';
import { logger } from '../../config/logger';
import { handleCardAction, MODAL_ACTIONS, modalPrefill, parseCustomId } from '../../core/actions';
import { onReaction } from '../../core/answer';
import { COMMANDS, handleCommand } from '../../core/commands';
import { communityByExternal, managerRule, refreshAdmins, updateCommunityMeta } from '../../core/community';
import type { Ctx } from '../../core/context';
import { onMessage, onMessageEdited } from '../../core/intake';
import { confirmLinkCode, linkAccount, liveLinkCode, matchChoices, useLinkCode } from '../../core/linking';
import { FORM_PROMPT, queueOutbound } from '../../core/outbox';
import { claimIfUnowned, membership } from '../../core/team';
import { changeCommunityId, CommunityTakenError, getWorkspace, memberRoles, onCommunityJoined, onCommunityLeft, settingsOf, updateSettings } from '../../core/workspace';
import { setupLeft, setupNotice } from '../../core/setup';
import type { Community } from '../../generated/prisma/client';
import type { TelegramApi, TgCallbackQuery, TgChatMemberUpdated, TgMessage, TgMessageReaction, TgUpdate } from './api';
import { channelKey, messageKey, migrateChannelKey } from './ids';
import { displayName, toPlatformMessage, topicOf } from './normalize';
import { memberFromTelegram, telegramMeta } from './platform';
import { renderText } from './render';

/**
 * Everything Telegram sends the bot, routed to core. The poller (poller.ts) calls this once per
 * update; Telegram redelivers an update until the next poll moves past it, so every path here is
 * safe to run twice.
 *
 * Replies here (setup steps, command answers, button results) answer one person's own action,
 * like Discord's ephemeral interaction replies. Posts to the community go through the outbox.
 */

const PLATFORM = 'telegram';
const plain = (text: string) => renderText(text, { allowedUserIds: [], names: new Map() });

/** A private message to one person. Failures are logged: they may have blocked the bot. */
async function tell(tg: TelegramApi, chatId: number | string, text: string, extra: Record<string, unknown> = {}): Promise<void> {
  await tg.sendMessage({ chat_id: chatId, text: plain(text), ...extra }).catch((err) => logger.warn({ err: String(err) }, 'telegram reply failed'));
}

/**
 * A reply only the sender sees: an ephemeral message in the group (Bot API 10.2), or else a
 * message in their private chat with the bot. Delivery of ephemeral messages isn't guaranteed.
 */
async function whisper(tg: TelegramApi, msg: TgMessage, text: string): Promise<void> {
  const to = msg.from?.id;
  if (!to) return;
  try {
    await tg.sendMessage({
      chat_id: msg.chat.id,
      ...(topicOf(msg) ? { message_thread_id: topicOf(msg) } : {}),
      text: plain(text),
      ephemeral_message_parameters: { receiver_user_id: to },
      ...(msg.ephemeral_message_id ? { reply_parameters: { ephemeral_message_id: msg.ephemeral_message_id } } : {}),
    });
  } catch {
    await tell(tg, to, text);
  }
}

export async function handleUpdate(ctx: Ctx, tg: TelegramApi, update: TgUpdate): Promise<void> {
  if (update.message) return update.message.chat.type === 'private' ? onPrivateMessage(ctx, tg, update.message) : onGroupMessage(ctx, tg, update.message);
  if (update.edited_message) return onEdit(ctx, tg, update.edited_message);
  if (update.callback_query) return onCallback(ctx, tg, update.callback_query);
  if (update.my_chat_member) return onBotMembership(ctx, tg, update.my_chat_member);
  if (update.chat_member) return onMemberChange(ctx, update.chat_member);
  if (update.message_reaction) return onReactionUpdate(ctx, update.message_reaction);
}

async function bot(tg: TelegramApi): Promise<{ id: string; username: string }> {
  return { id: tg.botUserId, username: await tg.username() };
}

/** "/cm_remember@MyBot some fact" → { name: 'cm_remember', rest: 'some fact' }, or null when it's another bot's command. */
function parseCommand(text: string, username: string): { name: string; rest: string } | null {
  const m = text.match(/^\/([A-Za-z0-9_]+)(?:@([A-Za-z0-9_]+))?(?:\s+([\s\S]*))?$/);
  if (!m) return null;
  if (m[2] && m[2].toLowerCase() !== username.toLowerCase()) return null;
  return { name: m[1].toLowerCase(), rest: (m[3] ?? '').trim() };
}

// ─── Groups ─────────────────────────────────────────────────────

async function telegramCommunity(ctx: Ctx, chatId: number | string): Promise<Community | null> {
  return communityByExternal(ctx, PLATFORM, String(chatId));
}

async function onGroupMessage(ctx: Ctx, tg: TelegramApi, msg: TgMessage): Promise<void> {
  if (msg.migrate_to_chat_id) return migrateGroup(ctx, msg.chat.id, msg.migrate_to_chat_id);
  if (msg.migrate_from_chat_id) return migrateGroup(ctx, msg.migrate_from_chat_id, msg.chat.id);
  const me = await bot(tg);
  const community = await telegramCommunity(ctx, msg.chat.id);
  if (community) await learnPlace(ctx, community, msg);

  const command = msg.text?.startsWith('/') ? parseCommand(msg.text, me.username) : null;
  if (command?.name === 'start') return command.rest ? connectGroup(ctx, tg, msg, command.rest) : undefined;
  if (command?.name.startsWith(`${brand.commandPrefix}_`)) {
    if (!community || community.status !== 'active') return whisper(tg, msg, 'This group is not set up yet. Add it from the dashboard first.');
    return whisper(tg, msg, await runCommand(ctx, community, msg, command));
  }
  if (!community || community.status !== 'active') return;
  const pm = toPlatformMessage(msg, me);
  if (pm) await onMessage(ctx, community, pm);
}

async function runCommand(ctx: Ctx, community: Community, msg: TgMessage, command: { name: string; rest: string }): Promise<string> {
  const name = command.name.replace(/_/g, '-');
  const spec = COMMANDS.find((c) => c.name === name);
  if (!spec) return 'Unknown command.';
  const options: Record<string, string | number | undefined> = {};
  const option = spec.options[0];
  if (option) options[option.name] = option.type === 4 ? Number(command.rest.replace(/^#/, '')) : command.rest;
  return handleCommand(ctx, { communityId: community.id, userId: String(msg.from?.id ?? ''), name, options });
}

/** Forum topic names and the group's title, as the bot sees them: the Bot API can't list topics. */
async function learnPlace(ctx: Ctx, community: Community, msg: TgMessage): Promise<void> {
  const meta = telegramMeta(community.meta);
  const topic = topicOf(msg);
  const named = msg.forum_topic_created?.name ?? msg.forum_topic_edited?.name ?? msg.reply_to_message?.forum_topic_created?.name;
  if (topic && named && meta.topics?.[String(topic)] !== named) {
    await updateCommunityMeta(ctx, community.id, { topics: { ...meta.topics, [String(topic)]: named }, isForum: true });
  }
  if (msg.new_chat_title) await ctx.db.community.update({ where: { id: community.id }, data: { name: msg.new_chat_title } });
}

/** Telegram upgraded the group to a supergroup, which gives it a new id. */
async function migrateGroup(ctx: Ctx, from: number, to: number): Promise<void> {
  const community = await telegramCommunity(ctx, from);
  if (!community) return;
  await changeCommunityId(ctx, community, String(to), (channelId) => migrateChannelKey(channelId, String(from), String(to)));
  logger.info({ communityId: community.id }, 'telegram group moved to a supergroup');
}

/**
 * Step 5 of the setup flow: the bot was added with `?startgroup=<code>`, so Telegram posts
 * "/start <code>" in the group from the person who added it. Only the person who confirmed the
 * code in their private chat may use it, and only in a group they manage.
 */
async function connectGroup(ctx: Ctx, tg: TelegramApi, msg: TgMessage, code: string): Promise<void> {
  const from = msg.from;
  if (!from) return;
  const link = await liveLinkCode(ctx, code, PLATFORM);
  if (!link || link.kind !== 'group') return whisper(tg, msg, 'This setup link has expired or was already used. Start again from the dashboard.');
  if (!link.confirmedAt || link.platformUserId !== String(from.id)) {
    return whisper(tg, msg, `First tap "Open the bot" in the dashboard and confirm in your private chat with me. Then add me to the group again.`);
  }
  const member = await tg.getChatMember(msg.chat.id, from.id);
  const info = member ? memberFromTelegram(member) : null;
  if (!info?.canManageGuild) return whisper(tg, msg, "Only the group's owner, or an admin who can add admins, can connect it.");

  const title = msg.chat.title ?? 'Telegram group';
  const me = await tg.getMe();
  const botMember = await tg.getChatMember(msg.chat.id, me.id);
  const meta = { founderId: String(from.id), username: msg.chat.username ?? null, isForum: Boolean(msg.chat.is_forum), readsAll: Boolean(me.can_read_all_group_messages) || botMember?.status === 'administrator' };
  let ws;
  try {
    ws = await onCommunityJoined(ctx, PLATFORM, String(msg.chat.id), title, { workspaceId: link.workspaceId, approvalChannelId: String(from.id), meta });
  } catch (err) {
    if (err instanceof CommunityTakenError) return whisper(tg, msg, 'This group is already connected to another workspace. Remove it there first.');
    throw err;
  }
  const community = await telegramCommunity(ctx, msg.chat.id);
  if (!community || !(await useLinkCode(ctx, code, community.id))) return;
  // Whoever sets a workspace up is its first admin; one that already has a team keeps it.
  const onTeam = link.userId ? Boolean((await claimIfUnowned(ctx, ws.id, link.userId)) ?? (await membership(ctx, ws.id, link.userId))) : false;
  // The bot reads and answers in the group (its General topic, in a forum) from the start; topics are picked in the dashboard.
  const main = channelKey(msg.chat.id);
  const settings = settingsOf(ws);
  await updateSettings(ctx, ws.id, { readChannelIds: [...new Set([...settings.readChannelIds, main])], answerChannelIds: [...new Set([...settings.answerChannelIds, main])] });
  await refreshAdmins(ctx, community).catch((err) => logger.warn({ err: String(err) }, 'telegram admin refresh failed'));
  const caveat = meta.readsAll ? '' : '\n\nI can only see messages that mention me. To let me read the group, make me an admin, or turn off privacy mode in BotFather and add me again.';
  // Said plainly while setup isn't finished: a connected bot that stays quiet looks broken.
  const left = await setupLeft(ctx, ws.id);
  const state = left.length ? setupNotice(left, ws.id) : `I answer questions there from your docs. Your dashboard: ${env.APP_URL}/w/${ws.id}`;
  // Someone who isn't on the workspace's team can't open its dashboard: they need an invite from its admins.
  const next = onTeam ? state : `This group belongs to a workspace whose dashboard team you're not on. Ask one of its admins for an invite.`;
  await tell(tg, from.id, `Connected to ${title}. Cards that need your OK come here. ${next}${caveat}`);
}

async function onEdit(ctx: Ctx, tg: TelegramApi, msg: TgMessage): Promise<void> {
  if (msg.chat.type === 'private') return;
  const community = await telegramCommunity(ctx, msg.chat.id);
  const pm = community ? toPlatformMessage(msg, await bot(tg)) : null;
  if (!community || !pm) return;
  await onMessageEdited(ctx, community, pm.id, pm.content);
}

/** The bot was added to, promoted in, or removed from a group. */
async function onBotMembership(ctx: Ctx, tg: TelegramApi, u: TgChatMemberUpdated): Promise<void> {
  if (u.chat.type === 'private' || u.chat.type === 'channel') return;
  const community = await telegramCommunity(ctx, u.chat.id);
  if (!community) return; // Groups only join through a setup code.
  const status = u.new_chat_member.status;
  if (status === 'left' || status === 'kicked') return onCommunityLeft(ctx, PLATFORM, String(u.chat.id));
  const me = await tg.getMe();
  const readsAll = Boolean(me.can_read_all_group_messages) || status === 'administrator';
  // Added back within the grace period: the same group, so it returns to its workspace.
  if (community.status === 'removed') await onCommunityJoined(ctx, PLATFORM, String(u.chat.id), u.chat.title ?? community.name);
  await updateCommunityMeta(ctx, community.id, { readsAll });
}

/** Someone became or stopped being an admin: refresh who can open the group in the dashboard. */
async function onMemberChange(ctx: Ctx, u: TgChatMemberUpdated): Promise<void> {
  const community = await telegramCommunity(ctx, u.chat.id);
  if (!community || community.status !== 'active') return;
  const was = ['creator', 'administrator'].includes(u.old_chat_member.status);
  const is = ['creator', 'administrator'].includes(u.new_chat_member.status);
  if (was || is) await refreshAdmins(ctx, community).catch(() => undefined);
}

const emojis = (list: TgMessageReaction['new_reaction']) => new Set(list.filter((r) => r.type === 'emoji' && r.emoji).map((r) => r.emoji as string));

async function onReactionUpdate(ctx: Ctx, r: TgMessageReaction): Promise<void> {
  const community = await telegramCommunity(ctx, r.chat.id);
  if (!community || community.status !== 'active' || !r.user || r.user.is_bot) return;
  const before = emojis(r.old_reaction);
  const after = emojis(r.new_reaction);
  const id = messageKey(r.chat.id, r.message_id);
  for (const e of after) if (!before.has(e)) await onReaction(ctx, community.id, id, e, 1);
  for (const e of before) if (!after.has(e)) await onReaction(ctx, community.id, id, e, -1);
}

// ─── The founder's private chat ─────────────────────────────────

/** The groups whose approval cards come to this private chat. */
async function foundedHere(ctx: Ctx, chatId: number): Promise<Community[]> {
  return ctx.db.community.findMany({ where: { platform: PLATFORM, approvalChannelId: String(chatId), status: 'active' }, orderBy: { createdAt: 'asc' } });
}

const HELP = `Hi! I'm the ${brand.productName} bot. I answer a community's questions from the team's docs and pass bug reports to the team. To add me to your group, start from the dashboard: ${env.APP_URL}`;

async function onPrivateMessage(ctx: Ctx, tg: TelegramApi, msg: TgMessage): Promise<void> {
  const from = msg.from;
  if (!from || from.is_bot) return;
  const me = await bot(tg);
  const command = msg.text?.startsWith('/') ? parseCommand(msg.text, me.username) : null;
  if (command?.name === 'start') return command.rest ? askToConfirm(ctx, tg, msg, command.rest) : tell(tg, msg.chat.id, HELP);

  // A reply to a form prompt fills in that card's form; it never becomes a team fact.
  const replyTo = msg.reply_to_message;
  if (replyTo && String(replyTo.from?.id) === me.id) {
    const prompt = await ctx.db.outboundMessage.findFirst({ where: { purpose: FORM_PROMPT, platformMessageId: messageKey(msg.chat.id, replyTo.message_id) } });
    if (prompt) return submitForm(ctx, tg, msg, prompt.idempotencyKey, prompt.communityId);
  }

  const groups = await foundedHere(ctx, msg.chat.id);
  if (!groups.length) return tell(tg, msg.chat.id, HELP);
  if (groups.length > 1) {
    return tell(tg, msg.chat.id, "You've connected more than one group, so I can't tell which one this is for. Use the command in the group, or add facts on the Knowledge page in the dashboard.");
  }
  const community = groups[0];
  if (command?.name.startsWith(`${brand.commandPrefix}_`)) return tell(tg, msg.chat.id, await runCommand(ctx, community, msg, command));
  if (command) return tell(tg, msg.chat.id, 'Unknown command.');
  // Anything else the founder writes here is a chat with the bot, as in Discord's approval channel (core/teamChat.ts).
  const pm = toPlatformMessage(msg, me);
  if (pm) await onMessage(ctx, community, pm);
}

/**
 * Step 3 of setup, or Sign in with Telegram. Nothing happens until the person taps the number
 * the dashboard shows them: someone who was sent the link by another person doesn't have it.
 */
async function askToConfirm(ctx: Ctx, tg: TelegramApi, msg: TgMessage, code: string): Promise<void> {
  const link = await liveLinkCode(ctx, code, PLATFORM);
  if (!link) return tell(tg, msg.chat.id, 'This link has expired or was already used. Start again from the dashboard.');
  const buttons = { reply_markup: { inline_keyboard: [matchChoices(link.matchCode).map((n) => ({ text: String(n), callback_data: `lc:${code}:${n}` }))] } };
  const warning = 'If someone sent you this link, stop here: tapping the number gives them access.';
  if (link.kind === 'login') {
    return tell(tg, msg.chat.id, `This signs a browser in to the ${brand.productName} dashboard as you. To confirm, tap the number your dashboard shows. ${warning}`, buttons);
  }
  const user = link.userId ? await ctx.db.user.findUnique({ where: { id: link.userId } }) : null;
  return tell(
    tg,
    msg.chat.id,
    `This links your Telegram account to the dashboard account of ${user?.name ?? 'the person who started setup'}, which can then manage every group you connect with this bot. To confirm, tap the number your dashboard shows. ${warning}`,
    buttons,
  );
}

async function confirmLink(ctx: Ctx, tg: TelegramApi, q: TgCallbackQuery, data: string): Promise<void> {
  const [code, picked] = data.split(':');
  const link = await liveLinkCode(ctx, code, PLATFORM);
  if (!link || !(await confirmLinkCode(ctx, code, PLATFORM, String(q.from.id), displayName(q.from), Number(picked)))) {
    await tg.answerCallbackQuery(q.id, "That didn't match. Start again from the dashboard.");
    if (q.message) await tg.editMessageText({ chat_id: q.message.chat.id, message_id: q.message.message_id, text: plain('This link no longer works. Start again from the dashboard.'), reply_markup: { inline_keyboard: [] } }).catch(() => undefined);
    return;
  }
  if (link.kind === 'group' && link.userId) {
    const owner = await linkAccount(ctx, link.userId, PLATFORM, String(q.from.id));
    if (owner !== link.userId) logger.info('telegram account already linked to another dashboard user');
  }
  await tg.answerCallbackQuery(q.id, 'Confirmed.');
  const next = link.kind === 'login' ? "You're signed in. Go back to the dashboard tab." : 'Linked. Now go back to the dashboard and tap "Add to your group".';
  if (q.message) await tg.editMessageText({ chat_id: q.message.chat.id, message_id: q.message.message_id, text: plain(next), reply_markup: { inline_keyboard: [] } }).catch(() => undefined);
}

/** A card button in the founder's private chat. */
async function onCallback(ctx: Ctx, tg: TelegramApi, q: TgCallbackQuery): Promise<void> {
  const data = q.data ?? '';
  if (data.startsWith('lc:')) return confirmLink(ctx, tg, q, data.slice(3));
  const parsed = parseCustomId(data);
  const card = parsed ? await ctx.db.approvalCard.findUnique({ where: { id: parsed.cardId } }) : null;
  const chatId = q.message?.chat.id;
  const community = card && chatId ? (await foundedHere(ctx, chatId)).find((c) => c.workspaceId === card.workspaceId) : undefined;
  if (!parsed || !card || !community || !chatId) return tg.answerCallbackQuery(q.id, 'This card no longer exists.');

  const form = MODAL_ACTIONS[parsed.action];
  if (form) {
    // Only someone who may act on the card sees its draft text.
    const roles = await memberRoles(ctx, await getWorkspace(ctx, card.workspaceId), community, String(q.from.id));
    if (!roles.manager) return tg.answerCallbackQuery(q.id, managerRule(PLATFORM));
    const prefill = (await Promise.all(form.inputs.filter((i) => i.prefill).map((i) => modalPrefill(ctx, card.workspaceId, card.id, i.prefill!)))).filter(Boolean);
    const how =
      form.inputs.length > 1
        ? `Reply to this message: ${form.inputs[0].label.toLowerCase()} on the first line, then ${form.inputs[1].label.toLowerCase()} on the lines after it.`
        : `Reply to this message with ${form.inputs[0].label.charAt(0).toLowerCase()}${form.inputs[0].label.slice(1)}${form.inputs[0].optional ? ', or with - to leave it empty' : ''}.`;
    await queueOutbound(ctx, {
      workspaceId: card.workspaceId,
      communityId: community.id,
      key: `prompt:${card.id}:${parsed.action}:${q.id}`,
      purpose: FORM_PROMPT,
      channelId: String(chatId),
      content: `**${form.title}**\n${how}${prefill.length ? `\n\nNow:\n> ${prefill.join('\n').replace(/\n/g, '\n> ')}` : ''}`,
    });
    return tg.answerCallbackQuery(q.id, 'Reply to my next message.');
  }
  const result = await handleCardAction(ctx, { communityId: community.id, userId: String(q.from.id), customId: data });
  await tg.answerCallbackQuery(q.id, result.message);
}

/** The founder replied to a form prompt: run the card action with their text as its fields. */
async function submitForm(ctx: Ctx, tg: TelegramApi, msg: TgMessage, key: string, communityId: string): Promise<void> {
  const [, cardId, action] = key.split(':');
  const form = MODAL_ACTIONS[action];
  const text = (msg.text ?? '').trim();
  if (!form || !text) return tell(tg, msg.chat.id, 'Reply with text, please.');
  const fields: Record<string, string> = {};
  // Telegram can't send an empty reply, so "-" leaves a single optional field empty (a decline without a reason).
  if (form.inputs.length > 1) {
    const [first, ...rest] = text.split('\n');
    fields[form.inputs[0].id] = first.trim();
    fields[form.inputs[1].id] = rest.join('\n').trim();
  } else fields[form.inputs[0].id] = text === '-' && form.inputs[0].optional ? '' : text;
  const result = await handleCardAction(ctx, { communityId, userId: String(msg.from?.id ?? ''), customId: `${cardId}:${action}`, fields });
  await tell(tg, msg.chat.id, result.url ? `${result.message} ${result.url}` : result.message);
}
