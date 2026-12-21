import { useMemo, useRef, useState } from 'react';
import { NetTraceHistoryStrip } from './NetTraceHistoryStrip';
import { NetTraceTimelineCanvas } from './NetTraceTimelineCanvas';
import type {
  HistoryStripSnapshot,
  NetTraceMode,
  OverviewRow,
  OverviewSnapshot,
} from './types';
import {
  formatBytes,
  formatClockTime,
  formatMs,
  hopStatusLabel,
  INTERVAL_OPTIONS,
  WINDOW_OPTIONS,
} from './types';

interface SummaryViewProps {
  snapshot: OverviewSnapshot | null;
  strip: HistoryStripSnapshot | null;
  windowSecs: number;
  onChangeWindow: (secs: number) => void;
  endMs: number | null;
  onSeekEndMs: (endMs: number | null) => void;
  historyDays: number;
  onChangeHistoryDays: (days: number) => void;
  selectedRange: [number, number] | null;
  onSelectRange: (range: [number, number] | null) => void;
  busy: boolean;
  hostInputRef: React.RefObject<HTMLInputElement | null>;
  onAddTarget: (host: string, intervalMs: number) => void;
  onRemoveTarget: (targetId: number) => void;
  onTogglePaused: (targetId: number, paused: boolean) => void;
  onUnpinHop: (targetId: number, ttl: number) => void;
  onReorderRows: (rowKeys: string[]) => void;
  onOpenTrace: (targetId: number, ttl?: number | null) => void;
  onSwitchMode: (mode: NetTraceMode) => void;
  onSeedSimDemo: () => void;
  onAckAlerts: () => void;
  onOpenSettings: () => void;
  onOpenReport: (targetId?: number) => void;
}

const COMPACT_WINDOW_LABELS: Record<number, string> = {
  300: '5m',
  600: '10m',
  1800: '30m',
  3600: '1h',
  21600: '6h',
  86400: '24h',
};

function shortTargetLabel(row: OverviewRow): string {
  if (row.kind === 'pin') {
    return `#${row.ttl} ${row.hopAddr ?? '*'}`;
  }
  const clean = row.host.replace(/^[a-z]+:\/\//i, '');
  return clean.length > 28 ? `${clean.slice(0, 26)}…` : clean;
}

export function NetTraceSummaryView({
  snapshot,
  strip,
  windowSecs,
  onChangeWindow,
  endMs,
  onSeekEndMs,
  historyDays,
  onChangeHistoryDays,
  selectedRange,
  onSelectRange,
  busy,
  hostInputRef,
  onAddTarget,
  onRemoveTarget,
  onTogglePaused,
  onUnpinHop,
  onReorderRows,
  onOpenTrace,
  onSwitchMode,
  onSeedSimDemo,
  onAckAlerts,
  onOpenSettings,
  onOpenReport,
}: SummaryViewProps) {
  const [hostInput, setHostInput] = useState('');
  const [intervalMs, setIntervalMs] = useState(2500);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [focusedRowKey, setFocusedRowKey] = useState<string | null>(null);
  const [chartLayout, setChartLayout] = useState<'focus' | 'grid'>('focus');
  const dragKeyRef = useRef<string | null>(null);
  const [dragOverKey, setDragOverKey] = useState<string | null>(null);

  const mode = snapshot?.mode ?? 'real';
  const rows = useMemo(() => snapshot?.rows ?? [], [snapshot?.rows]);
  const activeAlerts = (snapshot?.alerts ?? []).filter((a) => a.active);
  const warnMs = snapshot?.settings.warnMs ?? 100;
  const badMs = snapshot?.settings.badMs ?? 200;

  const focusedRow = useMemo(() => {
    if (rows.length === 0) return null;
    if (focusedRowKey) {
      const exact = rows.find((r) => r.rowKey === focusedRowKey);
      if (exact) return exact;
    }
    return rows.find((r) => !r.paused) ?? rows[0];
  }, [rows, focusedRowKey]);

  const primaryFinding = snapshot?.findings[0] ?? '';
  const hasIssueFinding =
    activeAlerts.length > 0 ||
    rows.some(
      (r) =>
        !r.paused &&
        (r.status === 'lossy' ||
          r.status === 'no_reply' ||
          r.status === 'unreachable'),
    );

  const submitHost = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = hostInput.trim();
    if (!cleaned) return;
    onAddTarget(cleaned, intervalMs);
    setHostInput('');
  };

  const handleDropRow = (targetKey: string) => {
    const fromKey = dragKeyRef.current;
    dragKeyRef.current = null;
    setDragOverKey(null);
    if (!fromKey || fromKey === targetKey) return;
    const keys = rows.map((r) => r.rowKey);
    const fromIdx = keys.indexOf(fromKey);
    const toIdx = keys.indexOf(targetKey);
    if (fromIdx < 0 || toIdx < 0) return;
    keys.splice(fromIdx, 1);
    keys.splice(toIdx, 0, fromKey);
    onReorderRows(keys);
  };

  const renderLossCell = (row: OverviewRow) => {
    if (row.silent) return <span className="nt-muted">静默</span>;
    if (row.lossPct == null) return <span className="nt-muted">—</span>;
    const lossClass =
      row.lossPct >= 2
        ? 'nt-text-danger'
        : row.partialLossPct
          ? 'nt-text-warn'
          : '';
    return (
      <span className={lossClass}>
        {row.lossPct.toFixed(1)}%
        {row.partialLossPct != null && row.partialLossPct >= 2 && (
          <small className="nt-cell-sub">
            限速 {row.partialLossPct.toFixed(0)}%
          </small>
        )}
      </span>
    );
  };

  const firstTargetId = rows.find((r) => r.kind === 'target')?.targetId;

  return (
    <div className="nt-view">
      {/* Row 1: Unified Compact Command Bar */}
      <div className="nt-topbar">
        <form className="nt-add-form" onSubmit={submitHost}>
          <input
            ref={hostInputRef}
            type="text"
            list="nt-recent-hosts"
            value={hostInput}
            onChange={(e) => setHostInput(e.target.value)}
            placeholder={
              mode === 'sim'
                ? '添加模拟目标（如 loss.example / 1.1.1.1）'
                : '添加主机名或 IPv4（如 1.1.1.1 / github.com）'
            }
            aria-label="新增追踪目标"
          />
          <datalist id="nt-recent-hosts">
            {(snapshot?.recentHosts ?? []).map((h) => (
              <option key={h} value={h} />
            ))}
            {mode === 'sim' && (
              <>
                <option value="1.1.1.1" />
                <option value="loss.example" />
                <option value="flaky.example" />
                <option value="silent.example" />
                <option value="limit.example" />
                <option value="far.example" />
                <option value="jitter.example" />
                <option value="outage.example" />
              </>
            )}
          </datalist>
          <select
            value={intervalMs}
            onChange={(e) => setIntervalMs(Number(e.target.value))}
            aria-label="探测周期"
          >
            {INTERVAL_OPTIONS.map((opt) => (
              <option key={opt.ms} value={opt.ms}>
                {opt.label}
              </option>
            ))}
          </select>
          <button
            type="submit"
            className="nt-btn-primary"
            disabled={busy || !hostInput.trim()}
          >
            + 追踪
          </button>
        </form>

        <div className="nt-topbar-right">
          <div className="nt-seg-group" role="group" aria-label="观察时间窗口">
            {WINDOW_OPTIONS.map((w) => (
              <button
                key={w.secs}
                type="button"
                className={windowSecs === w.secs ? 'is-active' : undefined}
                title={`最近 ${w.label}`}
                onClick={() => {
                  onSelectRange(null);
                  onChangeWindow(w.secs);
                }}
              >
                {COMPACT_WINDOW_LABELS[w.secs] ?? w.label}
              </button>
            ))}
          </div>

          <div className="nt-seg-group" role="group" aria-label="运行模式">
            <button
              type="button"
              className={mode === 'real' ? 'is-active' : undefined}
              onClick={() => onSwitchMode('real')}
              title="使用本机免管理员权限的 Windows ICMP 引擎探测真实网络"
            >
              真实
            </button>
            <button
              type="button"
              className={mode === 'sim' ? 'is-active' : undefined}
              onClick={() => onSwitchMode('sim')}
              title="离线零流量确定性网络仿真，内置 11 种经典丢包/抖动/Anycast 场景"
            >
              模拟
            </button>
          </div>

          <span className="nt-bar-sep" aria-hidden="true" />

          <div className="nt-topbar-utils">
            <button
              type="button"
              className="nt-btn-ghost"
              onClick={onSeedSimDemo}
              disabled={busy}
              title="切换至模拟演练模式并立即填充 5 组典型故障路由与 12 分钟历史曲线"
            >
              演练
            </button>
            {firstTargetId != null && (
              <button
                type="button"
                className="nt-btn-ghost"
                onClick={() =>
                  onOpenReport(
                    focusedRow?.kind === 'target'
                      ? focusedRow.targetId
                      : firstTargetId,
                  )
                }
                title="导出当前目标 ISP 网络路径诊断报告"
              >
                导出
              </button>
            )}
            <button
              type="button"
              className="nt-btn-ghost"
              onClick={onOpenSettings}
              title="阈值、发包配额与数据库设置"
            >
              设置
            </button>
          </div>
        </div>
      </div>

      {/* Active Alert Strip (only shown when alerts exist) */}
      {activeAlerts.length > 0 && (
        <div className="nt-alert-strip" role="alert">
          <div className="nt-alert-list">
            {activeAlerts.map((a) => (
              <button
                key={a.id}
                type="button"
                className="nt-alert-chip"
                onClick={() => onOpenTrace(a.targetId)}
              >
                <span className={`nt-alert-dot is-${a.kind}`} />
                <span>{a.message}</span>
                <small>{formatClockTime(a.tsMs)}</small>
              </button>
            ))}
          </div>
          <button type="button" className="nt-btn-ghost" onClick={onAckAlerts}>
            忽略提醒
          </button>
        </div>
      )}

      {/* Row 2: Slim Combined Verdict, Legend & Telemetry Ribbon */}
      <div className="nt-status-strip">
        <div className="nt-status-left">
          <span
            className={`nt-verdict-badge${hasIssueFinding ? ' is-alert' : ''}`}
          >
            {hasIssueFinding ? '异常研判' : '状态正常'}
          </span>
          <span
            className="nt-verdict-text"
            title={snapshot?.findings.join('；') ?? ''}
          >
            {primaryFinding ||
              (mode === 'sim'
                ? '离线模拟演练已就绪（零真实网络流量）'
                : '真实 ICMP 探测引擎运行中')}
          </span>
          {selectedRange && (
            <span className="nt-range-pill">
              <span>
                框选 {formatClockTime(selectedRange[0])}–
                {formatClockTime(selectedRange[1])}
              </span>
              <button type="button" onClick={() => onSelectRange(null)}>
                ×
              </button>
            </span>
          )}
        </div>

        <div className="nt-status-right">
          <div className="nt-legend">
            <span>
              <i className="nt-swatch is-accent" />
              延迟
            </span>
            <span>
              <i className="nt-swatch is-danger" />
              丢包
            </span>
            <span>
              <i className="nt-swatch is-warn" />
              限速/抖动
            </span>
          </div>
          <span className="nt-bar-sep" aria-hidden="true" />
          <div
            className="nt-telemetry"
            title={`阈值 ${warnMs}/${badMs} ms · 本地 SQLite ${formatBytes(snapshot?.dbBytes ?? 0)}`}
          >
            <span>{snapshot?.targetCount ?? 0} 目标</span>
            <span className={snapshot?.ppsSkipped ? 'nt-text-warn' : undefined}>
              {snapshot?.ppsSent.toFixed(1) ?? '0.0'}/{snapshot?.ppsLimit ?? 50}{' '}
              pps
            </span>
            <span>{formatBytes(snapshot?.dbBytes ?? 0)}</span>
          </div>
        </div>
      </div>

      {/* Main Spacious Scroll Body */}
      <div className="nt-scroll-body">
        {rows.length === 0 ? (
          <div className="nt-empty-stage">
            <h3>尚未添加网络追踪目标</h3>
            <p>
              在上方输入任意域名或 IPv4（如 <code>1.1.1.1</code>、
              <code>223.5.5.5</code>、<code>github.com</code>
              ）即可启动免管理员权限的持续 ICMP 路由追踪，自动区分
              <strong>真实丢包根因跳</strong>、<strong>防火墙静默跳</strong>与
              <strong>路由器限速</strong>。
            </p>
            <div className="nt-empty-actions">
              <button
                type="button"
                className="nt-btn-primary"
                onClick={onSeedSimDemo}
                disabled={busy}
              >
                载入 5 组模拟演练场景
              </button>
              <button
                type="button"
                onClick={() => onAddTarget('223.5.5.5', 2500)}
                disabled={busy}
              >
                探测 223.5.5.5 (阿里 DNS)
              </button>
              <button
                type="button"
                onClick={() => onAddTarget('1.1.1.1', 2500)}
                disabled={busy}
              >
                探测 1.1.1.1 (Cloudflare)
              </button>
            </div>
          </div>
        ) : (
          <>
            {/* Unclipped Target Overview Table */}
            <div className="nt-table-wrap">
              <table className="nt-table">
                <thead>
                  <tr>
                    <th className="nt-col-drag" aria-label="排序" />
                    <th>目标 / 置顶跳</th>
                    <th>状态</th>
                    <th className="nt-num">丢包</th>
                    <th className="nt-num">轮次</th>
                    <th className="nt-num">平均</th>
                    <th className="nt-num">最小</th>
                    <th className="nt-num">最新</th>
                    <th className="nt-num">抖动</th>
                    <th className="nt-col-spark">趋势</th>
                    <th className="nt-col-actions-th">操作</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => {
                    const isFocused = focusedRow?.rowKey === row.rowKey;
                    return (
                      <tr
                        key={row.rowKey}
                        draggable
                        onClick={() => setFocusedRowKey(row.rowKey)}
                        onDoubleClick={() =>
                          onOpenTrace(
                            row.targetId,
                            row.kind === 'pin' ? row.ttl : null,
                          )
                        }
                        onDragStart={() => {
                          dragKeyRef.current = row.rowKey;
                        }}
                        onDragOver={(e) => {
                          e.preventDefault();
                          setDragOverKey(row.rowKey);
                        }}
                        onDragLeave={() => setDragOverKey(null)}
                        onDrop={() => handleDropRow(row.rowKey)}
                        className={`nt-row${row.kind === 'pin' ? ' is-pin' : ''}${row.paused ? ' is-paused' : ''}${isFocused ? ' is-focused' : ''}${dragOverKey === row.rowKey ? ' is-drag-over' : ''}`}
                      >
                        <td className="nt-col-drag" title="拖拽调整行顺序">
                          ⋮⋮
                        </td>
                        <td>
                          <button
                            type="button"
                            className="nt-host-btn"
                            onClick={(e) => {
                              e.stopPropagation();
                              setFocusedRowKey(row.rowKey);
                            }}
                            onDoubleClick={(e) => {
                              e.stopPropagation();
                              onOpenTrace(
                                row.targetId,
                                row.kind === 'pin' ? row.ttl : null,
                              );
                            }}
                            title="单击聚焦下方波形，双击进入逐跳追踪"
                          >
                            <span className="nt-host-title">
                              {row.kind === 'pin' ? (
                                <>
                                  <span className="nt-pin-tag">#{row.ttl}</span>
                                  {row.hopAddr ?? '*'}
                                </>
                              ) : (
                                row.host
                              )}
                            </span>
                            <span className="nt-host-sub">
                              {row.kind === 'pin'
                                ? `${row.host}${row.hopName ? ` · ${row.hopName}` : ''}`
                                : row.error
                                  ? row.error
                                  : `${row.dst ?? '解析中…'} · ${row.intervalMs / 1000}s${row.originTtl ? ` · 丢包起于 #${row.originTtl}` : ''}`}
                            </span>
                          </button>
                        </td>
                        <td>
                          <span
                            className={`nt-status-pill is-${row.paused ? 'paused' : row.status}`}
                          >
                            {row.paused ? '已暂停' : hopStatusLabel(row.status)}
                          </span>
                        </td>
                        <td className="nt-num">{renderLossCell(row)}</td>
                        <td className="nt-num">{row.sent}</td>
                        <td className="nt-num">{formatMs(row.avgMs)}</td>
                        <td className="nt-num">{formatMs(row.minMs)}</td>
                        <td className="nt-num">{formatMs(row.lastMs)}</td>
                        <td className="nt-num">{formatMs(row.jitterMs)}</td>
                        <td className="nt-col-spark">
                          <NetTraceTimelineCanvas
                            buckets={row.buckets}
                            fromMs={snapshot?.fromMs ?? 0}
                            toMs={snapshot?.toMs ?? 1}
                            warnMs={warnMs}
                            badMs={badMs}
                            silent={row.silent}
                            compact
                          />
                        </td>
                        <td
                          className="nt-col-actions"
                          onClick={(e) => e.stopPropagation()}
                        >
                          {row.kind === 'target' ? (
                            <>
                              <button
                                type="button"
                                className="nt-btn-ghost"
                                onClick={() => onOpenTrace(row.targetId)}
                                title="进入逐跳详情与世界路由图"
                              >
                                追踪
                              </button>
                              <button
                                type="button"
                                className="nt-btn-ghost"
                                onClick={() =>
                                  onTogglePaused(row.targetId, !row.paused)
                                }
                                title={row.paused ? '恢复探测' : '暂停探测'}
                              >
                                {row.paused ? '恢复' : '暂停'}
                              </button>
                              <button
                                type="button"
                                className="nt-btn-ghost nt-btn-ghost-danger"
                                onClick={() => onRemoveTarget(row.targetId)}
                                title="移除该监控目标"
                              >
                                移除
                              </button>
                            </>
                          ) : (
                            <button
                              type="button"
                              className="nt-btn-ghost"
                              onClick={() =>
                                row.ttl != null &&
                                onUnpinHop(row.targetId, row.ttl)
                              }
                              title="取消置顶该中间跳"
                            >
                              取消置顶
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Waveform Section Header: Target Switcher + Focus/Grid Toggle */}
            <section className="nt-wave-section" aria-label="延迟与丢包波形">
              <div className="nt-wave-bar">
                <div className="nt-wave-tabs" role="tablist">
                  {rows.map((row) => {
                    const activeTab =
                      chartLayout === 'focus' &&
                      focusedRow?.rowKey === row.rowKey;
                    return (
                      <button
                        key={`tab-${row.rowKey}`}
                        type="button"
                        role="tab"
                        aria-selected={activeTab}
                        className={`nt-wave-tab${activeTab ? ' is-active' : ''}${row.paused ? ' is-paused' : ''}`}
                        onClick={() => {
                          setFocusedRowKey(row.rowKey);
                          setChartLayout('focus');
                        }}
                      >
                        <i
                          className={`nt-wave-dot is-${row.paused ? 'paused' : row.status}`}
                          aria-hidden="true"
                        />
                        <span>{shortTargetLabel(row)}</span>
                        <small>{formatMs(row.avgMs)}ms</small>
                      </button>
                    );
                  })}
                </div>

                {rows.length > 1 && (
                  <div
                    className="nt-seg-group"
                    role="group"
                    aria-label="波形展示模式"
                  >
                    <button
                      type="button"
                      className={
                        chartLayout === 'focus' ? 'is-active' : undefined
                      }
                      onClick={() => setChartLayout('focus')}
                    >
                      聚焦单图
                    </button>
                    <button
                      type="button"
                      className={
                        chartLayout === 'grid' ? 'is-active' : undefined
                      }
                      onClick={() => setChartLayout('grid')}
                    >
                      全部对比
                    </button>
                  </div>
                )}
              </div>

              {chartLayout === 'focus' && focusedRow ? (
                <NetTraceTimelineCanvas
                  key={`focus-${focusedRow.rowKey}`}
                  buckets={focusedRow.buckets}
                  fromMs={snapshot?.fromMs ?? 0}
                  toMs={snapshot?.toMs ?? 1}
                  warnMs={warnMs}
                  badMs={badMs}
                  silent={focusedRow.silent}
                  paused={focusedRow.paused}
                  height={168}
                  title={
                    focusedRow.kind === 'pin'
                      ? `${focusedRow.host} · 第 ${focusedRow.ttl} 跳 (${focusedRow.hopAddr ?? '*'})`
                      : focusedRow.host
                  }
                  subtitle={
                    focusedRow.kind === 'target'
                      ? `${focusedRow.dst ?? '解析中…'} · 丢包 ${focusedRow.lossPct != null ? `${focusedRow.lossPct.toFixed(1)}%` : '—'} · 均 ${formatMs(focusedRow.avgMs)} ms`
                      : `置顶中间跳 · 均 ${formatMs(focusedRow.avgMs)} ms`
                  }
                  hoverIndex={hoverIdx}
                  onHoverIndex={setHoverIdx}
                  selectedRange={selectedRange}
                  onSelectRange={onSelectRange}
                />
              ) : (
                <div className="nt-charts-grid">
                  {rows.map((row) => (
                    <NetTraceTimelineCanvas
                      key={`chart-${row.rowKey}`}
                      buckets={row.buckets}
                      fromMs={snapshot?.fromMs ?? 0}
                      toMs={snapshot?.toMs ?? 1}
                      warnMs={warnMs}
                      badMs={badMs}
                      silent={row.silent}
                      paused={row.paused}
                      hideHint
                      height={118}
                      title={
                        row.kind === 'pin'
                          ? `${row.host} · #${row.ttl} (${row.hopAddr ?? '*'})`
                          : row.host
                      }
                      subtitle={
                        row.kind === 'target'
                          ? `${row.dst ?? ''} · 丢包 ${row.lossPct != null ? `${row.lossPct.toFixed(1)}%` : '—'} · 均 ${formatMs(row.avgMs)} ms`
                          : `均 ${formatMs(row.avgMs)} ms`
                      }
                      hoverIndex={hoverIdx}
                      onHoverIndex={setHoverIdx}
                      selectedRange={selectedRange}
                      onSelectRange={onSelectRange}
                    />
                  ))}
                </div>
              )}
            </section>
          </>
        )}
      </div>

      {/* Slim Single-Line Docked History Scrubber */}
      <NetTraceHistoryStrip
        strip={strip}
        days={historyDays}
        onChangeDays={onChangeHistoryDays}
        windowSecs={windowSecs}
        endMs={endMs}
        nowMs={snapshot?.nowMs ?? Date.now()}
        onSeekEndMs={onSeekEndMs}
      />
    </div>
  );
}
