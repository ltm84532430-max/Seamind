import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useId,
  useLayoutEffect,
  type CSSProperties,
  type PointerEvent as PE,
} from 'react';
import {
  analyzePlanArchitecture,
  canvasGroupTones,
  canvasSides,
  connect,
  createGroupAroundNodes,
  findNodesInGroup,
  newGroup,
  newNode,
  NODE_CARD_HEIGHT,
  NODE_CARD_WIDTH,
  relations,
  withoutGroup,
  withoutNodes,
  type CanvasGroupTone,
  type CanvasSide,
  type CodeLanguage,
  type EngineeringEdge,
  type EngineeringGroup,
  type EngineeringNode,
  type EngineeringPlan,
} from './model';
import { names } from './templates';
import {
  captureGroupMemberships,
  fitGroupsToMembers,
  inferBlueprintEdgeSides,
  type LayoutDirection,
} from './studio-layout';
import type { ChangePlan } from './drafts';
import {
  computeEdgePath,
  getNodeAnchorPoint,
  pickNearestSide,
  rectIntersects,
} from '../../whiteboard/whiteboard-geometry';
import {
  IconAlert,
  IconCheck,
  IconChevron,
  IconClose,
  IconCursor,
  IconFileCode,
  IconFit,
  IconGroupBox,
  IconHand,
  IconLayout,
  IconLink,
  IconMarquee,
  IconMinus,
  IconPlus,
  IconRedo,
  IconSplit,
  IconTrash,
  IconUndo,
} from './icons';
import {
  CANVAS_QUICK_NODE_PRESETS,
  resolveStudioNodeIcon,
  resolveStudioNodeLanguageIcon,
  StudioNodeIcon,
  type CanvasQuickNodePreset,
} from './node-icons';

const width = NODE_CARD_WIDTH;
const height = NODE_CARD_HEIGHT;
const QUICK_SECTIONS = [
  '脚本逻辑块',
  '数据库与存储',
  '服务与架构',
  '语言与交付',
  '408 硬件与网络',
] as const;

const GROUP_TONE_LABELS: Record<CanvasGroupTone, string> = {
  neutral: '中性石板',
  sapphire: '海蓝',
  emerald: '翠绿',
  amber: '琥珀',
  violet: '绛紫',
  rose: '绯红',
};

type View = { x: number; y: number; scale: number };
type Point = { x: number; y: number };
type CanvasTool = 'select' | 'marquee' | 'pan' | 'edge' | 'group';

type DragSession =
  | {
      kind: 'pan';
      startX: number;
      startY: number;
      view: View;
    }
  | {
      kind: 'nodes';
      ids: Set<string>;
      startX: number;
      startY: number;
      dx: number;
      dy: number;
    }
  | {
      kind: 'marquee';
      startWorld: Point;
      currWorld: Point;
      additive: boolean;
    }
  | {
      kind: 'group-draw';
      startWorld: Point;
      currWorld: Point;
    }
  | {
      kind: 'group-move';
      groupId: string;
      memberIds: Set<string>;
      startX: number;
      startY: number;
      dx: number;
      dy: number;
    }
  | {
      kind: 'group-resize';
      groupId: string;
      startX: number;
      startY: number;
      origWidth: number;
      origHeight: number;
      dw: number;
      dh: number;
    };

type PortDragSession = {
  fromId: string;
  fromSide: CanvasSide;
  startClientX: number;
  startClientY: number;
  moved: boolean;
  cursorWorld: Point;
  snapNodeId: string | null;
  snapSide: CanvasSide | null;
};

function oppositeSide(side: CanvasSide): CanvasSide {
  switch (side) {
    case 'top':
      return 'bottom';
    case 'bottom':
      return 'top';
    case 'left':
      return 'right';
    case 'right':
      return 'left';
  }
}

function nextStage(stage: EngineeringNode['stage']): EngineeringNode['stage'] {
  if (stage === '待实现') return '进行中';
  if (stage === '进行中') return '已完成';
  return '待实现';
}

function inferEdgeSides(a: Point, b: Point): [CanvasSide, CanvasSide] {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  if (Math.abs(dx) >= Math.abs(dy)) {
    return dx >= 0 ? ['right', 'left'] : ['left', 'right'];
  }
  return dy >= 0 ? ['bottom', 'top'] : ['top', 'bottom'];
}

function normalizeBox(a: Point, b: Point) {
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return {
    x,
    y,
    width: Math.abs(b.x - a.x),
    height: Math.abs(b.y - a.y),
  };
}

function isEditableTarget(el: EventTarget | null): boolean {
  if (!(el instanceof HTMLElement)) return false;
  if (el.isContentEditable) return true;
  if (el.closest('.cm-editor')) return true;
  const tag = el.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
}

export default function Canvas({
  plan,
  change,
  selected,
  select,
  open,
  split,
  toggle,
  close,
  notify,
  defaultLanguage,
  fitNonce,
  layoutRequest,
  canUndo,
  canRedo,
  onUndo,
}: {
  plan: EngineeringPlan;
  change: ChangePlan;
  selected: string;
  select: (id: string) => void;
  open: (n: EngineeringNode) => void;
  split: boolean;
  toggle: () => void;
  close: () => void;
  notify: (message: string) => void;
  defaultLanguage?: CodeLanguage;
  fitNonce?: number;
  layoutRequest?: {
    nonce: number;
    direction: LayoutDirection;
    algorithm: 'layered' | 'elk';
  } | null;
  canUndo?: boolean;
  canRedo?: boolean;
  onUndo?: (redo?: boolean) => void;
}) {
  const uid = useId().replace(/:/g, '');
  const boardRef = useRef<HTMLElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const addMenuRef = useRef<HTMLDivElement>(null);

  const [view, setView] = useState<View>({ x: 0, y: 0, scale: 1 });
  const [tool, setTool] = useState<CanvasTool>('select');
  const [spacePan, setSpacePan] = useState(false);
  const [linkFrom, setLinkFrom] = useState('');
  const [kind, setKind] = useState<EngineeringEdge['kind']>('调用');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() =>
    selected ? new Set([selected]) : new Set(),
  );
  const [selectedGroupId, setSelectedGroupId] = useState<string | null>(null);
  const [editingGroupId, setEditingGroupId] = useState<string | null>(null);
  const [editingGroupTitle, setEditingGroupTitle] = useState('');
  const [selectedEdge, setSelectedEdge] = useState<number | null>(null);
  const [highlightIssues, setHighlightIssues] = useState(false);
  const [addMenuOpen, setAddMenuOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [drag, setDrag] = useState<DragSession | null>(null);
  const [portDrag, setPortDrag] = useState<PortDragSession | null>(null);

  const groups = plan.groups ?? [];
  const byId = useMemo(
    () => new Map(plan.nodes.map((n) => [n.id, n])),
    [plan.nodes],
  );
  const issues = useMemo(() => analyzePlanArchitecture(plan), [plan]);
  const issueNodeIds = useMemo(
    () => new Set(issues.flatMap((i) => i.nodeIds)),
    [issues],
  );
  const activeEdge =
    selectedEdge !== null ? (plan.edges[selectedEdge] ?? null) : null;
  const activeGroup =
    selectedGroupId !== null
      ? (groups.find((g) => g.id === selectedGroupId) ?? null)
      : null;

  // Keep local multi-selection aligned when sidebar selection changes or nodes disappear.
  useEffect(() => {
    setSelectedIds((prev) => {
      const cleaned = new Set([...prev].filter((id) => byId.has(id)));
      if (selected && byId.has(selected)) {
        if (cleaned.size <= 1) return new Set([selected]);
        cleaned.add(selected);
        return cleaned;
      }
      if (!selected && cleaned.size === 1) return new Set();
      return cleaned;
    });
  }, [selected, byId]);

  useEffect(() => {
    if (selectedGroupId && !groups.some((g) => g.id === selectedGroupId)) {
      setSelectedGroupId(null);
    }
  }, [groups, selectedGroupId]);

  useEffect(() => {
    if (selectedEdge !== null && !plan.edges[selectedEdge]) {
      setSelectedEdge(null);
    }
  }, [plan.edges, selectedEdge]);

  function clientToWorld(clientX: number, clientY: number): Point {
    const rect = box.current?.getBoundingClientRect();
    if (!rect) return { x: 0, y: 0 };
    return {
      x: (clientX - rect.left - view.x) / view.scale,
      y: (clientY - rect.top - view.y) / view.scale,
    };
  }

  function location(n: EngineeringNode): Point {
    if (drag?.kind === 'nodes' && drag.ids.has(n.id)) {
      return { x: n.x + drag.dx, y: n.y + drag.dy };
    }
    if (drag?.kind === 'group-move' && drag.memberIds.has(n.id)) {
      return { x: n.x + drag.dx, y: n.y + drag.dy };
    }
    return { x: n.x, y: n.y };
  }

  function groupRect(g: EngineeringGroup) {
    if (drag?.kind === 'group-move' && drag.groupId === g.id) {
      return { ...g, x: g.x + drag.dx, y: g.y + drag.dy };
    }
    if (drag?.kind === 'group-resize' && drag.groupId === g.id) {
      return {
        ...g,
        width: Math.max(180, drag.origWidth + drag.dw),
        height: Math.max(120, drag.origHeight + drag.dh),
      };
    }
    return g;
  }

  function focusBoard() {
    boardRef.current?.focus({ preventScroll: true });
  }

  function clearSelections() {
    setSelectedIds(new Set());
    setSelectedGroupId(null);
    setSelectedEdge(null);
    setLinkFrom('');
    select('');
  }

  function setSingleNode(id: string) {
    setSelectedIds(new Set([id]));
    setSelectedGroupId(null);
    setSelectedEdge(null);
    select(id);
  }

  function groupSelectedNodes() {
    const ids = [...selectedIds].filter((id) => byId.has(id));
    if (!ids.length) {
      setTool('group');
      notify('拖动绘制分组框，或单击画布空白处创建分组。');
      return;
    }
    let created: EngineeringGroup | null = null;
    change((p) => {
      const res = createGroupAroundNodes(p, ids);
      created = res.group;
      return res.plan;
    });
    if (created) {
      setSelectedGroupId((created as EngineeringGroup).id);
      setSelectedIds(new Set());
      select('');
      setTool('select');
    }
  }

  function deleteSelection(includeGroupMembers = false) {
    if (selectedEdge !== null) {
      const idx = selectedEdge;
      change((p) => ({
        ...p,
        edges: p.edges.filter((_, i) => i !== idx),
      }));
      setSelectedEdge(null);
      return;
    }
    if (selectedGroupId) {
      const gid = selectedGroupId;
      change((p) => withoutGroup(p, gid, includeGroupMembers));
      setSelectedGroupId(null);
      if (includeGroupMembers) {
        setSelectedIds(new Set());
        select('');
      }
      return;
    }
    const ids = new Set(
      [...selectedIds, ...(selected ? [selected] : [])].filter((id) =>
        byId.has(id),
      ),
    );
    if (ids.size > 0) {
      change((p) => withoutNodes(p, ids));
      setSelectedIds(new Set());
      select('');
    }
  }

  // Close quick-add popover on outside click / Escape.
  useEffect(() => {
    if (!addMenuOpen) return;
    const onPointerDown = (ev: PointerEvent) => {
      if (
        ev.target instanceof Node &&
        !addMenuRef.current?.contains(ev.target)
      ) {
        setAddMenuOpen(false);
      }
    };
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') setAddMenuOpen(false);
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [addMenuOpen]);

  // Canvas keyboard shortcuts (Delete/Backspace, Ctrl+G, V/L/H/C/G, Space pan, Escape, Undo/Redo).
  useEffect(() => {
    const onKeyDown = (ev: KeyboardEvent) => {
      if (
        isEditableTarget(ev.target) ||
        isEditableTarget(document.activeElement)
      ) {
        return;
      }
      // In split mode, guard shortcuts so typing inside the sidebar never collides with canvas.
      const activeEl = document.activeElement;
      if (
        activeEl instanceof HTMLElement &&
        activeEl.closest('.es-panel') &&
        !activeEl.closest('.es-board')
      ) {
        return;
      }

      if (ev.code === 'Space' && !ev.repeat) {
        ev.preventDefault();
        setSpacePan(true);
        return;
      }

      if (ev.key === 'Delete' || ev.key === 'Backspace') {
        const hasTarget =
          selectedEdge !== null ||
          selectedGroupId !== null ||
          selectedIds.size > 0 ||
          (!!selected && byId.has(selected));
        if (hasTarget) {
          ev.preventDefault();
          deleteSelection(ev.shiftKey);
        }
        return;
      }

      if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'g') {
        if (selectedIds.size >= 1) {
          ev.preventDefault();
          groupSelectedNodes();
        }
        return;
      }

      if (
        (ev.ctrlKey || ev.metaKey) &&
        ev.key.toLowerCase() === 'z' &&
        onUndo &&
        activeEl instanceof HTMLElement &&
        activeEl.closest('.es-board')
      ) {
        ev.preventDefault();
        onUndo(ev.shiftKey);
        return;
      }

      if (ev.ctrlKey || ev.metaKey || ev.altKey) return;

      const lower = ev.key.toLowerCase();
      if (lower === 'v') {
        setTool('select');
        setLinkFrom('');
      } else if (lower === 'l') {
        setTool('marquee');
        setLinkFrom('');
      } else if (lower === 'h') {
        setTool('pan');
        setLinkFrom('');
      } else if (lower === 'c') {
        setTool((prev) => (prev === 'edge' ? 'select' : 'edge'));
        setLinkFrom('');
      } else if (lower === 'g') {
        if (selectedIds.size >= 1) groupSelectedNodes();
        else setTool((prev) => (prev === 'group' ? 'select' : 'group'));
      } else if (ev.key === 'Escape') {
        setAddMenuOpen(false);
        setPortDrag(null);
        setDrag(null);
        setLinkFrom('');
        setTool('select');
        clearSelections();
      }
    };

    const onKeyUp = (ev: KeyboardEvent) => {
      if (ev.code === 'Space') setSpacePan(false);
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  });

  function zoom(factor: number, cx?: number, cy?: number) {
    const x = cx ?? (box.current?.clientWidth ?? 0) / 2;
    const y = cy ?? (box.current?.clientHeight ?? 0) / 2;
    setView((v) => {
      const scale = Math.min(2, Math.max(0.16, v.scale * factor));
      return {
        x: x - ((x - v.x) * scale) / v.scale,
        y: y - ((y - v.y) * scale) / v.scale,
        scale,
      };
    });
  }

  function fit(
    nodes: readonly EngineeringNode[],
    fitGroups: readonly EngineeringGroup[] = groups,
  ) {
    const el = box.current;
    if (!el || (!nodes.length && !fitGroups.length)) return;
    const xs = [...nodes.map((n) => n.x), ...fitGroups.map((g) => g.x)];
    const ys = [...nodes.map((n) => n.y), ...fitGroups.map((g) => g.y)];
    const maxXs = [
      ...nodes.map((n) => n.x + width),
      ...fitGroups.map((g) => g.x + g.width),
    ];
    const maxYs = [
      ...nodes.map((n) => n.y + height),
      ...fitGroups.map((g) => g.y + g.height),
    ];
    const x = Math.min(...xs) - 32;
    const y = Math.min(...ys) - 56;
    const w = Math.max(...maxXs) - x + 32;
    const h = Math.max(...maxYs) - y + 36;
    const scale = Math.max(
      0.08,
      Math.min(1, (el.clientWidth - 48) / w, (el.clientHeight - 64) / h),
    );
    setView({
      x: (el.clientWidth - w * scale) / 2 - x * scale,
      y: (el.clientHeight - h * scale) / 2 - y * scale,
      scale,
    });
  }

  const latestNodes = useRef(plan.nodes);
  latestNodes.current = plan.nodes;
  const latestGroups = useRef(groups);
  latestGroups.current = groups;
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    fit(plan.nodes, groups);
    const resize = new ResizeObserver(() =>
      fit(latestNodes.current, latestGroups.current),
    );
    resize.observe(el);
    return () => resize.disconnect();
  }, [!!plan.nodes.length || !!groups.length]);

  useEffect(() => {
    if (!fitNonce) return;
    const raf = window.requestAnimationFrame(() =>
      fit(latestNodes.current, latestGroups.current),
    );
    return () => window.cancelAnimationFrame(raf);
  }, [fitNonce]);

  useEffect(() => {
    if (!layoutRequest?.nonce) return;
    if (layoutRequest.algorithm === 'elk') {
      void layout(layoutRequest.direction);
    }
  }, [layoutRequest?.nonce]);

  async function layout(explicitDirection?: LayoutDirection) {
    setBusy(true);
    try {
      const direction: LayoutDirection =
        explicitDirection ??
        ((box.current?.clientWidth ?? 0) < (box.current?.clientHeight ?? 0)
          ? 'DOWN'
          : 'RIGHT');
      const memberships = captureGroupMemberships(groups, plan.nodes);
      const { runElkEngine } =
        await import('../logic-graph/algorithms/elk-layout-adapter');
      const result = await runElkEngine({
        id: 'root',
        layoutOptions: {
          'elk.algorithm': 'layered',
          'elk.direction': direction,
          'elk.spacing.nodeNode': '34',
          'elk.layered.spacing.nodeNodeBetweenLayers': '82',
          'elk.separateConnectedComponents': 'true',
        },
        children: plan.nodes.map((n) => ({ id: n.id, width, height })),
        edges: plan.edges
          .filter((e) => byId.has(e.from) && byId.has(e.to))
          .map((e, i) => ({
            id: 'e' + i,
            sources: [e.from],
            targets: [e.to],
          })),
      });
      if (!box.current) return;
      const coords = new Map(result.children?.map((c) => [c.id, c]));
      const nodes = plan.nodes.map((n) => ({
        ...n,
        x: Math.round(coords.get(n.id)?.x ?? n.x),
        y: Math.round(coords.get(n.id)?.y ?? n.y),
      }));
      const nextGroups = fitGroupsToMembers(groups, nodes, memberships);
      const nextEdges = inferBlueprintEdgeSides(
        nodes,
        plan.edges,
        direction,
        true,
      );
      change((p) =>
        p === plan
          ? {
              ...p,
              nodes,
              edges: nextEdges,
              groups: nextGroups.length ? nextGroups : undefined,
            }
          : p,
      );
      fit(nodes, nextGroups);
    } catch {
      notify('布局失败，保留当前节点位置。');
    } finally {
      setBusy(false);
    }
  }

  function avoidOverlap(
    origin: Point,
    axis: 'vertical' | 'horizontal' = 'vertical',
  ): Point {
    const pt = { x: Math.round(origin.x), y: Math.round(origin.y) };
    let guard = 0;
    while (
      guard < 40 &&
      plan.nodes.some(
        (n) =>
          Math.abs(n.x - pt.x) < width - 8 && Math.abs(n.y - pt.y) < height - 6,
      )
    ) {
      if (axis === 'vertical') pt.y += height + 18;
      else pt.x += width + 22;
      guard += 1;
    }
    return pt;
  }

  function addNodeAtClient(
    clientOffsetX: number,
    clientOffsetY: number,
    preset?: CanvasQuickNodePreset,
  ) {
    const base = avoidOverlap({
      x: (clientOffsetX - view.x) / view.scale - width / 2,
      y: (clientOffsetY - view.y) / view.scale - height / 2,
    });
    const resolvedGroup =
      preset?.section === '脚本逻辑块' && defaultLanguage
        ? names[defaultLanguage]
        : (preset?.group ??
          (defaultLanguage ? names[defaultLanguage] : '实现'));
    const node = {
      ...newNode(
        preset?.title ?? '新模块',
        plan.nodes.length,
        resolvedGroup,
        preset?.note ?? '',
        preset?.icon,
      ),
      ...base,
    };
    change((p) => ({ ...p, nodes: [...p.nodes, node] }));
    setSingleNode(node.id);
    setAddMenuOpen(false);
    focusBoard();
  }

  function spawnAdjacentFromPort(source: EngineeringNode, side: CanvasSide) {
    const gapX = 62;
    const gapY = 48;
    const raw: Point =
      side === 'right'
        ? { x: source.x + width + gapX, y: source.y }
        : side === 'left'
          ? { x: source.x - width - gapX, y: source.y }
          : side === 'bottom'
            ? { x: source.x, y: source.y + height + gapY }
            : { x: source.x, y: source.y - height - gapY };
    const pos = avoidOverlap(
      raw,
      side === 'left' || side === 'right' ? 'vertical' : 'horizontal',
    );
    const created: EngineeringNode = {
      ...newNode(
        '后续节点',
        plan.nodes.length,
        source.group || '实现',
        '',
        source.icon,
      ),
      ...pos,
    };
    const edge: EngineeringEdge = {
      from: source.id,
      to: created.id,
      kind,
      fromSide: side,
      toSide: oppositeSide(side),
    };
    change((p) => connect({ ...p, nodes: [...p.nodes, created] }, edge));
    setSingleNode(created.id);
    focusBoard();
  }

  function findSnapTarget(
    fromId: string,
    worldPt: Point,
  ): { nodeId: string; side: CanvasSide } | null {
    const pad = 22;
    let best: { nodeId: string; side: CanvasSide; dist: number } | null = null;
    for (const n of plan.nodes) {
      if (n.id === fromId) continue;
      if (
        worldPt.x >= n.x - pad &&
        worldPt.x <= n.x + width + pad &&
        worldPt.y >= n.y - pad &&
        worldPt.y <= n.y + height + pad
      ) {
        const rect = { x: n.x, y: n.y, width, height };
        const side = pickNearestSide(rect, worldPt);
        const anchor = getNodeAnchorPoint(rect, side);
        const dist = Math.hypot(worldPt.x - anchor.x, worldPt.y - anchor.y);
        if (!best || dist < best.dist) {
          best = { nodeId: n.id, side, dist };
        }
      }
    }
    return best ? { nodeId: best.nodeId, side: best.side } : null;
  }

  // ── Pointer Handlers: Blank Canvas ────────────────────────────────────────
  function onWorldPointerDown(e: PE<HTMLDivElement>) {
    focusBoard();
    setAddMenuOpen(false);
    setEditingGroupId(null);

    // Middle mouse button or Space or Pan mode -> Pan viewport
    if (e.button === 1 || spacePan || tool === 'pan') {
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
      setDrag({ kind: 'pan', startX: e.clientX, startY: e.clientY, view });
      return;
    }
    if (e.button !== 0) return;

    const worldPt = clientToWorld(e.clientX, e.clientY);

    if (tool === 'group') {
      e.currentTarget.setPointerCapture(e.pointerId);
      setDrag({ kind: 'group-draw', startWorld: worldPt, currWorld: worldPt });
      return;
    }

    if (tool === 'marquee' || e.shiftKey) {
      e.currentTarget.setPointerCapture(e.pointerId);
      setSelectedGroupId(null);
      setSelectedEdge(null);
      setDrag({
        kind: 'marquee',
        startWorld: worldPt,
        currWorld: worldPt,
        additive: e.shiftKey && tool === 'marquee',
      });
      return;
    }

    // Default select mode on blank canvas: clear selection and drag-to-pan effortlessly
    clearSelections();
    e.currentTarget.setPointerCapture(e.pointerId);
    setDrag({ kind: 'pan', startX: e.clientX, startY: e.clientY, view });
  }

  function onWorldPointerMove(e: PE<HTMLDivElement>) {
    if (!drag) return;
    const dxScreen = e.clientX - ('startX' in drag ? drag.startX : 0);
    const dyScreen = e.clientY - ('startY' in drag ? drag.startY : 0);

    if (drag.kind === 'pan') {
      setView({
        ...drag.view,
        x: drag.view.x + dxScreen,
        y: drag.view.y + dyScreen,
      });
      return;
    }
    if (drag.kind === 'nodes') {
      setDrag({
        ...drag,
        dx: dxScreen / view.scale,
        dy: dyScreen / view.scale,
      });
      return;
    }
    if (drag.kind === 'group-move') {
      setDrag({
        ...drag,
        dx: dxScreen / view.scale,
        dy: dyScreen / view.scale,
      });
      return;
    }
    if (drag.kind === 'group-resize') {
      setDrag({
        ...drag,
        dw: dxScreen / view.scale,
        dh: dyScreen / view.scale,
      });
      return;
    }
    if (drag.kind === 'marquee' || drag.kind === 'group-draw') {
      setDrag({ ...drag, currWorld: clientToWorld(e.clientX, e.clientY) });
    }
  }

  function finishDrag() {
    if (!drag) return;
    if (
      drag.kind === 'nodes' &&
      (Math.abs(drag.dx) > 0.5 || Math.abs(drag.dy) > 0.5)
    ) {
      const { ids, dx, dy } = drag;
      change((p) => ({
        ...p,
        nodes: p.nodes.map((n) =>
          ids.has(n.id)
            ? { ...n, x: Math.round(n.x + dx), y: Math.round(n.y + dy) }
            : n,
        ),
      }));
    } else if (
      drag.kind === 'group-move' &&
      (Math.abs(drag.dx) > 0.5 || Math.abs(drag.dy) > 0.5)
    ) {
      const { groupId, memberIds, dx, dy } = drag;
      change((p) => ({
        ...p,
        groups: (p.groups ?? []).map((g) =>
          g.id === groupId
            ? { ...g, x: Math.round(g.x + dx), y: Math.round(g.y + dy) }
            : g,
        ),
        nodes: p.nodes.map((n) =>
          memberIds.has(n.id)
            ? { ...n, x: Math.round(n.x + dx), y: Math.round(n.y + dy) }
            : n,
        ),
      }));
    } else if (
      drag.kind === 'group-resize' &&
      (Math.abs(drag.dw) > 0.5 || Math.abs(drag.dh) > 0.5)
    ) {
      const { groupId, origWidth, origHeight, dw, dh } = drag;
      change((p) => ({
        ...p,
        groups: (p.groups ?? []).map((g) =>
          g.id === groupId
            ? {
                ...g,
                width: Math.max(180, Math.round(origWidth + dw)),
                height: Math.max(120, Math.round(origHeight + dh)),
              }
            : g,
        ),
      }));
    } else if (drag.kind === 'marquee') {
      const boxRect = normalizeBox(drag.startWorld, drag.currWorld);
      if (boxRect.width > 4 || boxRect.height > 4) {
        const hits = plan.nodes
          .filter((n) =>
            rectIntersects(boxRect, { x: n.x, y: n.y, width, height }),
          )
          .map((n) => n.id);
        const next = drag.additive ? new Set(selectedIds) : new Set<string>();
        for (const id of hits) next.add(id);
        setSelectedIds(next);
        select(next.size === 1 ? [...next][0] : '');
        if (next.size > 0 && tool === 'marquee') setTool('select');
      }
    } else if (drag.kind === 'group-draw') {
      const rect = normalizeBox(drag.startWorld, drag.currWorld);
      const created =
        rect.width < 20 && rect.height < 20
          ? newGroup('逻辑分组', {
              x: drag.startWorld.x - 140,
              y: drag.startWorld.y - 95,
              width: 280,
              height: 190,
            })
          : newGroup('逻辑分组', {
              x: rect.x,
              y: rect.y,
              width: Math.max(180, rect.width),
              height: Math.max(120, rect.height),
            });
      change((p) => ({ ...p, groups: [...(p.groups ?? []), created] }));
      setSelectedGroupId(created.id);
      setSelectedIds(new Set());
      select('');
      setTool('select');
    }
    setDrag(null);
  }

  // ── Pointer Handlers: Node Card ───────────────────────────────────────────
  function onNodePointerDown(e: PE<HTMLDivElement>, node: EngineeringNode) {
    if (e.button !== 0) return;
    if (spacePan || tool === 'pan') return; // let world handle panning
    e.stopPropagation();
    focusBoard();
    setAddMenuOpen(false);
    setSelectedEdge(null);
    setSelectedGroupId(null);

    // Click-to-connect mode (`edge` tool or active `linkFrom`)
    if (tool === 'edge' || linkFrom) {
      if (!linkFrom) {
        setLinkFrom(node.id);
        setSingleNode(node.id);
      } else if (linkFrom !== node.id) {
        const src = byId.get(linkFrom);
        const sides = src ? inferEdgeSides(src, node) : undefined;
        change((p) =>
          connect(p, {
            from: linkFrom,
            to: node.id,
            kind,
            ...(sides ? { fromSide: sides[0], toSide: sides[1] } : {}),
          }),
        );
        setLinkFrom('');
        if (tool === 'edge') setTool('select');
      } else {
        setLinkFrom('');
      }
      return;
    }

    // Multi-selection toggle via Shift / Ctrl / Cmd
    let moveSet: Set<string>;
    if (e.shiftKey || e.ctrlKey || e.metaKey) {
      const next = new Set(selectedIds);
      if (next.has(node.id) && next.size > 1) {
        next.delete(node.id);
      } else {
        next.add(node.id);
      }
      setSelectedIds(next);
      select(next.size === 1 ? [...next][0] : '');
      moveSet = next;
    } else if (selectedIds.has(node.id) && selectedIds.size > 1) {
      moveSet = new Set(selectedIds);
    } else {
      setSingleNode(node.id);
      moveSet = new Set([node.id]);
    }

    box.current?.setPointerCapture(e.pointerId);
    setDrag({
      kind: 'nodes',
      ids: moveSet,
      startX: e.clientX,
      startY: e.clientY,
      dx: 0,
      dy: 0,
    });
  }

  // ── Pointer Handlers: 4-Way `+` Connection Ports ──────────────────────────
  function onPortPointerDown(
    e: PE<HTMLButtonElement>,
    node: EngineeringNode,
    side: CanvasSide,
  ) {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    focusBoard();
    setSelectedEdge(null);
    setSelectedGroupId(null);
    e.currentTarget.setPointerCapture(e.pointerId);
    const anchor = getNodeAnchorPoint(
      { x: node.x, y: node.y, width, height },
      side,
    );
    setPortDrag({
      fromId: node.id,
      fromSide: side,
      startClientX: e.clientX,
      startClientY: e.clientY,
      moved: false,
      cursorWorld: anchor,
      snapNodeId: null,
      snapSide: null,
    });
  }

  function onPortPointerMove(e: PE<HTMLButtonElement>) {
    if (!portDrag) return;
    e.stopPropagation();
    const dist = Math.hypot(
      e.clientX - portDrag.startClientX,
      e.clientY - portDrag.startClientY,
    );
    const moved = portDrag.moved || dist >= 5;
    if (!moved) return;
    const worldPt = clientToWorld(e.clientX, e.clientY);
    const snap = findSnapTarget(portDrag.fromId, worldPt);
    setPortDrag({
      ...portDrag,
      moved: true,
      cursorWorld: worldPt,
      snapNodeId: snap?.nodeId ?? null,
      snapSide: snap?.side ?? null,
    });
  }

  function onPortPointerUp(e: PE<HTMLButtonElement>) {
    if (!portDrag) return;
    e.stopPropagation();
    const session = portDrag;
    setPortDrag(null);
    const src = byId.get(session.fromId);
    if (!src) return;

    if (!session.moved) {
      // Single click: spawn adjacent node in this direction & auto-connect!
      spawnAdjacentFromPort(src, session.fromSide);
      return;
    }

    if (session.snapNodeId && session.snapSide) {
      change((p) =>
        connect(p, {
          from: session.fromId,
          to: session.snapNodeId!,
          kind,
          fromSide: session.fromSide,
          toSide: session.snapSide!,
        }),
      );
    }
  }

  // ── Pointer Handlers: Whiteboard Groups ───────────────────────────────────
  function onGroupHeaderPointerDown(
    e: PE<HTMLDivElement>,
    group: EngineeringGroup,
  ) {
    if (e.button !== 0 || editingGroupId === group.id) return;
    if (spacePan || tool === 'pan') return;
    e.stopPropagation();
    focusBoard();
    setSelectedGroupId(group.id);
    setSelectedIds(new Set());
    setSelectedEdge(null);
    select('');

    const members = new Set(findNodesInGroup(group, plan.nodes));
    box.current?.setPointerCapture(e.pointerId);
    setDrag({
      kind: 'group-move',
      groupId: group.id,
      memberIds: members,
      startX: e.clientX,
      startY: e.clientY,
      dx: 0,
      dy: 0,
    });
  }

  function onGroupResizePointerDown(
    e: PE<HTMLDivElement>,
    group: EngineeringGroup,
  ) {
    if (e.button !== 0) return;
    e.stopPropagation();
    focusBoard();
    setSelectedGroupId(group.id);
    box.current?.setPointerCapture(e.pointerId);
    setDrag({
      kind: 'group-resize',
      groupId: group.id,
      startX: e.clientX,
      startY: e.clientY,
      origWidth: group.width,
      origHeight: group.height,
      dw: 0,
      dh: 0,
    });
  }

  function commitGroupTitle() {
    if (!editingGroupId) return;
    const trimmed = editingGroupTitle.trim() || '逻辑分组';
    const gid = editingGroupId;
    change((p) => ({
      ...p,
      groups: (p.groups ?? []).map((g) =>
        g.id === gid ? { ...g, title: trimmed } : g,
      ),
    }));
    setEditingGroupId(null);
  }

  // Compute live drag-to-connect bezier preview path
  const draftWirePath = (() => {
    if (!portDrag?.moved) return null;
    const src = byId.get(portDrag.fromId);
    if (!src) return null;
    const fromPt = getNodeAnchorPoint(
      { x: src.x, y: src.y, width, height },
      portDrag.fromSide,
    );
    let toPt = portDrag.cursorWorld;
    let toSide: CanvasSide = oppositeSide(portDrag.fromSide);
    if (portDrag.snapNodeId && portDrag.snapSide) {
      const target = byId.get(portDrag.snapNodeId);
      if (target) {
        toPt = getNodeAnchorPoint(
          { x: target.x, y: target.y, width, height },
          portDrag.snapSide,
        );
        toSide = portDrag.snapSide;
      }
    }
    return computeEdgePath(fromPt, portDrag.fromSide, toPt, toSide, 'curved').d;
  })();

  const marqueeRect =
    drag?.kind === 'marquee'
      ? normalizeBox(drag.startWorld, drag.currWorld)
      : null;
  const groupDrawRect =
    drag?.kind === 'group-draw'
      ? normalizeBox(drag.startWorld, drag.currWorld)
      : null;

  const worldClass =
    'es-world' +
    (spacePan || tool === 'pan'
      ? ' is-pan'
      : tool === 'marquee' || tool === 'group'
        ? ' is-crosshair'
        : '') +
    (drag?.kind === 'pan' ? ' is-grabbing' : '');

  return (
    <section
      ref={boardRef}
      tabIndex={-1}
      className="es es-board"
      aria-label="工程画布"
    >
      {highlightIssues && issues.length > 0 && (
        <div className="es-canvas-banner" role="status">
          <div className="es-grow es-canvas-banner-list">
            {issues.map((issue) => (
              <span key={issue.id} className={`es-tag is-${issue.severity}`}>
                {issue.title}：{issue.detail}
              </span>
            ))}
          </div>
          <button
            type="button"
            className="es-icon-btn"
            aria-label="关闭检查提示"
            onClick={() => setHighlightIssues(false)}
          >
            <IconClose size={13} />
          </button>
        </div>
      )}

      <div
        className={worldClass}
        ref={box}
        data-es-drop="canvas"
        data-scale={view.scale}
        data-x={view.x}
        data-y={view.y}
        onPointerDown={onWorldPointerDown}
        onPointerMove={onWorldPointerMove}
        onPointerUp={finishDrag}
        onPointerCancel={() => {
          setDrag(null);
          setPortDrag(null);
        }}
        onWheel={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          zoom(
            e.deltaY < 0 ? 1.12 : 1 / 1.12,
            e.clientX - r.left,
            e.clientY - r.top,
          );
        }}
        onDoubleClick={(e) => {
          if (e.target === e.currentTarget) {
            const r = e.currentTarget.getBoundingClientRect();
            addNodeAtClient(e.clientX - r.left, e.clientY - r.top);
          }
        }}
      >
        {/* Whiteboard-style Floating Top-Center Pill Dock */}
        <div
          className="es-canvas-dock"
          role="toolbar"
          aria-label="画布交互工具栏"
          onPointerDown={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            className={
              'es-dock-btn' +
              (tool === 'select' && !spacePan ? ' is-active' : '')
            }
            title="选择与拖拽 (V)"
            onClick={() => {
              setTool('select');
              setLinkFrom('');
            }}
          >
            <IconCursor size={13} />
            <span>选择</span>
          </button>
          <button
            type="button"
            className={'es-dock-btn' + (tool === 'marquee' ? ' is-active' : '')}
            title="框选多个卡片 (L)"
            onClick={() => {
              setTool('marquee');
              setLinkFrom('');
            }}
          >
            <IconMarquee size={13} />
            <span>框选</span>
          </button>
          <button
            type="button"
            className={
              'es-dock-btn' + (tool === 'pan' || spacePan ? ' is-active' : '')
            }
            title="平移画布 (H / 按住空格)"
            onClick={() => {
              setTool('pan');
              setLinkFrom('');
            }}
          >
            <IconHand size={13} />
            <span>抓手</span>
          </button>

          <span className="es-dock-sep" aria-hidden="true" />

          <button
            type="button"
            className="es-dock-btn"
            title="快速添加空白节点"
            onClick={() =>
              addNodeAtClient(
                (box.current?.clientWidth ?? 0) / 2,
                (box.current?.clientHeight ?? 0) / 2,
              )
            }
          >
            <IconPlus size={12} />
            <span>节点</span>
          </button>
          <button
            type="button"
            className={'es-dock-btn' + (tool === 'group' ? ' is-active' : '')}
            title={
              selectedIds.size >= 1
                ? '将已选卡片成组 (Ctrl+G)'
                : '绘制逻辑分组框 (G)'
            }
            onClick={() => groupSelectedNodes()}
          >
            <IconGroupBox size={13} />
            <span>分组</span>
          </button>
          <button
            type="button"
            className={
              'es-dock-btn' + (tool === 'edge' || linkFrom ? ' is-active' : '')
            }
            title="点击两个节点连线 (C)"
            onClick={() => {
              if (tool === 'edge' || linkFrom) {
                setTool('select');
                setLinkFrom('');
              } else {
                setTool('edge');
                setLinkFrom(selected && byId.has(selected) ? selected : '');
              }
            }}
          >
            <IconLink size={12} />
            <span>连线</span>
          </button>

          <div className="es-add-menu" ref={addMenuRef}>
            <button
              type="button"
              className={'es-dock-btn' + (addMenuOpen ? ' is-active' : '')}
              aria-expanded={addMenuOpen}
              aria-haspopup="menu"
              title="插入脚本逻辑块、数据库与架构预设"
              onClick={() => setAddMenuOpen((v) => !v)}
            >
              <IconPlus size={11} />
              <span className="es-dock-keep">插入</span>
              <IconChevron
                size={10}
                className={'es-add-caret' + (addMenuOpen ? ' is-open' : '')}
              />
            </button>
            {addMenuOpen && (
              <div className="es-add-popover" role="menu">
                <div className="es-add-popover-head">
                  <span>快速插入逻辑块与组件</span>
                  <button
                    type="button"
                    className="es-link-btn"
                    onClick={() =>
                      addNodeAtClient(
                        (box.current?.clientWidth ?? 0) / 2,
                        (box.current?.clientHeight ?? 0) / 2,
                      )
                    }
                  >
                    + 空白节点
                  </button>
                </div>
                {QUICK_SECTIONS.map((sec) => (
                  <div key={sec} className="es-add-section">
                    <span className="es-add-section-title">{sec}</span>
                    <div className="es-add-grid">
                      {CANVAS_QUICK_NODE_PRESETS.filter(
                        (p) => p.section === sec,
                      ).map((preset) => (
                        <button
                          key={preset.id}
                          type="button"
                          role="menuitem"
                          className="es-add-preset-btn"
                          title={`${preset.title} · ${preset.note}`}
                          onClick={() =>
                            addNodeAtClient(
                              (box.current?.clientWidth ?? 0) / 2,
                              (box.current?.clientHeight ?? 0) / 2,
                              preset,
                            )
                          }
                        >
                          <StudioNodeIcon iconId={preset.icon} size={14} />
                          <span>{preset.title}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <span className="es-dock-sep" aria-hidden="true" />

          <select
            className="es-dock-select"
            aria-label="连线类型"
            value={kind}
            onChange={(e) => setKind(e.target.value as typeof kind)}
          >
            {relations.map((k) => (
              <option key={k}>{k}</option>
            ))}
          </select>

          <button
            type="button"
            className="es-dock-icon-btn"
            disabled={busy || !plan.nodes.length}
            title={busy ? '整理中…' : '自动排列布局'}
            onClick={() => void layout()}
          >
            <IconLayout size={13} />
          </button>

          {onUndo && (
            <>
              <button
                type="button"
                className="es-dock-icon-btn"
                title="撤销 (Ctrl+Z)"
                disabled={!canUndo}
                onClick={() => onUndo(false)}
              >
                <IconUndo size={13} />
              </button>
              <button
                type="button"
                className="es-dock-icon-btn"
                title="重做 (Ctrl+Shift+Z)"
                disabled={!canRedo}
                onClick={() => onUndo(true)}
              >
                <IconRedo size={13} />
              </button>
            </>
          )}

          {plan.nodes.length >= 2 && (
            <button
              type="button"
              className={
                'es-dock-health' +
                (issues.length > 0 ? ' is-warn' : ' is-ok') +
                (highlightIssues ? ' is-active' : '')
              }
              title={
                issues.length > 0
                  ? `${issues.length} 项架构健康提示`
                  : '结构健康'
              }
              onClick={() => setHighlightIssues((v) => !v)}
            >
              {issues.length > 0 ? (
                <>
                  <IconAlert size={11} />
                  <span>{issues.length}</span>
                </>
              ) : (
                <IconCheck size={11} />
              )}
            </button>
          )}

          <span className="es-dock-sep" aria-hidden="true" />

          <button
            type="button"
            className={'es-dock-icon-btn' + (split ? ' is-active' : '')}
            title={split ? '切换为仅画布' : '源码左右分屏'}
            onClick={toggle}
          >
            <IconSplit size={13} />
          </button>
          <button
            type="button"
            className="es-dock-icon-btn"
            onClick={close}
            title="关闭工程画布"
            aria-label="关闭工程画布"
          >
            <IconClose size={13} />
          </button>
        </div>

        {!plan.nodes.length && !groups.length && (
          <div className="es-empty">
            双击空白处新建节点，点上方「插入」添加脚本逻辑块或数据库，也可从右侧拖入。
          </div>
        )}

        <div
          className="es-plane"
          style={{
            transform: `translate(${view.x}px,${view.y}px) scale(${view.scale})`,
          }}
        >
          {/* Whiteboard-style Editable & Resizable Groups */}
          {groups.map((g) => {
            const rect = groupRect(g);
            const isSel = selectedGroupId === g.id;
            const isEditing = editingGroupId === g.id;
            const memberCount = findNodesInGroup(rect, plan.nodes).length;
            return (
              <div
                key={g.id}
                data-tone={g.tone}
                className={'es-group-box' + (isSel ? ' is-on' : '')}
                style={{
                  left: rect.x,
                  top: rect.y,
                  width: rect.width,
                  height: rect.height,
                }}
                onPointerDown={(e) => {
                  if (
                    e.target === e.currentTarget &&
                    !spacePan &&
                    tool !== 'pan'
                  ) {
                    e.stopPropagation();
                    focusBoard();
                    setSelectedGroupId(g.id);
                    setSelectedIds(new Set());
                    setSelectedEdge(null);
                    select('');
                  }
                }}
              >
                <div
                  className="es-group-head"
                  onPointerDown={(e) => onGroupHeaderPointerDown(e, g)}
                  onDoubleClick={(e) => {
                    e.stopPropagation();
                    setEditingGroupId(g.id);
                    setEditingGroupTitle(g.title);
                  }}
                >
                  <IconGroupBox size={11} className="es-group-icon" />
                  {isEditing ? (
                    <input
                      className="es-group-title-input"
                      autoFocus
                      value={editingGroupTitle}
                      onPointerDown={(e) => e.stopPropagation()}
                      onChange={(e) => setEditingGroupTitle(e.target.value)}
                      onBlur={commitGroupTitle}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') commitGroupTitle();
                        else if (e.key === 'Escape') setEditingGroupId(null);
                      }}
                    />
                  ) : (
                    <span className="es-group-title" title="双击重命名分组">
                      {g.title || '逻辑分组'}
                    </span>
                  )}
                  <span className="es-group-count">{memberCount}</span>
                </div>
                <div
                  className="es-group-resize"
                  title="拖动调整分组大小"
                  onPointerDown={(e) => onGroupResizePointerDown(e, g)}
                />
              </div>
            );
          })}

          {/* Live Group Drawing Preview */}
          {groupDrawRect &&
            (groupDrawRect.width > 4 || groupDrawRect.height > 4) && (
              <div
                className="es-group-box is-draft"
                data-tone="neutral"
                style={{
                  left: groupDrawRect.x,
                  top: groupDrawRect.y,
                  width: groupDrawRect.width,
                  height: groupDrawRect.height,
                }}
              />
            )}

          {/* Marquee Multi-Selection Rectangle */}
          {marqueeRect && (marqueeRect.width > 3 || marqueeRect.height > 3) && (
            <div
              className="es-marquee"
              style={{
                left: marqueeRect.x,
                top: marqueeRect.y,
                width: marqueeRect.width,
                height: marqueeRect.height,
              }}
            />
          )}

          {/* Connections & Live Drag-to-Connect Wire */}
          <svg width="1" height="1" className="es-wires" aria-hidden="true">
            <defs>
              {relations.map((k, i) => (
                <marker
                  key={k}
                  id={uid + i}
                  viewBox="0 0 10 10"
                  refX="9"
                  refY="5"
                  markerWidth="6"
                  markerHeight="6"
                  orient="auto-start-reverse"
                >
                  <path d="M0 1 L9 5 L0 9Z" className={'es-rel-' + i} />
                </marker>
              ))}
            </defs>
            {plan.edges.map((e, i) => {
              const aNode = byId.get(e.from);
              const bNode = byId.get(e.to);
              if (!aNode || !bNode) return null;
              const a = location(aNode);
              const b = location(bNode);
              const [autoFrom, autoTo] = inferEdgeSides(a, b);
              const fromSide = e.fromSide ?? autoFrom;
              const toSide = e.toSide ?? autoTo;
              const fromPt = getNodeAnchorPoint(
                { x: a.x, y: a.y, width, height },
                fromSide,
              );
              const toPt = getNodeAnchorPoint(
                { x: b.x, y: b.y, width, height },
                toSide,
              );
              const { d, mid } = computeEdgePath(
                fromPt,
                fromSide,
                toPt,
                toSide,
                'curved',
              );
              const r = Math.max(0, relations.indexOf(e.kind));
              const isEdgeSelected = selectedEdge === i;
              return (
                <g key={`${e.from}-${e.to}-${e.kind}-${i}`}>
                  <path
                    d={d}
                    className="es-wire-hit"
                    stroke="transparent"
                    strokeWidth="16"
                    fill="none"
                    onPointerDown={(ev) => {
                      ev.stopPropagation();
                      focusBoard();
                      setSelectedEdge(i);
                      setSelectedGroupId(null);
                      setSelectedIds(new Set());
                      select('');
                    }}
                  />
                  <path
                    d={d}
                    className={
                      'es-rel-' + r + (isEdgeSelected ? ' is-selected' : '')
                    }
                    stroke="currentColor"
                    strokeWidth={isEdgeSelected ? '2.2' : '1.45'}
                    fill="none"
                    strokeDasharray={r === 1 ? '4 4' : undefined}
                    markerEnd={`url(#${uid}${r})`}
                  />
                  <text
                    x={mid.x}
                    y={mid.y + 3.5}
                    textAnchor="middle"
                    className={isEdgeSelected ? 'is-selected' : ''}
                  >
                    {e.kind}
                  </text>
                </g>
              );
            })}
            {draftWirePath && (
              <path
                d={draftWirePath}
                className={
                  'es-draft-wire' + (portDrag?.snapNodeId ? ' is-snapped' : '')
                }
                fill="none"
              />
            )}
          </svg>

          {/* Matte Precision Cards (164 × 56) with 4-Way Interactive `+` Ports */}
          {plan.nodes.map((n) => {
            const pt = location(n);
            const hasIssue = highlightIssues && issueNodeIds.has(n.id);
            const isSel = selectedIds.has(n.id) || n.id === selected;
            const isSnap = portDrag?.snapNodeId === n.id;
            const iconMeta = resolveStudioNodeIcon(n);
            const langMeta = resolveStudioNodeLanguageIcon(n);
            const showLangBadge =
              langMeta !== null &&
              langMeta.id !== iconMeta.id &&
              !(langMeta.id === 'sql' && iconMeta.category === 'database');
            const nodeStyle = {
              left: pt.x,
              top: pt.y,
              width,
              height,
              '--es-node-accent': iconMeta.accent,
            } as CSSProperties;
            return (
              <div
                key={n.id}
                role="button"
                tabIndex={0}
                data-stage={n.stage}
                className={
                  'es-node' +
                  (isSel ? ' is-on' : '') +
                  (hasIssue ? ' is-issue' : '') +
                  (linkFrom === n.id ? ' is-linking' : '') +
                  (isSnap ? ' is-snap-target' : '')
                }
                data-es-drop="node"
                data-id={n.id}
                style={nodeStyle}
                title={[n.title, n.group, n.note, n.path]
                  .filter(Boolean)
                  .join('\n')}
                onPointerDown={(e) => onNodePointerDown(e, n)}
                onDoubleClick={(e) => {
                  e.stopPropagation();
                  open(n);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.stopPropagation();
                    open(n);
                  }
                }}
              >
                <span className="es-node-accent-bar" aria-hidden="true" />
                <span className="es-node-icon-slot" aria-hidden="true">
                  <StudioNodeIcon
                    iconId={iconMeta.id}
                    path={n.path}
                    size={18}
                  />
                </span>
                <span className="es-node-body">
                  <span className="es-node-head">
                    <strong className="es-node-title">
                      {n.title || '未命名'}
                    </strong>
                    <button
                      type="button"
                      className="es-node-stage-btn"
                      title={`状态：${n.stage}（点击切换）`}
                      aria-label={`切换实现状态，当前${n.stage}`}
                      onPointerDown={(e) => e.stopPropagation()}
                      onClick={(e) => {
                        e.stopPropagation();
                        change((p) => ({
                          ...p,
                          nodes: p.nodes.map((item) =>
                            item.id === n.id
                              ? { ...item, stage: nextStage(item.stage) }
                              : item,
                          ),
                        }));
                      }}
                    >
                      <span className="es-stage-dot" data-stage={n.stage} />
                    </button>
                  </span>
                  <span className="es-node-sub">
                    {n.path ? (
                      <>
                        {showLangBadge ? (
                          <span
                            className="es-node-lang-badge"
                            title={langMeta.label}
                          >
                            <StudioNodeIcon iconId={langMeta.id} size={11} />
                          </span>
                        ) : (
                          <IconFileCode
                            size={9.5}
                            className="es-node-sub-icon"
                          />
                        )}
                        <span className="es-node-desc">
                          {n.path}
                          {n.line ? `:${n.line}` : ''}
                        </span>
                      </>
                    ) : (
                      <>
                        {showLangBadge && (
                          <span
                            className="es-node-lang-badge"
                            title={langMeta.label}
                          >
                            <StudioNodeIcon iconId={langMeta.id} size={11} />
                          </span>
                        )}
                        <span className="es-node-group">
                          {n.group || iconMeta.label}
                        </span>
                        {n.note && (
                          <>
                            <span className="es-node-sep">·</span>
                            <span className="es-node-desc">{n.note}</span>
                          </>
                        )}
                      </>
                    )}
                  </span>
                </span>

                {/* 4-Way Interactive `+` Ports (Click = spawn & connect, Drag = pull wire) */}
                {canvasSides.map((side) => (
                  <button
                    key={side}
                    type="button"
                    className={
                      `es-port-plus is-${side}` +
                      (portDrag?.fromId === n.id && portDrag.fromSide === side
                        ? ' is-active'
                        : '') +
                      (isSnap && portDrag?.snapSide === side ? ' is-snap' : '')
                    }
                    title="单击：沿该方向新增节点并连线 · 按住拖动：拉线连接目标"
                    aria-label={`从${side}侧新增或连线`}
                    onPointerDown={(e) => onPortPointerDown(e, n, side)}
                    onPointerMove={onPortPointerMove}
                    onPointerUp={onPortPointerUp}
                    onClick={(e) => e.stopPropagation()}
                  >
                    <IconPlus size={8} />
                  </button>
                ))}
              </div>
            );
          })}
        </div>

        {/* Contextual Bar: Multi-Selected Nodes */}
        {selectedIds.size >= 2 && !activeEdge && !activeGroup && (
          <div
            className="es-edge-bar"
            onPointerDown={(e) => e.stopPropagation()}
          >
            <small className="es-edge-bar-title">
              已选 {selectedIds.size} 个节点
            </small>
            <button
              type="button"
              className="es-chip-btn"
              onClick={() => groupSelectedNodes()}
            >
              <IconGroupBox size={12} />
              成组 (Ctrl+G)
            </button>
            <button
              type="button"
              className="es-danger-btn"
              onClick={() => deleteSelection(false)}
            >
              <IconTrash size={12} />
              删除所选 (Del)
            </button>
            <button
              type="button"
              className="es-icon-btn"
              aria-label="取消多选"
              onClick={clearSelections}
            >
              <IconClose size={13} />
            </button>
          </div>
        )}

        {/* Contextual Bar: Selected Group */}
        {activeGroup && (
          <div
            className="es-edge-bar"
            onPointerDown={(e) => e.stopPropagation()}
          >
            <small className="es-edge-bar-title">{activeGroup.title}</small>
            <div
              className="es-tone-swatches"
              role="group"
              aria-label="分组配色"
            >
              {canvasGroupTones.map((tone) => (
                <button
                  key={tone}
                  type="button"
                  data-tone={tone}
                  title={GROUP_TONE_LABELS[tone]}
                  aria-label={GROUP_TONE_LABELS[tone]}
                  className={
                    'es-tone-dot' + (activeGroup.tone === tone ? ' is-on' : '')
                  }
                  onClick={() =>
                    change((p) => ({
                      ...p,
                      groups: (p.groups ?? []).map((g) =>
                        g.id === activeGroup.id ? { ...g, tone } : g,
                      ),
                    }))
                  }
                />
              ))}
            </div>
            <button
              type="button"
              className="es-chip-btn"
              title="移除外框并保留内部卡片 (Delete)"
              onClick={() => deleteSelection(false)}
            >
              解散分组
            </button>
            <button
              type="button"
              className="es-danger-btn"
              title="连同分组内卡片一起删除 (Shift+Delete)"
              onClick={() => deleteSelection(true)}
            >
              <IconTrash size={12} />
              含卡片删除
            </button>
            <button
              type="button"
              className="es-icon-btn"
              aria-label="取消选中分组"
              onClick={() => setSelectedGroupId(null)}
            >
              <IconClose size={13} />
            </button>
          </div>
        )}

        {/* Contextual Bar: Selected Edge */}
        {activeEdge && (
          <div
            className="es-edge-bar"
            onPointerDown={(e) => e.stopPropagation()}
          >
            <small className="es-edge-bar-title">
              {byId.get(activeEdge.from)?.title ?? '?'} →{' '}
              {byId.get(activeEdge.to)?.title ?? '?'}
            </small>
            <div className="es-pill-group">
              {relations.map((rk) => (
                <button
                  key={rk}
                  type="button"
                  className={
                    'es-pill' + (activeEdge.kind === rk ? ' is-on' : '')
                  }
                  onClick={() => {
                    if (selectedEdge === null) return;
                    change((p) => ({
                      ...p,
                      edges: p.edges.map((ed, idx) =>
                        idx === selectedEdge ? { ...ed, kind: rk } : ed,
                      ),
                    }));
                  }}
                >
                  {rk}
                </button>
              ))}
            </div>
            <button
              type="button"
              className="es-danger-btn"
              onClick={() => deleteSelection(false)}
            >
              <IconTrash size={12} />
              删除连线
            </button>
            <button
              type="button"
              className="es-icon-btn"
              aria-label="关闭连线工具栏"
              onClick={() => setSelectedEdge(null)}
            >
              <IconClose size={13} />
            </button>
          </div>
        )}
      </div>

      <footer className="es-line es-tools">
        <small className="es-grow">
          {linkFrom
            ? '点击目标节点完成连线 · Esc 取消'
            : tool === 'group'
              ? '拖动绘制分组框，或单击画布新建分组 · Esc 取消'
              : tool === 'marquee'
                ? '拖框多选卡片 · Ctrl+G 成组 · Delete 删除'
                : '卡片四向 + 单击新增/长按拉线 · Delete 删除 · Ctrl+G 成组 · 空格平移'}
        </small>
        <button
          type="button"
          className="es-icon-btn"
          aria-label="缩小"
          onClick={() => zoom(0.83)}
        >
          <IconMinus size={13} />
        </button>
        <button
          type="button"
          className="es-chip-btn"
          onClick={() => setView({ x: 0, y: 0, scale: 1 })}
        >
          {Math.round(view.scale * 100)}%
        </button>
        <button
          type="button"
          className="es-icon-btn"
          aria-label="放大"
          onClick={() => zoom(1.2)}
        >
          <IconPlus size={13} />
        </button>
        <button
          type="button"
          className="es-chip-btn"
          onClick={() => fit(plan.nodes, groups)}
        >
          <IconFit size={12} />
          适应画布
        </button>
      </footer>
    </section>
  );
}
