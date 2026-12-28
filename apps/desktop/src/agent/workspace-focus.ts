import type { ActiveWorkspace } from '../app/app-storage';
import type { AgentWorkspaceContextSnapshot } from '../terminal/terminal-types';

export type ReaderCompanion = 'knowledge' | 'mindmap';

interface Layout {
  primary: ActiveWorkspace;
  secondary: ActiveWorkspace | null;
  focusedSlot: 'primary' | 'secondary';
  isVisible?: (workspace: ActiveWorkspace) => boolean;
  readerCompanions?: ReaderCompanion[];
  readerFocus?: ReaderCompanion | 'reader';
}

export function resolveAgentFocus({
  primary,
  secondary,
  focusedSlot,
  isVisible = () => true,
  readerCompanions = [],
  readerFocus = 'reader',
}: Layout) {
  const companions =
    primary === 'reader' && !secondary && isVisible('reader')
      ? readerCompanions
      : [];
  const visibleWorkspaces = [primary, secondary].filter(
    (ws, i): ws is ActiveWorkspace =>
      !!ws && ws !== 'agent' && (!i || ws !== primary) && isVisible(ws),
  );
  visibleWorkspaces.push(...companions);
  // Typing in Agent must not steal the last usable business target.
  const preferred = companions.length
    ? readerFocus
    : focusedSlot === 'secondary'
      ? secondary
      : primary;
  const targetWorkspace =
    preferred && visibleWorkspaces.includes(preferred)
      ? preferred
      : (visibleWorkspaces[0] ?? null);
  const splitActive = Boolean(secondary || companions.length);
  const targetPosition: AgentWorkspaceContextSnapshot['targetPosition'] =
    !targetWorkspace
      ? 'none'
      : !splitActive
        ? 'main'
        : targetWorkspace === primary
          ? 'left'
          : 'right';
  return {
    primaryWorkspace: primary,
    secondaryWorkspace:
      secondary ??
      companions.find((ws) => ws === targetWorkspace) ??
      companions[0] ??
      null,
    splitActive,
    visibleWorkspaces,
    targetWorkspace,
    targetPosition,
  };
}

// Only stable identities participate: edits and progress updates don't cancel a turn.
export function workspaceFocusKey(
  state?: Record<string, unknown> | AgentWorkspaceContextSnapshot | null,
) {
  if (!state || !('targetWorkspace' in state)) return null;
  if (!state.targetWorkspace) return 'standalone';
  const ctx = state as AgentWorkspaceContextSnapshot;
  const {
    activePage: page,
    activeKnowledgeDoc: doc,
    activeBook: book,
    activeMindmap: map,
  } = ctx;
  return JSON.stringify([
    ctx.targetWorkspace,
    ctx.targetSubView,
    page?.label,
    page?.id ?? page?.title,
    page?.paneIndex,
    doc?.relativePath ?? doc?.title,
    map?.relativePath ?? map?.title,
    book?.relativePath ?? book?.title,
    book?.chapterLabel,
    ctx.activeLab?.erConnectionId,
  ]);
}

export function assertWorkspaceFocus(
  expected: string | null,
  current?: Record<string, unknown>,
) {
  if (expected && expected !== workspaceFocusKey(current))
    throw new Error('当前页面或选中的文件已切换，请回到原页面或重新提问。');
}

export function focusedWorkspaceState(state: Record<string, unknown>) {
  if (!('targetWorkspace' in state)) return null;
  const ctx = state as unknown as AgentWorkspaceContextSnapshot;
  const doc = ctx.activeKnowledgeDoc;
  return {
    ...state,
    ...(doc
      ? { activeKnowledgeDoc: { ...doc, openTabs: doc.openTabs.slice(0, 8) } }
      : {}),
  };
}
