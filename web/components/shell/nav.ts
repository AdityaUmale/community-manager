import type { IconName } from '@/components/ui/icon';
import { Bot, BookOpen, CircleUserRound, CreditCard, Globe2, Hash, Inbox, LayoutGrid, MessageSquareText, MessagesSquare, PlugZap, Settings, ShieldCheck, Users, type LucideIcon } from 'lucide-react';

/** The workspace pages, in sidebar order. `href` is relative to /w/[wsId]. */
export const NAV: { href: string; label: string; icon: LucideIcon; glyph: IconName; chord: string }[] = [
  { href: '', label: 'Overview', icon: LayoutGrid, glyph: 'overview', chord: 'g o' },
  { href: 'inbox', label: 'Inbox', icon: Inbox, glyph: 'inbox', chord: 'g i' },
  { href: 'feedback', label: 'Feedback', icon: MessagesSquare, glyph: 'feedback', chord: 'g f' },
  { href: 'answers', label: 'Answers', icon: MessageSquareText, glyph: 'answers', chord: 'g a' },
  { href: 'memories', label: 'Knowledge', icon: BookOpen, glyph: 'knowledge', chord: 'g k' },
  { href: 'settings', label: 'Settings', icon: Settings, glyph: 'settings', chord: 'g s' },
];

/** The sidebar's groups, split by full-width rules (Settings is pinned at the bottom). */
export const NAV_GROUPS: string[][] = [
  ['', 'inbox'],
  ['feedback', 'answers', 'memories'],
];

export interface SettingsPage {
  /** Relative to /w/[wsId]. */
  href: string;
  label: string;
  icon: LucideIcon;
  glyph: IconName;
  /** Members see only the team list; the rest is an admin's job. */
  adminOnly: boolean;
  /** The line under the page's title. */
  description: string;
  /** The section anchors of the old one-page Settings that now live on this page, so #channels and the like still land. */
  anchors: string[];
}

/** Inside Settings the sidebar lists these instead of NAV, in groups. */
export const SETTINGS_NAV: { group: string; pages: SettingsPage[] }[] = [
  {
    group: 'Workspace',
    pages: [
      { href: 'settings', label: 'Team', icon: Users, glyph: 'team', description: 'Who can open this dashboard, and who counts as your team in your communities.', adminOnly: false, anchors: ['people', 'team', 'team-roles'] },
      { href: 'settings/communities', label: 'Communities', icon: Globe2, glyph: 'globe', description: 'The Discord servers, Telegram groups and Slack workspaces the bot is in.', adminOnly: true, anchors: ['communities'] },
      { href: 'settings/channels', label: 'Channels', icon: Hash, glyph: 'hash', description: 'Where the bot reads, and where it may answer.', adminOnly: true, anchors: ['channels'] },
      { href: 'settings/billing', label: 'Billing', icon: CreditCard, glyph: 'crown', description: 'Your plan, this month’s answers, and your card.', adminOnly: false, anchors: ['billing', 'plan'] },
    ],
  },
  {
    group: 'Bot',
    pages: [
      { href: 'settings/bot', label: 'Bot profile', icon: CircleUserRound, glyph: 'person', description: 'The name and logo the bot uses in your Discord server.', adminOnly: true, anchors: ['bot'] },
      { href: 'settings/behaviour', label: 'Behaviour', icon: Bot, glyph: 'bot', description: 'What your community is about, and what the bot does on its own.', adminOnly: true, anchors: ['community-type', 'automation'] },
      { href: 'settings/trackers', label: 'Issue trackers', icon: PlugZap, glyph: 'plug', description: 'Where approved bug reports and requests are filed, and how the bot learns a fix is live.', adminOnly: true, anchors: ['trackers'] },
    ],
  },
  {
    group: 'Data',
    pages: [{ href: 'settings/data', label: 'Data & privacy', icon: ShieldCheck, glyph: 'shield', description: 'Your docs, how long the bot keeps what it reads, and deleting all of it.', adminOnly: true, anchors: ['docs', 'data'] }],
  },
];

export const SETTINGS_PAGES = SETTINGS_NAV.flatMap((g) => g.pages);
