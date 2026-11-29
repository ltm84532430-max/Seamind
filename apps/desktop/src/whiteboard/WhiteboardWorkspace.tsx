import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent as ReactDragEvent,
  type PointerEvent as ReactPointerEvent,
  type WheelEvent as ReactWheelEvent,
} from 'react';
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
import {
  extractWhiteboardLinks,
  parseWhiteboardDocument,
  whiteboardApi,
} from './whiteboard-api';
import {
  whiteboardToMindmapMarkdown,
  whiteboardToSvg,
} from './whiteboard-export';
import {
  computeContentBounds,
  computeEdgePath,
  edgeMatchesNode,
  findGroupChildIds,
  getNodeAnchorPoint,
  pickNearestSide,
  pointsToSmoothSvgPath,
  rectIntersects,
  simplifyPoints,
  strokeHitTest,
  type Point2D,
  type Rect2D,
} from './whiteboard-geometry';
import {
  WHITEBOARD_PEN_COLORS,
  WHITEBOARD_TONE_OPTIONS,
  type WhiteboardColorTone,
  type WhiteboardDocument,
  type WhiteboardEdge,
  type WhiteboardEdgeStyle,
  type WhiteboardEntityRef,
  type WhiteboardFocusRequest,
  type WhiteboardNode,
  type WhiteboardSide,
  type WhiteboardStroke,
  type WhiteboardStrokePoint,
  type WhiteboardSummary,
  type WhiteboardTool,
} from './whiteboard-types';
import {
  IconBoards,
  IconEdge,
  IconEraser,
  IconExportSvg,
  IconFieldCard,
  IconFit,
  IconGrid,
  IconGroupFrame,
  IconHighlighter,
  IconMindmap,
  IconNoteCard,
  IconPan,
  IconPen,
  IconPlus,
  IconRedo,
  IconResources,
  IconSelect,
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

const BRANCH_TONE_CYCLE: readonly WhiteboardColorTone[] = [
  'rose',
  'amber',
  'emerald',
  'sapphire',
  'violet',
];

function makeId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

function clampZoom(z: number): number {
  return Math.max(0.25, Math.min(2.5, z));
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
    fields: [{ id: makeId('f'), key: '', value: '' }],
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
  return {
    id: makeId('ref'),
    type: 'ref',
    visual: 'branch',
    x: Math.round(x),
    y: Math.round(y),
    width: Math.min(260, Math.max(140, ref.label.length * 12 + 56)),
    height: 32,
    title: ref.label,
    tone: toneByKind[ref.kind] ?? 'sapphire',
    zIndex,
    scale: 1,
    entityRef: ref,
    markdown: '',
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
  const [boards, setBoards] = useState<WhiteboardSummary[]>([]);
  const [doc, setDoc] = useState<WhiteboardDocument | null>(null);
  const [loadingBoard, setLoadingBoard] = useState(false);
  const [saveState, setSaveState] = useState<'saved' | 'saving' | 'error'>(
    'saved',
  );
  const [showBoardsRail, setShowBoardsRail] = useState(true);
  const [showResourceDrawer, setShowResourceDrawer] = useState(true);
  const [showGrid, setShowGrid] = useState(false);

  // Tools & drawing settings
  const [tool, setTool] = useState<WhiteboardTool>('select');
  const [spacePressed, setSpacePressed] = useState(false);
  const [penColor, setPenColor] = useState<string>(
    WHITEBOARD_PEN_COLORS[1].value,
  );
  const [penWidth, setPenWidth] = useState<number>(2.5);

  // Selection & focus highlight
  const [selectedNodeIds, setSelectedNodeIds] = useState<string[]>([]);
  const [autoFocusNodeId, setAutoFocusNodeId] = useState<string | null>(null);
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

  // Live interaction states
  const [isPanning, setIsPanning] = useState(false);
  const [drawBoxPreview, setDrawBoxPreview] = useState<Rect2D | null>(null);
  const [marqueeRect, setMarqueeRect] = useState<Rect2D | null>(null);
  const [liveStroke, setLiveStroke] = useState<WhiteboardStroke | null>(null);
  const [connectDraft, setConnectDraft] = useState<{
    fromNodeId: string;
    fromSide: WhiteboardSide;
    fromPoint: Point2D;
    cursorWorld: Point2D;
  } | null>(null);

  const viewportRef = useRef<HTMLDivElement | null>(null);
  const docRef = useRef<WhiteboardDocument | null>(null);
  const documentsRef = useRef(documents);
  const initializedRef = useRef(false);
  const saveTimerRef = useRef<number | null>(null);
  const dirtyRef = useRef(false);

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
        kind: 'resize-node';
        nodeId: string;
        nodeType: WhiteboardNode['type'];
        mode: 'proportional' | 'width';
        startWorld: Point2D;
        startW: number;
        startH: number;
        startScale: number;
        historyPushed: boolean;
      }
    | {
        kind: 'draw-box';
        boxType: 'field' | 'note' | 'group';
        startWorld: Point2D;
      }
    | { kind: 'marquee'; startWorld: Point2D }
    | { kind: 'stroke'; points: WhiteboardStrokePoint[] }
    | { kind: 'erase'; erasedAny: boolean }
    | {
        kind: 'connect';
        fromNodeId: string;
        fromSide: WhiteboardSide;
        fromPoint: Point2D;
      }
    | null
  >(null);

  useEffect(() => {
    docRef.current = doc;
  }, [doc]);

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

  const flushSaveNow = useCallback(
    async (targetDoc?: WhiteboardDocument | null) => {
      const current = targetDoc ?? docRef.current;
      if (!current) return;
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
      setSaveState('saving');
      try {
        const links = extractWhiteboardLinks(current, documentsRef.current);
        const summary = await whiteboardApi.save(
          current.id,
          current.title.trim() || '未命名白板',
          current.category || '默认白板',
          JSON.stringify(current),
          links,
        );
        dirtyRef.current = false;
        setSaveState('saved');
        setBoards((prev) => {
          const exists = prev.some((b) => b.id === summary.id);
          if (!exists) return [summary, ...prev];
          return prev
            .map((b) => (b.id === summary.id ? summary : b))
            .sort((a, b) => b.updatedAt - a.updatedAt);
        });
      } catch {
        setSaveState('error');
      }
    },
    [],
  );

  const scheduleAutosave = useCallback(() => {
    dirtyRef.current = true;
    setSaveState('saving');
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
    }
    saveTimerRef.current = window.setTimeout(() => {
      saveTimerRef.current = null;
      void flushSaveNow();
    }, 520);
  }, [flushSaveNow]);

  const openBoardById = useCallback(
    async (boardId: string): Promise<WhiteboardDocument | null> => {
      if (dirtyRef.current && docRef.current && docRef.current.id !== boardId) {
        await flushSaveNow(docRef.current);
      }
      setLoadingBoard(true);
      try {
        const record = await whiteboardApi.load(boardId);
        const parsed = parseWhiteboardDocument(record);
        setDoc(parsed);
        setSelectedNodeIds([]);
        setSelectedEdgeId(null);
        setUndoStack([]);
        setRedoStack([]);
        setSaveState('saved');
        dirtyRef.current = false;
        return parsed;
      } catch {
        return null;
      } finally {
        setLoadingBoard(false);
      }
    },
    [flushSaveNow],
  );

  const createNewBoard = useCallback(
    async (title = '未命名白板') => {
      if (dirtyRef.current && docRef.current) {
        await flushSaveNow(docRef.current);
      }
      setLoadingBoard(true);
      try {
        const record = await whiteboardApi.create(title);
        const parsed = parseWhiteboardDocument(record);
        setDoc(parsed);
        setBoards((prev) => [record.summary, ...prev]);
        setSelectedNodeIds([]);
        setSelectedEdgeId(null);
        setUndoStack([]);
        setRedoStack([]);
        setSaveState('saved');
        dirtyRef.current = false;
      } finally {
        setLoadingBoard(false);
      }
    },
    [flushSaveNow],
  );

  const deleteBoard = useCallback(
    async (boardId: string) => {
      await whiteboardApi.delete(boardId);
      const remaining = boards.filter((b) => b.id !== boardId);
      setBoards(remaining);
      if (docRef.current?.id === boardId) {
        if (remaining.length > 0) {
          await openBoardById(remaining[0].id);
        } else {
          await createNewBoard('未命名白板');
        }
      }
    },
    [boards, createNewBoard, openBoardById],
  );

  // Initial load on first activation
  useEffect(() => {
    if (!active) return;
    void loadExternalResources();
    if (initializedRef.current) return;
    initializedRef.current = true;
    void (async () => {
      setLoadingBoard(true);
      try {
        const list = await whiteboardApi.list();
        setBoards(list);
        if (list.length > 0) {
          const targetId =
            focusRequest?.boardId &&
            list.some((b) => b.id === focusRequest.boardId)
              ? focusRequest.boardId
              : list[0].id;
          const record = await whiteboardApi.load(targetId);
          setDoc(parseWhiteboardDocument(record));
        } else {
          const record = await whiteboardApi.create('思维白板 1');
          setBoards([record.summary]);
          setDoc(parseWhiteboardDocument(record));
        }
      } finally {
        setLoadingBoard(false);
      }
    })();
  }, [active, focusRequest?.boardId, loadExternalResources]);

  // Flush pending autosave on unmount
  useEffect(() => {
    return () => {
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
      }
      if (dirtyRef.current && docRef.current) {
        const current = docRef.current;
        const links = extractWhiteboardLinks(current, documentsRef.current);
        void whiteboardApi.save(
          current.id,
          current.title.trim() || '未命名白板',
          current.category || '默认白板',
          JSON.stringify(current),
          links,
        );
      }
    };
  }, []);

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
      setDoc((prev) => {
        if (!prev) return prev;
        if (recordHistory) pushHistorySnapshot(prev);
        const next = { ...updater(prev), updatedAt: Date.now() };
        return next;
      });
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
            nodes: prevSnap.nodes,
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
            nodes: nextSnap.nodes,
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
    ) => {
      setDoc((prev) =>
        prev ? { ...prev, viewport: updater(prev.viewport) } : prev,
      );
      scheduleAutosave();
    },
    [scheduleAutosave],
  );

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

  const fitContentToView = useCallback(() => {
    const current = docRef.current;
    const rect = viewportRef.current?.getBoundingClientRect();
    if (!current || !rect) return;
    const bounds = computeContentBounds(current.nodes, current.strokes);
    if (!bounds) {
      setViewport(() => ({ x: 0, y: 0, zoom: 1 }));
      return;
    }
    const pad = 72;
    const scaleX = (rect.width - pad * 2) / Math.max(1, bounds.width);
    const scaleY = (rect.height - pad * 2) / Math.max(1, bounds.height);
    const nextZoom = clampZoom(Math.min(1.15, Math.min(scaleX, scaleY)));
    const centerX = bounds.x + bounds.width / 2;
    const centerY = bounds.y + bounds.height / 2;
    setViewport(() => ({
      zoom: nextZoom,
      x: rect.width / 2 - centerX * nextZoom,
      y: rect.height / 2 - centerY * nextZoom,
    }));
  }, [setViewport]);

  const centerOnNode = useCallback(
    (targetDoc: WhiteboardDocument, nodeId: string) => {
      const node = targetDoc.nodes.find((n) => n.id === nodeId);
      const rect = viewportRef.current?.getBoundingClientRect();
      if (!node || !rect) return;
      const zoom = clampZoom(Math.max(targetDoc.viewport.zoom, 0.95));
      const cx = node.x + node.width / 2;
      const cy = node.y + node.height / 2;
      setDoc((prev) =>
        prev && prev.id === targetDoc.id
          ? {
              ...prev,
              viewport: {
                zoom,
                x: rect.width / 2 - cx * zoom,
                y: rect.height / 2 - cy * zoom,
              },
            }
          : prev,
      );
      setSelectedNodeIds([node.id]);
      setSelectedEdgeId(null);
      setFocusedPulseNodeId(node.id);
      window.setTimeout(() => {
        setFocusedPulseNodeId((curr) => (curr === node.id ? null : curr));
      }, 2200);
    },
    [],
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
        window.requestAnimationFrame(() => {
          if (target) centerOnNode(target, focusRequest.nodeId);
        });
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
    centerOnNode,
    focusRequest,
    onFocusRequestHandled,
    openBoardById,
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
    (nodeId: string, patch: Partial<WhiteboardNode>) => {
      mutateDoc(
        (prev) => ({
          ...prev,
          nodes: prev.nodes.map((n) =>
            n.id === nodeId ? { ...n, ...patch } : n,
          ),
        }),
        false,
      );
    },
    [mutateDoc],
  );

  const handleSyncNodeHeight = useCallback((nodeId: string, height: number) => {
    setDoc((prev) => {
      if (!prev) return prev;
      const target = prev.nodes.find((n) => n.id === nodeId);
      if (!target || Math.abs(height - target.height) < 2) return prev;
      return {
        ...prev,
        nodes: prev.nodes.map((n) => (n.id === nodeId ? { ...n, height } : n)),
      };
    });
  }, []);

  const handleDeleteNodes = useCallback(
    (ids: string[]) => {
      if (ids.length === 0) return;
      const idSet = new Set(ids);
      mutateDoc((prev) => ({
        ...prev,
        nodes: prev.nodes.filter((n) => !idSet.has(n.id)),
        edges: prev.edges.filter(
          (e) => !idSet.has(e.fromNode) && !idSet.has(e.toNode),
        ),
      }));
      setSelectedNodeIds((prev) => prev.filter((id) => !idSet.has(id)));
    },
    [mutateDoc],
  );

  const handleDuplicateSelected = useCallback(() => {
    const current = docRef.current;
    if (!current || selectedNodeIds.length === 0) return;
    const selectedSet = new Set(selectedNodeIds);
    const copies: WhiteboardNode[] = [];
    let z = nextZIndex(current.nodes);
    for (const n of current.nodes) {
      if (!selectedSet.has(n.id)) continue;
      copies.push({
        ...n,
        id: makeId('node'),
        x: n.x + 28,
        y: n.y + 28,
        zIndex: n.type === 'group' ? 0 : z++,
        fields: n.fields?.map((f) => ({ ...f, id: makeId('f') })),
      });
    }
    if (copies.length === 0) return;
    mutateDoc((prev) => ({ ...prev, nodes: [...prev.nodes, ...copies] }));
    setSelectedNodeIds(copies.map((c) => c.id));
  }, [mutateDoc, nextZIndex, selectedNodeIds]);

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

  // ─── Node Drag / Resize / Anchor Connect Handlers ─────────────────────────

  const handlePointerDownNodeHeader = useCallback(
    (e: ReactPointerEvent, node: WhiteboardNode) => {
      if (e.button !== 0 || spacePressed || tool === 'pan') return;
      if (isEditableEventTarget(e.target)) return;
      e.stopPropagation();
      const current = docRef.current;
      if (!current) return;

      const additive = e.shiftKey || e.ctrlKey || e.metaKey;
      const dragIds = selectedNodeIds.includes(node.id)
        ? [...selectedNodeIds]
        : additive
          ? [...selectedNodeIds, node.id]
          : [node.id];

      // If dragging a group frame, include enclosed child nodes automatically
      const expandedIds = new Set<string>(dragIds);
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
        if (expandedIds.has(n.id)) {
          initialPositions.set(n.id, { x: n.x, y: n.y });
        }
      }

      setSelectedNodeIds(dragIds);
      setSelectedEdgeId(null);
      gestureRef.current = {
        kind: 'drag-nodes',
        startWorld: clientToWorld(e.clientX, e.clientY),
        initialPositions,
        historyPushed: false,
      };
      viewportRef.current?.setPointerCapture(e.pointerId);
    },
    [clientToWorld, selectedNodeIds, spacePressed, tool],
  );

  const handleStartResize = useCallback(
    (
      e: ReactPointerEvent,
      node: WhiteboardNode,
      mode: 'proportional' | 'width',
    ) => {
      if (e.button !== 0) return;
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
      if (g?.kind === 'connect') {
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

      if (tool === 'field' || tool === 'note' || tool === 'group') {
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
        const pt: WhiteboardStrokePoint = {
          x: world.x,
          y: world.y,
          pressure: e.pressure || 0.5,
        };
        gestureRef.current = { kind: 'stroke', points: [pt] };
        setLiveStroke({
          id: 'live',
          tool,
          color: penColor,
          width:
            tool === 'highlighter' ? Math.max(12, penWidth * 4.5) : penWidth,
          opacity: tool === 'highlighter' ? 0.34 : 1,
          points: [pt],
        });
        e.currentTarget.setPointerCapture(e.pointerId);
        return;
      }

      if (tool === 'eraser') {
        gestureRef.current = { kind: 'erase', erasedAny: false };
        const hits = current.strokes.filter((s) => strokeHitTest(s, world, 14));
        if (hits.length > 0) {
          const hitIds = new Set(hits.map((h) => h.id));
          mutateDoc((prev) => ({
            ...prev,
            strokes: prev.strokes.filter((s) => !hitIds.has(s.id)),
          }));
          gestureRef.current.erasedAny = true;
        }
        e.currentTarget.setPointerCapture(e.pointerId);
        return;
      }

      if (tool === 'select') {
        setSelectedNodeIds([]);
        setSelectedEdgeId(null);
        gestureRef.current = { kind: 'marquee', startWorld: world };
        setMarqueeRect({ x: world.x, y: world.y, width: 0, height: 0 });
        e.currentTarget.setPointerCapture(e.pointerId);
      }
    },
    [clientToWorld, mutateDoc, penColor, penWidth, spacePressed, tool],
  );

  const handleViewportPointerMove = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      const g = gestureRef.current;
      if (!g) return;

      if (g.kind === 'pan') {
        const dx = e.clientX - g.startClient.x;
        const dy = e.clientY - g.startClient.y;
        setDoc((prev) =>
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
        const dx = world.x - g.startWorld.x;
        const dy = world.y - g.startWorld.y;
        if (!g.historyPushed && (Math.abs(dx) > 2 || Math.abs(dy) > 2)) {
          if (docRef.current) pushHistorySnapshot(docRef.current);
          g.historyPushed = true;
        }
        setDoc((prev) =>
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
        }
        setDoc((prev) =>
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
                  if (g.mode === 'width') {
                    const minW = Math.round(180 * g.startScale);
                    return {
                      ...n,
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
                    width: Math.max(96, Math.round(g.startW * effectiveRatio)),
                    height: Math.max(64, Math.round(g.startH * effectiveRatio)),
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
        }
        return;
      }

      if (g.kind === 'stroke') {
        const last = g.points[g.points.length - 1];
        if (!last || Math.hypot(world.x - last.x, world.y - last.y) >= 2.2) {
          g.points.push({
            x: world.x,
            y: world.y,
            pressure: e.pressure || 0.5,
          });
          setLiveStroke((prev) =>
            prev ? { ...prev, points: [...g.points] } : prev,
          );
        }
        return;
      }

      if (g.kind === 'erase') {
        const current = docRef.current;
        if (!current) return;
        const hits = current.strokes.filter((s) => strokeHitTest(s, world, 14));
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
        return;
      }

      if (g.kind === 'connect') {
        setConnectDraft((prev) =>
          prev ? { ...prev, cursorWorld: world } : prev,
        );
      }
    },
    [clientToWorld, pushHistorySnapshot],
  );

  const handleViewportPointerUp = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      const g = gestureRef.current;
      if (!g) return;
      gestureRef.current = null;
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }

      if (g.kind === 'pan') {
        setIsPanning(false);
        scheduleAutosave();
        return;
      }

      if (g.kind === 'drag-nodes' || g.kind === 'resize-node') {
        if (g.historyPushed) scheduleAutosave();
        return;
      }

      if (g.kind === 'marquee') {
        setMarqueeRect(null);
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
          if (rawW < 24 && rawH < 24) {
            created = createFieldNode(x, y, 216, 74, z, 1);
          } else {
            const fitScale = clampCardScale(Math.min(rawW / 216, 2.2));
            created = createFieldNode(
              x,
              y,
              Math.max(rawW, 140 * fitScale),
              Math.max(rawH, 74 * fitScale),
              z,
              Number(fitScale.toFixed(3)),
            );
          }
        } else if (g.boxType === 'note') {
          const defaultVisual = isFirstNode ? 'root' : 'branch';
          const defaultTone: WhiteboardColorTone = isFirstNode
            ? 'neutral'
            : BRANCH_TONE_CYCLE[
                (current?.nodes.length ?? 0) % BRANCH_TONE_CYCLE.length
              ];
          if (rawW < 24 && rawH < 24) {
            created = createNoteNode(
              x,
              y,
              isFirstNode ? 136 : 148,
              isFirstNode ? 40 : 34,
              z,
              1,
              defaultTone,
              defaultVisual,
            );
          } else {
            const fitScale = clampCardScale(Math.min(rawW / 148, 2.2));
            created = createNoteNode(
              x,
              y,
              Math.max(rawW, 96 * fitScale),
              Math.max(34 * fitScale, 30),
              z,
              Number(fitScale.toFixed(3)),
              defaultTone,
              defaultVisual,
            );
          }
        } else {
          created = createGroupNode(
            x,
            y,
            rawW < 24 ? 360 : rawW,
            rawH < 24 ? 240 : rawH,
            0,
          );
        }
        setDrawBoxPreview(null);
        mutateDoc((prev) => ({ ...prev, nodes: [...prev.nodes, created] }));
        setSelectedNodeIds([created.id]);
        setAutoFocusNodeId(created.id);
        setSelectedEdgeId(null);
        setTool('select');
        return;
      }

      if (g.kind === 'stroke') {
        const simplified = simplifyPoints(g.points, 1.5);
        setLiveStroke(null);
        if (simplified.length >= 2) {
          const isHl = tool === 'highlighter';
          const committed: WhiteboardStroke = {
            id: makeId('stroke'),
            tool: isHl ? 'highlighter' : 'pen',
            color: penColor,
            width: isHl ? Math.max(12, penWidth * 4.5) : penWidth,
            opacity: isHl ? 0.34 : 1,
            points: simplified,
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
        const hitTarget = [...current.nodes]
          .reverse()
          .find(
            (n) =>
              n.id !== g.fromNodeId &&
              n.type !== 'group' &&
              world.x >= n.x - 10 &&
              world.x <= n.x + n.width + 10 &&
              world.y >= n.y - 10 &&
              world.y <= n.y + n.height + 10,
          );

        if (hitTarget) {
          const toSide = pickNearestSide(hitTarget, world);
          finalizeConnectionToNode(
            g.fromNodeId,
            g.fromSide,
            hitTarget.id,
            toSide,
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
          const outgoingCount = current.edges.filter(
            (ed) => ed.fromNode === g.fromNodeId,
          ).length;
          const childTone: WhiteboardColorTone =
            parentNode &&
            parentNode.tone !== 'neutral' &&
            parentNode.visual !== 'root'
              ? parentNode.tone
              : BRANCH_TONE_CYCLE[outgoingCount % BRANCH_TONE_CYCLE.length];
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
      clientToWorld,
      finalizeConnectionToNode,
      mutateDoc,
      nextZIndex,
      penColor,
      penWidth,
      scheduleAutosave,
      tool,
    ],
  );

  const handleViewportWheel = useCallback(
    (e: ReactWheelEvent<HTMLDivElement>) => {
      e.preventDefault();
      const rect = e.currentTarget.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      const factor = e.deltaY < 0 ? 1.09 : 0.915;
      setViewport((vp) => {
        const nextZoom = clampZoom(vp.zoom * factor);
        const ratio = nextZoom / vp.zoom;
        return {
          x: sx - (sx - vp.x) * ratio,
          y: sy - (sy - vp.y) * ratio,
          zoom: nextZoom,
        };
      });
    },
    [setViewport],
  );

  const handleCanvasDragOver = useCallback((e: ReactDragEvent) => {
    if (e.dataTransfer.types.includes(WB_DRAG_REF_MIME)) {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
    }
  }, []);

  const handleCanvasDrop = useCallback(
    (e: ReactDragEvent) => {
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
    [clientToWorld, handleInsertEntityAt],
  );

  // ─── Keyboard Shortcuts ───────────────────────────────────────────────────

  useEffect(() => {
    if (!active) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (isEditableEventTarget(e.target)) return;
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
      if (e.key === 'Tab' && selectedNodeIds.length === 1) {
        const current = docRef.current;
        const parentNode = current?.nodes.find(
          (n) => n.id === selectedNodeIds[0] && n.type !== 'group',
        );
        if (current && parentNode) {
          e.preventDefault();
          const outgoing = current.edges.filter(
            (ed) => ed.fromNode === parentNode.id,
          );
          const childTone: WhiteboardColorTone =
            parentNode.tone !== 'neutral' && parentNode.visual !== 'root'
              ? parentNode.tone
              : BRANCH_TONE_CYCLE[outgoing.length % BRANCH_TONE_CYCLE.length];
          const childY = parentNode.y + (outgoing.length - 0.5) * 52;
          const child = createNoteNode(
            parentNode.x + parentNode.width + 92,
            childY,
            148,
            34,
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
          return;
        }
      }
      if (e.key === 'Delete' || e.key === 'Backspace') {
        if (selectedNodeIds.length > 0) {
          e.preventDefault();
          handleDeleteNodes(selectedNodeIds);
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
      if (!mod && !e.altKey) {
        if (k === 'v') setTool('select');
        else if (k === 'h') setTool('pan');
        else if (k === 'b') setTool('field');
        else if (k === 'n') setTool('note');
        else if (k === 'f') setTool('group');
        else if (k === 'a') setTool('edge');
        else if (k === 'p') setTool('pen');
        else if (k === 'e') setTool('eraser');
        else if (k === 'escape') {
          setTool('select');
          setSelectedNodeIds([]);
          setSelectedEdgeId(null);
        }
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') setSpacePressed(false);
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [
    active,
    fitContentToView,
    handleDeleteNodes,
    handleDuplicateSelected,
    handleRedo,
    handleUndo,
    mutateDoc,
    selectedEdgeId,
    selectedNodeIds,
  ]);

  // ─── Exports ──────────────────────────────────────────────────────────────

  const handleExportMindmapClick = useCallback(() => {
    if (!docRef.current) return;
    const md = whiteboardToMindmapMarkdown(docRef.current);
    onExportMindmap(md, docRef.current.title || '白板思维导图');
  }, [onExportMindmap]);

  const handleExportSvgClick = useCallback(() => {
    if (!docRef.current) return;
    const svg = whiteboardToSvg(docRef.current);
    const blob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(docRef.current.title || 'whiteboard').replace(/[\\/:*?"<>|]+/g, '_')}.svg`;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }, []);

  // ─── Computed Edge Geometry & Minimap ─────────────────────────────────────

  const nodeMap = useMemo(
    () => new Map((doc?.nodes ?? []).map((n) => [n.id, n])),
    [doc?.nodes],
  );

  const renderedEdges = useMemo(() => {
    if (!doc) return [];
    return doc.edges
      .map((edge) => {
        const fromNode = nodeMap.get(edge.fromNode);
        const toNode = nodeMap.get(edge.toNode);
        if (!fromNode || !toNode) return null;
        const fromPt = getNodeAnchorPoint(fromNode, edge.fromSide);
        const toPt = getNodeAnchorPoint(toNode, edge.toSide);
        const geom = computeEdgePath(
          fromPt,
          edge.fromSide,
          toPt,
          edge.toSide,
          edge.style,
        );
        return { edge, ...geom };
      })
      .filter((item): item is NonNullable<typeof item> => item !== null);
  }, [doc, nodeMap]);

  const selectedEdge = useMemo(
    () => doc?.edges.find((e) => e.id === selectedEdgeId) ?? null,
    [doc?.edges, selectedEdgeId],
  );

  const minimapBounds = useMemo(() => {
    if (!doc) return { x: -400, y: -300, width: 1200, height: 800 };
    const b = computeContentBounds(doc.nodes, doc.strokes);
    if (!b) return { x: -200, y: -150, width: 1200, height: 800 };
    const pad = 160;
    return {
      x: b.x - pad,
      y: b.y - pad,
      width: Math.max(800, b.width + pad * 2),
      height: Math.max(520, b.height + pad * 2),
    };
  }, [doc]);

  const vp = doc?.viewport ?? { x: 0, y: 0, zoom: 1 };
  const effectiveTool: WhiteboardTool = spacePressed ? 'pan' : tool;
  const gridSpacing = Math.max(12, 24 * vp.zoom);
  const edgePalette =
    theme === 'light' ? TONE_EDGE_COLOR_LIGHT : TONE_EDGE_COLOR_DARK;

  return (
    <div className="wb-workspace" data-theme={theme}>
      {/* Top Institutional Toolbar */}
      <header className="wb-topbar">
        <div className="wb-topbar-group">
          <button
            type="button"
            className={`wb-tool-btn is-icon-only${showBoardsRail ? ' is-active' : ''}`}
            title="白板列表"
            onClick={() => setShowBoardsRail((v) => !v)}
          >
            <IconBoards />
          </button>
          <input
            type="text"
            className="wb-board-title-input"
            value={doc?.title ?? ''}
            placeholder="白板标题…"
            onChange={(e) => {
              const title = e.target.value;
              setDoc((prev) => (prev ? { ...prev, title } : prev));
              scheduleAutosave();
            }}
          />
          <span className="wb-save-pill">
            {loadingBoard
              ? '加载中…'
              : saveState === 'saving'
                ? '保存中…'
                : saveState === 'error'
                  ? '保存失败'
                  : '已保存'}
          </span>
        </div>

        <div
          className="wb-topbar-group"
          role="toolbar"
          aria-label="白板绘制工具"
        >
          <button
            type="button"
            className={`wb-tool-btn${effectiveTool === 'select' ? ' is-active' : ''}`}
            title="选择与框选 (V)"
            onClick={() => setTool('select')}
          >
            <IconSelect />
            <span>选择</span>
          </button>
          <button
            type="button"
            className={`wb-tool-btn${effectiveTool === 'pan' ? ' is-active' : ''}`}
            title="抓手平移 (H / 空格)"
            onClick={() => setTool('pan')}
          >
            <IconPan />
          </button>

          <span className="wb-topbar-divider" />

          <button
            type="button"
            className={`wb-tool-btn${tool === 'note' ? ' is-active' : ''}`}
            title="新建思维导图节点 (N，或双击空白画布 / 选中节点按 Tab)"
            onClick={() => setTool('note')}
          >
            <IconNoteCard />
            <span>节点</span>
          </button>
          <button
            type="button"
            className={`wb-tool-btn${tool === 'field' ? ' is-active' : ''}`}
            title="拖拽拉出结构化字段框 (B)"
            onClick={() => setTool('field')}
          >
            <IconFieldCard />
            <span>字段框</span>
          </button>
          <button
            type="button"
            className={`wb-tool-btn${tool === 'group' ? ' is-active' : ''}`}
            title="拖拽拉出分组大框 (F)"
            onClick={() => setTool('group')}
          >
            <IconGroupFrame />
            <span>分组</span>
          </button>
          <button
            type="button"
            className={`wb-tool-btn${tool === 'edge' ? ' is-active' : ''}`}
            title="点击卡片四周锚点拖拽连线 (A)"
            onClick={() => setTool('edge')}
          >
            <IconEdge />
            <span>连线</span>
          </button>

          <span className="wb-topbar-divider" />

          <button
            type="button"
            className={`wb-tool-btn${tool === 'pen' ? ' is-active' : ''}`}
            title="手绘自由画笔 (P)"
            onClick={() => setTool('pen')}
          >
            <IconPen />
            <span>画笔</span>
          </button>
          <button
            type="button"
            className={`wb-tool-btn${tool === 'highlighter' ? ' is-active' : ''}`}
            title="荧光标记笔"
            onClick={() => setTool('highlighter')}
          >
            <IconHighlighter />
          </button>
          <button
            type="button"
            className={`wb-tool-btn${tool === 'eraser' ? ' is-active' : ''}`}
            title="橡皮擦除手绘笔画 (E)"
            onClick={() => setTool('eraser')}
          >
            <IconEraser />
          </button>

          {(tool === 'pen' || tool === 'highlighter') && (
            <div className="wb-pen-controls" aria-label="画笔颜色与粗细">
              {WHITEBOARD_PEN_COLORS.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  className={`wb-color-swatch${penColor === c.value ? ' is-active' : ''}`}
                  style={{ backgroundColor: c.value }}
                  title={c.label}
                  onClick={() => setPenColor(c.value)}
                />
              ))}
              <span className="wb-topbar-divider" />
              {[2, 3.5, 6].map((w) => (
                <button
                  key={w}
                  type="button"
                  className={`wb-width-btn${Math.abs(penWidth - w) < 0.8 ? ' is-active' : ''}`}
                  title={`笔触 ${w}px`}
                  onClick={() => setPenWidth(w)}
                >
                  <span
                    className="wb-width-dot"
                    style={{ width: w + 3, height: w + 3 }}
                  />
                </button>
              ))}
            </div>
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
          <span className="wb-zoom-readout">{Math.round(vp.zoom * 100)}%</span>
          <button
            type="button"
            className="wb-tool-btn is-icon-only"
            title="放大"
            onClick={() => zoomAtCenter(1.18)}
          >
            +
          </button>
          <button
            type="button"
            className="wb-tool-btn is-icon-only"
            title="自适应居中 (Ctrl+0)"
            onClick={fitContentToView}
          >
            <IconFit />
          </button>
          <button
            type="button"
            className={`wb-tool-btn is-icon-only${showGrid ? ' is-active' : ''}`}
            title="切换点阵背景"
            onClick={() => setShowGrid((v) => !v)}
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
          <button
            type="button"
            className="wb-tool-btn is-icon-only"
            title="导出矢量 SVG"
            onClick={handleExportSvgClick}
          >
            <IconExportSvg />
          </button>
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

      {/* Main 3-Pane Body */}
      <div className="wb-body">
        {/* Left Board List Rail */}
        {showBoardsRail && (
          <aside className="wb-boards-rail" aria-label="白板列表">
            <div className="wb-rail-header">
              <span className="wb-rail-title">我的白板 ({boards.length})</span>
              <button
                type="button"
                className="wb-tool-btn is-primary"
                onClick={() =>
                  void createNewBoard(`思维白板 ${boards.length + 1}`)
                }
              >
                <IconPlus size={12} />
                <span>新建</span>
              </button>
            </div>
            <div className="wb-boards-list">
              {boards.map((b) => (
                <div
                  key={b.id}
                  className={`wb-board-item${doc?.id === b.id ? ' is-active' : ''}`}
                  role="button"
                  tabIndex={0}
                  onClick={() => {
                    if (doc?.id !== b.id) void openBoardById(b.id);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && doc?.id !== b.id) {
                      void openBoardById(b.id);
                    }
                  }}
                >
                  <div className="wb-board-item-main">
                    <span className="wb-board-item-name">{b.title}</span>
                    <span className="wb-board-item-meta">
                      {b.nodeCount} 卡片 · {b.edgeCount} 连线 · {b.strokeCount}{' '}
                      笔迹
                    </span>
                  </div>
                  <button
                    type="button"
                    className="wb-board-delete-btn"
                    title="删除该白板"
                    onClick={(e) => {
                      e.stopPropagation();
                      void deleteBoard(b.id);
                    }}
                  >
                    <IconTrash size={12} />
                  </button>
                </div>
              ))}
            </div>
          </aside>
        )}

        {/* Center Infinite Canvas */}
        <div
          ref={viewportRef}
          className={`wb-canvas-viewport tool-${effectiveTool}${showGrid ? ' is-grid' : ''}${isPanning ? ' is-panning' : ''}${connectDraft ? ' is-connecting' : ''}`}
          style={
            showGrid
              ? {
                  backgroundSize: `${gridSpacing}px ${gridSpacing}px`,
                  backgroundPosition: `${vp.x % gridSpacing}px ${vp.y % gridSpacing}px`,
                }
              : undefined
          }
          onPointerDown={handleViewportPointerDown}
          onPointerMove={handleViewportPointerMove}
          onPointerUp={handleViewportPointerUp}
          onDoubleClick={(e) => {
            if (e.target !== e.currentTarget) return;
            const current = docRef.current;
            if (!current) return;
            const world = clientToWorld(e.clientX, e.clientY);
            const isFirst = current.nodes.length === 0;
            const tone: WhiteboardColorTone = isFirst
              ? 'neutral'
              : BRANCH_TONE_CYCLE[
                  current.nodes.length % BRANCH_TONE_CYCLE.length
                ];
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
            setAutoFocusNodeId(created.id);
            setSelectedEdgeId(null);
          }}
          onWheel={handleViewportWheel}
          onDragOver={handleCanvasDragOver}
          onDrop={handleCanvasDrop}
        >
          {/* Floating Edge Inspector when an edge is selected */}
          {selectedEdge && (
            <div
              className="wb-edge-inspector"
              onPointerDown={(e) => e.stopPropagation()}
            >
              <input
                type="text"
                className="wb-edge-label-input"
                value={selectedEdge.label}
                placeholder="连线关系标签…"
                onChange={(e) => {
                  const label = e.target.value;
                  mutateDoc(
                    (prev) => ({
                      ...prev,
                      edges: prev.edges.map((ed) =>
                        ed.id === selectedEdge.id ? { ...ed, label } : ed,
                      ),
                    }),
                    false,
                  );
                }}
              />
              {(
                ['curved', 'orthogonal', 'straight'] as WhiteboardEdgeStyle[]
              ).map((styleOpt) => (
                <button
                  key={styleOpt}
                  type="button"
                  className={`wb-tool-btn${selectedEdge.style === styleOpt ? ' is-active' : ''}`}
                  onClick={() =>
                    mutateDoc((prev) => ({
                      ...prev,
                      edges: prev.edges.map((ed) =>
                        ed.id === selectedEdge.id
                          ? { ...ed, style: styleOpt }
                          : ed,
                      ),
                    }))
                  }
                >
                  {styleOpt === 'curved'
                    ? '曲线'
                    : styleOpt === 'orthogonal'
                      ? '折线'
                      : '直线'}
                </button>
              ))}
              <button
                type="button"
                className={`wb-tool-btn${selectedEdge.arrow ? ' is-active' : ''}`}
                onClick={() =>
                  mutateDoc((prev) => ({
                    ...prev,
                    edges: prev.edges.map((ed) =>
                      ed.id === selectedEdge.id
                        ? { ...ed, arrow: !ed.arrow }
                        : ed,
                    ),
                  }))
                }
              >
                箭头
              </button>
              <button
                type="button"
                className={`wb-tool-btn${selectedEdge.dashed ? ' is-active' : ''}`}
                onClick={() =>
                  mutateDoc((prev) => ({
                    ...prev,
                    edges: prev.edges.map((ed) =>
                      ed.id === selectedEdge.id
                        ? { ...ed, dashed: !ed.dashed }
                        : ed,
                    ),
                  }))
                }
              >
                虚线
              </button>
              <div className="wb-tone-row">
                {WHITEBOARD_TONE_OPTIONS.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    className={`wb-tone-dot${selectedEdge.tone === t.id ? ' is-active' : ''}`}
                    style={{ backgroundColor: t.swatch }}
                    title={t.label}
                    onClick={() =>
                      mutateDoc((prev) => ({
                        ...prev,
                        edges: prev.edges.map((ed) =>
                          ed.id === selectedEdge.id
                            ? { ...ed, tone: t.id }
                            : ed,
                        ),
                      }))
                    }
                  />
                ))}
              </div>
              <button
                type="button"
                className="wb-mini-btn is-danger"
                title="删除连线"
                onClick={() => {
                  mutateDoc((prev) => ({
                    ...prev,
                    edges: prev.edges.filter((ed) => ed.id !== selectedEdge.id),
                  }));
                  setSelectedEdgeId(null);
                }}
              >
                <IconTrash size={13} />
              </button>
            </div>
          )}

          {/* World Transform Container */}
          <div
            className="wb-world"
            style={{
              transform: `translate(${vp.x}px, ${vp.y}px) scale(${vp.zoom})`,
            }}
          >
            {/* Edges SVG Layer */}
            <svg className="wb-svg-layer wb-svg-edges">
              <defs>
                {Object.entries(edgePalette).map(([toneKey, color]) => (
                  <marker
                    key={toneKey}
                    id={`wb-arrow-${toneKey}`}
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
                        edge.arrow ? `url(#wb-arrow-${edge.tone})` : undefined
                      }
                    />
                    {!edge.arrow && endPt && (
                      <circle
                        cx={endPt.x}
                        cy={endPt.y}
                        r={isSelected ? 3.4 : 2.6}
                        fill={color}
                      />
                    )}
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
                      connectDraft.fromSide === 'left'
                        ? 'right'
                        : connectDraft.fromSide === 'right'
                          ? 'left'
                          : connectDraft.fromSide === 'top'
                            ? 'bottom'
                            : 'top',
                      'curved',
                    ).d
                  }
                  fill="none"
                  stroke={edgePalette.sapphire}
                  strokeWidth={2}
                  strokeDasharray="5 4"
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
            {(doc?.nodes ?? []).map((node) => (
              <WhiteboardNodeCard
                key={node.id}
                node={node}
                selected={selectedNodeIds.includes(node.id)}
                focusedPulse={focusedPulseNodeId === node.id}
                autoFocusEdit={autoFocusNodeId === node.id}
                suggestions={linkSuggestions}
                onPointerDownNode={handlePointerDownNodeHeader}
                onSelectNode={(id, additive) => {
                  if (autoFocusNodeId && autoFocusNodeId !== id) {
                    setAutoFocusNodeId(null);
                  }
                  handleSelectNode(id, additive);
                }}
                onUpdateNode={handleUpdateNode}
                onSyncNodeHeight={handleSyncNodeHeight}
                onDeleteNode={(id) => handleDeleteNodes([id])}
                onStartConnect={handleStartConnect}
                onEndConnect={handleEndConnect}
                onStartResize={handleStartResize}
                onOpenEntityRef={(ref) => onOpenEntityRef(ref, { split: true })}
              />
            ))}

            {/* Freehand Strokes SVG Layer */}
            <svg className="wb-svg-layer wb-svg-strokes">
              {(doc?.strokes ?? []).map((stroke) => (
                <path
                  key={stroke.id}
                  d={pointsToSmoothSvgPath(stroke.points)}
                  fill="none"
                  stroke={stroke.color}
                  strokeWidth={stroke.width}
                  strokeOpacity={stroke.opacity}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              ))}
              {liveStroke && (
                <path
                  d={pointsToSmoothSvgPath(liveStroke.points)}
                  fill="none"
                  stroke={liveStroke.color}
                  strokeWidth={liveStroke.width}
                  strokeOpacity={liveStroke.opacity}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              )}
            </svg>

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
          </div>

          {/* Bottom-Left Minimal Shortcut Hint */}
          <div className="wb-bottom-bar">
            <span>双击建节点</span>
            <span>·</span>
            <span>Tab 生子节点</span>
            <span>·</span>
            <span>B 字段框</span>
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
                const box = e.currentTarget.getBoundingClientRect();
                const rect = viewportRef.current?.getBoundingClientRect();
                if (!rect) return;
                const rx = (e.clientX - box.left) / box.width;
                const ry = (e.clientY - box.top) / box.height;
                const targetX = minimapBounds.x + rx * minimapBounds.width;
                const targetY = minimapBounds.y + ry * minimapBounds.height;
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
                {doc.nodes.map((n) => (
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
            onRefreshExternal={() => void loadExternalResources()}
            onInsertEntity={(ref) => handleInsertEntityAt(ref)}
            onClose={() => setShowResourceDrawer(false)}
          />
        )}
      </div>
    </div>
  );
}
