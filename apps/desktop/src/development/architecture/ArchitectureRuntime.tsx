import { useMemo, useState } from 'react';
import {
  NOTEBOOK_PHASE_LABEL,
  type NotebookPhase,
} from '../../terminal/codelab-performance';
import type { SelectedRuntimeLink } from '../development-context';
import {
  RUNTIME_KIND,
  runtimeMs,
  runtimeWindow,
  type RuntimeFilter,
  type RuntimeSummary,
} from '../runtime-analysis';
import type { TraceCall } from '../trace-model';
import { ArchitectureGalaxy } from './ArchitectureGalaxy';
import type {
  ArchitectureNode,
  ArchitectureSlice,
  RuntimeOverlay,
} from './architecture-api';

const RUNTIME_ROOT = 'runtime';
const NODE_LIMIT = 48;

export function RuntimeControls({
  calls,
  filter,
  onChange,
  runtimeOnly,
  onMode,
}: {
  calls: TraceCall[];
  filter: RuntimeFilter;
  onChange: (filter: RuntimeFilter) => void;
  runtimeOnly: boolean;
  onMode: (value: boolean) => void;
}) {
  const { lanes, traces, end } = useMemo(
    () => ({
      lanes: [...new Set(calls.map((call) => call.lane))],
      traces: [
        ...new Set(
          calls.flatMap((call) => (call.traceId ? [call.traceId] : [])),
        ),
      ],
      end: runtimeWindow(calls),
    }),
    [calls],
  );
  const step = Math.max(0.000001, end / 2000);
  const stop = Math.min(end, filter.toMs ?? end);
  return (
    <div className="architecture-runtime-controls">
      <label>
        <input
          type="checkbox"
          checked={runtimeOnly}
          onChange={(event) => onMode(event.target.checked)}
        />{' '}
        仅运行图
      </label>
      {traces.length > 1 && (
        <select
          aria-label="运行 Trace"
          value={filter.traceId}
          onChange={(event) =>
            onChange({ ...filter, traceId: event.target.value })
          }
        >
          <option value="">全部 Trace</option>
          {traces.map((id) => (
            <option value={id} key={id}>
              {id}
            </option>
          ))}
        </select>
      )}
      <select
        aria-label="运行轨道"
        value={filter.lane}
        onChange={(event) => onChange({ ...filter, lane: event.target.value })}
      >
        <option value="">全部线程 / 服务</option>
        {lanes.map((name) => (
          <option value={name} key={name}>
            {name}
          </option>
        ))}
      </select>
      <select
        aria-label="运行事件类型"
        value={filter.kind}
        onChange={(event) => onChange({ ...filter, kind: event.target.value })}
      >
        <option value="">全部事件</option>
        {Object.entries(RUNTIME_KIND).map(([id, name]) => (
          <option value={id} key={id}>
            {name}
          </option>
        ))}
      </select>
      <label>
        <input
          type="checkbox"
          checked={filter.errorsOnly}
          onChange={(event) =>
            onChange({ ...filter, errorsOnly: event.target.checked })
          }
        />{' '}
        仅异常
      </label>
      {end > 0 && (
        <div className="architecture-runtime-window">
          <label>
            起点{' '}
            <input
              type="range"
              aria-label="运行时间起点"
              min={0}
              max={end}
              step={step}
              value={filter.fromMs}
              onChange={(event) =>
                onChange({
                  ...filter,
                  fromMs: Math.min(
                    Number(event.target.value),
                    Math.max(0, stop - step),
                  ),
                })
              }
            />
          </label>
          <label>
            终点{' '}
            <input
              type="range"
              aria-label="运行时间终点"
              min={0}
              max={end}
              step={step}
              value={stop}
              onChange={(event) =>
                onChange({
                  ...filter,
                  toMs: Math.max(
                    Number(event.target.value),
                    filter.fromMs + step,
                  ),
                })
              }
            />
          </label>
          <span>
            {runtimeMs(filter.fromMs)} – {runtimeMs(stop)}
          </span>
        </div>
      )}
    </div>
  );
}

export function ArchitectureRuntimeGalaxy({
  runId,
  summary,
  selected,
  onSelect,
  onEdge,
}: {
  runId: string;
  summary: RuntimeSummary;
  selected: string | null;
  onSelect: (id: string | null) => void;
  onEdge: (edge: RuntimeSummary['edges'][number]) => void;
}) {
  const { slice, overlay } = useMemo(() => {
    const visible = summary.hotspots.slice(0, NODE_LIMIT);
    const focus: ArchitectureNode = {
      id: RUNTIME_ROOT,
      name: '运行调用',
      kind: 'project',
      path: '',
      parentId: null,
      qualifiedName: null,
      language: null,
      symbolKind: null,
      line: null,
      endLine: null,
      lines: 0,
      sourceHash: null,
      children: visible.length,
    };
    const cells: ArchitectureNode[] = visible.map((node) => ({
      ...focus,
      id: node.id,
      name: node.name,
      kind: 'symbol',
      parentId: RUNTIME_ROOT,
      path: node.path ?? '',
      line: node.line,
      qualifiedName: node.service
        ? `${node.service} · ${node.name}`
        : node.name,
      children: 0,
    }));
    const counts = Object.fromEntries(
      visible.map((node) => [node.id, node.count]),
    );
    const metrics = Object.fromEntries(
      visible.map((node) => [
        node.id,
        {
          durationMs: node.totalMs ?? 0,
          errors: node.errors,
          timed: Number(node.totalMs !== null),
        },
      ]),
    );
    const slice: ArchitectureSlice = {
      focus,
      breadcrumbs: [],
      nodes: cells,
      links: [],
    };
    const overlay: RuntimeOverlay = {
      counts,
      metrics,
      links: summary.edges
        .filter(
          (edge) =>
            edge.source !== edge.target &&
            counts[edge.source] &&
            counts[edge.target],
        )
        .map((edge) => ({
          scope: RUNTIME_ROOT,
          source: edge.source,
          target: edge.target,
          count: edge.recorded + edge.stack + edge.interval,
          inferred: edge.interval,
        })),
      matchedFiles: 0,
      matchedSymbols: 0,
      unmatched: 0,
      staleSource: null,
    };
    return { slice, overlay };
  }, [summary]);
  if (!slice.nodes.length)
    return (
      <div className="dev-empty dev-centered">当前筛选范围内没有调用。</div>
    );
  return (
    <ArchitectureGalaxy
      key={`${runId}:${slice.nodes.map((node) => node.id).join(':')}`}
      root={`runtime:${runId}`}
      slice={slice}
      links={slice.links}
      containment={false}
      neighbours={false}
      selected={selected}
      overlay={overlay}
      onSelect={(node) => onSelect(node.id === RUNTIME_ROOT ? null : node.id)}
      onEnter={(node) => onSelect(node.id === RUNTIME_ROOT ? null : node.id)}
      onLink={() => undefined}
      onObservedLink={({ source, target }) => {
        const edge = summary.edges.find(
          (item) => item.source === source && item.target === target,
        );
        if (edge) onEdge(edge);
      }}
    />
  );
}

export function RuntimeInspector({
  summary,
  calls,
  selected,
  selectedLink,
  onSelect,
  onLocate,
}: {
  summary: RuntimeSummary;
  calls: TraceCall[];
  selected: string | null;
  selectedLink?: SelectedRuntimeLink;
  onSelect: (id: string | null) => void;
  onLocate: (path: string) => Promise<void>;
}) {
  const [message, setMessage] = useState('');
  const node = summary.hotspots.find((item) => item.id === selected);
  const neighbors =
    node &&
    summary.edges
      .filter((edge) => edge.source === node.id || edge.target === node.id)
      .slice(0, 12);
  const names = useMemo(
    () => new Map(summary.hotspots.map((item) => [item.id, item.name])),
    [summary],
  );
  return (
    <section
      className="architecture-inspector architecture-runtime-inspector"
      aria-label="运行证据"
    >
      <h3>{node?.name ?? '运行证据'}</h3>
      <p className="dev-muted">
        {summary.count} 个事件 · {summary.unique} 个调用节点 ·{' '}
        {summary.coverage.errors} 个异常 · {summary.coverage.withoutSource}{' '}
        个无源码定位
      </p>
      <p className="dev-muted">
        显式父子 {summary.coverage.recorded} · 调用栈重建{' '}
        {summary.coverage.stack} · 时间区间推断 {summary.coverage.interval}
      </p>
      {selectedLink && (
        <div className="architecture-observed-link">
          <h3>运行调用边</h3>
          <p>
            {selectedLink.source} → {selectedLink.target}
          </p>
          <p className="dev-muted">
            {selectedLink.count} 次调用 · 时间区间推断 {selectedLink.inferred}
            {selectedLink.recorded !== undefined &&
              ` · 显式父子 ${selectedLink.recorded} · 调用栈重建 ${selectedLink.stack}`}
            {selectedLink.durationMs != null &&
              ` · 累计 ${runtimeMs(selectedLink.durationMs)}`}
          </p>
          <button type="button" onClick={() => onSelect(null)}>
            返回运行总览
          </button>
        </div>
      )}
      {summary.unique > NODE_LIMIT && (
        <p className="dev-muted">仅运行图显示最热的 {NODE_LIMIT} 个节点。</p>
      )}
      {node && (
        <>
          <p className="dev-muted">
            {RUNTIME_KIND[node.kind]}
            {node.service && ` · ${node.service}`} · 累计{' '}
            {runtimeMs(node.totalMs)} · 自身 {runtimeMs(node.selfMs)} · 最长{' '}
            {runtimeMs(node.maxMs)}
          </p>
          {Object.entries(node.phases)
            .filter(([key]) => Object.hasOwn(NOTEBOOK_PHASE_LABEL, key))
            .map(([key, value]) => (
              <p className="dev-muted" key={key}>
                {NOTEBOOK_PHASE_LABEL[key as NotebookPhase]} ·{' '}
                {runtimeMs(value)}
              </p>
            ))}
          {node.path && (
            <button
              type="button"
              title={node.path}
              onClick={() => {
                setMessage('');
                void onLocate(node.path!).catch((error: unknown) =>
                  setMessage(
                    error instanceof Error ? error.message : String(error),
                  ),
                );
              }}
            >
              定位源码{node.line ? ` · 第 ${node.line} 行` : ''}
            </button>
          )}
          {message && (
            <p className="dev-muted" role="status">
              {message}
            </p>
          )}
          {neighbors?.map((edge) => (
            <button
              key={`${edge.source}:${edge.target}`}
              type="button"
              className="architecture-runtime-neighbor"
              title={`累计 ${runtimeMs(edge.durationMs)} · 显式 ${edge.recorded} · 栈重建 ${edge.stack} · 推断 ${edge.interval}`}
              onClick={() =>
                onSelect(edge.source === node.id ? edge.target : edge.source)
              }
            >
              {names.get(edge.source)} → {names.get(edge.target)} ·{' '}
              {edge.recorded + edge.stack + edge.interval}×
            </button>
          ))}
          <button type="button" onClick={() => onSelect(null)}>
            返回运行总览
          </button>
        </>
      )}
      {summary.services.length > 0 && (
        <>
          <h3>跨服务调用</h3>
          {summary.services.slice(0, 8).map((service) => (
            <p
              className="dev-muted"
              key={`${service.source}:${service.target}`}
            >
              {service.source} → {service.target} · {service.count} 次
              {service.errors ? ` · 异常 ${service.errors}` : ''}
            </p>
          ))}
        </>
      )}
      {summary.repeatedQueries.length > 0 && (
        <>
          <h3>重复查询候选</h3>
          {summary.repeatedQueries.slice(0, 8).map((row, index) => (
            <p className="dev-muted" key={index}>
              {row.caller} · 同一父调用内重复 {row.count} 次 ·{' '}
              {runtimeMs(row.durationMs)}
            </p>
          ))}
        </>
      )}
      <h3>热点</h3>
      <p className="dev-muted">
        自身时间按同轨道可见子事件扣除。累计调用时间可重叠。
      </p>
      {summary.hotspots.slice(0, 20).map((item) => (
        <button
          type="button"
          key={item.id}
          className="architecture-runtime-hotspot"
          aria-pressed={item.id === selected}
          onClick={() => {
            setMessage('');
            onSelect(item.id);
          }}
        >
          <strong title={item.name}>{item.name}</strong>
          <small>
            {item.service ?? RUNTIME_KIND[item.kind]} · {item.count}× ·{' '}
            {runtimeMs(item.selfMs ?? item.totalMs)}
            {item.errors ? ` · 异常 ${item.errors}` : ''}
          </small>
        </button>
      ))}
      {calls.some((call) => call.startMs !== null) && (
        <>
          <h3>时间瀑布</h3>
          <RuntimeWaterfall calls={calls} />
        </>
      )}
    </section>
  );
}

function RuntimeWaterfall({ calls }: { calls: TraceCall[] }) {
  const { timed, from, width } = useMemo(() => {
    const timed = calls.filter(
      (item) => item.startMs !== null && item.durationMs !== null,
    );
    const from = timed.reduce(
      (min, item) => Math.min(min, item.startMs!),
      Infinity,
    );
    return { timed, from, width: Math.max(0.01, runtimeWindow(timed) - from) };
  }, [calls]);
  return (
    <div className="architecture-waterfall">
      {timed.slice(0, 24).map((item) => (
        <div
          key={item.id}
          className="architecture-waterfall-row"
          title={`${item.lane} · ${item.name} · ${runtimeMs(item.durationMs)}`}
        >
          <span>{item.name}</span>
          <div>
            <i
              className={item.error ? 'is-error' : ''}
              style={{
                left: `${((item.startMs! - from) / width) * 100}%`,
                width: `${(item.durationMs! / width) * 100}%`,
              }}
            />
          </div>
        </div>
      ))}
      {timed.length > 24 && (
        <p className="dev-muted">
          前 24 个事件 · 共 {timed.length} 个有时间戳的事件
        </p>
      )}
    </div>
  );
}
