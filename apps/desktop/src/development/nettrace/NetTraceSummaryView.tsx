import { useRef, useState } from 'react';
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
  const dragKeyRef = useRef<string | null>(null);
  const [dragOverKey, setDragOverKey] = useState<string | null>(null);

  const mode = snapshot?.mode ?? 'real';
  const rows = snapshot?.rows ?? [];
  const activeAlerts = (snapshot?.alerts ?? []).filter((a) => a.active);
  const warnMs = snapshot?.settings.warnMs ?? 100;
  const badMs = snapshot?.settings.badMs ?? 200;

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

  return (
    <div className="nt-view">
      {/* Top Action & Input Bar */}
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
                ? '输入模拟场景域名或 IP，如 loss.example / far.example / 1.1.1.1'
                : '输入目标主机名或 IPv4，如 1.1.1.1 / 223.5.5.5 / github.com'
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
                每 {opt.label}
              </option>
            ))}
          </select>
          <button
            type="submit"
            className="nt-btn-primary"
            disabled={busy || !hostInput.trim()}
          >
            + 添加追踪
          </button>
        </form>

        <div className="nt-topbar-right">
          <div className="nt-seg-group" role="group" aria-label="运行模式">
            <button
              type="button"
              className={mode === 'real' ? 'is-active' : undefined}
              onClick={() => onSwitchMode('real')}
              title="使用本机免管理员权限的 Windows ICMP 引擎探测真实网络"
            >
              真实网络
            </button>
            <button
              type="button"
              className={mode === 'sim' ? 'is-active' : undefined}
              onClick={() => onSwitchMode('sim')}
              title="离线零流量确定性网络仿真，内置 11 种经典丢包/抖动/Anycast 场景"
            >
              模拟演练
            </button>
          </div>
          <button
            type="button"
            onClick={onSeedSimDemo}
            disabled={busy}
            title="切换至模拟演练模式并立即填充 5 组典型故障路由与 12 分钟历史曲线"
          >
            一键演练场景
          </button>
          {rows.some((r) => r.kind === 'target') && (
            <button
              type="button"
              onClick={() =>
                onOpenReport(rows.find((r) => r.kind === 'target')?.targetId)
              }
            >
              导出报告
            </button>
          )}
          <button type="button" onClick={onOpenSettings}>
            参数设置
          </button>
        </div>
      </div>

      {/* Active Alert Strip */}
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
          <button type="button" onClick={onAckAlerts}>
            忽略提醒
          </button>
        </div>
      )}

      {/* Window Controls & Cross-target Findings */}
      <div className="nt-controls-bar">
        <div className="nt-seg-group" role="group" aria-label="观察时间窗口">
          {WINDOW_OPTIONS.map((w) => (
            <button
              key={w.secs}
              type="button"
              className={windowSecs === w.secs ? 'is-active' : undefined}
              onClick={() => {
                onSelectRange(null);
                onChangeWindow(w.secs);
              }}
            >
              {w.label}
            </button>
          ))}
        </div>

        {selectedRange && (
          <div className="nt-range-pill">
            <span>
              框选时段：{formatClockTime(selectedRange[0])} ~{' '}
              {formatClockTime(selectedRange[1])}
            </span>
            <button type="button" onClick={() => onSelectRange(null)}>
              清除
            </button>
          </div>
        )}

        <div className="nt-legend">
          <span>
            <i className="nt-swatch is-accent" />
            延迟曲线
          </span>
          <span>
            <i className="nt-swatch is-danger" />
            路径丢包
          </span>
          <span>
            <i className="nt-swatch is-warn" />
            控制面限速 / 抖动
          </span>
          <span className="nt-muted">
            阈值 {warnMs}/{badMs} ms
          </span>
        </div>
      </div>

      {/* Diagnostic Findings Banner */}
      {snapshot && snapshot.findings.length > 0 && (
        <div className="nt-findings-bar">
          <span className="nt-findings-label">根因研判</span>
          <div className="nt-findings-items">
            {snapshot.findings.map((line, i) => (
              <span key={i} className="nt-finding-text">
                {line}
              </span>
            ))}
          </div>
        </div>
      )}

      {/* Main Scrollable Content */}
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
                载入 5 组模拟演练场景（含丢包根因 / 静默跳 / 洲际路由 / Anycast
                光速检测）
              </button>
              <button
                type="button"
                onClick={() => onAddTarget('223.5.5.5', 2500)}
                disabled={busy}
              >
                真实探测 223.5.5.5 (阿里 DNS)
              </button>
              <button
                type="button"
                onClick={() => onAddTarget('1.1.1.1', 2500)}
                disabled={busy}
              >
                真实探测 1.1.1.1 (Cloudflare)
              </button>
            </div>
          </div>
        ) : (
          <>
            {/* Drag-to-reorder Summary Table */}
            <div className="nt-table-wrap">
              <table className="nt-table">
                <thead>
                  <tr>
                    <th className="nt-col-drag" aria-label="排序" />
                    <th>目标 / 置顶跳</th>
                    <th>状态</th>
                    <th className="nt-num">丢包</th>
                    <th className="nt-num">轮次</th>
                    <th className="nt-num">平均 (ms)</th>
                    <th className="nt-num">最小</th>
                    <th className="nt-num">最新</th>
                    <th className="nt-num">抖动</th>
                    <th className="nt-col-spark">趋势缩略图</th>
                    <th className="nt-col-actions">操作</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => (
                    <tr
                      key={row.rowKey}
                      draggable
                      onDragStart={() => {
                        dragKeyRef.current = row.rowKey;
                      }}
                      onDragOver={(e) => {
                        e.preventDefault();
                        setDragOverKey(row.rowKey);
                      }}
                      onDragLeave={() => setDragOverKey(null)}
                      onDrop={() => handleDropRow(row.rowKey)}
                      className={`nt-row${row.kind === 'pin' ? ' is-pin' : ''}${row.paused ? ' is-paused' : ''}${dragOverKey === row.rowKey ? ' is-drag-over' : ''}`}
                    >
                      <td className="nt-col-drag" title="拖拽调整行顺序">
                        ⋮⋮
                      </td>
                      <td>
                        <button
                          type="button"
                          className="nt-host-btn"
                          onClick={() =>
                            onOpenTrace(
                              row.targetId,
                              row.kind === 'pin' ? row.ttl : null,
                            )
                          }
                        >
                          <span className="nt-host-title">
                            {row.kind === 'pin' ? (
                              <>
                                <span className="nt-pin-tag">
                                  第 {row.ttl} 跳
                                </span>
                                {row.hopAddr ?? '*'}
                              </>
                            ) : (
                              row.host
                            )}
                          </span>
                          <span className="nt-host-sub">
                            {row.kind === 'pin'
                              ? `来自 ${row.host}${row.hopName ? ` · ${row.hopName}` : ''}`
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
                      <td className="nt-col-actions">
                        {row.kind === 'target' ? (
                          <>
                            <button
                              type="button"
                              onClick={() => onOpenTrace(row.targetId)}
                              title="进入逐跳详情与世界路由图"
                            >
                              追踪
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                onTogglePaused(row.targetId, !row.paused)
                              }
                              title={row.paused ? '恢复探测' : '暂停探测'}
                            >
                              {row.paused ? '恢复' : '暂停'}
                            </button>
                            <button
                              type="button"
                              className="nt-btn-ghost-danger"
                              onClick={() => onRemoveTarget(row.targetId)}
                              title="移除该监控目标"
                            >
                              移除
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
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
                  ))}
                </tbody>
              </table>
            </div>

            {/* Shared-Time-Axis Stacked Timelines */}
            <section
              className="nt-stacked-charts"
              aria-label="共享时间轴波形面板"
            >
              {rows.map((row) => (
                <NetTraceTimelineCanvas
                  key={`chart-${row.rowKey}`}
                  buckets={row.buckets}
                  fromMs={snapshot?.fromMs ?? 0}
                  toMs={snapshot?.toMs ?? 1}
                  warnMs={warnMs}
                  badMs={badMs}
                  silent={row.silent}
                  height={116}
                  title={
                    row.kind === 'pin'
                      ? `${row.host} · 第 ${row.ttl} 跳 (${row.hopAddr ?? '*'})`
                      : row.host
                  }
                  subtitle={
                    row.kind === 'target'
                      ? `${row.dst ?? ''} · 丢包 ${row.lossPct != null ? `${row.lossPct.toFixed(1)}%` : '—'} · 均 ${formatMs(row.avgMs)} ms`
                      : `置顶中间跳 · 均 ${formatMs(row.avgMs)} ms`
                  }
                  hoverIndex={hoverIdx}
                  onHoverIndex={setHoverIdx}
                  selectedRange={selectedRange}
                  onSelectRange={onSelectRange}
                />
              ))}
            </section>
          </>
        )}
      </div>

      {/* Bottom History Strip & Status Footer */}
      <NetTraceHistoryStrip
        strip={strip}
        days={historyDays}
        onChangeDays={onChangeHistoryDays}
        windowSecs={windowSecs}
        endMs={endMs}
        nowMs={snapshot?.nowMs ?? Date.now()}
        onSeekEndMs={onSeekEndMs}
      />

      <footer className="nt-footer">
        <span>
          模式：
          {mode === 'sim' ? '模拟演练（零流量）' : '真实 ICMP（免管理员）'}
        </span>
        <span>
          目标 {snapshot?.targetCount ?? 0} 个 · 置顶跳{' '}
          {snapshot?.pinCount ?? 0} 个
        </span>
        <span className={snapshot?.ppsSkipped ? 'nt-text-warn' : undefined}>
          发包速率 {snapshot?.ppsSent.toFixed(1) ?? '0.0'} /{' '}
          {snapshot?.ppsLimit ?? 50} pps
          {snapshot?.ppsSkipped ? '（已触及配额限流）' : ''}
        </span>
        <span>本地 SQLite 历史：{formatBytes(snapshot?.dbBytes ?? 0)}</span>
      </footer>
    </div>
  );
}
