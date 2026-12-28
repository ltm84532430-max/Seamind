import {
  useMemo,
  useRef,
  useState,
  useId,
  useLayoutEffect,
  type PointerEvent as PE,
} from 'react';
import {
  analyzePlanArchitecture,
  connect,
  relations,
  newNode,
  type EngineeringPlan,
  type EngineeringNode,
  type EngineeringEdge,
} from './model';
import type { ChangePlan } from './drafts';
import {
  IconAlert,
  IconCheck,
  IconClose,
  IconFileCode,
  IconFit,
  IconLayers,
  IconLayout,
  IconLink,
  IconMinus,
  IconPlus,
  IconRedo,
  IconSplit,
  IconTrash,
  IconUndo,
} from './icons';

const width = 208;
const height = 88;
type View = { x: number; y: number; scale: number };
type Point = { x: number; y: number };

function curve(a: Point, b: Point) {
  const sign = b.x >= a.x ? 1 : -1;
  const side = Math.abs(a.x - b.x) > width;
  const d = side ? Math.max(36, (Math.abs(b.x - a.x) - width) / 2) : 0;
  const v = b.y > a.y ? 1 : -1;
  const x = a.x + width / 2 + (side ? (sign * width) / 2 : 0),
    y = a.y + height / 2 + (side ? 0 : (v * height) / 2);
  const u = b.x + width / 2 - (side ? (sign * width) / 2 : 0),
    w = b.y + height / 2 - (side ? 0 : (v * height) / 2);
  return `M${x},${y} C${x + sign * d},${y + (side ? 0 : v * 40)} ${u - sign * d},${w - (side ? 0 : v * 40)} ${u},${w}`;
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
  canUndo?: boolean;
  canRedo?: boolean;
  onUndo?: (redo?: boolean) => void;
}) {
  const uid = useId().replace(/:/g, '');
  const box = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<View>({ x: 0, y: 0, scale: 1 });
  const [link, setLink] = useState('');
  const [kind, setKind] = useState<EngineeringEdge['kind']>('调用');
  const [selectedEdge, setSelectedEdge] = useState<number | null>(null);
  const [highlightIssues, setHighlightIssues] = useState(false);
  const [busy, setBusy] = useState(false);
  const [moving, setMoving] = useState<{
    id: string;
    x: number;
    y: number;
    all: boolean;
  } | null>(null);
  const [drag, setDrag] = useState<{
    id?: string;
    view: View;
    x: number;
    y: number;
    all: boolean;
  } | null>(null);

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

  const movingGroup = !!moving && byId.get(moving.id)?.group;
  function location(n: EngineeringNode) {
    return moving &&
      (moving.id === n.id || (moving.all && movingGroup === n.group))
      ? { x: n.x + moving.x, y: n.y + moving.y }
      : n;
  }

  // Compute visual layer/group swimlanes when there are multiple layers or clustered nodes.
  const swimlanes = (() => {
    const groups = new Map<string, EngineeringNode[]>();
    for (const n of plan.nodes) {
      const g = n.group.trim();
      if (!g) continue;
      const list = groups.get(g) ?? [];
      list.push(n);
      groups.set(g, list);
    }
    if (groups.size < 2 && ![...groups.values()].some((g) => g.length >= 2)) {
      return [];
    }
    return [...groups.entries()].map(([name, nodes]) => {
      const pts = nodes.map((n) => location(n));
      const minX = Math.min(...pts.map((p) => p.x));
      const minY = Math.min(...pts.map((p) => p.y));
      const maxX = Math.max(...pts.map((p) => p.x)) + width;
      const maxY = Math.max(...pts.map((p) => p.y)) + height;
      return {
        name,
        count: nodes.length,
        x: minX - 20,
        y: minY - 34,
        w: maxX - minX + 40,
        h: maxY - minY + 52,
      };
    });
  })();

  function zoom(factor: number, cx?: number, cy?: number) {
    const x = cx ?? (box.current?.clientWidth ?? 0) / 2,
      y = cy ?? (box.current?.clientHeight ?? 0) / 2;
    setView((v) => {
      const scale = Math.min(2, Math.max(0.16, v.scale * factor));
      return {
        x: x - ((x - v.x) * scale) / v.scale,
        y: y - ((y - v.y) * scale) / v.scale,
        scale,
      };
    });
  }

  function fit(nodes: EngineeringNode[]) {
    const el = box.current;
    if (!el || !nodes.length) return;
    const xs = nodes.map((n) => n.x),
      ys = nodes.map((n) => n.y);
    const x = Math.min(...xs) - 24,
      y = Math.min(...ys) - 38;
    const w = Math.max(...xs) + width - x + 24,
      h = Math.max(...ys) + height - y + 24;
    const scale = Math.max(
      0.06,
      Math.min(1.15, (el.clientWidth - 48) / w, (el.clientHeight - 48) / h),
    );
    setView({
      x: (el.clientWidth - w * scale) / 2 - x * scale,
      y: (el.clientHeight - h * scale) / 2 - y * scale,
      scale,
    });
  }

  // Fit on open or resize without moving the viewport during individual edits.
  const latestNodes = useRef(plan.nodes);
  latestNodes.current = plan.nodes;
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    fit(plan.nodes);
    const resize = new ResizeObserver(() => fit(latestNodes.current));
    resize.observe(el);
    return () => resize.disconnect();
  }, [!!plan.nodes.length]);

  async function layout() {
    setBusy(true);
    try {
      const { runElkEngine } =
        await import('../logic-graph/algorithms/elk-layout-adapter');
      const result = await runElkEngine({
        id: 'root',
        layoutOptions: {
          'elk.algorithm': 'layered',
          'elk.direction':
            (box.current?.clientWidth ?? 0) < (box.current?.clientHeight ?? 0)
              ? 'DOWN'
              : 'RIGHT',
          'elk.spacing.nodeNode': '48',
          'elk.layered.spacing.nodeNodeBetweenLayers': '104',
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
        x: coords.get(n.id)?.x ?? n.x,
        y: coords.get(n.id)?.y ?? n.y,
      }));
      change((p) => (p === plan ? { ...p, nodes } : p));
      fit(nodes);
    } catch {
      notify('布局失败，保留当前节点位置。');
    } finally {
      setBusy(false);
    }
  }

  function start(e: PE, id?: string) {
    if (e.button !== 0 || !box.current) return;
    e.stopPropagation();
    setSelectedEdge(null);
    if (id && link && byId.has(link)) {
      change((p) => connect(p, { from: link, to: id, kind }));
      setLink('');
      return;
    }
    if (id) select(id);
    else setLink('');
    e.currentTarget.setPointerCapture(e.pointerId);
    setDrag({ id, x: e.clientX, y: e.clientY, view, all: e.shiftKey });
  }

  function end() {
    if (moving)
      change((p) => ({
        ...p,
        nodes: p.nodes.map((n) => ({ ...n, ...location(n) })),
      }));
    setMoving(null);
    setDrag(null);
  }

  function add(x: number, y: number) {
    const node = {
      ...newNode('新模块', plan.nodes.length),
      x: (x - view.x) / view.scale - width / 2,
      y: (y - view.y) / view.scale - height / 2,
    };
    while (
      plan.nodes.some(
        (n) =>
          Math.abs(n.x - node.x) < width && Math.abs(n.y - node.y) < height,
      )
    ) {
      node.y += height + 18;
    }
    change((p) => ({ ...p, nodes: [...p.nodes, node] }));
    select(node.id);
  }

  return (
    <section className="es es-board" aria-label="工程画布">
      <div className="es-line es-tools">
        <button
          type="button"
          className="es-chip-btn"
          onClick={() =>
            add(
              (box.current?.clientWidth ?? 0) / 2,
              (box.current?.clientHeight ?? 0) / 2,
            )
          }
        >
          <IconPlus size={13} />
          模块
        </button>
        <select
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
          disabled={!selected && !link}
          className={'es-chip-btn' + (link ? ' is-on' : '')}
          onClick={() => setLink(link ? '' : selected)}
        >
          <IconLink size={13} />
          {link ? '取消连线' : '连线'}
        </button>
        <button
          type="button"
          className="es-chip-btn"
          disabled={busy || !plan.nodes.length}
          onClick={() => void layout()}
        >
          <IconLayout size={13} />
          {busy ? '整理中…' : '自动排列'}
        </button>
        {onUndo && (
          <div className="es-tool-sep">
            <button
              type="button"
              className="es-icon-btn"
              title="撤销画布操作"
              disabled={!canUndo}
              onClick={() => onUndo(false)}
            >
              <IconUndo size={13} />
            </button>
            <button
              type="button"
              className="es-icon-btn"
              title="重做画布操作"
              disabled={!canRedo}
              onClick={() => onUndo(true)}
            >
              <IconRedo size={13} />
            </button>
          </div>
        )}
        {plan.nodes.length >= 2 && (
          <button
            type="button"
            className={
              'es-health-pill' +
              (issues.length > 0 ? ' is-warn' : ' is-ok') +
              (highlightIssues ? ' is-on' : '')
            }
            onClick={() => setHighlightIssues((v) => !v)}
            title="切换静态架构检查高亮"
          >
            {issues.length > 0 ? (
              <>
                <IconAlert size={12} />
                {issues.length} 项提示
              </>
            ) : (
              <>
                <IconCheck size={12} />
                结构健康
              </>
            )}
          </button>
        )}
        <span className="es-grow" />
        <button type="button" className="es-chip-btn" onClick={toggle}>
          <IconSplit size={13} />
          {split ? '仅画布' : '源码分屏'}
        </button>
        <button
          type="button"
          className="es-icon-btn"
          onClick={close}
          aria-label="关闭工程画布"
        >
          <IconClose size={14} />
        </button>
      </div>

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
        className="es-world"
        ref={box}
        data-es-drop="canvas"
        data-scale={view.scale}
        data-x={view.x}
        data-y={view.y}
        onPointerDown={(e) => start(e)}
        onPointerMove={(e) => {
          if (!drag) return;
          const x = e.clientX - drag.x,
            y = e.clientY - drag.y;
          if (drag.id)
            setMoving({
              id: drag.id,
              x: x / view.scale,
              y: y / view.scale,
              all: drag.all,
            });
          else
            setView({ ...drag.view, x: drag.view.x + x, y: drag.view.y + y });
        }}
        onPointerUp={end}
        onPointerCancel={() => {
          setMoving(null);
          setDrag(null);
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
            add(e.clientX - r.left, e.clientY - r.top);
          }
        }}
      >
        {!plan.nodes.length && (
          <div className="es-empty">
            双击空白处新建模块，也可从右侧「组件库」或「方案」拖入模块。
          </div>
        )}
        <div
          className="es-plane"
          style={{
            transform: `translate(${view.x}px,${view.y}px) scale(${view.scale})`,
          }}
        >
          {swimlanes.map((lane) => (
            <div
              key={lane.name}
              className="es-swimlane"
              style={{
                left: lane.x,
                top: lane.y,
                width: lane.w,
                height: lane.h,
              }}
            >
              <span className="es-swimlane-label">
                <IconLayers size={11} />
                {lane.name} · {lane.count}
              </span>
            </div>
          ))}
          <svg width="1" height="1" className="es-wires" aria-hidden="true">
            <defs>
              {relations.map((k, i) => (
                <marker
                  key={k}
                  id={uid + i}
                  viewBox="0 0 10 10"
                  refX="10"
                  refY="5"
                  markerWidth="7"
                  markerHeight="7"
                  orient="auto-start-reverse"
                >
                  <path d="M0 0 L10 5 L0 10Z" className={'es-rel-' + i} />
                </marker>
              ))}
            </defs>
            {plan.edges.map((e, i) => {
              const aNode = byId.get(e.from);
              const bNode = byId.get(e.to);
              if (!aNode || !bNode) return null;
              const a = location(aNode);
              const b = location(bNode);
              const r = Math.max(0, relations.indexOf(e.kind));
              const d = curve(a, b);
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
                      setSelectedEdge(i);
                    }}
                  />
                  <path
                    d={d}
                    className={
                      'es-rel-' + r + (isEdgeSelected ? ' is-selected' : '')
                    }
                    stroke="currentColor"
                    strokeWidth={isEdgeSelected ? '2.5' : '1.65'}
                    fill="none"
                    strokeDasharray={r === 1 ? '5 4' : undefined}
                    markerEnd={`url(#${uid}${r})`}
                  />
                  <text
                    x={(a.x + b.x + width) / 2}
                    y={(a.y + b.y + height) / 2 + 4}
                    textAnchor="middle"
                    className={isEdgeSelected ? 'is-selected' : ''}
                  >
                    {e.kind}
                  </text>
                </g>
              );
            })}
          </svg>
          {plan.nodes.map((n) => {
            const pt = location(n);
            const hasIssue = highlightIssues && issueNodeIds.has(n.id);
            return (
              <button
                key={n.id}
                type="button"
                data-stage={n.stage}
                className={
                  'es-node' +
                  (n.id === selected ? ' is-on' : '') +
                  (hasIssue ? ' is-issue' : '')
                }
                data-es-drop="node"
                data-id={n.id}
                style={{ left: pt.x, top: pt.y, width, height }}
                title={[n.title, n.note, n.path].filter(Boolean).join('\n')}
                onPointerDown={(e) => start(e, n.id)}
                onClick={(e) => {
                  if (!e.detail) select(n.id);
                }}
                onDoubleClick={(e) => {
                  e.stopPropagation();
                  open(n);
                }}
              >
                <span className="es-node-meta">
                  <span className="es-stage-dot" data-stage={n.stage} />
                  <span>{n.group || '模块'}</span>
                  <span className="es-grow" />
                  <span>{n.stage}</span>
                </span>
                <strong className="es-node-title">{n.title || '未命名'}</strong>
                <span className="es-node-sub">
                  {n.path ? (
                    <>
                      <IconFileCode size={10} className="es-node-sub-icon" />
                      <span>
                        {n.path}
                        {n.line ? `:${n.line}` : ''}
                      </span>
                    </>
                  ) : (
                    n.note || '双击绑定源码或编辑'
                  )}
                </span>
              </button>
            );
          })}
        </div>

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
              onClick={() => {
                if (selectedEdge === null) return;
                change((p) => ({
                  ...p,
                  edges: p.edges.filter((_, idx) => idx !== selectedEdge),
                }));
                setSelectedEdge(null);
              }}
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
          {link
            ? '点击目标模块完成连线'
            : '拖动平移 · Shift 拖动同层 · 点击连线可改类型或删除 · 双击跳转源码'}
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
          onClick={() => fit(plan.nodes)}
        >
          <IconFit size={12} />
          适应画布
        </button>
      </footer>
    </section>
  );
}
