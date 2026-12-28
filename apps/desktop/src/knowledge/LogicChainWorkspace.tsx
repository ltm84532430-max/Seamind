import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { isTauri } from '@tauri-apps/api/core';
import type { MapDocument } from '../library/library';
import { libraryApi } from '../library/library-api';
import type { ActiveDocument } from '../workbench/active-document';
import { enhanceKnowledgePreviewHtml } from './knowledge-markdown';
import {
  getCachedPreviewHtml,
  hashPreviewSource,
  setCachedPreviewHtml,
} from './logic-chain-preview-cache';
import {
  addConceptNodeToChain,
  addDocNodeToChain,
  addLogicEdge,
  autoLayoutLogicChain,
  clampLogicNodeHeight,
  clampLogicNodeWidth,
  collectLogicLineage,
  computeLogicEdgeCurve,
  createLogicChain,
  createLogicChainFolder,
  deleteLogicChain,
  deleteLogicChainFolder,
  duplicateLogicChain,
  exportLogicChainMarkdown,
  extractDocDigest,
  extractPreviewMarkdownSnippet,
  getLogicNodeSize,
  importDocsIntoChain,
  moveLogicChainToFolder,
  normalizeLogicDocPath,
  removeLogicEdge,
  removeLogicNode,
  renameLogicChain,
  renameLogicChainFolder,
  resetLogicNodeSize,
  setActiveLogicChain,
  setLogicChainDirection,
  setLogicChainViewport,
  togglePinLogicChain,
  updateLogicEdge,
  updateLogicNode,
  useLogicChainVault,
  type LogicDocDigest,
} from './logic-chain-store';
import {
  LOGIC_CHAIN_RELATIONS,
  LOGIC_CHAIN_TONES,
  SEAMIND_LOGIC_CHAIN_DROP_NOTE_EVENT,
  type LogicChainDropNoteDetail,
  type LogicChainEdge,
  type LogicChainMap,
  type LogicChainNode,
  type LogicChainViewport,
} from './logic-chain-types';
import {
  normalizeKnowledgeFolderPath,
  UNFILED_FOLDER,
} from './knowledge-notes';
import { LogicChainSidebar, type LogicChainDocMeta } from './LogicChainSidebar';
import { LogicChainMinimap, type MinimapNodeRect } from './LogicChainMinimap';
import { LogicChainCard } from './LogicChainCard';
import { LogicChainEdgesLayer, type NodeRect } from './LogicChainEdgesLayer';
import './logic-chain.css';

export interface LogicChainWorkspaceProps {
  active: boolean;
  rootPath: string;
  documents: MapDocument[];
  openDocuments: Record<string, ActiveDocument>;
  renderMarkdownPreview?: (markdown: string) => {
    html: string;
    source: string;
  };
  isSplitPane?: boolean;
  onOpenDocument(docPath: string): void;
  onSplitOpenDocument?(docPath: string): void;
}

interface Point2D {
  x: number;
  y: number;
}

const SIDEBAR_WIDTH_KEY = 'seamind.logic-chain.sidebar-width';
const LOD_FAR_ZOOM = 0.44;
const CULL_THRESHOLD = 24;
const CULL_OVERSCAN_PX = 360;
const SYNC_PREVIEW_BUDGET = 4;
const IDLE_PREVIEW_CHUNK = 3;

function clampZoom(zoom: number): number {
  return Math.max(0.28, Math.min(2.1, zoom));
}

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return (
    tag === 'INPUT' ||
    tag === 'TEXTAREA' ||
    tag === 'SELECT' ||
    target.isContentEditable
  );
}

function TopSvg({
  size = 13,
  children,
}: {
  size?: number;
  children: React.ReactNode;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.55"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {children}
    </svg>
  );
}

export function LogicChainWorkspace({
  active,
  rootPath,
  documents,
  openDocuments,
  renderMarkdownPreview,
  isSplitPane = false,
  onOpenDocument,
  onSplitOpenDocument,
}: LogicChainWorkspaceProps) {
  const markerId = useId().replace(/:/g, '');
  const vault = useLogicChainVault(rootPath);
  const activeChain = useMemo(
    () =>
      vault.chains.find((c) => c.id === vault.activeChainId) ?? vault.chains[0],
    [vault],
  );

  // Sidebar collapse & drag-resize state
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => isSplitPane);
  const [sidebarWidth, setSidebarWidth] = useState(() => {
    try {
      const saved = Number(localStorage.getItem(SIDEBAR_WIDTH_KEY));
      if (Number.isFinite(saved) && saved >= 180 && saved <= 340) return saved;
    } catch {
      // ignore
    }
    return 232;
  });
  const sidebarDragRef = useRef<{ startX: number; startW: number } | null>(
    null,
  );

  // Committed React viewport state (for minimap & culling) + live zero-rerender GPU ref
  const [viewport, setViewport] = useState<LogicChainViewport>(
    () => activeChain.viewport,
  );
  const liveViewportRef = useRef<LogicChainViewport>(activeChain.viewport);
  const [stageSize, setStageSize] = useState({ width: 800, height: 600 });
  const [minimapOpen, setMinimapOpen] = useState(true);

  const viewportRef = useRef<HTMLDivElement | null>(null);
  const worldRef = useRef<HTMLDivElement | null>(null);
  const zoomTextRef = useRef<HTMLButtonElement | null>(null);
  const pickerRef = useRef<HTMLDivElement | null>(null);

  const cameraRafRef = useRef<number | null>(null);
  const wheelSettleTimerRef = useRef<number | null>(null);
  const viewportSaveTimerRef = useRef<number | null>(null);

  // Direct GPU DOM camera transform — runs inside rAF with ZERO React re-renders
  const applyCameraDom = useCallback((v: LogicChainViewport) => {
    const worldEl = worldRef.current;
    if (worldEl) {
      worldEl.style.transform = `translate3d(${v.x.toFixed(1)}px, ${v.y.toFixed(1)}px, 0) scale(${v.zoom})`;
      worldEl.classList.toggle('is-lod-far', v.zoom < LOD_FAR_ZOOM);
    }
    const vpEl = viewportRef.current;
    if (vpEl) {
      const gs = Math.max(14, 24 * v.zoom);
      vpEl.style.backgroundSize = `${gs}px ${gs}px`;
      vpEl.style.backgroundPosition = `${v.x % gs}px ${v.y % gs}px`;
    }
    if (zoomTextRef.current) {
      zoomTextRef.current.textContent = `${Math.round(v.zoom * 100)}%`;
    }
  }, []);

  const scheduleCameraDom = useCallback(() => {
    if (cameraRafRef.current !== null) return;
    cameraRafRef.current = window.requestAnimationFrame(() => {
      cameraRafRef.current = null;
      applyCameraDom(liveViewportRef.current);
    });
  }, [applyCameraDom]);

  const scheduleViewportPersist = useCallback(
    (chainId: string, next: LogicChainViewport) => {
      if (viewportSaveTimerRef.current !== null) {
        window.clearTimeout(viewportSaveTimerRef.current);
      }
      viewportSaveTimerRef.current = window.setTimeout(() => {
        viewportSaveTimerRef.current = null;
        setLogicChainViewport(rootPath, chainId, next);
      }, 320);
    },
    [rootPath],
  );

  // Sync camera immediately when switching active chain
  const lastChainIdRef = useRef(activeChain.id);
  useEffect(() => {
    if (lastChainIdRef.current !== activeChain.id) {
      lastChainIdRef.current = activeChain.id;
      liveViewportRef.current = activeChain.viewport;
      setViewport(activeChain.viewport);
      applyCameraDom(activeChain.viewport);
      setSelectedNodeId(null);
      setSelectedEdgeId(null);
      setHoveredNodeId(null);
    }
  }, [activeChain.id, activeChain.viewport, applyCameraDom]);

  // Apply initial DOM transform once refs mount
  useEffect(() => {
    applyCameraDom(liveViewportRef.current);
  }, [applyCameraDom]);

  // Selection, hover & popover UI state
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerQuery, setPickerQuery] = useState('');
  const [pickerFolder, setPickerFolder] = useState<string>('ALL');
  const [chainFromSelected, setChainFromSelected] = useState(true);
  const [toastText, setToastText] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  // Optimistic drag position, optimistic resize & live wiring (all rAF-coalesced!)
  const [dragPreview, setDragPreview] = useState<{
    nodeId: string;
    x: number;
    y: number;
  } | null>(null);
  const [resizePreview, setResizePreview] = useState<{
    nodeId: string;
    width: number;
    height: number;
  } | null>(null);
  const [connectDraft, setConnectDraft] = useState<{
    fromId: string;
    cursor: Point2D;
    hoverTargetId: string | null;
  } | null>(null);
  const [isPanning, setIsPanning] = useState(false);

  const gestureRafRef = useRef<number | null>(null);
  const pendingDragRef = useRef<{
    nodeId: string;
    x: number;
    y: number;
  } | null>(null);
  const pendingResizeRef = useRef<{
    nodeId: string;
    width: number;
    height: number;
  } | null>(null);
  const pendingConnectRef = useRef<{
    fromId: string;
    cursor: Point2D;
    hoverTargetId: string | null;
  } | null>(null);

  const gestureRef = useRef<
    | {
        kind: 'pan';
        startClient: Point2D;
        startViewport: LogicChainViewport;
      }
    | {
        kind: 'drag-node';
        nodeId: string;
        startWorld: Point2D;
        startNode: Point2D;
        moved: boolean;
      }
    | {
        kind: 'resize-node';
        nodeId: string;
        axes: 'e' | 's' | 'se';
        startWorld: Point2D;
        startWidth: number;
        startHeight: number;
      }
    | {
        kind: 'connect';
        fromId: string;
      }
    | null
  >(null);

  // Track canvas viewport container dimensions for minimap & culling
  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const update = () => {
      setStageSize({ width: el.clientWidth, height: el.clientHeight });
    };
    update();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const flashToast = useCallback((message: string) => {
    setToastText(message);
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      toastTimerRef.current = null;
      setToastText(null);
    }, 2200);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
      if (viewportSaveTimerRef.current !== null) {
        window.clearTimeout(viewportSaveTimerRef.current);
      }
      if (wheelSettleTimerRef.current !== null) {
        window.clearTimeout(wheelSettleTimerRef.current);
      }
      if (cameraRafRef.current !== null) {
        window.cancelAnimationFrame(cameraRafRef.current);
      }
      if (gestureRafRef.current !== null) {
        window.cancelAnimationFrame(gestureRafRef.current);
      }
    };
  }, []);

  // Close add-note popover on outside click / Escape
  useEffect(() => {
    if (!pickerOpen) return;
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (pickerRef.current && target && !pickerRef.current.contains(target)) {
        setPickerOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPickerOpen(false);
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [pickerOpen]);

  // Fast doc lookup by normalized path
  const docByPath = useMemo(() => {
    const map = new Map<string, MapDocument>();
    for (const d of documents) {
      if (d.kind === 'mindmap') continue;
      map.set(normalizeLogicDocPath(d.relativePath), d);
    }
    return map;
  }, [documents]);

  const docMetaByPath = useMemo(() => {
    const map = new Map<string, LogicChainDocMeta>();
    for (const [normPath, doc] of docByPath.entries()) {
      map.set(normPath, {
        title: doc.title,
        folder: normalizeKnowledgeFolderPath(doc.category) || UNFILED_FOLDER,
        updatedAt: doc.updatedAt,
      });
    }
    return map;
  }, [docByPath]);

  const liveTitleByPath = useMemo(() => {
    const map = new Map<string, string>();
    for (const [normPath, meta] of docMetaByPath.entries()) {
      map.set(normPath, meta.title);
    }
    return map;
  }, [docMetaByPath]);

  const markdownDocs = useMemo(
    () => documents.filter((d) => d.kind !== 'mindmap'),
    [documents],
  );

  const folderSummaries = useMemo(() => {
    const counts = new Map<string, MapDocument[]>();
    for (const doc of markdownDocs) {
      const folder =
        normalizeKnowledgeFolderPath(doc.category) || UNFILED_FOLDER;
      const list = counts.get(folder);
      if (list) list.push(doc);
      else counts.set(folder, [doc]);
    }
    return Array.from(counts.entries())
      .map(([folder, docs]) => ({
        folder,
        docs: [...docs].sort((a, b) => a.title.localeCompare(b.title, 'zh-CN')),
      }))
      .sort((a, b) => b.docs.length - a.docs.length);
  }, [markdownDocs]);

  // Lazy load markdown sources for unopened docs in the active chain
  const [fetchedSources, setFetchedSources] = useState<Record<string, string>>(
    {},
  );
  const fetchedPathsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    fetchedPathsRef.current.clear();
    setFetchedSources({});
  }, [rootPath]);

  const activeDocPathsKey = useMemo(
    () =>
      activeChain.nodes
        .filter((n) => n.kind === 'doc' && n.docPath)
        .map((n) => n.docPath!)
        .sort()
        .join('|'),
    [activeChain.nodes],
  );

  useEffect(() => {
    if (!active || !rootPath || !isTauri()) return;
    const needed: { normPath: string; relPath: string }[] = [];
    for (const node of activeChain.nodes) {
      if (node.kind !== 'doc' || !node.docPath) continue;
      const doc = docByPath.get(node.docPath);
      const liveOpen =
        openDocuments[node.docPath] ??
        (doc ? openDocuments[doc.relativePath] : undefined);
      if (liveOpen?.source) continue;
      if (fetchedPathsRef.current.has(node.docPath)) continue;
      const relPath = doc?.relativePath ?? node.docPath;
      needed.push({ normPath: node.docPath, relPath });
      fetchedPathsRef.current.add(node.docPath);
    }
    if (needed.length === 0) return;

    let cancelled = false;
    let settled = false;
    void libraryApi
      .readGraphMarkdown({
        rootPath,
        relativePaths: needed.map((n) => n.relPath),
      })
      .then((res) => {
        if (cancelled) {
          for (const item of needed) {
            fetchedPathsRef.current.delete(item.normPath);
          }
          return;
        }
        settled = true;
        if (!res) return;
        setFetchedSources((prev) => {
          const next = { ...prev };
          for (const [rawPath, md] of Object.entries(res)) {
            next[normalizeLogicDocPath(rawPath)] = md;
          }
          return next;
        });
      })
      .catch(() => {
        for (const item of needed) {
          fetchedPathsRef.current.delete(item.normPath);
        }
      });
    return () => {
      cancelled = true;
      if (!settled) {
        for (const item of needed) {
          fetchedPathsRef.current.delete(item.normPath);
        }
      }
    };
  }, [
    active,
    activeChain.nodes,
    activeDocPathsKey,
    docByPath,
    openDocuments,
    rootPath,
  ]);

  // Raw Markdown source per active doc path
  const sourceByPath = useMemo(() => {
    const map = new Map<string, string>();
    for (const node of activeChain.nodes) {
      if (node.kind !== 'doc' || !node.docPath) continue;
      const doc = docByPath.get(node.docPath);
      const liveOpen =
        openDocuments[node.docPath] ??
        (doc ? openDocuments[doc.relativePath] : undefined);
      const source = liveOpen?.source ?? fetchedSources[node.docPath];
      if (source !== undefined) {
        map.set(node.docPath, source);
      }
    }
    return map;
  }, [activeChain.nodes, docByPath, fetchedSources, openDocuments]);

  // Summary digest per active doc path
  const digestByPath = useMemo(() => {
    const map = new Map<string, LogicDocDigest>();
    for (const [path, source] of sourceByPath.entries()) {
      map.set(path, extractDocDigest(source));
    }
    return map;
  }, [sourceByPath]);

  // Bounded cross-chain LRU + chunked idle progressive Markdown/KaTeX rendering!
  const [previewTick, setPreviewTick] = useState(0);

  const previewRenderState = useMemo(() => {
    const htmlMap = new Map<string, string>();
    const pendingJobs: Array<{
      cacheKey: string;
      sig: string;
      snippet: string;
    }> = [];
    if (!renderMarkdownPreview) return { htmlMap, pendingJobs };

    let syncRendered = 0;
    for (const node of activeChain.nodes) {
      if (node.kind !== 'doc' || !node.docPath) continue;
      const raw = sourceByPath.get(node.docPath);
      if (!raw) continue;
      const cacheKey = `${rootPath}::doc::${node.docPath}`;
      const sig = hashPreviewSource(raw);
      const hit = getCachedPreviewHtml(cacheKey, sig);
      if (hit !== undefined) {
        htmlMap.set(node.docPath, hit);
        continue;
      }
      const snippet = extractPreviewMarkdownSnippet(raw, 3400);
      if (!snippet) continue;
      if (syncRendered < SYNC_PREVIEW_BUDGET) {
        syncRendered += 1;
        try {
          const rendered = renderMarkdownPreview(snippet);
          const enhanced = enhanceKnowledgePreviewHtml(
            rendered.html,
            documents,
          );
          setCachedPreviewHtml(cacheKey, sig, enhanced);
          htmlMap.set(node.docPath, enhanced);
        } catch {
          // graceful digest fallback
        }
      } else {
        pendingJobs.push({ cacheKey, sig, snippet });
      }
    }
    return { htmlMap, pendingJobs };
    // previewTick triggers re-read from LRU cache after idle chunks complete
  }, [
    activeChain.density,
    activeChain.nodes,
    documents,
    previewTick,
    renderMarkdownPreview,
    rootPath,
    sourceByPath,
  ]);

  // Progressively render remaining uncached cards during idle frames without blocking UI
  useEffect(() => {
    const jobs = previewRenderState.pendingJobs;
    if (!active || !renderMarkdownPreview || jobs.length === 0) return;
    let cancelled = false;
    let handle = 0;
    const useIdle = typeof window.requestIdleCallback === 'function';

    const runChunk = () => {
      if (cancelled) return;
      let built = 0;
      for (const job of jobs) {
        if (built >= IDLE_PREVIEW_CHUNK) break;
        if (getCachedPreviewHtml(job.cacheKey, job.sig) !== undefined) continue;
        try {
          const rendered = renderMarkdownPreview(job.snippet);
          const enhanced = enhanceKnowledgePreviewHtml(
            rendered.html,
            documents,
          );
          setCachedPreviewHtml(job.cacheKey, job.sig, enhanced);
          built += 1;
        } catch {
          // ignore
        }
      }
      if (!cancelled && built > 0) {
        setPreviewTick((t) => t + 1);
      }
    };

    if (useIdle) {
      handle = window.requestIdleCallback(runChunk, { timeout: 140 });
    } else {
      handle = window.setTimeout(runChunk, 16);
    }
    return () => {
      cancelled = true;
      if (useIdle && typeof window.cancelIdleCallback === 'function') {
        window.cancelIdleCallback(handle);
      } else {
        window.clearTimeout(handle);
      }
    };
  }, [
    active,
    documents,
    previewRenderState.pendingJobs,
    renderMarkdownPreview,
  ]);

  // Cached HTML for concept-card takeaway when in preview mode
  const conceptHtmlById = useMemo(() => {
    const map = new Map<string, string>();
    if (!renderMarkdownPreview) return map;
    for (const node of activeChain.nodes) {
      if (node.kind !== 'concept' || !node.takeaway?.trim()) continue;
      const cacheKey = `${rootPath}::concept::${node.id}`;
      const sig = hashPreviewSource(node.takeaway);
      const hit = getCachedPreviewHtml(cacheKey, sig);
      if (hit !== undefined) {
        map.set(node.id, hit);
        continue;
      }
      try {
        const rendered = renderMarkdownPreview(node.takeaway);
        const enhanced = enhanceKnowledgePreviewHtml(rendered.html, documents);
        setCachedPreviewHtml(cacheKey, sig, enhanced);
        map.set(node.id, enhanced);
      } catch {
        // fallback to plain text
      }
    }
    return map;
  }, [
    activeChain.density,
    activeChain.nodes,
    documents,
    renderMarkdownPreview,
    rootPath,
  ]);

  // Per-node live geometry (position + live drag + live resize)
  const nodeRectMap = useMemo(() => {
    const map = new Map<string, NodeRect>();
    for (const node of activeChain.nodes) {
      const baseSize = getLogicNodeSize(
        { ...node, viewMode: 'preview' },
        'preview',
      );
      const x =
        dragPreview && dragPreview.nodeId === node.id ? dragPreview.x : node.x;
      const y =
        dragPreview && dragPreview.nodeId === node.id ? dragPreview.y : node.y;
      const width =
        resizePreview && resizePreview.nodeId === node.id
          ? resizePreview.width
          : baseSize.width;
      const height =
        resizePreview && resizePreview.nodeId === node.id
          ? resizePreview.height
          : baseSize.height;
      map.set(node.id, { x, y, width, height });
    }
    return map;
  }, [activeChain.nodes, dragPreview, resizePreview]);

  const nodeById = useMemo(
    () => new Map(activeChain.nodes.map((n) => [n.id, n])),
    [activeChain.nodes],
  );

  // Viewport culling bounds (active when chain has > CULL_THRESHOLD nodes)
  const cullBounds = useMemo(() => {
    if (activeChain.nodes.length <= CULL_THRESHOLD) return null;
    const pad = CULL_OVERSCAN_PX / viewport.zoom;
    const left = -viewport.x / viewport.zoom - pad;
    const top = -viewport.y / viewport.zoom - pad;
    const right = left + stageSize.width / viewport.zoom + pad * 2;
    const bottom = top + stageSize.height / viewport.zoom + pad * 2;
    return { left, top, right, bottom };
  }, [
    activeChain.nodes.length,
    stageSize.height,
    stageSize.width,
    viewport.x,
    viewport.y,
    viewport.zoom,
  ]);

  const clientToWorld = useCallback(
    (clientX: number, clientY: number): Point2D => {
      const rect = viewportRef.current?.getBoundingClientRect();
      if (!rect) return { x: 0, y: 0 };
      const v = liveViewportRef.current;
      return {
        x: (clientX - rect.left - v.x) / v.zoom,
        y: (clientY - rect.top - v.y) / v.zoom,
      };
    },
    [],
  );

  const commitViewportImmediate = useCallback(
    (next: LogicChainViewport) => {
      liveViewportRef.current = next;
      applyCameraDom(next);
      setViewport(next);
      scheduleViewportPersist(activeChain.id, next);
    },
    [activeChain.id, applyCameraDom, scheduleViewportPersist],
  );

  const fitView = useCallback(
    (nodesOverride?: readonly LogicChainNode[]) => {
      const rect = viewportRef.current?.getBoundingClientRect();
      const nodes = nodesOverride ?? activeChain.nodes;
      if (!rect || rect.width < 40 || rect.height < 40) return;
      if (nodes.length === 0) {
        commitViewportImmediate({ x: 40, y: 20, zoom: 1 });
        return;
      }
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (const n of nodes) {
        const sz = getLogicNodeSize({ ...n, viewMode: 'preview' }, 'preview');
        if (n.x < minX) minX = n.x;
        if (n.y < minY) minY = n.y;
        if (n.x + sz.width > maxX) maxX = n.x + sz.width;
        if (n.y + sz.height > maxY) maxY = n.y + sz.height;
      }
      const pad = 68;
      const contentW = Math.max(140, maxX - minX);
      const contentH = Math.max(90, maxY - minY);
      const scaleX = (rect.width - pad * 2) / contentW;
      const scaleY = (rect.height - pad * 2) / contentH;
      const zoom = clampZoom(Math.min(1.05, Math.min(scaleX, scaleY)));
      commitViewportImmediate({
        x: Math.round((rect.width - contentW * zoom) / 2 - minX * zoom),
        y: Math.round((rect.height - contentH * zoom) / 2 - minY * zoom),
        zoom,
      });
    },
    [activeChain.density, activeChain.nodes, commitViewportImmediate],
  );

  const panToWorldPoint = useCallback(
    (worldX: number, worldY: number, zoomOverride?: number) => {
      const rect = viewportRef.current?.getBoundingClientRect();
      if (!rect) return;
      const prev = liveViewportRef.current;
      const zoom = zoomOverride ?? prev.zoom;
      commitViewportImmediate({
        x: Math.round(rect.width / 2 - worldX * zoom),
        y: Math.round(rect.height / 2 - worldY * zoom),
        zoom,
      });
    },
    [commitViewportImmediate],
  );

  const handleFocusNodeFromSidebar = useCallback(
    (chainId: string, nodeId: string) => {
      if (chainId !== activeChain.id) {
        setActiveLogicChain(rootPath, chainId);
      }
      const targetChain =
        vault.chains.find((c) => c.id === chainId) ?? activeChain;
      const node = targetChain.nodes.find((n) => n.id === nodeId);
      setSelectedNodeId(nodeId);
      setSelectedEdgeId(null);
      if (node) {
        const sz = getLogicNodeSize(
          { ...node, viewMode: 'preview' },
          'preview',
        );
        window.requestAnimationFrame(() => {
          panToWorldPoint(node.x + sz.width / 2, node.y + sz.height / 2);
        });
      }
    },
    [activeChain, panToWorldPoint, rootPath, vault.chains],
  );

  // Listen for main sidebar note drop events
  useEffect(() => {
    if (!active) return;
    const onDropNote = (event: Event) => {
      const detail = (event as CustomEvent<LogicChainDropNoteDetail>).detail;
      if (!detail?.relativePath) return;
      const rect = viewportRef.current?.getBoundingClientRect();
      if (!rect) return;
      if (
        detail.clientX < rect.left ||
        detail.clientX > rect.right ||
        detail.clientY < rect.top ||
        detail.clientY > rect.bottom
      ) {
        return;
      }
      const world = clientToWorld(detail.clientX, detail.clientY);
      const defaultSz = getLogicNodeSize(
        { kind: 'doc', viewMode: 'preview' },
        'preview',
      );
      const res = addDocNodeToChain(rootPath, activeChain.id, {
        docPath: detail.relativePath,
        title: detail.title,
        x: world.x - defaultSz.width / 2,
        y: world.y - defaultSz.height / 2,
      });
      setSelectedNodeId(res.node.id);
      setSelectedEdgeId(null);
      flashToast(
        res.alreadyExisted
          ? `「${detail.title}」已在此逻辑导图中，已为你选中`
          : `已加入「${detail.title}」（纯逻辑传导，不影响正文反链）`,
      );
    };
    window.addEventListener(SEAMIND_LOGIC_CHAIN_DROP_NOTE_EVENT, onDropNote);
    return () =>
      window.removeEventListener(
        SEAMIND_LOGIC_CHAIN_DROP_NOTE_EVENT,
        onDropNote,
      );
  }, [
    active,
    activeChain.density,
    activeChain.id,
    clientToWorld,
    flashToast,
    rootPath,
  ]);

  // Zero-rerender GPU wheel zoom around cursor (allows scrolling inside selected preview card)
  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (e.target instanceof Element) {
        if (
          e.target.closest('.lc-inspector-bar, .lc-empty-card, .lc-minimap')
        ) {
          return;
        }
        const scrollThumb = e.target.closest<HTMLElement>(
          '.lc-node-card.is-selected .lc-doc-thumb-scroll',
        );
        if (
          scrollThumb &&
          scrollThumb.scrollHeight > scrollThumb.clientHeight + 2 &&
          !e.ctrlKey &&
          !e.metaKey
        ) {
          return;
        }
      }
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      const mx = e.clientX - rect.left;
      const my = e.clientY - rect.top;
      const prev = liveViewportRef.current;
      const factor = e.deltaY < 0 ? 1.09 : 0.91;
      const nextZoom = clampZoom(prev.zoom * factor);
      const ratio = nextZoom / prev.zoom;
      liveViewportRef.current = {
        x: mx - (mx - prev.x) * ratio,
        y: my - (my - prev.y) * ratio,
        zoom: nextZoom,
      };
      el.classList.add('is-interacting');
      scheduleCameraDom();

      if (wheelSettleTimerRef.current !== null) {
        window.clearTimeout(wheelSettleTimerRef.current);
      }
      wheelSettleTimerRef.current = window.setTimeout(() => {
        wheelSettleTimerRef.current = null;
        el.classList.remove('is-interacting');
        const settled = liveViewportRef.current;
        setViewport(settled);
        scheduleViewportPersist(activeChain.id, settled);
      }, 120);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [activeChain.id, scheduleCameraDom, scheduleViewportPersist]);

  // Keyboard Delete / Escape
  useEffect(() => {
    if (!active) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (isEditableElement(e.target)) return;
      if (e.key === 'Escape') {
        setSelectedNodeId(null);
        setSelectedEdgeId(null);
        return;
      }
      if (e.key === 'Delete' || e.key === 'Backspace') {
        if (selectedEdgeId) {
          e.preventDefault();
          removeLogicEdge(rootPath, activeChain.id, selectedEdgeId);
          setSelectedEdgeId(null);
        } else if (selectedNodeId) {
          e.preventDefault();
          removeLogicNode(rootPath, activeChain.id, selectedNodeId);
          setSelectedNodeId(null);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [active, activeChain.id, rootPath, selectedEdgeId, selectedNodeId]);

  // Lineage spotlight calculation
  const focusNodeId = hoveredNodeId ?? selectedNodeId;
  const lineage = useMemo(
    () => (focusNodeId ? collectLogicLineage(activeChain, focusNodeId) : null),
    [activeChain, focusNodeId],
  );

  const selectedNode: LogicChainNode | null = useMemo(
    () => (selectedNodeId ? (nodeById.get(selectedNodeId) ?? null) : null),
    [nodeById, selectedNodeId],
  );
  const selectedEdge: LogicChainEdge | null = useMemo(
    () => activeChain.edges.find((e) => e.id === selectedEdgeId) ?? null,
    [activeChain.edges, selectedEdgeId],
  );

  const findNodeAtWorld = useCallback(
    (pt: Point2D, excludeId?: string): LogicChainNode | null => {
      for (let i = activeChain.nodes.length - 1; i >= 0; i -= 1) {
        const n = activeChain.nodes[i];
        if (n.id === excludeId) continue;
        const r = nodeRectMap.get(n.id);
        if (!r) continue;
        if (
          pt.x >= r.x - 14 &&
          pt.x <= r.x + r.width + 14 &&
          pt.y >= r.y - 14 &&
          pt.y <= r.y + r.height + 14
        ) {
          return n;
        }
      }
      return null;
    },
    [activeChain.nodes, nodeRectMap],
  );

  // Flush rAF-coalesced drag/resize/connect updates once per display frame
  const scheduleGestureFlush = useCallback(() => {
    if (gestureRafRef.current !== null) return;
    gestureRafRef.current = window.requestAnimationFrame(() => {
      gestureRafRef.current = null;
      if (pendingDragRef.current) {
        setDragPreview(pendingDragRef.current);
        pendingDragRef.current = null;
      }
      if (pendingResizeRef.current) {
        setResizePreview(pendingResizeRef.current);
        pendingResizeRef.current = null;
      }
      if (pendingConnectRef.current) {
        setConnectDraft(pendingConnectRef.current);
        pendingConnectRef.current = null;
      }
    });
  }, []);

  // Canvas pointer handlers (Zero-rerender pan!)
  const handleViewportPointerDown = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      if (e.button !== 0 && e.button !== 1) return;
      setSelectedNodeId(null);
      setSelectedEdgeId(null);
      gestureRef.current = {
        kind: 'pan',
        startClient: { x: e.clientX, y: e.clientY },
        startViewport: { ...liveViewportRef.current },
      };
      setIsPanning(true);
      e.currentTarget.classList.add('is-interacting');
      e.currentTarget.setPointerCapture(e.pointerId);
    },
    [],
  );

  const handleViewportPointerMove = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      const g = gestureRef.current;
      if (!g) return;

      if (g.kind === 'pan') {
        const dx = e.clientX - g.startClient.x;
        const dy = e.clientY - g.startClient.y;
        liveViewportRef.current = {
          ...g.startViewport,
          x: g.startViewport.x + dx,
          y: g.startViewport.y + dy,
        };
        scheduleCameraDom();
        return;
      }

      const world = clientToWorld(e.clientX, e.clientY);

      if (g.kind === 'drag-node') {
        const dx = world.x - g.startWorld.x;
        const dy = world.y - g.startWorld.y;
        if (!g.moved && Math.hypot(dx, dy) > 3) {
          g.moved = true;
        }
        if (g.moved) {
          pendingDragRef.current = {
            nodeId: g.nodeId,
            x: Math.round(g.startNode.x + dx),
            y: Math.round(g.startNode.y + dy),
          };
          scheduleGestureFlush();
        }
        return;
      }

      if (g.kind === 'resize-node') {
        const dx = world.x - g.startWorld.x;
        const dy = world.y - g.startWorld.y;
        const width =
          g.axes === 'e' || g.axes === 'se'
            ? clampLogicNodeWidth(g.startWidth + dx)
            : g.startWidth;
        const height =
          g.axes === 's' || g.axes === 'se'
            ? clampLogicNodeHeight(g.startHeight + dy)
            : g.startHeight;
        pendingResizeRef.current = { nodeId: g.nodeId, width, height };
        scheduleGestureFlush();
        return;
      }

      if (g.kind === 'connect') {
        const hit = findNodeAtWorld(world, g.fromId);
        pendingConnectRef.current = {
          fromId: g.fromId,
          cursor: world,
          hoverTargetId: hit?.id ?? null,
        };
        scheduleGestureFlush();
      }
    },
    [clientToWorld, findNodeAtWorld, scheduleCameraDom, scheduleGestureFlush],
  );

  const handleViewportPointerUp = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      const g = gestureRef.current;
      if (!g) return;
      gestureRef.current = null;
      if (gestureRafRef.current !== null) {
        window.cancelAnimationFrame(gestureRafRef.current);
        gestureRafRef.current = null;
      }
      e.currentTarget.classList.remove('is-interacting');
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }

      if (g.kind === 'pan') {
        setIsPanning(false);
        const finalV = liveViewportRef.current;
        setViewport(finalV);
        scheduleViewportPersist(activeChain.id, finalV);
        return;
      }

      if (g.kind === 'drag-node') {
        const finalDrag = pendingDragRef.current ?? dragPreview;
        pendingDragRef.current = null;
        if (g.moved && finalDrag && finalDrag.nodeId === g.nodeId) {
          updateLogicNode(rootPath, activeChain.id, g.nodeId, {
            x: finalDrag.x,
            y: finalDrag.y,
          });
        }
        setDragPreview(null);
        return;
      }

      if (g.kind === 'resize-node') {
        const finalResize = pendingResizeRef.current ?? resizePreview;
        pendingResizeRef.current = null;
        if (finalResize && finalResize.nodeId === g.nodeId) {
          updateLogicNode(rootPath, activeChain.id, g.nodeId, {
            width: finalResize.width,
            height: finalResize.height,
          });
        }
        setResizePreview(null);
        return;
      }

      if (g.kind === 'connect') {
        pendingConnectRef.current = null;
        const world = clientToWorld(e.clientX, e.clientY);
        const hit = findNodeAtWorld(world, g.fromId);
        setConnectDraft(null);
        if (hit) {
          const res = addLogicEdge(rootPath, activeChain.id, g.fromId, hit.id);
          if (!res.ok) {
            flashToast(res.reason);
          } else if (res.edge) {
            setSelectedEdgeId(res.edge.id);
            setSelectedNodeId(null);
          }
        }
      }
    },
    [
      activeChain.id,
      clientToWorld,
      dragPreview,
      findNodeAtWorld,
      flashToast,
      resizePreview,
      rootPath,
      scheduleViewportPersist,
    ],
  );

  // Stable card callbacks (preserve React.memo on all N cards!)
  const handlePointerDownCard = useCallback(
    (e: ReactPointerEvent<HTMLElement>, nodeId: string) => {
      if (e.button !== 0) return;
      if (
        e.target instanceof Element &&
        e.target.closest('a, button, input, .lc-resize-handle')
      ) {
        return;
      }
      const node = nodeById.get(nodeId);
      if (!node) return;
      e.stopPropagation();
      setSelectedNodeId(node.id);
      setSelectedEdgeId(null);
      const world = clientToWorld(e.clientX, e.clientY);
      gestureRef.current = {
        kind: 'drag-node',
        nodeId: node.id,
        startWorld: world,
        startNode: { x: node.x, y: node.y },
        moved: false,
      };
      viewportRef.current?.setPointerCapture(e.pointerId);
    },
    [clientToWorld, nodeById],
  );

  const handleStartResize = useCallback(
    (
      e: ReactPointerEvent<HTMLDivElement>,
      nodeId: string,
      axes: 'e' | 's' | 'se',
    ) => {
      if (e.button !== 0) return;
      const node = nodeById.get(nodeId);
      if (!node) return;
      e.stopPropagation();
      setSelectedNodeId(node.id);
      setSelectedEdgeId(null);
      const rect = nodeRectMap.get(node.id) ?? {
        x: node.x,
        y: node.y,
        ...getLogicNodeSize({ ...node, viewMode: 'preview' }, 'preview'),
      };
      const world = clientToWorld(e.clientX, e.clientY);
      gestureRef.current = {
        kind: 'resize-node',
        nodeId: node.id,
        axes,
        startWorld: world,
        startWidth: rect.width,
        startHeight: rect.height,
      };
      setResizePreview({
        nodeId: node.id,
        width: rect.width,
        height: rect.height,
      });
      viewportRef.current?.setPointerCapture(e.pointerId);
    },
    [activeChain.density, clientToWorld, nodeById, nodeRectMap],
  );

  const handleStartConnect = useCallback(
    (e: ReactPointerEvent<HTMLButtonElement>, nodeId: string) => {
      if (e.button !== 0) return;
      e.stopPropagation();
      const world = clientToWorld(e.clientX, e.clientY);
      gestureRef.current = { kind: 'connect', fromId: nodeId };
      setConnectDraft({
        fromId: nodeId,
        cursor: world,
        hoverTargetId: null,
      });
      viewportRef.current?.setPointerCapture(e.pointerId);
    },
    [clientToWorld],
  );

  const handleHoverEnter = useCallback((nodeId: string) => {
    setHoveredNodeId(nodeId);
  }, []);

  const handleHoverLeave = useCallback((nodeId: string) => {
    setHoveredNodeId((cur) => (cur === nodeId ? null : cur));
  }, []);

  const handleResetCardSize = useCallback(
    (nodeId: string) => {
      resetLogicNodeSize(rootPath, activeChain.id, nodeId);
      flashToast('已还原卡片默认尺寸');
    },
    [activeChain.id, flashToast, rootPath],
  );

  const handleSelectEdge = useCallback((edgeId: string) => {
    setSelectedEdgeId(edgeId);
    setSelectedNodeId(null);
  }, []);

  // Stable sidebar callbacks (preserve React.memo on LogicChainSidebar!)
  const handleToggleSidebarCollapse = useCallback(
    () => setSidebarCollapsed((v) => !v),
    [],
  );
  const handleSelectChain = useCallback(
    (chainId: string) => setActiveLogicChain(rootPath, chainId),
    [rootPath],
  );
  const handleOpenNodeDocFromSidebar = useCallback(
    (docPath: string) => {
      const live = docByPath.get(docPath);
      onOpenDocument(live?.relativePath ?? docPath);
    },
    [docByPath, onOpenDocument],
  );
  const handleCreateChain = useCallback(
    (title: string, folderId?: string) => {
      createLogicChain(rootPath, title, activeChain.direction, folderId);
      flashToast(`已新建传导链「${title}」`);
    },
    [activeChain.direction, flashToast, rootPath],
  );
  const handleRenameChain = useCallback(
    (chainId: string, title: string) =>
      renameLogicChain(rootPath, chainId, title),
    [rootPath],
  );
  const handleDuplicateChain = useCallback(
    (chainId: string) => {
      const copy = duplicateLogicChain(rootPath, chainId);
      if (copy) flashToast(`已复制为「${copy.title}」`);
    },
    [flashToast, rootPath],
  );
  const handleTogglePinChain = useCallback(
    (chainId: string) => togglePinLogicChain(rootPath, chainId),
    [rootPath],
  );
  const handleDeleteChain = useCallback(
    (chainId: string) => deleteLogicChain(rootPath, chainId),
    [rootPath],
  );
  const handleMoveChainToFolder = useCallback(
    (chainId: string, folderId?: string) => {
      moveLogicChainToFolder(rootPath, chainId, folderId);
      flashToast(folderId ? '已移入分组' : '已移回根目录');
    },
    [flashToast, rootPath],
  );
  const handleCreateFolder = useCallback(
    (name: string) => {
      createLogicChainFolder(rootPath, name);
      flashToast(`已新建分组「${name}」`);
    },
    [flashToast, rootPath],
  );
  const handleRenameFolder = useCallback(
    (folderId: string, name: string) =>
      renameLogicChainFolder(rootPath, folderId, name),
    [rootPath],
  );
  const handleDeleteFolder = useCallback(
    (folderId: string) => {
      deleteLogicChainFolder(rootPath, folderId);
      flashToast('已删除分组，传导链已保留在根目录');
    },
    [flashToast, rootPath],
  );
  const handleExportChainMarkdown = useCallback(
    (chain: LogicChainMap) => {
      const md = exportLogicChainMarkdown(chain, liveTitleByPath);
      void navigator.clipboard
        ?.writeText(md)
        .then(() => flashToast(`已复制「${chain.title}」Markdown 逻辑大纲`))
        .catch(() => flashToast('复制失败，请检查剪贴板权限'));
    },
    [flashToast, liveTitleByPath],
  );

  // Filtered docs in "+ 添加笔记" picker
  const existingDocPaths = useMemo(
    () =>
      new Set(
        activeChain.nodes
          .filter((n) => n.kind === 'doc' && n.docPath)
          .map((n) => n.docPath!),
      ),
    [activeChain.nodes],
  );

  const filteredPickerDocs = useMemo(() => {
    const q = pickerQuery.trim().toLocaleLowerCase();
    return markdownDocs.filter((doc) => {
      const folder =
        normalizeKnowledgeFolderPath(doc.category) || UNFILED_FOLDER;
      if (pickerFolder !== 'ALL' && folder !== pickerFolder) return false;
      if (!q) return true;
      return (
        doc.title.toLocaleLowerCase().includes(q) ||
        doc.relativePath.toLocaleLowerCase().includes(q) ||
        folder.toLocaleLowerCase().includes(q)
      );
    });
  }, [markdownDocs, pickerFolder, pickerQuery]);

  const handlePickDocument = useCallback(
    (doc: MapDocument) => {
      const res = addDocNodeToChain(rootPath, activeChain.id, {
        docPath: doc.relativePath,
        title: doc.title,
        connectFromId:
          chainFromSelected && selectedNodeId ? selectedNodeId : undefined,
      });
      setSelectedNodeId(res.node.id);
      setSelectedEdgeId(null);
      if (res.alreadyExisted) {
        flashToast(`「${doc.title}」已在当前传导链中`);
      }
    },
    [activeChain.id, chainFromSelected, flashToast, rootPath, selectedNodeId],
  );

  const handleImportFolder = useCallback(
    (folder: string, docs: readonly MapDocument[]) => {
      const added = importDocsIntoChain(
        rootPath,
        activeChain.id,
        docs.map((d) => ({ docPath: d.relativePath, title: d.title })),
        true,
      );
      setPickerOpen(false);
      if (added > 0) {
        flashToast(`已从「${folder}」导入 ${added} 篇笔记并排好传导链`);
        window.requestAnimationFrame(() => fitView());
      } else {
        flashToast(`「${folder}」中的笔记已全部在当前传导链中`);
      }
    },
    [activeChain.id, fitView, flashToast, rootPath],
  );

  const handleAutoLayout = useCallback(() => {
    autoLayoutLogicChain(rootPath, activeChain.id);
    window.requestAnimationFrame(() => fitView());
  }, [activeChain.id, fitView, rootPath]);

  const stepZoom = useCallback(
    (factor: number) => {
      const rect = viewportRef.current?.getBoundingClientRect();
      if (!rect) return;
      const mx = rect.width / 2;
      const my = rect.height / 2;
      const prev = liveViewportRef.current;
      const nextZoom = clampZoom(prev.zoom * factor);
      const ratio = nextZoom / prev.zoom;
      commitViewportImmediate({
        x: mx - (mx - prev.x) * ratio,
        y: my - (my - prev.y) * ratio,
        zoom: nextZoom,
      });
    },
    [commitViewportImmediate],
  );

  const handleMinimapPan = useCallback(
    (wx: number, wy: number) => panToWorldPoint(wx, wy),
    [panToWorldPoint],
  );

  // Live rubber-band curve while dragging a new edge
  const liveConnectCurve = useMemo(() => {
    if (!connectDraft) return null;
    const fromRect = nodeRectMap.get(connectDraft.fromId);
    if (!fromRect) return null;
    const targetRect = connectDraft.hoverTargetId
      ? nodeRectMap.get(connectDraft.hoverTargetId)
      : null;
    if (targetRect) {
      return computeLogicEdgeCurve(
        fromRect,
        targetRect,
        fromRect.width,
        fromRect.height,
        activeChain.direction,
        targetRect.width,
        targetRect.height,
      ).d;
    }
    const x1 =
      activeChain.direction === 'LR'
        ? fromRect.x + fromRect.width
        : fromRect.x + fromRect.width / 2;
    const y1 =
      activeChain.direction === 'LR'
        ? fromRect.y + fromRect.height / 2
        : fromRect.y + fromRect.height;
    const x2 = connectDraft.cursor.x;
    const y2 = connectDraft.cursor.y;
    const bend = Math.max(36, Math.hypot(x2 - x1, y2 - y1) * 0.35);
    return activeChain.direction === 'LR'
      ? `M ${x1.toFixed(1)} ${y1.toFixed(1)} C ${(x1 + bend).toFixed(1)} ${y1.toFixed(1)}, ${(x2 - bend).toFixed(1)} ${y2.toFixed(1)}, ${x2.toFixed(1)} ${y2.toFixed(1)}`
      : `M ${x1.toFixed(1)} ${y1.toFixed(1)} C ${x1.toFixed(1)} ${(y1 + bend).toFixed(1)}, ${x2.toFixed(1)} ${(y2 - bend).toFixed(1)}, ${x2.toFixed(1)} ${y2.toFixed(1)}`;
  }, [activeChain.direction, connectDraft, nodeRectMap]);

  // Minimap nodes projection
  const minimapNodes = useMemo<MinimapNodeRect[]>(() => {
    return activeChain.nodes.map((n) => {
      const r = nodeRectMap.get(n.id) ?? {
        x: n.x,
        y: n.y,
        ...getLogicNodeSize({ ...n, viewMode: 'preview' }, 'preview'),
      };
      return {
        id: n.id,
        x: r.x,
        y: r.y,
        width: r.width,
        height: r.height,
        tone: n.tone,
        selected: n.id === selectedNodeId,
      };
    });
  }, [activeChain.density, activeChain.nodes, nodeRectMap, selectedNodeId]);

  const activeFolderName = useMemo(() => {
    if (!activeChain.folderId) return null;
    return (
      vault.folders.find((f) => f.id === activeChain.folderId)?.name ?? null
    );
  }, [activeChain.folderId, vault.folders]);

  return (
    <section className="lc-workspace" aria-label="文档逻辑传导导图">
      {/* Memoized File-Explorer Style Left Sidebar */}
      <LogicChainSidebar
        collapsed={sidebarCollapsed}
        width={sidebarWidth}
        onToggleCollapse={handleToggleSidebarCollapse}
        folders={vault.folders}
        chains={vault.chains}
        activeChainId={activeChain.id}
        selectedNodeId={selectedNodeId}
        docMetaByPath={docMetaByPath}
        onSelectChain={handleSelectChain}
        onFocusNode={handleFocusNodeFromSidebar}
        onOpenNodeDocument={handleOpenNodeDocFromSidebar}
        onCreateChain={handleCreateChain}
        onRenameChain={handleRenameChain}
        onDuplicateChain={handleDuplicateChain}
        onTogglePinChain={handleTogglePinChain}
        onDeleteChain={handleDeleteChain}
        onMoveChainToFolder={handleMoveChainToFolder}
        onCreateFolder={handleCreateFolder}
        onRenameFolder={handleRenameFolder}
        onDeleteFolder={handleDeleteFolder}
        onExportChainMarkdown={handleExportChainMarkdown}
      />

      {/* Resizable Splitter */}
      {!sidebarCollapsed && (
        <div
          className="lc-sidebar-resizer"
          role="separator"
          aria-orientation="vertical"
          aria-label="调整逻辑传导链侧栏宽度"
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            sidebarDragRef.current = {
              startX: e.clientX,
              startW: sidebarWidth,
            };
          }}
          onPointerMove={(e) => {
            if (!sidebarDragRef.current) return;
            const next = Math.round(
              Math.max(
                180,
                Math.min(
                  340,
                  sidebarDragRef.current.startW +
                    (e.clientX - sidebarDragRef.current.startX),
                ),
              ),
            );
            setSidebarWidth(next);
          }}
          onPointerUp={() => {
            sidebarDragRef.current = null;
            try {
              localStorage.setItem(SIDEBAR_WIDTH_KEY, String(sidebarWidth));
            } catch {
              // ignore
            }
          }}
          onPointerCancel={() => {
            sidebarDragRef.current = null;
          }}
        />
      )}

      {/* Main Column */}
      <div className="lc-main">
        <header className="lc-topbar">
          <div className="lc-topbar-left">
            <div className="lc-breadcrumb">
              {activeFolderName && (
                <>
                  <span className="lc-breadcrumb-folder">
                    {activeFolderName}
                  </span>
                  <span className="lc-breadcrumb-sep">/</span>
                </>
              )}
              <strong className="lc-chain-title" title={activeChain.title}>
                {activeChain.title}
              </strong>
              <span className="lc-chain-count">
                {activeChain.nodes.length} 节点 · {activeChain.edges.length}{' '}
                传导
              </span>
            </div>
          </div>

          <div className="lc-topbar-right">
            <div className="lc-picker-anchor" ref={pickerRef}>
              <button
                type="button"
                className={`lc-btn is-primary${pickerOpen ? ' is-open' : ''}`}
                onClick={() => setPickerOpen((v) => !v)}
              >
                <TopSvg size={12}>
                  <path d="M8 3.2v9.6M3.2 8h9.6" />
                </TopSvg>
                添加笔记
              </button>

              {pickerOpen && (
                <div className="lc-popover lc-picker-popover">
                  <div className="lc-picker-search-row">
                    <input
                      type="text"
                      className="lc-input"
                      placeholder="搜索知识库笔记标题或目录…"
                      value={pickerQuery}
                      autoFocus
                      onChange={(e) => setPickerQuery(e.target.value)}
                    />
                  </div>
                  <div className="lc-picker-folders">
                    <button
                      type="button"
                      className={`lc-chip${pickerFolder === 'ALL' ? ' is-active' : ''}`}
                      onClick={() => setPickerFolder('ALL')}
                    >
                      全部 ({markdownDocs.length})
                    </button>
                    {folderSummaries.slice(0, 12).map(({ folder, docs }) => (
                      <button
                        key={folder}
                        type="button"
                        className={`lc-chip${pickerFolder === folder ? ' is-active' : ''}`}
                        onClick={() => setPickerFolder(folder)}
                      >
                        {folder} ({docs.length})
                      </button>
                    ))}
                  </div>
                  {pickerFolder !== 'ALL' && filteredPickerDocs.length > 0 && (
                    <div className="lc-picker-batch-row">
                      <span>当前目录共 {filteredPickerDocs.length} 篇</span>
                      <button
                        type="button"
                        className="lc-btn is-subtle"
                        onClick={() =>
                          handleImportFolder(pickerFolder, filteredPickerDocs)
                        }
                      >
                        一键导入整组并排链
                      </button>
                    </div>
                  )}
                  {selectedNodeId && (
                    <label className="lc-picker-chain-opt">
                      <input
                        type="checkbox"
                        checked={chainFromSelected}
                        onChange={(e) => setChainFromSelected(e.target.checked)}
                      />
                      <span>自动从当前选中节点连线到新添笔记</span>
                    </label>
                  )}
                  <div className="lc-picker-list">
                    {filteredPickerDocs.length === 0 ? (
                      <div className="lc-picker-empty">没有匹配的笔记</div>
                    ) : (
                      filteredPickerDocs.slice(0, 60).map((doc) => {
                        const normPath = normalizeLogicDocPath(
                          doc.relativePath,
                        );
                        const added = existingDocPaths.has(normPath);
                        const folder =
                          normalizeKnowledgeFolderPath(doc.category) ||
                          UNFILED_FOLDER;
                        return (
                          <button
                            key={doc.relativePath}
                            type="button"
                            className={`lc-picker-item${added ? ' is-added' : ''}`}
                            onClick={() => handlePickDocument(doc)}
                          >
                            <div className="lc-picker-item-text">
                              <strong>{doc.title}</strong>
                              <span>{folder}</span>
                            </div>
                            <span className="lc-picker-item-status">
                              {added ? '已在图中' : '+ 加入'}
                            </span>
                          </button>
                        );
                      })
                    )}
                  </div>
                </div>
              )}
            </div>

            <button
              type="button"
              className="lc-btn lc-btn-ghost"
              title="添加一个不依赖文件的轻量逻辑中转/结论节点（支持 Markdown 与公式）"
              onClick={() => {
                const created = addConceptNodeToChain(rootPath, activeChain.id);
                setSelectedNodeId(created.id);
                setSelectedEdgeId(null);
              }}
            >
              <TopSvg size={12}>
                <path d="M8 3.2v9.6M3.2 8h9.6" />
              </TopSvg>
              结论卡
            </button>

            <span className="lc-topbar-sep" aria-hidden="true" />

            <div className="lc-segment" role="group" aria-label="传导方向">
              <button
                type="button"
                className={`lc-segment-btn${activeChain.direction === 'LR' ? ' is-active' : ''}`}
                title="从左到右横向传导"
                onClick={() => {
                  setLogicChainDirection(rootPath, activeChain.id, 'LR', true);
                  window.requestAnimationFrame(() => fitView());
                }}
              >
                <TopSvg size={11.5}>
                  <path d="M2.8 8h10.4M9.4 4.4L13.2 8l-3.8 3.6" />
                </TopSvg>
                横向
              </button>
              <button
                type="button"
                className={`lc-segment-btn${activeChain.direction === 'TB' ? ' is-active' : ''}`}
                title="从上到下纵向推导"
                onClick={() => {
                  setLogicChainDirection(rootPath, activeChain.id, 'TB', true);
                  window.requestAnimationFrame(() => fitView());
                }}
              >
                <TopSvg size={11.5}>
                  <path d="M8 2.8v10.4M4.4 9.4L8 13.2l3.6-3.8" />
                </TopSvg>
                纵向
              </button>
            </div>

            <button
              type="button"
              className="lc-btn lc-btn-ghost"
              disabled={activeChain.nodes.length === 0}
              title="按逻辑拓扑顺序自动整理节点层级（适配卡片当前尺寸）"
              onClick={handleAutoLayout}
            >
              <TopSvg size={12.5}>
                <rect x="2.2" y="2.4" width="4.4" height="4.4" rx="0.9" />
                <rect x="9.4" y="2.4" width="4.4" height="4.4" rx="0.9" />
                <rect x="2.2" y="9.2" width="4.4" height="4.4" rx="0.9" />
                <rect x="9.4" y="9.2" width="4.4" height="4.4" rx="0.9" />
              </TopSvg>
              整理布局
            </button>

            <span className="lc-topbar-sep" aria-hidden="true" />

            <button
              type="button"
              className={`lc-btn lc-btn-ghost lc-icon-only${minimapOpen ? ' is-active' : ''}`}
              title={minimapOpen ? '隐藏画布缩略图' : '显示画布缩略图'}
              aria-label={minimapOpen ? '隐藏画布缩略图' : '显示画布缩略图'}
              onClick={() => setMinimapOpen((v) => !v)}
            >
              <TopSvg size={13}>
                <rect x="2.2" y="3" width="11.6" height="10" rx="1.4" />
                <rect x="8.2" y="7.6" width="3.8" height="3.2" rx="0.6" />
              </TopSvg>
            </button>

            <div className="lc-zoom-pill" role="group" aria-label="画布缩放">
              <button
                type="button"
                className="lc-zoom-step"
                title="缩小画布"
                aria-label="缩小画布"
                onClick={() => stepZoom(0.85)}
              >
                <TopSvg size={11.5}>
                  <path d="M3.4 8h9.2" />
                </TopSvg>
              </button>
              <button
                ref={zoomTextRef}
                type="button"
                className="lc-zoom-readout"
                title="自适应居中显示整条逻辑链"
                onClick={() => fitView()}
              >
                {Math.round(viewport.zoom * 100)}%
              </button>
              <button
                type="button"
                className="lc-zoom-step"
                title="放大画布"
                aria-label="放大画布"
                onClick={() => stepZoom(1.18)}
              >
                <TopSvg size={11.5}>
                  <path d="M8 3.2v9.6M3.2 8h9.6" />
                </TopSvg>
              </button>
            </div>
          </div>
        </header>

        {/* Infinite Directed Flow Canvas */}
        <div
          ref={viewportRef}
          className={`lc-canvas-viewport${isPanning ? ' is-panning' : ''}${connectDraft ? ' is-connecting' : ''}${resizePreview ? ' is-resizing' : ''}`}
          data-logic-chain-drop-zone="true"
          onPointerDown={handleViewportPointerDown}
          onPointerMove={handleViewportPointerMove}
          onPointerUp={handleViewportPointerUp}
          onPointerCancel={(e) => {
            gestureRef.current = null;
            pendingDragRef.current = null;
            pendingResizeRef.current = null;
            pendingConnectRef.current = null;
            e.currentTarget.classList.remove('is-interacting');
            setIsPanning(false);
            setDragPreview(null);
            setResizePreview(null);
            setConnectDraft(null);
          }}
        >
          {activeChain.nodes.length === 0 && (
            <div
              className="lc-empty-card"
              onPointerDown={(e) => e.stopPropagation()}
            >
              <span className="lc-empty-kicker">
                LOGIC FLOW · 空间文档逻辑版面
              </span>
              <h3>把文档缩略视图按逻辑传导顺序排开</h3>
              <p>
                直接从左侧目录<strong>拖入笔记</strong>
                ，或点击上方「添加笔记」并从节点端口拖线连接。
                每张卡片支持实时渲染 Markdown
                与公式缩略视图，并可拖动边缘自由调节大小。
              </p>
              <div className="lc-empty-actions">
                <button
                  type="button"
                  className="lc-btn is-primary"
                  onClick={() => setPickerOpen(true)}
                >
                  + 选择笔记开始编排
                </button>
                <button
                  type="button"
                  className="lc-btn"
                  onClick={() => {
                    const node = addConceptNodeToChain(
                      rootPath,
                      activeChain.id,
                      {
                        title: '核心前提 / 公理',
                        takeaway: '在此写下整条推导链的出发点（支持 `$公式$`）',
                      },
                    );
                    setSelectedNodeId(node.id);
                  }}
                >
                  + 先建一个结论起点
                </button>
              </div>
              {folderSummaries.length > 0 && (
                <div className="lc-empty-folders">
                  <span>或一键导入整个专题目录：</span>
                  <div className="lc-empty-folder-chips">
                    {folderSummaries.slice(0, 6).map(({ folder, docs }) => (
                      <button
                        key={folder}
                        type="button"
                        className="lc-chip"
                        onClick={() => handleImportFolder(folder, docs)}
                      >
                        {folder} · {docs.length} 篇
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* GPU-Composited World Space */}
          <div ref={worldRef} className="lc-world">
            <LogicChainEdgesLayer
              markerId={markerId}
              edges={activeChain.edges}
              nodeRectMap={nodeRectMap}
              direction={activeChain.direction}
              selectedEdgeId={selectedEdgeId}
              highlightedEdgeIds={lineage?.highlightedEdgeIds ?? null}
              liveConnectCurve={liveConnectCurve}
              onSelectEdge={handleSelectEdge}
            />

            {activeChain.nodes.map((node) => {
              const rect = nodeRectMap.get(node.id) ?? {
                x: node.x,
                y: node.y,
                ...getLogicNodeSize(
                  { ...node, viewMode: 'preview' },
                  'preview',
                ),
              };
              const liveDoc =
                node.kind === 'doc' && node.docPath
                  ? docByPath.get(node.docPath)
                  : undefined;
              const displayTitle = liveDoc?.title ?? node.title;
              const folderLabel = liveDoc
                ? normalizeKnowledgeFolderPath(liveDoc.category) ||
                  UNFILED_FOLDER
                : node.kind === 'doc'
                  ? '文档已移动或未找到'
                  : '逻辑结论卡';
              const digest =
                node.kind === 'doc' && node.docPath
                  ? digestByPath.get(node.docPath)
                  : undefined;
              const docPreviewHtml =
                node.kind === 'doc' && node.docPath
                  ? previewRenderState.htmlMap.get(node.docPath)
                  : undefined;
              const conceptHtml =
                node.kind === 'concept'
                  ? conceptHtmlById.get(node.id)
                  : undefined;

              const isSelected = node.id === selectedNodeId;
              const isFocus = node.id === focusNodeId;
              const isUpstream = lineage?.upstreamNodeIds.has(node.id) ?? false;
              const isDownstream =
                lineage?.downstreamNodeIds.has(node.id) ?? false;
              const isDimmed = Boolean(
                lineage && !isFocus && !isUpstream && !isDownstream,
              );
              const isWireTarget = connectDraft?.hoverTargetId === node.id;
              const isResizingThis = resizePreview?.nodeId === node.id;

              const isOffscreen = Boolean(
                cullBounds &&
                !isSelected &&
                (rect.x + rect.width < cullBounds.left ||
                  rect.x > cullBounds.right ||
                  rect.y + rect.height < cullBounds.top ||
                  rect.y > cullBounds.bottom),
              );

              return (
                <LogicChainCard
                  key={node.id}
                  id={node.id}
                  kind={node.kind}
                  docPath={node.docPath}
                  liveDocPath={liveDoc?.relativePath}
                  tone={node.tone}
                  stageTag={node.stageTag}
                  displayTitle={displayTitle}
                  folderLabel={folderLabel}
                  takeaway={node.takeaway}
                  x={rect.x}
                  y={rect.y}
                  width={rect.width}
                  height={rect.height}
                  direction={activeChain.direction}
                  isSelected={isSelected}
                  isUpstream={isUpstream}
                  isDownstream={isDownstream}
                  isDimmed={isDimmed}
                  isWireTarget={isWireTarget}
                  isResizingThis={isResizingThis}
                  isSplitPane={isSplitPane}
                  isOffscreen={isOffscreen}
                  canSplitOpen={Boolean(onSplitOpenDocument)}
                  docPreviewHtml={docPreviewHtml}
                  conceptHtml={conceptHtml}
                  digestLead={digest?.lead}
                  digestHeadings={digest?.headings}
                  hasLoadedSource={sourceByPath.has(node.docPath ?? '')}
                  onPointerDownCard={handlePointerDownCard}
                  onHoverEnter={handleHoverEnter}
                  onHoverLeave={handleHoverLeave}
                  onOpenDocument={onOpenDocument}
                  onSplitOpenDocument={onSplitOpenDocument}
                  onStartConnect={handleStartConnect}
                  onStartResize={handleStartResize}
                  onResetSize={handleResetCardSize}
                />
              );
            })}
          </div>

          {/* Memoized Interactive Canvas Overview Minimap */}
          {minimapOpen && activeChain.nodes.length > 0 && (
            <LogicChainMinimap
              nodes={minimapNodes}
              edges={activeChain.edges}
              viewport={viewport}
              stageWidth={stageSize.width}
              stageHeight={stageSize.height}
              onPanToWorld={handleMinimapPan}
            />
          )}

          {/* Non-intrusive Toast Feedback */}
          {toastText && (
            <div className="lc-toast" role="status" aria-live="polite">
              {toastText}
            </div>
          )}

          {/* Compact Floating Bottom Inspector for Selected Node or Edge */}
          {selectedNode && (
            <div
              className="lc-inspector-bar"
              onPointerDown={(e) => e.stopPropagation()}
            >
              <input
                type="text"
                className="lc-inspector-stage"
                placeholder="序号"
                title="阶段编号或短标签（如 01 / 公理）"
                value={selectedNode.stageTag ?? ''}
                onChange={(e) =>
                  updateLogicNode(rootPath, activeChain.id, selectedNode.id, {
                    stageTag: e.target.value,
                  })
                }
              />
              {selectedNode.kind === 'concept' && (
                <input
                  type="text"
                  className="lc-inspector-title"
                  placeholder="结论卡标题"
                  value={selectedNode.title}
                  onChange={(e) =>
                    updateLogicNode(rootPath, activeChain.id, selectedNode.id, {
                      title: e.target.value,
                    })
                  }
                />
              )}
              <input
                type="text"
                className="lc-inspector-takeaway"
                placeholder="写一句核心结论（支持 $公式$）…"
                value={selectedNode.takeaway ?? ''}
                onChange={(e) =>
                  updateLogicNode(rootPath, activeChain.id, selectedNode.id, {
                    takeaway: e.target.value,
                  })
                }
              />
              {(selectedNode.width !== undefined ||
                selectedNode.height !== undefined) && (
                <button
                  type="button"
                  className="lc-btn"
                  title="还原卡片默认宽高"
                  onClick={() =>
                    resetLogicNodeSize(
                      rootPath,
                      activeChain.id,
                      selectedNode.id,
                    )
                  }
                >
                  还原尺寸
                </button>
              )}
              <div className="lc-tone-dots" role="group" aria-label="节点色标">
                {LOGIC_CHAIN_TONES.map((tone) => (
                  <button
                    key={tone.id}
                    type="button"
                    className={`lc-tone-dot tone-${tone.id}${selectedNode.tone === tone.id ? ' is-active' : ''}`}
                    title={tone.label}
                    aria-label={`色标：${tone.label}`}
                    onClick={() =>
                      updateLogicNode(
                        rootPath,
                        activeChain.id,
                        selectedNode.id,
                        { tone: tone.id },
                      )
                    }
                  />
                ))}
              </div>
              {selectedNode.kind === 'doc' && selectedNode.docPath && (
                <button
                  type="button"
                  className="lc-btn is-primary"
                  onClick={() => {
                    const live = docByPath.get(selectedNode.docPath!);
                    onOpenDocument(live?.relativePath ?? selectedNode.docPath!);
                  }}
                >
                  打开笔记
                </button>
              )}
              <button
                type="button"
                className="lc-btn is-danger"
                title="仅从逻辑导图移除，不会删除原文档 (Delete)"
                onClick={() => {
                  removeLogicNode(rootPath, activeChain.id, selectedNode.id);
                  setSelectedNodeId(null);
                }}
              >
                移除
              </button>
            </div>
          )}

          {selectedEdge && (
            <div
              className="lc-inspector-bar"
              onPointerDown={(e) => e.stopPropagation()}
            >
              <div
                className="lc-segment"
                role="group"
                aria-label="传导关系类型"
              >
                {LOGIC_CHAIN_RELATIONS.map((rel) => (
                  <button
                    key={rel.id}
                    type="button"
                    className={`lc-segment-btn${selectedEdge.relation === rel.id ? ' is-active' : ''}`}
                    onClick={() =>
                      updateLogicEdge(
                        rootPath,
                        activeChain.id,
                        selectedEdge.id,
                        {
                          relation: rel.id,
                          dashed: rel.dashedDefault ?? selectedEdge.dashed,
                        },
                      )
                    }
                  >
                    {rel.label}
                  </button>
                ))}
              </div>
              <input
                type="text"
                className="lc-inspector-edge-label"
                placeholder="自定义连线说明…"
                value={selectedEdge.label ?? ''}
                onChange={(e) =>
                  updateLogicEdge(rootPath, activeChain.id, selectedEdge.id, {
                    label: e.target.value,
                  })
                }
              />
              <button
                type="button"
                className={`lc-btn${selectedEdge.dashed ? ' is-active' : ''}`}
                onClick={() =>
                  updateLogicEdge(rootPath, activeChain.id, selectedEdge.id, {
                    dashed: !selectedEdge.dashed,
                  })
                }
              >
                {selectedEdge.dashed ? '虚线' : '实线'}
              </button>
              <button
                type="button"
                className="lc-btn is-danger"
                onClick={() => {
                  removeLogicEdge(rootPath, activeChain.id, selectedEdge.id);
                  setSelectedEdgeId(null);
                }}
              >
                删除连线
              </button>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
