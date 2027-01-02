import { useAgentPage } from '../agent/active-page';
import { ViewportIndex } from '../performance/spatial/viewport-index';
import { latestFrame } from '../performance/scheduler/interaction-scheduler';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useId,
  useRef,
  useState,
  type DragEvent as ReactDragEvent,
  type ClipboardEvent as ReactClipboardEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { isTauri } from '@tauri-apps/api/core';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import { open as openFileDialog } from '@tauri-apps/plugin-dialog';
import type { Theme } from '../app/app-storage';
import type {
  EpubBookDocument,
  MapDocument,
  PdfBookDocument,
} from '../library/library';
import { literatureApi } from '../literature/literature-api';
import type { PaperItem } from '../literature/types';
import { playerApi } from '../player/player-api';
import type { VideoItem } from '../player/types';
import { useSidebarCollapseShortcut } from '../components/WorkspaceSidebarRail';
import { browserApi, isTauriDesktopRuntime } from '../browser/browser-api';
import { WhiteboardViews, clampZoom, fitWhiteboard } from './whiteboard-view';
import { boardChanges } from './whiteboard-recovery';
import { WhiteboardRecovery } from './WhiteboardRecovery';
import { WhiteboardFileMenu } from './WhiteboardFileMenu';
import {
  extractWhiteboardLinks,
  parseWhiteboardBackup,
  parseWhiteboardDocument,
  whiteboardApi,
} from './whiteboard-api';
import {
  cloneWhiteboardChildCanvas,
  describeWhiteboardHierarchy,
  readWhiteboardCanvas,
  restoreWhiteboardCanvasNodes,
  syncWhiteboardChildEntry,
  walkWhiteboardNodes,
  whiteboardCanvasTrail,
  writeWhiteboardCanvas,
} from './whiteboard-hierarchy';
import { WhiteboardFilesPanel } from './WhiteboardFilesPanel';
import { WhiteboardNodeActions } from './WhiteboardNodeActions';
import {
  whiteboardToMindmapMarkdown,
  whiteboardToPng,
  whiteboardToSvg,
} from './whiteboard-export';
import { readExcalidraw, writeExcalidraw } from './whiteboard-excalidraw';
import { WhiteboardGpuUnderlay } from './engine';
import {
  WhiteboardInspector,
  type WhiteboardInspectorAction,
} from './WhiteboardInspector';
import {
  layoutMindmap,
  layoutMindmapComponents,
  mindmapForest,
  mindmapNeighbor,
  hiddenMindmapNodes,
  managedBranchIds,
  placeNewMindmapChild,
} from './whiteboard-mindmap';
import {
  computeContentBounds,
  computeEdgePath,
  edgeMatchesNode,
  findGroupChildIds,
  getNodeAnchorPoint,
  lassoPolygonPath,
  minimapPointToWorld,
  normalizeWebEmbedUrl,
  pickNearestSide,
  pointsToSmoothSvgPath,
  rectIntersects,
  rectIntersectsPolygon,
  simplifyPoints,
  strokeHitTest,
  webEmbedHostLabel,
  type Point2D,
  type Rect2D,
} from './whiteboard-geometry';
import {
  WHITEBOARD_PEN_COLORS,
  WHITEBOARD_FIELD_TEMPLATES,
  type WhiteboardCanvasMode,
  type WhiteboardColorTone,
  type WhiteboardDocument,
  type WhiteboardEdge,
  type WhiteboardEntityRef,
  type WhiteboardEraserMode,
  type WhiteboardFocusRequest,
  type WhiteboardNode,
  type WhiteboardPaperPattern,
  type WhiteboardPenNib,
  type WhiteboardSide,
  type WhiteboardStroke,
  type WhiteboardStrokePoint,
  type WhiteboardSummary,
  type WhiteboardTool,
} from './whiteboard-types';
import {
  buildSnappedLinePoints,
  computeStrokesBounds,
  eraseStrokePartially,
  recognizeSnappedShape,
  scaleStrokes,
  stabilizeStrokePoint,
  strokeIntersectsPolygon,
  strokeIntersectsRect,
  translateStrokes,
  type StabilizerSample,
} from './whiteboard-ink';
import {
  IconClose,
  IconCollapse,
  IconCopyImage,
  IconEdge,
  IconEraser,
  IconFieldCard,
  IconFit,
  IconFountainPen,
  IconGlobe,
  IconGrid,
  IconGroupFrame,
  IconHighlighter,
  IconImage,
  IconLasso,
  IconMemoCard,
  IconMindmap,
  IconNoteCard,
  IconPan,
  IconPen,
  IconPlus,
  IconRedo,
  IconRefresh,
  IconResources,
  IconSelect,
  IconText,
  IconTrash,
  IconUndo,
} from './WhiteboardIcons';
import {
  WhiteboardNodeCard,
  type WhiteboardLinkSuggestion,
} from './WhiteboardNodeCard';
import {
  WB_DRAG_REF_MIME,
  WhiteboardResourceDrawer,
} from './WhiteboardResourceDrawer';
import { WhiteboardSaveQueue } from './whiteboard-save-queue';
import {
  arrangeWhiteboardNodes,
  connectorTarget,
  placeWhiteboardInsert,
  whiteboardSelection,
  type WhiteboardArrangeAction,
} from './whiteboard-editing';
import {
  collectWhiteboardDrafts,
  deferWhiteboardDraft,
  removeWhiteboardDraft,
  writeWhiteboardDraft,
  listWhiteboardLibrary,
  saveWhiteboardLibraryItem,
  deleteWhiteboardLibraryItem,
  type WhiteboardDraft,
  type WhiteboardLibraryItem,
} from './whiteboard-drafts';
import { WhiteboardStrokeLayer } from './WhiteboardStrokeLayer';
import { WhiteboardPrimitive } from './WhiteboardPrimitive';
import {
  WhiteboardInsertPanel,
  type WhiteboardInsertSection,
} from './WhiteboardInsertPanel';
import { isWhiteboardShape, WHITEBOARD_SHAPES } from './whiteboard-primitives';
import {
  clipboardWhiteboardImages,
  isWhiteboardImageName,
  layoutWhiteboardImages,
  openWhiteboardImage,
  readLocalWhiteboardImage,
  WHITEBOARD_IMAGE_ACCEPT,
  WHITEBOARD_IMAGE_EXTENSIONS,
} from './whiteboard-images';
import './whiteboard-workspace.css';

export interface WhiteboardWorkspaceProps {
  active: boolean;
  theme: Theme;
  documents: readonly MapDocument[];
  books: readonly EpubBookDocument[];
  pdfBooks: readonly PdfBookDocument[];
  focusRequest: WhiteboardFocusRequest | null;
  onFocusRequestHandled: (id: number) => void;
  onOpenEntityRef: (
    ref: WhiteboardEntityRef,
    options?: { split?: boolean },
  ) => void;
  onExportMindmap: (markdown: string, title: string) => void;
}

interface BoardSnapshot {
  nodes: WhiteboardNode[];
  edges: WhiteboardEdge[];
  strokes: WhiteboardStroke[];
}

const MAX_HISTORY = 80;
const COMPACT_WHITEBOARD_QUERY = '(max-width: 800px)';

const TONE_EDGE_COLOR_LIGHT: Record<WhiteboardColorTone, string> = {
  neutral: '#475569',
  sapphire: '#2563eb',
  emerald: '#16a34a',
  amber: '#d97706',
  violet: '#7c3aed',
  rose: '#dc2626',
};

const TONE_EDGE_COLOR_DARK: Record<WhiteboardColorTone, string> = {
  neutral: '#cbd5e1',
  sapphire: '#38bdf8',
  emerald: '#4ade80',
  amber: '#fbbf24',
  violet: '#c084fc',
  rose: '#f43f5e',
};

const DEFAULT_BRANCH_TONE: WhiteboardColorTone = 'sapphire';

function resolveChildNodeTone(
  parentNode?: WhiteboardNode,
): WhiteboardColorTone {
  if (
    parentNode &&
    parentNode.tone !== 'neutral' &&
    parentNode.visual !== 'root'
  ) {
    return parentNode.tone;
  }
  return DEFAULT_BRANCH_TONE;
}

function makeId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

function downloadWhiteboardFile(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function isEditableEventTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return (
    tag === 'INPUT' ||
    tag === 'TEXTAREA' ||
    tag === 'SELECT' ||
    target.isContentEditable
  );
}

function clampCardScale(s: number): number {
  return Math.max(0.45, Math.min(3.0, s));
}

function createFieldNode(
  x: number,
  y: number,
  width = 216,
  height = 74,
  zIndex = 1,
  scale = 1,
  tone: WhiteboardColorTone = 'sapphire',
): WhiteboardNode {
  const s = clampCardScale(scale);
  return {
    id: makeId('node'),
    type: 'field',
    visual: 'box',
    x: Math.round(x),
    y: Math.round(y),
    width: Math.max(Math.round(140 * s), Math.round(width)),
    height: Math.max(Math.round(58 * s), Math.round(height)),
    title: '',
    tone,
    zIndex,
    scale: s,
    fields: [],
  };
}

function createNoteNode(
  x: number,
  y: number,
  width = 148,
  height = 34,
  zIndex = 1,
  scale = 1,
  tone: WhiteboardColorTone = 'sapphire',
  visual: WhiteboardNode['visual'] = 'branch',
): WhiteboardNode {
  const s = clampCardScale(scale);
  return {
    id: makeId('node'),
    type: 'note',
    visual,
    x: Math.round(x),
    y: Math.round(y),
    width: Math.max(Math.round(88 * s), Math.round(width)),
    height: Math.max(Math.round(30 * s), Math.round(height)),
    title: '',
    tone,
    zIndex,
    scale: s,
    markdown: '',
  };
}

function createMemoNode(
  x: number,
  y: number,
  width = 178,
  height = 44,
  zIndex = 1,
  scale = 1,
  tone: WhiteboardColorTone = 'amber',
): WhiteboardNode {
  const s = clampCardScale(scale);
  return {
    id: makeId('memo'),
    type: 'memo',
    visual: 'box',
    x: Math.round(x),
    y: Math.round(y),
    width: Math.max(Math.round(122 * s), Math.round(width)),
    height: Math.max(Math.round(38 * s), Math.round(height)),
    title: '',
    tone,
    zIndex,
    scale: s,
    markdown: '',
  };
}

function createGroupNode(
  x: number,
  y: number,
  width = 360,
  height = 240,
  zIndex = 0,
): WhiteboardNode {
  return {
    id: makeId('group'),
    type: 'group',
    x: Math.round(x),
    y: Math.round(y),
    width: Math.max(180, Math.round(width)),
    height: Math.max(120, Math.round(height)),
    title: '',
    tone: 'neutral',
    zIndex,
  };
}

function createRefNode(
  ref: WhiteboardEntityRef,
  x: number,
  y: number,
  zIndex = 1,
): WhiteboardNode {
  const toneByKind: Record<WhiteboardEntityRef['kind'], WhiteboardColorTone> = {
    doc: 'sapphire',
    mindmap: 'emerald',
    video: 'rose',
    ebook: 'amber',
    paper: 'violet',
  };
  const isVideo = ref.kind === 'video';
  return {
    id: makeId('ref'),
    type: 'ref',
    visual: isVideo ? 'box' : 'branch',
    x: Math.round(x),
    y: Math.round(y),
    width: isVideo
      ? 248
      : Math.min(260, Math.max(140, ref.label.length * 12 + 56)),
    height: isVideo ? 196 : 32,
    title: ref.label,
    tone: toneByKind[ref.kind] ?? 'sapphire',
    zIndex,
    scale: 1,
    entityRef: ref,
    markdown: '',
  };
}

function createWebNode(
  x: number,
  y: number,
  zIndex = 1,
  url = '',
): WhiteboardNode {
  return {
    id: makeId('web'),
    type: 'web',
    visual: 'box',
    x: Math.round(x),
    y: Math.round(y),
    width: 560,
    height: 380,
    title: url ? webEmbedHostLabel(url) : '嵌入网页',
    tone: 'neutral',
    zIndex,
    scale: 1,
    autoSize: false,
    url,
  };
}

export default function WhiteboardWorkspace({
  active,
  theme,
  documents,
  books,
  pdfBooks,
  focusRequest,
  onFocusRequestHandled,
  onOpenEntityRef,
  onExportMindmap,
}: WhiteboardWorkspaceProps) {
  const markerPrefix = useId().replace(/:/g, '');
  const [boards, setBoards] = useState<WhiteboardSummary[]>([]);
  const [doc, setDoc] = useState<WhiteboardDocument | null>(null);
  const [canvasPath, setCanvasPath] = useState<string[]>([]);
  const [canvasInputFocused, setCanvasInputFocused] = useState(false);
  const [loadingBoard, setLoadingBoard] = useState(false);
  const [boardError, setBoardError] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<WhiteboardSummary | null>(
    null,
  );
  const [viewportSize, setViewportSize] = useState({ width: 0, height: 0 });
  const [saveState, setSaveState] = useState<'saved' | 'saving' | 'error'>(
    'saved',
  );
  const [pendingDrafts, setPendingDrafts] = useState<WhiteboardDraft[]>([]);
  const [restoring, setRestoring] = useState(false);
  const restoringRef = useRef(false);
  const [views] = useState(() => new WhiteboardViews());
  // A manual import still has its own explicit preview. Local drafts never block editing.
  const [recovery, setRecovery] = useState<{
    scene: WhiteboardDocument;
    canReplace: boolean;
    external?: boolean;
    notices?: string[];
  } | null>(null);
  const [exportNotices, setExportNotices] = useState<string[]>([]);
  const [expandedWebNodeId, setExpandedWebNodeId] = useState<string | null>(
    null,
  );
  const [expandedWebUrlDraft, setExpandedWebUrlDraft] = useState('');
  const [expandedWebUrlError, setExpandedWebUrlError] = useState<string | null>(
    null,
  );
  const [expandedWebReloadNonce, setExpandedWebReloadNonce] = useState(0);
  const [showBoardsRail, setShowBoardsRail] = useState(
    () => !window.matchMedia(COMPACT_WHITEBOARD_QUERY).matches,
  );
  const toggleBoardsRail = useCallback(() => setShowBoardsRail((v) => !v), []);
  useSidebarCollapseShortcut(toggleBoardsRail, active, 'whiteboard');
  const [showResourceDrawer, setShowResourceDrawer] = useState(
    () => !window.matchMedia(COMPACT_WHITEBOARD_QUERY).matches,
  );
  const [showGrid, setShowGrid] = useState(true);
  const [showCanvasSearch, setShowCanvasSearch] = useState(false);
  const [canvasQuery, setCanvasQuery] = useState('');
  const [libraryItems, setLibraryItems] = useState<WhiteboardLibraryItem[]>([]);
  const [insertSection, setInsertSection] =
    useState<WhiteboardInsertSection | null>(null);
  const [imageImportNotice, setImageImportNotice] = useState<{
    text: string;
    pending: boolean;
  } | null>(null);
  const [isImageDropTarget, setIsImageDropTarget] = useState(false);
  const imageImportRef = useRef<AbortController | null>(null);
  const imagePickerOpenRef = useRef(false);
  useEffect(() => {
    const compact = window.matchMedia(COMPACT_WHITEBOARD_QUERY);
    const closeOverlays = (event: MediaQueryListEvent) => {
      if (!event.matches) return;
      setShowBoardsRail(false);
      setShowResourceDrawer(false);
    };
    compact.addEventListener('change', closeOverlays);
    return () => compact.removeEventListener('change', closeOverlays);
  }, []);

  // Tools & drawing settings
  const [canvasMode, setCanvasMode] = useState<WhiteboardCanvasMode>('diagram');
  const [tool, setTool] = useState<WhiteboardTool>('select');
  const [spacePressed, setSpacePressed] = useState(false);
  const [penColor, setPenColor] = useState<string>(
    WHITEBOARD_PEN_COLORS[0].value,
  );
  const [penWidth, setPenWidth] = useState<number>(3);
  const [penNib, setPenNib] = useState<WhiteboardPenNib>('fountain');
  const [stabilizerOn, setStabilizerOn] = useState<boolean>(true);
  const [eraserMode, setEraserMode] = useState<WhiteboardEraserMode>('partial');
  const [snapToast, setSnapToast] = useState<string | null>(null);
  const snapTimerRef = useRef<number | null>(null);
  const snapToastTimerRef = useRef<number | null>(null);

  const clearSnapTimer = useCallback(() => {
    if (snapTimerRef.current !== null) {
      window.clearTimeout(snapTimerRef.current);
      snapTimerRef.current = null;
    }
  }, []);

  const flashSnapToast = useCallback((label: string) => {
    setSnapToast(label);
    if (snapToastTimerRef.current !== null) {
      window.clearTimeout(snapToastTimerRef.current);
    }
    snapToastTimerRef.current = window.setTimeout(() => {
      snapToastTimerRef.current = null;
      setSnapToast(null);
    }, 1500);
  }, []);

  // Selection & focus highlight
  const [selectedNodeIds, setSelectedNodeIds] = useState<string[]>([]);
  const [selectedStrokeIds, setSelectedStrokeIds] = useState<string[]>([]);
  const selectedStrokeIdsRef = useRef<string[]>([]);
  useEffect(() => {
    selectedStrokeIdsRef.current = selectedStrokeIds;
  }, [selectedStrokeIds]);
  const [autoFocusNodeId, setAutoFocusNodeId] = useState<string | null>(null);
  const [nodeEditRequest, setNodeEditRequest] = useState<{
    id: number;
    nodeId: string;
    target: 'title' | 'new-field' | 'memo-title';
  } | null>(null);
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);
  const [focusedPulseNodeId, setFocusedPulseNodeId] = useState<string | null>(
    null,
  );

  // Undo/Redo stacks
  const [undoStack, setUndoStack] = useState<BoardSnapshot[]>([]);
  const [redoStack, setRedoStack] = useState<BoardSnapshot[]>([]);

  // External resources (Player videos + Literature papers)
  const [videos, setVideos] = useState<VideoItem[]>([]);
  const [papers, setPapers] = useState<PaperItem[]>([]);
  const [loadingExternal, setLoadingExternal] = useState(false);
  const [externalError, setExternalError] = useState<string | null>(null);

  // Live interaction states
  const [isPanning, setIsPanning] = useState(false);
  const [isDraggingNode, setIsDraggingNode] = useState(false);
  const [drawBoxPreview, setDrawBoxPreview] = useState<Rect2D | null>(null);
  const [marqueeRect, setMarqueeRect] = useState<Rect2D | null>(null);
  const [lassoPoints, setLassoPoints] = useState<Point2D[] | null>(null);
  const [liveStroke, setLiveStroke] = useState<WhiteboardStroke | null>(null);
  const [connectDraft, setConnectDraft] = useState<{
    fromNodeId: string;
    fromSide: WhiteboardSide;
    fromPoint: Point2D;
    cursorWorld: Point2D;
    target?: { nodeId: string; side: WhiteboardSide };
  } | null>(null);

  const viewportRef = useRef<HTMLDivElement | null>(null);
  const docRef = useRef<WhiteboardDocument | null>(null);
  const canvasNavigation = useRef<{
    root: WhiteboardDocument;
    path: string[];
  } | null>(null);
  const canvasSessions = useRef(
    new Map<
      string,
      {
        undo: BoardSnapshot[];
        redo: BoardSnapshot[];
        selection: string[];
      }
    >(),
  );
  const canvasUi = useRef({
    undo: undoStack,
    redo: redoStack,
    selection: selectedNodeIds,
  });
  useEffect(() => {
    canvasUi.current = {
      undo: undoStack,
      redo: redoStack,
      selection: selectedNodeIds,
    };
  }, [undoStack, redoStack, selectedNodeIds]);
  const documentsRef = useRef(documents);
  const initializedRef = useRef(false);
  const saveTimerRef = useRef<number | null>(null);
  const draftTimerRef = useRef<number | null>(null);
  const draftSessionRef = useRef(makeId('draft'));
  const savedUpdatedAtRef = useRef(0);
  const waitingForRecoveryRef = useRef(false);
  const backupInputRef = useRef<HTMLInputElement>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const dirtyRef = useRef(false);
  const saveQueueRef = useRef(new WhiteboardSaveQueue());
  const saveRevisionRef = useRef(0);
  const savingRef = useRef<{
    id: string;
    revision: number;
    result: Promise<boolean>;
  } | null>(null);
  const loadRequestRef = useRef(0);
  const failedLoadRef = useRef<string | null>(null);
  const mountedRef = useRef(true);
  const emptyStrokes = useMemo<WhiteboardStroke[]>(() => [], []);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      loadRequestRef.current += 1;
      initializedRef.current = false;
      clearSnapTimer();
      if (snapToastTimerRef.current !== null) {
        window.clearTimeout(snapToastTimerRef.current);
        snapToastTimerRef.current = null;
      }
    };
  }, [clearSnapTimer]);
  // Pointer gesture ref (keeps move listeners allocation-light)
  const gestureRef = useRef<
    | { kind: 'pan'; startClient: Point2D; startViewport: Point2D }
    | {
        kind: 'drag-nodes';
        startWorld: Point2D;
        initialPositions: Map<string, Point2D>;
        historyPushed: boolean;
      }
    | {
        kind: 'drag-strokes';
        strokeIds: Set<string>;
        startWorld: Point2D;
        initialStrokes: WhiteboardStroke[];
        historyPushed: boolean;
      }
    | {
        kind: 'scale-strokes';
        strokeIds: Set<string>;
        handle: 'nw' | 'ne' | 'sw' | 'se';
        anchor: Point2D;
        startBounds: Rect2D;
        initialStrokes: WhiteboardStroke[];
        historyPushed: boolean;
      }
    | {
        kind: 'resize-node';
        nodeId: string;
        nodeType: WhiteboardNode['type'];
        mode: 'proportional' | 'width';
        startWorld: Point2D;
        startW: number;
        startH: number;
        startScale: number;
        minimumWidth: number;
        historyPushed: boolean;
      }
    | {
        kind: 'draw-box';
        boxType:
          | Extract<
              WhiteboardTool,
              'field' | 'note' | 'memo' | 'group' | 'text'
            >
          | keyof typeof WHITEBOARD_SHAPES;
        startWorld: Point2D;
      }
    | { kind: 'marquee'; startWorld: Point2D }
    | {
        kind: 'lasso';
        points: Point2D[];
        additive: boolean;
        baseSelection: string[];
        baseStrokeSelection: string[];
      }
    | {
        kind: 'stroke';
        points: WhiteboardStrokePoint[];
        rawPoints: WhiteboardStrokePoint[];
        lastSample: StabilizerSample;
        isStylus: boolean;
        snapped: boolean;
      }
    | { kind: 'erase'; erasedAny: boolean }
    | {
        kind: 'bend-edge';
        edgeId: string;
        index: number;
        historyPushed: boolean;
      }
    | {
        kind: 'connect';
        fromNodeId: string;
        fromSide: WhiteboardSide;
        fromPoint: Point2D;
        rebind?: { edgeId: string; end: 'from' | 'to' };
      }
    | null
  >(null);

  useLayoutEffect(() => {
    docRef.current = doc;
    if (doc) views.remember(doc.viewport);
  }, [doc, views]);
  useEffect(() => {
    if (!active) {
      setInsertSection(null);
      return;
    }
    void listWhiteboardLibrary()
      .then(setLibraryItems)
      .catch(() => undefined);
  }, [active]);

  useEffect(() => {
    documentsRef.current = documents;
  }, [documents]);

  // ─── External Resource Loading (Player + Literature) ──────────────────────

  const loadExternalResources = useCallback(async () => {
    setLoadingExternal(true);
    try {
      const [histRes, feedRes, papersRes] = await Promise.allSettled([
        playerApi.history(40, 0),
        playerApi.feed({ limit: 40 }),
        literatureApi.list({}),
      ]);
      setExternalError(
        [histRes, feedRes, papersRes].some(
          (result) => result.status === 'rejected',
        )
          ? '部分播放器或论文素材暂时不可用，可刷新重试。'
          : null,
      );
      const mergedVideos: VideoItem[] = [];
      const seenVid = new Set<string>();
      for (const res of [histRes, feedRes]) {
        if (res.status === 'fulfilled' && Array.isArray(res.value)) {
          for (const v of res.value) {
            if (!seenVid.has(v.videoId)) {
              seenVid.add(v.videoId);
              mergedVideos.push(v);
            }
          }
        }
      }
      setVideos(mergedVideos);
      if (papersRes.status === 'fulfilled' && Array.isArray(papersRes.value)) {
        setPapers(papersRes.value);
      }
    } finally {
      setLoadingExternal(false);
    }
  }, []);

  // Build searchable [[...]] suggestions across all Seamind content types
  const linkSuggestions = useMemo<WhiteboardLinkSuggestion[]>(() => {
    const list: WhiteboardLinkSuggestion[] = [];
    for (const d of documents) {
      list.push({
        kind: d.kind === 'mindmap' ? 'mindmap' : 'doc',
        targetRef: d.relativePath,
        label: d.title,
        subtitle: d.category || d.relativePath,
        insertText: d.title,
      });
    }
    for (const v of videos) {
      const sec = Math.floor(v.progressSeconds ?? 0);
      list.push({
        kind: 'video',
        targetRef: v.videoId,
        label: v.title || v.videoId,
        subtitle: v.channelName ?? undefined,
        startSeconds: sec,
        insertText:
          sec > 0
            ? `video:${v.videoId}#${sec}|${v.title || v.videoId}`
            : `video:${v.videoId}|${v.title || v.videoId}`,
      });
    }
    for (const b of books) {
      list.push({
        kind: 'ebook',
        targetRef: b.relativePath,
        label: b.title,
        subtitle: b.category || 'EPUB',
        insertText: `ebook:${b.relativePath}|${b.title}`,
      });
    }
    for (const p of pdfBooks) {
      list.push({
        kind: 'ebook',
        targetRef: p.relativePath,
        label: p.title,
        subtitle: p.category || 'PDF',
        insertText: `ebook:${p.relativePath}|${p.title}`,
      });
    }
    for (const paper of papers) {
      list.push({
        kind: 'paper',
        targetRef: paper.id,
        label: paper.title,
        subtitle: paper.venue ?? undefined,
        insertText: `paper:${paper.id}|${paper.title}`,
      });
    }
    return list;
  }, [books, documents, papers, pdfBooks, videos]);

  // ─── Persistence & Board Loading ──────────────────────────────────────────

  const checkpoint = useCallback(
    (scene: WhiteboardDocument, revision: number): WhiteboardDraft => ({
      boardId: scene.id,
      baseUpdatedAt: savedUpdatedAtRef.current,
      savedAt: Date.now(),
      token: `${draftSessionRef.current}:${revision}`,
      scene,
    }),
    [],
  );

  const wholeBoard = useCallback((activeBoard: WhiteboardDocument) => {
    const navigation = canvasNavigation.current;
    return navigation
      ? writeWhiteboardCanvas(navigation.root, navigation.path, activeBoard)
      : writeWhiteboardCanvas(activeBoard, [], activeBoard);
  }, []);

  const resetCanvasNavigation = useCallback(() => {
    canvasNavigation.current = null;
    canvasSessions.current.clear();
    setCanvasPath([]);
  }, []);

  const openCanvasView = useCallback(
    (root: WhiteboardDocument, reset = false) => {
      resetCanvasNavigation();
      const remembered = views.begin(root.id, reset);
      const path =
        whiteboardCanvasTrail(root, remembered).length === remembered.length
          ? remembered
          : [];
      canvasNavigation.current = path.length ? { root, path } : null;
      setCanvasPath(path);
      const current = views.open(
        readWhiteboardCanvas(root, path),
        path,
        viewportRef.current,
      );
      docRef.current = current;
      setDoc(current);
      return current;
    },
    [resetCanvasNavigation, views],
  );

  const flushSaveNow = useCallback(
    async (targetDoc?: WhiteboardDocument | null): Promise<boolean> => {
      const activeBoard = targetDoc ?? docRef.current;
      if (!activeBoard || !dirtyRef.current) return true;
      const revision = saveRevisionRef.current;
      const saving = savingRef.current;
      if (saving?.id === activeBoard.id && saving.revision === revision)
        return saving.result;
      const current = wholeBoard(activeBoard);
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
      if (draftTimerRef.current !== null) {
        window.clearTimeout(draftTimerRef.current);
        draftTimerRef.current = null;
      }
      if (mountedRef.current) setSaveState('saving');
      const links = extractWhiteboardLinks(current, documentsRef.current);
      const draft = checkpoint(current, revision);
      const staged = writeWhiteboardDraft(draft).catch(() => undefined);
      const result = saveQueueRef.current.run(async () => {
        try {
          const summary = await whiteboardApi.save(
            current.id,
            current.title.trim() || '未命名白板',
            current.category || '默认白板',
            JSON.stringify(current),
            links,
            savedUpdatedAtRef.current,
          );
          if (docRef.current?.id === current.id)
            savedUpdatedAtRef.current = summary.updatedAt;
          await staged
            .then(() => removeWhiteboardDraft(current.id, draft.token))
            .catch(() => undefined);
          if (!mountedRef.current) return true;
          if (docRef.current?.id === current.id) {
            // Acknowledging an older snapshot must never clear newer pending edits.
            const clean = saveRevisionRef.current === revision;
            dirtyRef.current = !clean;
            setSaveState(clean ? 'saved' : 'saving');
            setBoardError(null);
          }
          setBoards((prev) =>
            [summary, ...prev.filter((b) => b.id !== summary.id)].sort(
              (a, b) => b.updatedAt - a.updatedAt,
            ),
          );
          return true;
        } catch (error) {
          if (mountedRef.current && docRef.current?.id === current.id) {
            setSaveState('error');
            setBoardError(
              `保存失败，编辑内容仍保留在当前白板：${String(error)}`,
            );
          }
          return false;
        }
      });
      savingRef.current = { id: current.id, revision, result };
      try {
        return await result;
      } finally {
        if (savingRef.current?.result === result) savingRef.current = null;
      }
    },
    [checkpoint, wholeBoard],
  );

  const scheduleAutosave = useCallback(() => {
    if (waitingForRecoveryRef.current) return;
    saveRevisionRef.current += 1;
    dirtyRef.current = true;
    setSaveState('saving');
    if (draftTimerRef.current === null) {
      draftTimerRef.current = window.setTimeout(() => {
        draftTimerRef.current = null;
        const current = docRef.current;
        if (current && dirtyRef.current) {
          void writeWhiteboardDraft(
            checkpoint(wholeBoard(current), saveRevisionRef.current),
          ).catch(() => undefined);
        }
      }, 140);
    }
    if (saveTimerRef.current !== null)
      window.clearTimeout(saveTimerRef.current);
    saveTimerRef.current = window.setTimeout(() => {
      saveTimerRef.current = null;
      void flushSaveNow();
    }, 520);
  }, [checkpoint, flushSaveNow, wholeBoard]);

  const openBoardById = useCallback(
    async (boardId: string): Promise<WhiteboardDocument | null> => {
      const request = ++loadRequestRef.current;
      setLoadingBoard(true);
      try {
        if (
          dirtyRef.current &&
          docRef.current &&
          !(await flushSaveNow(docRef.current))
        )
          return null;
        if (request !== loadRequestRef.current || dirtyRef.current) return null;
        const record = await whiteboardApi.load(boardId);
        const parsed = parseWhiteboardDocument(record);
        let historyError = '';
        const drafts = await collectWhiteboardDrafts(boardId).catch(() => {
          historyError = '暂时无法读取本地草稿，已保留原有数据。';
          return [];
        });
        if (
          request !== loadRequestRef.current ||
          !mountedRef.current ||
          dirtyRef.current
        )
          return null;
        const pending: WhiteboardDraft[] = [];
        for (const draft of drafts) {
          try {
            if (
              draft.boardId !== boardId ||
              draft.scene.id !== boardId ||
              !draft.token
            )
              throw new Error('Invalid draft');
            if (!boardChanges(parsed, draft.scene).length) {
              void removeWhiteboardDraft(boardId, draft.token).catch(
                () => undefined,
              );
            } else {
              pending.push(draft);
            }
          } catch {
            historyError = '有一份草稿无法解析，已保留原始草稿。';
          }
        }
        setPendingDrafts(
          pending.sort(
            (a, b) =>
              (b.savedAt ?? b.scene.updatedAt) -
              (a.savedAt ?? a.scene.updatedAt),
          ),
        );
        waitingForRecoveryRef.current = false;
        savedUpdatedAtRef.current = record.summary.updatedAt;
        setBoards((list) =>
          list.map((item) => (item.id === boardId ? record.summary : item)),
        );
        const current = openCanvasView(parsed);
        setSelectedNodeIds([]);
        setSelectedEdgeId(null);
        setAutoFocusNodeId(null);
        setUndoStack([]);
        setRedoStack([]);
        setSaveState('saved');
        setBoardError(historyError || null);
        failedLoadRef.current = null;
        dirtyRef.current = false;
        setRecovery(null);
        return current;
      } catch (error) {
        if (request === loadRequestRef.current) {
          failedLoadRef.current = boardId;
          setBoardError(String(error));
        }
        return null;
      } finally {
        if (request === loadRequestRef.current) setLoadingBoard(false);
      }
    },
    [flushSaveNow, openCanvasView],
  );

  const createNewBoard = useCallback(
    async (title = '未命名白板', category?: string) => {
      const request = ++loadRequestRef.current;
      setLoadingBoard(true);
      try {
        if (
          dirtyRef.current &&
          docRef.current &&
          !(await flushSaveNow(docRef.current))
        )
          return;
        if (request !== loadRequestRef.current || dirtyRef.current) return;
        const record = await whiteboardApi.create(title, category);
        const parsed = parseWhiteboardDocument(record);
        setBoards((prev) => [
          record.summary,
          ...prev.filter((b) => b.id !== record.summary.id),
        ]);
        if (request !== loadRequestRef.current || !mountedRef.current) return;
        setPendingDrafts([]);
        waitingForRecoveryRef.current = false;
        savedUpdatedAtRef.current = record.summary.updatedAt;
        openCanvasView(parsed);
        setSelectedNodeIds([]);
        setSelectedEdgeId(null);
        setAutoFocusNodeId(null);
        setUndoStack([]);
        setRedoStack([]);
        setSaveState('saved');
        setBoardError(null);
        setRecovery(null);
        dirtyRef.current = false;
        return parsed;
      } catch (error) {
        if (request === loadRequestRef.current) setBoardError(String(error));
      } finally {
        if (request === loadRequestRef.current) setLoadingBoard(false);
      }
    },
    [flushSaveNow, openCanvasView],
  );

  const deleteBoard = useCallback(
    async (boardId: string) => {
      try {
        if (docRef.current?.id === boardId && saveTimerRef.current !== null) {
          window.clearTimeout(saveTimerRef.current);
          saveTimerRef.current = null;
        }
        await saveQueueRef.current.run(() => whiteboardApi.delete(boardId));
        views.forget(boardId);
        void removeWhiteboardDraft(boardId).catch(() => undefined);
        const remaining = boards.filter((b) => b.id !== boardId);
        setBoards(remaining);
        setPendingDelete(null);
        if (docRef.current?.id === boardId) {
          dirtyRef.current = false;
          setPendingDrafts([]);
          resetCanvasNavigation();
          docRef.current = null;
          setDoc(null);
          if (remaining.length) await openBoardById(remaining[0].id);
          else await createNewBoard();
        }
      } catch (error) {
        setBoardError(String(error));
      }
    },
    [boards, createNewBoard, openBoardById, resetCanvasNavigation, views],
  );

  const retryBoardOperation = useCallback(async () => {
    if (failedLoadRef.current) {
      await openBoardById(failedLoadRef.current);
      return;
    }
    if (docRef.current && dirtyRef.current) {
      await flushSaveNow();
      return;
    }
    try {
      const list = await whiteboardApi.list();
      setBoards(list);
      if (list.length) await openBoardById(list[0].id);
      else await createNewBoard();
    } catch (error) {
      setBoardError(String(error));
    }
  }, [openBoardById, createNewBoard, flushSaveNow]);

  // Initial load on first activation
  useEffect(() => {
    if (!active) return;
    void loadExternalResources();
    if (initializedRef.current) return;
    initializedRef.current = true;
    const request = ++loadRequestRef.current;
    void (async () => {
      setLoadingBoard(true);
      try {
        const list = await whiteboardApi.list();
        if (request !== loadRequestRef.current || !mountedRef.current) return;
        setBoards(list);
        if (list.length > 0) {
          const targetId =
            focusRequest?.boardId &&
            list.some((b) => b.id === focusRequest.boardId)
              ? focusRequest.boardId
              : list[0].id;
          await openBoardById(targetId);
        } else {
          await createNewBoard('思维白板 1');
        }
      } catch (error) {
        if (request === loadRequestRef.current) setBoardError(String(error));
      } finally {
        if (request === loadRequestRef.current) setLoadingBoard(false);
      }
    })();
  }, [
    active,
    focusRequest?.boardId,
    loadExternalResources,
    openBoardById,
    createNewBoard,
  ]);

  // Flush before the workbench parks this workspace, even if it stays mounted.
  useEffect(() => {
    const flush = () => {
      views.flush();
      if (dirtyRef.current) void flushSaveNow();
    };
    if (!active) flush();
    window.addEventListener('pagehide', flush);
    return () => {
      window.removeEventListener('pagehide', flush);
      flush();
    };
  }, [active, flushSaveNow, views]);

  // ─── Document Mutation + Undo/Redo Helpers ────────────────────────────────

  const pushHistorySnapshot = useCallback((source: WhiteboardDocument) => {
    const snap: BoardSnapshot = {
      nodes: source.nodes,
      edges: source.edges,
      strokes: source.strokes,
    };
    setUndoStack((prev) => [...prev.slice(-(MAX_HISTORY - 1)), snap]);
    setRedoStack([]);
  }, []);

  const mutateDoc = useCallback(
    (
      updater: (prev: WhiteboardDocument) => WhiteboardDocument,
      recordHistory = true,
    ) => {
      const previous = docRef.current;
      if (!previous || restoringRef.current || waitingForRecoveryRef.current)
        return;
      const updated = updater(previous);
      if (updated === previous) return;
      if (recordHistory) pushHistorySnapshot(previous);
      const next = { ...updated, updatedAt: Date.now() };
      docRef.current = next;
      setDoc(next);
      scheduleAutosave();
    },
    [pushHistorySnapshot, scheduleAutosave],
  );

  const handleUndo = useCallback(() => {
    if (!docRef.current || undoStack.length === 0) return;
    const prevSnap = undoStack[undoStack.length - 1];
    const currSnap: BoardSnapshot = {
      nodes: docRef.current.nodes,
      edges: docRef.current.edges,
      strokes: docRef.current.strokes,
    };
    setUndoStack((s) => s.slice(0, -1));
    setRedoStack((r) => [...r.slice(-(MAX_HISTORY - 1)), currSnap]);
    setDoc((curr) =>
      curr
        ? {
            ...curr,
            nodes: restoreWhiteboardCanvasNodes(curr.nodes, prevSnap.nodes),
            edges: prevSnap.edges,
            strokes: prevSnap.strokes,
            updatedAt: Date.now(),
          }
        : curr,
    );
    scheduleAutosave();
  }, [scheduleAutosave, undoStack]);

  const handleRedo = useCallback(() => {
    if (!docRef.current || redoStack.length === 0) return;
    const nextSnap = redoStack[redoStack.length - 1];
    const currSnap: BoardSnapshot = {
      nodes: docRef.current.nodes,
      edges: docRef.current.edges,
      strokes: docRef.current.strokes,
    };
    setRedoStack((r) => r.slice(0, -1));
    setUndoStack((s) => [...s.slice(-(MAX_HISTORY - 1)), currSnap]);
    setDoc((curr) =>
      curr
        ? {
            ...curr,
            nodes: restoreWhiteboardCanvasNodes(curr.nodes, nextSnap.nodes),
            edges: nextSnap.edges,
            strokes: nextSnap.strokes,
            updatedAt: Date.now(),
          }
        : curr,
    );
    scheduleAutosave();
  }, [redoStack, scheduleAutosave]);

  // ─── Coordinate Transforms & Viewport Controls ────────────────────────────

  const clientToWorld = useCallback(
    (clientX: number, clientY: number): Point2D => {
      const rect = viewportRef.current?.getBoundingClientRect();
      const vp = docRef.current?.viewport ?? { x: 0, y: 0, zoom: 1 };
      const sx = rect ? clientX - rect.left : clientX;
      const sy = rect ? clientY - rect.top : clientY;
      return {
        x: (sx - vp.x) / vp.zoom,
        y: (sy - vp.y) / vp.zoom,
      };
    },
    [],
  );

  const setViewport = useCallback(
    (
      updater: (
        vp: WhiteboardDocument['viewport'],
      ) => WhiteboardDocument['viewport'],
      fitted = false,
    ) => {
      const current = docRef.current;
      if (!current) return;
      const next = { ...current, viewport: updater(current.viewport) };
      views.remember(next.viewport, fitted);
      docRef.current = next;
      setDoc(next);
    },
    [views],
  );

  useLayoutEffect(() => {
    const element = viewportRef.current;
    if (!element || !active) return;
    let reopening = true;
    const resize = () => {
      const width = element.clientWidth,
        height = element.clientHeight;
      if (!width || !height) return;
      const size = { width, height };
      const current = docRef.current;
      if (current) {
        const next = views.resize(current, size, reopening);
        reopening = false;
        if (next !== current) {
          docRef.current = next;
          setDoc(next);
        }
      }
      setViewportSize((prev) =>
        prev.width === width && prev.height === height ? prev : size,
      );
    };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(element);
    return () => observer.disconnect();
  }, [active, views, doc?.id]);

  const zoomAtCenter = useCallback(
    (factor: number) => {
      const rect = viewportRef.current?.getBoundingClientRect();
      const cx = rect ? rect.width / 2 : 400;
      const cy = rect ? rect.height / 2 : 300;
      setViewport((vp) => {
        const nextZoom = clampZoom(vp.zoom * factor);
        const ratio = nextZoom / vp.zoom;
        return {
          x: cx - (cx - vp.x) * ratio,
          y: cy - (cy - vp.y) * ratio,
          zoom: nextZoom,
        };
      });
    },
    [setViewport],
  );

  const fitContentToView = useCallback(
    (ids?: readonly string[]) => {
      const current = docRef.current;
      const rect = viewportRef.current?.getBoundingClientRect();
      if (!current || !rect) return;
      setViewport(() => fitWhiteboard(current, rect, ids), !ids);
    },
    [setViewport],
  );

  const centerOnNode = useCallback(
    (targetDoc: WhiteboardDocument, nodeId: string, reveal = false) => {
      const node = targetDoc.nodes.find((n) => n.id === nodeId);
      const rect = viewportRef.current?.getBoundingClientRect();
      if (!node || !rect) return;
      const ancestors = new Set<string>();
      if (reveal) {
        const { parent } = mindmapForest(targetDoc.nodes, targetDoc.edges);
        for (
          let id = parent.get(nodeId);
          id && !ancestors.has(id);
          id = parent.get(id)
        )
          ancestors.add(id);
      }
      const expandsBranch = targetDoc.nodes.some(
        (item) => item.collapsed && ancestors.has(item.id),
      );
      const zoom = clampZoom(Math.max(targetDoc.viewport.zoom, 0.95));
      const cx = node.x + node.width / 2;
      const cy = node.y + node.height / 2;
      setDoc((prev) =>
        prev && prev.id === targetDoc.id
          ? {
              ...prev,
              nodes: expandsBranch
                ? prev.nodes.map((item) =>
                    ancestors.has(item.id) && item.collapsed
                      ? { ...item, collapsed: false }
                      : item,
                  )
                : prev.nodes,
              viewport: {
                zoom,
                x: rect.width / 2 - cx * zoom,
                y: rect.height / 2 - cy * zoom,
              },
            }
          : prev,
      );
      if (expandsBranch) scheduleAutosave();
      setSelectedNodeIds([node.id]);
      setSelectedEdgeId(null);
      setFocusedPulseNodeId(node.id);
      window.setTimeout(() => {
        setFocusedPulseNodeId((curr) => (curr === node.id ? null : curr));
      }, 2200);
    },
    [scheduleAutosave],
  );

  const navigateCanvas = useCallback(
    (path: string[], focusId?: string, createdFrom?: WhiteboardDocument) => {
      const current = docRef.current;
      if (!current || waitingForRecoveryRef.current) return;
      const root = wholeBoard(current);
      const trail = whiteboardCanvasTrail(root, path);
      if (trail.length !== path.length) return;
      const from = canvasNavigation.current?.path ?? [];
      const fromKey = JSON.stringify(from);
      const toKey = JSON.stringify(path);
      if (fromKey === toKey) {
        if (focusId) centerOnNode(current, focusId, true);
        return;
      }
      imageImportRef.current?.abort();
      const ui = canvasUi.current;
      const originSelection =
        path.length === from.length + 1 && from.every((id, i) => id === path[i])
          ? [path[from.length]]
          : ui.selection;
      canvasSessions.current.set(fromKey, {
        selection: originSelection,
        undo: createdFrom
          ? [
              ...ui.undo.slice(-(MAX_HISTORY - 1)),
              {
                nodes: createdFrom.nodes,
                edges: createdFrom.edges,
                strokes: createdFrom.strokes,
              },
            ]
          : ui.undo,
        redo: createdFrom ? [] : ui.redo,
      });
      const session = canvasSessions.current.get(toKey);
      const target = views.open(
        readWhiteboardCanvas(root, path),
        path,
        viewportRef.current,
      );
      canvasNavigation.current = path.length ? { root, path } : null;
      const selection =
        session?.selection ??
        (trail.at(-1)?.childCanvas?.entryNodeId
          ? [trail.at(-1)!.childCanvas!.entryNodeId!]
          : []);
      const nextSelection = selection.filter((id) =>
        target.nodes.some((node) => node.id === id),
      );
      canvasUi.current = {
        undo: session?.undo ?? [],
        redo: session?.redo ?? [],
        selection: nextSelection,
      };
      setUndoStack(canvasUi.current.undo);
      setRedoStack(canvasUi.current.redo);
      setSelectedNodeIds(nextSelection);
      setSelectedEdgeId(null);
      setAutoFocusNodeId(null);
      setNodeEditRequest(null);
      setCanvasInputFocused(false);
      setIsDraggingNode(false);
      setFocusedPulseNodeId(null);
      setShowCanvasSearch(false);
      setExpandedWebNodeId(null);
      docRef.current = target;
      setDoc(target);
      setCanvasPath(path);
      if (focusId) centerOnNode(target, focusId, true);
      viewportRef.current?.focus({ preventScroll: true });
    },
    [centerOnNode, wholeBoard, views],
  );

  const handleDrillDown = useCallback(
    (nodeId: string) => {
      const current = docRef.current;
      const note = current?.nodes.find((node) => node.id === nodeId);
      if (!current || !note || waitingForRecoveryRef.current) return;
      const path = [...(canvasNavigation.current?.path ?? []), nodeId];
      if (note.childCanvas) {
        navigateCanvas(path);
        return;
      }
      const rect = viewportRef.current?.getBoundingClientRect();
      const entry = {
        ...createNoteNode(
          0,
          0,
          Math.max(120, Math.min(note.width, 240)),
          42,
          1,
          1,
          note.tone,
          'root',
        ),
        title: note.title,
      };
      mutateDoc(
        (board) => ({
          ...board,
          nodes: board.nodes.map((node) =>
            node.id === nodeId
              ? {
                  ...node,
                  childCanvas: {
                    entryNodeId: entry.id,
                    viewport: {
                      x: ((rect?.width ?? 760) - entry.width) / 2,
                      y: ((rect?.height ?? 500) - entry.height) / 2,
                      zoom: 1,
                    },
                    nodes: [entry],
                    edges: [],
                    strokes: [],
                  },
                }
              : node,
          ),
        }),
        false,
      );
      navigateCanvas(path, undefined, current);
    },
    [mutateDoc, navigateCanvas],
  );

  // Handle focus requests coming from Knowledge Base reverse backlinks
  useEffect(() => {
    if (!active || !focusRequest) return;
    let cancelled = false;
    void (async () => {
      let target = docRef.current;
      if (!target || target.id !== focusRequest.boardId) {
        target = await openBoardById(focusRequest.boardId);
      }
      if (!cancelled && target) {
        for (const { node, path } of walkWhiteboardNodes(wholeBoard(target))) {
          if (node.id !== focusRequest.nodeId) continue;
          navigateCanvas(path, node.id);
          break;
        }
      }
      if (!cancelled) {
        onFocusRequestHandled(focusRequest.id);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [
    active,
    focusRequest,
    navigateCanvas,
    onFocusRequestHandled,
    openBoardById,
    wholeBoard,
  ]);

  // ─── Node & Edge Mutations ────────────────────────────────────────────────

  const nextZIndex = useCallback((nodes: readonly WhiteboardNode[]) => {
    let max = 0;
    for (const n of nodes) {
      if (n.type !== 'group' && n.zIndex > max) max = n.zIndex;
    }
    return max + 1;
  }, []);

  const handleSelectNode = useCallback((nodeId: string, additive: boolean) => {
    setSelectedEdgeId(null);
    setSelectedNodeIds((prev) => {
      if (additive) {
        return prev.includes(nodeId)
          ? prev.filter((id) => id !== nodeId)
          : [...prev, nodeId];
      }
      return prev.includes(nodeId) && prev.length > 1 ? prev : [nodeId];
    });
  }, []);

  const handleUpdateNode = useCallback(
    (nodeId: string, patch: Partial<WhiteboardNode>, recordHistory = false) => {
      mutateDoc(
        (prev) => ({
          ...prev,
          nodes: prev.nodes.map((node) => {
            if (node.id !== nodeId || node.locked) return node;
            const next = { ...node, ...patch };
            const child = next.childCanvas;
            if (
              !child?.entryNodeId ||
              (next.title === node.title && next.tone === node.tone)
            )
              return next;
            return syncWhiteboardChildEntry(next);
          }),
        }),
        recordHistory,
      );
    },
    [mutateDoc],
  );

  const pendingSizes = useRef(
    new Map<string, { width: number; height: number }>(),
  );
  const sizeFrame = useRef<number | null>(null);
  const handleSyncNodeSize = useCallback(
    (nodeId: string, width: number, height: number) => {
      pendingSizes.current.set(nodeId, { width, height });
      if (sizeFrame.current !== null) return;
      const boardId = docRef.current?.id;
      sizeFrame.current = window.requestAnimationFrame(() => {
        sizeFrame.current = null;
        const sizes = new Map(pendingSizes.current);
        pendingSizes.current.clear();
        if (docRef.current?.id !== boardId) return;
        mutateDoc((prev) => {
          const changedIds: string[] = [];
          const nodes = prev.nodes.map((n) => {
            const size = sizes.get(n.id);
            if (
              !size ||
              n.locked ||
              (n.width === size.width && n.height === size.height)
            )
              return n;
            changedIds.push(n.id);
            return { ...n, ...size };
          });
          return changedIds.length ? { ...prev, nodes } : prev;
        }, false);
      });
    },
    [mutateDoc],
  );
  useEffect(
    () => () => {
      if (sizeFrame.current !== null)
        window.cancelAnimationFrame(sizeFrame.current);
      sizeFrame.current = null;
      pendingSizes.current.clear();
    },
    [],
  );

  const handleDeleteNodes = useCallback(
    (ids: string[], includeDescendants = true) => {
      if (ids.length === 0) return;
      const idSet =
        includeDescendants && docRef.current
          ? managedBranchIds(docRef.current, ids)
          : new Set(ids);
      for (const node of docRef.current?.nodes ?? []) {
        if (node.locked) idSet.delete(node.id);
      }
      if (!idSet.size) return;
      mutateDoc((prev) => ({
        ...prev,
        nodes: prev.nodes
          .filter((n) => !idSet.has(n.id))
          .map((node) =>
            node.memberIds
              ? {
                  ...node,
                  memberIds: node.memberIds.filter((id) => !idSet.has(id)),
                }
              : node,
          ),
        edges: prev.edges.filter(
          (e) => !idSet.has(e.fromNode) && !idSet.has(e.toNode),
        ),
      }));
      setSelectedNodeIds((prev) => prev.filter((id) => !idSet.has(id)));
      setAutoFocusNodeId(null);
    },
    [mutateDoc],
  );

  const handleDuplicateSelected = useCallback(() => {
    const current = docRef.current;
    if (!current || !selectedNodeIds.length) return;
    const seeds = new Set(selectedNodeIds);
    for (const node of current.nodes) {
      if (seeds.has(node.id) && node.type === 'group') {
        for (const id of findGroupChildIds(node, current.nodes)) seeds.add(id);
      }
    }
    const selected = managedBranchIds(current, [...seeds]);
    const copies: WhiteboardNode[] = [];
    const ids = new Map<string, string>();
    let z = nextZIndex(current.nodes);
    for (const node of current.nodes) {
      if (!selected.has(node.id)) continue;
      const id = makeId('node');
      ids.set(node.id, id);
      copies.push({
        ...node,
        id,
        x: node.x + 40,
        y: node.y + 40,
        zIndex: node.type === 'group' ? 0 : z++,
        fields: node.fields?.map((field) => ({ ...field, id: makeId('f') })),
        childCanvas: node.childCanvas
          ? cloneWhiteboardChildCanvas(node.childCanvas)
          : undefined,
      });
    }
    for (const copy of copies) {
      if (copy.memberIds)
        copy.memberIds = copy.memberIds.flatMap((id) => ids.get(id) ?? []);
    }
    const edges = current.edges
      .filter(
        (edge) =>
          selected.has(edge.toNode) &&
          (selected.has(edge.fromNode) || edge.mindmap === true),
      )
      .map((edge) => ({
        ...edge,
        id: makeId('edge'),
        fromNode: ids.get(edge.fromNode) ?? edge.fromNode,
        toNode: ids.get(edge.toNode)!,
        bends: edge.bends?.map(({ x, y }) => ({ x: x + 40, y: y + 40 })),
      }));
    mutateDoc((prev) =>
      layoutMindmapComponents(
        {
          ...prev,
          nodes: [...prev.nodes, ...copies],
          edges: [...prev.edges, ...edges],
        },
        edges
          .filter((edge) => !ids.has(edge.fromNode))
          .map((edge) => edge.fromNode),
      ),
    );
    setSelectedNodeIds(
      selectedNodeIds.map((id) => ids.get(id)!).filter(Boolean),
    );
    setAutoFocusNodeId(null);
    setSelectedEdgeId(null);
  }, [mutateDoc, nextZIndex, selectedNodeIds]);

  function arrangeSelection(action: WhiteboardArrangeAction) {
    mutateDoc((current) => {
      const nodes = arrangeWhiteboardNodes(
        current.nodes,
        selectedNodeIds,
        action,
      );
      return nodes === current.nodes ? current : { ...current, nodes };
    });
  }

  function frameSelection() {
    const current = docRef.current;
    if (!current) return;
    const nodes = whiteboardSelection(current, selectedNodeIds).nodes.filter(
      (node) => node.type !== 'group',
    );
    const bounds = computeContentBounds(nodes, []);
    if (!bounds) return;
    const frame = {
      ...createGroupNode(
        bounds.x - 24,
        bounds.y - 38,
        bounds.width + 48,
        bounds.height + 62,
      ),
      title: '画框',
      memberIds: nodes.map((node) => node.id),
    };
    mutateDoc((previous) => ({
      ...previous,
      nodes: [...previous.nodes, frame],
    }));
    setSelectedNodeIds([frame.id]);
  }

  function copySelection(event: ReactClipboardEvent) {
    if (
      isEditableEventTarget(event.target) ||
      !docRef.current ||
      !selectedNodeIds.length
    )
      return;
    const scene = whiteboardSelection(docRef.current, selectedNodeIds);
    event.clipboardData.setData(
      'text/plain',
      `seamind-whiteboard:${JSON.stringify(scene)}`,
    );
    event.preventDefault();
  }

  function pasteSelection(event: ReactClipboardEvent) {
    if (isEditableEventTarget(event.target)) return;
    const images = clipboardWhiteboardImages(event.clipboardData);
    if (images.length) {
      event.preventDefault();
      void insertImages(images);
      return;
    }
    const text = event.clipboardData.getData('text/plain');
    if (!text.startsWith('seamind-whiteboard:')) return;
    event.preventDefault();
    try {
      insertScene(
        parseWhiteboardBackup(text.slice('seamind-whiteboard:'.length)),
      );
    } catch {
      setBoardError('剪贴板中的白板内容格式异常。');
    }
  }

  function insertScene(scene: WhiteboardDocument, findSpace = false) {
    const current = docRef.current;
    const rect = viewportRef.current?.getBoundingClientRect();
    if (!current || !rect || waitingForRecoveryRef.current) return;
    const bounds = computeContentBounds(scene.nodes, []);
    if (!bounds) return;
    const center = clientToWorld(
      rect.left + rect.width / 2,
      rect.top + rect.height / 2,
    );
    const view = {
      ...clientToWorld(rect.left, rect.top),
      width: rect.width / current.viewport.zoom,
      height: rect.height / current.viewport.zoom,
    };
    const position = findSpace
      ? placeWhiteboardInsert(current, view, bounds)
      : {
          x: center.x - bounds.width / 2,
          y: center.y - bounds.height / 2,
          needsFocus: false,
        };
    const dx = position.x - bounds.x;
    const dy = position.y - bounds.y;
    const ids = new Map(scene.nodes.map((node) => [node.id, makeId('node')]));
    const base = nextZIndex(current.nodes);
    const nodes = [...scene.nodes]
      .sort((a, b) => a.zIndex - b.zIndex)
      .map((node, index) => ({
        ...node,
        id: ids.get(node.id)!,
        x: node.x + dx,
        y: node.y + dy,
        zIndex: base + index,
        memberIds: node.memberIds?.flatMap((id) => ids.get(id) ?? []),
        childCanvas: node.childCanvas
          ? cloneWhiteboardChildCanvas(node.childCanvas)
          : undefined,
      }));
    const edges = scene.edges.map((edge) => ({
      ...edge,
      id: makeId('edge'),
      fromNode: ids.get(edge.fromNode)!,
      toNode: ids.get(edge.toNode)!,
      bends: edge.bends?.map(({ x, y }) => ({ x: x + dx, y: y + dy })),
    }));
    mutateDoc((previous) => ({
      ...previous,
      nodes: [...previous.nodes, ...nodes],
      edges: [...previous.edges, ...edges],
    }));
    const inserted = nodes.map((node) => node.id);
    setSelectedNodeIds(inserted);
    setSelectedEdgeId(null);
    if (findSpace) {
      setTool('select');
      if (position.needsFocus) fitContentToView(inserted);
      viewportRef.current?.focus({ preventScroll: true });
    }
  }

  const insertImages = useCallback(
    async (sources: readonly (File | string)[], dropPoint?: Point2D) => {
      const boardId = docRef.current?.id;
      const navigation = canvasNavigation.current;
      if (
        !active ||
        !boardId ||
        loadingBoard ||
        waitingForRecoveryRef.current ||
        !sources.length ||
        imageImportRef.current
      )
        return;
      const controller = new AbortController();
      imageImportRef.current = controller;
      const { signal } = controller;
      const request = loadRequestRef.current;
      const images: (Awaited<ReturnType<typeof openWhiteboardImage>> & {
        title: string;
      })[] = [];
      const failures: string[] = [];
      setImageImportNotice({
        text: `正在导入 ${sources.length} 张图片…`,
        pending: true,
      });
      try {
        for (const source of sources) {
          if (signal.aborted) return;
          const name =
            typeof source === 'string'
              ? source.split(/[\\/]/).at(-1)
              : source.name;
          const title = name || '剪贴板图片';
          try {
            const blob =
              typeof source === 'string'
                ? await readLocalWhiteboardImage(source, signal)
                : source;
            if (signal.aborted) return;
            images.push({ ...(await openWhiteboardImage(blob)), title });
          } catch (error) {
            failures.push(
              `${title}（${error instanceof Error ? error.message : String(error)}）`,
            );
          }
        }
        const current = docRef.current;
        const rect = viewportRef.current?.getBoundingClientRect();
        if (
          signal.aborted ||
          current?.id !== boardId ||
          canvasNavigation.current !== navigation ||
          request !== loadRequestRef.current ||
          waitingForRecoveryRef.current ||
          !rect
        )
          return;
        const count = images.length;
        if (count) {
          const base = nextZIndex(current.nodes);
          const nodes = layoutWhiteboardImages(images).map(
            (image, index): WhiteboardNode => ({
              ...image,
              id: makeId('image'),
              type: 'image',
              tone: 'neutral',
              zIndex: base + index,
            }),
          );
          const bounds = computeContentBounds(nodes, [])!;
          const view = {
            ...clientToWorld(rect.left, rect.top),
            width: rect.width / current.viewport.zoom,
            height: rect.height / current.viewport.zoom,
          };
          const position = placeWhiteboardInsert(
            current,
            view,
            bounds,
            dropPoint,
          );
          const placed = nodes.map((node) => ({
            ...node,
            x: node.x + position.x - bounds.x,
            y: node.y + position.y - bounds.y,
          }));
          mutateDoc((previous) => ({
            ...previous,
            nodes: [...previous.nodes, ...placed],
          }));
          const insertedIds = placed.map((node) => node.id);
          setSelectedNodeIds(insertedIds);
          setSelectedEdgeId(null);
          setTool('select');
          if (position.needsFocus) fitContentToView(insertedIds);
          viewportRef.current?.focus({ preventScroll: true });
        }
        setImageImportNotice(
          failures.length
            ? {
                text: `${count ? `已插入 ${count} 张，` : ''}${failures.length} 张导入失败。${failures.slice(0, 3).join('、')}${failures.length > 3 ? '…' : ''}`,
                pending: false,
              }
            : null,
        );
      } finally {
        if (imageImportRef.current === controller) {
          imageImportRef.current = null;
          setImageImportNotice((notice) => (notice?.pending ? null : notice));
        }
      }
    },
    [active, clientToWorld, fitContentToView, loadingBoard, mutateDoc],
  );

  async function pickImages() {
    if (imageImportRef.current || imagePickerOpenRef.current) return;
    if (!isTauri()) {
      imageInputRef.current?.click();
      return;
    }
    const request = loadRequestRef.current;
    const navigation = canvasNavigation.current;
    imagePickerOpenRef.current = true;
    try {
      const paths = await openFileDialog({
        title: '插入图片到白板',
        multiple: true,
        filters: [{ name: '图片', extensions: WHITEBOARD_IMAGE_EXTENSIONS }],
      });
      if (
        paths?.length &&
        request === loadRequestRef.current &&
        canvasNavigation.current === navigation
      ) {
        await insertImages(paths);
      }
    } catch {
      if (request === loadRequestRef.current) {
        setImageImportNotice({
          text: '无法打开系统图片选择器。可以拖入图片或粘贴截图。',
          pending: false,
        });
      }
    } finally {
      imagePickerOpenRef.current = false;
    }
  }

  useEffect(() => {
    setImageImportNotice(null);
    setIsImageDropTarget(false);
    setExpandedWebNodeId(null);
    setSelectedStrokeIds([]);
    return () => {
      imageImportRef.current?.abort();
      imageImportRef.current = null;
    };
  }, [active, doc?.id]);

  useAgentPage(
    'whiteboard',
    active && doc
      ? {
          label: '白板',
          title: doc.title,
          id: doc.id,
          detail:
            doc.nodes.length +
            ' 个节点 · ' +
            doc.edges.length +
            ' 条连线 · 选中 ' +
            selectedNodeIds.length +
            ' 个节点',
        }
      : null,
  );

  const expandedWebNode = useMemo(
    () =>
      expandedWebNodeId && doc
        ? (doc.nodes.find(
            (n) => n.id === expandedWebNodeId && n.type === 'web',
          ) ?? null)
        : null,
    [doc, expandedWebNodeId],
  );

  useEffect(() => {
    if (!expandedWebNode) return;
    setExpandedWebUrlDraft(expandedWebNode.url ?? '');
    setExpandedWebUrlError(null);
  }, [expandedWebNode?.id, expandedWebNode?.url]);

  useEffect(() => {
    if (!expandedWebNodeId) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setExpandedWebNodeId(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [expandedWebNodeId]);

  const handleOpenExternalUrl = useCallback((url: string) => {
    const normalized = normalizeWebEmbedUrl(url);
    if (!normalized) return;
    if (isTauriDesktopRuntime()) {
      void browserApi.openExternal(normalized);
      return;
    }
    window.open(normalized, '_blank', 'noopener,noreferrer');
  }, []);

  const handleInsertWebNode = useCallback(
    (initialUrl = '') => {
      const current = docRef.current;
      const rect = viewportRef.current?.getBoundingClientRect();
      if (!current || !rect) return;
      const center = clientToWorld(
        rect.left + rect.width / 2,
        rect.top + rect.height / 2,
      );
      const created = createWebNode(
        center.x - 280,
        center.y - 190,
        nextZIndex(current.nodes),
        initialUrl,
      );
      mutateDoc((prev) => ({
        ...prev,
        nodes: [...prev.nodes, created],
      }));
      setSelectedNodeIds([created.id]);
      setSelectedEdgeId(null);
      setAutoFocusNodeId(created.id);
      setTool('select');
    },
    [clientToWorld, mutateDoc],
  );

  useEffect(() => {
    if (!active || !doc?.id || loadingBoard || recovery || !isTauri()) return;
    let disposed = false;
    let hasImages = false;
    let unlisten: (() => void) | undefined;
    void getCurrentWebview()
      .onDragDropEvent(({ payload }) => {
        if (disposed) return;
        if (payload.type === 'leave') {
          hasImages = false;
          setIsImageDropTarget(false);
          return;
        }
        if (payload.type === 'enter')
          hasImages = payload.paths.some(isWhiteboardImageName);
        const x = payload.position.x / window.devicePixelRatio;
        const y = payload.position.y / window.devicePixelRatio;
        const target = document.elementFromPoint(x, y);
        const overCanvas = Boolean(
          target && viewportRef.current?.contains(target),
        );
        if (payload.type === 'drop') {
          setIsImageDropTarget(false);
          hasImages = false;
          if (overCanvas) void insertImages(payload.paths, clientToWorld(x, y));
        } else {
          setIsImageDropTarget(hasImages && overCanvas);
        }
      })
      .then((stop) => {
        if (disposed) stop();
        else unlisten = stop;
      })
      .catch(() => {
        // File selection and browser clipboard import remain available.
      });
    return () => {
      disposed = true;
      unlisten?.();
      setIsImageDropTarget(false);
    };
  }, [active, clientToWorld, doc?.id, insertImages, loadingBoard, recovery]);

  async function saveSelectionToLibrary() {
    if (!docRef.current || !selectedNodeIds.length) return;
    const scene = whiteboardSelection(docRef.current, selectedNodeIds);
    const title =
      scene.nodes
        .find((node) => node.title.trim())
        ?.title.trim()
        .slice(0, 50) || `白板组件 ${libraryItems.length + 1}`;
    const item = { id: makeId('component'), title, scene };
    try {
      await saveWhiteboardLibraryItem(item);
      setLibraryItems((items) => [...items, item]);
    } catch {
      setBoardError('无法保存组件。请检查白板的本地存储空间。');
    }
  }

  async function deleteSelectedTemplate(id: string) {
    try {
      await deleteWhiteboardLibraryItem(id);
      setLibraryItems((items) => items.filter((item) => item.id !== id));
    } catch {
      setBoardError('无法删除本地组件。');
    }
  }

  const handleInsertEntityAt = useCallback(
    (ref: WhiteboardEntityRef, worldPos?: Point2D) => {
      const current = docRef.current;
      const rect = viewportRef.current?.getBoundingClientRect();
      if (!current) return;
      const centerWorld: Point2D = worldPos ?? {
        x:
          ((rect?.width ?? 760) / 2 - current.viewport.x) /
            current.viewport.zoom -
          138,
        y:
          ((rect?.height ?? 500) / 2 - current.viewport.y) /
            current.viewport.zoom -
          86,
      };
      // Slight stagger so consecutive inserts don't perfectly overlap
      const stagger = (current.nodes.length % 5) * 20;
      const node = createRefNode(
        ref,
        worldPos ? centerWorld.x - 138 : centerWorld.x + stagger,
        worldPos ? centerWorld.y - 40 : centerWorld.y + stagger,
        nextZIndex(current.nodes),
      );
      mutateDoc((prev) => ({ ...prev, nodes: [...prev.nodes, node] }));
      setSelectedNodeIds([node.id]);
      setSelectedEdgeId(null);
      setTool('select');
    },
    [mutateDoc, nextZIndex],
  );

  const handleCardSelect = useCallback(
    (id: string, additive: boolean) => {
      setAutoFocusNodeId((current) =>
        current && current !== id ? null : current,
      );
      handleSelectNode(id, additive);
    },
    [handleSelectNode],
  );
  const handleCardOpen = useCallback(
    (ref: WhiteboardEntityRef) => onOpenEntityRef(ref, { split: true }),
    [onOpenEntityRef],
  );

  const handleBeginEdit = useCallback(() => {
    if (docRef.current) pushHistorySnapshot(docRef.current);
  }, [pushHistorySnapshot]);

  // ─── Node Drag / Resize / Anchor Connect Handlers ─────────────────────────

  const handlePointerDownNodeHeader = useCallback(
    (e: ReactPointerEvent, node: WhiteboardNode) => {
      if (
        e.button !== 0 ||
        spacePressed ||
        tool === 'pan' ||
        tool === 'pen' ||
        tool === 'highlighter' ||
        tool === 'eraser'
      )
        return;
      if (isEditableEventTarget(e.target)) return;
      e.stopPropagation();
      const current = docRef.current;
      if (!current) return;

      const additive = e.shiftKey || e.ctrlKey || e.metaKey;
      if (additive && selectedNodeIds.includes(node.id)) {
        setSelectedNodeIds((ids) => ids.filter((id) => id !== node.id));
        return;
      }
      const dragIds = selectedNodeIds.includes(node.id)
        ? [...selectedNodeIds]
        : additive
          ? [...selectedNodeIds, node.id]
          : [node.id];

      // If dragging a group frame, include enclosed child nodes automatically
      const expandedIds = managedBranchIds(current, dragIds);
      for (const id of dragIds) {
        const target = current.nodes.find((n) => n.id === id);
        if (target?.type === 'group') {
          for (const childId of findGroupChildIds(target, current.nodes)) {
            expandedIds.add(childId);
          }
        }
      }

      const initialPositions = new Map<string, Point2D>();
      for (const n of current.nodes) {
        if (expandedIds.has(n.id) && !n.locked) {
          initialPositions.set(n.id, { x: n.x, y: n.y });
        }
      }

      setSelectedNodeIds(dragIds);
      setSelectedStrokeIds([]);
      setSelectedEdgeId(null);
      if (node.locked) return;
      gestureRef.current = {
        kind: 'drag-nodes',
        startWorld: clientToWorld(e.clientX, e.clientY),
        initialPositions,
        historyPushed: false,
      };
      // Capture only after the drag threshold; capturing here retargets clicks
      // to the canvas and turns a node double-click into a new empty topic.
    },
    [clientToWorld, selectedNodeIds, spacePressed, tool],
  );

  const handleStartResize = useCallback(
    (
      e: ReactPointerEvent,
      node: WhiteboardNode,
      mode: 'proportional' | 'width',
    ) => {
      if (e.button !== 0 || node.locked) return;
      e.stopPropagation();
      gestureRef.current = {
        kind: 'resize-node',
        nodeId: node.id,
        nodeType: node.type,
        mode,
        startWorld: clientToWorld(e.clientX, e.clientY),
        startW: node.width,
        startH: node.height,
        startScale: node.scale ?? 1,
        minimumWidth:
          Number(
            viewportRef.current?.querySelector<HTMLElement>(
              `[data-node-id="${CSS.escape(node.id)}"]`,
            )?.dataset.minWidth,
          ) || 32,
        historyPushed: false,
      };
      viewportRef.current?.setPointerCapture(e.pointerId);
    },
    [clientToWorld],
  );

  const handleStartConnect = useCallback(
    (e: ReactPointerEvent, nodeId: string, side: WhiteboardSide) => {
      if (e.button !== 0) return;
      const current = docRef.current;
      const node = current?.nodes.find((n) => n.id === nodeId);
      if (!node) return;
      const fromPoint = getNodeAnchorPoint(node, side);
      const cursorWorld = clientToWorld(e.clientX, e.clientY);
      gestureRef.current = {
        kind: 'connect',
        fromNodeId: nodeId,
        fromSide: side,
        fromPoint,
      };
      setConnectDraft({
        fromNodeId: nodeId,
        fromSide: side,
        fromPoint,
        cursorWorld,
      });
      viewportRef.current?.setPointerCapture(e.pointerId);
    },
    [clientToWorld],
  );

  function startEndpointDrag(
    event: ReactPointerEvent,
    edge: WhiteboardEdge,
    end: 'from' | 'to',
  ) {
    if (event.button !== 0) return;
    event.stopPropagation();
    const fixedId = end === 'from' ? edge.toNode : edge.fromNode;
    const fixedSide = end === 'from' ? edge.toSide : edge.fromSide;
    const fixedNode = docRef.current?.nodes.find((node) => node.id === fixedId);
    if (!fixedNode) return;
    const fromPoint = getNodeAnchorPoint(fixedNode, fixedSide);
    gestureRef.current = {
      kind: 'connect',
      fromNodeId: fixedId,
      fromSide: fixedSide,
      fromPoint,
      rebind: { edgeId: edge.id, end },
    };
    setConnectDraft({
      fromNodeId: fixedId,
      fromSide: fixedSide,
      fromPoint,
      cursorWorld: clientToWorld(event.clientX, event.clientY),
    });
    viewportRef.current?.setPointerCapture(event.pointerId);
  }

  const finalizeConnectionToNode = useCallback(
    (
      fromNodeId: string,
      fromSide: WhiteboardSide,
      toNodeId: string,
      toSide: WhiteboardSide,
    ) => {
      if (fromNodeId === toNodeId) return;
      const current = docRef.current;
      const fromNode = current?.nodes.find((n) => n.id === fromNodeId);
      const toNode = current?.nodes.find((n) => n.id === toNodeId);
      const edgeTone =
        toNode && toNode.tone !== 'neutral'
          ? toNode.tone
          : fromNode && fromNode.tone !== 'neutral'
            ? fromNode.tone
            : 'sapphire';
      const edge: WhiteboardEdge = {
        id: makeId('edge'),
        fromNode: fromNodeId,
        fromSide,
        toNode: toNodeId,
        toSide,
        label: '',
        style: 'curved',
        arrow: false,
        mindmap: false,
        tone: edgeTone,
      };
      mutateDoc((prev) => ({ ...prev, edges: [...prev.edges, edge] }));
      setSelectedEdgeId(edge.id);
      setSelectedNodeIds([]);
    },
    [mutateDoc],
  );

  const handleEndConnect = useCallback(
    (toNodeId: string, toSide: WhiteboardSide) => {
      const g = gestureRef.current;
      if (g?.kind === 'connect' && !g.rebind) {
        finalizeConnectionToNode(g.fromNodeId, g.fromSide, toNodeId, toSide);
        gestureRef.current = null;
        setConnectDraft(null);
      }
    },
    [finalizeConnectionToNode],
  );

  // ─── Canvas Pointer & Wheel Events ────────────────────────────────────────

  const handleViewportPointerDown = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      const current = docRef.current;
      if (!current) return;

      // Middle click, Space+drag, or Pan tool → Pan viewport
      if (e.button === 1 || spacePressed || tool === 'pan') {
        e.preventDefault();
        setIsPanning(true);
        gestureRef.current = {
          kind: 'pan',
          startClient: { x: e.clientX, y: e.clientY },
          startViewport: { x: current.viewport.x, y: current.viewport.y },
        };
        e.currentTarget.setPointerCapture(e.pointerId);
        return;
      }

      if (e.button !== 0) return;
      const world = clientToWorld(e.clientX, e.clientY);

      if (
        tool === 'field' ||
        tool === 'note' ||
        tool === 'memo' ||
        tool === 'group' ||
        tool === 'text' ||
        isWhiteboardShape(tool)
      ) {
        gestureRef.current = {
          kind: 'draw-box',
          boxType: tool,
          startWorld: world,
        };
        setDrawBoxPreview({ x: world.x, y: world.y, width: 1, height: 1 });
        e.currentTarget.setPointerCapture(e.pointerId);
        return;
      }

      if (tool === 'pen' || tool === 'highlighter') {
        clearSnapTimer();
        setSelectedNodeIds([]);
        setSelectedStrokeIds([]);
        setSelectedEdgeId(null);
        const isStylus = e.pointerType === 'pen';
        const sample = stabilizeStrokePoint(
          null,
          world.x,
          world.y,
          e.pressure,
          isStylus,
          performance.now(),
          stabilizerOn && tool === 'pen',
        );
        const pt: WhiteboardStrokePoint = {
          x: sample.x,
          y: sample.y,
          pressure: sample.pressure,
        };
        gestureRef.current = {
          kind: 'stroke',
          points: [pt],
          rawPoints: [pt],
          lastSample: sample,
          isStylus,
          snapped: false,
        };
        setLiveStroke({
          id: 'live',
          tool,
          color: penColor,
          width:
            tool === 'highlighter' ? Math.max(12, penWidth * 4.5) : penWidth,
          opacity: tool === 'highlighter' ? 0.34 : 1,
          nib: tool === 'highlighter' ? undefined : penNib,
          points: [pt],
        });
        e.currentTarget.setPointerCapture(e.pointerId);
        return;
      }

      if (tool === 'eraser') {
        setSelectedStrokeIds([]);
        gestureRef.current = { kind: 'erase', erasedAny: false };
        const eraseRadius = 14 / current.viewport.zoom;
        if (eraserMode === 'partial') {
          let changed = false;
          const nextStrokes: WhiteboardStroke[] = [];
          for (const s of current.strokes) {
            const res = eraseStrokePartially(s, world, eraseRadius, () =>
              makeId('stroke'),
            );
            if (res.changed) changed = true;
            nextStrokes.push(...res.replacements);
          }
          if (changed) {
            mutateDoc((prev) => ({ ...prev, strokes: nextStrokes }));
            gestureRef.current.erasedAny = true;
          }
        } else {
          const hits = current.strokes.filter((s) =>
            strokeHitTest(s, world, eraseRadius),
          );
          if (hits.length > 0) {
            const hitIds = new Set(hits.map((h) => h.id));
            mutateDoc((prev) => ({
              ...prev,
              strokes: prev.strokes.filter((s) => !hitIds.has(s.id)),
            }));
            gestureRef.current.erasedAny = true;
          }
        }
        e.currentTarget.setPointerCapture(e.pointerId);
        return;
      }

      if (tool === 'lasso') {
        const additive = e.shiftKey;
        const baseSelection = additive ? canvasUi.current.selection : [];
        const baseStrokeSelection = additive
          ? selectedStrokeIdsRef.current
          : [];
        if (!additive) {
          setSelectedNodeIds([]);
          setSelectedStrokeIds([]);
        }
        setSelectedEdgeId(null);
        gestureRef.current = {
          kind: 'lasso',
          points: [world],
          additive,
          baseSelection,
          baseStrokeSelection,
        };
        setLassoPoints([world]);
        e.currentTarget.setPointerCapture(e.pointerId);
        return;
      }

      if (tool === 'select') {
        setSelectedNodeIds([]);
        setSelectedStrokeIds([]);
        setSelectedEdgeId(null);
        gestureRef.current = { kind: 'marquee', startWorld: world };
        setMarqueeRect({ x: world.x, y: world.y, width: 0, height: 0 });
        e.currentTarget.setPointerCapture(e.pointerId);
      }
    },
    [
      clearSnapTimer,
      clientToWorld,
      eraserMode,
      mutateDoc,
      penColor,
      penNib,
      penWidth,
      spacePressed,
      stabilizerOn,
      tool,
    ],
  );

  const dragFrame = useMemo(
    () =>
      latestFrame<
        (doc: WhiteboardDocument | null) => WhiteboardDocument | null
      >((update) => setDoc(update)),
    [],
  );
  useEffect(() => dragFrame.cancel, [dragFrame]);
  const handleViewportPointerMove = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      const g = gestureRef.current;
      if (!g) return;

      if (g.kind === 'pan') {
        const dx = e.clientX - g.startClient.x;
        const dy = e.clientY - g.startClient.y;
        dragFrame.update((prev) =>
          prev
            ? {
                ...prev,
                viewport: {
                  ...prev.viewport,
                  x: g.startViewport.x + dx,
                  y: g.startViewport.y + dy,
                },
              }
            : prev,
        );
        return;
      }

      const world = clientToWorld(e.clientX, e.clientY);

      if (g.kind === 'drag-nodes') {
        if (e.buttons === 0) {
          dragFrame.finish();
          gestureRef.current = null;
          if (g.historyPushed) scheduleAutosave();
          setIsDraggingNode(false);
          return;
        }
        const dx = world.x - g.startWorld.x;
        const dy = world.y - g.startWorld.y;
        if (!g.historyPushed && (Math.abs(dx) > 2 || Math.abs(dy) > 2)) {
          if (docRef.current) pushHistorySnapshot(docRef.current);
          g.historyPushed = true;
          setIsDraggingNode(true);
          e.currentTarget.setPointerCapture(e.pointerId);
        }
        if (!g.historyPushed) return;
        dragFrame.update((prev) =>
          prev
            ? {
                ...prev,
                nodes: prev.nodes.map((n) => {
                  const start = g.initialPositions.get(n.id);
                  if (!start) return n;
                  return {
                    ...n,
                    x: Math.round(start.x + dx),
                    y: Math.round(start.y + dy),
                  };
                }),
              }
            : prev,
        );
        return;
      }

      if (g.kind === 'resize-node') {
        const dx = world.x - g.startWorld.x;
        const dy = world.y - g.startWorld.y;
        if (!g.historyPushed && (Math.abs(dx) > 2 || Math.abs(dy) > 2)) {
          if (docRef.current) pushHistorySnapshot(docRef.current);
          g.historyPushed = true;
          setIsDraggingNode(true);
        }
        if (!g.historyPushed) return;
        dragFrame.update((prev) =>
          prev
            ? {
                ...prev,
                nodes: prev.nodes.map((n) => {
                  if (n.id !== g.nodeId) return n;
                  if (g.nodeType === 'group') {
                    return {
                      ...n,
                      width: Math.max(180, Math.round(g.startW + dx)),
                      height: Math.max(120, Math.round(g.startH + dy)),
                    };
                  }
                  if (g.nodeType === 'web') {
                    if (g.mode === 'width') {
                      return {
                        ...n,
                        autoSize: false,
                        width: Math.max(280, Math.round(g.startW + dx)),
                      };
                    }
                    return {
                      ...n,
                      autoSize: false,
                      width: Math.max(280, Math.round(g.startW + dx)),
                      height: Math.max(200, Math.round(g.startH + dy)),
                    };
                  }
                  if (g.mode === 'width') {
                    const minW = g.minimumWidth;
                    return {
                      ...n,
                      autoSize: false,
                      width: Math.max(minW, Math.round(g.startW + dx)),
                    };
                  }
                  // Proportional corner scale (同比缩放): scales box + typography + padding uniformly with zero scrollbars
                  const ratioW = (g.startW + dx) / Math.max(1, g.startW);
                  const ratioH = (g.startH + dy) / Math.max(1, g.startH);
                  const dominantRatio =
                    Math.abs(dx) / Math.max(1, g.startW) >=
                    Math.abs(dy) / Math.max(1, g.startH)
                      ? ratioW
                      : ratioH;
                  const nextScale = clampCardScale(
                    g.startScale * Math.max(0.15, dominantRatio),
                  );
                  const effectiveRatio = nextScale / g.startScale;
                  return {
                    ...n,
                    scale: Number(nextScale.toFixed(3)),
                    width: Math.max(16, Math.round(g.startW * effectiveRatio)),
                    height: Math.max(16, Math.round(g.startH * effectiveRatio)),
                  };
                }),
              }
            : prev,
        );
        return;
      }

      if (g.kind === 'draw-box') {
        setDrawBoxPreview({
          x: Math.min(g.startWorld.x, world.x),
          y: Math.min(g.startWorld.y, world.y),
          width: Math.abs(world.x - g.startWorld.x),
          height: Math.abs(world.y - g.startWorld.y),
        });
        return;
      }

      if (g.kind === 'drag-strokes') {
        if (e.buttons === 0) {
          dragFrame.finish();
          gestureRef.current = null;
          if (g.historyPushed) scheduleAutosave();
          setIsDraggingNode(false);
          return;
        }
        const dx = world.x - g.startWorld.x;
        const dy = world.y - g.startWorld.y;
        if (!g.historyPushed && Math.hypot(dx, dy) > 2) {
          if (docRef.current) pushHistorySnapshot(docRef.current);
          g.historyPushed = true;
          setIsDraggingNode(true);
        }
        if (!g.historyPushed) return;
        dragFrame.update((prev) =>
          prev
            ? {
                ...prev,
                strokes: translateStrokes(
                  g.initialStrokes,
                  g.strokeIds,
                  dx,
                  dy,
                ),
              }
            : prev,
        );
        return;
      }

      if (g.kind === 'scale-strokes') {
        if (e.buttons === 0) {
          dragFrame.finish();
          gestureRef.current = null;
          if (g.historyPushed) scheduleAutosave();
          setIsDraggingNode(false);
          return;
        }
        const rawW = Math.max(12, g.startBounds.width);
        const rawH = Math.max(12, g.startBounds.height);
        const nextW =
          g.handle === 'ne' || g.handle === 'se'
            ? world.x - g.anchor.x
            : g.anchor.x - world.x;
        const nextH =
          g.handle === 'sw' || g.handle === 'se'
            ? world.y - g.anchor.y
            : g.anchor.y - world.y;
        const ratioX = nextW / rawW;
        const ratioY = nextH / rawH;
        const dominant =
          Math.abs(ratioX - 1) >= Math.abs(ratioY - 1) ? ratioX : ratioY;
        const scale = Math.max(0.2, Math.min(5, dominant));
        if (!g.historyPushed && Math.abs(scale - 1) > 0.015) {
          if (docRef.current) pushHistorySnapshot(docRef.current);
          g.historyPushed = true;
          setIsDraggingNode(true);
        }
        if (!g.historyPushed) return;
        dragFrame.update((prev) =>
          prev
            ? {
                ...prev,
                strokes: scaleStrokes(
                  g.initialStrokes,
                  g.strokeIds,
                  g.anchor,
                  scale,
                  scale,
                ),
              }
            : prev,
        );
        return;
      }

      if (g.kind === 'marquee') {
        const rect: Rect2D = {
          x: Math.min(g.startWorld.x, world.x),
          y: Math.min(g.startWorld.y, world.y),
          width: Math.abs(world.x - g.startWorld.x),
          height: Math.abs(world.y - g.startWorld.y),
        };
        setMarqueeRect(rect);
        const current = docRef.current;
        if (current) {
          const hitIds = current.nodes
            .filter((n) => rectIntersects(rect, n))
            .map((n) => n.id);
          setSelectedNodeIds(hitIds);
          const hitStrokes = current.strokes
            .filter((s) => strokeIntersectsRect(s, rect))
            .map((s) => s.id);
          setSelectedStrokeIds(hitStrokes);
        }
        return;
      }

      if (g.kind === 'lasso') {
        const current = docRef.current;
        const minStep = 3 / (current?.viewport.zoom ?? 1);
        const last = g.points[g.points.length - 1];
        if (
          !last ||
          Math.hypot(world.x - last.x, world.y - last.y) >= minStep
        ) {
          g.points.push(world);
          setLassoPoints([...g.points]);
          if (current && g.points.length >= 3) {
            const hidden = hiddenMindmapNodes(current.nodes, current.edges);
            const hitIds = current.nodes
              .filter(
                (n) => !hidden.has(n.id) && rectIntersectsPolygon(n, g.points),
              )
              .map((n) => n.id);
            setSelectedNodeIds(
              g.additive
                ? [...new Set([...g.baseSelection, ...hitIds])]
                : hitIds,
            );
            const hitStrokes = current.strokes
              .filter((s) => strokeIntersectsPolygon(s, g.points))
              .map((s) => s.id);
            setSelectedStrokeIds(
              g.additive
                ? [...new Set([...g.baseStrokeSelection, ...hitStrokes])]
                : hitStrokes,
            );
          }
        }
        return;
      }

      if (g.kind === 'stroke') {
        clearSnapTimer();
        if (e.shiftKey && g.rawPoints.length > 0) {
          const snappedLine = buildSnappedLinePoints(
            g.rawPoints[0],
            { x: world.x, y: world.y, pressure: 0.65 },
            true,
          );
          g.points = snappedLine;
          g.snapped = true;
          setLiveStroke((prev) =>
            prev
              ? {
                  ...prev,
                  nib: prev.tool === 'highlighter' ? undefined : 'monoline',
                  points: snappedLine,
                }
              : prev,
          );
          return;
        }

        const sample = stabilizeStrokePoint(
          g.lastSample,
          world.x,
          world.y,
          e.pressure,
          g.isStylus,
          performance.now(),
          stabilizerOn && tool === 'pen',
        );
        const minStep = Math.max(
          1.1,
          1.7 / (docRef.current?.viewport.zoom ?? 1),
        );
        const last = g.points[g.points.length - 1];
        if (
          !last ||
          Math.hypot(sample.x - last.x, sample.y - last.y) >= minStep
        ) {
          if (g.snapped) {
            g.snapped = false;
            g.points = [...g.rawPoints];
          }
          g.lastSample = sample;
          const pt: WhiteboardStrokePoint = {
            x: sample.x,
            y: sample.y,
            pressure: sample.pressure,
          };
          g.points.push(pt);
          g.rawPoints.push({
            x: world.x,
            y: world.y,
            pressure: sample.pressure,
          });
          setLiveStroke((prev) =>
            prev
              ? {
                  ...prev,
                  nib: prev.tool === 'highlighter' ? undefined : penNib,
                  points: [...g.points],
                }
              : prev,
          );

          // Hold still ~360ms to auto-snap straight line / rectangle / ellipse
          snapTimerRef.current = window.setTimeout(() => {
            snapTimerRef.current = null;
            if (gestureRef.current !== g || g.snapped) return;
            const snapped = recognizeSnappedShape(g.points);
            if (!snapped) return;
            g.points = snapped.points;
            g.snapped = true;
            setLiveStroke((prev) =>
              prev
                ? {
                    ...prev,
                    nib: prev.tool === 'highlighter' ? undefined : 'monoline',
                    points: snapped.points,
                  }
                : prev,
            );
            flashSnapToast(snapped.label);
          }, 360);
        }
        return;
      }

      if (g.kind === 'erase') {
        const current = docRef.current;
        if (!current) return;
        const eraseRadius = 14 / current.viewport.zoom;
        if (eraserMode === 'partial') {
          let changed = false;
          const nextStrokes: WhiteboardStroke[] = [];
          for (const s of current.strokes) {
            const res = eraseStrokePartially(s, world, eraseRadius, () =>
              makeId('stroke'),
            );
            if (res.changed) changed = true;
            nextStrokes.push(...res.replacements);
          }
          if (changed) {
            if (!g.erasedAny) {
              pushHistorySnapshot(current);
              g.erasedAny = true;
            }
            setDoc((prev) => (prev ? { ...prev, strokes: nextStrokes } : prev));
          }
        } else {
          const hits = current.strokes.filter((s) =>
            strokeHitTest(s, world, eraseRadius),
          );
          if (hits.length > 0) {
            const hitIds = new Set(hits.map((h) => h.id));
            if (!g.erasedAny) {
              pushHistorySnapshot(current);
              g.erasedAny = true;
            }
            setDoc((prev) =>
              prev
                ? {
                    ...prev,
                    strokes: prev.strokes.filter((s) => !hitIds.has(s.id)),
                  }
                : prev,
            );
          }
        }
        return;
      }

      if (g.kind === 'connect') {
        const current = docRef.current;
        const target =
          current &&
          connectorTarget(
            current,
            g.fromNodeId,
            world,
            hiddenMindmapNodes(current.nodes, current.edges),
          );
        setConnectDraft(
          (prev) =>
            prev && {
              ...prev,
              cursorWorld: target
                ? getNodeAnchorPoint(target.node, target.side)
                : world,
              target: target
                ? { nodeId: target.node.id, side: target.side }
                : undefined,
            },
        );
        return;
      }
      if (g.kind === 'bend-edge') {
        if (!g.historyPushed && docRef.current) {
          pushHistorySnapshot(docRef.current);
          g.historyPushed = true;
        }
        setDoc(
          (prev) =>
            prev && {
              ...prev,
              edges: prev.edges.map((edge) =>
                edge.id === g.edgeId
                  ? {
                      ...edge,
                      bends: edge.bends?.map((bend, index) =>
                        index === g.index ? world : bend,
                      ),
                    }
                  : edge,
              ),
            },
        );
      }
    },
    [
      clearSnapTimer,
      dragFrame,
      clientToWorld,
      eraserMode,
      flashSnapToast,
      penNib,
      pushHistorySnapshot,
      scheduleAutosave,
      stabilizerOn,
      tool,
    ],
  );

  const handleViewportPointerUp = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      const g = gestureRef.current;
      if (!g) return;
      clearSnapTimer();
      dragFrame.finish();
      gestureRef.current = null;
      setIsDraggingNode(false);
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }

      if (g.kind === 'pan') {
        setIsPanning(false);
        return;
      }

      if (
        g.kind === 'drag-nodes' ||
        g.kind === 'drag-strokes' ||
        g.kind === 'scale-strokes' ||
        g.kind === 'resize-node' ||
        g.kind === 'bend-edge'
      ) {
        if (g.historyPushed) scheduleAutosave();
        return;
      }

      if (g.kind === 'marquee') {
        setMarqueeRect(null);
        return;
      }

      if (g.kind === 'lasso') {
        setLassoPoints(null);
        return;
      }

      if (g.kind === 'erase') {
        if (g.erasedAny) scheduleAutosave();
        return;
      }

      if (g.kind === 'draw-box') {
        const world = clientToWorld(e.clientX, e.clientY);
        const rawW = Math.abs(world.x - g.startWorld.x);
        const rawH = Math.abs(world.y - g.startWorld.y);
        const x =
          rawW < 24 ? g.startWorld.x : Math.min(g.startWorld.x, world.x);
        const y =
          rawH < 24 ? g.startWorld.y : Math.min(g.startWorld.y, world.y);
        const current = docRef.current;
        const z = current ? nextZIndex(current.nodes) : 1;
        const isFirstNode = (current?.nodes.length ?? 0) === 0;
        let created: WhiteboardNode;
        if (g.boxType === 'field') {
          created = createFieldNode(x, y, rawW < 24 ? 216 : rawW, 40, z, 1);
          if (rawW >= 24) created.autoSize = false;
        } else if (g.boxType === 'memo') {
          created = createMemoNode(
            x,
            y,
            rawW < 24 ? 178 : rawW,
            44,
            z,
            1,
            'amber',
          );
          if (rawW >= 24) created.autoSize = false;
        } else if (g.boxType === 'note') {
          const visual = isFirstNode ? 'root' : 'branch';
          const tone: WhiteboardColorTone = isFirstNode
            ? 'neutral'
            : DEFAULT_BRANCH_TONE;
          created = createNoteNode(
            x,
            y,
            rawW < 24 ? 148 : rawW,
            34,
            z,
            1,
            tone,
            visual,
          );
          if (rawW >= 24) created.autoSize = false;
        } else if (g.boxType === 'group') {
          created = createGroupNode(
            x,
            y,
            rawW < 24 ? 360 : rawW,
            rawH < 24 ? 240 : rawH,
            0,
          );
          created.memberIds = findGroupChildIds(created, current?.nodes ?? []);
        } else {
          const line = g.boxType === 'line';
          const isClick = Math.max(rawW, rawH) < 6;
          created = {
            id: makeId('graphic'),
            type: g.boxType === 'text' ? 'text' : 'shape',
            shape: isWhiteboardShape(g.boxType) ? g.boxType : undefined,
            reverseLine: line
              ? world.x < g.startWorld.x !== world.y < g.startWorld.y
              : undefined,
            title: '',
            x: isClick ? g.startWorld.x : Math.min(world.x, g.startWorld.x),
            y: isClick ? g.startWorld.y : Math.min(world.y, g.startWorld.y),
            width: isClick ? 144 : Math.max(line ? 1 : 36, rawW),
            height: isClick
              ? line || g.boxType === 'text'
                ? 36
                : 88
              : Math.max(line ? 1 : 28, rawH),
            tone: 'neutral',
            zIndex: z,
          };
        }
        setDrawBoxPreview(null);
        mutateDoc((prev) => ({ ...prev, nodes: [...prev.nodes, created] }));
        setSelectedNodeIds([created.id]);
        setAutoFocusNodeId(created.type !== 'shape' ? created.id : null);
        setSelectedEdgeId(null);
        setTool('select');
        return;
      }

      if (g.kind === 'stroke') {
        const isHl = tool === 'highlighter';
        const finalPoints = g.snapped
          ? g.points
          : simplifyPoints(
              g.points,
              !isHl && penNib === 'fountain' ? 0.65 : 1.1,
            );
        setLiveStroke(null);
        if (finalPoints.length >= 2) {
          const committed: WhiteboardStroke = {
            id: makeId('stroke'),
            tool: isHl ? 'highlighter' : 'pen',
            color: penColor,
            width: isHl ? Math.max(12, penWidth * 4.5) : penWidth,
            opacity: isHl ? 0.34 : 1,
            nib: isHl ? undefined : g.snapped ? 'monoline' : penNib,
            points: finalPoints,
          };
          mutateDoc((prev) => ({
            ...prev,
            strokes: [...prev.strokes, committed],
          }));
        }
        return;
      }

      if (g.kind === 'connect') {
        const world = clientToWorld(e.clientX, e.clientY);
        const current = docRef.current;
        setConnectDraft(null);
        if (!current) return;

        // Check if dropped onto another non-group node
        const target = connectorTarget(
          current,
          g.fromNodeId,
          world,
          hiddenMindmapNodes(current.nodes, current.edges),
        );
        if (g.rebind) {
          if (target) {
            const { edgeId, end } = g.rebind;
            const patch =
              end === 'from'
                ? { fromNode: target.node.id, fromSide: target.side }
                : { toNode: target.node.id, toSide: target.side };
            mutateDoc((board) => ({
              ...board,
              edges: board.edges.map((edge) =>
                edge.id === edgeId
                  ? { ...edge, ...patch, mindmap: false }
                  : edge,
              ),
            }));
          }
          return;
        }

        if (target) {
          finalizeConnectionToNode(
            g.fromNodeId,
            g.fromSide,
            target.node.id,
            target.side,
          );
          return;
        }

        // Dropped on blank canvas → auto-spawn sleek connected mindmap child node!
        const dist = Math.hypot(
          world.x - g.fromPoint.x,
          world.y - g.fromPoint.y,
        );
        if (dist >= 38) {
          const parentNode = current.nodes.find((n) => n.id === g.fromNodeId);
          const childTone = resolveChildNodeTone(parentNode);
          const isLeftward = world.x < g.fromPoint.x;
          const child =
            parentNode?.type === 'field'
              ? createFieldNode(
                  isLeftward ? world.x - 216 : world.x,
                  world.y - 36,
                  216,
                  74,
                  nextZIndex(current.nodes),
                  1,
                  childTone,
                )
              : createNoteNode(
                  isLeftward ? world.x - 148 : world.x,
                  world.y - 17,
                  148,
                  34,
                  nextZIndex(current.nodes),
                  1,
                  childTone,
                  'branch',
                );
          const toSide = pickNearestSide(child, g.fromPoint);
          const edge: WhiteboardEdge = {
            id: makeId('edge'),
            fromNode: g.fromNodeId,
            fromSide: g.fromSide,
            toNode: child.id,
            toSide,
            label: '',
            style: 'curved',
            arrow: false,
            mindmap: true,
            tone: childTone,
          };
          mutateDoc((prev) => ({
            ...prev,
            nodes: [...prev.nodes, child],
            edges: [...prev.edges, edge],
          }));
          setSelectedNodeIds([child.id]);
          setAutoFocusNodeId(child.id);
          setSelectedEdgeId(null);
        }
      }
    },
    [
      clearSnapTimer,
      dragFrame,
      clientToWorld,
      finalizeConnectionToNode,
      mutateDoc,
      nextZIndex,
      penColor,
      penNib,
      penWidth,
      scheduleAutosave,
      tool,
    ],
  );

  const handleViewportWheel = useCallback(
    (e: WheelEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      if (
        e.target instanceof Element &&
        e.target.closest(
          '.wb-canvas-dock, .wb-canvas-hierarchy, .wb-stroke-toolbar',
        )
      )
        return;
      if (isEditableEventTarget(e.target) && !mod) return;
      e.preventDefault();
      const rect = viewportRef.current?.getBoundingClientRect();
      if (!rect) return;
      const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? rect.height : 1;
      if (!mod) {
        const dx = (e.shiftKey && !e.deltaX ? e.deltaY : e.deltaX) * unit;
        const dy = e.shiftKey && !e.deltaX ? 0 : e.deltaY * unit;
        setViewport((vp) => ({ ...vp, x: vp.x - dx, y: vp.y - dy }));
        return;
      }
      const sx = e.clientX - rect.left,
        sy = e.clientY - rect.top;
      const factor = Math.exp(-e.deltaY * unit * 0.0015);
      setViewport((vp) => {
        const zoom = clampZoom(vp.zoom * factor),
          ratio = zoom / vp.zoom;
        return {
          x: sx - (sx - vp.x) * ratio,
          y: sy - (sy - vp.y) * ratio,
          zoom,
        };
      });
    },
    [setViewport],
  );

  useEffect(() => {
    const viewport = viewportRef.current;
    if (!active || !viewport) return;
    viewport.addEventListener('wheel', handleViewportWheel, { passive: false });
    return () => viewport.removeEventListener('wheel', handleViewportWheel);
  }, [active, handleViewportWheel]);

  const handleCanvasDragOver = useCallback((e: ReactDragEvent) => {
    const types = e.dataTransfer.types;
    const files = types.includes('Files');
    if (!files && !types.includes(WB_DRAG_REF_MIME)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    if (files) setIsImageDropTarget(true);
  }, []);

  const handleCanvasDrop = useCallback(
    (e: ReactDragEvent) => {
      if (e.dataTransfer.files.length) {
        e.preventDefault();
        setIsImageDropTarget(false);
        void insertImages(
          Array.from(e.dataTransfer.files),
          clientToWorld(e.clientX, e.clientY),
        );
        return;
      }
      const raw = e.dataTransfer.getData(WB_DRAG_REF_MIME);
      if (!raw) return;
      e.preventDefault();
      try {
        const ref = JSON.parse(raw) as WhiteboardEntityRef;
        const world = clientToWorld(e.clientX, e.clientY);
        handleInsertEntityAt(ref, world);
      } catch {
        // ignore invalid payload
      }
    },
    [clientToWorld, handleInsertEntityAt, insertImages],
  );

  const handleCreateChild = useCallback(
    (parentId: string, afterId?: string) => {
      const current = docRef.current;
      const parentNode = current?.nodes.find(
        (n) => n.id === parentId && n.type !== 'group',
      );
      if (current && parentNode) {
        const childTone = resolveChildNodeTone(parentNode);
        const childSize = { width: 148, height: 34 };
        const placed = placeNewMindmapChild(
          current,
          parentNode,
          childSize,
          afterId,
        );
        const child = createNoteNode(
          placed.x,
          placed.y,
          childSize.width,
          childSize.height,
          nextZIndex(current.nodes),
          1,
          childTone,
          'branch',
        );
        const edge: WhiteboardEdge = {
          id: makeId('edge'),
          fromNode: parentNode.id,
          fromSide: 'right',
          toNode: child.id,
          toSide: 'left',
          label: '',
          style: 'curved',
          arrow: false,
          mindmap: true,
          tone: childTone,
        };
        mutateDoc((prev) => {
          const edges = [...prev.edges];
          const siblingEdge = afterId
            ? edges.findIndex(
                (e) => e.fromNode === parentId && e.toNode === afterId,
              )
            : -1;
          edges.splice(
            siblingEdge < 0 ? edges.length : siblingEdge + 1,
            0,
            edge,
          );
          return {
            ...prev,
            nodes: [
              ...prev.nodes.map((n) =>
                n.id === parentId ? { ...n, collapsed: false } : n,
              ),
              child,
            ],
            edges,
          };
        });
        setSelectedNodeIds([child.id]);
        setAutoFocusNodeId(child.id);
        setSelectedEdgeId(null);
      }
    },
    [mutateDoc, nextZIndex],
  );

  const handleCreateSibling = useCallback(
    (nodeId: string) => {
      const current = docRef.current;
      if (!current) return;
      const parentId = mindmapForest(current.nodes, current.edges).parent.get(
        nodeId,
      );
      handleCreateChild(parentId ?? nodeId, parentId ? nodeId : undefined);
    },
    [handleCreateChild],
  );

  const handleAttachMemo = useCallback(
    (targetId: string) => {
      const current = docRef.current;
      const targetNode = current?.nodes.find(
        (n) => n.id === targetId && n.type !== 'group',
      );
      if (!current || !targetNode) return;

      const memoW = 178;
      const memoH = 44;
      const busySides = new Set(
        current.edges
          .filter((ed) => ed.fromNode === targetNode.id)
          .map((ed) => ed.fromSide),
      );
      const attachedMemoCount = current.edges.filter((ed) => {
        if (ed.fromNode !== targetNode.id) return false;
        const dst = current.nodes.find((n) => n.id === ed.toNode);
        return dst?.type === 'memo';
      }).length;
      const candidates: Array<{
        x: number;
        y: number;
        fromSide: WhiteboardSide;
        toSide: WhiteboardSide;
      }> = [
        {
          x: targetNode.x + targetNode.width + 44,
          y: targetNode.y + attachedMemoCount * 62,
          fromSide: 'right',
          toSide: 'left',
        },
        {
          x: targetNode.x + attachedMemoCount * 36,
          y: targetNode.y + targetNode.height + 36,
          fromSide: 'bottom',
          toSide: 'top',
        },
        {
          x: targetNode.x + attachedMemoCount * 36,
          y: targetNode.y - memoH - 36,
          fromSide: 'top',
          toSide: 'bottom',
        },
        {
          x: targetNode.x - memoW - 44,
          y: targetNode.y + attachedMemoCount * 62,
          fromSide: 'left',
          toSide: 'right',
        },
      ];
      const otherNodes = current.nodes.filter(
        (n) => n.type !== 'group' && n.id !== targetNode.id,
      );
      const isClear = (cand: { x: number; y: number }) => {
        const padded: Rect2D = {
          x: cand.x - 10,
          y: cand.y - 10,
          width: memoW + 20,
          height: memoH + 20,
        };
        return !otherNodes.some((n) => rectIntersects(padded, n));
      };
      const chosen =
        candidates.find((c) => !busySides.has(c.fromSide) && isClear(c)) ??
        candidates.find((c) => isClear(c)) ??
        candidates[0];

      const memoNode = createMemoNode(
        chosen.x,
        chosen.y,
        memoW,
        memoH,
        nextZIndex(current.nodes),
        1,
        'amber',
      );
      const edge: WhiteboardEdge = {
        id: makeId('edge'),
        fromNode: targetNode.id,
        fromSide: chosen.fromSide,
        toNode: memoNode.id,
        toSide: chosen.toSide,
        label: '',
        style: 'curved',
        dashed: true,
        arrow: false,
        mindmap: false,
        tone: 'amber',
      };
      mutateDoc((prev) => ({
        ...prev,
        nodes: [...prev.nodes, memoNode],
        edges: [...prev.edges, edge],
      }));
      setSelectedNodeIds([memoNode.id]);
      setAutoFocusNodeId(memoNode.id);
      setSelectedEdgeId(null);
    },
    [mutateDoc, nextZIndex],
  );

  const handleArrangeMindmap = useCallback(() => {
    mutateDoc((prev) =>
      layoutMindmap(
        prev,
        selectedNodeIds.length === 1 ? selectedNodeIds[0] : undefined,
      ),
    );
  }, [mutateDoc, selectedNodeIds]);

  const handleToggleCollapse = useCallback(
    (nodeId: string) => {
      mutateDoc((prev) => ({
        ...prev,
        nodes: prev.nodes.map((n) =>
          n.id === nodeId ? { ...n, collapsed: !n.collapsed } : n,
        ),
      }));
      setSelectedNodeIds([nodeId]);
      setAutoFocusNodeId(null);
      viewportRef.current?.focus();
    },
    [mutateDoc],
  );

  const requestNodeEdit = useCallback(
    (
      nodeId: string,
      target: 'title' | 'new-field' | 'memo-title' = 'title',
    ) => {
      setSelectedNodeIds([nodeId]);
      setSelectedEdgeId(null);
      setNodeEditRequest((previous) => ({
        id: (previous?.id ?? 0) + 1,
        nodeId,
        target,
      }));
    },
    [],
  );
  const handleFinishEdit = useCallback(() => viewportRef.current?.focus(), []);

  // ─── Keyboard Shortcuts ───────────────────────────────────────────────────

  useEffect(() => {
    if (!active) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (restoringRef.current || e.isComposing || e.keyCode === 229) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        void flushSaveNow();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        setShowCanvasSearch(true);
        return;
      }
      if (isEditableEventTarget(e.target)) return;
      const chrome = (e.target as HTMLElement | null)?.closest(
        '.wb-inspector, .wb-topbar, .wb-canvas-dock, .wb-boards-rail, .wb-resource-drawer',
      );
      if (chrome && !e.ctrlKey && !e.metaKey) return;
      if (
        (e.target as HTMLElement | null)?.closest('button, [role="button"]') &&
        [
          'Enter',
          ' ',
          'ArrowLeft',
          'ArrowRight',
          'ArrowUp',
          'ArrowDown',
        ].includes(e.key)
      )
        return;
      if (e.code === 'Space') {
        e.preventDefault();
        setSpacePressed(true);
        return;
      }
      const mod = e.ctrlKey || e.metaKey;
      const k = e.key.toLowerCase();
      if (mod && k === 'z') {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
        return;
      }
      if (mod && k === 'y') {
        e.preventDefault();
        handleRedo();
        return;
      }
      if (mod && k === 'd') {
        e.preventDefault();
        handleDuplicateSelected();
        return;
      }
      if (mod && k === '0') {
        e.preventDefault();
        fitContentToView();
        return;
      }
      if (mod && k === 'l') {
        e.preventDefault();
        handleArrangeMindmap();
        return;
      }
      if (!mod && !e.altKey && selectedNodeIds.length === 1) {
        const id = selectedNodeIds[0];
        if (e.key === '/') {
          e.preventDefault();
          handleToggleCollapse(id);
          return;
        }
        if (e.key === 'Enter') {
          e.preventDefault();
          handleCreateSibling(id);
          return;
        }
        if (e.key === 'F2') {
          e.preventDefault();
          requestNodeEdit(id);
          return;
        }
        if (e.key.startsWith('Arrow') && docRef.current) {
          const next = mindmapNeighbor(docRef.current, id, e.key);
          if (next) {
            e.preventDefault();
            setSelectedNodeIds([next]);
            setAutoFocusNodeId(null);
            centerOnNode(docRef.current, next);
          }
          return;
        }
      }
      if (e.key === 'Tab' && !e.shiftKey && selectedNodeIds.length === 1) {
        e.preventDefault();
        handleCreateChild(selectedNodeIds[0]);
        return;
      }
      if (e.key === 'Delete' || e.key === 'Backspace') {
        if (selectedNodeIds.length > 0 || selectedStrokeIds.length > 0) {
          e.preventDefault();
          if (selectedNodeIds.length > 0) {
            handleDeleteNodes(selectedNodeIds, !e.shiftKey);
          }
          if (selectedStrokeIds.length > 0) {
            const doomed = new Set(selectedStrokeIds);
            mutateDoc((prev) => ({
              ...prev,
              strokes: prev.strokes.filter((s) => !doomed.has(s.id)),
            }));
            setSelectedStrokeIds([]);
          }
        } else if (selectedEdgeId) {
          e.preventDefault();
          mutateDoc((prev) => ({
            ...prev,
            edges: prev.edges.filter((ed) => ed.id !== selectedEdgeId),
          }));
          setSelectedEdgeId(null);
        }
        return;
      }
      if (
        !mod &&
        !e.altKey &&
        e.shiftKey &&
        k === 'm' &&
        selectedNodeIds.length === 1
      ) {
        e.preventDefault();
        handleAttachMemo(selectedNodeIds[0]);
        return;
      }
      if (!mod && !e.altKey && !e.shiftKey) {
        if (k === 'v') setTool('select');
        else if (k === 'l') setTool('lasso');
        else if (k === 'h') setTool('pan');
        else if (k === 'b') setTool('field');
        else if (k === 'n') setTool('note');
        else if (k === 'm') setTool('memo');
        else if (k === 'f') setTool('group');
        else if (k === 'a') setTool('edge');
        else if (k === 'p') setTool('pen');
        else if (k === 'x') setTool('highlighter');
        else if (k === 't') setTool('text');
        else if (k === 'e') setTool('eraser');
        else if (k === 'escape') {
          setTool('select');
          setSelectedNodeIds([]);
          setSelectedStrokeIds([]);
          setSelectedEdgeId(null);
        }
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') setSpacePressed(false);
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    const onBlur = () => {
      clearSnapTimer();
      setSpacePressed(false);
      setIsPanning(false);
      gestureRef.current = null;
      setLiveStroke(null);
      setDrawBoxPreview(null);
      setMarqueeRect(null);
      setLassoPoints(null);
      setConnectDraft(null);
    };
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    };
  }, [
    active,
    clearSnapTimer,
    fitContentToView,
    handleDeleteNodes,
    handleDuplicateSelected,
    handleRedo,
    handleUndo,
    handleCreateChild,
    handleCreateSibling,
    handleAttachMemo,
    handleArrangeMindmap,
    handleToggleCollapse,
    requestNodeEdit,
    centerOnNode,
    flushSaveNow,
    mutateDoc,
    selectedEdgeId,
    selectedNodeIds,
    selectedStrokeIds,
  ]);

  // ─── Exports ──────────────────────────────────────────────────────────────

  async function deferDraft(draft: WhiteboardDraft) {
    try {
      await deferWhiteboardDraft(draft.boardId, draft.token);
      setPendingDrafts((items) =>
        items.map((item) =>
          item.token === draft.token ? { ...item, deferred: true } : item,
        ),
      );
    } catch {
      setBoardError('未能记住忽略操作，草稿仍保留在本地。');
    }
  }

  async function restoreDraft(
    draft: WhiteboardDraft,
    copy: boolean,
    preserveCurrent = false,
  ) {
    if (
      restoringRef.current ||
      loadingBoard ||
      docRef.current?.id !== draft.boardId
    )
      return;
    if (
      !copy &&
      (dirtyRef.current || draft.baseUpdatedAt !== savedUpdatedAtRef.current)
    ) {
      setBoardError('当前白板已有其他修改，请恢复为副本。');
      return;
    }
    restoringRef.current = true;
    setRestoring(true);
    const request = loadRequestRef.current;
    const revision = saveRevisionRef.current;
    try {
      const scene = parseWhiteboardBackup(JSON.stringify(draft.scene));
      // Persist the selected snapshot before replacing any in-memory document.
      // A failed write leaves the active canvas, its undo stack and the archive intact.
      const target = copy
        ? (
            await whiteboardApi.create(
              scene.title + '（恢复副本）',
              scene.category,
            )
          ).summary
        : null;
      const next = {
        ...scene,
        id: target?.id ?? draft.boardId,
        title: target?.title ?? scene.title,
        updatedAt: Date.now(),
      };
      const summary = await saveQueueRef.current.run(() =>
        whiteboardApi.save(
          next.id,
          next.title.trim() || '未命名白板',
          next.category || '默认白板',
          JSON.stringify(next),
          extractWhiteboardLinks(next, documentsRef.current),
          target?.updatedAt ?? draft.baseUpdatedAt,
        ),
      );
      let warning = '';
      try {
        await removeWhiteboardDraft(draft.boardId, draft.token);
      } catch {
        warning = '已保存恢复结果，本地旧草稿暂未清理。';
      }
      if (!mountedRef.current) return;
      setBoards((previous) => [
        summary,
        ...previous.filter((b) => b.id !== summary.id),
      ]);
      setPendingDrafts((items) =>
        items.filter((item) => item.token !== draft.token),
      );
      if (
        request !== loadRequestRef.current ||
        docRef.current?.id !== draft.boardId
      )
        return;
      if (
        copy &&
        dirtyRef.current &&
        (!preserveCurrent || revision !== saveRevisionRef.current)
      ) {
        // Do not switch away from an unsaved board, even if its save has failed.
        setBoardError('已创建恢复副本，当前白板仍有未保存的修改。');
        return;
      }
      if (copy) setPendingDrafts([]);
      dirtyRef.current = false;
      savedUpdatedAtRef.current = summary.updatedAt;
      openCanvasView(
        {
          ...next,
          title: summary.title,
          category: summary.category,
          updatedAt: summary.updatedAt,
        },
        true,
      );
      setUndoStack([]);
      setRedoStack([]);
      setSelectedNodeIds([]);
      setSelectedEdgeId(null);
      setAutoFocusNodeId(null);
      setSaveState('saved');
      setBoardError(warning || null);
    } catch (error) {
      if (mountedRef.current)
        setBoardError('未能恢复，已保留原草稿。' + String(error));
    } finally {
      restoringRef.current = false;
      if (mountedRef.current) setRestoring(false);
    }
  }

  async function openRecoveryFile(file: File) {
    const current = docRef.current;
    try {
      const raw = await file.text();
      if (docRef.current?.id !== current?.id) return;
      const preview = JSON.parse(raw);
      if (preview?.type === 'excalidraw') {
        const imported = readExcalidraw(
          preview,
          file.name.replace(/\.(excalidraw|json)$/i, ''),
        );
        waitingForRecoveryRef.current = !dirtyRef.current;
        setRecovery({ ...imported, canReplace: false, external: true });
        return;
      }
      const scene = parseWhiteboardBackup(raw);
      waitingForRecoveryRef.current = !dirtyRef.current;
      setRecovery({
        scene,
        canReplace:
          scene.id === current?.id &&
          scene.updatedAt >= savedUpdatedAtRef.current &&
          !dirtyRef.current,
      });
    } catch (error) {
      setBoardError(`无法读取白板备份：${String(error)}`);
    }
  }

  async function restoreRecovery(asCopy: boolean) {
    if (!recovery || (!asCopy && (!recovery.canReplace || dirtyRef.current)))
      return;
    const current = asCopy
      ? await createNewBoard(
          recovery.external
            ? recovery.scene.title
            : `${recovery.scene.title}（恢复副本）`,
          recovery.scene.category,
        )
      : docRef.current;
    if (!current || (!asCopy && current.id !== recovery.scene.id)) return;
    const next = {
      ...recovery.scene,
      id: current.id,
      title: asCopy ? current.title : recovery.scene.title,
      updatedAt: Date.now(),
    };
    waitingForRecoveryRef.current = false;
    openCanvasView(next, true);
    setRecovery(null);
    setUndoStack([]);
    setRedoStack([]);
    setSelectedNodeIds([]);
    setSelectedEdgeId(null);
    scheduleAutosave();
    const saved = await flushSaveNow(docRef.current);
    if (saved && recovery.external) fitContentToView();
  }

  const handleExportMindmapClick = useCallback(() => {
    if (!docRef.current) return;
    const md = whiteboardToMindmapMarkdown(docRef.current);
    onExportMindmap(md, docRef.current.title || '白板思维导图');
  }, [onExportMindmap]);

  async function exportWhiteboard(
    format: 'svg' | 'png' | 'clipboard' | 'backup' | 'excalidraw',
    selection = false,
  ): Promise<boolean> {
    const current = docRef.current;
    if (!current) return false;
    const scene =
      format === 'backup'
        ? wholeBoard(current)
        : selection
          ? whiteboardSelection(current, selectedNodeIds)
          : current;
    const name = (current.title || 'whiteboard').replace(/[\\/:*?"<>|]+/g, '_');
    const filename = `${name}${selection ? '-选区' : ''}`;
    try {
      if (format === 'svg') {
        downloadWhiteboardFile(
          new Blob([whiteboardToSvg(scene)], {
            type: 'image/svg+xml;charset=utf-8',
          }),
          `${filename}.svg`,
        );
      } else if (format === 'png') {
        downloadWhiteboardFile(await whiteboardToPng(scene), `${filename}.png`);
      } else if (format === 'clipboard') {
        await navigator.clipboard.write([
          new ClipboardItem({ 'image/png': whiteboardToPng(scene) }),
        ]);
      } else if (format === 'backup') {
        downloadWhiteboardFile(
          new Blob([JSON.stringify(scene)], { type: 'application/json' }),
          `${filename}.smboard.json`,
        );
      } else {
        const { json, notices } = writeExcalidraw(scene);
        downloadWhiteboardFile(
          new Blob([json], { type: 'application/json' }),
          `${filename}.excalidraw`,
        );
        setExportNotices(notices);
      }
      return true;
    } catch (error) {
      setBoardError(`白板导出失败：${String(error)}`);
      return false;
    }
  }

  // ─── Computed Edge Geometry & Minimap ─────────────────────────────────────

  const nodeMap = useMemo(
    () => new Map((doc?.nodes ?? []).map((n) => [n.id, n])),
    [doc?.nodes],
  );

  const hierarchy = useMemo(
    () => mindmapForest(doc?.nodes ?? [], doc?.edges ?? []),
    [doc?.nodes, doc?.edges],
  );
  const hiddenNodeIds = useMemo(
    () => hiddenMindmapNodes(doc?.nodes ?? [], doc?.edges ?? []),
    [doc?.nodes, doc?.edges],
  );
  const sceneNodes = useMemo(
    () => (doc?.nodes ?? []).filter((n) => !hiddenNodeIds.has(n.id)),
    [doc?.nodes, hiddenNodeIds],
  );

  // Edge and node objects are immutable. Moving a node only invalidates
  // geometry for its incident edges and discarded documents stay collectible.
  const pathCache = useMemo(
    () =>
      new WeakMap<
        WhiteboardEdge,
        {
          from: WhiteboardNode;
          to: WhiteboardNode;
          geometry: ReturnType<typeof computeEdgePath>;
          bounds: { minX: number; minY: number; maxX: number; maxY: number };
        }
      >(),
    [],
  );
  const edgeIndex = useMemo(() => {
    const index = new ViewportIndex<
      { edge: WhiteboardEdge } & ReturnType<typeof computeEdgePath>
    >();
    for (const edge of doc?.edges ?? []) {
      const from = nodeMap.get(edge.fromNode),
        to = nodeMap.get(edge.toNode);
      if (
        !from ||
        !to ||
        hiddenNodeIds.has(from.id) ||
        hiddenNodeIds.has(to.id)
      )
        continue;
      let cached = pathCache.get(edge);
      if (!cached || cached.from !== from || cached.to !== to) {
        const a = getNodeAnchorPoint(from, edge.fromSide),
          b = getNodeAnchorPoint(to, edge.toSide);
        const geometry = computeEdgePath(
          a,
          edge.fromSide,
          b,
          edge.toSide,
          edge.style,
          edge.bends,
        );
        // Cubic control points extend at most 160 world units. Keep bent
        // connectors whose two endpoints both lie outside the viewport.
        const points = [a, b, ...(edge.bends ?? [])];
        const xs = points.map((p) => p.x),
          ys = points.map((p) => p.y);
        const bounds = {
          minX: Math.min(...xs) - 160,
          minY: Math.min(...ys) - 160,
          maxX: Math.max(...xs) + 160,
          maxY: Math.max(...ys) + 160,
        };
        cached = { from, to, geometry, bounds };
        pathCache.set(edge, cached);
      }
      index.insert(cached.bounds, { edge, ...cached.geometry });
    }
    return index;
  }, [doc?.edges, nodeMap, hiddenNodeIds, pathCache]);
  const nodeIndex = useMemo(() => {
    const index = new ViewportIndex<WhiteboardNode>();
    const order = new Map<string, number>();
    sceneNodes.forEach((node, i) => {
      order.set(node.id, i);
      index.insert(
        {
          minX: node.x,
          minY: node.y,
          maxX: node.x + node.width,
          maxY: node.y + node.height,
        },
        node,
      );
    });
    return { index, order };
  }, [sceneNodes]);

  const selectedEdge = useMemo(
    () => doc?.edges.find((e) => e.id === selectedEdgeId) ?? null,
    [doc?.edges, selectedEdgeId],
  );

  const minimapBounds = useMemo(() => {
    if (!doc) return { x: -400, y: -300, width: 1200, height: 800 };
    const b = computeContentBounds(sceneNodes, doc.strokes);
    if (!b) return { x: -200, y: -150, width: 1200, height: 800 };
    const pad = 160;
    return {
      x: b.x - pad,
      y: b.y - pad,
      width: Math.max(800, b.width + pad * 2),
      height: Math.max(520, b.height + pad * 2),
    };
  }, [sceneNodes, doc?.strokes]);

  const vp = doc?.viewport ?? { x: 0, y: 0, zoom: 1 };
  const selectedSet = useMemo(
    () => new Set(selectedNodeIds),
    [selectedNodeIds],
  );
  const windowBounds = useMemo(() => {
    if (!viewportSize.width || !viewportSize.height)
      return {
        minX: -Infinity,
        minY: -Infinity,
        maxX: Infinity,
        maxY: Infinity,
      };
    return {
      minX: (-vp.x - 160) / vp.zoom,
      minY: (-vp.y - 160) / vp.zoom,
      maxX: (viewportSize.width - vp.x + 160) / vp.zoom,
      maxY: (viewportSize.height - vp.y + 160) / vp.zoom,
    };
  }, [viewportSize, vp.x, vp.y, vp.zoom]);
  const renderedEdges = useMemo(
    () => edgeIndex.query(windowBounds),
    [edgeIndex, windowBounds],
  );
  const visibleNodes = useMemo(() => {
    const { index, order } = nodeIndex;
    const visible = new Set(index.query(windowBounds));
    for (const id of [...selectedSet, autoFocusNodeId]) {
      if (id && order.has(id)) visible.add(nodeMap.get(id)!);
    }
    return Array.from(visible).sort(
      (a, b) => order.get(a.id)! - order.get(b.id)!,
    );
  }, [nodeIndex, nodeMap, windowBounds, selectedSet, autoFocusNodeId]);
  const effectiveTool: WhiteboardTool = spacePressed ? 'pan' : tool;
  const gridSpacing =
    24 * vp.zoom * Math.pow(2, Math.ceil(Math.log2(18 / (24 * vp.zoom))));
  const paperPattern: WhiteboardPaperPattern =
    doc?.paperPattern ?? (showGrid ? 'dots' : 'blank');
  const handleSetPaperPattern = useCallback(
    (next: WhiteboardPaperPattern) => {
      setShowGrid(next !== 'blank');
      mutateDoc((prev) => ({ ...prev, paperPattern: next }), false);
    },
    [mutateDoc],
  );
  const handleSwitchCanvasMode = useCallback((next: WhiteboardCanvasMode) => {
    setCanvasMode(next);
    setInsertSection(null);
    if (next === 'manuscript') {
      setTool((prev) =>
        prev === 'pen' ||
        prev === 'highlighter' ||
        prev === 'eraser' ||
        prev === 'text' ||
        prev === 'lasso' ||
        prev === 'select' ||
        prev === 'pan'
          ? prev
          : 'pen',
      );
    }
  }, []);
  const selectedStrokeSet = useMemo(
    () => new Set(selectedStrokeIds),
    [selectedStrokeIds],
  );
  const [gpuStrokeUnderlayReady, setGpuStrokeUnderlayReady] = useState(false);
  const shouldOffloadStrokesToGpu = (doc?.strokes.length ?? 0) >= 64;
  const gpuBackgroundStrokes = useMemo(() => {
    if (!shouldOffloadStrokesToGpu || !doc) return emptyStrokes;
    return doc.strokes.filter((s) => !selectedStrokeSet.has(s.id));
  }, [shouldOffloadStrokesToGpu, doc, selectedStrokeSet]);
  const svgForegroundStrokes = useMemo(() => {
    const all = doc?.strokes ?? emptyStrokes;
    if (!shouldOffloadStrokesToGpu || !gpuStrokeUnderlayReady) return all;
    if (selectedStrokeSet.size === 0) return emptyStrokes;
    return all.filter((s) => selectedStrokeSet.has(s.id));
  }, [
    doc?.strokes,
    shouldOffloadStrokesToGpu,
    gpuStrokeUnderlayReady,
    selectedStrokeSet,
  ]);
  const selectedStrokesBounds = useMemo(() => {
    if (!doc || selectedStrokeSet.size === 0) return null;
    const matched = doc.strokes.filter((s) => selectedStrokeSet.has(s.id));
    if (matched.length === 0) return null;
    return computeStrokesBounds(matched);
  }, [doc, selectedStrokeSet]);

  const handleRecolorSelectedStrokes = useCallback(
    (color: string) => {
      if (selectedStrokeIds.length === 0) return;
      const target = new Set(selectedStrokeIds);
      mutateDoc((prev) => ({
        ...prev,
        strokes: prev.strokes.map((s) =>
          target.has(s.id) ? { ...s, color } : s,
        ),
      }));
    },
    [mutateDoc, selectedStrokeIds],
  );

  const handleDuplicateSelectedStrokes = useCallback(() => {
    if (!docRef.current || selectedStrokeIds.length === 0) return;
    const target = new Set(selectedStrokeIds);
    const clones: WhiteboardStroke[] = docRef.current.strokes
      .filter((s) => target.has(s.id))
      .map((s) => ({
        ...s,
        id: makeId('stroke'),
        points: s.points.map((pt) => ({
          ...pt,
          x: pt.x + 24,
          y: pt.y + 24,
        })),
      }));
    if (clones.length === 0) return;
    mutateDoc((prev) => ({
      ...prev,
      strokes: [...prev.strokes, ...clones],
    }));
    setSelectedStrokeIds(clones.map((c) => c.id));
  }, [mutateDoc, selectedStrokeIds]);

  const handleDeleteSelectedStrokes = useCallback(() => {
    if (selectedStrokeIds.length === 0) return;
    const target = new Set(selectedStrokeIds);
    mutateDoc((prev) => ({
      ...prev,
      strokes: prev.strokes.filter((s) => !target.has(s.id)),
    }));
    setSelectedStrokeIds([]);
  }, [mutateDoc, selectedStrokeIds]);

  const handleStartDragStrokes = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      if (e.button !== 0 || !docRef.current || selectedStrokeIds.length === 0)
        return;
      e.stopPropagation();
      const world = clientToWorld(e.clientX, e.clientY);
      gestureRef.current = {
        kind: 'drag-strokes',
        strokeIds: new Set(selectedStrokeIds),
        startWorld: world,
        initialStrokes: docRef.current.strokes,
        historyPushed: false,
      };
      viewportRef.current?.setPointerCapture(e.pointerId);
    },
    [clientToWorld, selectedStrokeIds],
  );

  const handleStartScaleStrokes = useCallback(
    (
      e: ReactPointerEvent<HTMLButtonElement>,
      handle: 'nw' | 'ne' | 'sw' | 'se',
    ) => {
      if (
        e.button !== 0 ||
        !docRef.current ||
        !selectedStrokesBounds ||
        selectedStrokeIds.length === 0
      )
        return;
      e.stopPropagation();
      const b = selectedStrokesBounds;
      const anchor: Point2D = {
        x: handle === 'ne' || handle === 'se' ? b.x : b.x + b.width,
        y: handle === 'sw' || handle === 'se' ? b.y : b.y + b.height,
      };
      gestureRef.current = {
        kind: 'scale-strokes',
        strokeIds: new Set(selectedStrokeIds),
        handle,
        anchor,
        startBounds: b,
        initialStrokes: docRef.current.strokes,
        historyPushed: false,
      };
      viewportRef.current?.setPointerCapture(e.pointerId);
    },
    [selectedStrokeIds, selectedStrokesBounds],
  );

  const canvasPaperStyle = useMemo(() => {
    if (paperPattern === 'blank') return undefined;
    if (paperPattern === 'dots') {
      return {
        backgroundSize: `${gridSpacing}px ${gridSpacing}px`,
        backgroundPosition: `${vp.x % gridSpacing}px ${vp.y % gridSpacing}px`,
      };
    }
    if (paperPattern === 'ruled') {
      const ruledSpacing = Math.max(18, 32 * vp.zoom);
      return {
        backgroundSize: `100% ${ruledSpacing}px`,
        backgroundPosition: `0px ${vp.y % ruledSpacing}px`,
      };
    }
    const majorSpacing = gridSpacing * 5;
    return {
      backgroundSize: `${gridSpacing}px ${gridSpacing}px, ${gridSpacing}px ${gridSpacing}px, ${majorSpacing}px ${majorSpacing}px, ${majorSpacing}px ${majorSpacing}px`,
      backgroundPosition: `${vp.x % gridSpacing}px ${vp.y % gridSpacing}px, ${vp.x % gridSpacing}px ${vp.y % gridSpacing}px, ${vp.x % majorSpacing}px ${vp.y % majorSpacing}px, ${vp.x % majorSpacing}px ${vp.y % majorSpacing}px`,
    };
  }, [gridSpacing, paperPattern, vp.x, vp.y, vp.zoom]);
  const inspectorNode =
    selectedNodeIds.length === 1
      ? (nodeMap.get(selectedNodeIds[0]) ?? null)
      : null;
  const rootBoard = useMemo(
    () => (doc ? wholeBoard(doc) : null),
    [doc, wholeBoard],
  );
  const boardHierarchy = useMemo(
    () => (rootBoard ? describeWhiteboardHierarchy(rootBoard) : null),
    [rootBoard],
  );
  const canvasTrail = rootBoard
    ? whiteboardCanvasTrail(rootBoard, canvasPath)
    : [];
  const entryNodeId = canvasTrail.at(-1)?.childCanvas?.entryNodeId;
  const nodeScreenBox = (node: WhiteboardNode) => ({
    left: Math.round(vp.x) + node.x * vp.zoom,
    top: Math.round(vp.y) + node.y * vp.zoom,
    width: node.width * vp.zoom,
    height: node.height * vp.zoom,
  });
  const searchMatches = canvasQuery.trim()
    ? (doc?.nodes ?? []).filter((node) => {
        const query = canvasQuery.trim().toLocaleLowerCase();
        return [
          node.title,
          node.markdown,
          ...(node.fields?.flatMap(({ key, value }) => [key, value]) ?? []),
        ].some((part) => part?.toLocaleLowerCase().includes(query));
      })
    : [];
  function locateCanvasMatch(nodeId: string) {
    const current = docRef.current;
    if (!current) return;
    if (hiddenNodeIds.has(nodeId)) {
      const ancestors = new Set<string>();
      let parent = hierarchy.parent.get(nodeId);
      while (parent && !ancestors.has(parent)) {
        ancestors.add(parent);
        parent = hierarchy.parent.get(parent);
      }
      mutateDoc((board) => ({
        ...board,
        nodes: board.nodes.map((node) =>
          ancestors.has(node.id) && node.collapsed
            ? { ...node, collapsed: false }
            : node,
        ),
      }));
    }
    centerOnNode(docRef.current ?? current, nodeId);
    setShowCanvasSearch(false);
    viewportRef.current?.focus();
  }
  const selectedRelatedEdges = useMemo(() => {
    if (!doc || selectedNodeIds.length <= 1) return [] as WhiteboardEdge[];
    const selectedSet = new Set(selectedNodeIds);
    const primary = doc.edges.filter((edge) => selectedSet.has(edge.toNode));
    if (primary.length > 0) return primary;
    return doc.edges.filter(
      (edge) => selectedSet.has(edge.fromNode) || selectedSet.has(edge.toNode),
    );
  }, [doc, selectedNodeIds]);

  const batchCommonTone = useMemo<WhiteboardColorTone | null>(() => {
    if (!doc || selectedNodeIds.length <= 1) return null;
    const tones = selectedNodeIds
      .map((id) => nodeMap.get(id)?.tone)
      .filter((t): t is WhiteboardColorTone => Boolean(t));
    if (tones.length === 0) return null;
    return tones.every((t) => t === tones[0]) ? tones[0] : null;
  }, [doc, nodeMap, selectedNodeIds]);

  const batchAllDashed =
    selectedRelatedEdges.length > 0 &&
    selectedRelatedEdges.every((edge) => Boolean(edge.dashed));

  const batchAnyArrow = selectedRelatedEdges.some((edge) =>
    Boolean(edge.arrow),
  );

  const handleBatchTone = useCallback(
    (tone: WhiteboardColorTone) => {
      if (selectedNodeIds.length <= 1) return;
      const selectedSet = new Set(selectedNodeIds);
      const edgeIdSet = new Set(selectedRelatedEdges.map((edge) => edge.id));
      mutateDoc((prev) => ({
        ...prev,
        nodes: prev.nodes.map((node) =>
          selectedSet.has(node.id) && !node.locked ? { ...node, tone } : node,
        ),
        edges: prev.edges.map((edge) =>
          edgeIdSet.has(edge.id) ? { ...edge, tone } : edge,
        ),
      }));
    },
    [mutateDoc, selectedNodeIds, selectedRelatedEdges],
  );

  const handleBatchUpdateEdges = useCallback(
    (patch: Partial<WhiteboardEdge>) => {
      if (selectedRelatedEdges.length === 0) return;
      const edgeIdSet = new Set(selectedRelatedEdges.map((edge) => edge.id));
      mutateDoc((prev) => ({
        ...prev,
        edges: prev.edges.map((edge) =>
          edgeIdSet.has(edge.id) ? { ...edge, ...patch } : edge,
        ),
      }));
    },
    [mutateDoc, selectedRelatedEdges],
  );

  const updateInspectorNode = useCallback(
    (patch: Partial<WhiteboardNode>) => {
      if (selectedNodeIds.length === 1)
        handleUpdateNode(selectedNodeIds[0], patch, true);
    },
    [selectedNodeIds, handleUpdateNode],
  );
  const updateInspectorEdge = useCallback(
    (patch: Partial<WhiteboardEdge>, recordHistory = true) => {
      if (!selectedEdgeId) return;
      mutateDoc(
        (prev) => ({
          ...prev,
          edges: prev.edges.map((e) =>
            e.id === selectedEdgeId ? { ...e, ...patch } : e,
          ),
        }),
        recordHistory,
      );
    },
    [selectedEdgeId, mutateDoc],
  );
  const applyInspectorTemplate = useCallback(
    (templateId: string) => {
      if (!inspectorNode) return;
      const template = WHITEBOARD_FIELD_TEMPLATES.find(
        (t) => t.id === templateId,
      );
      if (!template) return;
      const fields = inspectorNode.fields ?? [],
        keys = new Set(fields.map((f) => f.key.trim()));
      updateInspectorNode({
        title: inspectorNode.title.trim() || template.defaultTitle,
        fields: [
          ...fields,
          ...template.fields
            .filter((f) => !keys.has(f.key.trim()))
            .map((f) => ({ ...f, id: makeId('f') })),
        ],
      });
    },
    [inspectorNode, updateInspectorNode],
  );
  const inspectorAction = useCallback(
    (action: WhiteboardInspectorAction) => {
      if (action === 'delete') {
        if (selectedNodeIds.length) handleDeleteNodes(selectedNodeIds);
        else if (selectedEdgeId) {
          mutateDoc((prev) => ({
            ...prev,
            edges: prev.edges.filter((e) => e.id !== selectedEdgeId),
          }));
          setSelectedEdgeId(null);
        }
        return;
      }
      if (action === 'add-bend' && selectedEdge && docRef.current) {
        const from = docRef.current.nodes.find(
          (node) => node.id === selectedEdge.fromNode,
        );
        const to = docRef.current.nodes.find(
          (node) => node.id === selectedEdge.toNode,
        );
        if (from && to) {
          const points = selectedEdge.bends ?? [];
          const start = points.length
            ? points[points.length - 1]
            : getNodeAnchorPoint(from, selectedEdge.fromSide);
          const end = getNodeAnchorPoint(to, selectedEdge.toSide);
          updateInspectorEdge({
            bends: [
              ...points,
              { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 },
            ],
          });
        }
        return;
      }
      if (!inspectorNode) return;
      const node = inspectorNode;
      if (action === 'edit') requestNodeEdit(node.id);
      if (action === 'locate' && docRef.current)
        centerOnNode(docRef.current, node.id);
      if (action === 'child') handleCreateChild(node.id);
      if (action === 'sibling') handleCreateSibling(node.id);
      if (action === 'attach-memo') handleAttachMemo(node.id);
      if (action === 'memo-title') requestNodeEdit(node.id, 'memo-title');
      if (action === 'add-field') {
        updateInspectorNode({
          fields: [
            ...(node.fields ?? []),
            { id: makeId('f'), key: '', value: '' },
          ],
        });
        requestNodeEdit(node.id, 'new-field');
      }
      if (action === 'convert-to-memo') {
        updateInspectorNode({
          type: 'memo',
          visual: 'box',
          tone: node.tone === 'neutral' ? 'amber' : node.tone,
          autoSize: true,
          fields: undefined,
          title: '',
          markdown: [node.title, node.markdown].filter(Boolean).join('\n'),
        });
        requestNodeEdit(node.id);
      }
      if (action === 'convert') {
        updateInspectorNode({
          type: 'note',
          visual: 'box',
          autoSize: true,
          fields: undefined,
          markdown: '',
          title: [
            node.title,
            ...(node.fields ?? [])
              .filter((f) => f.key || f.value)
              .map((f) => `${f.key}${f.key && f.value ? '：' : ''}${f.value}`),
            node.markdown,
          ]
            .filter(Boolean)
            .join('\n'),
        });
        requestNodeEdit(node.id);
      }
    },
    [
      inspectorNode,
      selectedNodeIds,
      selectedEdgeId,
      selectedEdge,
      updateInspectorEdge,
      handleDeleteNodes,
      mutateDoc,
      requestNodeEdit,
      centerOnNode,
      handleCreateChild,
      handleCreateSibling,
      handleAttachMemo,
      updateInspectorNode,
    ],
  );
  const edgePalette =
    theme === 'light' ? TONE_EDGE_COLOR_LIGHT : TONE_EDGE_COLOR_DARK;

  return (
    <div
      className="wb-workspace"
      inert={restoring}
      data-theme={theme}
      onCopy={copySelection}
      onPaste={pasteSelection}
    >
      {/* Top Institutional Toolbar */}
      <header className="wb-topbar">
        <div className="wb-topbar-group">
          <span className="wb-workspace-label">[ WB ]</span>
          <input
            type="text"
            className="wb-board-title-input"
            value={doc?.title ?? ''}
            placeholder="白板标题…"
            aria-label="白板标题"
            disabled={!doc || loadingBoard}
            onChange={(e) => {
              const title = e.target.value;
              setDoc((prev) => (prev ? { ...prev, title } : prev));
              scheduleAutosave();
            }}
          />
          {(!pendingDrafts.some((draft) => !draft.deferred) ||
            saveState !== 'saved' ||
            loadingBoard ||
            restoring ||
            recovery) && (
            <span
              className={`wb-save-pill is-${saveState}`}
              role="status"
              aria-live="polite"
            >
              {restoring
                ? '恢复中…'
                : loadingBoard
                  ? '加载中…'
                  : saveState === 'saving'
                    ? '保存中…'
                    : saveState === 'error'
                      ? '保存失败'
                      : '已保存'}
            </span>
          )}
          {active &&
            doc &&
            rootBoard &&
            pendingDrafts.length > 0 &&
            !recovery && (
              <WhiteboardRecovery
                key={doc.id}
                drafts={pendingDrafts}
                current={rootBoard}
                savedAt={boards.find((b) => b.id === doc.id)?.updatedAt}
                clean={saveState === 'saved'}
                busy={loadingBoard || restoring}
                onDefer={deferDraft}
                onRestore={restoreDraft}
              />
            )}
        </div>

        <div className="wb-topbar-group">
          <button
            type="button"
            className="wb-tool-btn is-icon-only"
            title="撤销 (Ctrl+Z)"
            disabled={undoStack.length === 0}
            onClick={handleUndo}
          >
            <IconUndo />
          </button>
          <button
            type="button"
            className="wb-tool-btn"
            title="整理当前分支；未选中时整理全部 · Ctrl+L"
            onClick={handleArrangeMindmap}
            disabled={!doc?.nodes.length}
          >
            <IconMindmap /> 整理分支
          </button>
          <button
            type="button"
            className="wb-tool-btn is-icon-only"
            title="重做 (Ctrl+Y)"
            disabled={redoStack.length === 0}
            onClick={handleRedo}
          >
            <IconRedo />
          </button>

          <span className="wb-topbar-divider" />

          <button
            type="button"
            className="wb-tool-btn is-icon-only"
            title="缩小"
            onClick={() => zoomAtCenter(0.85)}
          >
            -
          </button>
          <button
            type="button"
            className="wb-tool-btn wb-zoom-readout"
            title="重置视图为 100%"
            aria-label={`画布缩放 ${Math.round(vp.zoom * 100)}%，重置视图为 100%`}
            onClick={() => zoomAtCenter(1 / vp.zoom)}
          >
            {Math.round(vp.zoom * 100)}%
          </button>
          <button
            type="button"
            className="wb-tool-btn is-icon-only"
            title="放大"
            aria-label="放大白板"
            onClick={() => zoomAtCenter(1.18)}
          >
            +
          </button>
          <button
            type="button"
            className="wb-tool-btn is-icon-only"
            title="自适应居中 (Ctrl+0)"
            onClick={() => fitContentToView()}
          >
            <IconFit />
          </button>
          <button
            type="button"
            className="wb-tool-btn"
            aria-expanded={showCanvasSearch}
            onClick={() => setShowCanvasSearch((open) => !open)}
          >
            查找
          </button>
          <button
            type="button"
            className={`wb-tool-btn is-icon-only${paperPattern !== 'blank' ? ' is-active' : ''}`}
            title="切换纸纹 / 点阵背景"
            onClick={() =>
              handleSetPaperPattern(paperPattern === 'blank' ? 'dots' : 'blank')
            }
          >
            <IconGrid />
          </button>

          <span className="wb-topbar-divider" />

          <button
            type="button"
            className="wb-tool-btn"
            title="将白板节点树一键转为思维导图"
            onClick={handleExportMindmapClick}
          >
            <IconMindmap />
            <span>转导图</span>
          </button>
          <WhiteboardFileMenu
            hasDoc={Boolean(doc)}
            selectedCount={selectedNodeIds.length}
            onImportFile={() => backupInputRef.current?.click()}
            onExport={(format, selection) =>
              exportWhiteboard(format, selection)
            }
          />
          <input
            ref={backupInputRef}
            type="file"
            accept=".json,.excalidraw"
            hidden
            onChange={(event) => {
              const file = event.currentTarget.files?.[0];
              if (file) void openRecoveryFile(file);
              event.currentTarget.value = '';
            }}
          />
          <input
            ref={imageInputRef}
            type="file"
            accept={WHITEBOARD_IMAGE_ACCEPT}
            multiple
            hidden
            onChange={(event) => {
              const files = Array.from(event.currentTarget.files ?? []);
              event.currentTarget.value = '';
              void insertImages(files);
            }}
          />
          <button
            type="button"
            className={`wb-tool-btn${showResourceDrawer ? ' is-active' : ''}`}
            title="切换素材与反链抽屉（笔记/导图/播放器/电子书/论文）"
            onClick={() => setShowResourceDrawer((v) => !v)}
          >
            <IconResources />
            <span>素材反链</span>
          </button>
        </div>
      </header>
      <WhiteboardInspector
        node={inspectorNode}
        edge={selectedEdge}
        selectedCount={selectedNodeIds.length}
        selectedEdgeCount={selectedRelatedEdges.length}
        batchCommonTone={batchCommonTone}
        batchAllDashed={batchAllDashed}
        batchAnyArrow={batchAnyArrow}
        tool={effectiveTool}
        penColor={penColor}
        penWidth={penWidth}
        onPenColor={setPenColor}
        onPenWidth={setPenWidth}
        onUpdateNode={updateInspectorNode}
        onUpdateEdge={updateInspectorEdge}
        onBatchTone={handleBatchTone}
        onBatchUpdateEdges={handleBatchUpdateEdges}
        onAction={inspectorAction}
        onApplyTemplate={applyInspectorTemplate}
        onBeginEdit={handleBeginEdit}
        onArrange={arrangeSelection}
        onFitSelection={() => fitContentToView(selectedNodeIds)}
        onFrameSelection={frameSelection}
        selectionLocked={selectedNodeIds.every((id) => nodeMap.get(id)?.locked)}
      />

      {!!exportNotices.length && (
        <div className="wb-recovery-banner" role="status">
          <span>Excalidraw 导出说明 · {exportNotices.join(' ')}</span>
          <button
            type="button"
            className="wb-tool-btn"
            onClick={() => setExportNotices([])}
          >
            关闭
          </button>
        </div>
      )}
      {showCanvasSearch && (
        <form
          className="wb-recovery-banner wb-canvas-search"
          role="search"
          onSubmit={(event) => {
            event.preventDefault();
            if (searchMatches.length) locateCanvasMatch(searchMatches[0].id);
          }}
        >
          <input
            autoFocus
            aria-label="查找画布内容"
            placeholder="查找标题、备注或字段"
            value={canvasQuery}
            onChange={(event) => setCanvasQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                event.stopPropagation();
                setShowCanvasSearch(false);
              }
            }}
          />
          <span>{canvasQuery.trim() && `${searchMatches.length} 个结果`}</span>
          {searchMatches.slice(0, 6).map((node) => (
            <button
              className="wb-tool-btn"
              type="button"
              key={node.id}
              onClick={() => locateCanvasMatch(node.id)}
            >
              {(node.title || node.markdown || '无标题').slice(0, 28)}
            </button>
          ))}
          <button
            className="wb-tool-btn"
            type="button"
            onClick={() => setShowCanvasSearch(false)}
          >
            关闭
          </button>
        </form>
      )}
      {recovery && (
        <div className="wb-recovery-banner" role="status">
          <span>
            {recovery.external ? '导入预览' : '可恢复'}「{recovery.scene.title}
            」 · {recovery.scene.nodes.length} 个对象 ·{' '}
            {recovery.scene.edges.length} 条连线 ·{' '}
            {recovery.scene.strokes.length} 笔
            {!!recovery.notices?.length && (
              <small>{recovery.notices.join(' ')}</small>
            )}
          </span>
          {recovery.canReplace && (
            <button
              type="button"
              className="wb-tool-btn"
              onClick={() => void restoreRecovery(false)}
            >
              恢复到当前白板
            </button>
          )}
          <button
            type="button"
            className="wb-tool-btn"
            disabled={
              loadingBoard ||
              (!(
                recovery.scene.nodes.length || recovery.scene.strokes.length
              ) &&
                recovery.external)
            }
            onClick={() => void restoreRecovery(true)}
          >
            {recovery.external ? '导入为新白板' : '恢复为副本'}
          </button>
          <button
            type="button"
            className="wb-tool-btn"
            onClick={() => {
              waitingForRecoveryRef.current = false;
              setRecovery(null);
            }}
          >
            稍后
          </button>
        </div>
      )}
      {boardError && (
        <div className="wb-error-banner" role="alert">
          <span>{boardError}</span>
          <button type="button" onClick={() => void retryBoardOperation()}>
            重试
          </button>
          {rootBoard && saveState === 'error' && (
            <button
              type="button"
              disabled={loadingBoard || restoring}
              onClick={() =>
                void restoreDraft(
                  checkpoint(rootBoard, saveRevisionRef.current),
                  true,
                  true,
                )
              }
            >
              将当前修改另存为副本
            </button>
          )}
          {doc && saveState === 'error' && (
            <button
              type="button"
              onClick={() => void exportWhiteboard('backup')}
            >
              导出可编辑备份
            </button>
          )}
          <button
            type="button"
            aria-label="关闭白板错误提示"
            onClick={() => setBoardError(null)}
          >
            [x]
          </button>
        </div>
      )}
      {imageImportNotice && (
        <div
          className={`wb-image-import-notice${imageImportNotice.pending ? '' : ' has-errors'}`}
          role="status"
        >
          <IconImage />
          <span>{imageImportNotice.text}</span>
          {!imageImportNotice.pending && (
            <button
              className="wb-tool-btn is-icon-only"
              type="button"
              aria-label="关闭图片导入提示"
              onClick={() => setImageImportNotice(null)}
            >
              <IconClose />
            </button>
          )}
        </div>
      )}
      {pendingDelete && (
        <div
          className="wb-dialog-backdrop"
          onKeyDown={(event) => {
            event.stopPropagation();
            if (event.key === 'Tab') {
              const buttons =
                event.currentTarget.querySelectorAll<HTMLButtonElement>(
                  'button',
                );
              const first = buttons[0],
                last = buttons[buttons.length - 1];
              if (event.shiftKey && document.activeElement === first) {
                event.preventDefault();
                last?.focus();
              } else if (!event.shiftKey && document.activeElement === last) {
                event.preventDefault();
                first?.focus();
              }
            }
            if (event.key === 'Escape') {
              event.preventDefault();
              setPendingDelete(null);
            }
          }}
        >
          <section
            className="wb-confirm-dialog"
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="wb-delete-title"
          >
            <h2 id="wb-delete-title">删除白板「{pendingDelete.title}」？</h2>
            <p>这会删除白板文件及其反链索引。</p>
            <div>
              <button
                type="button"
                autoFocus
                onClick={() => setPendingDelete(null)}
              >
                取消
              </button>
              <button
                type="button"
                className="is-danger"
                onClick={() => void deleteBoard(pendingDelete.id)}
              >
                删除白板
              </button>
            </div>
          </section>
        </div>
      )}
      {/* Main 3-Pane Body */}
      <div className="wb-body">
        <WhiteboardFilesPanel
          collapsed={!showBoardsRail}
          boards={boards}
          activeBoard={doc ?? undefined}
          activeCanvasId={canvasPath.at(-1)}
          entries={boardHierarchy?.entries ?? []}
          selectedNodeIds={selectedNodeIds}
          loading={loadingBoard}
          onToggleCollapse={toggleBoardsRail}
          onCreate={() => void createNewBoard(`思维白板 ${boards.length + 1}`)}
          onOpenBoard={(id) => {
            if (doc?.id === id) navigateCanvas([]);
            else void openBoardById(id);
          }}
          onOpenCanvas={navigateCanvas}
          onDeleteBoard={setPendingDelete}
        />

        {/* Center Infinite Canvas */}
        <div
          ref={viewportRef}
          role="region"
          aria-label="白板画布"
          data-whiteboard-drop-zone
          tabIndex={0}
          aria-busy={loadingBoard}
          className={`wb-canvas-viewport tool-${effectiveTool}${paperPattern !== 'blank' ? ` is-grid paper-${paperPattern}` : ' paper-blank'}${canvasMode === 'manuscript' ? ' is-manuscript' : ''}${isPanning ? ' is-panning' : ''}${connectDraft ? ' is-connecting' : ''}${isDraggingNode || isPanning || Boolean(connectDraft) || Boolean(marqueeRect) || Boolean(lassoPoints) || Boolean(drawBoxPreview) ? ' is-canvas-interacting' : ''}`}
          inert={Boolean(recovery)}
          onFocusCapture={(event) => {
            if (isEditableEventTarget(event.target))
              setCanvasInputFocused(true);
          }}
          onBlurCapture={(event) => {
            if (isEditableEventTarget(event.target))
              setCanvasInputFocused(false);
          }}
          style={canvasPaperStyle}
          onPointerDown={handleViewportPointerDown}
          onPointerMove={handleViewportPointerMove}
          onPointerUp={handleViewportPointerUp}
          onPointerCancel={() => {
            clearSnapTimer();
            const gesture = gestureRef.current;
            dragFrame.finish();
            gestureRef.current = null;
            setIsPanning(false);
            setIsDraggingNode(false);
            setDrawBoxPreview(null);
            setMarqueeRect(null);
            setLassoPoints(null);
            setLiveStroke(null);
            setConnectDraft(null);
            if (
              gesture &&
              (('historyPushed' in gesture && gesture.historyPushed) ||
                (gesture.kind === 'erase' && gesture.erasedAny))
            )
              scheduleAutosave();
          }}
          onDoubleClick={(e) => {
            if (e.target !== e.currentTarget) return;
            const current = docRef.current;
            if (!current) return;
            const world = clientToWorld(e.clientX, e.clientY);
            if (canvasMode === 'manuscript') {
              const created: WhiteboardNode = {
                id: makeId('graphic'),
                type: 'text',
                title: '',
                x: Math.round(world.x),
                y: Math.round(world.y - 16),
                width: 180,
                height: 36,
                tone: 'neutral',
                zIndex: nextZIndex(current.nodes),
              };
              mutateDoc((prev) => ({
                ...prev,
                nodes: [...prev.nodes, created],
              }));
              setSelectedNodeIds([created.id]);
              setSelectedStrokeIds([]);
              setAutoFocusNodeId(created.id);
              setSelectedEdgeId(null);
              return;
            }
            const isFirst = current.nodes.length === 0;
            const tone: WhiteboardColorTone = isFirst
              ? 'neutral'
              : DEFAULT_BRANCH_TONE;
            const created = createNoteNode(
              world.x - 74,
              world.y - 17,
              isFirst ? 136 : 148,
              isFirst ? 40 : 34,
              nextZIndex(current.nodes),
              1,
              tone,
              isFirst ? 'root' : 'branch',
            );
            mutateDoc((prev) => ({ ...prev, nodes: [...prev.nodes, created] }));
            setSelectedNodeIds([created.id]);
            setSelectedStrokeIds([]);
            setAutoFocusNodeId(created.id);
            setSelectedEdgeId(null);
          }}
          onDragOver={handleCanvasDragOver}
          onDragLeave={(event) => {
            if (
              !(event.relatedTarget instanceof Node) ||
              !event.currentTarget.contains(event.relatedTarget)
            ) {
              setIsImageDropTarget(false);
            }
          }}
          onDrop={handleCanvasDrop}
        >
          {isImageDropTarget && (
            <div className="wb-image-drop-target">
              <span>
                <IconImage size={18} /> 松开插入图片
              </span>
            </div>
          )}
          {!loadingBoard &&
            doc &&
            !doc.nodes.length &&
            !doc.strokes.length &&
            tool === 'select' &&
            !marqueeRect && (
              <div
                className="wb-empty-canvas"
                onPointerDown={(event) => event.stopPropagation()}
              >
                <h2>开始一张白板</h2>
                <p>选择图片、拖到画布上，或直接粘贴截图。</p>
                <div className="wb-empty-primary-actions">
                  <button
                    className="wb-tool-btn is-primary"
                    type="button"
                    onClick={() => setInsertSection('examples')}
                  >
                    <IconPlus size={15} /> 从示例开始
                  </button>
                  <button
                    className="wb-tool-btn"
                    type="button"
                    disabled={imageImportNotice?.pending}
                    onClick={() => void pickImages()}
                  >
                    <IconImage /> 插入图片
                  </button>
                </div>
                <div className="wb-empty-actions">
                  <button
                    type="button"
                    onClick={() => {
                      const rect = viewportRef.current?.getBoundingClientRect();
                      if (!rect || !docRef.current) return;
                      const world = clientToWorld(
                        rect.left + rect.width / 2,
                        rect.top + rect.height / 2,
                      );
                      const node = createNoteNode(
                        world.x - 74,
                        world.y - 20,
                        148,
                        40,
                        1,
                        1,
                        'neutral',
                        'root',
                      );
                      mutateDoc((prev) => ({
                        ...prev,
                        nodes: [...prev.nodes, node],
                      }));
                      setSelectedNodeIds([node.id]);
                      setAutoFocusNodeId(node.id);
                    }}
                  >
                    <code>[N]</code> 建立主题
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setTool('memo');
                    }}
                  >
                    <code>[M]</code> 添加备注卡
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setTool('field');
                    }}
                  >
                    <code>[B]</code> 绘制字段框
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowResourceDrawer(true)}
                  >
                    <code>[+]</code> 引入素材
                  </button>
                </div>
                <small>双击画布建立节点 · Tab 延展分支 · 空格拖动画布</small>
              </div>
            )}
          {/* WebGL2 GPU Underlay for high stroke-count boards (>= 64 strokes) */}
          {shouldOffloadStrokesToGpu &&
            viewportSize.width > 0 &&
            viewportSize.height > 0 && (
              <WhiteboardGpuUnderlay
                width={viewportSize.width}
                height={viewportSize.height}
                panX={vp.x}
                panY={vp.y}
                zoom={vp.zoom}
                paperPattern="blank"
                strokes={gpuBackgroundStrokes}
                onAvailabilityChange={setGpuStrokeUnderlayReady}
              />
            )}
          {/* World Transform Container */}
          <div
            className="wb-world"
            style={{
              transform: `translate(${Math.round(vp.x)}px, ${Math.round(vp.y)}px) scale(${vp.zoom})`,
            }}
          >
            {/* Edges SVG Layer */}
            <svg className="wb-svg-layer wb-svg-edges">
              <defs>
                {Object.entries(edgePalette).map(([toneKey, color]) => (
                  <marker
                    key={toneKey}
                    id={`wb-arrow-${markerPrefix}-${toneKey}`}
                    viewBox="0 0 10 10"
                    refX="8"
                    refY="5"
                    markerWidth="6"
                    markerHeight="6"
                    orient="auto-start-reverse"
                  >
                    <path d="M 0 1 L 10 5 L 0 9 z" fill={color} />
                  </marker>
                ))}
              </defs>
              {renderedEdges.map(({ edge, d }) => {
                const isSelected = edge.id === selectedEdgeId;
                const color = edgePalette[edge.tone] ?? edgePalette.neutral;
                const fromNode = nodeMap.get(edge.fromNode);
                const toNode = nodeMap.get(edge.toNode);
                const endPt = toNode
                  ? getNodeAnchorPoint(toNode, edge.toSide)
                  : null;
                return (
                  <g key={edge.id}>
                    <path
                      d={d}
                      className="wb-edge-hit"
                      onPointerDown={(e) => {
                        e.stopPropagation();
                        setSelectedEdgeId(edge.id);
                        setSelectedNodeIds([]);
                      }}
                    />
                    <path
                      d={d}
                      className={`wb-edge-path${isSelected ? ' is-selected' : ''}`}
                      stroke={color}
                      strokeDasharray={edge.dashed ? '6 4' : undefined}
                      markerEnd={
                        edge.arrow
                          ? `url(#wb-arrow-${markerPrefix}-${edge.tone})`
                          : undefined
                      }
                    />
                    {!edge.arrow && endPt && (
                      <circle
                        cx={endPt.x}
                        cy={endPt.y}
                        r={isSelected ? 4 : 3}
                        fill={color}
                      />
                    )}
                    {isSelected &&
                      fromNode &&
                      toNode &&
                      (
                        [
                          ['from', fromNode, edge.fromSide],
                          ['to', toNode, edge.toSide],
                        ] as const
                      ).map(([end, node, side]) => {
                        const point = getNodeAnchorPoint(node, side);
                        const touch = 10 / vp.zoom;
                        const x =
                          point.x +
                          (side === 'right'
                            ? touch
                            : side === 'left'
                              ? -touch
                              : 0);
                        const y =
                          point.y +
                          (side === 'bottom'
                            ? touch
                            : side === 'top'
                              ? -touch
                              : 0);
                        return (
                          <circle
                            key={end}
                            cx={x}
                            cy={y}
                            r={5 / vp.zoom}
                            className="wb-edge-control"
                            onPointerDown={(event) =>
                              startEndpointDrag(event, edge, end)
                            }
                          >
                            <title>
                              拖动换绑{end === 'from' ? '起点' : '终点'}
                            </title>
                          </circle>
                        );
                      })}
                    {isSelected &&
                      edge.bends?.map((point, index) => (
                        <circle
                          key={index}
                          cx={point.x}
                          cy={point.y}
                          r={5 / vp.zoom}
                          className="wb-edge-control"
                          onPointerDown={(event) => {
                            if (event.button !== 0) return;
                            event.stopPropagation();
                            gestureRef.current = {
                              kind: 'bend-edge',
                              edgeId: edge.id,
                              index,
                              historyPushed: false,
                            };
                            viewportRef.current?.setPointerCapture(
                              event.pointerId,
                            );
                          }}
                          onDoubleClick={() =>
                            updateInspectorEdge({
                              bends: edge.bends?.filter((_, i) => i !== index),
                            })
                          }
                        >
                          <title>拖动折点，双击移除</title>
                        </circle>
                      ))}
                  </g>
                );
              })}

              {/* Live rubber-band connector while dragging from an anchor */}
              {connectDraft && (
                <path
                  d={
                    computeEdgePath(
                      connectDraft.fromPoint,
                      connectDraft.fromSide,
                      connectDraft.cursorWorld,
                      connectDraft.target?.side ??
                        (connectDraft.fromSide === 'left'
                          ? 'right'
                          : connectDraft.fromSide === 'right'
                            ? 'left'
                            : connectDraft.fromSide === 'top'
                              ? 'bottom'
                              : 'top'),
                      'curved',
                    ).d
                  }
                  fill="none"
                  stroke={edgePalette.sapphire}
                  strokeWidth={2}
                  strokeDasharray="5 4"
                />
              )}
              {connectDraft?.target && (
                <circle
                  cx={connectDraft.cursorWorld.x}
                  cy={connectDraft.cursorWorld.y}
                  r={6 / vp.zoom}
                  className="wb-edge-snap"
                />
              )}
            </svg>

            {/* Edge Relationship Label Pills */}
            {renderedEdges.map(
              ({ edge, mid }) =>
                edge.label.trim() && (
                  <button
                    key={`lbl-${edge.id}`}
                    type="button"
                    className={`wb-edge-label-pill${edge.id === selectedEdgeId ? ' is-selected' : ''}`}
                    style={{ left: mid.x, top: mid.y }}
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      setSelectedEdgeId(edge.id);
                      setSelectedNodeIds([]);
                    }}
                  >
                    {edge.label}
                  </button>
                ),
            )}

            {/* Node Cards Layer */}
            {visibleNodes.map((node) =>
              ['shape', 'text', 'image'].includes(node.type) ? (
                <WhiteboardPrimitive
                  key={node.id}
                  node={node}
                  selected={selectedSet.has(node.id)}
                  editingRequested={
                    autoFocusNodeId === node.id ||
                    nodeEditRequest?.nodeId === node.id
                  }
                  onBeginEdit={handleBeginEdit}
                  onFinishEdit={handleFinishEdit}
                  onChange={handleUpdateNode}
                  onDrag={handlePointerDownNodeHeader}
                  onResize={handleStartResize}
                  onConnect={handleStartConnect}
                />
              ) : (
                <WhiteboardNodeCard
                  key={node.id}
                  node={node}
                  selected={selectedNodeIds.includes(node.id)}
                  focusedPulse={focusedPulseNodeId === node.id}
                  autoFocusEdit={autoFocusNodeId === node.id}
                  editRequest={
                    nodeEditRequest?.nodeId === node.id
                      ? nodeEditRequest
                      : undefined
                  }
                  onFinishEdit={handleFinishEdit}
                  childCount={hierarchy.children.get(node.id)?.length ?? 0}
                  onToggleCollapse={handleToggleCollapse}
                  onBeginEdit={handleBeginEdit}
                  suggestions={linkSuggestions}
                  onPointerDownNode={handlePointerDownNodeHeader}
                  onSelectNode={handleCardSelect}
                  onCreateChild={handleCreateChild}
                  onCreateSibling={handleCreateSibling}
                  onDrillDown={
                    node.id === entryNodeId ? undefined : handleDrillDown
                  }
                  onUpdateNode={handleUpdateNode}
                  onSyncNodeSize={handleSyncNodeSize}
                  onStartConnect={handleStartConnect}
                  onEndConnect={handleEndConnect}
                  onStartResize={handleStartResize}
                  onOpenEntityRef={handleCardOpen}
                  webFullscreen={expandedWebNodeId === node.id}
                  onExpandWebNode={(id) => setExpandedWebNodeId(id)}
                  onOpenExternalUrl={handleOpenExternalUrl}
                />
              ),
            )}

            {/* Freehand Strokes SVG Layer (selected/live strokes when GPU underlay handles bulk ink) */}
            <WhiteboardStrokeLayer
              strokes={svgForegroundStrokes}
              liveStroke={liveStroke}
              selectedStrokeIds={selectedStrokeSet}
            />

            {/* Selected Strokes Transform Box & Mini Action Bar */}
            {selectedStrokesBounds && (
              <div
                className="wb-stroke-selection"
                style={{
                  left: selectedStrokesBounds.x,
                  top: selectedStrokesBounds.y,
                  width: selectedStrokesBounds.width,
                  height: selectedStrokesBounds.height,
                }}
                onPointerDown={handleStartDragStrokes}
              >
                {(['nw', 'ne', 'sw', 'se'] as const).map((corner) => (
                  <button
                    key={corner}
                    type="button"
                    className={`wb-stroke-handle is-${corner}`}
                    aria-label="等比缩放选中笔迹"
                    onPointerDown={(e) => handleStartScaleStrokes(e, corner)}
                  />
                ))}
                <div
                  className="wb-stroke-toolbar"
                  style={{
                    transform: `translate(-50%, calc(-100% - 8px)) scale(${1 / vp.zoom})`,
                  }}
                  onPointerDown={(e) => e.stopPropagation()}
                  onMouseDown={(e) => e.stopPropagation()}
                >
                  <div className="wb-stroke-toolbar-colors">
                    {WHITEBOARD_PEN_COLORS.map((swatch) => (
                      <button
                        key={swatch.id}
                        type="button"
                        className="wb-ink-swatch"
                        title={`改为${swatch.label}`}
                        aria-label={`将选中笔迹改为${swatch.label}`}
                        style={{ backgroundColor: swatch.value }}
                        onClick={() =>
                          handleRecolorSelectedStrokes(swatch.value)
                        }
                      />
                    ))}
                  </div>
                  <span className="wb-stroke-toolbar-sep" aria-hidden="true" />
                  <button
                    type="button"
                    className="wb-stroke-toolbar-btn"
                    title="复制选中笔迹"
                    aria-label="复制选中笔迹"
                    onClick={handleDuplicateSelectedStrokes}
                  >
                    <IconCopyImage size={13} />
                  </button>
                  <button
                    type="button"
                    className="wb-stroke-toolbar-btn is-danger"
                    title="删除选中笔迹 (Delete)"
                    aria-label="删除选中笔迹"
                    onClick={handleDeleteSelectedStrokes}
                  >
                    <IconTrash size={13} />
                  </button>
                </div>
              </div>
            )}

            {/* Drag-to-draw Box Preview */}
            {drawBoxPreview && (
              <div
                className="wb-draw-box-preview"
                style={{
                  left: drawBoxPreview.x,
                  top: drawBoxPreview.y,
                  width: Math.max(12, drawBoxPreview.width),
                  height: Math.max(12, drawBoxPreview.height),
                }}
              >
                <span className="wb-draw-box-size">
                  {Math.round(drawBoxPreview.width)} ×{' '}
                  {Math.round(drawBoxPreview.height)}
                </span>
              </div>
            )}

            {/* Marquee Selection Overlay */}
            {marqueeRect && (
              <div
                className="wb-marquee-rect"
                style={{
                  left: marqueeRect.x,
                  top: marqueeRect.y,
                  width: marqueeRect.width,
                  height: marqueeRect.height,
                }}
              />
            )}

            {/* Freehand Lasso Selection Overlay */}
            {lassoPoints && lassoPoints.length >= 2 && (
              <svg className="wb-svg-layer wb-svg-lasso" aria-hidden="true">
                <path
                  className="wb-lasso-path"
                  d={lassoPolygonPath(lassoPoints)}
                />
              </svg>
            )}
          </div>

          {/* Floating Top-Center Drawing Toolbar */}
          <div
            className={`wb-canvas-dock${canvasMode === 'manuscript' ? ' is-manuscript' : ''}${viewportSize.width > 0 && viewportSize.width < 820 ? ' is-compact' : ''}`}
            role="toolbar"
            aria-label="白板绘制工具"
            onPointerDown={(e) => e.stopPropagation()}
            onMouseDown={(e) => e.stopPropagation()}
            onDoubleClick={(e) => e.stopPropagation()}
            onContextMenu={(e) => e.stopPropagation()}
          >
            <div
              className="wb-mode-switch"
              role="group"
              aria-label="画布模式切换"
            >
              <button
                type="button"
                className={`wb-mode-btn${canvasMode === 'diagram' ? ' is-active' : ''}`}
                aria-pressed={canvasMode === 'diagram'}
                title="构图模式：思维导图、卡片与关系连线"
                onClick={() => handleSwitchCanvasMode('diagram')}
              >
                构图
              </button>
              <button
                type="button"
                className={`wb-mode-btn${canvasMode === 'manuscript' ? ' is-active' : ''}`}
                aria-pressed={canvasMode === 'manuscript'}
                title="手稿模式：沉浸式手写笔盒、防抖与纸纹"
                onClick={() => handleSwitchCanvasMode('manuscript')}
              >
                手稿
              </button>
            </div>

            <span className="wb-canvas-dock-divider" aria-hidden="true" />

            {canvasMode === 'manuscript' ? (
              <>
                <button
                  type="button"
                  className={`wb-tool-btn${tool === 'pen' && penNib === 'fountain' ? ' is-active' : ''}`}
                  aria-pressed={tool === 'pen' && penNib === 'fountain'}
                  aria-label="钢笔"
                  title="钢笔（笔锋粗细随速度/压感自然变化 · 停顿0.36秒自动吸附图形 · Shift直线）"
                  onClick={() => {
                    setPenNib('fountain');
                    setTool('pen');
                  }}
                >
                  <IconFountainPen />
                  <span>钢笔</span>
                </button>
                <button
                  type="button"
                  className={`wb-tool-btn${tool === 'pen' && penNib === 'monoline' ? ' is-active' : ''}`}
                  aria-pressed={tool === 'pen' && penNib === 'monoline'}
                  aria-label="针管笔"
                  title="针管笔（等宽清晰线条 · P）"
                  onClick={() => {
                    setPenNib('monoline');
                    setTool('pen');
                  }}
                >
                  <IconPen />
                  <span>针管笔</span>
                </button>
                <button
                  type="button"
                  className={`wb-tool-btn${tool === 'highlighter' ? ' is-active' : ''}`}
                  aria-pressed={tool === 'highlighter'}
                  aria-label="荧光笔"
                  title="荧光标记笔（自动置于墨迹底层 · X）"
                  onClick={() => setTool('highlighter')}
                >
                  <IconHighlighter />
                  <span>荧光笔</span>
                </button>
                <button
                  type="button"
                  className={`wb-tool-btn${tool === 'text' ? ' is-active' : ''}`}
                  aria-pressed={tool === 'text'}
                  aria-label="文本"
                  title="无框自由文本（T，手稿模式下双击空白处也可直接输入）"
                  onClick={() => setTool('text')}
                >
                  <IconText />
                  <span>文本</span>
                </button>
                <button
                  type="button"
                  className={`wb-tool-btn${tool === 'eraser' ? ' is-active' : ''}`}
                  aria-pressed={tool === 'eraser'}
                  aria-label="橡皮"
                  title="橡皮擦除 (E)"
                  onClick={() => setTool('eraser')}
                >
                  <IconEraser />
                  <span>橡皮</span>
                </button>
                {tool === 'eraser' && (
                  <div
                    className="wb-eraser-mode"
                    role="group"
                    aria-label="橡皮擦模式"
                  >
                    <button
                      type="button"
                      className={`wb-mini-pill${eraserMode === 'partial' ? ' is-active' : ''}`}
                      onClick={() => setEraserMode('partial')}
                      title="仅擦除经过的笔画局部"
                    >
                      局部
                    </button>
                    <button
                      type="button"
                      className={`wb-mini-pill${eraserMode === 'stroke' ? ' is-active' : ''}`}
                      onClick={() => setEraserMode('stroke')}
                      title="触碰即擦除整条笔画"
                    >
                      整笔
                    </button>
                  </div>
                )}

                <span className="wb-canvas-dock-divider" aria-hidden="true" />

                <button
                  type="button"
                  className={`wb-tool-btn is-icon-only${effectiveTool === 'lasso' ? ' is-active' : ''}`}
                  aria-pressed={effectiveTool === 'lasso'}
                  aria-label="套索"
                  title="套索圈选手写笔迹，支持拖拽、缩放、改色与复制 (L)"
                  onClick={() => setTool('lasso')}
                >
                  <IconLasso />
                </button>
                <button
                  type="button"
                  className={`wb-tool-btn is-icon-only${effectiveTool === 'select' ? ' is-active' : ''}`}
                  aria-pressed={effectiveTool === 'select'}
                  aria-label="框选"
                  title="选择与框选 (V)"
                  onClick={() => setTool('select')}
                >
                  <IconSelect />
                </button>
                <button
                  type="button"
                  className={`wb-tool-btn is-icon-only${effectiveTool === 'pan' ? ' is-active' : ''}`}
                  aria-pressed={effectiveTool === 'pan'}
                  aria-label="抓手平移"
                  title="抓手平移 (H / 空格)"
                  onClick={() => setTool('pan')}
                >
                  <IconPan />
                </button>

                <span className="wb-canvas-dock-divider" aria-hidden="true" />

                <div
                  className="wb-pen-swatches"
                  role="group"
                  aria-label="墨水颜色"
                >
                  {WHITEBOARD_PEN_COLORS.map((swatch) => (
                    <button
                      key={swatch.id}
                      type="button"
                      className={`wb-ink-swatch${penColor === swatch.value ? ' is-active' : ''}`}
                      title={swatch.label}
                      aria-label={`墨水颜色：${swatch.label}`}
                      aria-pressed={penColor === swatch.value}
                      style={{ backgroundColor: swatch.value }}
                      onClick={() => setPenColor(swatch.value)}
                    />
                  ))}
                </div>

                <div
                  className="wb-nib-sizes"
                  role="group"
                  aria-label="笔尖粗细"
                >
                  {(
                    [
                      { label: '细笔尖', width: 1.8, dot: 4 },
                      { label: '中笔尖', width: 3, dot: 6 },
                      { label: '粗笔尖', width: 5, dot: 9 },
                    ] as const
                  ).map((preset) => (
                    <button
                      key={preset.width}
                      type="button"
                      className={`wb-nib-btn${Math.abs(penWidth - preset.width) < 0.4 ? ' is-active' : ''}`}
                      title={`${preset.label} (${preset.width}px)`}
                      aria-label={preset.label}
                      aria-pressed={Math.abs(penWidth - preset.width) < 0.4}
                      onClick={() => setPenWidth(preset.width)}
                    >
                      <span
                        className="wb-nib-dot"
                        style={{
                          width: preset.dot,
                          height: preset.dot,
                          backgroundColor: penColor,
                        }}
                      />
                    </button>
                  ))}
                </div>

                <button
                  type="button"
                  className={`wb-mini-pill wb-stabilizer-btn${stabilizerOn ? ' is-active' : ''}`}
                  aria-pressed={stabilizerOn}
                  title="书写防抖稳笔：过滤鼠标抖动，落笔更顺滑"
                  onClick={() => setStabilizerOn((v) => !v)}
                >
                  稳笔
                </button>

                <span className="wb-canvas-dock-divider" aria-hidden="true" />

                <div
                  className="wb-paper-picker"
                  role="group"
                  aria-label="纸面底纹"
                >
                  {(
                    [
                      { id: 'dots', label: '点阵' },
                      { id: 'ruled', label: '横线' },
                      { id: 'grid', label: '方格' },
                      { id: 'blank', label: '纯白' },
                    ] as const
                  ).map((paper) => (
                    <button
                      key={paper.id}
                      type="button"
                      className={`wb-mini-pill${paperPattern === paper.id ? ' is-active' : ''}`}
                      aria-pressed={paperPattern === paper.id}
                      onClick={() => handleSetPaperPattern(paper.id)}
                    >
                      {paper.label}
                    </button>
                  ))}
                </div>
              </>
            ) : (
              <>
                <button
                  type="button"
                  className={`wb-tool-btn${effectiveTool === 'select' ? ' is-active' : ''}`}
                  aria-pressed={effectiveTool === 'select'}
                  aria-label="选择"
                  title="选择与框选 (V)"
                  onClick={() => setTool('select')}
                >
                  <IconSelect />
                  <span>选择</span>
                </button>
                <button
                  type="button"
                  className={`wb-tool-btn${effectiveTool === 'lasso' ? ' is-active' : ''}`}
                  aria-pressed={effectiveTool === 'lasso'}
                  aria-label="套索"
                  title="套索圈选区域，批量修改颜色与虚线状态 (L)"
                  onClick={() => setTool('lasso')}
                >
                  <IconLasso />
                  <span>套索</span>
                </button>
                <button
                  type="button"
                  className={`wb-tool-btn is-icon-only${effectiveTool === 'pan' ? ' is-active' : ''}`}
                  aria-pressed={effectiveTool === 'pan'}
                  aria-label="抓手平移"
                  title="抓手平移 (H / 空格)"
                  onClick={() => setTool('pan')}
                >
                  <IconPan />
                </button>

                <span className="wb-canvas-dock-divider" aria-hidden="true" />

                <button
                  type="button"
                  className={`wb-tool-btn${tool === 'note' ? ' is-active' : ''}`}
                  aria-pressed={tool === 'note'}
                  aria-label="节点"
                  title="新建思维导图节点 (N，或双击空白画布 / 选中节点按 Tab)"
                  onClick={() => setTool('note')}
                >
                  <IconNoteCard />
                  <span>节点</span>
                </button>
                <button
                  type="button"
                  className={`wb-tool-btn${tool === 'memo' ? ' is-active' : ''}`}
                  aria-pressed={tool === 'memo'}
                  aria-label="备注卡"
                  title="点击或拖拽新建备注卡片 (M，选中节点按 Shift+M 快速附加备注)"
                  onClick={() => setTool('memo')}
                >
                  <IconMemoCard />
                  <span>备注卡</span>
                </button>
                <button
                  type="button"
                  className={`wb-tool-btn${tool === 'field' ? ' is-active' : ''}`}
                  aria-pressed={tool === 'field'}
                  aria-label="字段框"
                  title="拖拽拉出结构化字段框 (B)"
                  onClick={() => setTool('field')}
                >
                  <IconFieldCard />
                  <span>字段框</span>
                </button>
                <button
                  type="button"
                  className={`wb-tool-btn${tool === 'group' ? ' is-active' : ''}`}
                  aria-pressed={tool === 'group'}
                  aria-label="分组"
                  title="拖拽拉出分组大框 (F)"
                  onClick={() => setTool('group')}
                >
                  <IconGroupFrame />
                  <span>分组</span>
                </button>
                <button
                  type="button"
                  className={`wb-tool-btn${tool === 'edge' ? ' is-active' : ''}`}
                  aria-pressed={tool === 'edge'}
                  aria-label="连线"
                  title="点击卡片四周锚点拖拽连线 (A)"
                  onClick={() => setTool('edge')}
                >
                  <IconEdge />
                  <span>连线</span>
                </button>
                <button
                  type="button"
                  className="wb-tool-btn"
                  aria-label="网页"
                  title="在画布上嵌入可交互浏览器网页"
                  disabled={
                    !active || !doc || loadingBoard || Boolean(recovery)
                  }
                  onClick={() => handleInsertWebNode()}
                >
                  <IconGlobe />
                  <span>网页</span>
                </button>
                <WhiteboardInsertPanel
                  section={insertSection}
                  disabled={
                    !active || !doc || loadingBoard || Boolean(recovery)
                  }
                  tool={tool}
                  library={libraryItems}
                  canSaveSelection={selectedNodeIds.length > 0}
                  importingImages={Boolean(imageImportNotice?.pending)}
                  onSectionChange={setInsertSection}
                  onDraw={setTool}
                  onPickImage={() => void pickImages()}
                  onInsertWeb={() => handleInsertWebNode()}
                  onInsertScene={(scene) => insertScene(scene, true)}
                  onSaveSelection={() => void saveSelectionToLibrary()}
                  onRemoveItem={(id) => void deleteSelectedTemplate(id)}
                />

                <span className="wb-canvas-dock-divider" aria-hidden="true" />

                <button
                  type="button"
                  className={`wb-tool-btn${tool === 'pen' ? ' is-active' : ''}`}
                  aria-pressed={tool === 'pen'}
                  aria-label="画笔"
                  title="手绘自由画笔 (P · 停顿0.36秒自动吸附直线/矩形/椭圆)"
                  onClick={() => setTool('pen')}
                >
                  <IconPen />
                  <span>画笔</span>
                </button>
                <button
                  type="button"
                  className={`wb-tool-btn is-icon-only${tool === 'highlighter' ? ' is-active' : ''}`}
                  aria-pressed={tool === 'highlighter'}
                  aria-label="荧光标记笔"
                  title="荧光标记笔 (X)"
                  onClick={() => setTool('highlighter')}
                >
                  <IconHighlighter />
                </button>
                <button
                  type="button"
                  className={`wb-tool-btn is-icon-only${tool === 'eraser' ? ' is-active' : ''}`}
                  aria-pressed={tool === 'eraser'}
                  aria-label="橡皮擦除"
                  title="橡皮擦除手绘笔画 (E)"
                  onClick={() => setTool('eraser')}
                >
                  <IconEraser />
                </button>
              </>
            )}
          </div>

          {snapToast && (
            <div className="wb-snap-toast" role="status" aria-live="polite">
              {snapToast}
            </div>
          )}

          {doc &&
            (canvasTrail.length > 0 ||
              Boolean(boardHierarchy?.canvasCount)) && (
              <nav
                className={`wb-canvas-hierarchy${viewportSize.width >= 1220 ? ' is-beside-dock' : ' is-below-dock'}`}
                aria-label="白板层级"
                onPointerDown={(e) => e.stopPropagation()}
                onKeyDown={(e) => e.stopPropagation()}
              >
                {canvasTrail.length ? (
                  <>
                    <button type="button" onClick={() => navigateCanvas([])}>
                      {doc.title || '主画布'}
                    </button>
                    {canvasTrail.map((node, index) => (
                      <span className="wb-canvas-crumb" key={node.id}>
                        <span aria-hidden="true">›</span>
                        {index + 1 < canvasTrail.length ? (
                          <button
                            type="button"
                            onClick={() =>
                              navigateCanvas(canvasPath.slice(0, index + 1))
                            }
                          >
                            {node.title || '未命名节点'}
                          </button>
                        ) : (
                          <span aria-current="location">
                            {node.title || '未命名节点'}
                          </span>
                        )}
                      </span>
                    ))}
                  </>
                ) : (
                  boardHierarchy && (
                    <span className="wb-canvas-hierarchy-stats">
                      {boardHierarchy.canvasCount} 子画布 ·{' '}
                      {boardHierarchy.nestedNodes} 步骤节点 · 最深{' '}
                      {boardHierarchy.maxDepth} 层
                    </span>
                  )
                )}
              </nav>
            )}
          {boardHierarchy &&
            visibleNodes.map((node) => {
              const count = boardHierarchy.byOwner.get(node.id);
              if (!count) return null;
              const box = nodeScreenBox(node);
              return (
                <button
                  key={node.id}
                  type="button"
                  className="wb-drill-count"
                  style={{
                    left: box.left + box.width,
                    top: box.top + box.height,
                  }}
                  aria-label={`进入「${node.title || '未命名节点'}」的子画布，含 ${count} 个子画布`}
                  title={`下钻 · ${count} 个子画布`}
                  onPointerDown={(event) => event.stopPropagation()}
                  onKeyDown={(event) => event.stopPropagation()}
                  onClick={() => handleDrillDown(node.id)}
                >
                  {count}
                </button>
              );
            })}
          {inspectorNode &&
            inspectorNode.type !== 'group' &&
            inspectorNode.type !== 'memo' &&
            effectiveTool === 'select' &&
            !canvasInputFocused &&
            !isDraggingNode &&
            !connectDraft &&
            viewportSize.width > 0 &&
            !loadingBoard &&
            visibleNodes.some((node) => node.id === inspectorNode.id) && (
              <WhiteboardNodeActions
                box={nodeScreenBox(inspectorNode)}
                viewport={viewportSize}
                hasChildCanvas={Boolean(inspectorNode.childCanvas)}
                onChild={() => handleCreateChild(inspectorNode.id)}
                onSibling={() => handleCreateSibling(inspectorNode.id)}
                onMemo={() => handleAttachMemo(inspectorNode.id)}
                onDrill={
                  inspectorNode.id === entryNodeId
                    ? undefined
                    : () => handleDrillDown(inspectorNode.id)
                }
              />
            )}

          {/* Bottom-Left Minimal Shortcut Hint */}
          <div className="wb-bottom-bar">
            <span>双击建节点</span>
            <span>·</span>
            <span>双击或 F2 编辑 · Tab 子主题 · Enter 同级 · 悬停 +</span>
            <span>·</span>
            <span>M 备注卡 · B 字段框</span>
            <span>·</span>
            <span>空格平移</span>
            {selectedNodeIds.length > 0 && (
              <>
                <span>·</span>
                <span>
                  已选 {selectedNodeIds.length} 项（关联{' '}
                  {
                    (doc?.edges ?? []).filter((ed) =>
                      selectedNodeIds.some((id) => edgeMatchesNode(ed, id)),
                    ).length
                  }{' '}
                  分支）
                </span>
              </>
            )}
          </div>

          {/* Bottom-Right Interactive Minimap */}
          {doc && (doc.nodes.length > 0 || doc.strokes.length > 0) && (
            <div
              className="wb-minimap"
              title="点击缩略图快速跳转视野"
              onPointerDown={(e) => {
                e.stopPropagation();
                const box =
                  e.currentTarget
                    .querySelector('svg')
                    ?.getBoundingClientRect() ??
                  e.currentTarget.getBoundingClientRect();
                const rect = viewportRef.current?.getBoundingClientRect();
                if (!rect) return;
                const { x: targetX, y: targetY } = minimapPointToWorld(
                  { x: e.clientX - box.left, y: e.clientY - box.top },
                  box,
                  minimapBounds,
                );
                setViewport((curr) => ({
                  ...curr,
                  x: rect.width / 2 - targetX * curr.zoom,
                  y: rect.height / 2 - targetY * curr.zoom,
                }));
              }}
            >
              <svg
                className="wb-minimap-svg"
                viewBox={`${minimapBounds.x} ${minimapBounds.y} ${minimapBounds.width} ${minimapBounds.height}`}
                preserveAspectRatio="xMidYMid meet"
              >
                <rect
                  className="wb-minimap-view"
                  x={-vp.x / vp.zoom}
                  y={-vp.y / vp.zoom}
                  width={viewportSize.width / vp.zoom}
                  height={viewportSize.height / vp.zoom}
                  fill="none"
                  stroke="var(--wb-text-muted)"
                  strokeWidth={1}
                  vectorEffect="non-scaling-stroke"
                />
                {sceneNodes.map((n) => (
                  <rect
                    key={n.id}
                    x={n.x}
                    y={n.y}
                    width={n.width}
                    height={n.height}
                    rx={6}
                    fill={
                      n.type === 'group'
                        ? 'rgba(100,116,139,0.16)'
                        : edgePalette[n.tone]
                    }
                    fillOpacity={n.type === 'group' ? 0.5 : 0.78}
                  />
                ))}
                {doc.strokes.map((s) => (
                  <path
                    key={s.id}
                    d={pointsToSmoothSvgPath(s.points)}
                    fill="none"
                    stroke={s.color}
                    strokeWidth={Math.max(4, s.width * 2)}
                    strokeOpacity={0.7}
                  />
                ))}
              </svg>
            </div>
          )}
        </div>

        {/* Right Resource & Backlink Drawer */}
        {showResourceDrawer && (
          <WhiteboardResourceDrawer
            documents={documents}
            books={books}
            pdfBooks={pdfBooks}
            videos={videos}
            papers={papers}
            loadingExternal={loadingExternal}
            externalError={externalError}
            onRefreshExternal={() => void loadExternalResources()}
            onInsertEntity={(ref) => handleInsertEntityAt(ref)}
            onClose={() => setShowResourceDrawer(false)}
          />
        )}
      </div>

      {/* Mini-Fullscreen Embedded Webpage Overlay */}
      {expandedWebNode && (
        <div
          className="wb-web-fullscreen-overlay"
          role="dialog"
          aria-modal="true"
          aria-label="嵌入网页小全屏"
          onPointerDown={(e) => {
            if (e.target === e.currentTarget) setExpandedWebNodeId(null);
          }}
        >
          <div className="wb-web-fullscreen-shell">
            <header className="wb-web-fullscreen-head">
              <span className="wb-web-icon">
                <IconGlobe size={14} />
              </span>
              <form
                className="wb-web-url-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  const normalized = normalizeWebEmbedUrl(expandedWebUrlDraft);
                  if (!normalized) {
                    setExpandedWebUrlError('请输入有效的 http(s) 网址');
                    return;
                  }
                  setExpandedWebUrlError(null);
                  setExpandedWebUrlDraft(normalized);
                  handleUpdateNode(
                    expandedWebNode.id,
                    {
                      url: normalized,
                      title:
                        !expandedWebNode.title.trim() ||
                        expandedWebNode.title === '嵌入网页' ||
                        expandedWebNode.title ===
                          (expandedWebNode.url
                            ? webEmbedHostLabel(expandedWebNode.url)
                            : '')
                          ? webEmbedHostLabel(normalized)
                          : expandedWebNode.title,
                    },
                    true,
                  );
                }}
              >
                <input
                  type="text"
                  className="wb-web-url-input"
                  value={expandedWebUrlDraft}
                  aria-label="小全屏网页地址"
                  placeholder="输入网址并按 Enter 加载"
                  onChange={(e) => {
                    setExpandedWebUrlDraft(e.target.value);
                    if (expandedWebUrlError) setExpandedWebUrlError(null);
                  }}
                />
              </form>
              {expandedWebUrlError && (
                <span className="wb-web-error-inline">
                  {expandedWebUrlError}
                </span>
              )}
              <div className="wb-web-actions">
                {expandedWebNode.url && (
                  <button
                    type="button"
                    className="wb-web-action-btn"
                    title="刷新网页"
                    aria-label="刷新网页"
                    onClick={() => setExpandedWebReloadNonce((n) => n + 1)}
                  >
                    <IconRefresh size={13} />
                  </button>
                )}
                {expandedWebNode.url && (
                  <button
                    type="button"
                    className="wb-web-action-btn"
                    title="在系统浏览器中打开"
                    aria-label="在系统浏览器中打开"
                    onClick={() => handleOpenExternalUrl(expandedWebNode.url!)}
                  >
                    ↗
                  </button>
                )}
                <button
                  type="button"
                  className="wb-web-fullscreen-exit"
                  title="退出小全屏 (Esc)"
                  onClick={() => setExpandedWebNodeId(null)}
                >
                  <IconCollapse size={13} />
                  <span>退出小全屏</span>
                </button>
              </div>
            </header>
            <div className="wb-web-fullscreen-body">
              {expandedWebNode.url ? (
                <iframe
                  key={`${expandedWebNode.url}-${expandedWebReloadNonce}`}
                  src={expandedWebNode.url}
                  title={
                    expandedWebNode.title ||
                    webEmbedHostLabel(expandedWebNode.url)
                  }
                  className="wb-web-iframe"
                  sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox allow-downloads allow-presentation"
                  allow="fullscreen; clipboard-read; clipboard-write"
                  referrerPolicy="no-referrer"
                />
              ) : (
                <div className="wb-web-empty">
                  <IconGlobe size={24} />
                  <p>在上方地址栏输入网址并按 Enter 加载</p>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
