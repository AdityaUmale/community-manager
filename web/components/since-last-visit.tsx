'use client';

import { Bot, Bug, CircleHelp, Rocket } from 'lucide-react';
import { useEffect, useState } from 'react';
import { SectionTitle } from '@/components/page-header';
import { Loading } from '@/components/states';
import { StatCard } from '@/components/ui/stat-card';
import type { AnswerRow, CommunityMessage, FeedbackItem } from '@/lib/types';
import { useApi } from '@/lib/use-api';
import { formatDate } from '@/lib/utils';
import { useWorkspace } from '@/lib/workspace-context';

const VISIT_KEY = (wsId: string) => `lastVisit:${wsId}`;
const SESSION_KEY = (wsId: string) => `visitSince:${wsId}`;

/**
 * When this browser last visited, fixed for the whole sitting: the first page load of a session
 * reads the stored time and moves it to now, and every later page in the session keeps the
 * same "since". Per viewer, so browser storage.
 */
export function useLastVisit(wsId: string): number | null | undefined {
  const [since, setSince] = useState<number | null | undefined>(undefined);
  useEffect(() => {
    let previous: number | null = null;
    try {
      const pinned = sessionStorage.getItem(SESSION_KEY(wsId));
      if (pinned !== null) {
        previous = pinned ? Number(pinned) : null;
      } else {
        const raw = localStorage.getItem(VISIT_KEY(wsId));
        previous = raw ? Number(raw) : null;
        sessionStorage.setItem(SESSION_KEY(wsId), raw ?? '');
      }
      localStorage.setItem(VISIT_KEY(wsId), String(Date.now()));
    } catch {
      // Without storage, fall back to the last 24 hours.
    }
    setSince(previous && Number.isFinite(previous) ? previous : null);
  }, [wsId]);
  return since;
}

function formatSince(at: number) {
  const hours = (Date.now() - at) / 3_600_000;
  if (hours < 1) return 'less than an hour ago';
  if (hours < 24) return `${Math.floor(hours)} ${Math.floor(hours) === 1 ? 'hour' : 'hours'} ago`;
  return formatDate(new Date(at).toISOString());
}

/** What the bot did since the founder last looked: the reward for an empty Inbox, and part of the Overview. */
export function SinceLastVisit() {
  const { wsId } = useWorkspace();
  const answers = useApi<{ answers: AnswerRow[]; importedQuestions: CommunityMessage[] }>(`/w/${wsId}/answers`);
  const feedback = useApi<{ items: FeedbackItem[] }>(`/w/${wsId}/feedback`);
  const lastVisit = useLastVisit(wsId);
  const base = `/w/${wsId}`;

  const ready = answers.data && feedback.data && lastVisit !== undefined;
  const since = lastVisit ?? Date.now() - 24 * 60 * 60_000;
  const after = (value: string | null | undefined) => Boolean(value && new Date(value).getTime() > since);
  const recent = ready
    ? {
        answered: answers.data!.answers.filter((a) => a.decision === 'posted' && after(a.createdAt)).length,
        escalated: answers.data!.answers.filter((a) => a.decision === 'escalated' && after(a.createdAt)).length,
        reported: feedback.data!.items.filter((i) => after(i.createdAt)).length,
        live: feedback.data!.items.filter((i) => after(i.issue?.releasedAt)).length,
      }
    : null;

  return (
    <section className="flex flex-col gap-3" aria-labelledby="since">
      <SectionTitle>
        <span id="since">{lastVisit ? `Since your last visit, ${formatSince(lastVisit)}` : 'In the last 24 hours'}</span>
      </SectionTitle>
      {(answers.error || feedback.error) && <p className="text-sm text-fg-3">The summary couldn&apos;t load: {answers.error ?? feedback.error}</p>}
      {!recent && !answers.error && !feedback.error && <Loading rows={1} />}
      {recent &&
        (Object.values(recent).every((n) => n === 0) ? (
          <p className="card p-4 text-sm text-fg-3">It&apos;s been quiet: no new questions or reports.</p>
        ) : (
          <ul className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
            <li className="min-w-0">
              <StatCard index={0} href={`${base}/answers?show=all`} icon={Bot} value={recent.answered} label="Answered by the bot" note="Questions it answered" />
            </li>
            <li className="min-w-0">
              <StatCard index={1} href={`${base}/answers?show=open`} icon={CircleHelp} value={recent.escalated} label="Passed to you" note={recent.escalated ? 'Need your answer' : 'None new'} tone={recent.escalated ? 'warning' : undefined} />
            </li>
            <li className="min-w-0">
              <StatCard index={2} href={`${base}/feedback`} icon={Bug} value={recent.reported} label="New reports" note="Bugs and requests" />
            </li>
            <li className="min-w-0">
              <StatCard index={3} href={`${base}/feedback?view=live`} icon={Rocket} value={recent.live} label="Fixes went live" note={recent.live ? 'Reporters can be told' : 'None yet'} tone={recent.live ? 'success' : undefined} />
            </li>
          </ul>
        ))}
    </section>
  );
}
