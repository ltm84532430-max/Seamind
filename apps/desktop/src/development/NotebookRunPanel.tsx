import { useMemo, useState } from 'react';
import {
  NOTEBOOK_PHASE_LABEL,
  notebookPhaseTotals,
  type NotebookCellTiming,
  type NotebookPerformanceReport,
  type NotebookPhase,
} from '../terminal/codelab-performance';
import { CodePreview } from './CodePreview';
import { CodeLanguageIcon } from './DevelopmentFileIcon';
import { AtlasIcon } from './architecture/ArchitectureIcon';
import './notebook-run.css';

const phases = Object.keys(NOTEBOOK_PHASE_LABEL) as NotebookPhase[];
const languageNames = {
  python: 'Python',
  sql: 'SQL',
  c: 'C',
  cpp: 'C++',
  r: 'R',
};

function cellSource(cell: NotebookCellTiming) {
  return (
    [
      cell.connection,
      cell.resultVar,
      cell.rows === undefined ? null : `${cell.rows} 行预览`,
    ]
      .filter(Boolean)
      .join(' · ') ||
    cell.groupTitle ||
    '—'
  );
}

function ms(value: number | undefined) {
  return value === undefined
    ? '—'
    : value >= 1000
      ? `${(value / 1000).toFixed(2)} s`
      : `${value.toFixed(value < 10 ? 2 : 1)} ms`;
}

export function readNotebookReport(
  raw: unknown,
): NotebookPerformanceReport | null {
  const doc = raw as Partial<NotebookPerformanceReport> | null;
  return doc?.notebookProfileVersion === 1 &&
    Array.isArray(doc.cells) &&
    doc.cells.every(
      (cell) => cell?.phases && typeof cell.durationMs === 'number',
    ) &&
    typeof doc.durationMs === 'number' &&
    typeof doc.title === 'string' &&
    Array.isArray(doc.context?.connections) &&
    Array.isArray(doc.context?.mountedFiles)
    ? (doc as NotebookPerformanceReport)
    : null;
}

export function NotebookRunPanel({
  report,
}: {
  report: NotebookPerformanceReport;
}) {
  const [cellIndex, setCellIndex] = useState<number>();
  const [byDuration, setByDuration] = useState(false);
  const cells = useMemo(
    () =>
      byDuration
        ? [...report.cells].sort((a, b) => b.durationMs - a.durationMs)
        : report.cells,
    [report.cells, byDuration],
  );
  const failed = report.cells.find((cell) => !cell.ok);
  const selected =
    report.cells.find((cell) => cell.index === cellIndex) ?? failed;
  const totals = useMemo(
    () => notebookPhaseTotals(report.cells),
    [report.cells],
  );
  const ranked = phases
    .filter((phase) => totals[phase] !== undefined)
    .sort((a, b) => totals[b]! - totals[a]!);
  const largest = ranked[0];
  const phaseTotal = ranked.reduce(
    (sum, key) => sum + Math.max(0, totals[key]!),
    0,
  );

  return (
    <section className="dev-notebook-profile" aria-label="实验本性能录制">
      <div className="dev-profile-summary">
        <div className="dev-profile-metrics">
          <div>
            <span>总耗时</span>
            <strong>{ms(report.durationMs)}</strong>
          </div>
          <div>
            <span>已录制单元格</span>
            <strong>
              {report.cells.length} / {report.plannedCells}
            </strong>
          </div>
          <div>
            <span>最耗时阶段</span>
            <strong>{largest ? NOTEBOOK_PHASE_LABEL[largest] : '—'}</strong>
          </div>
          <div className="dev-profile-scope">
            <span>执行范围</span>
            <strong title={report.scope}>{report.scope}</strong>
          </div>
        </div>
        {ranked.length > 0 && (
          <>
            <div className="dev-phase-track" aria-hidden="true">
              {ranked.map((key) => (
                <span
                  key={key}
                  data-phase={key}
                  title={NOTEBOOK_PHASE_LABEL[key] + ' · ' + ms(totals[key])}
                  style={{
                    width: phaseTotal
                      ? (Math.max(0, totals[key]!) / phaseTotal) * 100 + '%'
                      : 0,
                  }}
                />
              ))}
            </div>
            <div className="dev-phase-legend" aria-label="耗时阶段">
              {ranked.map((key) => (
                <span key={key} data-phase={key}>
                  {NOTEBOOK_PHASE_LABEL[key]} <strong>{ms(totals[key])}</strong>
                </span>
              ))}
            </div>
          </>
        )}
      </div>
      {failed && (
        <p className="dev-message dev-negative">
          第 {failed.index} 格 · {failed.error || '执行失败'}
        </p>
      )}
      <div className="dev-profile-tools">
        <details>
          <summary>
            <AtlasIcon name="down" />
            执行环境、数据连接与计时说明
          </summary>
          <div className="dev-profile-context">
            <div>执行范围 · {report.scope}</div>
            <div>
              {report.mode === 'reference' ? '参考副本内核' : '原实验本内核'}
            </div>
            <div>
              <CodeLanguageIcon language="python" />
              Python · {report.context.python}
            </div>
            {report.context.r && (
              <div>
                <CodeLanguageIcon language="r" />R · {report.context.r}
              </div>
            )}
            {report.context.cwd && (
              <div>
                <AtlasIcon name="folder" />
                工作目录 · {report.context.cwd}
              </div>
            )}
            {report.context.connections.map((item) => (
              <div key={item.id}>
                <AtlasIcon name="db" />
                数据库 · {item.name} · {item.dbType}
              </div>
            ))}
            {report.context.mountedFiles.map((file) => (
              <div key={`${file.alias}:${file.path}`}>
                <AtlasIcon name="file" />
                挂载 · {file.alias} · {file.path}
              </div>
            ))}
            <p className="dev-muted">
              阶段条按各阶段累计耗时的占比分配。查询与取数包含客户端等待和结果读取。DuckDB
              导出 Parquet
              时会执行导出查询，计入结果导出。代码执行扣除了已识别的子阶段。R、C/C++
              和 Pyodide 目前记录单元格总耗时。
            </p>
          </div>
        </details>
        <label className="dev-check">
          <input
            type="checkbox"
            checked={byDuration}
            onChange={(event) => setByDuration(event.target.checked)}
          />
          按耗时排序
        </label>
      </div>
      <div
        className="dev-data-table-wrap dev-profile-scroll"
        tabIndex={0}
        role="region"
        aria-label="单元格耗时明细"
      >
        <table
          className="dev-data-table dev-profile-table"
          aria-label="按单元格查看耗时"
        >
          <colgroup>
            <col className="profile-cell-col" />
            <col />
            <col className="profile-time-col" span={6} />
            <col className="profile-timeline-col" />
            <col className="profile-status-col" />
          </colgroup>
          <thead>
            <tr>
              <th scope="col">单元格</th>
              <th scope="col">来源 / 结果</th>
              <th scope="col">起点</th>
              <th scope="col">总耗时</th>
              <th scope="col">查询与取数</th>
              <th scope="col">数据传递</th>
              <th scope="col">代码执行</th>
              <th scope="col">图表</th>
              <th scope="col">时间轴</th>
              <th scope="col">状态</th>
            </tr>
          </thead>
          <tbody>
            {cells.map((cell) => {
              const source = cellSource(cell);
              const language = languageNames[cell.language] ?? cell.language;
              return (
                <tr
                  key={`${cell.index}:${cell.id}`}
                  className={
                    selected?.index === cell.index ? 'is-current' : undefined
                  }
                >
                  <td>
                    <button
                      type="button"
                      className="dev-profile-open"
                      title={`查看第 ${cell.index} 格 · ${language}`}
                      aria-pressed={selected?.index === cell.index}
                      onClick={() => setCellIndex(cell.index)}
                    >
                      <CodeLanguageIcon language={cell.language} />第{' '}
                      {cell.index} 格 <span>{language}</span>
                    </button>
                  </td>
                  <td title={source}>{source}</td>
                  <td className="dev-numeric">{ms(cell.startMs)}</td>
                  <td className="dev-numeric">{ms(cell.durationMs)}</td>
                  <td className="dev-numeric">{ms(cell.phases.dbQuery)}</td>
                  <td className="dev-numeric">{ms(cell.phases.transfer)}</td>
                  <td className="dev-numeric">{ms(cell.phases.code)}</td>
                  <td className="dev-numeric">{ms(cell.phases.render)}</td>
                  <td>
                    <div
                      className="dev-notebook-timeline"
                      title={`${ms(cell.startMs)} 起 · ${ms(cell.durationMs)}`}
                    >
                      <span
                        style={{
                          left: `${Math.min(100, (cell.startMs / Math.max(1, report.durationMs)) * 100)}%`,
                          width: `${Math.min(100, (cell.durationMs / Math.max(1, report.durationMs)) * 100)}%`,
                        }}
                      />
                    </div>
                  </td>
                  <td className={cell.ok ? 'dev-profile-ok' : 'dev-negative'}>
                    {cell.ok ? '完成' : '失败'}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {selected && (
        <section className="dev-profile-cell">
          <h3>
            <CodeLanguageIcon language={selected.language} />
            <span>
              第 {selected.index} 格 ·{' '}
              {selected.groupTitle ||
                languageNames[selected.language] ||
                selected.language}
            </span>
          </h3>
          {(selected.connection ||
            selected.resultVar ||
            selected.rows !== undefined) && (
            <p className="dev-muted">来源 / 结果 · {cellSource(selected)}</p>
          )}
          {selected.error && <p className="dev-negative">{selected.error}</p>}
          <div className="dev-phase-legend">
            {phases
              .filter((phase) => selected.phases[phase] !== undefined)
              .map((phase) => (
                <span key={phase} data-phase={phase}>
                  {NOTEBOOK_PHASE_LABEL[phase]}
                  <strong>{ms(selected.phases[phase])}</strong>
                </span>
              ))}
            {selected.codeCpuMs !== undefined && (
              <span>
                <AtlasIcon name="cpu" />
                Python 当前线程 CPU
                <strong>{ms(selected.codeCpuMs)}</strong>
              </span>
            )}
          </div>
          {selected.engine && (
            <p className="dev-muted">
              {selected.engine}
              {selected.exported
                ? ` · 已导出${selected.exportedRows == null ? '' : ` ${selected.exportedRows} 行`}`
                : ''}
            </p>
          )}
          {selected.driverPython && (
            <p className="dev-muted">SQL 驱动环境 · {selected.driverPython}</p>
          )}
          {!!selected.hotspots?.length && (
            <details className="dev-run-log dev-profile-hotspots" open>
              <summary>
                <AtlasIcon name="down" />
                Python 函数热点 · {selected.hotspots.length}
              </summary>
              <div
                className="dev-data-table-wrap"
                tabIndex={0}
                role="region"
                aria-label="Python 函数热点"
              >
                <table className="dev-data-table">
                  <colgroup>
                    <col />
                    <col span={3} className="profile-hotspot-time" />
                  </colgroup>
                  <thead>
                    <tr>
                      <th scope="col">函数</th>
                      <th scope="col">调用次数</th>
                      <th scope="col">自身耗时</th>
                      <th scope="col">含子调用</th>
                    </tr>
                  </thead>
                  <tbody>
                    {selected.hotspots.map((item) => (
                      <tr key={`${item.file}:${item.line}:${item.name}`}>
                        <td
                          title={
                            item.file
                              ? `${item.name} · ${item.file}:${item.line}`
                              : item.name
                          }
                        >
                          {item.name}
                          {item.file && (
                            <span className="dev-muted">
                              {' · '}
                              {item.file.split(/[/\\]/).at(-1)}:{item.line}
                            </span>
                          )}
                        </td>
                        <td className="dev-numeric">{item.calls}</td>
                        <td className="dev-numeric">{ms(item.selfMs)}</td>
                        <td className="dev-numeric">{ms(item.totalMs)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </details>
          )}
          <CodePreview text={selected.source} />
        </section>
      )}
    </section>
  );
}

export function NotebookRunComparison({
  before,
  after,
}: {
  before: NotebookPerformanceReport;
  after: NotebookPerformanceReport;
}) {
  const a = notebookPhaseTotals(before.cells);
  const b = notebookPhaseTotals(after.cells);
  const comparable =
    before.title === after.title &&
    before.scope === after.scope &&
    before.mode === after.mode &&
    before.status === 'success' &&
    after.status === 'success' &&
    before.plannedCells === after.plannedCells &&
    before.context.python === after.context.python &&
    before.context.r === after.context.r &&
    before.context.cwd === after.context.cwd &&
    JSON.stringify(before.context.connections) ===
      JSON.stringify(after.context.connections) &&
    JSON.stringify(before.context.mountedFiles) ===
      JSON.stringify(after.context.mountedFiles);
  return (
    <>
      {!comparable && (
        <p className="dev-muted">
          两次记录的范围、环境或完成情况不同，请结合实际执行内容解释耗时差异。
        </p>
      )}
      <table className="dev-data-table">
        <thead>
          <tr>
            <th>阶段</th>
            <th>基准</th>
            <th>对比</th>
            <th>差值</th>
          </tr>
        </thead>
        <tbody>
          {[
            {
              name: '总耗时',
              before: before.durationMs,
              after: after.durationMs,
            },
            ...phases
              .filter(
                (phase) => a[phase] !== undefined || b[phase] !== undefined,
              )
              .map((phase) => ({
                name: NOTEBOOK_PHASE_LABEL[phase],
                before: a[phase],
                after: b[phase],
              })),
          ].map((row) => (
            <tr key={row.name}>
              <td>{row.name}</td>
              <td>{ms(row.before)}</td>
              <td>{ms(row.after)}</td>
              <td>
                {row.before !== undefined && row.after !== undefined
                  ? `${row.after >= row.before ? '+' : '−'}${ms(Math.abs(row.after - row.before))}`
                  : '—'}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}
