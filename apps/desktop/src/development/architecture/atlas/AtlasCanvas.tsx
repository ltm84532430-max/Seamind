import { AtlasIcon } from '../ArchitectureIcon';
import {
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { type Atlas, type Connection, type Topic } from './atlas-model';

import {
  connections,
  positions,
  route,
  wire,
  width,
  height,
  type Direction,
} from './atlas-layout';
import { DependencyLens, type LensItem } from '../DependencyLens';
const glyphFor = (t: Topic) =>
  /流程|领域|step/.test(t.kind)
    ? 'flow'
    : t.concept
      ? 'file'
      : /入口|界面/.test(t.name)
        ? 'screen'
        : /阅读/.test(t.name)
          ? 'book'
          : /数据|存储/.test(t.name)
            ? 'db'
            : /工程|测试/.test(t.name)
              ? 'check'
              : /智能|开发/.test(t.name)
                ? 'code'
                : /知识/.test(t.name)
                  ? 'graph'
                  : t.parent
                    ? 'box'
                    : 'layers';
export function AtlasCanvas({
  layered,
  stats,
  direction,
  setDirection,
  atlas,
  topics,
  selected,
  select,
  enter,
  inspect,
}: {
  layered: boolean;
  stats: ReactNode;
  direction: Direction;
  setDirection: (next: Direction) => void;
  atlas: Atlas;
  topics: Topic[];
  selected: string;
  select: (id: string) => void;
  enter: (topic: Topic) => void;
  inspect: (link: Connection) => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const drag = useRef<{ left: number; top: number } | null>(null);
  const [size, setSize] = useState({ w: 800, h: 480 });
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const focus = selected;
  const [peer, setPeer] = useState<string | null>(null);
  const related = (edge: Connection) =>
    edge.from === focus ? edge.to : edge.from;

  const uid = useId().replace(/:/g, '');
  const narrow = size.w / size.h < 1.05;
  const { places, w, h, headers } = useMemo(
    () => positions(topics, narrow),
    [topics, narrow],
  );
  const fit = Math.min(size.w / w, size.h / h, 1.28);
  const scale = fit * zoom;
  const edges = useMemo(
    () =>
      topics
        .flatMap((t) => atlas.outbound.get(t.key) ?? [])
        .filter((e) => places.has(e.to))
        .sort((a, b) => b.count - a.count),
    [atlas, places, topics],
  );
  const visible = connections(edges, focus, direction);

  const activePeer =
    peer && visible.some(({ edge }) => related(edge) === peer) ? peer : null;
  useLayoutEffect(() => {
    if (layered) return;
    const observer = new ResizeObserver(([e]) =>
      setSize({ w: e.contentRect.width, h: e.contentRect.height }),
    );
    observer.observe(host.current!);
    return () => observer.disconnect();
  }, [layered]);
  function reset() {
    setPan({ x: 0, y: 0 });
    setZoom(1);
  }
  function magnify(factor: number) {
    const next = Math.max(0.6, Math.min(3.2, zoom * factor));
    setPan((p) => ({ x: (p.x * next) / zoom, y: (p.y * next) / zoom }));
    setZoom(next);
  }
  if (layered) {
    const t = atlas.topics.get(selected)!;
    const item = (edge: Connection, incoming: boolean): LensItem => {
      const peer = atlas.topics.get(incoming ? edge.from : edge.to)!;
      return {
        id: peer.key,
        label: peer.name,
        detail:
          edge.count +
          ' 处 · ' +
          (edge.kinds.includes('triggers') &&
          (atlas.source === 'index' || atlas.source === 'model')
            ? '跨端命令'
            : edge.inferred === edge.count
              ? '静态推断'
              : '关系证据'),
        inferred: edge.count === edge.inferred,
        select: () => select(peer.key),
        inspect: () => inspect(edge),
      };
    };
    return (
      <DependencyLens
        key={selected + direction}
        title={t.name}
        detail={t.summary}
        action={t.children.length ? () => enter(t) : undefined}
        actionLabel="展开图谱"
        leftTitle="被依赖"
        rightTitle="依赖"
        left={
          direction === 'out'
            ? []
            : (atlas.inbound.get(selected) ?? []).map((e) => item(e, true))
        }
        right={
          direction === 'in'
            ? []
            : (atlas.outbound.get(selected) ?? []).map((e) => item(e, false))
        }
        footer={stats}
      />
    );
  }
  return (
    <div className="atlas-stage">
      <div
        ref={host}
        className="atlas-viewport"
        aria-label="架构画布，双击展开节点，点击连线查看证据，拖动平移，滚轮缩放"
        onPointerDown={(event) => {
          if (
            event.button !== 0 ||
            (event.target as Element).closest('button,[role=button]')
          )
            return;
          drag.current = {
            left: event.clientX - pan.x,
            top: event.clientY - pan.y,
          };
          event.currentTarget.setPointerCapture(event.pointerId);
        }}
        onPointerMove={(e) => {
          if (drag.current)
            setPan({
              x: e.clientX - drag.current.left,
              y: e.clientY - drag.current.top,
            });
        }}
        onLostPointerCapture={() => {
          drag.current = null;
        }}
        onWheel={(e) => {
          if (!e.ctrlKey) magnify(e.deltaY < 0 ? 1.1 : 1 / 1.1);
        }}
      >
        <div
          className={
            'atlas-plane' +
            (scale < 0.9 ? ' is-small' : '') +
            (scale < 0.68 ? ' is-mini' : '')
          }
          style={{
            width: w,
            height: h,
            transform:
              'translate(-50%,-50%) translate(' +
              pan.x +
              'px,' +
              pan.y +
              'px) scale(' +
              scale +
              ')',
          }}
        >
          <svg
            width={w}
            height={h}
            className={'atlas-wires' + (activePeer ? ' has-peer' : '')}
            aria-label="板块依赖方向"
          >
            <defs>
              {['in', 'out'].map((k) => (
                <marker
                  key={k}
                  id={uid + k}
                  markerWidth="7"
                  markerHeight="7"
                  refX="6.5"
                  refY="3.5"
                  orient="auto-start-reverse"
                  markerUnits="userSpaceOnUse"
                >
                  <path d="M0 0 L7 3.5 L0 7 Z" fill={'var(--wire-' + k + ')'} />
                </marker>
              ))}
            </defs>
            {visible.map(({ edge, reverse }) => {
              const mode = edge.from === focus ? 'out' : 'in';
              const label =
                atlas.topics.get(edge.from)!.name +
                (reverse ? ' ↔ ' : ' → ') +
                atlas.topics.get(edge.to)!.name +
                ' · ' +
                edge.count +
                ' 处' +
                (reverse ? ' · 反向 ' + reverse.count + ' 处' : '');
              const point = (key: string) => places.get(key)!;
              const path = wire(
                mode === 'out'
                  ? route(point(edge.from), point(edge.to))
                  : route(point(edge.to), point(edge.from)).reverse(),
              );
              return (
                <g
                  key={edge.from + '→' + edge.to}
                  role="button"
                  className={
                    related(edge) === activePeer ? 'is-highlighted' : undefined
                  }
                  onMouseEnter={() => setPeer(related(edge))}
                  onMouseLeave={() => setPeer(null)}
                  onFocus={() => setPeer(related(edge))}
                  onBlur={() => setPeer(null)}
                  tabIndex={0}
                  aria-label={label}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      inspect(edge);
                    }
                  }}
                  onClick={() => inspect(edge)}
                >
                  <title>{label}</title>
                  <path
                    d={path}
                    fill="none"
                    stroke={
                      reverse ? 'var(--arch-muted)' : 'var(--wire-' + mode + ')'
                    }
                    markerStart={reverse ? 'url(#' + uid + 'in)' : undefined}
                    strokeDasharray={
                      edge.inferred === edge.count &&
                      (!reverse || reverse.inferred === reverse.count)
                        ? '5 5'
                        : undefined
                    }
                    strokeWidth={1.7}
                    markerEnd={'url(#' + uid + mode + ')'}
                  />
                  <path
                    d={path}
                    fill="none"
                    stroke="transparent"
                    strokeWidth={11}
                  />
                </g>
              );
            })}
          </svg>
          {headers.map((head, index) => (
            <div
              key={head.text}
              className="atlas-lane"
              style={{ left: head.x, width }}
            >
              <small>0{index + 1}</small>
              {head.text}
            </div>
          ))}
          {topics.map((t) => {
            const { x, y } = places.get(t.key)!;
            const badges = t.children
              .slice(0, 3)
              .map((k) => atlas.topics.get(k)!.name)
              .join(' · ');
            return (
              <button
                type="button"
                className={
                  'atlas-card' + (activePeer === t.key ? ' is-peer' : '')
                }
                onMouseEnter={() => setPeer(t.key)}
                onMouseLeave={() => setPeer(null)}
                onFocus={() => setPeer(t.key)}
                onBlur={() => setPeer(null)}
                key={t.key}
                aria-pressed={t.key === selected}
                title={t.name + '\n' + t.summary}
                style={{ left: x, top: y, width, height }}
                onClick={() => select(t.key)}
                onDoubleClick={() => enter(t)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    enter(t);
                  }
                }}
              >
                <span className="atlas-card-head">
                  <AtlasIcon name={glyphFor(t)} />
                  <b>{t.name}</b>
                  <small>
                    {t.files >= 1 && !t.concept
                      ? t.files + ' 文件'
                      : t.concept?.lineRange
                        ? t.concept.lineRange[1] -
                          t.concept.lineRange[0] +
                          1 +
                          ' 行'
                        : t.members.length + ' 节点'}
                  </small>
                </span>
                <span className="atlas-card-summary">
                  {t.summary || t.concept?.filePath || badges}
                </span>
                <span className="atlas-card-meta">
                  {t.children.length
                    ? t.children.length + (t.parent ? ' 子项' : ' 模块')
                    : '节点'}
                  <span>{atlas.inbound.get(t.key)?.length ?? 0} 入</span>
                  <span>{atlas.outbound.get(t.key)?.length ?? 0} 出</span>
                  {t.children.length > 0 && <span aria-hidden="true">›</span>}
                </span>
              </button>
            );
          })}
        </div>
      </div>
      <div className="atlas-legend">
        <button
          className="atlas-edge-key"
          aria-pressed={direction !== 'out'}
          aria-label="筛选被依赖关系"
          title="只看谁依赖当前板块，再点一次恢复双向"
          onClick={() => setDirection(direction === 'in' ? 'both' : 'in')}
        >
          被依赖
        </button>
        <button
          className="atlas-edge-key is-out"
          aria-pressed={direction !== 'in'}
          aria-label="筛选依赖关系"
          title="只看当前板块依赖谁，再点一次恢复双向"
          onClick={() => setDirection(direction === 'out' ? 'both' : 'out')}
        >
          依赖
        </button>
        <span
          className="atlas-hint"
          title="双击展开 · 拖动平移 · 点击连线查看证据"
        >
          虚线为推断
        </span>
        {stats}
        <div className="atlas-zoom">
          <button onClick={() => magnify(1 / 1.2)} aria-label="缩小架构图">
            −
          </button>
          <span>{Math.round(scale * 100)}%</span>
          <button onClick={() => magnify(1.2)} aria-label="放大架构图">
            ＋
          </button>
          <button onClick={reset} aria-label="适应架构画布" title="适应画布">
            <AtlasIcon name="fit" />
          </button>
        </div>
      </div>
    </div>
  );
}
