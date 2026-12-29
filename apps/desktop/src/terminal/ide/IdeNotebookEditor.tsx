import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { isTauri } from '@tauri-apps/api/core';
import type { Theme } from '../../app/app-storage';
import {
  buildCodeLabAppearanceCssVars,
  useCodeLabAppearance,
} from '../codelab-appearance';
import { CodeLabCellRow } from '../CodeLabCellRow';
import { DataPanel, DataTools } from '../data-lab/DataTools';
import { CellDependencies } from '../data-lab/CellDependencies';
import {
  LabChevronDownIcon,
  LabPlayIcon,
  LabPlusIcon,
  LabTrashIcon,
} from '../CodeLabIcons';
import {
  terminalApi,
  type DataScalarValue,
  type PythonEnvInfo,
} from '../terminal-api';
import {
  buildNotebookRenderItems,
  duplicateCodeLabCell,
  loadDataLabBaseProfile,
  loadDataLabConnections,
  loadDataLabFiles,
  makeCodeLabCellId,
  moveCodeLabCell,
  serializeIpynbJson,
  type CodeLabCell,
  type CodeLabOutputItem,
} from '../terminal-codelab-model';
import type { TerminalCodeLabLanguage } from '../terminal-types';
import {
  createPartitionSectionCells,
  mapPythonEvalToOutputs,
  mapREvalToOutputs,
  notebookStemTitle,
  parseIdeNotebookBuffer,
} from './ide-notebook-model';

export interface IdeNotebookEditorProps {
  provider?: import('../data-lab/DataTools').ExplorerProps['provider'];
  saveNote?: import('../data-lab/DataTools').ExplorerProps['saveNote'];
  fileKey: string;
  projectRoot: string;
  relativePath: string;
  name: string;
  value: string;
  theme: Theme;
  isDirty: boolean;
  onFocus: () => void;
  onChange: (nextJson: string) => void;
  onSave: (latestJson: string) => void;
  onSwitchToRawJson: () => void;
  onFlashNotice?: (msg: string) => void;
}

export function IdeNotebookEditor({
  provider,
  saveNote,
  fileKey,
  projectRoot,
  relativePath,
  name,
  value,
  theme,
  isDirty,
  onFocus,
  onChange,
  onSave,
  onSwitchToRawJson,
  onFlashNotice,
}: IdeNotebookEditorProps) {
  const initialParsed = useMemo(
    () => parseIdeNotebookBuffer(value, relativePath || name),
    // Reparse only when switching files. Local saves also update value.
    [fileKey],
  );

  const appearance = useCodeLabAppearance();
  const appearanceVars = useMemo(
    () => buildCodeLabAppearanceCssVars(appearance, theme),
    [appearance, theme],
  );
  const [labTool, setLabTool] = useState<'data' | 'dependencies' | null>(null);
  const [dependencyPanel, setDependencyPanel] = useState<HTMLDivElement | null>(
    null,
  );
  const [cells, setCells] = useState<CodeLabCell[]>(initialParsed.cells);
  const [notebookLang, setNotebookLang] = useState<TerminalCodeLabLanguage>(
    initialParsed.language,
  );
  const [parseFallback, setParseFallback] = useState(
    initialParsed.parseFallback,
  );
  const [focusedCellId, setFocusedCellId] = useState<string | null>(
    () => initialParsed.cells[0]?.id ?? null,
  );
  const [editingMarkdownIds, setEditingMarkdownIds] = useState<
    Record<string, boolean>
  >(() => {
    // Open starter markdown cell in preview mode so formulas/headings render immediately
    return {};
  });
  const [zoomImageSrc, setZoomImageSrc] = useState<string | null>(null);
  const [runningAll, setRunningAll] = useState(false);
  const [editingGroupId, setEditingGroupId] = useState<string | null>(null);
  const [editingGroupDraft, setEditingGroupDraft] = useState('');

  // Local Python / R kernel state scoped to this notebook editor
  const [pyEnvs, setPyEnvs] = useState<PythonEnvInfo[]>([]);
  const [selectedPythonPath, setSelectedPythonPath] = useState<string>(
    () => loadDataLabBaseProfile().pythonPath || '',
  );
  const [pyKernelStatus, setPyKernelStatus] = useState<
    'idle' | 'starting' | 'ready' | 'running'
  >('idle');
  const pyKernelIdRef = useRef<string | null>(null);
  const rKernelIdRef = useRef<string | null>(null);
  const execCounterRef = useRef<number>(
    initialParsed.cells.reduce(
      (max, c) =>
        typeof c.executionCount === 'number' && c.executionCount > max
          ? c.executionCount
          : max,
      0,
    ),
  );

  const cellsRef = useRef<CodeLabCell[]>(cells);
  cellsRef.current = cells;
  const langRef = useRef<TerminalCodeLabLanguage>(notebookLang);
  langRef.current = notebookLang;
  const liveSourceMapRef = useRef<Map<string, string>>(new Map());
  const lastEmittedJsonRef = useRef<string | null>(null);
  const fileKeyRef = useRef<string>(fileKey);
  const titleStem = useMemo(
    () => notebookStemTitle(relativePath || name),
    [relativePath, name],
  );

  // Sync liveSourceMap whenever cells list is re-initialized from disk/file switch
  const seedLiveMap = useCallback((list: readonly CodeLabCell[]) => {
    const map = new Map<string, string>();
    for (const c of list) map.set(c.id, c.source);
    liveSourceMapRef.current = map;
  }, []);

  useEffect(() => {
    seedLiveMap(initialParsed.cells);
    setCells(initialParsed.cells);
    setNotebookLang(initialParsed.language);
    setParseFallback(initialParsed.parseFallback);
    setFocusedCellId(initialParsed.cells[0]?.id ?? null);
    setEditingMarkdownIds({});
    execCounterRef.current = initialParsed.cells.reduce(
      (max, c) =>
        typeof c.executionCount === 'number' && c.executionCount > max
          ? c.executionCount
          : max,
      0,
    );
    fileKeyRef.current = fileKey;
    lastEmittedJsonRef.current = null;
  }, [fileKey, initialParsed, seedLiveMap]);

  // Re-parse only if external buffer changed (e.g., user edited raw JSON view or external disk sync)
  useEffect(() => {
    if (fileKeyRef.current !== fileKey) return;
    if (
      lastEmittedJsonRef.current !== null &&
      value === lastEmittedJsonRef.current
    ) {
      return;
    }
    if (
      !value.trim() &&
      cellsRef.current.length > 0 &&
      lastEmittedJsonRef.current === null
    ) {
      return;
    }
    const next = parseIdeNotebookBuffer(value, relativePath || name);
    seedLiveMap(next.cells);
    setCells(next.cells);
    setNotebookLang(next.language);
    setParseFallback(next.parseFallback);
    setFocusedCellId((cur) =>
      cur && next.cells.some((c) => c.id === cur)
        ? cur
        : (next.cells[0]?.id ?? null),
    );
  }, [fileKey, name, relativePath, seedLiveMap, value]);

  // Detect available Python interpreters for this IDE project
  useEffect(() => {
    if (!isTauri()) return;
    let alive = true;
    const basePy = loadDataLabBaseProfile().pythonPath;
    void terminalApi
      .detectPythonEnvs({
        cwd: projectRoot || null,
        extraPaths: basePy ? [basePy] : null,
      })
      .then((envs) => {
        if (!alive) return;
        setPyEnvs(envs);
        setSelectedPythonPath((prev) => {
          if (prev && envs.some((e) => e.pythonPath === prev)) return prev;
          if (basePy && envs.some((e) => e.pythonPath === basePy)) {
            return basePy;
          }
          return envs[0]?.pythonPath ?? prev;
        });
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [projectRoot]);

  // Close kernels cleanly on unmount or project switch
  useEffect(() => {
    return () => {
      const pyId = pyKernelIdRef.current;
      pyKernelIdRef.current = null;
      if (pyId) {
        void terminalApi
          .closePythonKernel({ kernelId: pyId })
          .catch(() => undefined);
      }
      const rId = rKernelIdRef.current;
      rKernelIdRef.current = null;
      if (rId) {
        void terminalApi.closeRKernel({ kernelId: rId }).catch(() => undefined);
      }
    };
  }, [projectRoot]);

  const flushCellsWithLiveSources = useCallback(
    (sourceCells: readonly CodeLabCell[]): CodeLabCell[] =>
      sourceCells.map((c) => {
        const live = liveSourceMapRef.current.get(c.id);
        return live !== undefined && live !== c.source
          ? { ...c, source: live }
          : c;
      }),
    [],
  );

  const commitCellsUpdate = useCallback(
    (
      updater: (prev: CodeLabCell[]) => CodeLabCell[],
      nextLang?: TerminalCodeLabLanguage,
    ) => {
      const flushedPrev = flushCellsWithLiveSources(cellsRef.current);
      const next = updater(flushedPrev);
      const lang = nextLang ?? langRef.current;
      for (const c of next) {
        liveSourceMapRef.current.set(c.id, c.source);
      }
      cellsRef.current = next;
      setCells(next);
      if (nextLang) {
        langRef.current = nextLang;
        setNotebookLang(nextLang);
      }
      const serialized = serializeIpynbJson(next, lang, titleStem);
      lastEmittedJsonRef.current = serialized;
      onChange(serialized);
      return { next, serialized };
    },
    [flushCellsWithLiveSources, onChange, titleStem],
  );

  const handleSaveNotebook = useCallback(() => {
    const flushed = flushCellsWithLiveSources(cellsRef.current);
    cellsRef.current = flushed;
    setCells(flushed);
    const serialized = serializeIpynbJson(flushed, langRef.current, titleStem);
    lastEmittedJsonRef.current = serialized;
    setParseFallback(false);
    onChange(serialized);
    onSave(serialized);
  }, [flushCellsWithLiveSources, onChange, onSave, titleStem]);

  // Ctrl+S shortcut scoped inside the notebook container
  const handleContainerKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLDivElement>) => {
      if (
        (e.ctrlKey || e.metaKey) &&
        !e.shiftKey &&
        e.key.toLowerCase() === 's'
      ) {
        e.preventDefault();
        e.stopPropagation();
        handleSaveNotebook();
      }
    },
    [handleSaveNotebook],
  );

  const ensurePythonKernel = useCallback(async (): Promise<string> => {
    if (pyKernelIdRef.current) return pyKernelIdRef.current;
    setPyKernelStatus('starting');
    const kernelId = await terminalApi.startPythonKernel({
      pythonPath: selectedPythonPath.trim() || null,
      cwd: projectRoot || null,
      sessionId: `ide-nb-${fileKey}`,
    });
    pyKernelIdRef.current = kernelId;
    setPyKernelStatus('ready');
    return kernelId;
  }, [fileKey, projectRoot, selectedPythonPath]);

  const ensureRKernel = useCallback(async (): Promise<string> => {
    if (rKernelIdRef.current) return rKernelIdRef.current;
    const baseR = loadDataLabBaseProfile().rscriptPath;
    const kernelId = await terminalApi.startRKernel({
      rscriptPath: baseR || null,
      cwd: projectRoot || null,
      sessionId: `ide-nb-${fileKey}`,
    });
    rKernelIdRef.current = kernelId;
    return kernelId;
  }, [fileKey, projectRoot]);

  const handleRestartKernel = useCallback(async () => {
    const pyId = pyKernelIdRef.current;
    pyKernelIdRef.current = null;
    if (pyId) {
      await terminalApi
        .closePythonKernel({ kernelId: pyId })
        .catch(() => undefined);
    }
    const rId = rKernelIdRef.current;
    rKernelIdRef.current = null;
    if (rId) {
      await terminalApi.closeRKernel({ kernelId: rId }).catch(() => undefined);
    }
    setPyKernelStatus('idle');
    execCounterRef.current = 0;
    onFlashNotice?.('Notebook 内核已重启，下次运行将重新初始化变量环境');
  }, [onFlashNotice]);

  const handleSwitchPythonEnv = useCallback(async (nextPath: string) => {
    setSelectedPythonPath(nextPath);
    const pyId = pyKernelIdRef.current;
    pyKernelIdRef.current = null;
    if (pyId) {
      await terminalApi
        .closePythonKernel({ kernelId: pyId })
        .catch(() => undefined);
    }
    setPyKernelStatus('idle');
  }, []);

  const handleRunCell = useCallback(
    async (cellId: string, advance: boolean) => {
      const flushed = flushCellsWithLiveSources(cellsRef.current);
      const idx = flushed.findIndex((c) => c.id === cellId);
      if (idx < 0) return;
      const target = flushed[idx];

      // Markdown cell: exit edit mode to show live rendered Markdown & KaTeX
      if (target.kind === 'markdown') {
        commitCellsUpdate((prev) => prev);
        setEditingMarkdownIds((prev) => ({ ...prev, [cellId]: false }));
        if (advance) {
          const nextCell = flushed[idx + 1];
          if (nextCell) setFocusedCellId(nextCell.id);
        }
        return;
      }

      if (!isTauri()) {
        onFlashNotice?.('当前为浏览器预览模式，请在桌面端运行内核代码格。');
        return;
      }

      const code = target.source;
      const started = performance.now();
      setCells((prev) =>
        prev.map((c) =>
          c.id === cellId ? { ...c, source: code, status: 'running' } : c,
        ),
      );
      setPyKernelStatus('running');

      let outputs: CodeLabOutputItem[] = [];
      let ok = true;
      let durationMs = 0;

      try {
        if (target.language === 'r') {
          const rKernel = await ensureRKernel();
          const res = await terminalApi.evalRKernel({
            kernelId: rKernel,
            code,
          });
          outputs = mapREvalToOutputs(res);
          ok = res.ok && !res.error;
          durationMs = Math.round(
            res.durationMs || performance.now() - started,
          );
        } else if (target.language === 'sql') {
          const mountedFiles = loadDataLabFiles().map((f) => ({
            alias: f.alias,
            path: f.path,
            format: f.format,
          }));
          const conns = loadDataLabConnections();
          const selectedConn = target.sqlConnectionId
            ? conns.find((c) => c.id === target.sqlConnectionId)
            : conns[0];
          const res = await terminalApi.querySql({
            sql: code,
            connection: selectedConn
              ? {
                  id: selectedConn.id,
                  name: selectedConn.name,
                  dbType: selectedConn.dbType,
                  filePath: selectedConn.filePath ?? null,
                  host: selectedConn.host ?? null,
                  port: selectedConn.port ?? null,
                  database: selectedConn.database ?? null,
                  username: selectedConn.username ?? null,
                  pythonPath: selectedConn.pythonPath ?? null,
                  readOnly: selectedConn.readOnly ?? null,
                  sslMode: selectedConn.sslMode ?? null,
                  statementTimeoutSec: selectedConn.statementTimeoutSec ?? null,
                }
              : null,
            mountedFiles,
            pythonPath: selectedPythonPath.trim() || null,
            exportBusTable: target.sqlResultVar?.trim() || null,
            sessionId: `ide-nb-${fileKey}`,
          });
          durationMs = Math.round(
            res.durationMs || performance.now() - started,
          );
          if (res.ok) {
            outputs = [
              {
                kind: 'table',
                columns: res.columns,
                rows: res.rows,
                totalRows: res.totalRows ?? null,
                truncated: res.truncated,
                engine: res.engine,
                boundVar: target.sqlResultVar?.trim() || undefined,
                message: res.message ?? undefined,
              },
            ];
          } else {
            ok = false;
            outputs = [{ kind: 'error', message: res.error || 'SQL 执行失败' }];
          }
        } else if (target.language === 'c' || target.language === 'cpp') {
          ok = false;
          outputs = [
            {
              kind: 'error',
              message:
                'C/C++ 单元请在「Jupyter 实验本」或主编辑器 `.c/.cpp` 中编译运行；此 `.ipynb` 默认使用本地 Python / R / SQL 持久化内核。',
            },
          ];
          durationMs = Math.round(performance.now() - started);
        } else {
          const kernelId = await ensurePythonKernel();
          const res = await terminalApi
            .evalPythonKernel({
              kernelId,
              code,
              params:
                target.paramValues && Object.keys(target.paramValues).length > 0
                  ? target.paramValues
                  : null,
            })
            .catch((err: unknown) => {
              const msg = err instanceof Error ? err.message : String(err);
              if (
                /写入 Python 内核失败|Python 内核已意外终止|读取 Python 内核响应失败|已终止/.test(
                  msg,
                )
              ) {
                if (pyKernelIdRef.current === kernelId) {
                  pyKernelIdRef.current = null;
                  setPyKernelStatus('idle');
                }
                void terminalApi
                  .closePythonKernel({ kernelId })
                  .catch(() => undefined);
              }
              throw err;
            });
          outputs = mapPythonEvalToOutputs(res);
          ok = res.ok && !res.error;
          durationMs = Math.round(
            res.durationMs || performance.now() - started,
          );
        }
      } catch (err) {
        ok = false;
        durationMs = Math.round(performance.now() - started);
        outputs = [
          {
            kind: 'error',
            message: err instanceof Error ? err.message : String(err),
          },
        ];
      } finally {
        setPyKernelStatus(pyKernelIdRef.current ? 'ready' : 'idle');
      }

      execCounterRef.current += 1;
      const execNo = execCounterRef.current;

      const { next } = commitCellsUpdate((prev) =>
        prev.map((c) =>
          c.id === cellId
            ? {
                ...c,
                source: code,
                executionCount: execNo,
                status: ok ? 'success' : 'error',
                outputs,
                lastExecutedSource: code,
                durationMs,
              }
            : c,
        ),
      );

      if (advance) {
        const curIdx = next.findIndex((c) => c.id === cellId);
        if (curIdx >= 0 && curIdx + 1 < next.length) {
          setFocusedCellId(next[curIdx + 1].id);
        } else if (curIdx >= 0) {
          // Shift+Enter on the last cell creates a fresh code cell right underneath (classic Jupyter UX!)
          const sameGroup = next[curIdx];
          const newCell: CodeLabCell = {
            id: makeCodeLabCellId(),
            kind: 'code',
            language: sameGroup.language || notebookLang,
            groupId: sameGroup.groupId,
            groupTitle: sameGroup.groupTitle,
            source: '',
            stdinInput: '',
            executionCount: null,
            status: 'idle',
            outputs: [],
          };
          commitCellsUpdate((prev) => [...prev, newCell]);
          setFocusedCellId(newCell.id);
        }
      }
    },
    [
      commitCellsUpdate,
      ensurePythonKernel,
      ensureRKernel,
      fileKey,
      flushCellsWithLiveSources,
      notebookLang,
      onFlashNotice,
      selectedPythonPath,
    ],
  );

  const handleRunAllCells = useCallback(
    async (onlyGroupId?: string) => {
      if (runningAll) return;
      setRunningAll(true);
      try {
        const snapshotIds = cellsRef.current
          .filter(
            (c) =>
              c.kind === 'code' && (!onlyGroupId || c.groupId === onlyGroupId),
          )
          .map((c) => c.id);
        for (const id of snapshotIds) {
          await handleRunCell(id, false);
        }
      } finally {
        setRunningAll(false);
      }
    },
    [handleRunCell, runningAll],
  );

  const handleInsertCell = useCallback(
    (
      afterCellId: string | null,
      kind: 'code' | 'markdown',
      explicitGroup?: { groupId: string; groupTitle: string },
      snippet?: Pick<
        CodeLabCell,
        'language' | 'source' | 'sqlConnectionId' | 'sqlResultVar'
      >,
    ) => {
      const newCell: CodeLabCell = {
        id: makeCodeLabCellId(),
        kind,
        language: notebookLang,
        source: kind === 'markdown' ? '### 小节笔记\n\n' : '',
        ...snippet,
        stdinInput: '',
        executionCount: null,
        status: 'idle',
        outputs: [],
      };
      commitCellsUpdate((prev) => {
        if (explicitGroup) {
          newCell.groupId = explicitGroup.groupId;
          newCell.groupTitle = explicitGroup.groupTitle;
        }
        if (!afterCellId) {
          return [...prev, newCell];
        }
        const idx = prev.findIndex((c) => c.id === afterCellId);
        if (idx < 0) return [...prev, newCell];
        if (!explicitGroup && prev[idx].groupId) {
          newCell.groupId = prev[idx].groupId;
          newCell.groupTitle = prev[idx].groupTitle;
        }
        return [...prev.slice(0, idx + 1), newCell, ...prev.slice(idx + 1)];
      });
      setFocusedCellId(newCell.id);
      if (kind === 'markdown') {
        setEditingMarkdownIds((prev) => ({ ...prev, [newCell.id]: true }));
      }
    },
    [commitCellsUpdate, notebookLang],
  );

  const handleInsertPartition = useCallback(
    (afterCellId: string | null) => {
      const existingGroups = new Set(
        cellsRef.current.map((c) => c.groupId).filter(Boolean),
      );
      const sectionNo = existingGroups.size + 1;
      const newSection = createPartitionSectionCells(
        `分区 ${sectionNo}`,
        notebookLang,
      );
      commitCellsUpdate((prev) => {
        if (!afterCellId) return [...prev, ...newSection];
        const idx = prev.findIndex((c) => c.id === afterCellId);
        if (idx < 0) return [...prev, ...newSection];
        return [
          ...prev.slice(0, idx + 1),
          ...newSection,
          ...prev.slice(idx + 1),
        ];
      });
      setFocusedCellId(newSection[1]?.id ?? newSection[0]?.id ?? null);
    },
    [commitCellsUpdate, notebookLang],
  );

  const handleToggleGroupCollapse = useCallback(
    (groupId: string) => {
      commitCellsUpdate((prev) =>
        prev.map((c) =>
          c.groupId === groupId
            ? { ...c, groupCollapsed: !c.groupCollapsed }
            : c,
        ),
      );
    },
    [commitCellsUpdate],
  );

  const handleCommitGroupTitle = useCallback(
    (groupId: string) => {
      const clean = editingGroupDraft.trim();
      setEditingGroupId(null);
      if (!clean) return;
      commitCellsUpdate((prev) =>
        prev.map((c) =>
          c.groupId === groupId ? { ...c, groupTitle: clean } : c,
        ),
      );
    },
    [commitCellsUpdate, editingGroupDraft],
  );

  const handleUngroupSection = useCallback(
    (groupId: string) => {
      commitCellsUpdate((prev) =>
        prev.map((c) =>
          c.groupId === groupId
            ? {
                ...c,
                groupId: undefined,
                groupTitle: undefined,
                groupCollapsed: undefined,
              }
            : c,
        ),
      );
    },
    [commitCellsUpdate],
  );

  const handleClearAllOutputs = useCallback(() => {
    commitCellsUpdate((prev) =>
      prev.map((c) => ({
        ...c,
        outputs: [],
        executionCount: null,
        status: 'idle',
        durationMs: undefined,
      })),
    );
  }, [commitCellsUpdate]);

  const handleChangeCellParams = useCallback(
    (
      cellId: string,
      nextParams: Record<string, DataScalarValue>,
      autoRun: boolean,
    ) => {
      commitCellsUpdate((prev) =>
        prev.map((c) =>
          c.id === cellId ? { ...c, paramValues: nextParams } : c,
        ),
      );
      if (autoRun) {
        void handleRunCell(cellId, false);
      }
    },
    [commitCellsUpdate, handleRunCell],
  );

  const renderItems = useMemo(() => buildNotebookRenderItems(cells), [cells]);
  const codeCellCount = useMemo(
    () => cells.filter((c) => c.kind === 'code').length,
    [cells],
  );
  const partitionCount = useMemo(
    () => renderItems.filter((it) => it.kind === 'group').length,
    [renderItems],
  );

  const renderSingleCellRow = (
    cell: CodeLabCell,
    index: number,
    nested = false,
  ) => (
    <CodeLabCellRow
      key={cell.id}
      cell={cell}
      index={index}
      totalCells={cells.length}
      isFocused={focusedCellId === cell.id}
      isEditing={Boolean(editingMarkdownIds[cell.id])}
      hydrated
      theme={theme}
      canSendToShell={false}
      canSendToAgent={false}
      liveSourceMapRef={liveSourceMapRef}
      onSelectCell={(id) => {
        onFocus();
        setFocusedCellId(id);
      }}
      onRequestHydrate={() => undefined}
      onCommitSource={(id, nextSource) => {
        commitCellsUpdate((prev) =>
          prev.map((c) => (c.id === id ? { ...c, source: nextSource } : c)),
        );
      }}
      onChangeLanguage={(id, lang) => {
        commitCellsUpdate((prev) =>
          prev.map((c) => (c.id === id ? { ...c, language: lang } : c)),
        );
      }}
      onChangeStdin={(id, stdin) => {
        commitCellsUpdate((prev) =>
          prev.map((c) => (c.id === id ? { ...c, stdinInput: stdin } : c)),
        );
      }}
      onToggleMarkdownEdit={(id) => {
        setEditingMarkdownIds((prev) => ({ ...prev, [id]: !prev[id] }));
      }}
      onStartMarkdownEdit={(id) => {
        setEditingMarkdownIds((prev) => ({ ...prev, [id]: true }));
      }}
      onEditorFocus={(id) => {
        onFocus();
        setFocusedCellId(id);
      }}
      onEditorBlur={() => undefined}
      onRunCell={(id, adv) => void handleRunCell(id, adv)}
      onEscapeCommandMode={(id) => {
        setEditingMarkdownIds((prev) => ({ ...prev, [id]: false }));
      }}
      onSendToShell={() => undefined}
      onSendToAgent={() => undefined}
      onMoveCell={(id, dir) => {
        commitCellsUpdate((prev) => moveCodeLabCell(prev, id, dir));
      }}
      onDeleteCell={(id) => {
        commitCellsUpdate((prev) => {
          const remaining = prev.filter((c) => c.id !== id);
          if (remaining.length === 0) {
            return [
              {
                id: makeCodeLabCellId(),
                kind: 'code',
                language: notebookLang,
                source: '',
                stdinInput: '',
                executionCount: null,
                status: 'idle',
                outputs: [],
              },
            ];
          }
          return remaining;
        });
      }}
      onDuplicateCell={(id) => {
        let dupId: string | null = null;
        commitCellsUpdate((prev) => {
          const res = duplicateCodeLabCell(prev, id);
          dupId = res.duplicatedCellId;
          return res.cells;
        });
        if (dupId) setFocusedCellId(dupId);
      }}
      onInsertCellBelow={(id, kind) => handleInsertCell(id, kind)}
      onClearOutputs={(id) => {
        commitCellsUpdate((prev) =>
          prev.map((c) =>
            c.id === id
              ? { ...c, outputs: [], status: 'idle', durationMs: undefined }
              : c,
          ),
        );
      }}
      onZoomImage={(src) => setZoomImageSrc(src)}
      onPinOutput={() => undefined}
      onChangeCellParams={handleChangeCellParams}
      pinnedOutputCellId={null}
      nested={nested}
    />
  );

  return (
    <div
      className="ide-nb-root codelab-root"
      style={appearanceVars}
      data-editor-theme={appearance.themePreset}
      data-cell-radius={appearance.cellRadius}
      onMouseDown={onFocus}
      onKeyDown={handleContainerKeyDown}
    >
      {/* Clean Institutional Notebook Action Toolbar */}
      <div
        className="ide-nb-toolbar"
        role="toolbar"
        aria-label="Jupyter 笔记本工具栏"
      >
        <div className="ide-nb-toolbar-left">
          <button
            type="button"
            className="ide-nb-btn is-primary"
            disabled={runningAll}
            onClick={() => void handleRunAllCells()}
            title="按顺序运行全部代码格"
          >
            <LabPlayIcon size={11} />
            <span>{runningAll ? '运行中…' : '全部运行'}</span>
          </button>

          <span className="ide-nb-sep" />

          <DataTools
            className="ide-nb-btn"
            active={labTool === 'data'}
            toggle={() =>
              setLabTool((tool) => (tool === 'data' ? null : 'data'))
            }
            disabled={runningAll || pyKernelStatus === 'running'}
          />
          <CellDependencies
            className="ide-nb-btn"
            identity={fileKey + ':' + selectedPythonPath}
            panel={dependencyPanel}
            open={labTool === 'dependencies'}
            setOpen={(open) => setLabTool(open ? 'dependencies' : null)}
            active
            cells={cells}
            busy={runningAll || pyKernelStatus === 'running'}
            readCells={() => flushCellsWithLiveSources(cellsRef.current)}
            focus={setFocusedCellId}
            run={async (id) => {
              const previous = cellsRef.current.find(
                (c) => c.id === id,
              )?.executionCount;
              await handleRunCell(id, false);
              const updated = cellsRef.current.find((c) => c.id === id);
              return (
                updated?.status === 'success' &&
                updated.executionCount !== previous
              );
            }}
          />

          <button
            type="button"
            className="ide-nb-btn"
            onClick={() => handleInsertCell(focusedCellId, 'code')}
            title="在当前格下方插入代码格"
          >
            <LabPlusIcon size={11} />
            <span>代码格</span>
          </button>
          <button
            type="button"
            className="ide-nb-btn"
            onClick={() => handleInsertCell(focusedCellId, 'markdown')}
            title="在当前格下方插入 Markdown / 公式格"
          >
            <LabPlusIcon size={11} />
            <span>Markdown</span>
          </button>
          <button
            type="button"
            className="ide-nb-btn"
            onClick={() => handleInsertPartition(focusedCellId)}
            title="新建带标题的可折叠分区区块"
          >
            <LabPlusIcon size={11} />
            <span>新建分区</span>
          </button>

          <span className="ide-nb-sep" />

          <button
            type="button"
            className="ide-nb-btn"
            onClick={() => void handleRestartKernel()}
            title="重启 Python / R 持久化内核"
          >
            <span>重启内核</span>
          </button>
          <button
            type="button"
            className="ide-nb-btn"
            onClick={handleClearAllOutputs}
            title="清空全部单元格输出"
          >
            <LabTrashIcon size={11} />
            <span>清空输出</span>
          </button>
        </div>

        <div className="ide-nb-toolbar-right">
          <span className={`ide-nb-kernel-dot is-${pyKernelStatus}`} />
          {pyEnvs.length > 0 ? (
            <select
              className="ide-nb-env-select"
              value={selectedPythonPath}
              aria-label="选择 Python 内核环境"
              onChange={(e) => void handleSwitchPythonEnv(e.target.value)}
            >
              {pyEnvs.map((env) => (
                <option key={env.pythonPath} value={env.pythonPath}>
                  {env.label}
                  {env.version ? ` (${env.version})` : ''}
                </option>
              ))}
            </select>
          ) : (
            <span className="ide-nb-meta-pill">Python 内核</span>
          )}

          <span className="ide-nb-meta-pill">
            {partitionCount > 0 ? `${partitionCount} 分区 · ` : ''}
            {cells.length} 格 ({codeCellCount} 代码)
          </span>

          <button
            type="button"
            className="ide-nb-btn"
            onClick={onSwitchToRawJson}
            title="切换查看 / 编辑原始 .ipynb JSON 源码"
          >
            <span>JSON 源码</span>
          </button>

          <button
            type="button"
            className={`ide-nb-btn${isDirty ? ' is-accent' : ''}`}
            onClick={handleSaveNotebook}
            title="保存 .ipynb 到本地磁盘 (Ctrl+S)"
          >
            <span>{isDirty ? '保存*' : '已保存'}</span>
          </button>
        </div>
      </div>

      {parseFallback && (
        <div className="ide-nb-banner" role="status">
          <span>
            当前文件内容尚非标准 Jupyter `.ipynb` JSON，已按单元格打开；按{' '}
            <code>Ctrl+S</code> 保存即可规范化为标准 nbformat 4.5 笔记本。
          </span>
          <button
            type="button"
            className="ide-nb-btn"
            onClick={onSwitchToRawJson}
          >
            查看原文
          </button>
        </div>
      )}

      {labTool === 'dependencies' && (
        <div className="dl-panel-slot" ref={setDependencyPanel} />
      )}
      {labTool === 'data' && (
        <DataPanel
          key={fileKey + ':' + selectedPythonPath}
          close={() => setLabTool(null)}
          ensureKernel={ensurePythonKernel}
          provider={provider}
          saveNote={saveNote}
          origin={`${relativePath} · 单元格 ${focusedCellId}`}
          kernelId={pyKernelIdRef.current}
          sessionId={`ide-nb-${fileKey}`}
          insertPython={(source) =>
            handleInsertCell(focusedCellId, 'code', undefined, {
              language: 'python',
              source,
            })
          }
          insertSql={(source, sqlConnectionId, sqlResultVar) =>
            handleInsertCell(focusedCellId, 'code', undefined, {
              language: 'sql',
              source,
              sqlConnectionId,
              sqlResultVar,
            })
          }
        />
      )}
      {/* Scrollable Partitioned Notebook Paper Stream */}
      <div
        className="ide-nb-scroll"
        style={labTool ? { display: 'none' } : undefined}
      >
        <div className="ide-nb-stream">
          {renderItems.map((item) => {
            if (item.kind === 'single') {
              return (
                <div key={item.cell.id} className="ide-nb-unit">
                  {renderSingleCellRow(item.cell, item.index, false)}
                  <div className="ide-nb-insert-rail">
                    <button
                      type="button"
                      className="ide-nb-insert-chip"
                      onClick={() => handleInsertCell(item.cell.id, 'code')}
                    >
                      + 代码格
                    </button>
                    <button
                      type="button"
                      className="ide-nb-insert-chip"
                      onClick={() => handleInsertCell(item.cell.id, 'markdown')}
                    >
                      + Markdown
                    </button>
                    <button
                      type="button"
                      className="ide-nb-insert-chip"
                      onClick={() => handleInsertPartition(item.cell.id)}
                    >
                      + 新建分区
                    </button>
                  </div>
                </div>
              );
            }

            const lastCellInGroup =
              item.cells[item.cells.length - 1]?.cell ?? null;
            const isRenamingTitle = editingGroupId === item.groupId;

            return (
              <section
                key={item.groupId}
                className={`ide-nb-partition${item.collapsed ? ' is-collapsed' : ''}`}
                aria-label={item.title}
              >
                <header className="ide-nb-partition-head">
                  <button
                    type="button"
                    className="ide-nb-partition-toggle"
                    onClick={() => handleToggleGroupCollapse(item.groupId)}
                    aria-expanded={!item.collapsed}
                    title={item.collapsed ? '展开此分区' : '折叠此分区'}
                  >
                    <LabChevronDownIcon size={11} />
                  </button>

                  {isRenamingTitle ? (
                    <form
                      className="ide-nb-partition-rename"
                      onSubmit={(e) => {
                        e.preventDefault();
                        handleCommitGroupTitle(item.groupId);
                      }}
                    >
                      <input
                        type="text"
                        className="ide-nb-partition-input"
                        value={editingGroupDraft}
                        autoFocus
                        onChange={(e) => setEditingGroupDraft(e.target.value)}
                        onBlur={() => handleCommitGroupTitle(item.groupId)}
                        onKeyDown={(e) => {
                          if (e.key === 'Escape') setEditingGroupId(null);
                        }}
                      />
                    </form>
                  ) : (
                    <button
                      type="button"
                      className="ide-nb-partition-title"
                      onDoubleClick={() => {
                        setEditingGroupId(item.groupId);
                        setEditingGroupDraft(item.title);
                      }}
                      onClick={() => {
                        setEditingGroupId(item.groupId);
                        setEditingGroupDraft(item.title);
                      }}
                      title="点击重命名分区"
                    >
                      <strong>{item.title}</strong>
                      <span className="ide-nb-partition-count">
                        {item.cells.length} 格
                      </span>
                    </button>
                  )}

                  <div className="ide-nb-partition-actions">
                    <button
                      type="button"
                      className="ide-nb-mini-btn"
                      disabled={runningAll}
                      onClick={() => void handleRunAllCells(item.groupId)}
                      title="按顺序运行本分区内的代码格"
                    >
                      <LabPlayIcon size={10} />
                      <span>运行本分区</span>
                    </button>
                    <button
                      type="button"
                      className="ide-nb-mini-btn"
                      onClick={() =>
                        handleInsertCell(lastCellInGroup?.id ?? null, 'code', {
                          groupId: item.groupId,
                          groupTitle: item.title,
                        })
                      }
                    >
                      + 代码
                    </button>
                    <button
                      type="button"
                      className="ide-nb-mini-btn"
                      onClick={() =>
                        handleInsertCell(
                          lastCellInGroup?.id ?? null,
                          'markdown',
                          {
                            groupId: item.groupId,
                            groupTitle: item.title,
                          },
                        )
                      }
                    >
                      + 笔记
                    </button>
                    <button
                      type="button"
                      className="ide-nb-mini-btn"
                      onClick={() => handleUngroupSection(item.groupId)}
                      title="取消分组边框，保留内部单元格"
                    >
                      拆散分区
                    </button>
                  </div>
                </header>

                {!item.collapsed && (
                  <div className="ide-nb-partition-body">
                    {item.cells.map(({ cell, index }) =>
                      renderSingleCellRow(cell, index, true),
                    )}
                  </div>
                )}

                <div className="ide-nb-insert-rail">
                  <button
                    type="button"
                    className="ide-nb-insert-chip"
                    onClick={() =>
                      handleInsertPartition(lastCellInGroup?.id ?? null)
                    }
                  >
                    + 在下方新建分区
                  </button>
                  <button
                    type="button"
                    className="ide-nb-insert-chip"
                    onClick={() => {
                      const newCell: CodeLabCell = {
                        id: makeCodeLabCellId(),
                        kind: 'code',
                        language: notebookLang,
                        source: '',
                        stdinInput: '',
                        executionCount: null,
                        status: 'idle',
                        outputs: [],
                      };
                      commitCellsUpdate((prev) => {
                        const idx = lastCellInGroup
                          ? prev.findIndex((c) => c.id === lastCellInGroup.id)
                          : prev.length - 1;
                        return [
                          ...prev.slice(0, idx + 1),
                          newCell,
                          ...prev.slice(idx + 1),
                        ];
                      });
                      setFocusedCellId(newCell.id);
                    }}
                  >
                    + 独立代码格
                  </button>
                </div>
              </section>
            );
          })}

          {/* Unified Editorial Bottom Append Dock */}
          <div className="ide-nb-append-dock">
            <div
              className="ide-nb-append-group"
              role="group"
              aria-label="新增笔记本单元格"
            >
              <button
                type="button"
                className="ide-nb-append-btn is-primary"
                onClick={() => handleInsertPartition(null)}
              >
                <LabPlusIcon size={12} />
                <span>新建分区区块</span>
              </button>
              <span className="ide-nb-append-sep" aria-hidden="true" />
              <button
                type="button"
                className="ide-nb-append-btn"
                onClick={() => handleInsertCell(null, 'code')}
              >
                <LabPlusIcon size={12} />
                <span>新增代码格</span>
              </button>
              <button
                type="button"
                className="ide-nb-append-btn"
                onClick={() => handleInsertCell(null, 'markdown')}
              >
                <LabPlusIcon size={12} />
                <span>新增 Markdown 格</span>
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Image Zoom Lightbox for Matplotlib / Seaborn Outputs */}
      {zoomImageSrc && (
        <div
          className="ide-nb-lightbox"
          role="dialog"
          aria-label="放大查看输出图表"
          onClick={() => setZoomImageSrc(null)}
        >
          <img src={zoomImageSrc} alt="Notebook Output" />
        </div>
      )}
    </div>
  );
}
