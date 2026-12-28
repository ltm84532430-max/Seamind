import { create } from 'zustand';
import {
  ACTIVE_WORKSPACE_KEY,
  readActiveWorkspace,
  type ActiveWorkspace,
} from '../app/app-storage';
import {
  parseStandaloneWorkspaceFromSearch,
  type DetachableWorkspaceKey,
  type DetachedWorkspaceEntry,
} from '../app/workspace-window';
import type { FeedArticle } from '../feed/types';
import type { TaskCreateRequest } from '../tasks/TaskWorkspace';
import type { WhiteboardFocusRequest } from '../whiteboard/whiteboard-types';

export const UNIVERSAL_SPLIT_OPEN_KEY = 'seamind:universal-split-open:v1';
export const UNIVERSAL_SPLIT_SECONDARY_KEY =
  'seamind:universal-split-secondary:v1';
export const UNIVERSAL_SPLIT_RATIO_KEY = 'seamind:universal-split-ratio:v1';
export const NAV_RAIL_EXPANDED_KEY = 'seamind:nav-rail-expanded:v1';

const ALL_WORKSPACES: readonly ActiveWorkspace[] = [
  'mindmap',
  'reader',
  'exams',
  'player',
  'knowledge',
  'literature',
  'tasks',
  'feed',
  'browser',
  'whiteboard',
  'editor',
  'lab',
  'math',
  'development',
  'agent',
  'terminal',
];

function isValidWorkspace(value: string | null): value is ActiveWorkspace {
  return Boolean(value && ALL_WORKSPACES.includes(value as ActiveWorkspace));
}

function readStoredBoolean(key: string, fallback: boolean): boolean {
  try {
    const raw = localStorage.getItem(key);
    if (raw === '1' || raw === 'true') return true;
    if (raw === '0' || raw === 'false') return false;
    return fallback;
  } catch {
    return fallback;
  }
}

function readStoredSecondaryWorkspace(): ActiveWorkspace {
  try {
    const stored = localStorage.getItem(UNIVERSAL_SPLIT_SECONDARY_KEY);
    if (isValidWorkspace(stored)) return stored;
  } catch {
    // ignore storage errors
  }
  return 'player';
}

function readStoredSplitRatio(): number {
  try {
    const raw = Number(localStorage.getItem(UNIVERSAL_SPLIT_RATIO_KEY));
    if (Number.isFinite(raw) && raw >= 0.2 && raw <= 0.8) return raw;
  } catch {
    // ignore storage errors
  }
  return 0.5;
}

export function pickDistinctSecondaryWorkspace(
  primary: ActiveWorkspace,
  candidate: ActiveWorkspace,
): ActiveWorkspace {
  if (candidate !== primary) return candidate;
  if (primary === 'editor') return 'terminal';
  if (primary === 'lab') return 'agent';
  if (primary === 'math') return 'agent';
  if (primary === 'agent') return 'lab';
  if (primary === 'terminal') return 'lab';
  if (primary === 'reader') return 'player';
  if (primary === 'player') return 'knowledge';
  if (primary === 'knowledge') return 'reader';
  if (primary === 'mindmap') return 'reader';
  return 'knowledge';
}

export interface WorkspaceStoreState {
  activeWorkspace: ActiveWorkspace;
  lastKnowledgePage: 'knowledge' | 'mindmap';
  opened: Partial<Record<ActiveWorkspace, boolean>>;
  universalSplitOpen: boolean;
  secondaryWorkspace: ActiveWorkspace;
  universalSplitRatio: number;
  focusedSplitSlot: 'primary' | 'secondary';
  navRailExpanded: boolean;
  knowledgeGraphOpen: boolean;
  setKnowledgeGraphOpen(open: boolean): void;
  feedSection: 'articles' | 'podcasts';
  setFeedSection(section: 'articles' | 'podcasts'): void;
  examBookFilter: string;
  dueExamCount: number;
  whiteboardFocusRequest: WhiteboardFocusRequest | null;
  feedFocusArticleRequest: { id: number; article: FeedArticle } | null;
  playerOpenLearningPathRequest: { id: number; pathId: string } | null;
  playerOpenTaskVideoRequest: {
    id: number;
    videoId: string;
    title: string;
    startSeconds: number;
  } | null;
  playerOpenFavoritesRequestId: number | null;
  taskCreateRequest: TaskCreateRequest | null;
  taskOpenId: string | null;
  detachedWorkspaces: Partial<
    Record<DetachableWorkspaceKey, DetachedWorkspaceEntry>
  >;
  previousWorkspaceSnapshot: {
    workspace: ActiveWorkspace;
    knowledgeGraph: boolean;
    feedSection: 'articles' | 'podcasts';
  } | null;

  setActiveWorkspace: (ws: ActiveWorkspace) => void;
  markWorkspaceDetached: (entry: DetachedWorkspaceEntry) => void;
  clearWorkspaceDetached: (
    key: DetachableWorkspaceKey,
    options?: { restoreActive?: boolean },
  ) => void;
  markOpened: (ws: ActiveWorkspace) => void;
  setUniversalSplitOpen: (open: boolean) => void;
  setSecondaryWorkspace: (ws: ActiveWorkspace) => void;
  setUniversalSplitRatio: (ratio: number, persist?: boolean) => void;
  setFocusedSplitSlot: (slot: 'primary' | 'secondary') => void;
  toggleUniversalSplit: () => void;
  swapUniversalSplitPanes: () => void;
  selectWorkspace: (target: ActiveWorkspace, forceSecondary?: boolean) => void;
  openSplitPair: (primary: ActiveWorkspace, secondary: ActiveWorkspace) => void;
  openInSecondaryPane: (target: ActiveWorkspace) => void;
  setNavRailExpanded: (expanded: boolean) => void;
  toggleNavRail: () => void;
  setExamBookFilter: (filter: string) => void;
  setDueExamCount: (count: number) => void;
  requestWhiteboardFocus: (boardId: string, nodeId: string) => void;
  clearWhiteboardFocus: (id: number) => void;
  requestFeedFocusArticle: (article: FeedArticle) => void;
  clearFeedFocusArticle: (id: number) => void;
  requestPlayerLearningPath: (pathId: string) => void;
  clearPlayerLearningPath: (id: number) => void;
  requestPlayerTaskVideo: (
    videoId: string,
    title: string,
    startSeconds: number,
  ) => void;
  clearPlayerTaskVideo: (id: number) => void;
  requestPlayerFavorites: () => void;
  clearPlayerFavorites: (id: number) => void;
  setTaskCreateRequest: (req: TaskCreateRequest | null) => void;
  setTaskOpenId: (id: string | null) => void;
}

let requestSequence = 0;
function nextRequestId(): number {
  requestSequence += 1;
  return requestSequence;
}

const STANDALONE_WORKSPACE_TARGET =
  typeof window !== 'undefined'
    ? parseStandaloneWorkspaceFromSearch(window.location.search)
    : null;

function persistKey(key: string, value: string): void {
  if (STANDALONE_WORKSPACE_TARGET) return;
  try {
    localStorage.setItem(key, value);
  } catch {
    // ignore storage errors
  }
}

const initialActiveWorkspace =
  STANDALONE_WORKSPACE_TARGET?.workspace ?? readActiveWorkspace();
const initialSplitOpen = STANDALONE_WORKSPACE_TARGET
  ? false
  : readStoredBoolean(UNIVERSAL_SPLIT_OPEN_KEY, false);
const initialSecondary = readStoredSecondaryWorkspace();

const initialOpened: Partial<Record<ActiveWorkspace, boolean>> = {
  [initialActiveWorkspace]: true,
};
if (initialSplitOpen) {
  initialOpened[
    pickDistinctSecondaryWorkspace(initialActiveWorkspace, initialSecondary)
  ] = true;
}

export const useWorkspaceStore = create<WorkspaceStoreState>((set, get) => ({
  activeWorkspace: initialActiveWorkspace,
  lastKnowledgePage:
    initialActiveWorkspace === 'mindmap' ? 'mindmap' : 'knowledge',
  opened: initialOpened,
  universalSplitOpen: initialSplitOpen,
  secondaryWorkspace: initialSecondary,
  universalSplitRatio: readStoredSplitRatio(),
  focusedSplitSlot: 'primary',
  navRailExpanded: readStoredBoolean(NAV_RAIL_EXPANDED_KEY, false),
  knowledgeGraphOpen: STANDALONE_WORKSPACE_TARGET?.knowledgeGraph ?? false,
  setKnowledgeGraphOpen: (open) => set({ knowledgeGraphOpen: open }),
  feedSection: STANDALONE_WORKSPACE_TARGET?.podcastSection
    ? 'podcasts'
    : 'articles',
  setFeedSection: (section) => set({ feedSection: section }),
  examBookFilter: '',
  dueExamCount: 0,
  whiteboardFocusRequest: null,
  feedFocusArticleRequest: null,
  playerOpenLearningPathRequest: null,
  playerOpenTaskVideoRequest: null,
  playerOpenFavoritesRequestId: null,
  taskCreateRequest: null,
  taskOpenId: null,
  detachedWorkspaces: {},
  previousWorkspaceSnapshot: null,

  setActiveWorkspace: (ws) => {
    persistKey(ACTIVE_WORKSPACE_KEY, ws);
    set((state) => {
      const prev =
        state.activeWorkspace !== ws
          ? {
              workspace: state.activeWorkspace,
              knowledgeGraph: state.knowledgeGraphOpen,
              feedSection: state.feedSection,
            }
          : state.previousWorkspaceSnapshot;
      return {
        activeWorkspace: ws,
        previousWorkspaceSnapshot: prev,
        lastKnowledgePage:
          ws === 'knowledge' || ws === 'mindmap' ? ws : state.lastKnowledgePage,
        opened: state.opened[ws]
          ? state.opened
          : { ...state.opened, [ws]: true },
      };
    });
  },

  markWorkspaceDetached: (entry) => {
    set((state) => {
      const nextDetached = {
        ...state.detachedWorkspaces,
        [entry.key]: entry,
      };
      const matchesCurrentPrimary =
        state.activeWorkspace === entry.workspace &&
        (entry.key !== 'relations' || state.knowledgeGraphOpen) &&
        (entry.key !== 'podcasts' || state.feedSection === 'podcasts') &&
        (entry.key !== 'feed' || state.feedSection === 'articles');
      const prev = state.previousWorkspaceSnapshot;
      const prevKey: DetachableWorkspaceKey | null = prev
        ? prev.workspace === 'knowledge' && prev.knowledgeGraph
          ? 'relations'
          : prev.workspace === 'feed' && prev.feedSection === 'podcasts'
            ? 'podcasts'
            : prev.workspace
        : null;
      const canFallbackToPrev =
        matchesCurrentPrimary &&
        !state.universalSplitOpen &&
        prev &&
        prevKey &&
        prevKey !== entry.key &&
        !nextDetached[prevKey];
      if (canFallbackToPrev && prev) {
        persistKey(ACTIVE_WORKSPACE_KEY, prev.workspace);
        return {
          detachedWorkspaces: nextDetached,
          activeWorkspace: prev.workspace,
          knowledgeGraphOpen: prev.knowledgeGraph,
          feedSection: prev.feedSection,
          opened: state.opened[prev.workspace]
            ? state.opened
            : { ...state.opened, [prev.workspace]: true },
        };
      }
      return { detachedWorkspaces: nextDetached };
    });
  },

  clearWorkspaceDetached: (key, options) => {
    const existing = get().detachedWorkspaces[key];
    set((state) => {
      if (!state.detachedWorkspaces[key]) return state;
      const rest = { ...state.detachedWorkspaces };
      delete rest[key];
      if (options?.restoreActive && existing) {
        persistKey(ACTIVE_WORKSPACE_KEY, existing.workspace);
        return {
          detachedWorkspaces: rest,
          activeWorkspace: existing.workspace,
          knowledgeGraphOpen: existing.knowledgeGraph,
          feedSection: existing.podcastSection ? 'podcasts' : 'articles',
          opened: state.opened[existing.workspace]
            ? state.opened
            : { ...state.opened, [existing.workspace]: true },
        };
      }
      return { detachedWorkspaces: rest };
    });
  },

  markOpened: (ws) => {
    set((state) =>
      state.opened[ws] ? state : { opened: { ...state.opened, [ws]: true } },
    );
  },

  setUniversalSplitOpen: (open) => {
    persistKey(UNIVERSAL_SPLIT_OPEN_KEY, open ? '1' : '0');
    set((state) => {
      if (!open) {
        return { universalSplitOpen: false, focusedSplitSlot: 'primary' };
      }
      const sec = pickDistinctSecondaryWorkspace(
        state.activeWorkspace,
        state.secondaryWorkspace,
      );
      return {
        universalSplitOpen: true,
        secondaryWorkspace: sec,
        opened: state.opened[sec]
          ? state.opened
          : { ...state.opened, [sec]: true },
      };
    });
  },

  setSecondaryWorkspace: (ws) => {
    persistKey(UNIVERSAL_SPLIT_SECONDARY_KEY, ws);
    set((state) => ({
      secondaryWorkspace: ws,
      lastKnowledgePage:
        ws === 'knowledge' || ws === 'mindmap' ? ws : state.lastKnowledgePage,
      opened: state.opened[ws] ? state.opened : { ...state.opened, [ws]: true },
    }));
  },

  setUniversalSplitRatio: (ratio, persist = false) => {
    const clamped = Math.min(0.8, Math.max(0.2, ratio));
    if (persist) {
      persistKey(UNIVERSAL_SPLIT_RATIO_KEY, String(clamped));
    }
    set({ universalSplitRatio: clamped });
  },

  setFocusedSplitSlot: (slot) => set({ focusedSplitSlot: slot }),

  toggleUniversalSplit: () => {
    const state = get();
    if (state.universalSplitOpen) {
      state.setUniversalSplitOpen(false);
      return;
    }
    const nextSec = pickDistinctSecondaryWorkspace(
      state.activeWorkspace,
      state.secondaryWorkspace,
    );
    state.setSecondaryWorkspace(nextSec);
    state.setUniversalSplitOpen(true);
    set({ focusedSplitSlot: 'secondary' });
  },

  swapUniversalSplitPanes: () => {
    const state = get();
    if (!state.universalSplitOpen) return;
    const prevPrimary = state.activeWorkspace;
    const prevSecondary = pickDistinctSecondaryWorkspace(
      state.activeWorkspace,
      state.secondaryWorkspace,
    );
    persistKey(ACTIVE_WORKSPACE_KEY, prevSecondary);
    persistKey(UNIVERSAL_SPLIT_SECONDARY_KEY, prevPrimary);
    set((curr) => ({
      activeWorkspace: prevSecondary,
      secondaryWorkspace: prevPrimary,
      opened: {
        ...curr.opened,
        [prevPrimary]: true,
        [prevSecondary]: true,
      },
    }));
  },

  selectWorkspace: (targetWs, forceSecondary = false) => {
    const state = get();
    const effectiveSecondary = state.universalSplitOpen
      ? pickDistinctSecondaryWorkspace(
          state.activeWorkspace,
          state.secondaryWorkspace,
        )
      : null;

    if (forceSecondary) {
      if (targetWs === state.activeWorkspace) {
        if (effectiveSecondary) {
          state.swapUniversalSplitPanes();
        } else {
          const fallbackPrimary = pickDistinctSecondaryWorkspace(
            targetWs,
            'reader',
          );
          state.setActiveWorkspace(fallbackPrimary);
          state.setSecondaryWorkspace(targetWs);
          state.setUniversalSplitOpen(true);
        }
      } else {
        state.setSecondaryWorkspace(targetWs);
        state.setUniversalSplitOpen(true);
      }
      set({ focusedSplitSlot: 'secondary' });
      return;
    }

    if (!state.universalSplitOpen) {
      state.setActiveWorkspace(targetWs);
      return;
    }

    if (state.focusedSplitSlot === 'secondary') {
      if (targetWs === state.activeWorkspace && effectiveSecondary) {
        state.swapUniversalSplitPanes();
      } else {
        state.setSecondaryWorkspace(targetWs);
      }
    } else if (targetWs === effectiveSecondary) {
      state.swapUniversalSplitPanes();
    } else {
      state.setActiveWorkspace(targetWs);
    }
  },

  openSplitPair: (primary, secondary) => {
    const distinctSecondary = pickDistinctSecondaryWorkspace(
      primary,
      secondary,
    );
    persistKey(ACTIVE_WORKSPACE_KEY, primary);
    persistKey(UNIVERSAL_SPLIT_SECONDARY_KEY, distinctSecondary);
    persistKey(UNIVERSAL_SPLIT_OPEN_KEY, '1');
    set((state) => ({
      activeWorkspace: primary,
      secondaryWorkspace: distinctSecondary,
      universalSplitOpen: true,
      focusedSplitSlot: 'secondary',
      opened: {
        ...state.opened,
        [primary]: true,
        [distinctSecondary]: true,
      },
    }));
  },

  openInSecondaryPane: (target) => {
    const state = get();
    const effectiveSecondary = state.universalSplitOpen
      ? pickDistinctSecondaryWorkspace(
          state.activeWorkspace,
          state.secondaryWorkspace,
        )
      : null;
    if (state.activeWorkspace === target || effectiveSecondary === target) {
      state.markOpened(target);
      return;
    }
    if (
      target === 'agent' &&
      effectiveSecondary &&
      state.focusedSplitSlot === 'secondary'
    ) {
      state.openSplitPair('agent', effectiveSecondary);
      return;
    }
    state.setSecondaryWorkspace(target);
    state.setUniversalSplitOpen(true);
    set({ focusedSplitSlot: 'secondary' });
  },

  setNavRailExpanded: (expanded) => {
    persistKey(NAV_RAIL_EXPANDED_KEY, expanded ? '1' : '0');
    set({ navRailExpanded: expanded });
  },

  toggleNavRail: () => {
    const next = !get().navRailExpanded;
    persistKey(NAV_RAIL_EXPANDED_KEY, next ? '1' : '0');
    set({ navRailExpanded: next });
  },

  setExamBookFilter: (filter) => set({ examBookFilter: filter }),
  setDueExamCount: (count) => set({ dueExamCount: count }),

  requestWhiteboardFocus: (boardId, nodeId) =>
    set({
      whiteboardFocusRequest: { id: nextRequestId(), boardId, nodeId },
    }),
  clearWhiteboardFocus: (id) =>
    set((state) =>
      state.whiteboardFocusRequest?.id === id
        ? { whiteboardFocusRequest: null }
        : state,
    ),

  requestFeedFocusArticle: (article) =>
    set({
      feedFocusArticleRequest: { id: nextRequestId(), article },
    }),
  clearFeedFocusArticle: (id) =>
    set((state) =>
      state.feedFocusArticleRequest?.id === id
        ? { feedFocusArticleRequest: null }
        : state,
    ),

  requestPlayerLearningPath: (pathId) =>
    set({
      playerOpenLearningPathRequest: { id: nextRequestId(), pathId },
    }),
  clearPlayerLearningPath: (id) =>
    set((state) =>
      state.playerOpenLearningPathRequest?.id === id
        ? { playerOpenLearningPathRequest: null }
        : state,
    ),

  requestPlayerTaskVideo: (videoId, title, startSeconds) =>
    set({
      playerOpenTaskVideoRequest: {
        id: nextRequestId(),
        videoId,
        title,
        startSeconds,
      },
    }),
  clearPlayerTaskVideo: (id) =>
    set((state) =>
      state.playerOpenTaskVideoRequest?.id === id
        ? { playerOpenTaskVideoRequest: null }
        : state,
    ),

  requestPlayerFavorites: () =>
    set({ playerOpenFavoritesRequestId: nextRequestId() }),
  clearPlayerFavorites: (id) =>
    set((state) =>
      state.playerOpenFavoritesRequestId === id
        ? { playerOpenFavoritesRequestId: null }
        : state,
    ),

  setTaskCreateRequest: (req) => set({ taskCreateRequest: req }),
  setTaskOpenId: (id) => set({ taskOpenId: id }),
}));

export function selectEffectiveSecondaryWorkspace(
  state: Pick<
    WorkspaceStoreState,
    'universalSplitOpen' | 'activeWorkspace' | 'secondaryWorkspace'
  >,
): ActiveWorkspace | null {
  return state.universalSplitOpen
    ? pickDistinctSecondaryWorkspace(
        state.activeWorkspace,
        state.secondaryWorkspace,
      )
    : null;
}
