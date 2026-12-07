/** Every user-visible brand string in the dashboard lives here. */
export const brand = {
  productName: 'Folktender',
  tagline: 'Answers your Discord, Telegram or Slack community from your docs and files feedback as issues.',
  /** Matches approvalChannelName in server/src/config/brand.ts. */
  approvalChannel: '#cm-approvals',
  contactEmail: 'aditya.umale17@gmail.com',
  /** The public repository. The AGPL asks a hosted copy to offer its source; keep this pointing at yours. */
  sourceUrl: 'https://github.com/AdityaUmale/folktender',
  /** The Folktender community on Discord, linked from the landing nav and footer. */
  communityUrl: 'https://discord.gg/CNPdkP3EjK',
} as const;

/** Where approval cards go on each platform, for sentences like "the same cards are in …". */
export function approvalPlace(platform: string): string {
  if (platform === 'telegram') return 'your private chat with the bot in Telegram';
  return `${brand.approvalChannel} in ${platformName(platform)}`;
}

/** A sign-in method's name: Google, or one of the chat platforms. */
export function signInName(provider: string): string {
  return provider === 'google' ? 'Google' : platformName(provider);
}

export function platformName(platform: string): string {
  switch (platform) {
    case 'telegram':
      return 'Telegram';
    case 'slack':
      return 'Slack';
    default:
      return 'Discord';
  }
}
