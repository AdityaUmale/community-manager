import type { CommunityPlatform, CommunityRef, GuildPlatform, PlatformCapabilities, PlatformRegistry } from '../ports';

export const DISCORD_CAPABILITIES: PlatformCapabilities = {
  threads: true,
  history: 'remote',
  forms: 'modal',
  approvals: 'private_channel',
  botProfile: 'per_community',
  sendRecovery: 'nonce',
  maxChars: 2_000,
  channelRefs: true,
  label: 'Discord',
  replies: 'message',
};

/** The bot in one server of a client that serves every server. */
export function bindGuild(p: GuildPlatform, guildId: string): CommunityPlatform {
  return {
    botUserId: p.botUserId,
    capabilities: p.capabilities,
    getMessage: (channelId, messageId) => p.getMessage(guildId, channelId, messageId),
    getMember: (userId) => p.getMember(guildId, userId),
    getChannel: (channelId) => p.getChannel(guildId, channelId),
    listHistory: (channelId, opts) => p.listHistory(guildId, channelId, opts),
    listActiveThreads: (channelId) => p.listActiveThreads(guildId, channelId),
    listChannels: () => p.listGuildChannels(guildId),
    createPrivateChannel: (name) => p.createPrivateChannel(guildId, name),
    startThread: (channelId, messageId, name) => p.startThread(guildId, channelId, messageId, name),
    send: (req) => p.send(guildId, req),
    findRecentByNonce: (channelId, nonce) => p.findRecentByNonce(guildId, channelId, nonce),
    editMessage: (channelId, messageId, req) => p.editMessage(guildId, channelId, messageId, req),
    react: (channelId, messageId, emoji) => p.react(guildId, channelId, messageId, emoji),
    messageUrl: (channelId, messageId) => p.messageUrl(guildId, channelId, messageId),
    setBotProfile: (profile) => p.setBotProfile(guildId, profile),
    listRoles: () => p.listRoles(guildId),
  };
}

/** Makes the bot for one community of a platform. */
export type Binding = (community: CommunityRef) => CommunityPlatform;

/** A binding for a client that serves every server, as Discord's REST API does. */
export const guildBinding = (client: GuildPlatform): Binding => (community) => bindGuild(client, community.externalId);

/** A registry over one binding per platform this process runs. */
export function platformRegistry(bindings: Partial<Record<string, Binding>>): PlatformRegistry {
  return {
    for(community: CommunityRef): CommunityPlatform {
      const bind = bindings[community.platform];
      if (!bind) throw new Error(`No ${community.platform} client in this process`);
      return bind(community);
    },
  };
}

/** A registry over one client per platform, each serving every community on it. */
export function guildRegistry(clients: Partial<Record<string, GuildPlatform>>): PlatformRegistry {
  return platformRegistry(Object.fromEntries(Object.entries(clients).map(([platform, client]) => [platform, client && guildBinding(client)])));
}
