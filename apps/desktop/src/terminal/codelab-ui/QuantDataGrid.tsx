import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import {
  LabChevronDownIcon,
  LabCopyIcon,
  LabDownloadIcon,
  LabLockIcon,
  LabPinIcon,
  LabSearchIcon,
  LabTrashIcon,
} from '../CodeLabIcons';
import {
  formatDurationCompact,
  formatTableToCsv,
  formatTableToMarkdown,
  type CodeLabTableOutput,
} from '../terminal-codelab-model';
import { CodeLabDropdown, CodeLabMenuItem } from './CodeLabDropdown';
import {
  abbreviateSqlType,
  computeQuantColumnSummary,
  computeVirtualWindow,
  formatQuantStatValue,
  formatTableToTsv,
} from './quant-grid-model';

/* ==========================================================================
   Seamind CodeLab — Institutional Quantitative Data Grid
   Features:
   - Single unified 34px header bar (eliminates duplicate OUT + engine toolbars)
   - 60fps virtualized row windowing (fixed 27px rows, zero 1000-row DOM bloat)
   - Tabular numeric right-alignment, crisp NULL pills, draggable column widths
   - Live O(N) column quick-stats footer (non-null%, distinct, min/avg/max)
   - Inline cell inspector + Export dropdown (CSV / Markdown / TSV)
   ========================================================================== */

const ROW_HEIGHT_PX = 27;
const DEFAULT_COL_WIDTH = 136;
const MIN_COL_WIDTH = 72;
const MAX_COL_WIDTH = 440;

export interface QuantDataGridProps {
  table: CodeLabTableOutput;
  durationMs?: number;
  stale?: boolean;
  pinned?: boolean;
  isRunning?: boolean;
  onChangePage?: (nextPage: number) => void;
  onPinOutput?: () => void;
  onClearOutputs?: () => void;
}

function engineBadgeColor(engine?: string): string {
  const e = (engine ?? '').toLowerCase();
  if (e.includes('postgres')) return '#2563eb';
  if (e.includes('duck')) return '#d97706';
  if (e.includes('mysql')) return '#0891b2';
  return '#64748b';
}

function shortEngineName(engine?: string): string {
  const e = (engine ?? '').trim();
  if (!e) return 'SQL';
  if (/postgres/i.test(e)) return 'PostgreSQL';
  if (/duckdb/i.test(e)) return 'DuckDB';
  if (/sqlite/i.test(e)) return 'SQLite';
  return e.slice(0, 18);
}

export const QuantDataGrid = memo(function QuantDataGrid({
  table,
  durationMs,
  stale = false,
  pinned = false,
  isRunning = false,
  onChangePage,
  onPinOutput,
  onClearOutputs,
}: QuantDataGridProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportH, setViewportH] = useState(320);
  const [filterText, setFilterText] = useState('');
  const [sortState, setSortState] = useState<{
    colIdx: number;
    dir: 'asc' | 'desc';
  } | null>(null);
  const [activeColIdx, setActiveColIdx] = useState<number>(0);
  const [selectedCell, setSelectedCell] = useState<{
    rowIdx: number;
    colIdx: number;
    colName: string;
    value: string;
  } | null>(null);
  const [colWidths, setColWidths] = useState<Record<number, number>>({});
  const [notice, setNotice] = useState<string | null>(null);

  const flashNotice = useCallback((msg: string) => {
    setNotice(msg);
    window.setTimeout(() => {
      setNotice((prev) => (prev === msg ? null : prev));
    }, 1500);
  }, []);

  // Keep viewport height measured for exact virtual windowing
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const sync = () => {
      if (el.clientHeight > 0) setViewportH(el.clientHeight);
    };
    sync();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(sync);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Reset vertical scroll when switching pages or filtering
  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = 0;
      setScrollTop(0);
    }
  }, [table.page, filterText]);

  const page = table.page ?? 1;
  const pageSize = table.pageSize ?? Math.max(table.rows.length, 100);
  const hasMore = Boolean(table.hasMore ?? table.truncated);
  const rowOffset = (page - 1) * pageSize;

  const colMeta = useMemo(
    () =>
      table.columns.map((col, idx) => {
        const abbr = abbreviateSqlType(col.dataType);
        return {
          ...col,
          idx,
          abbr: abbr.label,
          family: abbr.family,
        };
      }),
    [table.columns],
  );

  const displayRows = useMemo(() => {
    const q = filterText.trim().toLowerCase();
    let indexed = table.rows.map((row, idx) => ({ row, idx }));
    if (q) {
      indexed = indexed.filter(({ row }) =>
        row.some((v) => v != null && String(v).toLowerCase().includes(q)),
      );
    }
    if (sortState) {
      const { colIdx, dir } = sortState;
      const mult = dir === 'asc' ? 1 : -1;
      indexed = [...indexed].sort((a, b) => {
        const va = a.row[colIdx];
        const vb = b.row[colIdx];
        if (va == null && vb == null) return 0;
        if (va == null) return 1;
        if (vb == null) return -1;
        if (typeof va === 'number' && typeof vb === 'number') {
          return (va - vb) * mult;
        }
        return (
          String(va).localeCompare(String(vb), undefined, {
            numeric: true,
          }) * mult
        );
      });
    }
    return indexed;
  }, [table.rows, filterText, sortState]);

  const rawDisplayMatrix = useMemo(
    () => displayRows.map((x) => x.row),
    [displayRows],
  );

  const safeActiveCol =
    activeColIdx >= 0 && activeColIdx < colMeta.length ? activeColIdx : 0;

  const activeColSummary = useMemo(() => {
    if (colMeta.length === 0 || rawDisplayMatrix.length === 0) return null;
    return computeQuantColumnSummary(
      rawDisplayMatrix,
      safeActiveCol,
      colMeta[safeActiveCol]?.dataType,
    );
  }, [colMeta, rawDisplayMatrix, safeActiveCol]);

  const vWin = useMemo(
    () =>
      computeVirtualWindow(
        displayRows.length,
        scrollTop,
        viewportH,
        ROW_HEIGHT_PX,
        8,
      ),
    [displayRows.length, scrollTop, viewportH],
  );

  const visibleSlice = useMemo(
    () => displayRows.slice(vWin.startIndex, vWin.endIndex),
    [displayRows, vWin.endIndex, vWin.startIndex],
  );

  const toggleSort = (colIdx: number) => {
    setActiveColIdx(colIdx);
    setSortState((prev) => {
      if (!prev || prev.colIdx !== colIdx) return { colIdx, dir: 'asc' };
      if (prev.dir === 'asc') return { colIdx, dir: 'desc' };
      return null;
    });
  };

  const handleStartColResize = (
    e: ReactPointerEvent<HTMLSpanElement>,
    colIdx: number,
  ) => {
    e.preventDefault();
    e.stopPropagation();
    const startX = e.clientX;
    const th = (e.currentTarget as HTMLElement).parentElement;
    const startW =
      colWidths[colIdx] ??
      th?.getBoundingClientRect().width ??
      DEFAULT_COL_WIDTH;

    const onMove = (ev: PointerEvent) => {
      const nextW = Math.max(
        MIN_COL_WIDTH,
        Math.min(MAX_COL_WIDTH, Math.round(startW + (ev.clientX - startX))),
      );
      setColWidths((prev) => ({ ...prev, [colIdx]: nextW }));
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const handleCopyMarkdown = () => {
    const md = formatTableToMarkdown(table.columns, rawDisplayMatrix);
    if (!md) return;
    void navigator.clipboard
      ?.writeText(md)
      .then(() => flashNotice('已复制 Markdown'));
  };

  const handleCopyTsv = () => {
    const tsv = formatTableToTsv(table.columns, rawDisplayMatrix);
    if (!tsv) return;
    void navigator.clipboard
      ?.writeText(tsv)
      .then(() => flashNotice('已复制 TSV (可直贴 Excel)'));
  };

  const handleExportCsv = () => {
    const csv = formatTableToCsv(table.columns, rawDisplayMatrix);
    if (!csv) return;
    const blob = new Blob([`\uFEFF${csv}`], {
      type: 'text/csv;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `query_result_p${page}_${Date.now()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    flashNotice('已导出 CSV');
  };

  const durationText = formatDurationCompact(durationMs);

  return (
    <div className="cl-qgrid-root">
      {/* Unified Single-Layer 34px Institutional Grid Chrome */}
      <div className="cl-qgrid-head">
        <div className="cl-qgrid-meta">
          <span className="cl-qgrid-engine">
            <span
              className="cl-engine-dot"
              style={{ backgroundColor: engineBadgeColor(table.engine) }}
              aria-hidden="true"
            />
            <span>{shortEngineName(table.engine)}</span>
          </span>
          {table.readOnly && (
            <span className="cl-ro-tag" title="数据库会话级只读保护">
              <LabLockIcon size={9.5} />
              <span>只读</span>
            </span>
          )}
          <span className="cl-qgrid-shape">
            {displayRows.length === table.rows.length
              ? table.rows.length.toLocaleString('en-US')
              : `${displayRows.length.toLocaleString('en-US')}/${table.rows.length.toLocaleString('en-US')}`}{' '}
            × {table.columns.length}
          </span>
          {durationText && (
            <span className="cl-qgrid-timing">{durationText}</span>
          )}
          {(page > 1 || hasMore) && (
            <span className="cl-qgrid-page-tag">
              P{page}
              {hasMore ? '+' : ''}
            </span>
          )}
          {table.boundVar && (
            <span
              className="cl-qgrid-bus-pill"
              title={`结果已注入共享总线变量 ${table.boundVar}`}
            >
              → {table.boundVar}
              {table.exportedRows != null
                ? ` (${table.exportedRows.toLocaleString('en-US')})`
                : ''}
            </span>
          )}
          {stale && (
            <span
              className="cl-stale-tag"
              title="代码已改动，当前结果为上次运行快照"
            >
              未重跑
            </span>
          )}
          {notice && <span className="cl-qgrid-notice">{notice}</span>}
        </div>

        <div className="cl-qgrid-tools">
          {table.rows.length > 5 && (
            <div className="cl-qgrid-search">
              <LabSearchIcon size={11} />
              <input
                type="text"
                value={filterText}
                onChange={(e) => setFilterText(e.target.value)}
                placeholder="筛选…"
                aria-label="筛选当前页结果"
              />
              {filterText && (
                <button
                  type="button"
                  className="cl-qgrid-search-clear"
                  onClick={() => setFilterText('')}
                  aria-label="清除筛选"
                >
                  ×
                </button>
              )}
            </div>
          )}

          {onChangePage && (page > 1 || hasMore) && (
            <div className="cl-qgrid-pager" aria-label="分页切换">
              <button
                type="button"
                className="cl-qgrid-pager-btn"
                disabled={page <= 1 || isRunning}
                onClick={() => onChangePage(Math.max(1, page - 1))}
                title="上一页"
              >
                ‹
              </button>
              <span className="cl-qgrid-pager-num">P{page}</span>
              <button
                type="button"
                className="cl-qgrid-pager-btn"
                disabled={!hasMore || isRunning}
                onClick={() => onChangePage(page + 1)}
                title="下一页"
              >
                ›
              </button>
            </div>
          )}

          {table.columns.length > 0 && (
            <CodeLabDropdown
              align="right"
              menuMinWidth={168}
              triggerClassName="cl-qgrid-tool-btn"
              triggerTitle="导出或复制数据表"
              trigger={
                <>
                  <LabDownloadIcon size={11} />
                  <span>导出</span>
                  <LabChevronDownIcon size={9.5} />
                </>
              }
            >
              {(close) => (
                <>
                  <CodeLabMenuItem
                    label="导出 CSV 文件"
                    hint=".csv"
                    onSelect={() => {
                      handleExportCsv();
                      close();
                    }}
                  />
                  <CodeLabMenuItem
                    label="复制为 Markdown"
                    hint="MD"
                    onSelect={() => {
                      handleCopyMarkdown();
                      close();
                    }}
                  />
                  <CodeLabMenuItem
                    label="复制为 TSV (Excel)"
                    hint="TSV"
                    onSelect={() => {
                      handleCopyTsv();
                      close();
                    }}
                  />
                </>
              )}
            </CodeLabDropdown>
          )}

          {onPinOutput && (
            <button
              type="button"
              className={`cl-qgrid-icon-btn${pinned ? ' is-active' : ''}`}
              onClick={onPinOutput}
              aria-pressed={pinned}
              title={pinned ? '取消固定输出' : '固定到右侧独立对照栏'}
            >
              <LabPinIcon size={11.5} />
            </button>
          )}

          {onClearOutputs && (
            <button
              type="button"
              className="cl-qgrid-icon-btn is-danger"
              onClick={onClearOutputs}
              title="清空输出"
            >
              <LabTrashIcon size={11.5} />
            </button>
          )}
        </div>
      </div>

      {/* Virtualized High-Precision Quantitative Table */}
      {table.columns.length > 0 && (
        <div
          ref={scrollRef}
          className="cl-qgrid-scroll"
          onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
        >
          <table className="cl-qgrid-table">
            <thead>
              <tr>
                <th className="cl-qgrid-idx-col">#</th>
                {colMeta.map((col) => {
                  const activeSort =
                    sortState?.colIdx === col.idx ? sortState.dir : null;
                  const customW = colWidths[col.idx];
                  const isActiveCol = safeActiveCol === col.idx;
                  return (
                    <th
                      key={`${col.name}-${col.idx}`}
                      className={`cl-qgrid-th${col.family === 'num' ? ' is-num' : ''}${isActiveCol ? ' is-col-active' : ''}`}
                      style={
                        customW
                          ? { width: `${customW}px`, minWidth: `${customW}px` }
                          : undefined
                      }
                    >
                      <button
                        type="button"
                        className="cl-qgrid-th-btn"
                        onClick={() => toggleSort(col.idx)}
                        title={`${col.name} (${col.dataType || 'ANY'}) — 点击排序并查看列统计`}
                      >
                        <span className="cl-qgrid-th-name">
                          {col.name}
                          {activeSort === 'asc' && (
                            <span className="cl-qgrid-sort-arrow">↑</span>
                          )}
                          {activeSort === 'desc' && (
                            <span className="cl-qgrid-sort-arrow">↓</span>
                          )}
                        </span>
                        <span className={`cl-qgrid-th-type is-${col.family}`}>
                          {col.abbr}
                        </span>
                      </button>
                      <span
                        className="cl-qgrid-col-resizer"
                        onPointerDown={(e) => handleStartColResize(e, col.idx)}
                        title="拖动调整列宽"
                        aria-hidden="true"
                      />
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {displayRows.length === 0 ? (
                <tr>
                  <td
                    colSpan={table.columns.length + 1}
                    className="cl-qgrid-empty"
                  >
                    {filterText.trim()
                      ? '当前页无匹配筛选条件的行'
                      : '查询返回 0 行结果'}
                  </td>
                </tr>
              ) : (
                <>
                  {vWin.topSpacerPx > 0 && (
                    <tr className="cl-qgrid-spacer" aria-hidden="true">
                      <td
                        colSpan={table.columns.length + 1}
                        style={{ height: `${vWin.topSpacerPx}px` }}
                      />
                    </tr>
                  )}
                  {visibleSlice.map(({ row, idx: origIdx }) => (
                    <tr key={origIdx} className="cl-qgrid-row">
                      <td className="cl-qgrid-idx-col">
                        {rowOffset + origIdx + 1}
                      </td>
                      {colMeta.map((col) => {
                        const val = row[col.idx];
                        const isNull = val === null || val === undefined;
                        const isNum =
                          !isNull &&
                          (typeof val === 'number' || col.family === 'num');
                        const textVal = isNull ? 'NULL' : String(val);
                        const isSelected =
                          selectedCell?.rowIdx === origIdx &&
                          selectedCell?.colIdx === col.idx;
                        return (
                          <td
                            key={col.idx}
                            className={`cl-qgrid-td${isNull ? ' is-null' : isNum ? ' is-num' : ''}${isSelected ? ' is-selected' : ''}`}
                            title={textVal}
                            onClick={() => {
                              setActiveColIdx(col.idx);
                              setSelectedCell({
                                rowIdx: origIdx,
                                colIdx: col.idx,
                                colName: col.name,
                                value: textVal,
                              });
                            }}
                          >
                            {isNull ? (
                              <span className="cl-qgrid-null-pill">NULL</span>
                            ) : (
                              textVal
                            )}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                  {vWin.bottomSpacerPx > 0 && (
                    <tr className="cl-qgrid-spacer" aria-hidden="true">
                      <td
                        colSpan={table.columns.length + 1}
                        style={{ height: `${vWin.bottomSpacerPx}px` }}
                      />
                    </tr>
                  )}
                </>
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* Institutional 28px Summary & Selected-Cell Inspector Footer */}
      {colMeta.length > 0 && activeColSummary && (
        <div className="cl-qgrid-footer">
          <div className="cl-qgrid-stats">
            <span className="cl-qgrid-stat-col">
              {colMeta[safeActiveCol]?.name}
            </span>
            <span className="cl-qgrid-stat-item">
              非空{' '}
              <strong>
                {Math.round((1 - activeColSummary.nullRate) * 100)}%
              </strong>
            </span>
            <span className="cl-qgrid-stat-item">
              唯一{' '}
              <strong>
                {activeColSummary.distinctCount.toLocaleString('en-US')}
              </strong>
            </span>
            {activeColSummary.isNumeric &&
            activeColSummary.min !== undefined &&
            activeColSummary.max !== undefined &&
            activeColSummary.mean !== undefined ? (
              <>
                <span className="cl-qgrid-stat-item">
                  最小{' '}
                  <strong>{formatQuantStatValue(activeColSummary.min)}</strong>
                </span>
                <span className="cl-qgrid-stat-item">
                  均值{' '}
                  <strong>{formatQuantStatValue(activeColSummary.mean)}</strong>
                </span>
                <span className="cl-qgrid-stat-item">
                  最大{' '}
                  <strong>{formatQuantStatValue(activeColSummary.max)}</strong>
                </span>
              </>
            ) : activeColSummary.minText && activeColSummary.maxText ? (
              <span className="cl-qgrid-stat-item">
                区间{' '}
                <strong>
                  {activeColSummary.minText.slice(0, 18)} ~{' '}
                  {activeColSummary.maxText.slice(0, 18)}
                </strong>
              </span>
            ) : null}
          </div>

          {selectedCell && (
            <div className="cl-qgrid-cell-peek">
              <code className="cl-qgrid-cell-val" title={selectedCell.value}>
                {selectedCell.value}
              </code>
              <button
                type="button"
                className="cl-qgrid-peek-btn"
                onClick={() => {
                  void navigator.clipboard
                    ?.writeText(selectedCell.value)
                    .then(() => flashNotice('已复制单元格值'));
                }}
                title="复制当前选中单元格内容"
              >
                <LabCopyIcon size={10} />
              </button>
              <button
                type="button"
                className="cl-qgrid-peek-btn"
                onClick={() => setSelectedCell(null)}
                title="取消选中"
              >
                ×
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
});
