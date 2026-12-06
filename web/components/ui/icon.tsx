import type { CSSProperties } from 'react';
import { cn } from '@/lib/utils';

/**
 * The solid icon set, after the Kargul calendar design (its icons, MIT) with Phosphor's fill
 * weight (MIT) for the ones it doesn't have. Files and licenses: web/public/icons.
 */
const FILES = {
  // Kargul calendar design
  overview: 'nav-dashboard',
  knowledge: 'nav-documents',
  person: 'nav-personal',
  analytics: 'nav-analytics',
  settings: 'settings',
  search: 'search',
  help: 'help',
  bell: 'bell',
  moon: 'moon',
  filter: 'filter',
  more: 'more',
  'arrow-left': 'arrow-left',
  // The design's arrow-right file points left too (it's flipped where used), so it's drawn flipped.
  'arrow-right': 'arrow-left',
  switcher: 'workspace-switcher',
  time: 'nav-time-tracking',
  calendar: 'nav-calendar',
  // Phosphor, fill weight
  inbox: 'ph-tray',
  feedback: 'ph-chats',
  answers: 'ph-chat-centered-text',
  setup: 'ph-list-checks',
  check: 'ph-check-circle',
  globe: 'ph-globe-simple',
  team: 'ph-users-three',
  hash: 'ph-hash',
  bot: 'ph-robot',
  plug: 'ph-plugs-connected',
  unplug: 'ph-plugs',
  shield: 'ph-shield-check',
  bug: 'ph-bug',
  idea: 'ph-lightbulb',
  command: 'ph-command',
  keyboard: 'ph-keyboard',
  'sign-out': 'ph-sign-out',
  sun: 'ph-sun',
  monitor: 'ph-monitor',
  sidebar: 'ph-sidebar-simple',
  edit: 'ph-pencil-simple',
  trash: 'ph-trash',
  external: 'ph-arrow-square-out',
  refresh: 'ph-arrow-clockwise',
  star: 'ph-star',
  crown: 'ph-crown',
  'user-minus': 'ph-user-minus',
  link: 'ph-link',
  'x-circle': 'ph-x-circle',
  period: 'ph-calendar-blank',
  megaphone: 'ph-megaphone',
  merge: 'ph-git-merge',
  question: 'ph-seal-question',
  book: 'ph-book-open-text',
  clock: 'ph-clock',
  warning: 'ph-warning',
  doc: 'ph-file-text',
  account: 'ph-user-circle',
  plus: 'ph-plus',
  'add-doc': 'ph-file-plus',
  rocket: 'ph-rocket-launch',
  'thumbs-down': 'ph-thumbs-down',
  trend: 'ph-trend-up',
  updown: 'ph-caret-up-down',
  grid: 'ph-squares-four',
  rows: 'ph-rows',
} as const;

export type IconName = keyof typeof FILES;

/**
 * A one-color icon drawn as a CSS mask, so it takes `currentColor` (the gray icon color unless a
 * class says otherwise) and follows the theme. Decorative: the control around it carries the name.
 */
export function Icon({ name, size = 14, className, style }: { name: IconName; size?: number; className?: string; style?: CSSProperties }) {
  const url = `url(/icons/${FILES[name]}.svg)`;
  return (
    <span
      aria-hidden
      data-icon
      // Our cn() joins classes without merging them, so the gray only applies when no color is given.
      className={cn('inline-block shrink-0 bg-current', !/(^|\s)text-/.test(className ?? '') && 'text-fg-4', name === 'arrow-right' && '-scale-x-100', className)}
      style={{ width: size, height: size, maskImage: url, WebkitMaskImage: url, maskSize: '100% 100%', WebkitMaskSize: '100% 100%', maskRepeat: 'no-repeat', WebkitMaskRepeat: 'no-repeat', ...style }}
    />
  );
}

