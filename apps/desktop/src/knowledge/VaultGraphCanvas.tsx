import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent,
} from 'react';
import {
  matchesGraphQuery,
  type DocumentEdge,
  type DocumentNode,
  type GraphView,
} from './knowledge-graph-index';
import type {
  GraphForceConfig,
  LayoutFrame,
  LayoutNode,
  LayoutRequest,
} from './vault-graph-layout.worker';
import {
  GraphInstanceBatch,
  parseCssColorToRgba,
  SpatialHash2D,
  WebGL2GraphRenderer,
} from '../performance/gpu/webgl2-graph-engine';
import {
  NativeGraphLayoutSession,
  type DecodedGraphFrame,
} from '../performance/gpu/NativeGraphLayoutClient';

type Point = { x: number; y: number };
type Viewport = Point & { zoom: number };

export interface GraphLayoutCache {
  points: Map<string, LayoutNode>;
  viewport?: Viewport;
  settledGeometry?: string;
}

export interface GraphColorGroup {
  id: string;
  query: string;
  color: string;
}

export type VisualGraphEdge = DocumentEdge & { planTitle?: string };

interface Props {
  view: Omit<GraphView, 'edges'> & { edges: VisualGraphEdge[] };
  cache: GraphLayoutCache;
  current?: string;
  selected?: string;
  recenter: number;
  fitNonce: number;
  relayout: number;
  active: boolean;
  inline?: boolean;
  paused: boolean;
  showEdges: boolean;
  showArrows: boolean;
  nodeSize: number;
  linkThickness: number;
  textFadeThreshold: number;
  forces: GraphForceConfig;
  colorGroups: readonly GraphColorGroup[];
  timelapseCutoff?: number | null;
  sources?: ReadonlyMap<string, string>;
  onOpen(node: DocumentNode, options?: { split?: boolean }): void;
  onNodeMenu(node: DocumentNode, pos: { x: number; y: number }): void;
  onEdge(edge: VisualGraphEdge): void;
}

const initialViewport = { x: 0, y: 0, zoom: 1 };
const reducedMotion = '(prefers-reduced-motion: reduce)';

function nodeRadius(node: DocumentNode, size: number) {
  if (node.type === 'attachment') return 3.8 * size;
  if (node.type === 'unresolved') return 4.2 * size;
  if (node.type === 'tag') return 4.5 * size;
  if (node.type === 'memo') return 5.4 * size;
  const degree = node.inDegree + node.outDegree;
  return (4.5 + Math.min(11, Math.sqrt(degree) * 1.65)) * size;
}

function edgeDistanceSq(p: Point, a: Point, b: Point) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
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

function extractPreviewLine(markdown: string | undefined): string {
  if (!markdown) return '';
  const lines = markdown.replace(/^\uFEFF/, '').split(/\r?\n/);
  const fmEnd =
    lines[0]?.trim() === '---'
      ? lines.findIndex((l, i) => i > 0 && /^(---|\.\.\.)$/.test(l.trim()))
      : -1;
  const body = lines
    .slice(fmEnd + 1)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#') && !l.startsWith('```'))
    .slice(0, 3)
    .join(' ');
  const clean = body
    .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, '$2')
    .replace(/\[\[([^\]]+)\]\]/g, '$1');
  return clean.length > 140 ? `${clean.slice(0, 140)}…` : clean;
}

export function VaultGraphCanvas(props: Props) {
  const { view, cache, relayout, recenter, fitNonce, forces } = props;
  const host = useRef<HTMLDivElement>(null);
  const glCanvas = useRef<HTMLCanvasElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const glRenderer = useRef<WebGL2GraphRenderer | null>(null);
  const gpuBatch = useRef<GraphInstanceBatch>(new GraphInstanceBatch());
  const spatialIndex = useRef<SpatialHash2D<LayoutNode>>(new SpatialHash2D(64));
  const spatialDirty = useRef(true);
  const labelWidthCache = useRef<Map<string, number>>(new Map());
  const [renderBackend, setRenderBackend] = useState<'webgl2' | 'canvas2d'>(
    'canvas2d',
  );
  const [layoutBackend, setLayoutBackend] = useState<'rust-native' | 'worker'>(
    'worker',
  );
  const nativeLayout = useRef<NativeGraphLayoutSession | null>(null);
  const nativeStepTimer = useRef<number | null>(null);
  const nativeSettled = useRef(true);
  const pausedRef = useRef(false);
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
    wasPinned?: boolean;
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
    ctrlPreview: boolean;
  }>();
  const [onscreen, setOnscreen] = useState(true);
  const [tabVisible, setTabVisible] = useState(!document.hidden);
  const [lessMotion, setLessMotion] = useState(
    () => matchMedia(reducedMotion).matches,
  );
  const [settled, setSettled] = useState(false);

  const paused =
    props.paused || !props.active || !onscreen || !tabVisible || lessMotion;
  pausedRef.current = paused;

  const paint = useCallback(() => {
    const ctx = canvas.current?.getContext('2d');
    if (!ctx || !host.current) return;
    const model = options.current;
    const { w, h } = bounds.current;
    if (w <= 0 || h <= 0) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const { zoom, x, y } = viewport.current;
    const colors = getComputedStyle(host.current);
    const accent = colors.getPropertyValue('--accent').trim() || '#246ab3';
    const ink = colors.getPropertyValue('--ink').trim() || '#242523';
    const muted = colors.getPropertyValue('--muted').trim() || '#7c8590';
    const lineColor = colors.getPropertyValue('--line').trim() || '#cbd5e1';

    ctx.clearRect(0, 0, w, h);

    const cutoff = model.timelapseCutoff;
    const activeNodeSet = new Set<string>();
    const visibleNodes: DocumentNode[] = [];
    for (const node of model.view.nodes) {
      if (
        cutoff !== null &&
        cutoff !== undefined &&
        node.type !== 'tag' &&
        node.modifiedAt > cutoff
      ) {
        continue;
      }
      activeNodeSet.add(node.id);
      visibleNodes.push(node);
    }

    const highlight = hoverId.current;
    const related = new Set<string>();
    if (highlight) {
      related.add(highlight);
      for (const edge of model.view.edges) {
        if (
          !activeNodeSet.has(edge.sourceId) ||
          !activeNodeSet.has(edge.targetId)
        )
          continue;
        if (edge.sourceId === highlight) related.add(edge.targetId);
        if (edge.targetId === highlight) related.add(edge.sourceId);
      }
    }

    const points = model.cache.points;
    const baseLineWidth = Math.max(0.4, model.linkThickness);

    // Pre-resolve custom group colors
    const resolveNodeColor = (node: DocumentNode): string => {
      for (const group of model.colorGroups) {
        if (group.query.trim() && matchesGraphQuery(node, group.query)) {
          return group.color;
        }
      }
      if (node.id === model.current) return accent;
      if (node.type === 'memo') return '#f59e0b';
      if (node.type === 'tag') return '#10b981';
      if (node.type === 'attachment') return '#d97706';
      if (node.type === 'unresolved') return muted;
      return muted;
    };

    interface LabelCandidate {
      node: DocumentNode;
      x: number;
      y: number;
      screenX: number;
      screenY: number;
      radius: number;
      priority: number;
      forceShow: boolean;
      alpha: number;
    }

    // Obsidian Text Fade Threshold: threshold -3..+3 shifts zoom level where labels appear
    const fadeStart = Math.max(0.18, 0.72 + model.textFadeThreshold * 0.22);
    const fadeEnd = fadeStart + 0.52;
    const baseLabelAlpha = Math.max(
      0,
      Math.min(1, (zoom - fadeStart) / Math.max(0.01, fadeEnd - fadeStart)),
    );

    const labelCandidates: LabelCandidate[] = [];
    const renderer = glRenderer.current;
    let renderedOnGpu = false;

    if (renderer?.isAvailable()) {
      const batch = gpuBatch.current;
      batch.reset();

      if (model.showEdges) {
        for (const edge of model.view.edges) {
          if (
            !activeNodeSet.has(edge.sourceId) ||
            !activeNodeSet.has(edge.targetId)
          )
            continue;
          const source = points.get(edge.sourceId);
          const target = points.get(edge.targetId);
          if (!source || !target) continue;
          const emphasized =
            Boolean(highlight) &&
            (edge.sourceId === highlight || edge.targetId === highlight);
          const isMemoEdge =
            edge.targetId.startsWith('memo:') ||
            edge.sourceId.startsWith('memo:');
          const isGhostEdge =
            edge.targetId.startsWith('unresolved:') ||
            edge.targetId.startsWith('tag:');
          const alpha = emphasized
            ? 0.94
            : highlight
              ? 0.08
              : isMemoEdge
                ? 0.62
                : isGhostEdge
                  ? 0.28
                  : 0.42;
          const strokeCss = emphasized
            ? isMemoEdge
              ? '#f59e0b'
              : accent
            : isMemoEdge
              ? '#f59e0b'
              : lineColor;
          const rgba = parseCssColorToRgba(strokeCss, alpha);
          const lineWidth =
            (baseLineWidth *
              (0.85 + Math.log2(Math.max(1, edge.weight)) * 0.35)) /
            zoom;
          const isDashed = Boolean(
            edge.planTitle ||
            edge.targetId.startsWith('unresolved:') ||
            isMemoEdge,
          );

          if (source === target) {
            const loopR = source.radius * 0.9;
            const dashCount = isDashed
              ? Math.max(8, Math.round((Math.PI * 2 * loopR) / (7 / zoom)))
              : 0;
            batch.pushNode(
              source.x + source.radius,
              source.y - source.radius,
              loopR,
              'ring',
              [0, 0, 0, 0],
              rgba,
              lineWidth,
              dashCount,
            );
            continue;
          }

          const dx = target.x - source.x;
          const dy = target.y - source.y;
          const distance = Math.hypot(dx, dy);
          if (distance < 0.001) continue;
          const ux = dx / distance;
          const uy = dy / distance;
          const endX = target.x - ux * (target.radius + 1 / zoom);
          const endY = target.y - uy * (target.radius + 1 / zoom);

          batch.pushStraightEdge(
            source.x,
            source.y,
            endX,
            endY,
            lineWidth,
            rgba,
            isDashed ? 7 / zoom : 0,
          );

          if (model.showArrows && distance * zoom > 18) {
            const arrow = (5.5 + baseLineWidth * 0.8) / zoom;
            batch.pushArrow(endX, endY, ux, uy, arrow, arrow * 0.5, rgba);
          }
        }
      }

      for (const node of visibleNodes) {
        const point = points.get(node.id);
        if (!point) continue;
        const screenX = point.x * zoom + w / 2 + x;
        const screenY = point.y * zoom + h / 2 + y;
        if (
          screenX < -48 ||
          screenX > w + 48 ||
          screenY < -48 ||
          screenY > h + 48
        ) {
          continue;
        }

        const isHovered = node.id === highlight;
        const isRelated = Boolean(highlight) && related.has(node.id);
        const isCurrent = node.id === model.current;
        const isSelected = node.id === model.selected;
        const dimmed = Boolean(highlight) && !isRelated;

        const nodeAlpha = dimmed ? 0.14 : node.type === 'unresolved' ? 0.55 : 1;
        const fillColor =
          isHovered && node.type !== 'memo' ? accent : resolveNodeColor(node);
        const fillRgba = parseCssColorToRgba(fillColor, nodeAlpha);

        if (node.type === 'memo') {
          batch.pushNode(
            point.x,
            point.y,
            point.radius * 1.18,
            'diamond',
            fillRgba,
          );
          batch.pushNode(
            point.x,
            point.y,
            point.radius + 3.2 / zoom,
            'ring',
            [0, 0, 0, 0],
            parseCssColorToRgba(fillColor, dimmed ? 0.08 : 0.38),
            1.1 / zoom,
            0,
          );
        } else {
          batch.pushNode(point.x, point.y, point.radius, 'circle', fillRgba);
        }

        if (node.type === 'unresolved') {
          const r = point.radius + 1.6 / zoom;
          const dashCount = Math.max(
            8,
            Math.round((Math.PI * 2 * r) / (4 / zoom)),
          );
          batch.pushNode(
            point.x,
            point.y,
            r,
            'ring',
            [0, 0, 0, 0],
            fillRgba,
            1.1 / zoom,
            dashCount,
          );
        }

        if (isHovered || isCurrent || isSelected || point.pinned) {
          const r = point.radius + 2.8 / zoom;
          const ringColor = parseCssColorToRgba(
            isHovered || isCurrent ? accent : ink,
            nodeAlpha,
          );
          const ringW = (isHovered || isCurrent ? 2 : 1.3) / zoom;
          const dashCount =
            point.pinned && !isHovered && !isCurrent
              ? Math.max(8, Math.round((Math.PI * 2 * r) / (5 / zoom)))
              : 0;
          batch.pushNode(
            point.x,
            point.y,
            r,
            'ring',
            [0, 0, 0, 0],
            ringColor,
            ringW,
            dashCount,
          );
        }

        const degree = node.inDegree + node.outDegree;
        const forceShow = isHovered || isRelated || isCurrent || isSelected;
        const hubBoost = degree >= 4 ? Math.min(0.65, (zoom - 0.35) * 0.9) : 0;
        const effectiveAlpha = forceShow
          ? isHovered
            ? 1
            : 0.92
          : Math.max(baseLabelAlpha, Math.max(0, hubBoost));

        if (effectiveAlpha > 0.04) {
          labelCandidates.push({
            node,
            x: point.x,
            y: point.y,
            screenX,
            screenY,
            radius: point.radius,
            priority:
              (isHovered ? 10000 : 0) +
              (isCurrent ? 5000 : 0) +
              (isRelated ? 2000 : 0) +
              (isSelected ? 1000 : 0) +
              (node.type === 'memo' ? 350 : 0) +
              degree * 10 +
              (node.type === 'tag' ? 5 : 0),
            forceShow: isHovered || isCurrent,
            alpha: dimmed ? 0.08 : effectiveAlpha,
          });
        }
      }

      renderedOnGpu = renderer.render(
        { width: w, height: h, dpr, offsetX: x, offsetY: y, zoom },
        batch,
      );
    }

    if (!renderedOnGpu) {
      // Automatic Canvas2D fallback when WebGL2 is unavailable
      ctx.save();
      ctx.translate(w / 2 + x, h / 2 + y);
      ctx.scale(zoom, zoom);

      if (model.showEdges) {
        for (const edge of model.view.edges) {
          if (
            !activeNodeSet.has(edge.sourceId) ||
            !activeNodeSet.has(edge.targetId)
          )
            continue;
          const source = points.get(edge.sourceId);
          const target = points.get(edge.targetId);
          if (!source || !target) continue;
          const emphasized =
            Boolean(highlight) &&
            (edge.sourceId === highlight || edge.targetId === highlight);
          const isMemoEdge =
            edge.targetId.startsWith('memo:') ||
            edge.sourceId.startsWith('memo:');
          const isGhostEdge =
            edge.targetId.startsWith('unresolved:') ||
            edge.targetId.startsWith('tag:');
          ctx.globalAlpha = emphasized
            ? 0.94
            : highlight
              ? 0.08
              : isMemoEdge
                ? 0.62
                : isGhostEdge
                  ? 0.28
                  : 0.42;
          ctx.fillStyle = ctx.strokeStyle = emphasized
            ? isMemoEdge
              ? '#f59e0b'
              : accent
            : isMemoEdge
              ? '#f59e0b'
              : lineColor;
          ctx.lineWidth =
            (baseLineWidth *
              (0.85 + Math.log2(Math.max(1, edge.weight)) * 0.35)) /
            zoom;
          ctx.setLineDash(
            edge.planTitle ||
              edge.targetId.startsWith('unresolved:') ||
              isMemoEdge
              ? [4 / zoom, 3 / zoom]
              : [],
          );

          const dx = target.x - source.x;
          const dy = target.y - source.y;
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
          const ux = dx / distance;
          const uy = dy / distance;
          const endX = target.x - ux * (target.radius + 1 / zoom);
          const endY = target.y - uy * (target.radius + 1 / zoom);
          ctx.beginPath();
          ctx.moveTo(source.x, source.y);
          ctx.lineTo(endX, endY);
          ctx.stroke();

          if (model.showArrows && distance * zoom > 18) {
            const arrow = (5.5 + baseLineWidth * 0.8) / zoom;
            ctx.beginPath();
            ctx.moveTo(endX, endY);
            ctx.lineTo(
              endX - ux * arrow - uy * arrow * 0.5,
              endY - uy * arrow + ux * arrow * 0.5,
            );
            ctx.lineTo(
              endX - ux * arrow + uy * arrow * 0.5,
              endY - uy * arrow - ux * arrow * 0.5,
            );
            ctx.closePath();
            ctx.fill();
          }
        }
      }
      ctx.setLineDash([]);

      for (const node of visibleNodes) {
        const point = points.get(node.id);
        if (!point) continue;
        const screenX = point.x * zoom + w / 2 + x;
        const screenY = point.y * zoom + h / 2 + y;
        if (
          screenX < -48 ||
          screenX > w + 48 ||
          screenY < -48 ||
          screenY > h + 48
        ) {
          continue;
        }

        const isHovered = node.id === highlight;
        const isRelated = Boolean(highlight) && related.has(node.id);
        const isCurrent = node.id === model.current;
        const isSelected = node.id === model.selected;
        const dimmed = Boolean(highlight) && !isRelated;

        ctx.globalAlpha = dimmed ? 0.14 : node.type === 'unresolved' ? 0.55 : 1;

        const fillColor =
          isHovered && node.type !== 'memo' ? accent : resolveNodeColor(node);
        ctx.fillStyle = fillColor;
        if (node.type === 'memo') {
          const r = point.radius * 1.18;
          ctx.beginPath();
          ctx.moveTo(point.x, point.y - r);
          ctx.lineTo(point.x + r, point.y);
          ctx.lineTo(point.x, point.y + r);
          ctx.lineTo(point.x - r, point.y);
          ctx.closePath();
          ctx.fill();
          ctx.strokeStyle = fillColor;
          ctx.lineWidth = 1.1 / zoom;
          ctx.globalAlpha = dimmed ? 0.08 : 0.38;
          ctx.beginPath();
          ctx.arc(point.x, point.y, point.radius + 3.2 / zoom, 0, Math.PI * 2);
          ctx.stroke();
          ctx.globalAlpha = dimmed ? 0.14 : 1;
        } else {
          ctx.beginPath();
          ctx.arc(point.x, point.y, point.radius, 0, Math.PI * 2);
          ctx.fill();
        }

        if (node.type === 'unresolved') {
          ctx.strokeStyle = fillColor;
          ctx.lineWidth = 1.1 / zoom;
          ctx.setLineDash([2 / zoom, 2 / zoom]);
          ctx.beginPath();
          ctx.arc(point.x, point.y, point.radius + 1.6 / zoom, 0, Math.PI * 2);
          ctx.stroke();
          ctx.setLineDash([]);
        }

        if (isHovered || isCurrent || isSelected || point.pinned) {
          ctx.strokeStyle = isHovered || isCurrent ? accent : ink;
          ctx.lineWidth = (isHovered || isCurrent ? 2 : 1.3) / zoom;
          if (point.pinned && !isHovered && !isCurrent) {
            ctx.setLineDash([3 / zoom, 2 / zoom]);
          }
          ctx.beginPath();
          ctx.arc(point.x, point.y, point.radius + 2.8 / zoom, 0, Math.PI * 2);
          ctx.stroke();
          ctx.setLineDash([]);
        }

        const degree = node.inDegree + node.outDegree;
        const forceShow = isHovered || isRelated || isCurrent || isSelected;
        const hubBoost = degree >= 4 ? Math.min(0.65, (zoom - 0.35) * 0.9) : 0;
        const effectiveAlpha = forceShow
          ? isHovered
            ? 1
            : 0.92
          : Math.max(baseLabelAlpha, Math.max(0, hubBoost));

        if (effectiveAlpha > 0.04) {
          labelCandidates.push({
            node,
            x: point.x,
            y: point.y,
            screenX,
            screenY,
            radius: point.radius,
            priority:
              (isHovered ? 10000 : 0) +
              (isCurrent ? 5000 : 0) +
              (isRelated ? 2000 : 0) +
              (isSelected ? 1000 : 0) +
              (node.type === 'memo' ? 350 : 0) +
              degree * 10 +
              (node.type === 'tag' ? 5 : 0),
            forceShow: isHovered || isCurrent,
            alpha: dimmed ? 0.08 : effectiveAlpha,
          });
        }
      }

      ctx.restore();
    }

    // 3. Draw crisp screen-space labels on transparent Canvas2D overlay with cached measureText widths
    labelCandidates.sort((a, b) => b.priority - a.priority);
    const fontPx = 11.5;
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.font = `${fontPx}px var(--ui-font, system-ui, sans-serif)`;
    const widthCache = labelWidthCache.current;
    const placedBoxes: Array<{
      x1: number;
      y1: number;
      x2: number;
      y2: number;
    }> = [];

    for (const item of labelCandidates) {
      const chars = Array.from(item.node.title);
      const label =
        chars.length > 22 ? `${chars.slice(0, 21).join('')}…` : item.node.title;
      let textW = widthCache.get(label);
      if (textW === undefined) {
        textW = ctx.measureText(label).width;
        if (widthCache.size >= 2048) widthCache.clear();
        widthCache.set(label, textW);
      }
      const screenWidth = textW + 10;
      const screenHeight = fontPx + 6;
      const boxY = item.screenY + item.radius * zoom + 4;
      const box = {
        x1: item.screenX - screenWidth / 2,
        y1: boxY,
        x2: item.screenX + screenWidth / 2,
        y2: boxY + screenHeight,
      };

      if (!item.forceShow) {
        let collides = false;
        for (const prev of placedBoxes) {
          if (
            box.x1 < prev.x2 &&
            box.x2 > prev.x1 &&
            box.y1 < prev.y2 &&
            box.y2 > prev.y1
          ) {
            collides = true;
            break;
          }
        }
        if (collides) continue;
      }

      placedBoxes.push(box);
      ctx.globalAlpha = item.alpha;
      ctx.fillStyle =
        item.node.id === highlight
          ? ink
          : item.node.type === 'unresolved'
            ? muted
            : ink;
      ctx.fillText(label, item.screenX, boxY);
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
      options.current.cache.viewport = next;
      if (manual) manuallyPositioned.current = true;
      setZoomPercent(Math.round(next.zoom * 100));
      draw();
    },
    [draw],
  );

  const fit = useCallback(
    (manual = true) => {
      const { w, h } = bounds.current;
      const nodes = layoutNodes.current;
      if (!w || !h || !nodes.length) return;
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (const node of nodes) {
        minX = Math.min(minX, node.x - node.radius);
        minY = Math.min(minY, node.y - node.radius);
        maxX = Math.max(maxX, node.x + node.radius);
        maxY = Math.max(maxY, node.y + node.radius);
      }
      const pad = 56;
      const spanX = Math.max(120, maxX - minX);
      const spanY = Math.max(120, maxY - minY);
      const zoom = Math.min(
        1.5,
        Math.max(0.12, Math.min((w - pad * 2) / spanX, (h - pad * 2) / spanY)),
      );
      const cx = (minX + maxX) / 2;
      const cy = (minY + maxY) / 2;
      updateViewport({ zoom, x: -cx * zoom, y: -cy * zoom }, manual);
    },
    [updateViewport],
  );

  useEffect(() => {
    const container = host.current;
    const el = canvas.current;
    if (!container || !el) return;

    const glEl = glCanvas.current;
    const renderer = glEl ? WebGL2GraphRenderer.tryCreate(glEl) : null;
    glRenderer.current = renderer;
    setRenderBackend(renderer ? 'webgl2' : 'canvas2d');

    const syncSize = () => {
      const rect = container.getBoundingClientRect();
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      bounds.current = { w: rect.width, h: rect.height };
      el.width = Math.max(1, Math.round(rect.width * dpr));
      el.height = Math.max(1, Math.round(rect.height * dpr));
      const ctx = el.getContext('2d');
      ctx?.setTransform(dpr, 0, 0, dpr, 0, 0);
      if (!manuallyPositioned.current) fit(false);
      draw();
    };
    syncSize();
    const resize = new ResizeObserver(syncSize);
    resize.observe(container);
    const intersection = new IntersectionObserver((entries) => {
      setOnscreen(entries[0]?.isIntersecting ?? true);
    });
    intersection.observe(container);
    const appearance = new MutationObserver(() => {
      labelWidthCache.current.clear();
      draw();
    });
    appearance.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme', 'class', 'style'],
    });
    const media = matchMedia(reducedMotion);
    const motion = () => setLessMotion(media.matches);
    media.addEventListener('change', motion);
    const visibility = () => setTabVisible(!document.hidden);
    document.addEventListener('visibilitychange', visibility);

    const applyFrame = (data: {
      generation: number;
      positions: Float32Array;
      settled: boolean;
    }) => {
      if (data.generation !== generation.current) return;
      for (const [index, node] of layoutNodes.current.entries()) {
        if (mouse.current?.moved && mouse.current.node?.id === node.id) {
          continue;
        }
        node.x = data.positions[index * 2];
        node.y = data.positions[index * 2 + 1];
      }
      spatialDirty.current = true;
      nativeSettled.current = data.settled;
      setSettled(data.settled);
      if (data.settled) {
        options.current.cache.settledGeometry = geometryRef.current;
      }
      if (!manuallyPositioned.current) fit(false);
      draw();
    };

    const useRustLayout = NativeGraphLayoutSession.isAvailable();
    if (useRustLayout) {
      nativeLayout.current = new NativeGraphLayoutSession(
        `vault-graph-${Math.random().toString(36).slice(2, 10)}`,
      );
      setLayoutBackend('rust-native');
    } else {
      setLayoutBackend('worker');
      const layout = new Worker(
        new URL('./vault-graph-layout.worker.ts', import.meta.url),
        { type: 'module' },
      );
      worker.current = layout;
      layout.onmessage = ({ data }: MessageEvent<LayoutFrame>) => {
        applyFrame(data);
      };
    }

    // Store applyFrame on ref-like closure via helper for Rust stepping loop
    nativeApplyRef.current = applyFrame;

    return () => {
      if (nativeStepTimer.current !== null) {
        window.clearTimeout(nativeStepTimer.current);
        nativeStepTimer.current = null;
      }
      void nativeLayout.current?.dispose();
      nativeLayout.current = null;
      renderer?.dispose();
      glRenderer.current = null;
      worker.current?.terminate();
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

  const nativeApplyRef = useRef<((frame: DecodedGraphFrame) => void) | null>(
    null,
  );

  const scheduleNativeStep = useCallback(() => {
    const session = nativeLayout.current;
    if (!session || pausedRef.current || nativeSettled.current) return;
    if (nativeStepTimer.current !== null) return;
    const delay = layoutNodes.current.length > 600 ? 24 : 16;
    nativeStepTimer.current = window.setTimeout(() => {
      nativeStepTimer.current = null;
      if (!nativeLayout.current || pausedRef.current || nativeSettled.current) {
        return;
      }
      void nativeLayout.current.step(2).then((frame) => {
        if (!frame) return;
        nativeApplyRef.current?.(frame);
        if (!frame.settled && !pausedRef.current) {
          scheduleNativeStep();
        }
      });
    }, delay);
  }, []);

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
      const angle = index * Math.PI * (3 - Math.sqrt(5));
      const dist = 56 * Math.sqrt(index + 1);
      const old = model.cache.points.get(node.id);
      const next = old ?? {
        id: node.id,
        x: Math.cos(angle) * dist,
        y: Math.sin(angle) * dist,
        radius: 0,
      };
      if (reset && !next.pinned) {
        next.x = Math.cos(angle + relayout * 0.45) * dist;
        next.y = Math.sin(angle + relayout * 0.45) * dist;
      }
      next.radius = nodeRadius(node, model.nodeSize);
      model.cache.points.set(node.id, next);
      return next;
    });
    spatialDirty.current = true;
    const reheat = reset || model.cache.settledGeometry !== geometry;
    if (reheat) model.cache.settledGeometry = undefined;
    const gen = ++generation.current;
    const linkPairs: [number, number, number][] = model.view.edges
      .filter((edge) => ids.has(edge.sourceId) && ids.has(edge.targetId))
      .map((edge) => [
        ids.get(edge.sourceId)!,
        ids.get(edge.targetId)!,
        edge.weight,
      ]);

    if (nativeLayout.current) {
      nativeSettled.current = !reheat || layoutNodes.current.length <= 1;
      void nativeLayout.current
        .sync(
          gen,
          layoutNodes.current,
          linkPairs,
          model.forces,
          reheat,
          reheat ? 3 : 0,
        )
        .then((frame) => {
          if (!frame) return;
          nativeApplyRef.current?.(frame);
          if (!frame.settled) scheduleNativeStep();
        });
    } else {
      worker.current?.postMessage({
        type: 'graph',
        generation: gen,
        nodes: layoutNodes.current,
        links: linkPairs,
        forces: model.forces,
        reheat,
      } satisfies LayoutRequest);
    }
    if (!manuallyPositioned.current) fit(false);
    draw();
  }, [geometry, relayout, draw, fit, scheduleNativeStep]);

  useEffect(() => {
    if (nativeLayout.current) {
      nativeSettled.current = false;
      void nativeLayout.current.updateForces(forces).then(() => {
        scheduleNativeStep();
      });
    } else {
      worker.current?.postMessage({
        type: 'forces',
        forces,
      } satisfies LayoutRequest);
    }
  }, [forces, scheduleNativeStep]);

  useEffect(() => {
    if (nativeLayout.current) {
      if (!paused && !nativeSettled.current) scheduleNativeStep();
    } else {
      worker.current?.postMessage({
        type: 'pause',
        paused,
      } satisfies LayoutRequest);
    }
  }, [paused, scheduleNativeStep]);

  useLayoutEffect(() => {
    draw();
  }, [
    props.current,
    props.selected,
    props.showEdges,
    props.showArrows,
    props.linkThickness,
    props.textFadeThreshold,
    props.colorGroups,
    props.timelapseCutoff,
    draw,
  ]);

  useEffect(() => {
    if (!recenter) return;
    const point = options.current.current
      ? cache.points.get(options.current.current)
      : undefined;
    if (point) {
      const zoom = Math.max(viewport.current.zoom, 1.05);
      updateViewport({ zoom, x: -point.x * zoom, y: -point.y * zoom }, true);
    } else fit(true);
  }, [cache, recenter, fit, updateViewport]);

  useEffect(() => {
    if (!fitNonce) return;
    fit(true);
  }, [fitNonce, fit]);

  const zoomAt = useCallback(
    (factor: number, anchor: Point = { x: 0, y: 0 }) => {
      const old = viewport.current;
      const zoom = Math.min(6, Math.max(0.06, old.zoom * factor));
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
      // Inline charts embedded inside prose require Ctrl/Cmd so document scroll works;
      // Full-screen & sidebar Graph Views zoom directly on wheel just like Obsidian!
      if (options.current.inline && !event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      const rect = el.getBoundingClientRect();
      zoomAt(Math.exp(-event.deltaY * 0.0018), {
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
    if (spatialDirty.current) {
      const index = spatialIndex.current;
      index.clear();
      for (const node of layoutNodes.current) {
        index.insert(node.x, node.y, node.radius, node);
      }
      spatialDirty.current = false;
    }
    const zoom = viewport.current.zoom;
    const extraPad = Math.max(3, 8 / zoom);
    return spatialIndex.current.queryPoint(
      point.x,
      point.y,
      extraPad,
      (_node, baseRadius) => Math.max(baseRadius + 3, 8 / zoom),
    );
  }

  function handleMove(event: PointerEvent<HTMLCanvasElement>) {
    const drag = mouse.current;
    if (drag?.id === event.pointerId) {
      const dx = event.clientX - drag.origin.x;
      const dy = event.clientY - drag.origin.y;
      if (!drag.moved && Math.hypot(dx, dy) < 4) return;
      drag.moved = true;
      if (drag.node) {
        const point = drag.node;
        point.x = drag.initial.x + dx / viewport.current.zoom;
        point.y = drag.initial.y + dy / viewport.current.zoom;
        point.pinned = true;
        spatialDirty.current = true;
        if (nativeLayout.current) {
          nativeSettled.current = false;
          void nativeLayout.current.pin(point.id, point.x, point.y, true);
          scheduleNativeStep();
        } else {
          worker.current?.postMessage({
            type: 'pin',
            id: point.id,
            x: point.x,
            y: point.y,
            pinned: true,
          } satisfies LayoutRequest);
        }
        draw();
      } else {
        updateViewport(
          {
            ...viewport.current,
            x: drag.initial.x + dx,
            y: drag.initial.y + dy,
          },
          true,
        );
      }
      return;
    }

    const hit = hitTest(graphPoint(event));
    const node = view.nodes.find((candidate) => candidate.id === hit?.id);
    if (hoverId.current !== node?.id) {
      hoverId.current = node?.id;
      const rect = event.currentTarget.getBoundingClientRect();
      setHover(
        node
          ? {
              node,
              x: event.clientX - rect.left,
              y: event.clientY - rect.top,
              ctrlPreview: event.ctrlKey || event.metaKey,
            }
          : undefined,
      );
      draw();
    } else if (node && hover) {
      const wantPreview = event.ctrlKey || event.metaKey;
      if (wantPreview !== hover.ctrlPreview) {
        setHover({ ...hover, ctrlPreview: wantPreview });
      }
    }
  }

  function handleEnd(event: PointerEvent<HTMLCanvasElement>) {
    const drag = mouse.current;
    mouse.current = null;
    if (!drag || drag.id !== event.pointerId) return;

    if (drag.moved && drag.node) {
      // Obsidian elastic drag: release unless Shift was held or node was already pinned
      if (!event.shiftKey && !drag.wasPinned) {
        drag.node.pinned = false;
        if (nativeLayout.current) {
          nativeSettled.current = false;
          void nativeLayout.current.release(drag.node.id);
          scheduleNativeStep();
        } else {
          worker.current?.postMessage({
            type: 'release',
            id: drag.node.id,
          } satisfies LayoutRequest);
        }
      }
      return;
    }

    if (drag.moved || event.type !== 'pointerup') return;
    const node = view.nodes.find((candidate) => candidate.id === drag.node?.id);
    if (node) {
      props.onOpen(node, {
        split: event.ctrlKey || event.metaKey || event.altKey,
      });
      return;
    }
    if (!props.showEdges) return;
    const point = graphPoint(event);
    let nearest: VisualGraphEdge | undefined;
    let closest = (7 / viewport.current.zoom) ** 2;
    for (const edge of view.edges) {
      const a = cache.points.get(edge.sourceId);
      const b = cache.points.get(edge.targetId);
      if (!a || !b) continue;
      const distance = edgeDistanceSq(point, a, b);
      if (distance < closest) {
        nearest = edge;
        closest = distance;
      }
    }
    if (nearest) props.onEdge(nearest);
  }

  const hoverExcerpt = useMemo(() => {
    if (!hover) return '';
    if (hover.node.type === 'memo') {
      return hover.node.memoExcerpt || '点击查看完整小记（支持数学公式渲染）';
    }
    if (!props.sources) return '';
    if (hover.node.type === 'unresolved')
      return '尚未创建的笔记 · 点击即可直接新建';
    if (hover.node.type === 'tag')
      return `标签节点 · 关联 ${hover.node.inDegree} 篇笔记`;
    return extractPreviewLine(props.sources.get(hover.node.path));
  }, [hover, props.sources]);

  return (
    <div
      ref={host}
      className="vault-graph-canvas"
      data-layout={paused ? 'paused' : settled ? 'settled' : 'moving'}
      data-render-backend={renderBackend}
      data-layout-backend={layoutBackend}
    >
      <canvas
        ref={glCanvas}
        aria-hidden="true"
        style={{
          position: 'absolute',
          inset: 0,
          width: '100%',
          height: '100%',
          pointerEvents: 'none',
          display: 'block',
        }}
      />
      <canvas
        ref={canvas}
        style={{ position: 'relative', zIndex: 1 }}
        aria-label="可交互的文件星系图"
        onPointerMove={handleMove}
        onPointerUp={handleEnd}
        onPointerCancel={handleEnd}
        onPointerLeave={() => {
          if (!mouse.current && hoverId.current) {
            hoverId.current = undefined;
            setHover(undefined);
            draw();
          }
        }}
        onPointerDown={(event) => {
          if (event.button !== 0) return;
          const node = hitTest(graphPoint(event));
          mouse.current = {
            id: event.pointerId,
            origin: { x: event.clientX, y: event.clientY },
            initial: { ...(node ?? viewport.current) },
            node,
            wasPinned: Boolean(node?.pinned),
            moved: false,
          };
          event.currentTarget.setPointerCapture(event.pointerId);
        }}
        onContextMenu={(event) => {
          const hit = hitTest(graphPoint(event));
          const node = view.nodes.find((c) => c.id === hit?.id);
          if (!node) return;
          event.preventDefault();
          props.onNodeMenu(node, { x: event.clientX, y: event.clientY });
        }}
      />

      {/* Minimal Bottom-Right Zoom Pill */}
      <div className="vault-graph-zoom-pill" aria-label="缩放控制">
        <button type="button" title="缩小" onClick={() => zoomAt(0.82)}>
          −
        </button>
        <button
          type="button"
          className="vault-graph-zoom-readout"
          title="适配全部节点"
          onClick={() => fit(true)}
        >
          {zoomPercent}%
        </button>
        <button type="button" title="放大" onClick={() => zoomAt(1.22)}>
          +
        </button>
      </div>

      {/* Hover Tooltip / Page Preview Card */}
      {hover && (
        <div
          className="vault-graph-tooltip"
          style={{
            left: Math.min(hover.x + 14, Math.max(8, bounds.current.w - 252)),
            top: Math.min(hover.y + 14, Math.max(8, bounds.current.h - 130)),
          }}
        >
          <strong>{hover.node.title}</strong>
          {hover.node.type !== 'tag' && (
            <span className="vault-graph-tooltip-path">{hover.node.path}</span>
          )}
          <span className="vault-graph-tooltip-meta">
            {hover.node.type === 'memo'
              ? `阅读小记 · ${hover.node.memoCharCount ?? 0} 字 · 点击查看渲染内容`
              : `入链 ${hover.node.inDegree} · 出链 ${hover.node.outDegree}`}
          </span>
          {hoverExcerpt && (
            <p className="vault-graph-tooltip-excerpt">{hoverExcerpt}</p>
          )}
        </div>
      )}
    </div>
  );
}
