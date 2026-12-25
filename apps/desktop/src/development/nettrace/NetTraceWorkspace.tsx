import { save } from '@tauri-apps/plugin-dialog';
import { useCallback, useEffect, useRef, useState } from 'react';
import { nettraceApi } from './nettrace-api';
import { NetTraceDetailView } from './NetTraceDetailView';
import { NetTraceReportModal, NetTraceSettingsModal } from './NetTraceModals';
import { NetTraceSummaryView } from './NetTraceSummaryView';
import type {
  CompareSnapshot,
  HistoryStripSnapshot,
  NetTraceMode,
  NetTraceSettings,
  OverviewSnapshot,
  TraceSnapshot,
} from './types';
import './nettrace-workspace.css';

export interface NetTraceContextSummary {
  mode: NetTraceMode;
  activeHost?: string;
  targetCount: number;
  findings: string[];
  activeAlerts: number;
}

interface NetTraceWorkspaceProps {
  active: boolean;
  pendingHostRequest?: { host: string; nonce: number } | null;
  onPendingHostConsumed?: () => void;
  onContextChange?: (summary: NetTraceContextSummary) => void;
}

export function NetTraceWorkspace({
  active,
  pendingHostRequest,
  onPendingHostConsumed,
  onContextChange,
}: NetTraceWorkspaceProps) {
  const [view, setView] = useState<
    { kind: 'summary' } | { kind: 'trace'; targetId: number }
  >({ kind: 'summary' });
  const [windowSecs, setWindowSecs] = useState(600);
  const [endMs, setEndMs] = useState<number | null>(null);
  const [historyDays, setHistoryDays] = useState(1);
  const [selectedRange, setSelectedRange] = useState<[number, number] | null>(
    null,
  );
  const [selectedTtl, setSelectedTtl] = useState<number | null>(null);
  const [compareMode, setCompareMode] = useState<'off' | '24h' | '7d'>('off');

  const [overview, setOverview] = useState<OverviewSnapshot | null>(null);
  const [trace, setTrace] = useState<TraceSnapshot | null>(null);
  const [strip, setStrip] = useState<HistoryStripSnapshot | null>(null);
  const [compare, setCompare] = useState<CompareSnapshot | null>(null);

  const [showSettings, setShowSettings] = useState(false);
  const [reportModal, setReportModal] = useState<{
    targetId: number | null;
    mapPng: string | null;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  const hostInputRef = useRef<HTMLInputElement | null>(null);
  const rangeFrom = selectedRange ? selectedRange[0] : null;
  const rangeTo = selectedRange ? selectedRange[1] : null;

  const refreshData = useCallback(async () => {
    try {
      const ov = await nettraceApi.overview(
        windowSecs,
        endMs,
        rangeFrom,
        rangeTo,
        120,
      );
      setOverview(ov);

      if (view.kind === 'trace') {
        const tr = await nettraceApi.trace(
          view.targetId,
          windowSecs,
          endMs,
          rangeFrom,
          rangeTo,
          selectedTtl,
          120,
        );
        setTrace(tr);
      } else {
        setTrace(null);
      }
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, [view, windowSecs, endMs, rangeFrom, rangeTo, selectedTtl]);

  const refreshStrip = useCallback(async () => {
    try {
      const tid = view.kind === 'trace' ? view.targetId : null;
      const st = await nettraceApi.historyStrip(tid, historyDays, endMs);
      setStrip(st);
    } catch {
      // Keep previous strip on transient error
    }
  }, [view, historyDays, endMs]);

  const refreshCompare = useCallback(async () => {
    if (view.kind !== 'trace' || compareMode === 'off') {
      setCompare(null);
      return;
    }
    try {
      const toB = endMs ?? Date.now();
      const winMs = windowSecs * 1000;
      const fromB = toB - winMs;
      const offsetMs = compareMode === '7d' ? 7 * 86_400_000 : 86_400_000;
      const res = await nettraceApi.compare(
        view.targetId,
        fromB - offsetMs,
        toB - offsetMs,
        fromB,
        toB,
      );
      setCompare(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, [view, compareMode, windowSecs, endMs]);

  // Initial & reactive fetch
  useEffect(() => {
    if (!active) return;
    void refreshData();
  }, [active, refreshData]);

  // Handle 1-click remote IP/host drill-down from Process Swarm
  const lastConsumedNonceRef = useRef<number | null>(null);
  useEffect(() => {
    if (!active || !pendingHostRequest) return;
    if (lastConsumedNonceRef.current === pendingHostRequest.nonce) return;
    const host = pendingHostRequest.host.trim();
    if (!host) return;
    lastConsumedNonceRef.current = pendingHostRequest.nonce;
    onPendingHostConsumed?.();

    void (async () => {
      setBusy(true);
      setError('');
      try {
        await nettraceApi.addTarget(host, 2000).catch(() => {
          // Target may already exist; still refresh & navigate to it
        });
        const ov = await nettraceApi.overview(
          windowSecs,
          null,
          null,
          null,
          120,
        );
        setOverview(ov);
        const match = ov.rows.find(
          (r) =>
            r.kind === 'target' &&
            (r.host.toLowerCase() === host.toLowerCase() || r.dst === host),
        );
        if (match) {
          setEndMs(null);
          setSelectedRange(null);
          setView({ kind: 'trace', targetId: match.targetId });
        }
        setNotice(`已从进程星图接入追踪目标：${host}`);
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setBusy(false);
      }
    })();
  }, [active, onPendingHostConsumed, pendingHostRequest, windowSecs]);

  useEffect(() => {
    if (!active) return;
    void refreshStrip();
  }, [active, refreshStrip]);

  useEffect(() => {
    if (!active) return;
    void refreshCompare();
  }, [active, refreshCompare]);

  // Live 1.5s polling while active and in live mode
  useEffect(() => {
    if (!active || endMs != null) return;
    const timer = window.setInterval(() => {
      void refreshData();
    }, 1500);
    return () => window.clearInterval(timer);
  }, [active, endMs, refreshData]);

  // Periodic 15s history strip refresh
  useEffect(() => {
    if (!active || endMs != null) return;
    const timer = window.setInterval(() => {
      void refreshStrip();
    }, 15_000);
    return () => window.clearInterval(timer);
  }, [active, endMs, refreshStrip]);

  // Publish summary context for Seamind's Local AI drawer
  useEffect(() => {
    if (!onContextChange || !overview) return;
    onContextChange({
      mode: overview.mode,
      activeHost: view.kind === 'trace' ? trace?.host : undefined,
      targetCount: overview.targetCount,
      findings:
        view.kind === 'trace' && trace ? trace.findings : overview.findings,
      activeAlerts: overview.alerts.filter((a) => a.active).length,
    });
  }, [onContextChange, overview, trace, view]);

  // Keyboard shortcuts: Ctrl+N focus host input, Escape close modal / go back
  useEffect(() => {
    if (!active) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'n') {
        if (view.kind === 'summary') {
          e.preventDefault();
          hostInputRef.current?.focus();
        }
      } else if (e.key === 'Escape') {
        if (showSettings) setShowSettings(false);
        else if (reportModal) setReportModal(null);
        else if (view.kind === 'trace') {
          setView({ kind: 'summary' });
          setCompareMode('off');
          setSelectedRange(null);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [active, view, showSettings, reportModal]);

  const runAction = async (fn: () => Promise<void>, successMsg?: string) => {
    setBusy(true);
    setError('');
    try {
      await fn();
      if (successMsg) setNotice(successMsg);
      await refreshData();
      await refreshStrip();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleAddTarget = (host: string, intervalMs: number) =>
    void runAction(async () => {
      await nettraceApi.addTarget(host, intervalMs);
    }, `已添加追踪目标：${host}`);

  const handleRemoveTarget = (targetId: number) =>
    void runAction(async () => {
      await nettraceApi.removeTarget(targetId);
      if (view.kind === 'trace' && view.targetId === targetId) {
        setView({ kind: 'summary' });
      }
    }, '已移除监控目标');

  const handleTogglePaused = (targetId: number, paused: boolean) =>
    void runAction(async () => {
      await nettraceApi.setPaused(targetId, paused);
    });

  const handleChangeInterval = (targetId: number, intervalMs: number) =>
    void runAction(async () => {
      await nettraceApi.setInterval(targetId, intervalMs);
    });

  const handleTogglePin = (targetId: number, ttl: number) =>
    void runAction(async () => {
      const pinned = await nettraceApi.togglePin(targetId, ttl);
      setNotice(
        pinned ? `已置顶第 ${ttl} 跳到总览面板` : `已取消置顶第 ${ttl} 跳`,
      );
    });

  const handleReorderRows = (rowKeys: string[]) =>
    void runAction(async () => {
      await nettraceApi.reorderRows(rowKeys);
    });

  const handleSwitchMode = (mode: NetTraceMode) => {
    if (!overview || overview.mode === mode) return;
    void runAction(
      async () => {
        await nettraceApi.updateSettings({ ...overview.settings, mode });
        setView({ kind: 'summary' });
        setSelectedRange(null);
        setEndMs(null);
        setCompareMode('off');
      },
      mode === 'sim'
        ? '已切换至离线模拟演练模式'
        : '已切换至真实 ICMP 网络探测模式',
    );
  };

  const handleSeedSimDemo = () =>
    void runAction(async () => {
      const ov = await nettraceApi.seedSimDemo();
      setOverview(ov);
      setView({ kind: 'summary' });
      setEndMs(null);
      setSelectedRange(null);
    }, '已载入 5 组典型故障路由与 12 分钟演练数据');

  const handleSaveSettings = (next: NetTraceSettings) =>
    void runAction(async () => {
      await nettraceApi.updateSettings(next);
    }, '网络追踪设置已保存');

  const handleSetHome = (lat: number | null, lon: number | null) =>
    void runAction(
      async () => {
        await nettraceApi.setHome(lat, lon);
      },
      lat != null ? '已更新手动探测起点坐标' : '已重置为自动识别探测起点',
    );

  const handleClearHistory = () =>
    void runAction(async () => {
      await nettraceApi.clearHistory();
    }, '已清空历史探测记录并压缩数据库');

  const handleAckAlerts = () =>
    void runAction(async () => {
      await nettraceApi.ackAlerts();
    });

  const handleSaveRedactedPng = (dataUrl: string, host: string) => {
    void runAction(async () => {
      const safe = host.replace(/[^a-zA-Z0-9.-]/g, '_');
      let savePath: string | null = null;
      try {
        const picked = await save({
          title: '保存隐私脱敏路由地图 PNG',
          defaultPath: `nettrace-map-${safe}.png`,
          filters: [{ name: 'PNG 图片', extensions: ['png'] }],
        });
        if (typeof picked === 'string' && picked) savePath = picked;
        else return; // user cancelled save dialog
      } catch {
        // Fallback to default app data directory if dialog unavailable
      }
      const saved = await nettraceApi.savePng(
        `nettrace-map-${safe}.png`,
        dataUrl,
        savePath,
      );
      setNotice(`已导出隐私脱敏路由地图：${saved}`);
    });
  };

  const handleExportReport = (
    targetId: number,
    format: 'html' | 'csv' | 'json',
    includeMap: boolean,
  ) => {
    void runAction(async () => {
      const row = overview?.rows.find(
        (r) => r.kind === 'target' && r.targetId === targetId,
      );
      const safe = (row?.host ?? `target-${targetId}`).replace(
        /[^a-zA-Z0-9.-]/g,
        '_',
      );
      let savePath: string | null = null;
      try {
        const picked = await save({
          title: '导出 ISP 网络路径诊断报告',
          defaultPath: `nettrace-${safe}.${format}`,
          filters: [{ name: format.toUpperCase(), extensions: [format] }],
        });
        if (typeof picked === 'string' && picked) savePath = picked;
        else return;
      } catch {
        // Fallback to default app data directory
      }
      const res = await nettraceApi.exportReport(
        targetId,
        windowSecs,
        format,
        endMs,
        rangeFrom,
        rangeTo,
        savePath,
        includeMap ? (reportModal?.mapPng ?? null) : null,
      );
      setNotice(
        `已导出 ${res.format.toUpperCase()} 报告（${res.byteLen} 字节）：${res.filePath ?? ''}`,
      );
    });
  };

  return (
    <div className="nt-root">
      {(error || notice) && (
        <div
          className={`nt-toast${error ? ' is-error' : ''}`}
          role={error ? 'alert' : 'status'}
        >
          <span>{error || notice}</span>
          <button
            type="button"
            onClick={() => {
              setError('');
              setNotice('');
            }}
            aria-label="关闭提示"
          >
            ×
          </button>
        </div>
      )}

      {view.kind === 'summary' ? (
        <NetTraceSummaryView
          snapshot={overview}
          strip={strip}
          windowSecs={windowSecs}
          onChangeWindow={setWindowSecs}
          endMs={endMs}
          onSeekEndMs={setEndMs}
          historyDays={historyDays}
          onChangeHistoryDays={setHistoryDays}
          selectedRange={selectedRange}
          onSelectRange={setSelectedRange}
          busy={busy}
          hostInputRef={hostInputRef}
          onAddTarget={handleAddTarget}
          onRemoveTarget={handleRemoveTarget}
          onTogglePaused={handleTogglePaused}
          onUnpinHop={handleTogglePin}
          onReorderRows={handleReorderRows}
          onOpenTrace={(targetId, ttl) => {
            setView({ kind: 'trace', targetId });
            setSelectedTtl(ttl ?? null);
            setCompareMode('off');
          }}
          onSwitchMode={handleSwitchMode}
          onSeedSimDemo={handleSeedSimDemo}
          onAckAlerts={handleAckAlerts}
          onOpenSettings={() => setShowSettings(true)}
          onOpenReport={(targetId) =>
            setReportModal({ targetId: targetId ?? null, mapPng: null })
          }
        />
      ) : (
        <NetTraceDetailView
          trace={trace}
          strip={strip}
          compare={compare}
          compareMode={compareMode}
          onChangeCompareMode={setCompareMode}
          warnMs={overview?.settings.warnMs ?? 100}
          badMs={overview?.settings.badMs ?? 200}
          windowSecs={windowSecs}
          onChangeWindow={setWindowSecs}
          endMs={endMs}
          onSeekEndMs={setEndMs}
          historyDays={historyDays}
          onChangeHistoryDays={setHistoryDays}
          selectedRange={selectedRange}
          onSelectRange={setSelectedRange}
          selectedTtl={selectedTtl}
          onSelectTtl={setSelectedTtl}
          onBack={() => {
            setView({ kind: 'summary' });
            setCompareMode('off');
            setSelectedRange(null);
          }}
          onTogglePaused={handleTogglePaused}
          onChangeInterval={handleChangeInterval}
          onTogglePin={handleTogglePin}
          onSetHome={handleSetHome}
          onSaveRedactedPng={handleSaveRedactedPng}
          onOpenReport={(targetId, mapPng) =>
            setReportModal({ targetId, mapPng: mapPng ?? null })
          }
        />
      )}

      {showSettings && overview && (
        <NetTraceSettingsModal
          settings={overview.settings}
          dbBytes={overview.dbBytes}
          onSave={handleSaveSettings}
          onClearHistory={handleClearHistory}
          onClose={() => setShowSettings(false)}
        />
      )}

      {reportModal && overview && (
        <NetTraceReportModal
          targets={overview.rows}
          initialTargetId={reportModal.targetId}
          hasMapPng={Boolean(reportModal.mapPng)}
          onExport={handleExportReport}
          onClose={() => setReportModal(null)}
        />
      )}
    </div>
  );
}
