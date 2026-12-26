import { useCallback, useEffect, useMemo, useState } from 'react';
import { isTauri } from '@tauri-apps/api/core';
import { open as openFileDialog } from '@tauri-apps/plugin-dialog';
import {
  developmentApi,
  type DevelopmentRun,
} from '../../development/development-api';
import { publishDevelopmentContext } from '../../development/development-context';
import {
  formatRunDate,
  RUN_STATUS,
  TRACE_TOOL_LABEL,
  TraceComparePanel,
  TraceRunPanel,
} from '../../development/TraceRunPanel';
import '../../development/development-workspace.css';
import '../../development/notebook-run.css';
import { ideApi } from './ide-api';
import { IdeCloseGlyph, IdeRefreshIcon } from './IdeFileIcons';
import {
  appendIdeCodeRunRecord,
  appendIdeStaticCheckRecord,
  clearIdeTestRecords,
  compareIdeCodeRuns,
  deleteIdeTestRecord,
  formatTestDuration,
  formatTestStatusZh,
  IDE_TEST_LANGUAGES,
  IDE_TEST_RECORDS_CHANGED_EVENT,
  ideTestLanguageBadge,
  isTestableIdeLanguage,
  loadIdeTestRecords,
} from './ide-testing-model';
import type {
  IdeCodeRunResult,
  IdeStaticCheckResult,
  IdeTestingRecord,
  IdeToolchainStatus,
} from './ide-testing-types';
import './ide-testing.css';

export interface IdeTestingWorkspaceProps {
  active: boolean;
  projectRoot: string;
  activeFilePath: string | null;
  activeFileLanguage: string | null;
  onSaveActiveFile?: () => Promise<void>;
  onOpenFileAtLine: (
    relativePath: string,
    line?: number,
    column?: number,
  ) => void;
  onFlashNotice: (msg: string) => void;
  onClose: () => void;
}

type TestingMainTab = 'runs' | 'static' | 'dynamic' | 'compare';
type SidebarFilter = 'all' | 'run' | 'static' | 'dynamic' | 'dev';
type CompareMode = 'code' | 'dev';

type UnifiedSidebarEntry =
  | {
      source: 'ide';
      id: string;
      timestamp: number;
      record: IdeTestingRecord;
    }
  | {
      source: 'dev';
      id: string;
      timestamp: number;
      run: DevelopmentRun;
    };

function buildDurationSparkPath(values: readonly number[], w = 180, h = 34) {
  if (values.length < 2) return '';
  const maxVal = Math.max(1, ...values);
  const minVal = Math.min(...values);
  const span = Math.max(0.01, maxVal - minVal);
  return values
    .map((v, i) => {
      const x = (i / (values.length - 1)) * w;
      const y = h - 4 - ((v - minVal) / span) * (h - 8);
      return `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
}

export function IdeTestingWorkspace({
  active,
  projectRoot,
  activeFilePath,
  activeFileLanguage,
  onSaveActiveFile,
  onOpenFileAtLine,
  onFlashNotice,
  onClose,
}: IdeTestingWorkspaceProps) {
  const [mainTab, setMainTab] = useState<TestingMainTab>('runs');
  const [sidebarFilter, setSidebarFilter] = useState<SidebarFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');

  const [ideRecords, setIdeRecords] = useState<IdeTestingRecord[]>(() =>
    loadIdeTestRecords(),
  );
  const [devRuns, setDevRuns] = useState<DevelopmentRun[]>([]);
  const [toolchains, setToolchains] = useState<IdeToolchainStatus[]>([]);

  const [selectedEntryKey, setSelectedEntryKey] = useState<string | null>(null);
  const [selectedLangOverride, setSelectedLangOverride] = useState<string>('');
  const [staticScope, setStaticScope] = useState<'file' | 'project'>('file');
  const [dynamicMode, setDynamicMode] = useState<'run' | 'test'>('test');
  const [argsInput, setArgsInput] = useState('');
  const [stdinInput, setStdinInput] = useState('');
  const [busyAction, setBusyAction] = useState<
    'static' | 'run' | 'test' | 'import' | null
  >(null);

  // Baseline comparison state (for both IDE code runs and migrated DevelopmentRuns)
  const [compareMode, setCompareMode] = useState<CompareMode>('code');
  const [codeBaselineId, setCodeBaselineId] = useState('');
  const [codeTargetId, setCodeTargetId] = useState('');
  const [devBaselineId, setDevBaselineId] = useState('');
  const [devTargetId, setDevTargetId] = useState('');

  const effectiveLang = useMemo(() => {
    if (selectedLangOverride) return selectedLangOverride;
    if (isTestableIdeLanguage(activeFileLanguage)) {
      return activeFileLanguage === 'c' ? 'cpp' : activeFileLanguage;
    }
    return 'python';
  }, [activeFileLanguage, selectedLangOverride]);

  const refreshDevRuns = useCallback(async () => {
    if (!isTauri()) return;
    try {
      const list = await developmentApi.listRuns();
      setDevRuns(list);
    } catch {
      // ignore
    }
  }, []);

  const refreshToolchains = useCallback(async () => {
    if (!isTauri()) return;
    try {
      const list = await ideApi.testDetectToolchains(projectRoot || null);
      setToolchains(list);
    } catch {
      // ignore
    }
  }, [projectRoot]);

  useEffect(() => {
    const onChanged = () => setIdeRecords(loadIdeTestRecords());
    window.addEventListener(IDE_TEST_RECORDS_CHANGED_EVENT, onChanged);
    return () =>
      window.removeEventListener(IDE_TEST_RECORDS_CHANGED_EVENT, onChanged);
  }, []);

  useEffect(() => {
    if (!active) return;
    setIdeRecords(loadIdeTestRecords());
    void refreshDevRuns();
    void refreshToolchains();
  }, [active, refreshDevRuns, refreshToolchains]);

  // Reset manual language override when user opens a different testable file
  useEffect(() => {
    if (isTestableIdeLanguage(activeFileLanguage)) {
      setSelectedLangOverride('');
    }
  }, [activeFileLanguage, activeFilePath]);

  const unifiedEntries = useMemo<UnifiedSidebarEntry[]>(() => {
    const list: UnifiedSidebarEntry[] = [
      ...ideRecords.map((record) => ({
        source: 'ide' as const,
        id: `ide:${record.id}`,
        timestamp: record.result.timestamp,
        record,
      })),
      ...devRuns.map((run) => ({
        source: 'dev' as const,
        id: `dev:${run.id}`,
        timestamp: run.startedAt,
        run,
      })),
    ];
    list.sort((a, b) => b.timestamp - a.timestamp);
    return list;
  }, [devRuns, ideRecords]);

  const filteredEntries = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return unifiedEntries.filter((entry) => {
      if (sidebarFilter === 'dev' && entry.source !== 'dev') return false;
      if (sidebarFilter === 'static') {
        if (entry.source !== 'ide' || entry.record.kind !== 'static-check') {
          return false;
        }
      }
      if (sidebarFilter === 'dynamic') {
        if (
          entry.source !== 'ide' ||
          entry.record.kind !== 'code-run' ||
          entry.record.result.mode !== 'test'
        ) {
          return false;
        }
      }
      if (sidebarFilter === 'run') {
        if (
          entry.source !== 'ide' ||
          entry.record.kind !== 'code-run' ||
          entry.record.result.mode !== 'run'
        ) {
          return false;
        }
      }
      if (!q) return true;
      if (entry.source === 'dev') {
        return (
          entry.run.title.toLowerCase().includes(q) ||
          entry.run.tool.toLowerCase().includes(q)
        );
      }
      const r = entry.record;
      if (r.kind === 'code-run') {
        return (
          r.result.title.toLowerCase().includes(q) ||
          r.result.language.toLowerCase().includes(q) ||
          r.result.tool.toLowerCase().includes(q)
        );
      }
      return (
        r.result.target.toLowerCase().includes(q) ||
        r.result.language.toLowerCase().includes(q) ||
        r.result.tool.toLowerCase().includes(q)
      );
    });
  }, [searchQuery, sidebarFilter, unifiedEntries]);

  const activeEntry = useMemo(() => {
    if (selectedEntryKey) {
      const exact = unifiedEntries.find((e) => e.id === selectedEntryKey);
      if (exact) return exact;
    }
    return filteredEntries[0] ?? unifiedEntries[0] ?? null;
  }, [filteredEntries, selectedEntryKey, unifiedEntries]);

  // Publish active DevRun context for Seamind Agent / local AI continuity
  useEffect(() => {
    if (!active) return;
    if (activeEntry?.source === 'dev') {
      publishDevelopmentContext({
        section: mainTab === 'compare' ? 'compare' : 'runs',
        root: projectRoot,
        runId: activeEntry.run.id,
        baselineId: devBaselineId || undefined,
        targetId: devTargetId || undefined,
      });
    }
  }, [active, activeEntry, devBaselineId, devTargetId, mainTab, projectRoot]);

  const codeRunRecords = useMemo(
    () =>
      ideRecords
        .filter(
          (r): r is Extract<IdeTestingRecord, { kind: 'code-run' }> =>
            r.kind === 'code-run',
        )
        .map((r) => r.result),
    [ideRecords],
  );

  const latestStaticCheck = useMemo<IdeStaticCheckResult | null>(() => {
    if (
      activeEntry?.source === 'ide' &&
      activeEntry.record.kind === 'static-check'
    ) {
      return activeEntry.record.result;
    }
    const found = ideRecords.find(
      (r): r is Extract<IdeTestingRecord, { kind: 'static-check' }> =>
        r.kind === 'static-check',
    );
    return found?.result ?? null;
  }, [activeEntry, ideRecords]);

  const latestCodeRun = useMemo<IdeCodeRunResult | null>(() => {
    if (
      activeEntry?.source === 'ide' &&
      activeEntry.record.kind === 'code-run'
    ) {
      return activeEntry.record.result;
    }
    return codeRunRecords[0] ?? null;
  }, [activeEntry, codeRunRecords]);

  // Historical durations for the currently viewed file (for regression sparkline)
  const sameTargetHistory = useMemo(() => {
    if (!latestCodeRun) return [];
    const targetKey = latestCodeRun.targetPath || latestCodeRun.title;
    return codeRunRecords
      .filter(
        (r) =>
          (r.targetPath || r.title) === targetKey &&
          r.mode === latestCodeRun.mode,
      )
      .slice(0, 14)
      .reverse();
  }, [codeRunRecords, latestCodeRun]);

  // Auto-select sensible default baseline/target for code run comparison
  useEffect(() => {
    if (codeRunRecords.length < 2) return;
    if (
      !codeBaselineId ||
      !codeRunRecords.some((r) => r.id === codeBaselineId)
    ) {
      setCodeBaselineId(codeRunRecords[1].id);
    }
    if (!codeTargetId || !codeRunRecords.some((r) => r.id === codeTargetId)) {
      setCodeTargetId(codeRunRecords[0].id);
    }
  }, [codeBaselineId, codeRunRecords, codeTargetId]);

  const codeComparison = useMemo(() => {
    const before = codeRunRecords.find((r) => r.id === codeBaselineId);
    const after = codeRunRecords.find((r) => r.id === codeTargetId);
    if (!before || !after || before.id === after.id) return null;
    return {
      before,
      after,
      delta: compareIdeCodeRuns(before, after),
    };
  }, [codeBaselineId, codeRunRecords, codeTargetId]);

  const handleUseDevBaseline = useCallback(
    (id: string) => {
      const first = devRuns.find((r) => r.id === id);
      const existingTarget = devRuns.find((r) => r.id === devTargetId);
      setDevBaselineId(id);
      if (
        !existingTarget ||
        existingTarget.id === id ||
        (first && existingTarget.tool !== first.tool)
      ) {
        const peer = devRuns.find(
          (r) =>
            r.id !== id && r.hasReport && (!first || r.tool === first.tool),
        );
        setDevTargetId(peer?.id ?? '');
      }
      setCompareMode('dev');
      setMainTab('compare');
    },
    [devRuns, devTargetId],
  );

  const handleUseCodeBaseline = useCallback(
    (run: IdeCodeRunResult) => {
      setCodeBaselineId(run.id);
      const peer = codeRunRecords.find(
        (r) =>
          r.id !== run.id &&
          (r.targetPath === run.targetPath || r.language === run.language),
      );
      setCodeTargetId(
        peer?.id ?? codeRunRecords.find((r) => r.id !== run.id)?.id ?? '',
      );
      setCompareMode('code');
      setMainTab('compare');
    },
    [codeRunRecords],
  );

  const handleRunStatic = async () => {
    if (!projectRoot || !isTauri()) {
      onFlashNotice('请先在编辑器中打开一个本地工程目录');
      return;
    }
    setBusyAction('static');
    try {
      if (onSaveActiveFile) await onSaveActiveFile();
      const lang =
        activeFileLanguage === 'c' && !selectedLangOverride
          ? 'c'
          : effectiveLang;
      const res = await ideApi.runStaticCheck({
        root: projectRoot,
        relativePath: staticScope === 'file' ? activeFilePath : null,
        language: lang,
        scope: staticScope,
      });
      appendIdeStaticCheckRecord(projectRoot, res);
      setIdeRecords(loadIdeTestRecords());
      setSelectedEntryKey(`ide:${res.id}`);
      setMainTab('static');
      onFlashNotice(
        res.passed
          ? `静态测试通过 (${res.tool} · ${formatTestDuration(res.durationMs)})`
          : `静态测试发现 ${res.errorCount} 错误 · ${res.warningCount} 警告`,
      );
    } catch (err) {
      onFlashNotice(err instanceof Error ? err.message : '静态测试执行失败');
    } finally {
      setBusyAction(null);
    }
  };

  const handleRunCodeOrDynamic = async (mode: 'run' | 'test') => {
    if (!projectRoot || !isTauri()) {
      onFlashNotice('请先在编辑器中打开一个本地工程目录');
      return;
    }
    setBusyAction(mode);
    try {
      if (onSaveActiveFile) await onSaveActiveFile();
      const lang =
        activeFileLanguage === 'c' && !selectedLangOverride
          ? 'c'
          : effectiveLang;
      const parsedArgs = argsInput
        .trim()
        .split(/\s+/)
        .filter((s) => s.length > 0);
      const res = await ideApi.runCodeOrTest({
        root: projectRoot,
        relativePath: activeFilePath,
        language: lang,
        mode,
        args: parsedArgs,
        stdinText: stdinInput.length > 0 ? stdinInput : null,
      });
      appendIdeCodeRunRecord(projectRoot, res);
      setIdeRecords(loadIdeTestRecords());
      setSelectedEntryKey(`ide:${res.id}`);
      setMainTab(mode === 'test' ? 'dynamic' : 'runs');
      onFlashNotice(
        res.status === 'passed'
          ? `${mode === 'test' ? '动态测试' : '运行'}完成 · ${formatTestDuration(res.totalMs)}`
          : `${mode === 'test' ? '动态测试' : '运行'}${formatTestStatusZh(res.status)} · ${formatTestDuration(res.totalMs)}`,
      );
    } catch (err) {
      onFlashNotice(err instanceof Error ? err.message : '执行失败');
    } finally {
      setBusyAction(null);
    }
  };

  const handleImportDevReport = async () => {
    if (!isTauri()) return;
    try {
      const picked = await openFileDialog({
        title: '导入性能或追踪报告 (JSON / VizTracer / AppMap / Jaeger / OTLP)',
        multiple: false,
        filters: [{ name: 'Trace / Report JSON', extensions: ['json'] }],
      });
      if (typeof picked !== 'string' || !picked) return;
      setBusyAction('import');
      const imported = await developmentApi.importReport(picked);
      setDevRuns((prev) => [
        imported,
        ...prev.filter((r) => r.id !== imported.id),
      ]);
      setSelectedEntryKey(`dev:${imported.id}`);
      setMainTab('runs');
      onFlashNotice(`已导入运行报告「${imported.title}」`);
    } catch (err) {
      onFlashNotice(err instanceof Error ? err.message : '导入报告失败');
    } finally {
      setBusyAction(null);
    }
  };

  const renderCodeRunDetail = (run: IdeCodeRunResult) => {
    const compilePct =
      run.compileMs !== null && run.totalMs > 0
        ? Math.max(4, Math.min(96, (run.compileMs / run.totalMs) * 100))
        : 0;
    const runPct = run.compileMs !== null ? Math.max(4, 100 - compilePct) : 100;
    const sparkPath = buildDurationSparkPath(
      sameTargetHistory.map((h) => h.totalMs),
    );

    return (
      <div className="itest-detail-stack">
        <div className="itest-detail-head">
          <div className="itest-detail-identity">
            <div className="itest-detail-title-row">
              <span className={`itest-lang-tag is-${run.language}`}>
                {ideTestLanguageBadge(run.language)}
              </span>
              <h2>{run.title}</h2>
              <span className={`itest-status-pill is-${run.status}`}>
                {formatTestStatusZh(run.status)}
              </span>
            </div>
            <div className="itest-detail-sub">
              <span>{run.mode === 'test' ? '动态测试' : '代码计时运行'}</span>
              <span>·</span>
              <span>{run.tool}</span>
              <span>·</span>
              <span>{formatRunDate(run.timestamp)}</span>
              {run.exitCode !== null && (
                <>
                  <span>·</span>
                  <span>退出码 {run.exitCode}</span>
                </>
              )}
            </div>
          </div>

          <div className="itest-detail-head-actions">
            {run.targetPath && (
              <button
                type="button"
                className="itest-ghost-btn"
                onClick={() => onOpenFileAtLine(run.targetPath!)}
              >
                打开源文件
              </button>
            )}
            <button
              type="button"
              className="itest-ghost-btn"
              onClick={() => handleUseCodeBaseline(run)}
            >
              设为对比基准
            </button>
          </div>
        </div>

        {/* 4-Column Editorial KPI Ruler (aligned with migrated Run Panel aesthetic) */}
        <div className="itest-kpi-ruler">
          <div className="itest-kpi-cell">
            <span className="itest-kpi-label">总耗时</span>
            <strong className="itest-kpi-num">
              {formatTestDuration(run.totalMs)}
            </strong>
          </div>
          <div className="itest-kpi-cell">
            <span className="itest-kpi-label">编译 / 准备阶段</span>
            <strong className="itest-kpi-num">
              {run.compileMs !== null
                ? formatTestDuration(run.compileMs)
                : '直接执行'}
            </strong>
          </div>
          <div className="itest-kpi-cell">
            <span className="itest-kpi-label">执行 / 测试阶段</span>
            <strong className="itest-kpi-num">
              {formatTestDuration(run.runMs)}
            </strong>
          </div>
          <div className="itest-kpi-cell">
            <span className="itest-kpi-label">
              {run.cases.length > 0 ? '用例统计' : '执行状态'}
            </span>
            <strong className={`itest-kpi-num is-${run.status}`}>
              {run.cases.length > 0
                ? `${run.passedCount} 通过 / ${run.failedCount} 失败`
                : formatTestStatusZh(run.status)}
            </strong>
          </div>
        </div>

        {/* Stage Waterfall Bar */}
        <div className="itest-waterfall-block">
          <div className="itest-waterfall-bar" aria-label="阶段耗时占比">
            {run.compileMs !== null && (
              <span
                className="itest-wf-compile"
                style={{ width: `${compilePct}%` }}
                title={`编译耗时 ${formatTestDuration(run.compileMs)}`}
              />
            )}
            <span
              className={`itest-wf-run is-${run.status}`}
              style={{ width: `${runPct}%` }}
              title={`执行耗时 ${formatTestDuration(run.runMs)}`}
            />
          </div>
          <div className="itest-waterfall-legend">
            {run.compileMs !== null && (
              <span>
                <i className="is-compile" />
                编译 {formatTestDuration(run.compileMs)}
              </span>
            )}
            <span>
              <i className="is-run" />
              运行 {formatTestDuration(run.runMs)}
            </span>
            <code className="itest-cmd-inline" title={run.command}>
              $ {run.command}
            </code>
          </div>
        </div>

        {/* Historical Duration Trend for the Same Target */}
        {sameTargetHistory.length >= 2 && (
          <div className="itest-trend-row">
            <div className="itest-trend-meta">
              <span>
                近期同文件耗时走势（最近 {sameTargetHistory.length} 次）
              </span>
              <em>
                最快{' '}
                {formatTestDuration(
                  Math.min(...sameTargetHistory.map((h) => h.totalMs)),
                )}{' '}
                · 最慢{' '}
                {formatTestDuration(
                  Math.max(...sameTargetHistory.map((h) => h.totalMs)),
                )}
              </em>
            </div>
            <svg
              className="itest-trend-svg"
              viewBox="0 0 180 34"
              width="180"
              height="34"
              aria-hidden="true"
            >
              <path
                d={sparkPath}
                fill="none"
                stroke="currentColor"
                strokeWidth="1.6"
                strokeLinejoin="round"
                strokeLinecap="round"
              />
            </svg>
          </div>
        )}

        {/* Dynamic Test Cases Breakdown */}
        {run.cases.length > 0 && (
          <div className="itest-section">
            <div className="itest-section-head">
              <strong>测试用例明细 ({run.cases.length})</strong>
              <span>
                通过 {run.passedCount} · 失败 {run.failedCount} · 跳过{' '}
                {run.skippedCount}
              </span>
            </div>
            <div className="itest-cases-list">
              {run.cases.map((tc, idx) => (
                <div
                  key={`${tc.name}-${idx}`}
                  className={`itest-case-row is-${tc.status}`}
                >
                  <span className={`itest-case-dot is-${tc.status}`} />
                  <span className="itest-case-name">{tc.name}</span>
                  {tc.message && (
                    <span className="itest-case-msg">{tc.message}</span>
                  )}
                  <span className="itest-case-dur">
                    {tc.durationMs !== null
                      ? formatTestDuration(tc.durationMs)
                      : formatTestStatusZh(tc.status)}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Stdout / Stderr */}
        <div className="itest-section">
          <div className="itest-section-head">
            <strong>标准输出与错误日志</strong>
          </div>
          {run.stdout.trim() ? (
            <pre className="itest-log-pre">{run.stdout}</pre>
          ) : (
            <div className="itest-muted-line">（无标准输出）</div>
          )}
          {run.stderr.trim() && (
            <pre className="itest-log-pre is-err">{run.stderr}</pre>
          )}
        </div>
      </div>
    );
  };

  const renderStaticResultDetail = (res: IdeStaticCheckResult) => (
    <div className="itest-detail-stack">
      <div className="itest-detail-head">
        <div className="itest-detail-identity">
          <div className="itest-detail-title-row">
            <span className={`itest-lang-tag is-${res.language}`}>
              {ideTestLanguageBadge(res.language)}
            </span>
            <h2>{res.target}</h2>
            <span
              className={`itest-status-pill ${res.passed ? 'is-passed' : 'is-failed'}`}
            >
              {res.passed ? '通过' : '发现问题'}
            </span>
          </div>
          <div className="itest-detail-sub">
            <span>
              静态分析 ({res.scope === 'project' ? '整个工程' : '单文件'})
            </span>
            <span>·</span>
            <span>{res.tool}</span>
            <span>·</span>
            <span>{formatRunDate(res.timestamp)}</span>
          </div>
        </div>
      </div>

      <div className="itest-kpi-ruler">
        <div className="itest-kpi-cell">
          <span className="itest-kpi-label">扫描耗时</span>
          <strong className="itest-kpi-num">
            {formatTestDuration(res.durationMs)}
          </strong>
        </div>
        <div className="itest-kpi-cell">
          <span className="itest-kpi-label">静态工具</span>
          <strong className="itest-kpi-num">{res.tool}</strong>
        </div>
        <div className="itest-kpi-cell">
          <span className="itest-kpi-label">错误 (Error)</span>
          <strong
            className={`itest-kpi-num${res.errorCount > 0 ? ' is-failed' : ''}`}
          >
            {res.errorCount}
          </strong>
        </div>
        <div className="itest-kpi-cell">
          <span className="itest-kpi-label">警告 (Warning)</span>
          <strong className="itest-kpi-num">{res.warningCount}</strong>
        </div>
      </div>

      <code className="itest-cmd-block">$ {res.command}</code>

      <div className="itest-section">
        <div className="itest-section-head">
          <strong>静态诊断条目 ({res.diagnostics.length})</strong>
          <span>点击任意条目跳转至对应代码行</span>
        </div>
        {res.diagnostics.length === 0 ? (
          <div className="itest-muted-line">
            {res.passed
              ? '静态检查全部通过，未发现语法或规则问题。'
              : '工具返回非零状态，请查看下方原始输出。'}
          </div>
        ) : (
          <div className="itest-diag-list">
            {res.diagnostics.map((d, idx) => (
              <button
                key={`${d.file}-${d.line}-${d.column}-${idx}`}
                type="button"
                className={`itest-diag-row is-${d.severity}`}
                onClick={() => onOpenFileAtLine(d.file, d.line, d.column)}
              >
                <span className={`itest-diag-sev is-${d.severity}`}>
                  {d.severity === 'error'
                    ? 'ERR'
                    : d.severity === 'warning'
                      ? 'WARN'
                      : 'INFO'}
                </span>
                <span className="itest-diag-msg">{d.message}</span>
                {d.code && <code className="itest-diag-code">{d.code}</code>}
                <span className="itest-diag-loc">
                  {d.file}:{d.line}:{d.column}
                </span>
              </button>
            ))}
          </div>
        )}
      </div>

      {res.rawOutput.trim() && (
        <div className="itest-section">
          <div className="itest-section-head">
            <strong>工具原始输出</strong>
          </div>
          <pre className="itest-log-pre">{res.rawOutput}</pre>
        </div>
      )}
    </div>
  );

  return (
    <section
      className="itest-workspace"
      aria-label="编辑器测试、静态检查与运行耗时分析工作台"
    >
      {/* Left Unified Run & Test Timeline Rail */}
      <aside className="itest-sidebar" aria-label="运行与测试历史记录">
        <div className="itest-sidebar-head">
          <strong>运行与测试 ({unifiedEntries.length})</strong>
          <div className="itest-sidebar-head-btns">
            <button
              type="button"
              className="itest-icon-btn"
              title="导入外部性能报告 (VizTracer / AppMap / Jaeger / OTLP)"
              disabled={busyAction !== null}
              onClick={() => void handleImportDevReport()}
            >
              导入
            </button>
            <button
              type="button"
              className="itest-icon-btn"
              title="刷新历史与工具链状态"
              onClick={() => {
                setIdeRecords(loadIdeTestRecords());
                void refreshDevRuns();
                void refreshToolchains();
              }}
            >
              <IdeRefreshIcon />
            </button>
          </div>
        </div>

        <div className="itest-sidebar-filters">
          {(
            [
              ['all', '全部'],
              ['run', '运行'],
              ['static', '静态'],
              ['dynamic', '动态'],
              ['dev', '性能'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              className={`itest-filter-tab${sidebarFilter === id ? ' is-active' : ''}`}
              onClick={() => setSidebarFilter(id)}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="itest-search-wrap">
          <input
            type="search"
            className="itest-search-input"
            placeholder="筛选文件名、语言或工具…"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
          />
        </div>

        <div className="itest-history-scroll">
          {filteredEntries.length === 0 ? (
            <div className="itest-empty-rail">
              暂无匹配记录。点击右上角「静态检查」「动态测试」或「运行并计时」即可自动沉淀耗时与结果。
            </div>
          ) : (
            filteredEntries.map((entry) => {
              const isSelected = activeEntry?.id === entry.id;
              if (entry.source === 'dev') {
                const r = entry.run;
                return (
                  <button
                    key={entry.id}
                    type="button"
                    className={`itest-history-item${isSelected ? ' is-active' : ''}`}
                    onClick={() => {
                      setSelectedEntryKey(entry.id);
                      if (mainTab === 'static' || mainTab === 'dynamic') {
                        setMainTab('runs');
                      }
                    }}
                  >
                    <div className="itest-hi-top">
                      <span
                        className={`itest-status-dot is-${r.status === 'success' || r.status === 'imported' ? 'passed' : 'failed'}`}
                      />
                      <strong title={r.title}>{r.title}</strong>
                      <span className="itest-hi-dur">
                        {formatTestDuration(r.durationMs)}
                      </span>
                    </div>
                    <div className="itest-hi-meta">
                      <span>{TRACE_TOOL_LABEL[r.tool]}</span>
                      <span>·</span>
                      <span>{RUN_STATUS[r.status]}</span>
                      <span>·</span>
                      <span>{formatRunDate(r.startedAt)}</span>
                    </div>
                  </button>
                );
              }

              const rec = entry.record;
              if (rec.kind === 'code-run') {
                const r = rec.result;
                return (
                  <div
                    key={entry.id}
                    className={`itest-history-item-wrap${isSelected ? ' is-active' : ''}`}
                  >
                    <button
                      type="button"
                      className="itest-history-item"
                      onClick={() => {
                        setSelectedEntryKey(entry.id);
                        setMainTab(r.mode === 'test' ? 'dynamic' : 'runs');
                      }}
                    >
                      <div className="itest-hi-top">
                        <span className={`itest-status-dot is-${r.status}`} />
                        <strong title={r.title}>{r.title}</strong>
                        <span className="itest-hi-dur">
                          {formatTestDuration(r.totalMs)}
                        </span>
                      </div>
                      <div className="itest-hi-meta">
                        <span>{ideTestLanguageBadge(r.language)}</span>
                        <span>·</span>
                        <span>
                          {r.mode === 'test' ? '动态测试' : '运行计时'}
                        </span>
                        <span>·</span>
                        <span>{formatRunDate(r.timestamp)}</span>
                      </div>
                    </button>
                    <button
                      type="button"
                      className="itest-hi-del"
                      aria-label="删除记录"
                      title="删除此条记录"
                      onClick={() => deleteIdeTestRecord(rec.id)}
                    >
                      <IdeCloseGlyph size={9} />
                    </button>
                  </div>
                );
              }

              const s = rec.result;
              return (
                <div
                  key={entry.id}
                  className={`itest-history-item-wrap${isSelected ? ' is-active' : ''}`}
                >
                  <button
                    type="button"
                    className="itest-history-item"
                    onClick={() => {
                      setSelectedEntryKey(entry.id);
                      setMainTab('static');
                    }}
                  >
                    <div className="itest-hi-top">
                      <span
                        className={`itest-status-dot ${s.passed ? 'is-passed' : 'is-failed'}`}
                      />
                      <strong title={s.target}>{s.target}</strong>
                      <span className="itest-hi-dur">
                        {formatTestDuration(s.durationMs)}
                      </span>
                    </div>
                    <div className="itest-hi-meta">
                      <span>{ideTestLanguageBadge(s.language)}</span>
                      <span>·</span>
                      <span>静态 ({s.tool})</span>
                      <span>·</span>
                      <span>{formatRunDate(s.timestamp)}</span>
                    </div>
                  </button>
                  <button
                    type="button"
                    className="itest-hi-del"
                    aria-label="删除记录"
                    title="删除此条记录"
                    onClick={() => deleteIdeTestRecord(rec.id)}
                  >
                    <IdeCloseGlyph size={9} />
                  </button>
                </div>
              );
            })
          )}
        </div>

        {/* Bottom 5-Language Toolchain Matrix Footer */}
        <div className="itest-sidebar-foot">
          <div className="itest-tc-strip" title="点击缺失工具链可复制安装命令">
            {IDE_TEST_LANGUAGES.map((langDef) => {
              const tc = toolchains.find((t) => t.language === langDef.id);
              const ok = tc?.available ?? false;
              return (
                <button
                  key={langDef.id}
                  type="button"
                  className={`itest-tc-chip${ok ? ' is-ready' : ''}${effectiveLang === langDef.id ? ' is-selected' : ''}`}
                  title={
                    ok
                      ? `${langDef.label} 就绪 · 静态: ${tc?.staticTool ?? '—'} · 动态: ${tc?.testTool ?? '—'}`
                      : `${langDef.label} 未检测到 · 点击复制安装指引：${tc?.installHint ?? ''}`
                  }
                  onClick={() => {
                    setSelectedLangOverride(langDef.id);
                    if (!ok && tc?.installHint) {
                      void navigator.clipboard
                        ?.writeText(tc.installHint)
                        .then(() =>
                          onFlashNotice(
                            `已复制 ${langDef.label} 安装指引：${tc.installHint}`,
                          ),
                        );
                    }
                  }}
                >
                  <i className={ok ? 'is-ready' : ''} />
                  <span>{langDef.shortLabel}</span>
                </button>
              );
            })}
          </div>
          {ideRecords.length > 0 && (
            <button
              type="button"
              className="itest-clear-btn"
              title="清空编辑器本地测试记录（不影响实验本性能录制）"
              onClick={() => {
                clearIdeTestRecords();
                onFlashNotice('已清空本地代码测试记录');
              }}
            >
              清空
            </button>
          )}
        </div>
      </aside>

      {/* Main Testing & Performance Stage */}
      <main className="itest-main">
        <header className="itest-masthead">
          <div className="itest-masthead-left">
            <div className="itest-tabs" role="tablist">
              {(
                [
                  ['runs', '运行记录'],
                  ['static', '静态测试'],
                  ['dynamic', '动态测试'],
                  ['compare', '行为对比'],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  aria-selected={mainTab === id}
                  className={`itest-tab${mainTab === id ? ' is-active' : ''}`}
                  onClick={() => setMainTab(id)}
                >
                  {label}
                </button>
              ))}
            </div>
            <span className="itest-sep" aria-hidden="true" />
            <div className="itest-target-meta">
              <select
                className="itest-lang-select"
                aria-label="测试目标语言"
                value={effectiveLang}
                onChange={(e) => setSelectedLangOverride(e.target.value)}
              >
                {IDE_TEST_LANGUAGES.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.label}
                  </option>
                ))}
              </select>
              <span
                className="itest-target-file"
                title={activeFilePath || projectRoot || '未打开文件'}
              >
                {activeFilePath ||
                  (projectRoot ? '整个工程目录' : '未打开工程')}
              </span>
            </div>
          </div>

          <div className="itest-masthead-actions">
            <button
              type="button"
              className="itest-ghost-btn"
              disabled={busyAction !== null || !projectRoot}
              onClick={() => void handleRunStatic()}
            >
              {busyAction === 'static' ? '检查中…' : '静态检查'}
            </button>
            <button
              type="button"
              className="itest-ghost-btn"
              disabled={busyAction !== null || !projectRoot}
              onClick={() => void handleRunCodeOrDynamic('test')}
            >
              {busyAction === 'test' ? '测试中…' : '动态测试'}
            </button>
            <button
              type="button"
              className="itest-ink-cta"
              disabled={busyAction !== null || !projectRoot}
              onClick={() => void handleRunCodeOrDynamic('run')}
            >
              {busyAction === 'run' ? '运行中…' : '▶ 运行并计时'}
            </button>
            <button type="button" className="itest-ghost-btn" onClick={onClose}>
              返回代码
            </button>
          </div>
        </header>

        <div className="itest-stage-body">
          {/* TAB 1: RUNS (Unified Code Timing Runs + Migrated Notebook / VizTracer / AppMap Runs) */}
          {mainTab === 'runs' && (
            <>
              {!activeEntry ? (
                <div className="itest-empty-stage">
                  <h3>尚无运行与性能记录</h3>
                  <p>
                    在编辑器打开任意 C++ / R / Java / Python / Rust
                    代码并点击右上角「▶
                    运行并计时」「静态检查」或「动态测试」，将自动记录每次编译与运行耗时，并支持历史趋势与基准对比。
                  </p>
                </div>
              ) : activeEntry.source === 'dev' ? (
                <div className="itest-dev-run-host dev-workbench">
                  <TraceRunPanel
                    key={activeEntry.run.id}
                    run={activeEntry.run}
                    projectRoot={projectRoot}
                    onUseAsBaseline={() =>
                      handleUseDevBaseline(activeEntry.run.id)
                    }
                  />
                </div>
              ) : activeEntry.record.kind === 'code-run' ? (
                <div className="itest-scroll-pane">
                  {renderCodeRunDetail(activeEntry.record.result)}
                </div>
              ) : (
                <div className="itest-scroll-pane">
                  {renderStaticResultDetail(activeEntry.record.result)}
                </div>
              )}
            </>
          )}

          {/* TAB 2: MULTI-LANGUAGE STATIC TESTING */}
          {mainTab === 'static' && (
            <div className="itest-scroll-pane">
              <div className="itest-control-band">
                <div className="itest-control-left">
                  <div className="itest-seg">
                    <button
                      type="button"
                      className={staticScope === 'file' ? 'is-active' : ''}
                      onClick={() => setStaticScope('file')}
                    >
                      检查当前文件
                    </button>
                    <button
                      type="button"
                      className={staticScope === 'project' ? 'is-active' : ''}
                      onClick={() => setStaticScope('project')}
                    >
                      检查整个工程
                    </button>
                  </div>
                  <span className="itest-control-hint">
                    {
                      IDE_TEST_LANGUAGES.find((l) => l.id === effectiveLang)
                        ?.staticSummary
                    }
                  </span>
                </div>
                <button
                  type="button"
                  className="itest-ink-cta"
                  disabled={busyAction !== null || !projectRoot}
                  onClick={() => void handleRunStatic()}
                >
                  {busyAction === 'static' ? '扫描中…' : '立即执行静态测试'}
                </button>
              </div>

              {/* 5-Language Static Adapter Matrix */}
              <div className="itest-matrix-row">
                {IDE_TEST_LANGUAGES.map((langDef) => {
                  const tc = toolchains.find((t) => t.language === langDef.id);
                  return (
                    <div
                      key={langDef.id}
                      className={`itest-matrix-cell${effectiveLang === langDef.id ? ' is-current' : ''}`}
                      onClick={() => setSelectedLangOverride(langDef.id)}
                    >
                      <div className="itest-matrix-head">
                        <strong>{langDef.label}</strong>
                        <span
                          className={`itest-tc-badge${tc?.available ? ' is-ready' : ''}`}
                        >
                          {tc?.available ? tc.staticTool || '就绪' : '未安装'}
                        </span>
                      </div>
                      <span>{langDef.staticSummary}</span>
                    </div>
                  );
                })}
              </div>

              {latestStaticCheck ? (
                renderStaticResultDetail(latestStaticCheck)
              ) : (
                <div className="itest-empty-inline">
                  尚未运行过静态测试。点击「立即执行静态测试」开始分析 C++ / R /
                  Java / Python / Rust 语法与静态规则。
                </div>
              )}
            </div>
          )}

          {/* TAB 3: MULTI-LANGUAGE DYNAMIC TESTING & TIMED EXECUTION */}
          {mainTab === 'dynamic' && (
            <div className="itest-scroll-pane">
              <div className="itest-control-band is-stack">
                <div className="itest-control-top">
                  <div className="itest-control-left">
                    <div className="itest-seg">
                      <button
                        type="button"
                        className={dynamicMode === 'test' ? 'is-active' : ''}
                        onClick={() => setDynamicMode('test')}
                      >
                        动态测试套件
                      </button>
                      <button
                        type="button"
                        className={dynamicMode === 'run' ? 'is-active' : ''}
                        onClick={() => setDynamicMode('run')}
                      >
                        编译运行并计时
                      </button>
                    </div>
                    <span className="itest-control-hint">
                      {
                        IDE_TEST_LANGUAGES.find((l) => l.id === effectiveLang)
                          ?.dynamicSummary
                      }
                    </span>
                  </div>
                  <button
                    type="button"
                    className="itest-ink-cta"
                    disabled={busyAction !== null || !projectRoot}
                    onClick={() => void handleRunCodeOrDynamic(dynamicMode)}
                  >
                    {busyAction === 'test' || busyAction === 'run'
                      ? '执行中…'
                      : dynamicMode === 'test'
                        ? '运行动态测试'
                        : '▶ 运行并记录时长'}
                  </button>
                </div>

                <div className="itest-args-row">
                  <label className="itest-inline-field">
                    <span>运行参数 (Args)</span>
                    <input
                      type="text"
                      className="itest-underline-input"
                      placeholder="可选 CLI 参数（空格分隔）…"
                      value={argsInput}
                      onChange={(e) => setArgsInput(e.target.value)}
                    />
                  </label>
                  <label className="itest-inline-field">
                    <span>标准输入 (Stdin)</span>
                    <input
                      type="text"
                      className="itest-underline-input"
                      placeholder="可选喂给程序的输入内容…"
                      value={stdinInput}
                      onChange={(e) => setStdinInput(e.target.value)}
                    />
                  </label>
                </div>
              </div>

              {latestCodeRun ? (
                renderCodeRunDetail(latestCodeRun)
              ) : (
                <div className="itest-empty-inline">
                  点击上方按钮即可编译执行并自动解析 pytest / unittest / cargo
                  test / testthat / GoogleTest 用例结果与精确耗时。
                </div>
              )}
            </div>
          )}

          {/* TAB 4: BEHAVIOR & PERFORMANCE COMPARISON (Code Timing Diff + Migrated TraceComparePanel) */}
          {mainTab === 'compare' && (
            <div className="itest-compare-wrap">
              <div className="itest-compare-modebar">
                <div className="itest-seg">
                  <button
                    type="button"
                    className={compareMode === 'code' ? 'is-active' : ''}
                    onClick={() => setCompareMode('code')}
                  >
                    代码计时 / 测试对比 ({codeRunRecords.length})
                  </button>
                  <button
                    type="button"
                    className={compareMode === 'dev' ? 'is-active' : ''}
                    onClick={() => setCompareMode('dev')}
                  >
                    实验本 / 性能录制对比 (
                    {devRuns.filter((r) => r.hasReport).length})
                  </button>
                </div>
              </div>

              {compareMode === 'dev' ? (
                <div className="itest-dev-run-host dev-workbench">
                  <TraceComparePanel
                    runs={devRuns}
                    baselineId={devBaselineId}
                    targetId={devTargetId}
                    onBaseline={handleUseDevBaseline}
                    onTarget={setDevTargetId}
                  />
                </div>
              ) : (
                <div className="itest-scroll-pane">
                  <div className="itest-compare-pickers">
                    <label className="itest-inline-field">
                      <span>基准运行 (Before)</span>
                      <select
                        className="itest-select"
                        value={codeBaselineId}
                        onChange={(e) => setCodeBaselineId(e.target.value)}
                      >
                        <option value="">选择基准记录</option>
                        {codeRunRecords
                          .filter((r) => r.id !== codeTargetId)
                          .map((r) => (
                            <option key={r.id} value={r.id}>
                              [{ideTestLanguageBadge(r.language)}] {r.title} ·{' '}
                              {formatTestDuration(r.totalMs)} ·{' '}
                              {formatRunDate(r.timestamp)}
                            </option>
                          ))}
                      </select>
                    </label>
                    <label className="itest-inline-field">
                      <span>对比运行 (After)</span>
                      <select
                        className="itest-select"
                        value={codeTargetId}
                        onChange={(e) => setCodeTargetId(e.target.value)}
                      >
                        <option value="">选择对比记录</option>
                        {codeRunRecords
                          .filter((r) => r.id !== codeBaselineId)
                          .map((r) => (
                            <option key={r.id} value={r.id}>
                              [{ideTestLanguageBadge(r.language)}] {r.title} ·{' '}
                              {formatTestDuration(r.totalMs)} ·{' '}
                              {formatRunDate(r.timestamp)}
                            </option>
                          ))}
                      </select>
                    </label>
                  </div>

                  {!codeComparison ? (
                    <div className="itest-empty-inline">
                      至少执行两次代码运行或动态测试后，可在此对比耗时变化（加速
                      / 退化）与用例差异。
                    </div>
                  ) : (
                    <div className="itest-detail-stack">
                      <div className="itest-kpi-ruler">
                        <div className="itest-kpi-cell">
                          <span className="itest-kpi-label">总耗时变化</span>
                          <strong
                            className={`itest-kpi-num ${codeComparison.delta.totalDeltaMs <= 0 ? 'is-passed' : 'is-failed'}`}
                          >
                            {codeComparison.delta.totalDeltaMs > 0 ? '+' : ''}
                            {formatTestDuration(
                              Math.abs(codeComparison.delta.totalDeltaMs),
                            )}
                            {codeComparison.delta.totalDeltaPct !== null && (
                              <em className="itest-delta-pct">
                                (
                                {codeComparison.delta.totalDeltaPct > 0
                                  ? '+'
                                  : ''}
                                {codeComparison.delta.totalDeltaPct.toFixed(1)}
                                %)
                              </em>
                            )}
                          </strong>
                        </div>
                        <div className="itest-kpi-cell">
                          <span className="itest-kpi-label">基准 → 对比</span>
                          <strong className="itest-kpi-num">
                            {formatTestDuration(codeComparison.before.totalMs)}{' '}
                            → {formatTestDuration(codeComparison.after.totalMs)}
                          </strong>
                        </div>
                        <div className="itest-kpi-cell">
                          <span className="itest-kpi-label">执行阶段 Δ</span>
                          <strong className="itest-kpi-num">
                            {codeComparison.delta.runDeltaMs > 0 ? '+' : '-'}
                            {formatTestDuration(
                              Math.abs(codeComparison.delta.runDeltaMs),
                            )}
                          </strong>
                        </div>
                        <div className="itest-kpi-cell">
                          <span className="itest-kpi-label">编译阶段 Δ</span>
                          <strong className="itest-kpi-num">
                            {codeComparison.delta.compileDeltaMs === null
                              ? '—'
                              : `${codeComparison.delta.compileDeltaMs > 0 ? '+' : '-'}${formatTestDuration(Math.abs(codeComparison.delta.compileDeltaMs))}`}
                          </strong>
                        </div>
                      </div>

                      {codeComparison.delta.caseDiffs.length > 0 && (
                        <div className="itest-section">
                          <div className="itest-section-head">
                            <strong>
                              测试用例差异 (
                              {codeComparison.delta.caseDiffs.length})
                            </strong>
                          </div>
                          <div className="itest-cases-list">
                            {codeComparison.delta.caseDiffs.map((cd) => (
                              <div key={cd.name} className="itest-case-row">
                                <span className="itest-case-name">
                                  {cd.name}
                                </span>
                                <span className="itest-case-dur">
                                  {cd.beforeStatus
                                    ? formatTestStatusZh(cd.beforeStatus)
                                    : '无'}{' '}
                                  →{' '}
                                  {cd.afterStatus
                                    ? formatTestStatusZh(cd.afterStatus)
                                    : '无'}
                                </span>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </main>
    </section>
  );
}
