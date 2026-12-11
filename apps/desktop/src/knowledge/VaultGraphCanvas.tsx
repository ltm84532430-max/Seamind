import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent,
} from 'react';
import type {
  DocumentEdge,
  DocumentNode,
  GraphView,
} from './knowledge-graph-index';
import type {
  LayoutFrame,
  LayoutNode,
  LayoutRequest,
} from './vault-graph-layout.worker';

type Point = { x: number; y: number };
type Viewport = Point & { zoom: number };
export interface GraphLayoutCache {
  points: Map<string, LayoutNode>;
  viewport?: Viewport;
  settledGeometry?: string;
}

export type VisualGraphEdge = DocumentEdge & { planTitle?: string };

interface Props {
  view: Omit<GraphView, 'edges'> & { edges: VisualGraphEdge[] };
  cache: GraphLayoutCache;
  current?: string;
  selected?: string;
  recenter: number;
  relayout: number;
  active: boolean;
  paused: boolean;
  showEdges: boolean;
  showArrows: boolean;
  nodeSize: number;
  groupBy: 'folder' | 'tag' | 'type';
  onOpen(node: DocumentNode): void;
  onNodeMenu(node: DocumentNode): void;
  onEdge(edge: VisualGraphEdge): void;
}

const shades = [
  '#518dd1',
  '#588e78',
  '#ba833e',
  '#9274ca',
  '#bd6e73',
  '#5796a0',
  '#838755',
];
const initialViewport = { x: 0, y: 0, zoom: 1 };
const reducedMotion = '(prefers-reduced-motion: reduce)';

function hash(value: string) {
  let result = 0;
  for (const char of value)
    result = (Math.imul(result, 31) + char.charCodeAt(0)) >>> 0;
  return result;
}

function radius(node: DocumentNode, size: number) {
  return (
    (node.type === 'attachment'
      ? 4
      : 5 + Math.min(10, Math.sqrt(node.inDegree + node.outDegree) * 1.4)) *
    size
  );
}

function edgeDistanceSq(p: Point, a: Point, b: Point) {
  const dx = b.x - a.x,
    dy = b.y - a.y;
  const projection = Math.min(
    1,
    Math.max(
      0,
      ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1),
    ),
  );
  return (
    (p.x - a.x - projection * dx) ** 2 + (p.y - a.y - projection * dy) ** 2
  );
}

export function VaultGraphCanvas(props: Props) {
  const { view, cache, relayout, recenter } = props;
  const host = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const worker = useRef<Worker | null>(null);
  const options = useRef(props);
  options.current = props;
  const generation = useRef(0);
  const lastRelayout = useRef(relayout);
  const layoutNodes = useRef<LayoutNode[]>([]);
  const viewport = useRef(cache.viewport ?? { ...initialViewport });
  const bounds = useRef({ w: 0, h: 0 });
  const mouse = useRef<{
    id: number;
    origin: Point;
    initial: Point;
    node?: LayoutNode;
    moved: boolean;
  } | null>(null);
  const hoverId = useRef<string | undefined>(undefined);
  const raf = useRef(0);
  const manuallyPositioned = useRef(Boolean(cache.viewport));
  const [zoomPercent, setZoomPercent] = useState(
    Math.round(viewport.current.zoom * 100),
  );
  const [hover, setHover] = useState<{
    node: DocumentNode;
    x: number;
    y: number;
  }>();
  const [onscreen, setOnscreen] = useState(true);
  const [tabVisible, setTabVisible] = useState(!document.hidden);
  const [lessMotion, setLessMotion] = useState(
    () => matchMedia(reducedMotion).matches,
  );
  const [settled, setSettled] = useState(false);
  const hovered = options.current.view.nodes.find(
    (node) => node.id === hover?.node.id,
  );
  const paused =
    props.paused || !props.active || !onscreen || !tabVisible || lessMotion;

  const paint = useCallback(() => {
    const ctx = canvas.current?.getContext('2d');
    if (!ctx || !host.current) return;
    const model = options.current;
    const { w, h } = bounds.current;
    const { zoom, x, y } = viewport.current;
    const colors = getComputedStyle(host.current);
    ctx.clearRect(0, 0, w, h);
    ctx.save();
    ctx.translate(w / 2 + x, h / 2 + y);
    ctx.scale(zoom, zoom);
    const highlight = hoverId.current ?? model.selected;
    const related = new Set([highlight]);
    if (highlight)
      for (const edge of model.view.edges) {
        if (edge.sourceId === highlight) related.add(edge.targetId);
        if (edge.targetId === highlight) related.add(edge.sourceId);
      }
    const points = model.cache.points;
    if (model.showEdges)
      for (const edge of model.view.edges) {
        const source = points.get(edge.sourceId);
        const target = points.get(edge.targetId);
        if (!source || !target) continue;
        const emphasized =
          edge.sourceId === highlight || edge.targetId === highlight;
        ctx.globalAlpha = emphasized ? 0.9 : highlight ? 0.15 : 0.5;
        ctx.fillStyle = ctx.strokeStyle = emphasized
          ? colors.getPropertyValue('--accent').trim() || '#246ab3'
          : colors.getPropertyValue('--muted').trim() || '#778a97';
        ctx.lineWidth = Math.min(4, 0.8 + Math.log2(edge.weight) * 0.65) / zoom;
        ctx.setLineDash(edge.planTitle ? [4 / zoom, 3 / zoom] : []);
        const dx = target.x - source.x,
          dy = target.y - source.y;
        const distance = Math.hypot(dx, dy);
        if (source === target) {
          ctx.beginPath();
          ctx.arc(
            source.x + source.radius,
            source.y - source.radius,
            source.radius * 0.9,
            0,
            Math.PI * 2,
          );
          ctx.stroke();
          continue;
        }
        if (distance < 0.001) continue;
        const ux = dx / distance,
          uy = dy / distance;
        const end = {
          x: target.x - ux * target.radius,
          y: target.y - uy * target.radius,
        };
        ctx.beginPath();
        ctx.moveTo(source.x, source.y);
        ctx.lineTo(end.x, end.y);
        ctx.stroke();
        if (model.showArrows && distance * zoom > 16) {
          const arrow = 6 / zoom;
          ctx.beginPath();
          ctx.moveTo(end.x, end.y);
          ctx.lineTo(
            end.x - ux * arrow - uy * arrow * 0.55,
            end.y - uy * arrow + ux * arrow * 0.55,
          );
          ctx.lineTo(
            end.x - ux * arrow + uy * arrow * 0.55,
            end.y - uy * arrow - ux * arrow * 0.55,
          );
          ctx.closePath();
          ctx.fill();
        }
      }
    ctx.setLineDash([]);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.font = `${12 / zoom}px system-ui`;
    const labelCells = new Set<string>();
    for (const node of model.view.nodes) {
      const point = points.get(node.id);
      if (!point) continue;
      const screenX = point.x * zoom + w / 2 + x;
      const screenY = point.y * zoom + h / 2 + y;
      if (
        screenX < -32 ||
        screenX > w + 32 ||
        screenY < -32 ||
        screenY > h + 32
      )
        continue;
      const important =
        node.id === highlight ||
        node.id === model.current ||
        node.id === model.selected;
      ctx.globalAlpha =
        !highlight || related.has(node.id) || important ? 1 : 0.26;
      const group =
        model.groupBy === 'tag' ? (node.tags[0] ?? '') : node[model.groupBy];
      ctx.fillStyle = shades[hash(group) % shades.length];
      ctx.beginPath();
      ctx.arc(point.x, point.y, point.radius, 0, Math.PI * 2);
      ctx.fill();
      if (important || point.pinned) {
        ctx.strokeStyle =
          colors.getPropertyValue('--accent').trim() || '#246ab3';
        ctx.lineWidth = (node.id === model.current ? 2.5 : 1.5) / zoom;
        if (node.id === model.selected && node.id !== model.current)
          ctx.setLineDash([3 / zoom, 2 / zoom]);
        ctx.beginPath();
        ctx.arc(point.x, point.y, point.radius + 3 / zoom, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
      }
      const cell = `${Math.floor(screenX / 106)},${Math.floor(screenY / 26)}`;
      if (important || (zoom >= 0.55 && !labelCells.has(cell))) {
        labelCells.add(cell);
        const text = Array.from(node.title);
        ctx.fillStyle = colors.getPropertyValue('--ink').trim() || '#242523';
        ctx.fillText(
          text.length > 19 ? text.slice(0, 18).join('') + '…' : node.title,
          point.x,
          point.y + point.radius + 4 / zoom,
        );
      }
    }
    ctx.restore();
  }, []);

  const draw = useCallback(() => {
    if (raf.current) return;
    raf.current = requestAnimationFrame(() => {
      raf.current = 0;
      paint();
    });
  }, [paint]);

  const updateViewport = useCallback(
    (next: Viewport, manual: boolean) => {
      viewport.current = next;
      if (manual) {
        manuallyPositioned.current = true;
        options.current.cache.viewport = next;
      }
      setZoomPercent(Math.round(next.zoom * 100));
      draw();
    },
    [draw],
  );

  const fit = useCallback(
    (manual = true) => {
      const controls = options.current;
      let left = -40,
        right = 40,
        top = -40,
        bottom = 40;
      for (const node of controls.view.nodes) {
        const point = controls.cache.points.get(node.id);
        if (!point) continue;
        left = Math.min(left, point.x);
        right = Math.max(right, point.x);
        top = Math.min(top, point.y);
        bottom = Math.max(bottom, point.y);
      }
      const { w, h } = bounds.current;
      if (!w || !h) return;
      const zoom = Math.min(
        1.6,
        w / (right - left + 110),
        h / (bottom - top + 90),
      );
      updateViewport(
        {
          zoom,
          x: (-(left + right) * zoom) / 2,
          y: (-(top + bottom) * zoom) / 2,
        },
        manual,
      );
    },
    [updateViewport],
  );

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const media = matchMedia(reducedMotion);
    const motion = () => setLessMotion(media.matches);
    const visibility = () => setTabVisible(!document.hidden);
    const resize = new ResizeObserver(([entry]) => {
      const { width: w, height: h } = entry.contentRect;
      bounds.current = { w, h };
      const element = canvas.current;
      if (element) {
        const dpi = Math.min(2, window.devicePixelRatio || 1);
        element.width = Math.round(w * dpi);
        element.height = Math.round(h * dpi);
        element.getContext('2d')?.setTransform(dpi, 0, 0, dpi, 0, 0);
      }
      if (!manuallyPositioned.current) fit(false);
      draw();
    });
    const intersection = new IntersectionObserver(([entry]) =>
      setOnscreen(entry.isIntersecting),
    );
    resize.observe(el);
    intersection.observe(el);
    media.addEventListener('change', motion);
    document.addEventListener('visibilitychange', visibility);
    const appearance = new MutationObserver(draw);
    const shell = el.closest('.app-shell');
    if (shell)
      appearance.observe(shell, {
        attributes: true,
        attributeFilter: ['data-theme', 'style'],
      });
    const layout = new Worker(
      new URL('./vault-graph-layout.worker.ts', import.meta.url),
      { type: 'module' },
    );
    worker.current = layout;
    layout.onmessage = ({ data }: MessageEvent<LayoutFrame>) => {
      if (data.generation !== generation.current) return;
      for (const [index, node] of layoutNodes.current.entries()) {
        if (mouse.current?.moved && mouse.current.node?.id === node.id)
          continue;
        node.x = data.positions[index * 2];
        node.y = data.positions[index * 2 + 1];
      }
      setSettled(data.settled);
      if (data.settled)
        options.current.cache.settledGeometry = geometryRef.current;
      if (!manuallyPositioned.current) fit(false);
      draw();
    };
    return () => {
      layout.terminate();
      worker.current = null;
      resize.disconnect();
      intersection.disconnect();
      appearance.disconnect();
      media.removeEventListener('change', motion);
      document.removeEventListener('visibilitychange', visibility);
      cancelAnimationFrame(raf.current);
      raf.current = 0;
    };
  }, [draw, fit]);

  const geometry = useMemo(
    () =>
      JSON.stringify([
        view.nodes
          .map(({ id, inDegree, outDegree }) => [id, inDegree, outDegree])
          .sort(),
        view.edges.map(({ id, weight }) => [id, weight]).sort(),
        props.nodeSize,
      ]),
    [view.nodes, view.edges, props.nodeSize],
  );
  const geometryRef = useRef(geometry);
  geometryRef.current = geometry;
  useEffect(() => {
    const model = options.current;
    const reset = relayout !== lastRelayout.current;
    lastRelayout.current = relayout;
    if (reset) manuallyPositioned.current = false;
    const ids = new Map<string, number>();
    const ordered = [...model.view.nodes].sort(
      (a, b) =>
        a.folder.localeCompare(b.folder) || a.path.localeCompare(b.path),
    );
    layoutNodes.current = ordered.map((node, index) => {
      ids.set(node.id, index);
      const direction = index * Math.PI * (3 - Math.sqrt(5));
      const distance = 48 * Math.sqrt(index);
      const old = model.cache.points.get(node.id);
      const next = old ?? {
        id: node.id,
        x: Math.cos(direction) * distance,
        y: Math.sin(direction) * distance,
        radius: 0,
      };
      if (reset && !next.pinned) {
        next.x = Math.cos(direction + relayout * 0.4) * distance;
        next.y = Math.sin(direction + relayout * 0.4) * distance;
      }
      next.radius = radius(node, model.nodeSize);
      model.cache.points.set(node.id, next);
      return next;
    });
    const reheat = reset || model.cache.settledGeometry !== geometry;
    if (reheat) model.cache.settledGeometry = undefined;
    worker.current?.postMessage({
      type: 'graph',
      generation: ++generation.current,
      nodes: layoutNodes.current,
      links: model.view.edges.map((edge) => [
        ids.get(edge.sourceId)!,
        ids.get(edge.targetId)!,
        edge.weight,
      ]),
      reheat,
    } satisfies LayoutRequest);
    if (!manuallyPositioned.current) fit(false);
    draw();
  }, [geometry, relayout, draw, fit]);

  useEffect(() => {
    worker.current?.postMessage({
      type: 'pause',
      paused,
    } satisfies LayoutRequest);
  }, [paused]);

  useLayoutEffect(() => {
    draw();
  }, [
    props.current,
    props.selected,
    props.showEdges,
    props.showArrows,
    props.groupBy,
    draw,
  ]);

  useEffect(() => {
    if (!recenter) return;
    const point = options.current.current
      ? cache.points.get(options.current.current)
      : undefined;
    if (point) {
      const zoom = viewport.current.zoom;
      updateViewport({ zoom, x: -point.x * zoom, y: -point.y * zoom }, true);
    } else fit();
  }, [cache, recenter, fit, updateViewport]);

  const zoomAt = useCallback(
    (factor: number, anchor: Point = { x: 0, y: 0 }) => {
      const old = viewport.current;
      const zoom = Math.min(6, Math.max(0.04, old.zoom * factor));
      const ratio = zoom / old.zoom;
      updateViewport(
        {
          zoom,
          x: anchor.x + (old.x - anchor.x) * ratio,
          y: anchor.y + (old.y - anchor.y) * ratio,
        },
        true,
      );
    },
    [updateViewport],
  );

  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    const wheel = (event: WheelEvent) => {
      // Embedded charts keep regular document wheel/trackpad scrolling available.
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      const rect = el.getBoundingClientRect();
      zoomAt(Math.exp(-event.deltaY * 0.002), {
        x: event.clientX - rect.left - rect.width / 2,
        y: event.clientY - rect.top - rect.height / 2,
      });
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, [zoomAt]);

  function graphPoint(event: { clientX: number; clientY: number }): Point {
    const rect = canvas.current!.getBoundingClientRect();
    const camera = viewport.current;
    return {
      x: (event.clientX - rect.left - rect.width / 2 - camera.x) / camera.zoom,
      y: (event.clientY - rect.top - rect.height / 2 - camera.y) / camera.zoom,
    };
  }

  function hitTest(point: Point) {
    let hit: LayoutNode | undefined;
    let closest = Infinity;
    for (const node of layoutNodes.current) {
      const distance = (node.x - point.x) ** 2 + (node.y - point.y) ** 2;
      if (
        distance < closest &&
        distance <= Math.max(node.radius + 2, 7 / viewport.current.zoom) ** 2
      ) {
        hit = node;
        closest = distance;
      }
    }
    return hit;
  }

  function handleMove(event: PointerEvent<HTMLCanvasElement>) {
    const drag = mouse.current;
    if (drag?.id === event.pointerId) {
      const dx = event.clientX - drag.origin.x,
        dy = event.clientY - drag.origin.y;
      if (!drag.moved && Math.hypot(dx, dy) < 5) return;
      drag.moved = true;
      if (drag.node) {
        const point = drag.node;
        point.x = drag.initial.x + dx / viewport.current.zoom;
        point.y = drag.initial.y + dy / viewport.current.zoom;
        point.pinned = true;
        worker.current?.postMessage({
          type: 'pin',
          id: point.id,
          x: point.x,
          y: point.y,
          pinned: true,
        } satisfies LayoutRequest);
        draw();
      } else
        updateViewport(
          {
            ...viewport.current,
            x: drag.initial.x + dx,
            y: drag.initial.y + dy,
          },
          true,
        );
      return;
    }
    const hit = hitTest(graphPoint(event));
    const node = view.nodes.find((candidate) => candidate.id === hit?.id);
    if (hoverId.current !== node?.id) {
      hoverId.current = node?.id;
      const rect = event.currentTarget.getBoundingClientRect();
      setHover(
        node && {
          node,
          x: event.clientX - rect.left,
          y: event.clientY - rect.top,
        },
      );
      draw();
    }
  }

  function handleEnd(event: PointerEvent<HTMLCanvasElement>) {
    const drag = mouse.current;
    mouse.current = null;
    if (
      !drag ||
      drag.id !== event.pointerId ||
      drag.moved ||
      event.type !== 'pointerup'
    )
      return;
    const node = view.nodes.find((candidate) => candidate.id === drag.node?.id);
    if (node) {
      props.onOpen(node);
      return;
    }
    if (!props.showEdges) return;
    const point = graphPoint(event);
    let nearest: VisualGraphEdge | undefined;
    let closest = (7 / viewport.current.zoom) ** 2;
    for (const edge of view.edges) {
      const a = cache.points.get(edge.sourceId),
        b = cache.points.get(edge.targetId);
      if (!a || !b) continue;
      const distance = edgeDistanceSq(point, a, b);
      if (distance < closest) {
        nearest = edge;
        closest = distance;
      }
    }
    if (nearest) props.onEdge(nearest);
  }

  return (
    <div
      ref={host}
      className="vault-graph-canvas"
      data-layout={paused ? 'paused' : settled ? 'settled' : 'moving'}
    >
      <canvas
        ref={canvas}
        aria-label="可交互的文件星系图"
        onPointerMove={handleMove}
        onPointerUp={handleEnd}
        onPointerCancel={handleEnd}
        onPointerDown={(event) => {
          if (event.button !== 0) return;
          const node = hitTest(graphPoint(event));
          hoverId.current = undefined;
          setHover(undefined);
          mouse.current = {
            id: event.pointerId,
            origin: { x: event.clientX, y: event.clientY },
            initial: { ...(node ?? viewport.current) },
            node,
            moved: false,
          };
          event.currentTarget.setPointerCapture(event.pointerId);
        }}
        onPointerLeave={() => {
          hoverId.current = undefined;
          setHover(undefined);
          draw();
        }}
        onContextMenu={(event) => {
          const hit = hitTest(graphPoint(event));
          const node = view.nodes.find(({ id }) => id === hit?.id);
          if (!node) return;
          event.preventDefault();
          props.onNodeMenu(node);
        }}
      />
      {hover && hovered && (
        <div
          role="tooltip"
          className="vault-graph-tooltip"
          style={{
            left: Math.max(6, Math.min(bounds.current.w - 226, hover.x + 12)),
            top: Math.max(6, Math.min(bounds.current.h - 80, hover.y + 12)),
          }}
        >
          <strong>{hovered.title}</strong>
          <small>{hovered.path}</small>
          <small>
            入链 {hovered.inDegree} · 出链 {hovered.outDegree}
          </small>
        </div>
      )}
      <div className="vault-graph-zoom" aria-label="图谱缩放">
        <button
          type="button"
          aria-label="缩小图谱"
          onClick={() => zoomAt(1 / 1.2)}
        >
          −
        </button>
        <button type="button" aria-label="适配全图" onClick={() => fit()}>
          {zoomPercent}%
        </button>
        <button type="button" aria-label="放大图谱" onClick={() => zoomAt(1.2)}>
          +
        </button>
      </div>
    </div>
  );
}
