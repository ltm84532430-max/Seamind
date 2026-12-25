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
import {
  addConceptNodeToChain,
  addDocNodeToChain,
  addLogicEdge,
  autoLayoutLogicChain,
  collectLogicLineage,
  computeLogicEdgeCurve,
  createLogicChain,
  deleteLogicChain,
  extractDocDigest,
  getLogicNodeCardDimensions,
  importDocsIntoChain,
  normalizeLogicDocPath,
  removeLogicEdge,
  removeLogicNode,
  renameLogicChain,
  setActiveLogicChain,
  setLogicChainDensity,
  setLogicChainDirection,
  setLogicChainViewport,
  updateLogicEdge,
  updateLogicNode,
  useLogicChainVault,
  type LogicDocDigest,
} from './logic-chain-store';
import {
  LOGIC_CHAIN_RELATION_LABEL,
  LOGIC_CHAIN_RELATIONS,
  LOGIC_CHAIN_TONES,
  SEAMIND_LOGIC_CHAIN_DROP_NOTE_EVENT,
  type LogicChainDropNoteDetail,
  type LogicChainEdge,
  type LogicChainNode,
} from './logic-chain-types';
import {
  normalizeKnowledgeFolderPath,
  UNFILED_FOLDER,
} from './knowledge-notes';
import './logic-chain.css';

export interface LogicChainWorkspaceProps {
  active: boolean;
  rootPath: string;
  documents: MapDocument[];
  openDocuments: Record<string, ActiveDocument>;
  isSplitPane?: boolean;
  onOpenDocument(docPath: string): void;
  onSplitOpenDocument?(docPath: string): void;
}

interface Point2D {
  x: number;
  y: number;
}

function clampZoom(zoom: number): number {
  return Math.max(0.32, Math.min(2.1, zoom));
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

export function LogicChainWorkspace({
  active,
  rootPath,
  documents,
  openDocuments,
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

  // Local smooth viewport state (synced from activeChain on chain switch)
  const [viewport, setViewport] = useState(() => activeChain.viewport);
  const lastChainIdRef = useRef(activeChain.id);
  useEffect(() => {
    if (lastChainIdRef.current !== activeChain.id) {
      lastChainIdRef.current = activeChain.id;
      setViewport(activeChain.viewport);
      setSelectedNodeId(null);
      setSelectedEdgeId(null);
      setHoveredNodeId(null);
    }
  }, [activeChain.id, activeChain.viewport]);

  // Selection, hover & popover UI state
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);
  const [chainMenuOpen, setChainMenuOpen] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerQuery, setPickerQuery] = useState('');
  const [pickerFolder, setPickerFolder] = useState<string>('ALL');
  const [chainFromSelected, setChainFromSelected] = useState(true);
  const [newChainTitle, setNewChainTitle] = useState('');
  const [renamingChainId, setRenamingChainId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [toastText, setToastText] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  // Optimistic drag position & live wiring rubber-band
  const [dragPreview, setDragPreview] = useState<{
    nodeId: string;
    x: number;
    y: number;
  } | null>(null);
  const [connectDraft, setConnectDraft] = useState<{
    fromId: string;
    cursor: Point2D;
    hoverTargetId: string | null;
  } | null>(null);
  const [isPanning, setIsPanning] = useState(false);

  const viewportRef = useRef<HTMLDivElement | null>(null);
  const chainMenuRef = useRef<HTMLDivElement | null>(null);
  const pickerRef = useRef<HTMLDivElement | null>(null);
  const viewportSaveTimerRef = useRef<number | null>(null);
  const gestureRef = useRef<
    | {
        kind: 'pan';
        startClient: Point2D;
        startViewport: { x: number; y: number; zoom: number };
      }
    | {
        kind: 'drag-node';
        nodeId: string;
        startWorld: Point2D;
        startNode: Point2D;
        moved: boolean;
      }
    | {
        kind: 'connect';
        fromId: string;
      }
    | null
  >(null);

  const flashToast = useCallback((message: string) => {
    setToastText(message);
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      toastTimerRef.current = null;
      setToastText(null);
    }, 2100);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
      if (viewportSaveTimerRef.current !== null) {
        window.clearTimeout(viewportSaveTimerRef.current);
      }
    };
  }, []);

  const scheduleViewportPersist = useCallback(
    (chainId: string, next: { x: number; y: number; zoom: number }) => {
      if (viewportSaveTimerRef.current !== null) {
        window.clearTimeout(viewportSaveTimerRef.current);
      }
      viewportSaveTimerRef.current = window.setTimeout(() => {
        viewportSaveTimerRef.current = null;
        setLogicChainViewport(rootPath, chainId, next);
      }, 220);
    },
    [rootPath],
  );

  // Close top popovers on outside click / Escape
  useEffect(() => {
    if (!chainMenuOpen && !pickerOpen) return;
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (
        chainMenuOpen &&
        chainMenuRef.current &&
        target &&
        !chainMenuRef.current.contains(target)
      ) {
        setChainMenuOpen(false);
        setRenamingChainId(null);
      }
      if (
        pickerOpen &&
        pickerRef.current &&
        target &&
        !pickerRef.current.contains(target)
      ) {
        setPickerOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setChainMenuOpen(false);
        setPickerOpen(false);
        setRenamingChainId(null);
      }
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [chainMenuOpen, pickerOpen]);

  // Fast doc lookup by normalized path
  const docByPath = useMemo(() => {
    const map = new Map<string, MapDocument>();
    for (const d of documents) {
      if (d.kind === 'mindmap') continue;
      map.set(normalizeLogicDocPath(d.relativePath), d);
    }
    return map;
  }, [documents]);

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

  // Lazy load markdown digests for unopened docs in the active chain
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
    const needed: string[] = [];
    for (const node of activeChain.nodes) {
      if (node.kind !== 'doc' || !node.docPath) continue;
      const doc = docByPath.get(node.docPath);
      const liveOpen =
        openDocuments[node.docPath] ??
        (doc ? openDocuments[doc.relativePath] : undefined);
      if (liveOpen?.source) continue;
      if (fetchedPathsRef.current.has(node.docPath)) continue;
      const rel = doc?.relativePath ?? node.docPath;
      needed.push(rel);
      fetchedPathsRef.current.add(node.docPath);
    }
    if (needed.length === 0) return;

    let cancelled = false;
    void libraryApi
      .readGraphMarkdown({ rootPath, relativePaths: needed })
      .then((res) => {
        if (cancelled || !res) return;
        setFetchedSources((prev) => {
          const next = { ...prev };
          for (const [rawPath, md] of Object.entries(res)) {
            next[normalizeLogicDocPath(rawPath)] = md;
          }
          return next;
        });
      })
      .catch(() => {
        // Ignore read failures; card gracefully falls back to title & folder
      });
    return () => {
      cancelled = true;
    };
  }, [
    active,
    activeChain.nodes,
    activeDocPathsKey,
    docByPath,
    openDocuments,
    rootPath,
  ]);

  const digestByPath = useMemo(() => {
    const map = new Map<string, LogicDocDigest>();
    for (const node of activeChain.nodes) {
      if (node.kind !== 'doc' || !node.docPath) continue;
      const doc = docByPath.get(node.docPath);
      const liveOpen =
        openDocuments[node.docPath] ??
        (doc ? openDocuments[doc.relativePath] : undefined);
      const source = liveOpen?.source ?? fetchedSources[node.docPath];
      if (source) {
        map.set(node.docPath, extractDocDigest(source));
      }
    }
    return map;
  }, [activeChain.nodes, docByPath, fetchedSources, openDocuments]);

  // Card dimensions & world coordinate conversion
  const cardDim = useMemo(
    () => getLogicNodeCardDimensions(activeChain.density),
    [activeChain.density],
  );

  const clientToWorld = useCallback(
    (clientX: number, clientY: number): Point2D => {
      const rect = viewportRef.current?.getBoundingClientRect();
      if (!rect) return { x: 0, y: 0 };
      return {
        x: (clientX - rect.left - viewport.x) / viewport.zoom,
        y: (clientY - rect.top - viewport.y) / viewport.zoom,
      };
    },
    [viewport.x, viewport.y, viewport.zoom],
  );

  const fitView = useCallback(
    (nodesOverride?: readonly LogicChainNode[]) => {
      const rect = viewportRef.current?.getBoundingClientRect();
      const nodes = nodesOverride ?? activeChain.nodes;
      if (!rect || rect.width < 40 || rect.height < 40) return;
      if (nodes.length === 0) {
        const reset = { x: 40, y: 20, zoom: 1 };
        setViewport(reset);
        scheduleViewportPersist(activeChain.id, reset);
        return;
      }
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (const n of nodes) {
        if (n.x < minX) minX = n.x;
        if (n.y < minY) minY = n.y;
        if (n.x + cardDim.width > maxX) maxX = n.x + cardDim.width;
        if (n.y + cardDim.height > maxY) maxY = n.y + cardDim.height;
      }
      const pad = 72;
      const contentW = Math.max(120, maxX - minX);
      const contentH = Math.max(80, maxY - minY);
      const scaleX = (rect.width - pad * 2) / contentW;
      const scaleY = (rect.height - pad * 2) / contentH;
      const zoom = clampZoom(Math.min(1.08, Math.min(scaleX, scaleY)));
      const next = {
        x: Math.round((rect.width - contentW * zoom) / 2 - minX * zoom),
        y: Math.round((rect.height - contentH * zoom) / 2 - minY * zoom),
        zoom,
      };
      setViewport(next);
      scheduleViewportPersist(activeChain.id, next);
    },
    [
      activeChain.id,
      activeChain.nodes,
      cardDim.height,
      cardDim.width,
      scheduleViewportPersist,
    ],
  );

  // Listen for sidebar note drop events!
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
      const res = addDocNodeToChain(rootPath, activeChain.id, {
        docPath: detail.relativePath,
        title: detail.title,
        x: world.x - cardDim.width / 2,
        y: world.y - cardDim.height / 2,
      });
      setSelectedNodeId(res.node.id);
      setSelectedEdgeId(null);
      flashToast(
        res.alreadyExisted
          ? `「${detail.title}」已在此逻辑导图中，已为你定位`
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
    activeChain.id,
    cardDim.height,
    cardDim.width,
    clientToWorld,
    flashToast,
    rootPath,
  ]);

  // Wheel zoom around cursor
  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (
        e.target instanceof Element &&
        e.target.closest('.lc-inspector-bar, .lc-empty-card')
      ) {
        return;
      }
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      const mx = e.clientX - rect.left;
      const my = e.clientY - rect.top;
      setViewport((prev) => {
        const factor = e.deltaY < 0 ? 1.09 : 0.91;
        const nextZoom = clampZoom(prev.zoom * factor);
        const ratio = nextZoom / prev.zoom;
        const next = {
          x: mx - (mx - prev.x) * ratio,
          y: my - (my - prev.y) * ratio,
          zoom: nextZoom,
        };
        scheduleViewportPersist(activeChain.id, next);
        return next;
      });
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [activeChain.id, scheduleViewportPersist]);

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

  // Node position map including live optimistic drag
  const nodePosMap = useMemo(() => {
    const map = new Map<string, Point2D>();
    for (const node of activeChain.nodes) {
      if (dragPreview && dragPreview.nodeId === node.id) {
        map.set(node.id, { x: dragPreview.x, y: dragPreview.y });
      } else {
        map.set(node.id, { x: node.x, y: node.y });
      }
    }
    return map;
  }, [activeChain.nodes, dragPreview]);

  // Lineage spotlight calculation
  const focusNodeId = hoveredNodeId ?? selectedNodeId;
  const lineage = useMemo(
    () => (focusNodeId ? collectLogicLineage(activeChain, focusNodeId) : null),
    [activeChain, focusNodeId],
  );

  const selectedNode: LogicChainNode | null = useMemo(
    () => activeChain.nodes.find((n) => n.id === selectedNodeId) ?? null,
    [activeChain.nodes, selectedNodeId],
  );
  const selectedEdge: LogicChainEdge | null = useMemo(
    () => activeChain.edges.find((e) => e.id === selectedEdgeId) ?? null,
    [activeChain.edges, selectedEdgeId],
  );

  // Hit test node card under world point (for dropping wire onto any target card)
  const findNodeAtWorld = useCallback(
    (pt: Point2D, excludeId?: string): LogicChainNode | null => {
      for (let i = activeChain.nodes.length - 1; i >= 0; i -= 1) {
        const n = activeChain.nodes[i];
        if (n.id === excludeId) continue;
        const pos = nodePosMap.get(n.id) ?? { x: n.x, y: n.y };
        if (
          pt.x >= pos.x - 14 &&
          pt.x <= pos.x + cardDim.width + 14 &&
          pt.y >= pos.y - 14 &&
          pt.y <= pos.y + cardDim.height + 14
        ) {
          return n;
        }
      }
      return null;
    },
    [activeChain.nodes, cardDim.height, cardDim.width, nodePosMap],
  );

  // Canvas pointer handlers
  const handleViewportPointerDown = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      if (e.button !== 0 && e.button !== 1) return;
      setSelectedNodeId(null);
      setSelectedEdgeId(null);
      gestureRef.current = {
        kind: 'pan',
        startClient: { x: e.clientX, y: e.clientY },
        startViewport: { ...viewport },
      };
      setIsPanning(true);
      e.currentTarget.setPointerCapture(e.pointerId);
    },
    [viewport],
  );

  const handleViewportPointerMove = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      const g = gestureRef.current;
      if (!g) return;

      if (g.kind === 'pan') {
        const dx = e.clientX - g.startClient.x;
        const dy = e.clientY - g.startClient.y;
        setViewport({
          ...g.startViewport,
          x: g.startViewport.x + dx,
          y: g.startViewport.y + dy,
        });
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
          setDragPreview({
            nodeId: g.nodeId,
            x: Math.round(g.startNode.x + dx),
            y: Math.round(g.startNode.y + dy),
          });
        }
        return;
      }

      if (g.kind === 'connect') {
        const hit = findNodeAtWorld(world, g.fromId);
        setConnectDraft({
          fromId: g.fromId,
          cursor: world,
          hoverTargetId: hit?.id ?? null,
        });
      }
    },
    [clientToWorld, findNodeAtWorld],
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
        scheduleViewportPersist(activeChain.id, viewport);
        return;
      }

      if (g.kind === 'drag-node') {
        if (g.moved && dragPreview) {
          updateLogicNode(rootPath, activeChain.id, g.nodeId, {
            x: dragPreview.x,
            y: dragPreview.y,
          });
        }
        setDragPreview(null);
        return;
      }

      if (g.kind === 'connect') {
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
      rootPath,
      scheduleViewportPersist,
      viewport,
    ],
  );

  const handleNodePointerDown = useCallback(
    (e: ReactPointerEvent<HTMLElement>, node: LogicChainNode) => {
      if (e.button !== 0) return;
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
    [clientToWorld],
  );

  const handleStartConnect = useCallback(
    (e: ReactPointerEvent<HTMLButtonElement>, fromNode: LogicChainNode) => {
      if (e.button !== 0) return;
      e.stopPropagation();
      const world = clientToWorld(e.clientX, e.clientY);
      gestureRef.current = { kind: 'connect', fromId: fromNode.id };
      setConnectDraft({
        fromId: fromNode.id,
        cursor: world,
        hoverTargetId: null,
      });
      viewportRef.current?.setPointerCapture(e.pointerId);
    },
    [clientToWorld],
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
        flashToast(`已从「${folder}」导入 ${added} 篇笔记并排好初始传导链`);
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

  const gridSpacing = Math.max(14, 24 * viewport.zoom);

  // Live rubber-band curve while dragging a new edge
  const liveConnectCurve = useMemo(() => {
    if (!connectDraft) return null;
    const fromPos = nodePosMap.get(connectDraft.fromId);
    if (!fromPos) return null;
    const targetPos = connectDraft.hoverTargetId
      ? nodePosMap.get(connectDraft.hoverTargetId)
      : null;
    if (targetPos) {
      return computeLogicEdgeCurve(
        fromPos,
        targetPos,
        cardDim.width,
        cardDim.height,
        activeChain.direction,
      ).d;
    }
    const x1 =
      activeChain.direction === 'LR'
        ? fromPos.x + cardDim.width
        : fromPos.x + cardDim.width / 2;
    const y1 =
      activeChain.direction === 'LR'
        ? fromPos.y + cardDim.height / 2
        : fromPos.y + cardDim.height;
    const x2 = connectDraft.cursor.x;
    const y2 = connectDraft.cursor.y;
    const bend = Math.max(36, Math.hypot(x2 - x1, y2 - y1) * 0.35);
    return activeChain.direction === 'LR'
      ? `M ${x1.toFixed(1)} ${y1.toFixed(1)} C ${(x1 + bend).toFixed(1)} ${y1.toFixed(1)}, ${(x2 - bend).toFixed(1)} ${y2.toFixed(1)}, ${x2.toFixed(1)} ${y2.toFixed(1)}`
      : `M ${x1.toFixed(1)} ${y1.toFixed(1)} C ${x1.toFixed(1)} ${(y1 + bend).toFixed(1)}, ${x2.toFixed(1)} ${(y2 - bend).toFixed(1)}, ${x2.toFixed(1)} ${y2.toFixed(1)}`;
  }, [
    activeChain.direction,
    cardDim.height,
    cardDim.width,
    connectDraft,
    nodePosMap,
  ]);

  return (
    <section className="lc-workspace" aria-label="文档逻辑传导导图">
      {/* Compact Top Control Bar */}
      <header className="lc-topbar">
        <div className="lc-topbar-left">
          <div className="lc-chain-anchor" ref={chainMenuRef}>
            <button
              type="button"
              className={`lc-chain-trigger${chainMenuOpen ? ' is-open' : ''}`}
              aria-haspopup="menu"
              aria-expanded={chainMenuOpen}
              onClick={() => setChainMenuOpen((v) => !v)}
            >
              <span className="lc-chain-dot" aria-hidden="true" />
              <span className="lc-chain-title">{activeChain.title}</span>
              <span className="lc-chain-count">
                {activeChain.nodes.length} 节点 · {activeChain.edges.length}{' '}
                传导
              </span>
              <span className="lc-caret" aria-hidden="true">
                ▾
              </span>
            </button>

            {chainMenuOpen && (
              <div className="lc-popover lc-chain-popover" role="menu">
                <div className="lc-popover-head">
                  <span>逻辑传导链列表</span>
                  <span>{vault.chains.length} 条</span>
                </div>
                <div className="lc-chain-list">
                  {vault.chains.map((chain) => {
                    const isCurrent = chain.id === activeChain.id;
                    const isRenaming = renamingChainId === chain.id;
                    return (
                      <div
                        key={chain.id}
                        className={`lc-chain-item${isCurrent ? ' is-active' : ''}`}
                      >
                        {isRenaming ? (
                          <form
                            className="lc-chain-rename-form"
                            onSubmit={(e) => {
                              e.preventDefault();
                              renameLogicChain(rootPath, chain.id, renameDraft);
                              setRenamingChainId(null);
                            }}
                          >
                            <input
                              type="text"
                              className="lc-input"
                              value={renameDraft}
                              autoFocus
                              onChange={(e) => setRenameDraft(e.target.value)}
                              onBlur={() => {
                                renameLogicChain(
                                  rootPath,
                                  chain.id,
                                  renameDraft,
                                );
                                setRenamingChainId(null);
                              }}
                            />
                          </form>
                        ) : (
                          <>
                            <button
                              type="button"
                              className="lc-chain-item-main"
                              onClick={() => {
                                setActiveLogicChain(rootPath, chain.id);
                                setChainMenuOpen(false);
                              }}
                            >
                              <strong>{chain.title}</strong>
                              <span>
                                {chain.nodes.length} 节点 · {chain.edges.length}{' '}
                                连线
                              </span>
                            </button>
                            <div className="lc-chain-item-actions">
                              <button
                                type="button"
                                className="lc-mini-action"
                                title="重命名"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setRenamingChainId(chain.id);
                                  setRenameDraft(chain.title);
                                }}
                              >
                                改名
                              </button>
                              {vault.chains.length > 1 && (
                                <button
                                  type="button"
                                  className="lc-mini-action is-danger"
                                  title="删除此传导链"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    deleteLogicChain(rootPath, chain.id);
                                  }}
                                >
                                  删除
                                </button>
                              )}
                            </div>
                          </>
                        )}
                      </div>
                    );
                  })}
                </div>
                <form
                  className="lc-new-chain-form"
                  onSubmit={(e) => {
                    e.preventDefault();
                    const title =
                      newChainTitle.trim() ||
                      `传导链 ${vault.chains.length + 1}`;
                    createLogicChain(rootPath, title, activeChain.direction);
                    setNewChainTitle('');
                    setChainMenuOpen(false);
                  }}
                >
                  <input
                    type="text"
                    className="lc-input"
                    placeholder="新建传导链名称（如：线性代数主线）"
                    value={newChainTitle}
                    onChange={(e) => setNewChainTitle(e.target.value)}
                  />
                  <button type="submit" className="lc-btn is-primary">
                    新建
                  </button>
                </form>
              </div>
            )}
          </div>
        </div>

        <div className="lc-topbar-right">
          <div className="lc-picker-anchor" ref={pickerRef}>
            <button
              type="button"
              className={`lc-btn is-primary${pickerOpen ? ' is-open' : ''}`}
              onClick={() => setPickerOpen((v) => !v)}
            >
              + 添加笔记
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
                      const normPath = normalizeLogicDocPath(doc.relativePath);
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
            className="lc-btn"
            title="添加一个不依赖文件的轻量逻辑中转/结论节点"
            onClick={() => {
              const created = addConceptNodeToChain(rootPath, activeChain.id);
              setSelectedNodeId(created.id);
              setSelectedEdgeId(null);
            }}
          >
            + 结论卡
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
              左→右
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
              上→下
            </button>
          </div>

          <div className="lc-segment" role="group" aria-label="卡片信息密度">
            <button
              type="button"
              className={`lc-segment-btn${activeChain.density === 'summary' ? ' is-active' : ''}`}
              onClick={() =>
                setLogicChainDensity(rootPath, activeChain.id, 'summary')
              }
            >
              摘要
            </button>
            <button
              type="button"
              className={`lc-segment-btn${activeChain.density === 'compact' ? ' is-active' : ''}`}
              onClick={() =>
                setLogicChainDensity(rootPath, activeChain.id, 'compact')
              }
            >
              紧凑
            </button>
          </div>

          <button
            type="button"
            className="lc-btn"
            disabled={activeChain.nodes.length === 0}
            title="按逻辑拓扑顺序自动整理节点层级"
            onClick={handleAutoLayout}
          >
            整理布局
          </button>

          <button
            type="button"
            className="lc-btn lc-zoom-btn"
            title="自适应居中显示整条逻辑链"
            onClick={() => fitView()}
          >
            {Math.round(viewport.zoom * 100)}%
          </button>
        </div>
      </header>

      {/* Infinite Directed Flow Canvas */}
      <div
        ref={viewportRef}
        className={`lc-canvas-viewport${isPanning ? ' is-panning' : ''}${connectDraft ? ' is-connecting' : ''}`}
        data-logic-chain-drop-zone="true"
        style={{
          backgroundSize: `${gridSpacing}px ${gridSpacing}px`,
          backgroundPosition: `${viewport.x % gridSpacing}px ${viewport.y % gridSpacing}px`,
        }}
        onPointerDown={handleViewportPointerDown}
        onPointerMove={handleViewportPointerMove}
        onPointerUp={handleViewportPointerUp}
        onPointerCancel={() => {
          gestureRef.current = null;
          setIsPanning(false);
          setDragPreview(null);
          setConnectDraft(null);
        }}
      >
        {activeChain.nodes.length === 0 && (
          <div
            className="lc-empty-card"
            onPointerDown={(e) => e.stopPropagation()}
          >
            <span className="lc-empty-kicker">LOGIC FLOW · 非反链传导导图</span>
            <h3>把笔记按逻辑传导顺序串起来</h3>
            <p>
              直接从左侧目录<strong>拖入笔记</strong>，或点击上方「+
              添加笔记」并从节点端口拖线连接。
              连线仅保存在逻辑导图元数据中，不会修改 Markdown
              正文，也不计入反链接。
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
                  const node = addConceptNodeToChain(rootPath, activeChain.id, {
                    title: '核心前提 / 公理',
                    takeaway: '在此写下整条推导链的出发点',
                  });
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
                  {folderSummaries.slice(0, 5).map(({ folder, docs }) => (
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

        {/* World Space */}
        <div
          className="lc-world"
          style={{
            transform: `translate(${Math.round(viewport.x)}px, ${Math.round(viewport.y)}px) scale(${viewport.zoom})`,
          }}
        >
          {/* Directed Edges SVG Layer */}
          <svg className="lc-edges-svg" aria-hidden="true">
            <defs>
              <marker
                id={`lc-arrow-${markerId}`}
                viewBox="0 0 10 10"
                refX="8.5"
                refY="5"
                markerWidth="6.5"
                markerHeight="6.5"
                orient="auto"
              >
                <path d="M 0 1.2 L 9 5 L 0 8.8 z" className="lc-arrow-head" />
              </marker>
              <marker
                id={`lc-arrow-hi-${markerId}`}
                viewBox="0 0 10 10"
                refX="8.5"
                refY="5"
                markerWidth="6.5"
                markerHeight="6.5"
                orient="auto"
              >
                <path
                  d="M 0 1.2 L 9 5 L 0 8.8 z"
                  className="lc-arrow-head is-highlight"
                />
              </marker>
            </defs>

            {activeChain.edges.map((edge) => {
              const fromPos = nodePosMap.get(edge.fromId);
              const toPos = nodePosMap.get(edge.toId);
              if (!fromPos || !toPos) return null;
              const { d } = computeLogicEdgeCurve(
                fromPos,
                toPos,
                cardDim.width,
                cardDim.height,
                activeChain.direction,
              );
              const isSelected = edge.id === selectedEdgeId;
              const isLineageHit =
                lineage?.highlightedEdgeIds.has(edge.id) ?? false;
              const isDimmed = Boolean(lineage && !isLineageHit && !isSelected);
              const useHiMarker = isSelected || isLineageHit;

              return (
                <g key={edge.id}>
                  <path
                    d={d}
                    className="lc-edge-hit"
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      setSelectedEdgeId(edge.id);
                      setSelectedNodeId(null);
                    }}
                  />
                  <path
                    d={d}
                    className={`lc-edge-path${isSelected ? ' is-selected' : ''}${isLineageHit ? ' is-lineage' : ''}${isDimmed ? ' is-dimmed' : ''}`}
                    strokeDasharray={edge.dashed ? '6 4' : undefined}
                    markerEnd={`url(#${useHiMarker ? `lc-arrow-hi-${markerId}` : `lc-arrow-${markerId}`})`}
                  />
                </g>
              );
            })}

            {liveConnectCurve && (
              <path
                d={liveConnectCurve}
                className="lc-edge-draft"
                markerEnd={`url(#lc-arrow-hi-${markerId})`}
              />
            )}
          </svg>

          {/* Edge Relation Pills */}
          {activeChain.edges.map((edge) => {
            const fromPos = nodePosMap.get(edge.fromId);
            const toPos = nodePosMap.get(edge.toId);
            if (!fromPos || !toPos) return null;
            const { midX, midY } = computeLogicEdgeCurve(
              fromPos,
              toPos,
              cardDim.width,
              cardDim.height,
              activeChain.direction,
            );
            const label =
              edge.label?.trim() || LOGIC_CHAIN_RELATION_LABEL[edge.relation];
            const isSelected = edge.id === selectedEdgeId;
            const isLineageHit =
              lineage?.highlightedEdgeIds.has(edge.id) ?? false;
            const isDimmed = Boolean(lineage && !isLineageHit && !isSelected);

            return (
              <button
                key={`pill-${edge.id}`}
                type="button"
                className={`lc-edge-pill${isSelected ? ' is-selected' : ''}${isLineageHit ? ' is-lineage' : ''}${isDimmed ? ' is-dimmed' : ''}`}
                style={{ left: midX, top: midY }}
                onPointerDown={(e) => {
                  e.stopPropagation();
                  setSelectedEdgeId(edge.id);
                  setSelectedNodeId(null);
                }}
              >
                {label}
              </button>
            );
          })}

          {/* Node Cards */}
          {activeChain.nodes.map((node) => {
            const pos = nodePosMap.get(node.id) ?? { x: node.x, y: node.y };
            const liveDoc =
              node.kind === 'doc' && node.docPath
                ? docByPath.get(node.docPath)
                : undefined;
            const displayTitle = liveDoc?.title ?? node.title;
            const folderLabel = liveDoc
              ? normalizeKnowledgeFolderPath(liveDoc.category) || UNFILED_FOLDER
              : node.kind === 'doc'
                ? '文档已移动或未找到'
                : '逻辑结论卡';
            const digest =
              node.kind === 'doc' && node.docPath
                ? digestByPath.get(node.docPath)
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

            return (
              <article
                key={node.id}
                className={`lc-node-card tone-${node.tone} is-${activeChain.density}${node.kind === 'concept' ? ' is-concept' : ''}${isSelected ? ' is-selected' : ''}${isUpstream ? ' is-upstream' : ''}${isDownstream ? ' is-downstream' : ''}${isDimmed ? ' is-dimmed' : ''}${isWireTarget ? ' is-wire-target' : ''}`}
                style={{
                  left: pos.x,
                  top: pos.y,
                  width: cardDim.width,
                  minHeight: cardDim.height,
                }}
                onPointerDown={(e) => handleNodePointerDown(e, node)}
                onMouseEnter={() => setHoveredNodeId(node.id)}
                onMouseLeave={() =>
                  setHoveredNodeId((cur) => (cur === node.id ? null : cur))
                }
                onDoubleClick={(e) => {
                  e.stopPropagation();
                  if (node.kind === 'doc' && node.docPath) {
                    onOpenDocument(liveDoc?.relativePath ?? node.docPath);
                  }
                }}
              >
                <div className="lc-node-head">
                  <div className="lc-node-title-wrap">
                    {node.stageTag?.trim() && (
                      <span className="lc-node-stage">{node.stageTag}</span>
                    )}
                    <span className="lc-node-kind-badge">
                      {node.kind === 'doc' ? 'DOC' : 'NOTE'}
                    </span>
                    <h4 className="lc-node-title" title={displayTitle}>
                      {displayTitle}
                    </h4>
                  </div>

                  {node.kind === 'doc' && node.docPath && (
                    <div
                      className="lc-node-quick-actions"
                      onPointerDown={(e) => e.stopPropagation()}
                    >
                      {!isSplitPane && onSplitOpenDocument && (
                        <button
                          type="button"
                          className="lc-node-icon-btn"
                          title="左右分屏：左侧看导图，右侧读此笔记"
                          onClick={() =>
                            onSplitOpenDocument(
                              liveDoc?.relativePath ?? node.docPath!,
                            )
                          }
                        >
                          分屏
                        </button>
                      )}
                      <button
                        type="button"
                        className="lc-node-icon-btn"
                        title={
                          isSplitPane
                            ? '在相邻窗格打开此笔记'
                            : '打开此笔记（或双击卡片）'
                        }
                        onClick={() =>
                          onOpenDocument(liveDoc?.relativePath ?? node.docPath!)
                        }
                      >
                        打开
                      </button>
                    </div>
                  )}
                </div>

                {activeChain.density === 'summary' && (
                  <div className="lc-node-body">
                    {node.takeaway?.trim() ? (
                      <p className="lc-node-takeaway">{node.takeaway}</p>
                    ) : digest?.lead ? (
                      <p className="lc-node-lead">{digest.lead}</p>
                    ) : (
                      <p className="lc-node-placeholder">
                        {node.kind === 'doc'
                          ? '选中卡片可填写本节核心结论'
                          : '点击下方编辑栏写下中间推导结论'}
                      </p>
                    )}

                    {digest && digest.headings.length > 0 && (
                      <div className="lc-node-headings">
                        {digest.headings.slice(0, 2).map((h, i) => (
                          <span key={i} className="lc-node-heading-chip">
                            {h}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                <div className="lc-node-foot">
                  <span className="lc-node-folder">{folderLabel}</span>
                  {(isUpstream || isDownstream) && (
                    <span
                      className={`lc-node-lineage-tag${isUpstream ? ' is-up' : ' is-down'}`}
                    >
                      {isUpstream ? '前置' : '推导'}
                    </span>
                  )}
                </div>

                {/* Input & Output Ports */}
                <span
                  className={`lc-port lc-port-in is-${activeChain.direction.toLowerCase()}`}
                  aria-hidden="true"
                />
                <button
                  type="button"
                  className={`lc-port lc-port-out is-${activeChain.direction.toLowerCase()}`}
                  title="从此拖出传导连线到下一个笔记节点"
                  aria-label={`从 ${displayTitle} 拖出传导连线`}
                  onPointerDown={(e) => handleStartConnect(e, node)}
                />
              </article>
            );
          })}
        </div>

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
              placeholder="写一句核心结论（例如：换到特征基下把矩阵解耦为独立缩放）…"
              value={selectedNode.takeaway ?? ''}
              onChange={(e) =>
                updateLogicNode(rootPath, activeChain.id, selectedNode.id, {
                  takeaway: e.target.value,
                })
              }
            />
            <div className="lc-tone-dots" role="group" aria-label="节点色标">
              {LOGIC_CHAIN_TONES.map((tone) => (
                <button
                  key={tone.id}
                  type="button"
                  className={`lc-tone-dot tone-${tone.id}${selectedNode.tone === tone.id ? ' is-active' : ''}`}
                  title={tone.label}
                  aria-label={`色标：${tone.label}`}
                  onClick={() =>
                    updateLogicNode(rootPath, activeChain.id, selectedNode.id, {
                      tone: tone.id,
                    })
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
            <div className="lc-segment" role="group" aria-label="传导关系类型">
              {LOGIC_CHAIN_RELATIONS.map((rel) => (
                <button
                  key={rel.id}
                  type="button"
                  className={`lc-segment-btn${selectedEdge.relation === rel.id ? ' is-active' : ''}`}
                  onClick={() =>
                    updateLogicEdge(rootPath, activeChain.id, selectedEdge.id, {
                      relation: rel.id,
                      dashed: rel.dashedDefault ?? selectedEdge.dashed,
                    })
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
    </section>
  );
}
