import type { Connection } from './types';

export type TrackerProvider = Connection['provider'];

/** What each tracker is called, and what new issues are filed into there. Mirrors TRACKERS in server/src/ports. */
export const TRACKERS: Record<TrackerProvider, { name: string; place: string; places: string }> = {
  linear: { name: 'Linear', place: 'team', places: 'teams' },
  github: { name: 'GitHub', place: 'repository', places: 'repositories' },
  jira: { name: 'Jira', place: 'project', places: 'projects' },
  gitlab: { name: 'GitLab', place: 'project', places: 'projects' },
  asana: { name: 'Asana', place: 'project', places: 'projects' },
  clickup: { name: 'ClickUp', place: 'list', places: 'lists' },
};

export const TRACKER_PROVIDERS = Object.keys(TRACKERS) as TrackerProvider[];

export const isTracker = (provider: string | null): provider is TrackerProvider => provider !== null && Object.hasOwn(TRACKERS, provider);

/** The id of the team, repository or project new issues go to, if one is chosen. */
export function destinationId(connection: Connection): string | undefined {
  return connection.destination.teamId ?? connection.destination.repo ?? connection.destination.id;
}

/** The same place as a person would name it, where the tracker gave it a name. */
export function destinationName(connection: Connection): string | undefined {
  return connection.destination.name ?? destinationId(connection);
}

/** What the API stores for a chosen destination: Linear a team id, GitHub a repo, the others the project's id and name. */
export function destinationFor(provider: TrackerProvider, option: { id: string; name: string }): Connection['destination'] {
  if (provider === 'linear') return { teamId: option.id };
  if (provider === 'github') return { repo: option.id };
  return { id: option.id, name: option.name };
}
