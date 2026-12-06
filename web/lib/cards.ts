import { BookCheck, Bug, CircleHelp, GitMerge, Lightbulb, Megaphone, Radio, ScrollText, type LucideIcon } from 'lucide-react';
import type { ButtonVariant } from '@/components/ui/button';
import type { InboxCard } from './types';
import { actionOf } from './actions';

/** Inbox tabs: cards that need the same kind of decision sit together. */
export const CARD_GROUPS: { id: string; label: string; kinds: string[]; icon: LucideIcon }[] = [
  { id: 'feedback', label: 'Bugs and requests', kinds: ['new_feedback'], icon: Bug },
  { id: 'duplicates', label: 'Duplicates', kinds: ['merge_suggestion'], icon: GitMerge },
  { id: 'questions', label: 'Questions', kinds: ['escalation'], icon: CircleHelp },
  { id: 'shipped', label: '“It shipped” replies', kinds: ['shipped_reply', 'live_check', 'done_suggestion'], icon: Megaphone },
  { id: 'facts', label: 'Facts to check', kinds: ['memory_conflict', 'memory_review'], icon: BookCheck },
  { id: 'notices', label: 'Notices', kinds: ['plan_notice', 'budget_notice', 'setup_notice'], icon: Radio },
];

/** Cards that only tell the team something; they stay until dismissed. */
export const NOTICE_KINDS = new Set(['plan_notice', 'budget_notice', 'setup_notice']);

export const KIND_LABELS: Record<string, string> = {
  new_feedback: 'Bug or request',
  escalation: 'Question',
  merge_suggestion: 'Possible duplicate',
  shipped_reply: '“It shipped” reply',
  memory_conflict: 'Check a fact',
  memory_review: 'Check a fact',
  live_check: 'Is it live?',
  done_suggestion: 'Is it done?',
  import_summary: 'History import',
  budget_notice: 'Spending limit',
  plan_notice: 'Your plan',
  setup_notice: 'Setup',
};

export function groupOf(kind: string): string {
  return CARD_GROUPS.find((g) => g.kinds.includes(kind))?.id ?? 'other';
}

export function kindIcon(kind: string): LucideIcon {
  if (kind === 'import_summary') return ScrollText;
  return CARD_GROUPS.find((g) => g.kinds.includes(kind))?.icon ?? ScrollText;
}

/** Actions that can be undone, or only defer; they get single keys and never look primary. */
export const SOFT_ACTIONS = new Set(['skip', 'dismiss', 'later', 'discard', 'not_this']);

export function buttonVariant(button: InboxCard['buttons'][number]): ButtonVariant {
  if (SOFT_ACTIONS.has(actionOf(button.customId))) return 'ghost';
  if (button.style === 'primary' || button.style === 'success') return 'default';
  if (button.style === 'danger') return 'danger-ghost';
  return 'outline';
}

/** Cards that ask the founder to pick between equal options: no default, so ⌘Enter never picks one for them. */
export const CHOICE_KINDS = new Set(['memory_conflict', 'merge_suggestion']);

/** The decision ⌘Enter runs: the card's primary button. */
export function primaryButton(card: InboxCard) {
  if (CHOICE_KINDS.has(card.kind)) return undefined;
  return card.buttons.find((b) => !b.url && buttonVariant(b) === 'default');
}

/** How a button looks on this card: on a choice card every option is equal. */
export function cardButtonVariant(card: InboxCard, button: InboxCard['buttons'][number]): ButtonVariant {
  const variant = buttonVariant(button);
  return CHOICE_KINDS.has(card.kind) && variant === 'default' ? 'outline' : variant;
}

/** The decision S runs: Skip or Ignore. */
export function softButton(card: InboxCard) {
  return card.buttons.find((b) => !b.url && ['skip', 'dismiss'].includes(actionOf(b.customId)));
}

/** Relative age for lists: "now", "5m", "3h", "2d", then a date. */
export function age(value: string, now = Date.now()): string {
  const minutes = Math.floor((now - new Date(value).getTime()) / 60_000);
  if (minutes < 1) return 'now';
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d`;
  return new Date(value).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

export interface Quote {
  text: string;
  author: string | null;
  url: string | null;
  /** "Discord", "Telegram" or "Slack", from an "open in …" link. */
  platform: string | null;
}

export interface CardPresentation {
  title: string;
  /** The kind's icon; a feature request gets a lightbulb rather than the bug. */
  icon: LucideIcon;
  /** "Bug" or "Request" on a new report, from its title. */
  label: string;
  /** The feedback item number, from titles like "#12 🐞 Bug: …". */
  number: number | null;
  /** The community's own words: the hero of the card. */
  quotes: Quote[];
  /** Text that isn't a quote and doesn't repeat one. */
  summary: string;
  /** "…and 3 more" after the quotes. */
  moreQuotes: string | null;
  fields: { name: string; value: string }[];
  reporters: number | null;
  /** One line for the list: who asked, or how many reported it. */
  meta: string;
}

const LINK = /\[([^\]]+)\]\((https?:\/\/[^)]+)\)/;
/** "… Change plan: https://…/settings/billing" at the end of a billing notice. */
const BILLING_LINK = /\s*(?:[^.:\n]*:\s*)?https?:\/\/\S+\/settings\/billing\s*$/;
const same = (a: string, b: string) => a.replace(/\s+/g, ' ').trim().toLowerCase() === b.replace(/\s+/g, ' ').trim().toLowerCase();

/** Discord, Telegram or Slack, from a message link. */
export function platformOfUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  if (/discord(app)?\.com/.test(url)) return 'Discord';
  if (/t\.me\//.test(url)) return 'Telegram';
  if (/slack\.com/.test(url)) return 'Slack';
  return null;
}

/** A trailing " · [message](url)" or " · [open in Discord](url)" on a quoted line. */
const SOURCE_SUFFIX = /\s*·\s*\[(?:message|open in \w+|link)\]\((https?:\/\/[^)\s]+)\)\s*$/i;

/** "ben · [open in Discord](url)" or "— cy · [link](url)" → who and where. */
function attribution(text: string): Pick<Quote, 'author' | 'url' | 'platform'> {
  const clean = text.replace(/^—\s*/, '');
  const link = clean.match(LINK);
  const author = clean.split(' · ')[0].replace(LINK, '').trim() || null;
  const platform = link?.[1].match(/open in (\w+)/i)?.[1] ?? platformOfUrl(link?.[2]);
  return { author, url: link?.[2] ?? null, platform };
}

/**
 * Cards are written for chat (Discord markdown), so the dashboard reads them back into parts:
 * the quoted messages become the evidence, and nothing is shown twice.
 */
/**
 * A long question split for its card: the first sentence as the heading, the rest as body text.
 * The bot quotes a message on one line, so a list the asker typed ("- one - two") arrives run
 * together; when the rest has two or more such items, each goes back on its own line.
 */
export function splitQuestion(text: string, max = 140): { head: string; rest: string } {
  if (text.length <= max) return { head: text, rest: '' };
  const end = /[.?!:](?=\s)/g;
  let cut = -1;
  for (let match = end.exec(text); match && match.index < max; match = end.exec(text)) {
    if (match.index >= 20) {
      cut = match.index + 1;
      break;
    }
  }
  // No sentence ends early enough: cut at a space, and mark both sides of the cut.
  const midSentence = cut === -1;
  if (midSentence) cut = text.lastIndexOf(' ', max);
  if (cut <= 0) return { head: text, rest: '' };
  let rest = text.slice(cut).trim();
  if ((rest.match(/(?:^|\s)-\s+\S/g) ?? []).length >= 2) rest = rest.replace(/\s+-\s+(?=\S)/g, '\n- ');
  const head = text.slice(0, cut).trim();
  return midSentence ? { head: `${head}…`, rest: `…${rest}` } : { head, rest };
}

export function presentCard(card: InboxCard): CardPresentation {
  const view = card.view;
  const quotes: Quote[] = [];
  const rest: string[] = [];
  let moreQuotes: string | null = null;
  const lines = (view?.description ?? '').split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.startsWith('> ')) {
      const next = lines[i + 1] ?? '';
      const by = next.startsWith('— ') ? attribution(next) : { author: null, url: null, platform: null };
      if (next.startsWith('— ')) i++;
      // "> what they said · [message](url)": the link at the end is where it was said, not part of it.
      let text = line.slice(2).trim();
      const source = text.match(SOURCE_SUFFIX);
      if (source) {
        text = text.slice(0, source.index).trim();
        if (!by.url) Object.assign(by, { url: source[1], platform: platformOfUrl(source[1]) });
      }
      quotes.push({ text, ...by });
    } else if (/^…and \d+ more$/.test(line.trim())) {
      moreQuotes = line.trim().replace(/^…a/, 'A');
    } else {
      rest.push(line);
    }
  }

  let fields = view?.fields ?? [];
  // "Asked by: ben · [open in Discord](url)" belongs to the quote it introduces.
  const asked = fields.find((f) => f.name === 'Asked by');
  if (asked && quotes.length) {
    Object.assign(quotes[0], attribution(asked.value));
    fields = fields.filter((f) => f !== asked);
  }
  const reportersField = fields.find((f) => f.name === 'Reporters');
  const reporters = reportersField ? Number(reportersField.value) || null : null;
  fields = fields.filter((f) => f !== reportersField && f.name !== 'Suggested labels');

  // A billing notice ends with its link to Settings → Billing, for the chat; the Inbox shows a button.
  const text = rest.join('\n').trim();
  const summary = card.kind === 'plan_notice' ? text.replace(BILLING_LINK, '').trim() : text;
  const titleMatch = (view?.title ?? '').match(/^#(\d+)\s+(?:\S+\s+)?(Bug|Request):\s*(.*)$/u);
  let title = titleMatch ? titleMatch[3] : (view?.title ?? KIND_LABELS[card.kind] ?? 'Card');
  const isRequest = titleMatch?.[2] === 'Request';
  const label = titleMatch ? titleMatch[2] : (KIND_LABELS[card.kind] ?? card.kind);
  // An unanswered question is titled by the question itself.
  if (card.kind === 'escalation' && quotes[0]) title = quotes[0].text;

  const meta =
    card.kind === 'escalation' && quotes[0]?.author
      ? `Question from ${quotes[0].author}`
      : reporters
        ? `${label} · ${reporters} ${reporters === 1 ? 'reporter' : 'reporters'}`
        : label;

  return {
    title,
    icon: isRequest ? Lightbulb : kindIcon(card.kind),
    label,
    number: titleMatch ? Number(titleMatch[1]) : null,
    quotes,
    summary: summary && !quotes.some((q) => same(q.text, summary)) && !same(summary, title) ? summary : '',
    moreQuotes,
    fields,
    reporters,
    meta,
  };
}
