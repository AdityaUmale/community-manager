'use client';

import { createContext, useContext, type ReactNode } from 'react';
import type { WorkspaceDetail } from './types';
import { useApi, type ApiState } from './use-api';

const WorkspaceContext = createContext<(ApiState<WorkspaceDetail> & { wsId: string }) | null>(null);

export function WorkspaceProvider({ wsId, children }: { wsId: string; children: ReactNode }) {
  const state = useApi<WorkspaceDetail>(`/w/${wsId}`);
  return <WorkspaceContext.Provider value={{ ...state, wsId }}>{children}</WorkspaceContext.Provider>;
}

/** The `GET /api/w/:id` payload, loaded once by the workspace layout. */
export function useWorkspace() {
  const ctx = useContext(WorkspaceContext);
  if (!ctx) throw new Error('useWorkspace must be used inside WorkspaceProvider');
  return ctx;
}
