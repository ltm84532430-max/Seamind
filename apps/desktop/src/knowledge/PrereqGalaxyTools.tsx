import { useEffect, useRef, useState } from 'react';
import {
  PREREQ_EDITABLE_KINDS,
  PREREQ_NODE_META,
  type PrereqGalaxyNode,
  type PrereqNodeKind,
} from './prerequisite-galaxy-types';

const paths = {
  plus: 'M4 10h12M10 4v12',
  minus: 'M4 10h12',
  close: 'm5 5 10 10M15 5 5 15',
  down: 'm5 8 5 5 5-5',
  more: 'M4 10h.1M10 10h.1M16 10h.1',
  link: 'M8 6 10 4a4.24 4.24 0 0 1 6 6l-2 2M6 8l-2 2a4.24 4.24 0 1 0 6 6l2-2M7 13l6-6',
  arrange: 'M7.5 2h5v4h-5zM10 6v4M5 13v-3h10v3M2.5 13h5v4h-5zm10 0h5v4h-5z',
  fit: 'M3 7V3h4m6 0h4v4m0 6v4h-4m-6 0H3v-4M7 7h6v6H7z',
  wide: 'M3 8V3h5m4 0h5v5m0 4v5h-5M8 17H3v-5',
  narrow: 'M8 3v5H3m9-5v5h5M3 12h5v5m4 0v-5h5',
  orbit:
    'M10 3a7 7 0 1 0 7 7M10 7a3 3 0 1 0 .01 6A3 3 0 0 0 10 7M15.5 2.5a2 2 0 1 0 .01 4 2 2 0 0 0-.01-4',
  doc: 'M5 2h6l4 4v12H5zM11 2v5h4M8 10h4m-4 3h4',
  pen: 'M4 12 13 3l4 4-9 9-5 1zM11 5l4 4',
  info: 'M10 2a8 8 0 1 0 .01 16A8 8 0 0 0 10 2M10 9v5M10 6v.25',
  type: 'M3 5h14M6 10h8M8 15h4',
  graph:
    'M4 3a2 2 0 1 0 .01 4 2 2 0 0 0-.01-4M16 3a2 2 0 1 0 .01 4 2 2 0 0 0-.01-4M10 13a2 2 0 1 0 .01 4 2 2 0 0 0-.01-4M5 7l4 6m2 0 4-6',
};

export function GalaxyIcon({
  name,
  size = 15,
}: {
  name: keyof typeof paths;
  size?: number;
}) {
  return (
    <svg
      aria-hidden="true"
      width={size}
      height={size}
      viewBox="0 0 20 20"
      stroke="currentColor"
      fill="none"
      strokeWidth={name === 'more' ? 3 : 1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={paths[name]} />
    </svg>
  );
}

type Kind = Exclude<PrereqNodeKind, 'root'>;
type Filter = Kind | 'all';
interface ToolbarProps {
  title: string;
  counts: Record<Filter, number>;
  filter: Filter;
  choose: (kind: Filter) => void;
  source: PrereqGalaxyNode;
  add: (kind: Kind) => void;
  linking: boolean;
  link: (mode: 'support' | 'prerequisite') => void;
  arrange: () => void;
}

export function GalaxyToolbar({
  title,
  counts,
  filter,
  choose,
  source,
  add,
  linking,
  link,
  arrange,
}: ToolbarProps) {
  const foundation = source.kind === 'foundation';
  const [open, setOpen] = useState(false);
  const tools = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const dismiss = (e: PointerEvent) => {
      if (!tools.current?.contains(e.target as Node)) setOpen(false);
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        trigger.current?.focus();
      }
    };
    document.addEventListener('pointerdown', dismiss);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', dismiss);
      document.removeEventListener('keydown', escape);
    };
  }, [open]);
  const linkLabel = linking ? '结束连线' : foundation ? '连上层' : '连前置';
  return (
    <header className="pg-toolbar">
      <strong className="pg-graph-name" title={title}>
        <GalaxyIcon name="orbit" size={16} />
        <span>{title}</span>
      </strong>
      <div className="pg-filters" role="group" aria-label="按节点类型高亮">
        {(['all', ...PREREQ_EDITABLE_KINDS] as const).map((kind) => (
          <button
            type="button"
            key={kind}
            aria-pressed={kind === filter}
            title={
              kind === 'all'
                ? '显示全部节点'
                : PREREQ_NODE_META[kind].description
            }
            onClick={() => choose(kind === filter ? 'all' : kind)}
          >
            {kind !== 'all' && <i className={'pg-legend-dot is-' + kind} />}
            {kind === 'all' ? '全部' : PREREQ_NODE_META[kind].shortLabel}
            <small>{counts[kind]}</small>
          </button>
        ))}
      </div>
      <div className="pg-tools">
        <div
          className="pg-add"
          ref={tools}
          onBlur={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false);
          }}
        >
          <button
            ref={trigger}
            type="button"
            className="pg-add-trigger"
            aria-label="添加节点"
            title="添加节点"
            aria-expanded={open}
            onClick={() => setOpen(!open)}
          >
            <GalaxyIcon name="plus" />
            <span>添加节点</span>
            <GalaxyIcon name="down" size={12} />
          </button>
          {open && (
            <div className="pg-add-menu" role="group" aria-label="选择节点类型">
              <small title={source.title}>基于 {source.title}</small>
              {PREREQ_EDITABLE_KINDS.filter(
                (k) => !(foundation && k === 'foundation'),
              ).map((k) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => {
                    setOpen(false);
                    add(k);
                  }}
                >
                  <i className={'pg-legend-dot is-' + k} />
                  {k === 'theory'
                    ? foundation
                      ? '新建上层理论'
                      : '添加前置理论'
                    : k === 'foundation'
                      ? '添加底层常识'
                      : '延伸应用'}
                </button>
              ))}
              {source.kind === 'theory' && !linking && (
                <button
                  type="button"
                  onClick={() => {
                    setOpen(false);
                    link('support');
                  }}
                >
                  <GalaxyIcon name="link" size={13} />
                  支撑已有上层节点
                </button>
              )}
            </div>
          )}
        </div>
        <button
          type="button"
          aria-label={linkLabel}
          title={
            linking
              ? '结束连线 (Esc)'
              : foundation
                ? '连续连接已有上层节点'
                : '连接已有前置节点'
          }
          aria-pressed={linking}
          onClick={() => link(foundation ? 'support' : 'prerequisite')}
        >
          <GalaxyIcon name="link" />
          <span>{linkLabel}</span>
        </button>
        <button
          type="button"
          aria-label="整理星系"
          title="按层级重新排列所有节点并适配画布"
          onClick={arrange}
        >
          <GalaxyIcon name="arrange" />
          <span>整理星系</span>
        </button>
      </div>
    </header>
  );
}
