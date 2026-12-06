'use client';

import * as Dialog from '@radix-ui/react-dialog';
import { Command } from 'cmdk';
import { useRouter } from 'next/navigation';
import { useState, type ReactNode } from 'react';
import { ArrowRight, BookOpen, Keyboard, LogOut, MessageSquareText, Monitor, Moon, Search, Sun } from 'lucide-react';
import { signOut } from '@/lib/auth-client';
import type { WorkspaceSummary } from '@/lib/types';
import { presentCard } from '@/lib/cards';
import { applyTheme } from '@/lib/theme';
import type { AnswerRow, FeedbackItem, InboxCard, MemoryRow } from '@/lib/types';
import { ALL_WORKSPACES } from '@/lib/paths';
import { useApi } from '@/lib/use-api';
import { Kbd } from '@/components/ui/kbd';
import { NAV } from './nav';

const SHORTCUT_PLACES: { label: string; href: string; words: string[] }[] = [
  { label: 'Invite a teammate', href: 'settings#people', words: ['invite', 'people', 'team', 'teammate', 'member', 'admin', 'role'] },
  { label: 'Add a community', href: 'settings/communities', words: ['add', 'community', 'discord', 'telegram', 'slack', 'server', 'group', 'workspace'] },
  { label: 'Pick channels', href: 'settings/channels', words: ['channels', 'read', 'answer'] },
  { label: 'Docs', href: 'memories#docs', words: ['docs', 'documentation', 'sources', 'website'] },
  { label: 'Issue trackers', href: 'settings/trackers', words: ['linear', 'github', 'jira', 'gitlab', 'asana', 'clickup', 'tracker', 'issues'] },
  { label: 'All workspaces', href: ALL_WORKSPACES, words: ['home', 'workspaces', 'switch', 'all', 'account', 'product'] },
];

/** ⌘K: every page, every workspace, the few global actions, and the cards, feedback, questions and facts, found by typing. */
export function CommandPalette({
  open,
  onOpenChange,
  wsId,
  workspaces,
  onShowShortcuts,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  wsId: string;
  workspaces: WorkspaceSummary[];
  onShowShortcuts: () => void;
}) {
  const router = useRouter();
  const [search, setSearch] = useState('');
  const base = `/w/${wsId}`;

  function go(fn: () => void) {
    onOpenChange(false);
    fn();
  }

  /**
   * A link to a #section of the page already open only changes the hash: Next.js wouldn't fire
   * hashchange, and Settings and Knowledge open the tab that holds the section on that event.
   */
  function navigate(href: string) {
    const target = new URL(href, window.location.href);
    if (target.hash && target.pathname === window.location.pathname && target.search === window.location.search) window.location.hash = target.hash;
    else router.push(href);
  }

  return (
    <Dialog.Root
      open={open}
      onOpenChange={(next) => {
        if (!next) setSearch('');
        onOpenChange(next);
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-overlay" />
        <Dialog.Content
          aria-describedby={undefined}
          className="fixed top-[12vh] left-1/2 z-50 w-[min(560px,calc(100vw-32px))] -translate-x-1/2 overflow-hidden rounded-xl bg-surface shadow-pop"
        >
          <Dialog.Title className="sr-only">Command menu</Dialog.Title>
          <Command loop filter={matchWords} className="flex flex-col">
            <div className="flex items-center gap-2 border-b border-border px-3">
              <Search className="size-4 text-fg-4" aria-hidden />
              <Command.Input autoFocus value={search} onValueChange={setSearch} placeholder="Search cards, feedback and facts, or go to a page…" className="h-12 flex-1 bg-transparent text-base text-fg outline-none placeholder:text-fg-4" />
              <Kbd>Esc</Kbd>
            </div>
            <Command.List className="max-h-[min(420px,60vh)] overflow-y-auto p-1.5 [&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:pt-2 [&_[cmdk-group-heading]]:pb-1 [&_[cmdk-group-heading]]:text-2xs [&_[cmdk-group-heading]]:font-semibold [&_[cmdk-group-heading]]:tracking-wider [&_[cmdk-group-heading]]:text-fg-3 [&_[cmdk-group-heading]]:uppercase">
              <Command.Empty className="px-3 py-8 text-center text-sm text-fg-3">Nothing matches.</Command.Empty>
              {open && search.trim().length > 1 && <ContentResults wsId={wsId} onGo={(href) => go(() => navigate(`${base}${href}`))} />}
              <Command.Group heading="Go to">
                {NAV.map((item) => (
                  <Item key={item.href} icon={<item.icon />} hint={<ChordHint keys={item.chord} />} onSelect={() => go(() => navigate(`/w/${wsId}${item.href ? `/${item.href}` : ''}`))}>
                    {item.label}
                  </Item>
                ))}
                <Item icon={<ArrowRight />} onSelect={() => go(() => navigate(`/w/${wsId}/onboarding`))}>
                  Setup
                </Item>
                {/* Places people look for by what they want to do, not by the page they're on. */}
                {SHORTCUT_PLACES.map((place) => (
                  <Item key={place.href} icon={<ArrowRight />} keywords={[place.label, ...place.words]} onSelect={() => go(() => navigate(place.href.startsWith('/') ? place.href : `${base}/${place.href}`))}>
                    {place.label}
                  </Item>
                ))}
              </Command.Group>
              {workspaces.length > 1 && (
                <Command.Group heading="Switch workspace">
                  {workspaces
                    .filter((w) => w.id !== wsId)
                    .map((w) => (
                      <Item key={w.id} icon={<ArrowRight />} onSelect={() => go(() => navigate(`/w/${w.id}`))}>
                        {w.name}
                      </Item>
                    ))}
                </Command.Group>
              )}
              <Command.Group heading="Theme">
                <Item icon={<Monitor />} onSelect={() => go(() => applyTheme('system'))}>
                  Use system theme
                </Item>
                <Item icon={<Sun />} onSelect={() => go(() => applyTheme('light'))}>
                  Light theme
                </Item>
                <Item icon={<Moon />} onSelect={() => go(() => applyTheme('dark'))}>
                  Dark theme
                </Item>
              </Command.Group>
              <Command.Group heading="Help">
                <Item icon={<Keyboard />} hint={<Kbd>?</Kbd>} onSelect={() => go(onShowShortcuts)}>
                  Keyboard shortcuts
                </Item>
                <Item icon={<LogOut />} onSelect={() => go(() => void signOut())}>
                  Sign out
                </Item>
              </Command.Group>
            </Command.List>
          </Command>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/** What's in this community, searched as you type: loaded only once the palette has a query. */
function ContentResults({ wsId, onGo }: { wsId: string; onGo: (href: string) => void }) {
  const inbox = useApi<{ cards: InboxCard[] }>(`/w/${wsId}/inbox`);
  const feedback = useApi<{ items: FeedbackItem[] }>(`/w/${wsId}/feedback`);
  const answers = useApi<{ answers: AnswerRow[] }>(`/w/${wsId}/answers`);
  const memories = useApi<{ memories: MemoryRow[] }>(`/w/${wsId}/memories`);
  const loading = !inbox.data || !feedback.data || !answers.data || !memories.data;
  return (
    <>
      {loading && <Command.Loading className="px-3 py-2 text-xs text-fg-3">Searching…</Command.Loading>}
      {inbox.data && inbox.data.cards.length > 0 && (
        <Command.Group heading="Inbox">
          {inbox.data.cards.map((c) => {
            const shown = presentCard(c);
            const Icon = shown.icon;
            return (
              <Item key={c.id} value={`card ${c.id}`} keywords={[shown.title, shown.meta]} icon={<Icon />} onSelect={() => onGo(`/inbox?item=${c.id}`)}>
                {shown.title}
              </Item>
            );
          })}
        </Command.Group>
      )}
      {feedback.data && feedback.data.items.length > 0 && (
        <Command.Group heading="Feedback">
          {feedback.data.items.map((i) => (
            <Item key={i.id} value={`feedback ${i.id}`} keywords={[`#${i.number}`, i.title, i.issue?.identifier ?? '']} icon={<ArrowRight />} onSelect={() => onGo(`/feedback?item=${i.id}`)}>
              {`#${i.number} ${i.title}`}
            </Item>
          ))}
        </Command.Group>
      )}
      {answers.data && (
        <Command.Group heading="Questions">
          {answers.data.answers
            .filter((a) => a.question)
            .map((a) => (
              <Item key={a.id} value={`answer ${a.id}`} keywords={[a.question!.content]} icon={<MessageSquareText />} onSelect={() => onGo(`/answers?show=all&item=${a.id}`)}>
                {a.question!.content}
              </Item>
            ))}
        </Command.Group>
      )}
      {memories.data && (
        <Command.Group heading="Facts">
          {memories.data.memories
            .filter((m) => m.status === 'active')
            .map((m) => (
              <Item key={m.id} value={`fact ${m.id}`} keywords={[m.content, m.question ?? '']} icon={<BookOpen />} onSelect={() => onGo(`/memories#memory-${m.id}`)}>
                {m.content}
              </Item>
            ))}
        </Command.Group>
      )}
    </>
  );
}

/**
 * Every typed word must appear in the item, so "dead letter" never matches scattered letters.
 * Matches at the start of the text, then at the start of a word, rank first.
 * Content items search their keywords (title, text); pages search their label.
 */
function matchWords(value: string, search: string, keywords?: string[]): number {
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return 1;
  const text = (keywords?.length ? keywords.join(' ') : value).toLowerCase();
  let score = 1;
  for (const word of words) {
    const at = text.indexOf(word);
    if (at < 0) return 0;
    if (at === 0) continue;
    score *= /[\s#("“/-]/.test(text[at - 1]) ? 0.9 : 0.6;
  }
  return score;
}

function Item({ children, icon, hint, onSelect, value, keywords }: { children: string; icon: ReactNode; hint?: ReactNode; onSelect: () => void; value?: string; keywords?: string[] }) {
  return (
    <Command.Item
      value={value ?? children}
      keywords={keywords}
      onSelect={onSelect}
      className="flex h-9 cursor-pointer items-center gap-2.5 rounded-md px-2 text-sm text-fg-2 data-[selected=true]:bg-surface-2 data-[selected=true]:text-fg [&_svg]:size-4 [&_svg]:text-fg-3"
    >
      {icon}
      <span className="flex-1 truncate">{children}</span>
      {hint}
    </Command.Item>
  );
}

export function ChordHint({ keys }: { keys: string }) {
  return (
    <span className="flex gap-0.5">
      {keys.split(' ').map((k) => (
        <Kbd key={k}>{k.toUpperCase()}</Kbd>
      ))}
    </span>
  );
}
