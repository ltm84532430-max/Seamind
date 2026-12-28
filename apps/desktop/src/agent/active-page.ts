import { useLayoutEffect, useSyncExternalStore } from 'react';
import type { ActiveWorkspace } from '../app/app-storage';
import type { AgentActivePage } from '../terminal/terminal-types';

// Lazy workspace stages can stay mounted offscreen. Subscribe only to the
// selected page. A late cleanup must not clear a newer instance's metadata.
const pages = new Map<ActiveWorkspace, AgentActivePage>();
const listeners = new Set<() => void>();
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
function notify() {
  for (const listener of listeners) listener();
}

export function useAgentPage(
  workspace: ActiveWorkspace,
  page: AgentActivePage | null,
) {
  const { label, subView, title, detail, id, paneIndex } = page ?? {};
  useLayoutEffect(() => {
    if (!label) return;
    const entry = {
      label,
      subView,
      title: title?.slice(0, 180),
      detail: detail?.slice(0, 300),
      id,
      paneIndex,
    };
    pages.set(workspace, entry);
    notify();
    return () => {
      if (pages.get(workspace) !== entry) return;
      pages.delete(workspace);
      notify();
    };
  }, [workspace, label, subView, title, detail, id, paneIndex]);
}

export function useActiveAgentPage(workspace: ActiveWorkspace | null) {
  return useSyncExternalStore(
    subscribe,
    () => (workspace ? (pages.get(workspace) ?? null) : null),
    () => null,
  );
}

interface EditorSnapshot {
  id: string;
  relativePath: string;
  language: string;
  content: string;
  dirty: boolean;
  cursorLine: number;
}

// Keep the live buffer out of React's shared snapshot. Typing and cursor
// movement must not broadcast the document or re-render the app shell.
let editorSnapshot: EditorSnapshot | null = null;
export function useAgentEditorFile(snapshot: EditorSnapshot | null) {
  useLayoutEffect(() => {
    if (!snapshot) return;
    editorSnapshot = snapshot;
    return () => {
      if (editorSnapshot === snapshot) editorSnapshot = null;
    };
  }, [snapshot]);
}

export function readAgentEditorFile() {
  return editorSnapshot;
}
