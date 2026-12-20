import { memo, useState, type MutableRefObject } from 'react';
import type { Theme } from '../app/app-storage';
import { CodeLanguageIcon } from '../development/DevelopmentFileIcon';
import { CodeLabEditor } from './CodeLabEditor';
import { useCodeLabAppearance } from './codelab-appearance';
import {
  LabArrowDownIcon,
  LabArrowUpIcon,
  LabCheckIcon,
  LabChevronDownIcon,
  LabCopyIcon,
  LabEditIcon,
  LabGraphIcon,
  LabMoreIcon,
  LabNoteIcon,
  LabPlayIcon,
  LabPlusIcon,
  LabSparkIcon,
  LabTerminalOutIcon,
  LabTrashIcon,
} from './CodeLabIcons';
import { CodeLabDropdown, CodeLabMenuItem } from './codelab-ui/CodeLabDropdown';
import { renderCodeLabOutputItem } from './codelab-ui/CodeLabOutputRegistry';
import { QuantDataGrid } from './codelab-ui/QuantDataGrid';
import { SqlCommandRibbon } from './codelab-ui/SqlCommandRibbon';
import './codelab-ui/codelab-institutional.css';
import './codelab-ui/codelab-rich-renderers.css';
import type { DataScalarValue } from './terminal-api';
import {
  formatDurationCompact,
  formatTableToMarkdown,
  type CodeLabCell,
  type CodeLabOutputItem,
  type DataLabDbConnection,
} from './terminal-codelab-model';
import { BookProseView } from './TerminalRichContent';
import type { TerminalCodeLabLanguage } from './terminal-types';

const LANG_LABEL: Record<TerminalCodeLabLanguage, string> = {
  python: 'PY',
  sql: 'SQL',
  r: 'R',
  c: 'C',
  cpp: 'C++',
};

const LANG_FULL: Record<TerminalCodeLabLanguage, string> = {
  python: 'Python',
  sql: 'SQL (数据库 / 本地文件)',
  r: 'R 语言',
  c: 'C (GCC)',
  cpp: 'C++ (G++)',
};

const LEGACY_STARTER_NOTES = new Set([
  '### Python Euporie 交互笔记本\n状态变量在格间持久化保存；按 `Shift+Enter` 运行并跳至下一格，`Esc` 切换命令模式（`j/k` 移动、`a/b` 插格、`dd` 删格）。',
  '### C 语言步进实验格\n上方可展开「共享头文件 / 辅助函数前置格」。每个代码格可独立输入测试 `stdin`，或一键发送给右侧 GDB / 终端交互运行。',
  '### C++ 交互实验本\n支持省略 `int main()` 直接写算法语句段，也可完整编写类与 STL 容器代码并通过 G++ 实时编译运行。',
]);

export const CellOutputList = memo(function CellOutputList({
  cellId,
  outputs,
  durationMs,
  stage,
  theme,
  cellParams,
  onClearOutputs,
  onZoomImage,
  onPinOutput,
  pinned = false,
  stale = false,
  isRunning = false,
  onChangeSqlPage,
  onChangeCellParams,
  onInspectBusVar,
}: {
  cellId: string;
  outputs: CodeLabOutputItem[];
  durationMs?: number;
  stage?: string;
  theme: Theme;
  cellParams?: Record<string, DataScalarValue>;
  onClearOutputs: (cellId: string) => void;
  onZoomImage: (src: string) => void;
  onPinOutput?: (cellId: string) => void;
  pinned?: boolean;
  stale?: boolean;
  isRunning?: boolean;
  onChangeSqlPage?: (cellId: string, nextPage: number) => void;
  onChangeCellParams?: (
    cellId: string,
    nextParams: Record<string, DataScalarValue>,
    autoRun: boolean,
  ) => void;
  onInspectBusVar?: (varName: string) => void;
}) {
  const [collapsed, setCollapsed] = useState(false);
  const [copied, setCopied] = useState(false);

  const plainCopyText = outputs
    .map((o) => {
      if (o.kind === 'stream' || o.kind === 'text') return o.text;
      if (o.kind === 'error') return o.message;
      if (o.kind === 'text/latex') return o.latex;
      if (o.kind === 'table') return formatTableToMarkdown(o.columns, o.rows);
      if (o.kind === 'seamind/plot') {
        return `[Plot: ${o.spec.title || o.spec.chartType}]`;
      }
      if (o.kind === 'seamind/form') {
        return o.spec.fields
          .map((f) => `${f.name}=${String(f.value ?? '')}`)
          .join(', ');
      }
      return '';
    })
    .filter(Boolean)
    .join('\n');

  const handleCopy = () => {
    if (!plainCopyText) return;
    void navigator.clipboard?.writeText(plainCopyText).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1400);
    });
  };

  const durationText = formatDurationCompact(durationMs);

  // Single-table output renders the unified single-header QuantDataGrid directly
  // (eliminating redundant OUT + PostgreSQL/pandas duplicate chrome bars)
  if (outputs.length === 1 && outputs[0].kind === 'table') {
    return (
      <QuantDataGrid
        table={outputs[0]}
        durationMs={durationMs}
        stale={stale}
        pinned={pinned}
        isRunning={isRunning}
        onChangePage={
          onChangeSqlPage
            ? (nextPage) => onChangeSqlPage(cellId, nextPage)
            : undefined
        }
        onPinOutput={onPinOutput ? () => onPinOutput(cellId) : undefined}
        onClearOutputs={() => onClearOutputs(cellId)}
        onInspectBusVar={onInspectBusVar}
      />
    );
  }

  return (
    <div className={`codelab-outputs${collapsed ? ' is-collapsed' : ''}`}>
      <div className="codelab-outputs-meta">
        <button
          type="button"
          className="codelab-outputs-toggle"
          onClick={() => setCollapsed((c) => !c)}
          aria-expanded={!collapsed}
        >
          <span className="codelab-outputs-label">OUT</span>
          {stage && <span className="codelab-outputs-stage">{stage}</span>}
          {durationText && (
            <span className="codelab-outputs-duration">{durationText}</span>
          )}
          <span className="codelab-outputs-count">
            {outputs.length} 项{collapsed ? ' · 已折叠' : ''}
          </span>
          {stale && <span className="codelab-outputs-stale">需要重新运行</span>}
        </button>
        <div className="codelab-outputs-tools">
          {onPinOutput && (
            <button
              type="button"
              className={`codelab-output-pin-btn${pinned ? ' is-active' : ''}`}
              onClick={() => onPinOutput(cellId)}
              aria-pressed={pinned}
              title={pinned ? '取消固定输出' : '固定输出到右侧'}
            >
              {pinned ? '取消固定' : '固定到右侧'}
            </button>
          )}
          {plainCopyText && (
            <button
              type="button"
              className="codelab-ghost-icon-btn"
              onClick={handleCopy}
              title="复制输出文本"
            >
              {copied ? <LabCheckIcon size={11} /> : <LabCopyIcon size={11} />}
            </button>
          )}
          <button
            type="button"
            className="codelab-ghost-icon-btn"
            onClick={() => onClearOutputs(cellId)}
            title="清空此格输出"
          >
            <LabTrashIcon size={11} />
          </button>
        </div>
      </div>

      {!collapsed && (
        <div className="codelab-outputs-body">
          {outputs.map((out, oIdx) =>
            renderCodeLabOutputItem(out, {
              cellId,
              index: oIdx,
              theme,
              isRunning,
              cellParams,
              onZoomImage,
              onChangeSqlPage,
              onChangeCellParams,
              onInspectBusVar,
            }),
          )}
        </div>
      )}
    </div>
  );
});

export interface CodeLabCellRowProps {
  cell: CodeLabCell;
  index: number;
  totalCells: number;
  isFocused: boolean;
  isEditing: boolean;
  hydrated: boolean;
  theme: Theme;
  canSendToShell: boolean;
  canSendToAgent: boolean;
  liveSourceMapRef: MutableRefObject<Map<string, string>>;
  onSelectCell: (cellId: string) => void;
  onRequestHydrate: (cellId: string) => void;
  onCommitSource: (cellId: string, next: string) => void;
  onChangeLanguage: (cellId: string, lang: TerminalCodeLabLanguage) => void;
  onChangeStdin: (cellId: string, stdin: string) => void;
  dbConnections?: DataLabDbConnection[];
  onChangeSqlConfig?: (
    cellId: string,
    patch: {
      sqlConnectionId?: string;
      sqlResultVar?: string;
      sqlPageSize?: number;
      sqlAttachDbIds?: string[];
    },
  ) => void;
  onCancelSqlCell?: (cellId: string) => void;
  onChangeSqlPage?: (cellId: string, nextPage: number) => void;
  onToggleMarkdownEdit: (cellId: string) => void;
  onStartMarkdownEdit: (cellId: string) => void;
  onEditorFocus: (cellId: string) => void;
  onEditorBlur: (cellId: string) => void;
  onRunCell: (cellId: string, advance: boolean) => void;
  onEscapeCommandMode: (cellId: string) => void;
  onSendToShell: (cellId: string) => void;
  onSendToAgent: (cellId: string) => void;
  onMoveCell: (cellId: string, direction: 'up' | 'down') => void;
  onDeleteCell: (cellId: string) => void;
  onDuplicateCell?: (cellId: string) => void;
  onInsertCellBelow?: (cellId: string, kind: 'code' | 'markdown') => void;
  onExportCellToStudy?: (
    cellId: string,
    target: 'knowledge' | 'mindmap',
  ) => void;
  onOpenCellLogicGraph?: (cellId: string) => void;
  highlightRange?: {
    startLine: number;
    endLine: number;
    pulseId: number;
    focusEditor?: boolean;
    label?: string;
    kind?: string;
    mode?: 'selected' | 'hover';
    scroll?: boolean;
  } | null;
  onCursorLineChange?: (
    cellId: string,
    line: number,
    selection?: readonly [number, number],
  ) => void;
  onClearOutputs: (cellId: string) => void;
  onZoomImage: (src: string) => void;
  onPinOutput: (cellId: string) => void;
  onChangeCellParams?: (
    cellId: string,
    nextParams: Record<string, DataScalarValue>,
    autoRun: boolean,
  ) => void;
  onInspectBusVar?: (varName: string) => void;
  pinnedOutputCellId: string | null;
  nested?: boolean;
  hideSource?: boolean;
  hideChartOutputs?: boolean;
}

export const CodeLabCellRow = memo(function CodeLabCellRow({
  cell,
  index,
  totalCells,
  isFocused,
  isEditing,
  hydrated,
  theme,
  canSendToShell,
  canSendToAgent,
  liveSourceMapRef,
  onSelectCell,
  onRequestHydrate,
  onCommitSource,
  onChangeLanguage,
  onChangeStdin,
  dbConnections = [],
  onChangeSqlConfig,
  onCancelSqlCell,
  onChangeSqlPage,
  onToggleMarkdownEdit,
  onStartMarkdownEdit,
  onEditorFocus,
  onEditorBlur,
  onRunCell,
  onEscapeCommandMode,
  onSendToShell,
  onSendToAgent,
  onMoveCell,
  onDeleteCell,
  onDuplicateCell,
  onInsertCellBelow,
  onExportCellToStudy,
  onOpenCellLogicGraph,
  highlightRange,
  onCursorLineChange,
  onClearOutputs,
  onZoomImage,
  onPinOutput,
  onChangeCellParams,
  onInspectBusVar,
  pinnedOutputCellId,
  nested = false,
  hideSource = false,
  hideChartOutputs = false,
}: CodeLabCellRowProps) {
  const [copiedSource, setCopiedSource] = useState(false);
  const appearance = useCodeLabAppearance();
  const isJupyterPrompt = appearance.jupyterPromptStyle === 'jupyter';

  const hasErr = cell.outputs.some((o) => o.kind === 'error');
  const isMarkdown = cell.kind === 'markdown';
  const isMarkdownPreview = isMarkdown && !isEditing;
  const isLegacyStarterNote = LEGACY_STARTER_NOTES.has(cell.source);
  const isStale =
    !isMarkdown &&
    cell.lastExecutedSource !== undefined &&
    cell.lastExecutedSource !== cell.source;
  const durationText = formatDurationCompact(cell.durationMs);
  const visibleOutputs = hideChartOutputs
    ? cell.outputs.filter(
        (output) =>
          output.kind !== 'image/png' && output.kind !== 'image/svg+xml',
      )
    : cell.outputs;
  const execLabel = isMarkdown
    ? 'MD'
    : isJupyterPrompt
      ? cell.status === 'running'
        ? 'In [*]:'
        : cell.executionCount !== null
          ? `In [${cell.executionCount}]:`
          : 'In [ ]:'
      : cell.status === 'running'
        ? '[*]'
        : cell.executionCount !== null
          ? `[${cell.executionCount}]`
          : `[${index + 1}]`;

  return (
    <article
      data-cell-id={cell.id}
      className={`codelab-cell is-${cell.kind} is-${cell.status}${isFocused ? ' is-cell-focused' : ''}${highlightRange ? (highlightRange.mode === 'hover' ? ' is-lg-preview-cell' : ' is-lg-located-cell') : ''}${isMarkdownPreview ? ' is-md-preview-mode' : ''}${nested ? ` is-nested-subblock is-lang-${isMarkdown ? 'md' : cell.language}` : ''}${hideSource && !isMarkdown ? ' is-source-hidden' : ''}`}
      onMouseDown={() => onSelectCell(cell.id)}
    >
      {cell.status === 'running' && (
        <div className="codelab-cell-progress" aria-hidden="true" />
      )}

      {/* Slim 36px execution rail: [n] + hover run glyph */}
      <div className="codelab-cell-gutter">
        {!isMarkdown ? (
          <button
            type="button"
            className="codelab-gutter-run-btn"
            onClick={(e) => {
              e.stopPropagation();
              onRunCell(cell.id, false);
            }}
            disabled={cell.status === 'running'}
            title={`运行第 ${index + 1} 格 (Ctrl+Enter)`}
            aria-label={`运行第 ${index + 1} 格`}
          >
            <span className="codelab-cell-prompt">{execLabel}</span>
            <span className="codelab-gutter-play-glyph" aria-hidden="true">
              <LabPlayIcon size={11.5} />
            </span>
          </button>
        ) : (
          <span className="codelab-cell-prompt is-md">MD</span>
        )}
      </div>

      {/* Main Paper-Stream Content */}
      <div className="codelab-cell-body">
        {/* Integrated 30px Institutional Cell Chrome Strip */}
        <div className="cl-cell-chrome" role="toolbar" aria-label="单元格操作">
          <div className="cl-cell-chrome-left">
            {!isMarkdown ? (
              <CodeLabDropdown
                align="left"
                menuMinWidth={184}
                triggerClassName="cl-lang-trigger"
                triggerTitle="切换此格执行语言"
                trigger={
                  <>
                    <CodeLanguageIcon
                      language={cell.language}
                      size={14}
                      className="cl-lang-icon"
                    />
                    <span>{LANG_LABEL[cell.language]}</span>
                    <LabChevronDownIcon size={9.5} />
                  </>
                }
              >
                {(close) =>
                  (['python', 'sql', 'r', 'c', 'cpp'] as const).map(
                    (langOpt) => (
                      <CodeLabMenuItem
                        key={langOpt}
                        label={LANG_FULL[langOpt]}
                        icon={<CodeLanguageIcon language={langOpt} size={14} />}
                        active={cell.language === langOpt}
                        onSelect={() => {
                          onChangeLanguage(cell.id, langOpt);
                          close();
                        }}
                      />
                    ),
                  )
                }
              </CodeLabDropdown>
            ) : (
              <span className="cl-cell-note-kicker">
                <CodeLanguageIcon
                  language="markdown"
                  size={13}
                  className="cl-lang-icon"
                />
                <span>NOTE</span>
              </span>
            )}

            {!isMarkdown && (
              <span
                className={`cl-cell-telemetry is-${cell.status}`}
                role="status"
              >
                <span className="cl-telemetry-dot" aria-hidden="true" />
                <span>
                  {cell.status === 'running'
                    ? '运行中…'
                    : cell.status === 'error'
                      ? '执行异常'
                      : durationText || '就绪'}
                </span>
              </span>
            )}

            {isStale && (
              <span
                className="cl-stale-tag"
                title="源码在上次运行后已改动，建议重新运行以刷新结果"
              >
                未重跑
              </span>
            )}
          </div>

          <div className="cl-cell-chrome-right">
            {isMarkdown ? (
              <button
                type="button"
                className="cl-chrome-btn"
                onClick={(e) => {
                  e.stopPropagation();
                  onToggleMarkdownEdit(cell.id);
                }}
                title={isEditing ? '完成预览' : '编辑 Markdown 笔记'}
              >
                <LabEditIcon size={11} />
                <span>{isEditing ? '预览' : '编辑'}</span>
              </button>
            ) : (
              <>
                <button
                  type="button"
                  className="cl-chrome-btn is-run"
                  onClick={(e) => {
                    e.stopPropagation();
                    onRunCell(cell.id, false);
                  }}
                  disabled={cell.status === 'running'}
                  title="运行此格 (Ctrl+Enter)"
                >
                  <LabPlayIcon size={10.5} />
                  <span>运行</span>
                </button>
                {hasErr && canSendToAgent && (
                  <button
                    type="button"
                    className="cl-chrome-btn is-debug"
                    onClick={(e) => {
                      e.stopPropagation();
                      onSendToAgent(cell.id);
                    }}
                    title="发送报错给 Agent 诊断"
                  >
                    <LabSparkIcon size={11} />
                    <span>诊断</span>
                  </button>
                )}
              </>
            )}

            {onOpenCellLogicGraph && !isMarkdown && cell.source.trim() && (
              <button
                type="button"
                className="cl-chrome-btn"
                onClick={(e) => {
                  e.stopPropagation();
                  onOpenCellLogicGraph(cell.id);
                }}
                title="在右侧栏/下窗口展开单格交互代码逻辑图"
              >
                <LabGraphIcon size={11} />
                <span>逻辑图</span>
              </button>
            )}

            <button
              type="button"
              className="cl-chrome-btn is-icon"
              onClick={(e) => {
                e.stopPropagation();
                const src =
                  liveSourceMapRef.current.get(cell.id) ?? cell.source;
                void navigator.clipboard?.writeText(src).then(() => {
                  setCopiedSource(true);
                  window.setTimeout(() => setCopiedSource(false), 1200);
                });
              }}
              title="复制单元格源码"
              aria-label="复制单元格源码"
            >
              {copiedSource ? (
                <LabCheckIcon size={11} />
              ) : (
                <LabCopyIcon size={11} />
              )}
            </button>

            <CodeLabDropdown
              align="right"
              menuMinWidth={168}
              triggerClassName="cl-chrome-btn is-icon"
              triggerTitle="更多单元格操作"
              triggerAriaLabel="更多单元格操作"
              trigger={<LabMoreIcon size={12} />}
            >
              {(close) => (
                <>
                  {!isMarkdown && canSendToShell && (
                    <CodeLabMenuItem
                      label="在右侧终端运行"
                      icon={<LabTerminalOutIcon size={11} />}
                      onSelect={() => {
                        onSendToShell(cell.id);
                        close();
                      }}
                    />
                  )}
                  {onDuplicateCell && (
                    <CodeLabMenuItem
                      label="克隆此格"
                      icon={<LabCopyIcon size={11} />}
                      onSelect={() => {
                        onDuplicateCell(cell.id);
                        close();
                      }}
                    />
                  )}
                  {onExportCellToStudy &&
                    (cell.outputs.length > 0 ||
                      Boolean(cell.origin) ||
                      isMarkdown) && (
                      <CodeLabMenuItem
                        label="记入知识库笔记"
                        icon={<LabNoteIcon size={11} />}
                        onSelect={() => {
                          onExportCellToStudy(cell.id, 'knowledge');
                          close();
                        }}
                      />
                    )}
                  {(index > 0 || index < totalCells - 1) && (
                    <div className="cl-menu-sep" />
                  )}
                  {index > 0 && (
                    <CodeLabMenuItem
                      label="上移一格"
                      icon={<LabArrowUpIcon size={11} />}
                      onSelect={() => {
                        onMoveCell(cell.id, 'up');
                        close();
                      }}
                    />
                  )}
                  {index < totalCells - 1 && (
                    <CodeLabMenuItem
                      label="下移一格"
                      icon={<LabArrowDownIcon size={11} />}
                      onSelect={() => {
                        onMoveCell(cell.id, 'down');
                        close();
                      }}
                    />
                  )}
                  {totalCells > 1 && (
                    <>
                      <div className="cl-menu-sep" />
                      <CodeLabMenuItem
                        label="删除此格"
                        hint="dd"
                        danger
                        icon={<LabTrashIcon size={11} />}
                        onSelect={() => {
                          onDeleteCell(cell.id);
                          close();
                        }}
                      />
                    </>
                  )}
                </>
              )}
            </CodeLabDropdown>
          </div>
        </div>

        {/* Cell Editor or Seamless Markdown Research Prose */}
        {cell.origin && (
          <div className="codelab-cell-origin" title={cell.origin.reference}>
            <span>
              {cell.origin.kind === 'epub'
                ? 'EPUB'
                : cell.origin.kind === 'pdf'
                  ? 'PDF'
                  : '思维导图'}
            </span>
            <strong>{cell.origin.title}</strong>
            <span>{cell.origin.locator}</span>
          </div>
        )}
        {isMarkdownPreview ? (
          <div
            className="codelab-md-preview"
            onDoubleClick={() => onStartMarkdownEdit(cell.id)}
          >
            {isLegacyStarterNote ? (
              <details
                className="codelab-legacy-help"
                onDoubleClick={(event) => event.stopPropagation()}
              >
                <summary>旧版上手说明 · 展开查看</summary>
                <BookProseView content={cell.source} />
              </details>
            ) : (
              <BookProseView content={cell.source || '*双击编辑研究笔记…*'} />
            )}
          </div>
        ) : !hideSource ? (
          <CodeLabEditor
            cellId={cell.id}
            value={cell.source}
            language={cell.language}
            kind={cell.kind}
            theme={theme}
            hydrated={hydrated}
            shouldFocus={isEditing && isFocused}
            liveSourceMapRef={liveSourceMapRef}
            onRequestHydrate={onRequestHydrate}
            onCommitChange={onCommitSource}
            onFocus={onEditorFocus}
            onBlur={onEditorBlur}
            onRunAndAdvance={(id) => onRunCell(id, true)}
            onRunInPlace={(id) => onRunCell(id, false)}
            onEscapeToCommandMode={onEscapeCommandMode}
            highlightRange={highlightRange}
            onCursorLineChange={onCursorLineChange}
          />
        ) : null}

        {/* Institutional SQL Command Ribbon (replaces native <select> form strip) */}
        {!hideSource &&
          !isMarkdown &&
          cell.language === 'sql' &&
          onChangeSqlConfig && (
            <SqlCommandRibbon
              cellId={cell.id}
              sqlConnectionId={cell.sqlConnectionId}
              sqlResultVar={cell.sqlResultVar}
              sqlPageSize={cell.sqlPageSize}
              sqlAttachDbIds={cell.sqlAttachDbIds}
              dbConnections={dbConnections}
              isRunning={cell.status === 'running'}
              onChangeSqlConfig={onChangeSqlConfig}
              onCancelSqlCell={onCancelSqlCell}
              onInspectBusVar={onInspectBusVar}
            />
          )}

        {/* C / C++ Stdin Input Strip */}
        {!hideSource &&
          !isMarkdown &&
          (cell.language === 'c' || cell.language === 'cpp') && (
            <div className="codelab-stdin-row">
              <span className="codelab-stdin-label">STDIN</span>
              <input
                type="text"
                className="codelab-stdin-input"
                value={cell.stdinInput}
                onChange={(e) => onChangeStdin(cell.id, e.target.value)}
                placeholder="可选：传递给 scanf / cin 的标准输入…"
              />
            </div>
          )}

        {/* Structured Output Well */}
        {visibleOutputs.length > 0 &&
          (!hideChartOutputs && pinnedOutputCellId === cell.id ? (
            <div className="codelab-output-docked-note">
              <span>
                输出已固定到侧栏 · {cell.outputs.length} 项 ·{' '}
                {formatDurationCompact(cell.durationMs)}
              </span>
              <button type="button" onClick={() => onPinOutput(cell.id)}>
                取消固定
              </button>
            </div>
          ) : (
            <CellOutputList
              cellId={cell.id}
              outputs={visibleOutputs}
              durationMs={cell.durationMs}
              stage={cell.stage}
              theme={theme}
              cellParams={cell.paramValues}
              onClearOutputs={onClearOutputs}
              onZoomImage={onZoomImage}
              onPinOutput={hideChartOutputs ? undefined : onPinOutput}
              stale={Boolean(
                cell.lastExecutedSource !== undefined &&
                cell.lastExecutedSource !== cell.source,
              )}
              isRunning={cell.status === 'running'}
              onChangeSqlPage={
                cell.language === 'sql' ? onChangeSqlPage : undefined
              }
              onChangeCellParams={onChangeCellParams}
              onInspectBusVar={onInspectBusVar}
            />
          ))}

        {/* Quiet hover inter-cell insertion affordance */}
        {onInsertCellBelow && (
          <div
            className="codelab-cell-insert-divider"
            aria-label="在此单元格下方插入"
          >
            <button
              type="button"
              className="codelab-cell-insert-btn"
              onClick={(e) => {
                e.stopPropagation();
                onInsertCellBelow(cell.id, 'code');
              }}
              title="在此格下方插入代码格"
            >
              <LabPlusIcon size={10} />
              <span>代码</span>
            </button>
            <button
              type="button"
              className="codelab-cell-insert-btn"
              onClick={(e) => {
                e.stopPropagation();
                onInsertCellBelow(cell.id, 'markdown');
              }}
              title="在此格下方插入笔记格"
            >
              <LabNoteIcon size={10} />
              <span>笔记</span>
            </button>
          </div>
        )}
      </div>
    </article>
  );
});
