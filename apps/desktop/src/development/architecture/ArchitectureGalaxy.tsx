import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import {
  buildGalaxyAdjacencyMap,
  createGalaxyPhysicsState,
  stepGalaxyPhysics,
  type GalaxyPhysicsNode,
} from '../../graph/galaxy-physics';
import type {
  ArchitectureLink,
  ArchitectureNode,
  ArchitectureSlice,
  RuntimeOverlay,
} from './architecture-api';

interface Point {
  x: number;
  y: number;
}
interface Camera extends Point {
  zoom: number;
}
interface Drag {
  pointerId: number;
  start: Point;
  base: Point;
  id: string | null;
  moved: boolean;
}
const WIDTH = 1000;
const HEIGHT = 650;
const CENTRE = { x: WIDTH / 2, y: HEIGHT / 2 };
const HOME: Camera = { ...CENTRE, zoom: 1 };
const TAU = 2 * Math.PI;

type Positions = Record<string, Point>;
function readPositions(key: string): Positions {
  try {
    const data: unknown = JSON.parse(localStorage.getItem(key) ?? '{}');
    if (!data || typeof data !== 'object' || Array.isArray(data)) return {};
    return Object.fromEntries(
      Object.entries(data).filter(
        ([, point]: [string, Point]) =>
          point &&
          Number.isFinite(point.x) &&
          Number.isFinite(point.y) &&
          Math.abs(point.x) < 40_000 &&
          Math.abs(point.y) < 40_000,
      ),
    );
  } catch {
    return {};
  }
}

function radius(node: ArchitectureNode, centre = false) {
  if (centre) return 33;
  return Math.min(
    node.kind === 'module' ? 23 : 16,
    Math.max(8, Math.log2(node.lines + 3) * 1.45),
  );
}

function layout(slice: ArchitectureSlice, saved: Positions) {
  const nodes: GalaxyPhysicsNode[] = [
    {
      id: slice.focus.id,
      kind: 'sun',
      radius: radius(slice.focus, true),
      x: 0,
      y: 0,
    },
  ];
  const perOrbit = [12, 20, 40];
  const ranges = [151, 262, 405];
  const counts = perOrbit.map((count, index) =>
    Math.min(
      count,
      Math.max(
        0,
        slice.nodes.length -
          perOrbit.slice(0, index).reduce((sum, size) => sum + size, 0),
      ),
    ),
  );
  let orbit = 0;
  let position = 0;
  for (const node of slice.nodes) {
    if (position >= perOrbit[orbit]) {
      orbit++;
      position = 0;
    }
    const ringRadius = ranges[orbit] ?? 405;
    const angle =
      (position / Math.max(1, counts[orbit])) * TAU +
      (slice.nodes.length <= 2 ? 0 : -Math.PI / 2) +
      orbit * 0.19;
    nodes.push({
      id: node.id,
      parentId: slice.focus.id,
      kind:
        node.kind === 'module'
          ? 'cluster'
          : node.kind === 'file'
            ? 'planet'
            : 'satellite',
      radius: radius(node),
      orbitRadius: ringRadius,
      orbitAngle: angle,
      x: Math.cos(angle) * ringRadius,
      y: Math.sin(angle) * ringRadius,
    });
    position++;
  }
  const state = createGalaxyPhysicsState({
    nodes,
    links: nodes.slice(1).map((node) => ({
      source: slice.focus.id,
      target: node.id,
      kind: 'orbit',
    })),
  });
  for (let tick = 0; tick < 44; tick++) stepGalaxyPhysics(state);
  return Object.fromEntries(
    state.bodyList.map((node) => [
      node.id,
      saved[node.id] ?? { x: node.x, y: node.y },
    ]),
  );
}

function linkPath(
  from: Point,
  to: Point,
  startRadius: number,
  endRadius: number,
  bend: number,
) {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const length = Math.max(Math.hypot(dx, dy), 1);
  const x = dx / length;
  const y = dy / length;
  const centreProjection = -(from.x * x + from.y * y);
  const centreDistance = Math.abs(from.x * y - from.y * x);
  const detour =
    centreProjection > startRadius &&
    centreProjection < length - endRadius &&
    centreDistance < 43
      ? Math.sign(bend) * 68
      : 0;
  const curve = bend + detour;
  return `M ${from.x + x * startRadius},${from.y + y * startRadius} Q ${(from.x + to.x) / 2 - y * curve},${(from.y + to.y) / 2 + x * curve} ${to.x - x * (endRadius + 5)},${to.y - y * (endRadius + 5)}`;
}

function fitCamera(points: Point[]): Camera {
  const extentX = Math.max(
    90,
    ...points.map((point) => Math.abs(point.x) + 80),
  );
  const extentY = Math.max(
    100,
    ...points.map((point) => Math.abs(point.y) + 52),
  );
  return {
    ...CENTRE,
    zoom: Math.min(1.3, WIDTH / (extentX * 2.12), HEIGHT / (extentY * 2.12)),
  };
}

function label(name: string) {
  return Array.from(name).length > 26
    ? `${Array.from(name).slice(0, 25).join('')}…`
    : name;
}

export function ArchitectureGalaxy({
  root,
  slice,
  links,
  containment,
  neighbours,
  selected,
  overlay,
  onSelect,
  onEnter,
  onLink,
  onObservedLink,
}: {
  root: string;
  slice: ArchitectureSlice;
  links: ArchitectureLink[];
  containment: boolean;
  neighbours: boolean;
  selected: string | null;
  overlay: RuntimeOverlay | null;
  onSelect: (node: ArchitectureNode) => void;
  onEnter: (node: ArchitectureNode) => void;
  onLink: (link: ArchitectureLink) => void;
  onObservedLink?: (link: import('./architecture-api').RuntimeLink) => void;
}) {
  const key = `seamind:architecture-layout:v1:${root}:${slice.focus.id}`;
  const [pinned, setPinned] = useState<Positions>(() => readPositions(key));
  const [moving, setMoving] = useState<{ id: string; point: Point } | null>(
    null,
  );
  const [hover, setHover] = useState<string | null>(null);
  const positions = useMemo(() => layout(slice, pinned), [slice, pinned]);
  const [camera, setCamera] = useState<Camera>(() =>
    fitCamera(Object.values(positions)),
  );
  const svg = useRef<SVGSVGElement>(null);
  const drag = useRef<Drag | null>(null);
  const lastClick = useRef<{ id: string; time: number } | null>(null);
  const marker = `architecture-arrow-${useId().replace(/:/g, '')}`;
  const nodes = useMemo(() => [slice.focus, ...slice.nodes], [slice]);
  const byId = useMemo(
    () => new Map(nodes.map((node) => [node.id, node])),
    [nodes],
  );
  const active = hover ?? selected;
  const adjacency = useMemo(
    () =>
      buildGalaxyAdjacencyMap(
        nodes.map((node) => ({
          id: node.id,
          kind: node.id === slice.focus.id ? 'sun' : 'planet',
        })),
        links.map((link) => ({ ...link, kind: 'cross_link' })),
      ),
    [nodes, links, slice.focus.id],
  );
  const nearby = active ? adjacency.get(active) : null;
  const visibleLinks =
    neighbours && active
      ? links.filter((link) => link.source === active || link.target === active)
      : links;
  const observed = useMemo(
    () =>
      overlay?.links.filter(
        (link) =>
          link.scope === slice.focus.id &&
          byId.has(link.source) &&
          byId.has(link.target),
      ) ?? [],
    [overlay, slice.focus.id, byId],
  );

  function svgPoint(clientX: number, clientY: number): Point {
    const transform = svg.current?.getScreenCTM()?.inverse();
    if (!transform) return { x: clientX, y: clientY };
    return new DOMPoint(clientX, clientY).matrixTransform(transform);
  }

  useEffect(() => {
    const element = svg.current;
    if (!element) return;
    const wheel = (event: WheelEvent) => {
      event.preventDefault();
      const matrix = element.getScreenCTM()?.inverse();
      if (!matrix) return;
      const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(
        matrix,
      );
      const multiplier = Math.exp(
        -event.deltaY * (event.deltaMode === 1 ? 0.024 : 0.0013),
      );
      setCamera((current) => {
        const zoom = Math.max(0.2, Math.min(3.5, current.zoom * multiplier));
        const factor = zoom / current.zoom;
        return {
          x: point.x - (point.x - current.x) * factor,
          y: point.y - (point.y - current.y) * factor,
          zoom,
        };
      });
    };
    element.addEventListener('wheel', wheel, { passive: false });
    return () => element.removeEventListener('wheel', wheel);
  }, []);

  function start(event: ReactPointerEvent, node?: ArchitectureNode) {
    if (event.button !== 0) return;
    event.stopPropagation();
    const id = node?.id ?? null;
    drag.current = {
      pointerId: event.pointerId,
      start: svgPoint(event.clientX, event.clientY),
      base: id ? positions[id] : camera,
      id,
      moved: false,
    };
    svg.current?.setPointerCapture(event.pointerId);
  }

  function move(event: ReactPointerEvent) {
    const current = drag.current;
    if (!current || current.pointerId !== event.pointerId) return;
    const point = svgPoint(event.clientX, event.clientY);
    const dx = point.x - current.start.x;
    const dy = point.y - current.start.y;
    if (!current.moved && Math.hypot(dx, dy) < 4) return;
    current.moved = true;
    if (current.id && current.id !== slice.focus.id) {
      setMoving({
        id: current.id,
        point: {
          x: current.base.x + dx / camera.zoom,
          y: current.base.y + dy / camera.zoom,
        },
      });
    } else if (!current.id) {
      setCamera((camera) => ({
        ...camera,
        x: current.base.x + dx,
        y: current.base.y + dy,
      }));
    }
  }

  function finish(event: ReactPointerEvent) {
    const current = drag.current;
    if (!current || current.pointerId !== event.pointerId) return;
    drag.current = null;
    if (svg.current?.hasPointerCapture(event.pointerId))
      svg.current.releasePointerCapture(event.pointerId);
    if (event.type === 'pointercancel') {
      setMoving(null);
      return;
    }
    if (current.moved && current.id && current.id !== slice.focus.id) {
      const point = svgPoint(event.clientX, event.clientY);
      const next = {
        ...pinned,
        [current.id]: {
          x: current.base.x + (point.x - current.start.x) / camera.zoom,
          y: current.base.y + (point.y - current.start.y) / camera.zoom,
        },
      };
      try {
        localStorage.setItem(key, JSON.stringify(next));
      } catch {
        /* Positions remain available for this visit. */
      }
      setPinned(next);
    }
    setMoving(null);
    const node = current.id && byId.get(current.id);
    if (current.moved || !node) return;
    const now = performance.now();
    if (
      lastClick.current?.id === node.id &&
      now - lastClick.current.time < 320
    ) {
      lastClick.current = null;
      onEnter(node);
    } else {
      lastClick.current = { id: node.id, time: now };
      onSelect(node);
    }
  }

  const position = (id: string) =>
    moving?.id === id ? moving.point : (positions[id] ?? { x: 0, y: 0 });
  const edgePath = (from: string, to: string, bend: number) =>
    linkPath(
      position(from),
      position(to),
      radius(byId.get(from) ?? slice.focus, from === slice.focus.id),
      radius(byId.get(to) ?? slice.focus, to === slice.focus.id),
      bend,
    );

  return (
    <div className="architecture-canvas">
      <div className="architecture-canvas-controls" aria-label="星图视图">
        <button
          type="button"
          aria-label="缩小星图"
          onClick={() =>
            setCamera((current) => ({
              ...current,
              zoom: Math.max(0.2, current.zoom / 1.2),
            }))
          }
        >
          −
        </button>
        <button
          type="button"
          aria-label="放大星图"
          onClick={() =>
            setCamera((current) => ({
              ...current,
              zoom: Math.min(3.5, current.zoom * 1.2),
            }))
          }
        >
          +
        </button>
        <button
          type="button"
          onClick={() => setCamera(fitCamera(Object.values(positions)))}
        >
          适应画布
        </button>
        <button
          type="button"
          disabled={!Object.keys(pinned).length}
          onClick={() => {
            try {
              localStorage.removeItem(key);
            } catch {
              /* The current layout can still be reset. */
            }
            setPinned({});
            setCamera(HOME);
          }}
        >
          重置位置
        </button>
      </div>
      <svg
        ref={svg}
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        aria-label="项目架构星图"
        onPointerDown={(event) => start(event)}
        onPointerMove={move}
        onPointerUp={finish}
        onPointerCancel={finish}
      >
        <defs>
          <marker
            id={`${marker}-import`}
            markerWidth="7"
            markerHeight="7"
            refX="5"
            refY="3.5"
            orient="auto"
          >
            <path
              d="M0,0 L6,3.5 L0,7 Z"
              className="architecture-import-marker"
            />
          </marker>
          <marker
            id={`${marker}-call`}
            markerWidth="7"
            markerHeight="7"
            refX="5"
            refY="3.5"
            orient="auto"
          >
            <path d="M0,0 L6,3.5 L0,7 Z" className="architecture-call-marker" />
          </marker>
          <marker
            id={`${marker}-runtime`}
            markerWidth="7"
            markerHeight="7"
            refX="5"
            refY="3.5"
            orient="auto"
          >
            <path
              d="M0,0 L6,3.5 L0,7 Z"
              className="architecture-runtime-marker"
            />
          </marker>
        </defs>
        <g
          transform={`translate(${camera.x},${camera.y}) scale(${camera.zoom})`}
        >
          {containment &&
            slice.nodes
              .filter((node) => node.parentId === slice.focus.id)
              .map((node) => (
                <line
                  key={node.id}
                  className="architecture-orbit"
                  x1={position(slice.focus.id).x}
                  y1={position(slice.focus.id).y}
                  x2={position(node.id).x}
                  y2={position(node.id).y}
                />
              ))}
          {visibleLinks.map((link) => {
            const path = edgePath(
              link.source,
              link.target,
              link.kind === 'import' ? -18 : 28,
            );
            const description = `${byId.get(link.source)?.name} → ${byId.get(link.target)?.name} · ${link.kind === 'import' ? '导入' : '调用'} ${link.count}`;
            return (
              <g
                key={`${link.source}\0${link.target}\0${link.kind}\0${link.quality}`}
                className={`architecture-link is-${link.kind}${link.quality === 'inferred' ? ' is-inferred' : ''}${active && link.source !== active && link.target !== active ? ' is-muted' : ''}`}
                onPointerDown={(event) => event.stopPropagation()}
                onClick={() => onLink(link)}
                role="button"
                tabIndex={0}
                aria-label={description}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    onLink(link);
                  }
                }}
              >
                <title>{description}</title>
                <path className="architecture-edge-hit" d={path} />
                <path
                  className="architecture-edge-line"
                  d={path}
                  markerEnd={`url(#${marker}-${link.kind})`}
                />
              </g>
            );
          })}
          {observed
            .filter(
              (link) =>
                !neighbours ||
                !active ||
                link.source === active ||
                link.target === active,
            )
            .map((link) => {
              const path = edgePath(link.source, link.target, 39);
              return (
                <g key={`${link.source}\0${link.target}`}>
                  <title>
                    运行记录 · {link.count} 次
                    {(link.inferred ?? 0) > 0
                      ? ` · ${link.inferred} 次区间推断`
                      : ''}
                  </title>
                  {onObservedLink && (
                    <path
                      className="architecture-edge-hit"
                      d={path}
                      onPointerDown={(event) => event.stopPropagation()}
                      onClick={(event) => {
                        event.stopPropagation();
                        onObservedLink(link);
                      }}
                    />
                  )}
                  <path
                    className={`architecture-runtime-link${link.inferred ? ' is-inferred' : ''}`}
                    d={path}
                    markerEnd={`url(#${marker}-runtime)`}
                  />
                </g>
              );
            })}
          {nodes.map((node) => {
            const centre = node.id === slice.focus.id;
            const point = position(node.id);
            const r = radius(node, centre);
            const observedCount = overlay?.counts[node.id] ?? 0;
            const runtimeMetrics = overlay?.metrics?.[node.id];
            const faded =
              neighbours && nearby && !centre && !nearby.has(node.id);
            return (
              <g
                key={node.id}
                className={`architecture-node is-${centre ? 'centre' : node.kind}${selected === node.id ? ' is-selected' : ''}${faded ? ' is-muted' : ''}`}
                transform={`translate(${point.x},${point.y})`}
                role="button"
                tabIndex={0}
                aria-label={`${node.name}${node.children ? `，${node.children} 项` : ''}`}
                onPointerDown={(event) => start(event, node)}
                onFocus={() => setHover(node.id)}
                onBlur={() => setHover(null)}
                onPointerEnter={() => setHover(node.id)}
                onPointerLeave={() => setHover(null)}
                onKeyDown={(event) => {
                  if (event.key !== 'Enter' && event.key !== ' ') return;
                  event.preventDefault();
                  if (event.shiftKey || event.key === ' ') onEnter(node);
                  else onSelect(node);
                }}
              >
                <title>
                  {[
                    node.qualifiedName || node.path || node.name,
                    runtimeMetrics?.timed
                      ? `累计 ${runtimeMetrics.durationMs.toFixed(2)} ms`
                      : '',
                    runtimeMetrics?.errors
                      ? `异常 ${runtimeMetrics.errors}`
                      : '',
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </title>
                {observedCount > 0 && (
                  <circle
                    r={r + 5}
                    className={`architecture-observed-ring${runtimeMetrics?.errors ? ' has-error' : ''}`}
                  />
                )}
                <circle r={r} className="architecture-node-dot" />
                {centre ? (
                  <text y="5" className="architecture-core-count">
                    {slice.focus.kind === 'symbol'
                      ? slice.nodes.length
                      : slice.focus.children}
                  </text>
                ) : (
                  node.children > 0 && (
                    <circle r="2" className="architecture-node-has-children" />
                  )
                )}
                {(centre ||
                  selected === node.id ||
                  hover === node.id ||
                  (!faded &&
                    (camera.zoom >= 0.78 ||
                      nodes.length <= 22 ||
                      nearby?.has(node.id)))) && (
                  <text y={r + 15} className="architecture-node-label">
                    {label(node.name)}
                  </text>
                )}
                {observedCount > 0 && (
                  <text y={-(r + 9)} className="architecture-runtime-count">
                    {observedCount.toLocaleString()}×
                  </text>
                )}
              </g>
            );
          })}
        </g>
      </svg>
      <div className="architecture-canvas-hint">
        拖动空白平移 · 滚轮缩放 · 双击节点展开
      </div>
    </div>
  );
}
