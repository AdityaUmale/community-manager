/** The full list of workspaces and the account. `/` skips it and opens a workspace. */
export const ALL_WORKSPACES = '/?all=1';

const LAST_WORKSPACE_KEY = 'cm:last-workspace';

/** The workspace this device had open last, so `/` opens it again. */
export function lastWorkspaceId(): string | null {
  try {
    return localStorage.getItem(LAST_WORKSPACE_KEY);
  } catch {
    return null;
  }
}

export function rememberWorkspace(wsId: string) {
  try {
    localStorage.setItem(LAST_WORKSPACE_KEY, wsId);
  } catch {
    // Not remembered: `/` opens the first workspace instead.
  }
}
