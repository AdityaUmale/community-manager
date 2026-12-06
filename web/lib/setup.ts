import type { WorkspaceDetail } from './types';

/** How far a server's setup is. The bot is live once it answers somewhere and has docs to answer from. */
export function setupState(d: WorkspaceDetail) {
  const reads = d.settings.readChannelIds.length > 0;
  const answers = d.settings.answerChannelIds.length > 0;
  const docs = d.sources.some((s) => s.status === 'ready');
  const docsSyncing = d.sources.some((s) => s.status !== 'ready' && s.status !== 'error');
  const tracker = d.connections.some((c) => Boolean(c.destination.teamId ?? c.destination.repo));
  const imported = Boolean(d.settings.historyImportedAt);
  return { reads, answers, docs, docsSyncing, tracker, imported, live: answers && docs, toDo: Number(!answers) + Number(!docs) };
}
