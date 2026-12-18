import type { ReactNode } from 'react';
import type { ActiveWorkspace } from '../../app/app-storage';
import { useWorkspacePhase } from './use-workspace-runtime';
// Only wrap visual leaves. Keep their document, playback and editing controllers mounted.
export function WorkspaceVisual({
  id,
  children,
}: {
  id: ActiveWorkspace;
  children: ReactNode;
}) {
  return useWorkspacePhase(id) === 'evicted' ? null : children;
}
