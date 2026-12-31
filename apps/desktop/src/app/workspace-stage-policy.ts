import type { ActiveWorkspace } from './app-storage';
import type { WorkspacePhase } from '../performance/lifecycle/workspace-runtime';

/**
 * Heavy view-centric workspaces whose state is persisted in Rust/SQLite or
 * Zustand stores and can be safely unmounted when evicted after background
 * inactivity (>120s or >2 background peers), reclaiming WebView2 DOM, SVG,
 * Canvas, and WebGL memory.
 *
 * Stateful live-session workspaces (`terminal`, `agent`, `lab`, `editor`,
 * `browser`, `player`, `knowledge`, `mindmap`, `reader`) are intentionally
 * excluded so PTYs, unsaved drafts, active media playback, and open books
 * are never disrupted.
 */
export const EVICTABLE_WORKSPACES: ReadonlySet<ActiveWorkspace> =
  new Set<ActiveWorkspace>([
    'exams',
    'tasks',
    'literature',
    'feed',
    'development',
    'whiteboard',
    'math',
  ]);

export function isEvictableWorkspace(workspace: ActiveWorkspace): boolean {
  return EVICTABLE_WORKSPACES.has(workspace);
}

export function shouldMountWorkspaceStage(params: {
  workspace: ActiveWorkspace;
  opened: boolean;
  visible: boolean;
  phase: WorkspacePhase;
}): boolean {
  const { workspace, opened, visible, phase } = params;
  if (!opened) return false;
  if (visible) return true;
  if (phase === 'evicted' && isEvictableWorkspace(workspace)) {
    return false;
  }
  return true;
}
