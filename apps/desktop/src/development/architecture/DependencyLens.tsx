import { useState, type ReactNode } from 'react';
import { AtlasIcon } from './ArchitectureIcon';
import type {
  ArchitectureNode,
  ArchitectureSlice,
  ArchitectureLink,
} from './architecture-api';
import './dependency-lens.css';

export interface LensItem {
  id: string;
  label: string;
  icon?: ReactNode;
  detail: string;
  inferred?: boolean;
  select: () => void;
  inspect?: () => void;
}
const limit = 7;
function Lane({
  title,
  items,
  incoming = false,
}: {
  title: string;
  items: LensItem[];
  incoming?: boolean;
}) {
  const [page, setPage] = useState(0);
  const [highlight, setHighlight] = useState('');
  const pages = Math.ceil(items.length / limit);
  const current = Math.min(page, Math.max(0, pages - 1));
  const listed = items.slice(current * limit, (current + 1) * limit);
  return (
    <section
      className={'lens-lane ' + (incoming ? 'incoming' : 'outgoing')}
      aria-label={title}
    >
      <header>
        <b>{title}</b>
        <small>{items.length}</small>
        {pages > 1 && (
          <div>
            <button
              aria-label={title + '上一页'}
              disabled={!current}
              onClick={() => setPage(current - 1)}
            >
              ‹
            </button>
            {current + 1}/{pages}
            <button
              aria-label={title + '下一页'}
              disabled={current === pages - 1}
              onClick={() => setPage(current + 1)}
            >
              ›
            </button>
          </div>
        )}
      </header>
      <div
        className="lens-tracks"
        style={{ maxHeight: Math.max(1, listed.length) * 88 }}
      >
        {!listed.length && <p>当前范围内无匹配项</p>}
        {listed.map((item, i) => {
          const y = ((i + 0.5) * 100) / listed.length;
          const port =
            50 + ((i - (listed.length - 1) / 2) * 100) / (listed.length * 6);
          const x = 66 - Math.abs(i - (listed.length - 1) / 2) * 10;
          const path = 'M0 ' + y + ' H' + x + ' V' + port + ' H100';
          return (
            <div
              className={
                'lens-track' + (item.id === highlight ? ' highlighted' : '')
              }
              key={item.id}
              onMouseEnter={() => setHighlight(item.id)}
              onMouseLeave={() => setHighlight('')}
            >
              <svg
                aria-hidden="true"
                viewBox="0 0 100 100"
                preserveAspectRatio="none"
              >
                <path
                  d={path}
                  vectorEffect="non-scaling-stroke"
                  fill="none"
                  stroke="currentColor"
                  strokeDasharray={item.inferred ? '4 4' : undefined}
                />
              </svg>
              <div className="lens-node">
                <button
                  className="lens-select"
                  title={item.label + ' · ' + item.detail}
                  onClick={item.select}
                >
                  <b>
                    {item.icon}
                    {item.label}
                  </b>
                  <small>{item.detail}</small>
                </button>
                {item.inspect && (
                  <button
                    className="lens-evidence"
                    title="查看证据"
                    aria-label={'查看证据 ' + item.label}
                    onClick={item.inspect}
                  >
                    →
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}

export function DependencyLens({
  icon,
  title,
  detail,
  action,
  actionLabel,
  leftTitle,
  rightTitle,
  left,
  right,
  footer,
  picker,
}: {
  icon?: ReactNode;
  title: string;
  detail: string;
  action?: () => void;
  actionLabel: string;
  leftTitle: string;
  rightTitle: string;
  left: LensItem[];
  right: LensItem[];
  footer: ReactNode;
  picker?: ReactNode;
}) {
  return (
    <div className="dependency-lens">
      <div className="lens-board">
        <Lane title={leftTitle} items={left} incoming />
        <section className="lens-center">
          <header>
            {icon ?? <AtlasIcon name={picker ? 'code' : 'layers'} />}
            当前焦点
          </header>
          <div className="lens-core">
            <h3>{title}</h3>
            <p>{detail}</p>
            {picker}
            {action && <button onClick={action}>{actionLabel} ↗</button>}
          </div>
        </section>
        <Lane title={rightTitle} items={right} />
      </div>
      <footer className="atlas-legend">{footer}</footer>
    </div>
  );
}
function describe(node: ArchitectureNode) {
  return [
    node.symbolKind ?? node.language,
    node.line
      ? 'L' +
        node.line +
        (node.endLine && node.endLine > node.line ? '–' + node.endLine : '')
      : node.path,
  ]
    .filter(Boolean)
    .join(' · ');
}
export function SymbolFocus({
  slice,
  links,
  center,
  enter,
  inspect,
  select,
  containment,
}: {
  slice: ArchitectureSlice;
  links: ArchitectureLink[];
  center: ArchitectureNode;
  enter: (n: ArchitectureNode) => void;
  inspect: (link: ArchitectureLink) => void;
  select: (n: ArchitectureNode) => void;
  containment: boolean;
}) {
  const nodes = [slice.focus, ...slice.nodes];
  const lookup = new Map(nodes.map((n) => [n.id, n]));
  const incoming: LensItem[] = [],
    outgoing: LensItem[] = [];
  for (const edge of links) {
    const inbound = edge.target === center.id;
    if (!inbound && edge.source !== center.id) continue;
    const peer = lookup.get(inbound ? edge.source : edge.target);
    if (!peer) continue;
    const inferred = edge.quality === 'inferred';
    (inbound ? incoming : outgoing).push({
      id: JSON.stringify([peer.id, edge.kind, edge.quality]),
      label: peer.name,
      detail: [
        edge.kind === 'import' ? '导入' : '调用',
        edge.count + ' 处',
        inferred ? '推断' : '',
        describe(peer),
      ]
        .filter(Boolean)
        .join(' · '),
      inferred,
      select: () => enter(peer),
      inspect: () => inspect(edge),
    });
  }
  const file = center.kind === 'file';
  const contains = file && containment && !outgoing.length;
  const definitions = contains
    ? slice.nodes.map((n) => ({
        id: n.id,
        label: n.name,
        detail: describe(n),
        select: () => select(n),
      }))
    : [];
  return (
    <DependencyLens
      key={center.id}
      title={center.name}
      detail={describe(center)}
      leftTitle="引用与调用方"
      rightTitle={contains ? '文件内定义' : '依赖与调用目标'}
      left={incoming}
      right={contains ? definitions : outgoing}
      action={center.id === slice.focus.id ? undefined : () => enter(center)}
      actionLabel="完整调用邻域"
      picker={
        <select
          aria-label="切换焦点符号"
          value={center.id}
          onChange={(e) => select(lookup.get(e.target.value)!)}
        >
          {nodes.map((n) => (
            <option key={n.id} value={n.id}>
              {n.name} {n.line ? ' · L' + n.line : ''}
            </option>
          ))}
        </select>
      }
      footer={
        <span>
          {slice.focus.kind === 'file'
            ? '文件范围 · 选择符号后可进入完整调用邻域'
            : '符号邻域'}
          {' · 虚线为推断 · 点击关系箭头查看证据'}
        </span>
      }
    />
  );
}
