import type { CommunityType } from './types';

/** The setup question's options, in the order they're shown (docs/communities-plan.md § 3). */
export const COMMUNITY_TYPE_OPTIONS: { type: CommunityType; label: string; hint: string }[] = [
  { type: 'software', label: 'A software product', hint: 'An app, devtool, AI tool or SaaS. Bug reports and feature requests, filed to your issue tracker.' },
  { type: 'game', label: 'A game', hint: 'Your studio’s game. Crash reports and suggestions; “done” is a patch.' },
  { type: 'course', label: 'A course or coaching program', hint: 'Cohorts, coaching, exam prep. Replays, call times, access; requests for sessions and fixes to lessons.' },
  { type: 'creator', label: 'A creator or membership', hint: 'Your fans or paid members. Perks, schedule, access; content requests.' },
  { type: 'web3', label: 'A web3 project', hint: 'A protocol or app. Official links only, no price talk, and the bot never asks for a seed phrase.' },
  { type: 'club', label: 'A club or organization', hint: 'A professional network, alumni group, hobby club or nonprofit. Rules, events; requests to the organizers.' },
];

export function communityTypeLabel(type: CommunityType): string {
  return COMMUNITY_TYPE_OPTIONS.find((o) => o.type === type)?.label ?? 'A software product';
}

/** What a `bug` item is called: courses, creators and clubs have problems, not bugs. */
export function problemLabel(type: CommunityType | undefined, plural = false): string {
  const word = type === 'course' || type === 'creator' || type === 'club' ? 'problem' : 'bug';
  return plural ? `${word}s` : word;
}

/** "Bug", "Problem" or "Request": what an item is called in this community. */
export function kindLabel(kind: 'bug' | 'request', type: CommunityType | undefined): string {
  if (kind === 'request') return 'Request';
  return problemLabel(type) === 'problem' ? 'Problem' : 'Bug';
}

/** Software, games and web3 ship releases; the others get things done. */
export function ships(type: CommunityType | undefined): boolean {
  return type === undefined || type === 'software' || type === 'game' || type === 'web3';
}
