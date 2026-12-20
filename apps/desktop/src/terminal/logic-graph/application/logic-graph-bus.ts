import { useSyncExternalStore } from 'react';
import { computeCellsSourceDigest } from '../domain/anchor-guard';
import {
  makeLogicGraphOwnerKey,
  makeLogicGraphStorageKey,
  type CodeLogicAnchorCellInput,
  type CodeLogicGraphScope,
  type CodeLogicNodeKind,
  type CodeLogicOwnerKind,
} from '../domain/types';
import {
  CODELAB_LOGIC_GRAPH_EVENT,
  getLogicGraphByOwnerKey,
  saveLogicGraph,
  type LogicGraphStoreChangeDetail,
} from '../persistence/logic-graph-store';
import { buildStaticCodeLogicGraph } from '../algorithms/static-analyzer';

/* ==========================================================================
   Code Logic Graph — Reactive Dock Controller & Bi-Directional Code Bus
   Performance guarantees:
   - Digest-gated cell mirroring (skips store notification if code unchanged)
   - Scoped composite keys: file:<id>, file:<id>::group:<gid>, file:<id>::cell:<cid>
   - Automatic close on file / group / cell cascade delete
   - Lossless draft -> file promotion across every scope
   ========================================================================== */

const RIGHT_WIDTH_KEY = 'seamind:logic-graph-right-width:v1';
const SPLIT_BOTTOM_KEY = 'seamind:logic-graph-split-bottom:v1';

export interface CodeLogicLocatePayload {
  tabId: string;
  ownerPrefix: string;
  cellId: string;
  startLine: number;
  endLine: number;
  focusEditor?: boolean;
  label?: string;
  kind?: CodeLogicNodeKind | 'group';
  /** 'selected' locks a persistent glowing code frame; 'hover' shows a non-scrolling preview; 'clear' dismisses highlight */
  mode?: 'selected' | 'hover' | 'clear';
  /** Whether to scroll the code editor to the target lines (default true for 'selected', false for 'hover') */
  scroll?: boolean;
  pulseId: number;
}

export type LogicGraphDockPanelMode = 'logic-graph' | 'step-through';

export interface LogicGraphDockState {
  open: boolean;
  panelMode: LogicGraphDockPanelMode;
  /** Exact composite storage key (`file:<id>`, `file:<id>::group:<gid>`, `file:<id>::cell:<cid>`) */
  ownerKey: string | null;
  /** Base owner prefix (`file:<id>` or `draft:<tabId>`) */
  ownerPrefix: string | null;
  ownerKind: CodeLogicOwnerKind;
  ownerId: string;
  tabId: string;
  title: string;
  scope: CodeLogicGraphScope;
  scopeGroupId: string | null;
  scopeCellId: string | null;
  maximized: boolean;
  rightWidthPct: number;
  splitBottomPct: number;
  focusedNodeId: string | null;
  activeCursorCellId: string | null;
  activeCursorLine: number | null;
  cells: CodeLogicAnchorCellInput[];
  cellsDigest: string;
  revision: number;
}

function readStoredPct(
  key: string,
  fallback: number,
  min: number,
  max: number,
): number {
  if (typeof localStorage === 'undefined') return fallback;
  try {
    const raw = Number(localStorage.getItem(key));
    if (Number.isFinite(raw)) return Math.max(min, Math.min(max, raw));
  } catch {
    // ignore
  }
  return fallback;
}

function writeStoredPct(key: string, val: number): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(key, String(Math.round(val * 10) / 10));
  } catch {
    // ignore
  }
}

let dockState: LogicGraphDockState = {
  open: false,
  panelMode: 'logic-graph',
  ownerKey: null,
  ownerPrefix: null,
  ownerKind: 'draft',
  ownerId: '',
  tabId: '',
  title: '',
  scope: 'file',
  scopeGroupId: null,
  scopeCellId: null,
  maximized: false,
  rightWidthPct: readStoredPct(RIGHT_WIDTH_KEY, 44, 28, 66),
  splitBottomPct: readStoredPct(SPLIT_BOTTOM_KEY, 52, 24, 76),
  focusedNodeId: null,
  activeCursorCellId: null,
  activeCursorLine: null,
  cells: [],
  cellsDigest: '',
  revision: 0,
};

const listeners = new Set<() => void>();
const locateListeners = new Set<(payload: CodeLogicLocatePayload) => void>();
let pulseCounter = 1;

function emitDock(): void {
  for (const fn of listeners) fn();
}

function setDockState(
  updater: (prev: LogicGraphDockState) => LogicGraphDockState,
): void {
  dockState = updater(dockState);
  emitDock();
}

// Keep dock synchronized with FK cascade-delete and draft->file promotion events
if (typeof window !== 'undefined') {
  window.addEventListener(CODELAB_LOGIC_GRAPH_EVENT, (ev: Event) => {
    const detail = (ev as CustomEvent<LogicGraphStoreChangeDetail>).detail;
    if (!detail) return;

    if (detail.action === 'cascade-delete' || detail.action === 'delete') {
      const hitExact =
        Boolean(detail.ownerKey && dockState.ownerKey === detail.ownerKey) ||
        Boolean(
          detail.ownerKeys &&
          dockState.ownerKey &&
          detail.ownerKeys.includes(dockState.ownerKey),
        );
      const hitPrefix = Boolean(
        detail.ownerPrefix && dockState.ownerPrefix === detail.ownerPrefix,
      );
      if (hitExact || hitPrefix) {
        setDockState((prev) => ({
          ...prev,
          open: false,
          maximized: false,
          focusedNodeId: null,
          revision: prev.revision + 1,
        }));
      }
      return;
    }

    if (
      detail.action === 'promote' &&
      detail.promotedFromPrefix &&
      detail.promotedToPrefix &&
      dockState.ownerPrefix === detail.promotedFromPrefix
    ) {
      const nextFileId = detail.promotedToPrefix.startsWith('file:')
        ? detail.promotedToPrefix.slice(5)
        : dockState.ownerId;
      const suffix = dockState.ownerKey
        ? dockState.ownerKey.slice(detail.promotedFromPrefix.length)
        : '';
      setDockState((prev) => ({
        ...prev,
        ownerKind: 'file',
        ownerId: nextFileId,
        ownerPrefix: detail.promotedToPrefix!,
        ownerKey: `${detail.promotedToPrefix!}${suffix}`,
        revision: prev.revision + 1,
      }));
      return;
    }

    if (
      detail.action === 'upsert' &&
      detail.ownerKey &&
      dockState.ownerKey === detail.ownerKey
    ) {
      setDockState((prev) => ({ ...prev, revision: prev.revision + 1 }));
    }
  });
}

export function getLogicGraphDockState(): LogicGraphDockState {
  return dockState;
}

export function subscribeLogicGraphDock(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useLogicGraphDockState(): LogicGraphDockState {
  return useSyncExternalStore(
    subscribeLogicGraphDock,
    getLogicGraphDockState,
    getLogicGraphDockState,
  );
}

export interface OpenLogicGraphDockArgs {
  ownerKind: CodeLogicOwnerKind;
  ownerId: string;
  tabId: string;
  title: string;
  cells: CodeLogicAnchorCellInput[];
  scope?: CodeLogicGraphScope;
  scopeGroupId?: string | null;
  scopeCellId?: string | null;
  panelMode?: LogicGraphDockPanelMode;
  /** When true, explicitly builds & persists a static AST graph if none exists yet (default false — never manufacture stub boxes automatically). */
  autoBuildStatic?: boolean;
  forceStaticRebuild?: boolean;
}

/**
 * Opens the interactive Code Logic Graph dock for a file, composite analysis block, or cell.
 * Each scope persists independently under its composite storage key so switching scopes
 * never overwrites saved layouts or AI-refined semantic graphs.
 * When no graph has been drawn yet for a scope, opens cleanly to the empty blueprint launchpad
 * instead of fabricating a stub diagram unless `autoBuildStatic` or `forceStaticRebuild` is requested.
 */
export function openLogicGraphDock(args: OpenLogicGraphDockArgs): void {
  const scope: CodeLogicGraphScope = args.scope ?? 'file';
  const scopeGroupId = scope === 'group' ? (args.scopeGroupId ?? null) : null;
  const scopeCellId = scope === 'cell' ? (args.scopeCellId ?? null) : null;
  const targetId =
    scope === 'group' ? scopeGroupId : scope === 'cell' ? scopeCellId : null;
  const ownerPrefix = makeLogicGraphOwnerKey(args.ownerKind, args.ownerId);
  const storageKey = makeLogicGraphStorageKey(
    args.ownerKind,
    args.ownerId,
    scope,
    targetId,
  );

  const existing = getLogicGraphByOwnerKey(storageKey);
  if (args.forceStaticRebuild || (!existing && args.autoBuildStatic)) {
    const built = buildStaticCodeLogicGraph({
      ownerKind: args.ownerKind,
      ownerId: args.ownerId,
      title: args.title,
      cells: args.cells,
      scope,
      scopeGroupId,
      scopeCellId,
      direction: existing?.direction ?? 'LR',
    });
    if (built.nodes.length > 0) {
      saveLogicGraph(built);
    }
  }

  setDockState((prev) => ({
    ...prev,
    open: true,
    panelMode: args.panelMode ?? prev.panelMode,
    ownerKind: args.ownerKind,
    ownerId: args.ownerId,
    ownerPrefix,
    ownerKey: storageKey,
    tabId: args.tabId,
    title: args.title,
    scope,
    scopeGroupId,
    scopeCellId,
    focusedNodeId: prev.ownerKey === storageKey ? prev.focusedNodeId : null,
    cells: args.cells,
    cellsDigest: computeCellsSourceDigest(args.cells),
    revision: prev.revision + 1,
  }));
}

export function closeLogicGraphDock(): void {
  const prevTabId = dockState.tabId;
  const prevPrefix = dockState.ownerPrefix;
  setDockState((prev) => ({
    ...prev,
    open: false,
    maximized: false,
    focusedNodeId: null,
  }));
  if (prevTabId || prevPrefix) {
    clearLocateCodeAnchor(prevTabId, prevPrefix ?? '');
  }
}

export function setLogicGraphDockPanelMode(
  panelMode: LogicGraphDockPanelMode,
): void {
  setDockState((prev) =>
    prev.panelMode === panelMode ? prev : { ...prev, panelMode },
  );
}

export function toggleLogicGraphMaximized(): void {
  setDockState((prev) => ({ ...prev, maximized: !prev.maximized }));
}

export function setLogicGraphRightWidthPct(pct: number): void {
  const clamped = Math.max(28, Math.min(66, pct));
  writeStoredPct(RIGHT_WIDTH_KEY, clamped);
  setDockState((prev) => ({ ...prev, rightWidthPct: clamped }));
}

export function setLogicGraphSplitBottomPct(pct: number): void {
  const clamped = Math.max(24, Math.min(76, pct));
  writeStoredPct(SPLIT_BOTTOM_KEY, clamped);
  setDockState((prev) => ({ ...prev, splitBottomPct: clamped }));
}

/**
 * Digest-gated cell synchronization: only emits a store update when cell source
 * or execution status actually changes, avoiding redundant drift audits during UI interactions.
 */
export function syncLogicGraphLiveCells(
  tabId: string,
  ownerPrefix: string,
  title: string,
  cells: CodeLogicAnchorCellInput[],
): void {
  if (!dockState.open) return;
  if (dockState.tabId !== tabId && dockState.ownerPrefix !== ownerPrefix)
    return;
  const nextDigest = `${computeCellsSourceDigest(cells)}|${cells
    .map(
      (c) =>
        `${c.status ?? ''}:${c.durationMs ?? ''}:${c.runtimeTelemetry?.statementTimings.length ?? 0}:${c.runtimeTelemetry?.varSnapshots.length ?? 0}:${c.runtimeTelemetry?.errorLine ?? ''}`,
    )
    .join(',')}`;
  if (
    nextDigest === dockState.cellsDigest &&
    (dockState.scope !== 'file' || title === dockState.title)
  ) {
    return;
  }
  setDockState((prev) => ({
    ...prev,
    title: prev.scope === 'file' ? title : prev.title,
    cells,
    cellsDigest: nextDigest,
  }));
}

export function setLogicGraphFocusedNode(nodeId: string | null): void {
  if (dockState.focusedNodeId === nodeId) return;
  setDockState((prev) => ({ ...prev, focusedNodeId: nodeId }));
}

type SelectionListener = (
  tab: string,
  cell: string,
  start: number,
  end: number,
) => void;
const selectionListeners = new Set<SelectionListener>();
export function subscribeStepSelection(fn: SelectionListener) {
  selectionListeners.add(fn);
  return () => {
    selectionListeners.delete(fn);
  };
}

export function reportCodeCursorPosition(
  tabId: string,
  cellId: string,
  line: number,
  selection?: readonly [number, number],
): void {
  if (!dockState.open || dockState.tabId !== tabId) return;
  if (selection && dockState.panelMode === 'step-through') {
    for (const fn of selectionListeners)
      fn(tabId, cellId, selection[0], selection[1]);
  }
  if (
    dockState.activeCursorCellId === cellId &&
    dockState.activeCursorLine === line
  ) {
    return;
  }
  setDockState((prev) => ({
    ...prev,
    activeCursorCellId: cellId,
    activeCursorLine: line,
  }));
}

export function dispatchLocateCodeAnchor(
  payload: Omit<CodeLogicLocatePayload, 'pulseId'>,
): void {
  const full: CodeLogicLocatePayload = {
    mode: 'selected',
    scroll: payload.mode === 'hover' ? false : true,
    ...payload,
    pulseId: ++pulseCounter,
  };
  for (const fn of locateListeners) fn(full);
}

export function clearLocateCodeAnchor(
  tabId: string,
  ownerPrefix: string,
  mode: 'selected' | 'hover' | 'all' = 'all',
): void {
  const full: CodeLogicLocatePayload = {
    tabId,
    ownerPrefix,
    cellId: '',
    startLine: 1,
    endLine: 1,
    mode: mode === 'hover' ? 'hover' : 'clear',
    scroll: false,
    pulseId: ++pulseCounter,
  };
  for (const fn of locateListeners) fn(full);
}

export function subscribeLocateCodeAnchor(
  listener: (payload: CodeLogicLocatePayload) => void,
): () => void {
  locateListeners.add(listener);
  return () => {
    locateListeners.delete(listener);
  };
}
