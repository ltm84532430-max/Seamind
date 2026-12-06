import { useMemo, useState } from 'react';
import { NetTraceHistoryStrip } from './NetTraceHistoryStrip';
import { NetTraceRouteMap } from './NetTraceRouteMap';
import { NetTraceTimelineCanvas } from './NetTraceTimelineCanvas';
import type {
  CompareSnapshot,
  CompareVerdict,
  HistoryStripSnapshot,
  TraceHopRow,
  TraceSnapshot,
} from './types';
import {
  formatClockTime,
  formatMs,
  hopStatusLabel,
  INTERVAL_OPTIONS,
  WINDOW_OPTIONS,
} from './types';

interface DetailViewProps {
  trace: TraceSnapshot | null;
  strip: HistoryStripSnapshot | null;
  compare: CompareSnapshot | null;
  compareMode: 'off' | '24h' | '7d';
  onChangeCompareMode: (mode: 'off' | '24h' | '7d') => void;
  warnMs: number;
  badMs: number;
  windowSecs: number;
  onChangeWindow: (secs: number) => void;
  endMs: number | null;
  onSeekEndMs: (endMs: number | null) => void;
  historyDays: number;
  onChangeHistoryDays: (days: number) => void;
  selectedRange: [number, number] | null;
  onSelectRange: (range: [number, number] | null) => void;
  selectedTtl: number | null;
  onSelectTtl: (ttl: number) => void;
  onBack: () => void;
  onTogglePaused: (targetId: number, paused: boolean) => void;
  onChangeInterval: (targetId: number, intervalMs: number) => void;
  onTogglePin: (targetId: number, ttl: number) => void;
  onSetHome: (lat: number | null, lon: number | null) => void;
  onSaveRedactedPng: (dataUrl: string, host: string) => void;
  onOpenReport: (targetId: number, mapPng?: string | null) => void;
}

function compareVerdictLabel(v: CompareVerdict): string {
  switch (v) {
    case 'new':
      return '新增跳';
    case 'gone':
      return '消失';
    case 'rerouted':
      return '路由切换';
    case 'worse':
      return '质量恶化';
    case 'better':
      return '质量改善';
    case 'same':
      return '基本持平';
  }
}

export function NetTraceDetailView({
  trace,
  strip,
  compare,
  compareMode,
  onChangeCompareMode,
  warnMs,
  badMs,
  windowSecs,
  onChangeWindow,
  endMs,
  onSeekEndMs,
  historyDays,
  onChangeHistoryDays,
  selectedRange,
  onSelectRange,
  selectedTtl,
  onSelectTtl,
  onBack,
  onTogglePaused,
  onChangeInterval,
  onTogglePin,
  onSetHome,
  onSaveRedactedPng,
  onOpenReport,
}: DetailViewProps) {
  const [subTab, setSubTab] = useState<'table' | 'map'>('table');
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [mapCaptureFn, setMapCaptureFn] = useState<
    (() => string | null) | null
  >(null);

  const maxBandMs = useMemo(() => {
    if (!trace) return 100;
    let m = 20;
    for (const h of trace.hops) {
      if (h.maxMs != null && h.maxMs > m) m = h.maxMs;
      if (h.avgMs != null && h.avgMs > m) m = h.avgMs;
    }
    return m * 1.05;
  }, [trace]);

  const activeHop: TraceHopRow | null = useMemo(() => {
    if (!trace) return null;
    const ttl = selectedTtl ?? trace.selectedTtl;
    return (
      trace.hops.find((h) => h.ttl === ttl) ??
      trace.hops[trace.hops.length - 1] ??
      null
    );
  }, [trace, selectedTtl]);

  if (!trace) {
    return (
      <div className="nt-view">
        <div className="nt-detail-header">
          <button type="button" onClick={onBack}>
            ← 返回总览
          </button>
          <span>正在加载目标路由快照…</span>
        </div>
      </div>
    );
  }

  return (
    <div className="nt-view">
      {/* Trace Header */}
      <div className="nt-detail-header">
        <div className="nt-detail-title">
          <button type="button" onClick={onBack}>
            ← 返回总览
          </button>
          <div className="nt-detail-id">
            <h2>{trace.host}</h2>
            <span className="nt-mono-muted">
              {trace.dst ?? '解析中…'} · ICMP ·{' '}
              {trace.mode === 'sim' ? '模拟演练' : '真实探测'}
            </span>
          </div>
          {trace.error && <span className="nt-error-badge">{trace.error}</span>}
        </div>

        <div className="nt-detail-actions">
          <select
            value={trace.intervalMs}
            onChange={(e) =>
              onChangeInterval(trace.targetId, Number(e.target.value))
            }
            aria-label="探测周期"
          >
            {INTERVAL_OPTIONS.map((opt) => (
              <option key={opt.ms} value={opt.ms}>
                每 {opt.label}
              </option>
            ))}
          </select>

          <div className="nt-seg-group" role="group" aria-label="周期对比">
            {(
              [
                { id: 'off', label: '单期视图' },
                { id: '24h', label: '对比昨日' },
                { id: '7d', label: '对比上周' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                className={compareMode === opt.id ? 'is-active' : undefined}
                onClick={() => onChangeCompareMode(opt.id)}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => onTogglePaused(trace.targetId, !trace.paused)}
          >
            {trace.paused ? '恢复探测' : '暂停探测'}
          </button>

          <button
            type="button"
            className="nt-btn-primary"
            onClick={() =>
              onOpenReport(trace.targetId, mapCaptureFn ? mapCaptureFn() : null)
            }
          >
            导出 ISP 报告
          </button>
        </div>
      </div>

      {/* Sub-navigation + Window Controls */}
      <div className="nt-controls-bar">
        <div className="nt-seg-group" role="tablist" aria-label="追踪子视图">
          <button
            type="button"
            role="tab"
            aria-selected={subTab === 'table'}
            className={subTab === 'table' ? 'is-active' : undefined}
            onClick={() => setSubTab('table')}
          >
            逐跳明细与双波形 ({trace.hops.length} 跳)
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={subTab === 'map'}
            className={subTab === 'map' ? 'is-active' : undefined}
            onClick={() => setSubTab('map')}
          >
            世界路由图与光速校验
          </button>
        </div>

        <div className="nt-seg-group" role="group" aria-label="时间窗口">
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
              框选过滤：{formatClockTime(selectedRange[0])} ~{' '}
              {formatClockTime(selectedRange[1])}
            </span>
            <button type="button" onClick={() => onSelectRange(null)}>
              清除
            </button>
          </div>
        )}
      </div>

      {/* Diagnostic Findings Banner */}
      {trace.findings.length > 0 && (
        <div className="nt-findings-bar">
          <span className="nt-findings-label">诊断结论</span>
          <div className="nt-findings-items">
            {trace.findings.map((line, i) => (
              <span key={i} className="nt-finding-text">
                {line}
              </span>
            ))}
          </div>
          {trace.verdict.originTtl != null && (
            <button
              type="button"
              className="nt-origin-jump"
              onClick={() => onSelectTtl(trace.verdict.originTtl!)}
            >
              定位第 {trace.verdict.originTtl} 跳根因
            </button>
          )}
        </div>
      )}

      {/* Main Content */}
      <div className="nt-scroll-body">
        {subTab === 'map' ? (
          <NetTraceRouteMap
            trace={trace}
            selectedTtl={activeHop?.ttl ?? null}
            onSelectTtl={onSelectTtl}
            onSetHome={onSetHome}
            onSaveRedactedPng={onSaveRedactedPng}
            onExportPngReady={(fn) => setMapCaptureFn(() => fn)}
          />
        ) : (
          <>
            {/* Period Comparison Diff Table (when compareMode != 'off') */}
            {compareMode !== 'off' && compare && (
              <section className="nt-compare-card" aria-label="跨周期逐跳对比">
                <div className="nt-compare-head">
                  <strong>
                    周期对比：{compareMode === '24h' ? '24 小时前' : '7 天前'} (
                    {compare.roundsA} 轮) → 当前窗口 ({compare.roundsB} 轮)
                  </strong>
                  <span>
                    目标丢包：
                    {compare.destLossA != null
                      ? `${compare.destLossA.toFixed(1)}%`
                      : '—'}{' '}
                    →{' '}
                    {compare.destLossB != null
                      ? `${compare.destLossB.toFixed(1)}%`
                      : '—'}{' '}
                    · 目标均延迟：
                    {formatMs(compare.destAvgA)} → {formatMs(compare.destAvgB)}{' '}
                    ms
                  </span>
                </div>
                {compare.roundsA === 0 ? (
                  <p className="nt-muted nt-compare-empty">
                    基线历史时段暂无记录（保持运行或切换至已有数据的时段即可对比）。
                  </p>
                ) : (
                  <div className="nt-table-wrap">
                    <table className="nt-table nt-table-compact">
                      <thead>
                        <tr>
                          <th>跳</th>
                          <th>基线 IP</th>
                          <th>当前 IP</th>
                          <th className="nt-num">丢包变化</th>
                          <th className="nt-num">均延迟变化</th>
                          <th>对比结论</th>
                        </tr>
                      </thead>
                      <tbody>
                        {compare.rows.map((r) => (
                          <tr key={r.ttl}>
                            <td>#{r.ttl}</td>
                            <td className="nt-mono-cell">
                              {r.beforeAddr ?? '*'}
                            </td>
                            <td className="nt-mono-cell">
                              {r.afterAddr ?? '*'}
                            </td>
                            <td className="nt-num">
                              {r.lossDeltaPct != null
                                ? `${r.lossDeltaPct > 0 ? '+' : ''}${r.lossDeltaPct.toFixed(1)}%`
                                : '—'}
                            </td>
                            <td className="nt-num">
                              {r.avgDeltaMs != null
                                ? `${r.avgDeltaMs > 0 ? '+' : ''}${r.avgDeltaMs.toFixed(1)} ms`
                                : '—'}
                            </td>
                            <td>
                              <span className={`nt-cmp-pill is-${r.verdict}`}>
                                {compareVerdictLabel(r.verdict)}
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            )}

            {/* Hop-by-Hop Breakdown Table */}
            <div className="nt-table-wrap">
              <table className="nt-table">
                <thead>
                  <tr>
                    <th>跳</th>
                    <th>路由器 IP / 反向域名</th>
                    <th>归属地 / AS</th>
                    <th>状态</th>
                    <th className="nt-num">丢包</th>
                    <th className="nt-num">发/收</th>
                    <th className="nt-num">最新</th>
                    <th className="nt-num">平均</th>
                    <th className="nt-num">最小</th>
                    <th className="nt-num">最大</th>
                    <th className="nt-num">抖动</th>
                    <th className="nt-col-band">延迟区间</th>
                    <th className="nt-col-pin">总览</th>
                  </tr>
                </thead>
                <tbody>
                  {trace.hops.map((h) => {
                    const isSel = activeHop?.ttl === h.ttl;
                    const place =
                      h.geo?.level === 'own'
                        ? '本地/内网'
                        : h.geo?.city
                          ? `${h.geo.city}, ${h.geo.cc ?? ''}`
                          : (h.geo?.country ?? '—');
                    const loPct =
                      h.minMs != null
                        ? Math.min(100, (h.minMs / maxBandMs) * 100)
                        : 0;
                    const hiPct =
                      h.maxMs != null
                        ? Math.min(100, (h.maxMs / maxBandMs) * 100)
                        : loPct;
                    const avgPct =
                      h.avgMs != null
                        ? Math.min(100, (h.avgMs / maxBandMs) * 100)
                        : 0;

                    return (
                      <tr
                        key={h.ttl}
                        onClick={() => onSelectTtl(h.ttl)}
                        className={`nt-row nt-hop-row${isSel ? ' is-selected' : ''}${h.isLossOrigin ? ' is-origin' : ''}`}
                      >
                        <td className="nt-mono-cell">
                          <strong>{h.ttl}</strong>
                          {h.dest && (
                            <span className="nt-dest-dot" title="目标主机" />
                          )}
                        </td>
                        <td>
                          <div className="nt-mono-cell">{h.addr ?? '*'}</div>
                          {h.name && (
                            <div className="nt-cell-sub">{h.name}</div>
                          )}
                        </td>
                        <td>
                          <div>
                            {place}
                            {h.geo?.verdict === 'impossible' && (
                              <span
                                className="nt-phys-badge is-impossible"
                                title="实测延迟低于真空光速极限（疑似 Anycast）"
                              >
                                光速异常
                              </span>
                            )}
                            {h.geo?.verdict === 'doubtful' && (
                              <span
                                className="nt-phys-badge is-doubtful"
                                title="实测延迟低于光纤极限"
                              >
                                存疑
                              </span>
                            )}
                          </div>
                          {h.geo?.asn != null && (
                            <div className="nt-cell-sub">
                              AS{h.geo.asn} {h.geo.asOrg ?? ''}
                            </div>
                          )}
                        </td>
                        <td>
                          <span className={`nt-status-pill is-${h.status}`}>
                            {hopStatusLabel(h.status)}
                          </span>
                          {h.isLossOrigin && (
                            <span className="nt-origin-badge">丢包起点</span>
                          )}
                        </td>
                        <td
                          className={`nt-num${h.status === 'lossy' || h.status === 'no_reply' ? ' nt-text-danger' : h.status === 'rate_limited' ? ' nt-text-warn' : ''}`}
                        >
                          {h.lossPct.toFixed(1)}%
                        </td>
                        <td className="nt-num">
                          {h.sent}/{h.recv}
                        </td>
                        <td className="nt-num">{formatMs(h.lastMs)}</td>
                        <td className="nt-num">{formatMs(h.avgMs)}</td>
                        <td className="nt-num">{formatMs(h.minMs)}</td>
                        <td className="nt-num">{formatMs(h.maxMs)}</td>
                        <td className="nt-num">{formatMs(h.jitterMs)}</td>
                        <td className="nt-col-band">
                          {h.status === 'silent' ? (
                            <div className="nt-band-track is-silent" />
                          ) : h.minMs != null && h.maxMs != null ? (
                            <div className="nt-band-track">
                              <div
                                className="nt-band-capsule"
                                style={{
                                  left: `${loPct}%`,
                                  width: `${Math.max(3, hiPct - loPct)}%`,
                                }}
                              />
                              <div
                                className="nt-band-avg"
                                style={{ left: `${avgPct}%` }}
                              />
                            </div>
                          ) : (
                            <span className="nt-muted">—</span>
                          )}
                        </td>
                        <td className="nt-col-pin">
                          {!h.dest && (
                            <button
                              type="button"
                              className={
                                h.pinned ? 'nt-pin-btn is-pinned' : 'nt-pin-btn'
                              }
                              onClick={(e) => {
                                e.stopPropagation();
                                onTogglePin(trace.targetId, h.ttl);
                              }}
                              title={
                                h.pinned
                                  ? '取消在总览面板置顶该跳'
                                  : '置顶该中间跳到总览波形面板持续观察'
                              }
                            >
                              {h.pinned ? '已置顶' : '置顶'}
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Stacked Selected Hop + Destination Timelines */}
            <section
              className="nt-stacked-charts"
              aria-label="选中跳与目标端对比时间线"
            >
              {activeHop && !activeHop.dest && (
                <NetTraceTimelineCanvas
                  buckets={trace.selectedHopBuckets}
                  fromMs={trace.fromMs}
                  toMs={trace.toMs}
                  warnMs={warnMs}
                  badMs={badMs}
                  silent={activeHop.status === 'silent'}
                  height={122}
                  title={`第 ${activeHop.ttl} 跳 · ${activeHop.addr ?? '*'}`}
                  subtitle={`${hopStatusLabel(activeHop.status)} · 丢包 ${activeHop.lossPct.toFixed(1)}% · 均 ${formatMs(activeHop.avgMs)} ms`}
                  hoverIndex={hoverIdx}
                  onHoverIndex={setHoverIdx}
                  selectedRange={selectedRange}
                  onSelectRange={onSelectRange}
                />
              )}

              <NetTraceTimelineCanvas
                buckets={trace.destBuckets}
                fromMs={trace.fromMs}
                toMs={trace.toMs}
                warnMs={warnMs}
                badMs={badMs}
                height={130}
                title={`目标端 · ${trace.host} (${trace.dst ?? '—'})`}
                subtitle={`端到端丢包 ${trace.verdict.destLossPct != null ? `${trace.verdict.destLossPct.toFixed(1)}%` : '—'} · 平均 ${formatMs(trace.verdict.destAvgMs)} ms · ${trace.verdict.rounds} 轮`}
                hoverIndex={hoverIdx}
                onHoverIndex={setHoverIdx}
                selectedRange={selectedRange}
                onSelectRange={onSelectRange}
              />
            </section>

            {/* Route Changes Log */}
            {trace.changes.length > 0 && (
              <section className="nt-changes-box" aria-label="路由变更事件">
                <h3>窗口内路由变更 ({trace.changes.length})</h3>
                <ul>
                  {trace.changes.map((c, i) => (
                    <li key={`${c.tsMs}-${i}`}>
                      <code>{formatClockTime(c.tsMs, true)}</code>
                      {c.kind === 'address' && (
                        <span>
                          目标 DNS 解析变更：{c.before} → {c.after}
                        </span>
                      )}
                      {c.kind === 'length' && (
                        <span>
                          路由总跳数变化：{c.beforeLen} 跳 → {c.afterLen} 跳
                        </span>
                      )}
                      {c.kind === 'router' && (
                        <span>
                          第 {c.ttl} 跳路由器切换：{c.before} → {c.after}
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </>
        )}
      </div>

      {/* Bottom History Strip */}
      <NetTraceHistoryStrip
        strip={strip}
        days={historyDays}
        onChangeDays={onChangeHistoryDays}
        windowSecs={windowSecs}
        endMs={endMs}
        nowMs={trace.nowMs}
        onSeekEndMs={onSeekEndMs}
      />
    </div>
  );
}
