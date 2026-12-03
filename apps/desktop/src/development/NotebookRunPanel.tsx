import { useState } from 'react';
import {
  NOTEBOOK_PHASE_LABEL,
  notebookPhaseTotals,
  type NotebookPerformanceReport,
  type NotebookPhase,
} from '../terminal/codelab-performance';
import { CodePreview } from './CodePreview';

const phases = Object.keys(NOTEBOOK_PHASE_LABEL) as NotebookPhase[];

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
  const cells = byDuration
    ? [...report.cells].sort((a, b) => b.durationMs - a.durationMs)
    : report.cells;
  const failed = report.cells.find((cell) => !cell.ok);
  const selected =
    report.cells.find((cell) => cell.index === cellIndex) ?? failed;
  const totals = notebookPhaseTotals(report.cells);
  const ranked = phases
    .filter((phase) => totals[phase] !== undefined)
    .sort((a, b) => totals[b]! - totals[a]!);
  const largest = ranked[0];

  return (
    <>
      <div className="dev-metrics">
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
          <span>耗时最大的阶段</span>
          <strong>{largest ? NOTEBOOK_PHASE_LABEL[largest] : '—'}</strong>
        </div>
        <div>
          <span>执行范围</span>
          <strong>{report.scope}</strong>
        </div>
      </div>
      {failed && (
        <p className="dev-message dev-negative">
          第 {failed.index} 格 · {failed.error || '执行失败'}
        </p>
      )}
      <div className="dev-profile-phases" aria-label="耗时阶段">
        {ranked.map((key) => (
          <div key={key}>
            <span>{NOTEBOOK_PHASE_LABEL[key]}</span>
            <strong>{ms(totals[key])}</strong>
          </div>
        ))}
      </div>
      <p className="dev-muted">
        查询与取数包含客户端等待和结果读取。DuckDB 导出 Parquet
        时会执行导出查询，计入结果导出。代码执行扣除了已识别的子阶段。R、C/C++
        和 Pyodide 目前记录单元格总耗时。
      </p>
      <details className="dev-run-log">
        <summary>执行环境与数据连接</summary>
        <div className="dev-profile-context">
          <div>
            {report.mode === 'reference' ? '参考副本内核' : '原实验本内核'}
          </div>
          <div>Python · {report.context.python}</div>
          {report.context.r && <div>R · {report.context.r}</div>}
          {report.context.cwd && <div>工作目录 · {report.context.cwd}</div>}
          {report.context.connections.map((item) => (
            <div key={item.id}>
              数据库 · {item.name} · {item.dbType}
            </div>
          ))}
          {report.context.mountedFiles.map((file) => (
            <div key={`${file.alias}:${file.path}`}>
              挂载 · {file.alias} · {file.path}
            </div>
          ))}
        </div>
      </details>
      <div className="dev-toolbar">
        <label className="dev-check">
          <input
            type="checkbox"
            checked={byDuration}
            onChange={(event) => setByDuration(event.target.checked)}
          />
          按耗时排序
        </label>
      </div>
      <div className="dev-data-table-wrap">
        <table className="dev-data-table">
          <thead>
            <tr>
              <th>单元格</th>
              <th>来源 / 结果</th>
              <th>起点</th>
              <th>总耗时</th>
              <th>查询与取数</th>
              <th>数据传递</th>
              <th>代码执行</th>
              <th>图表</th>
              <th>时间轴</th>
              <th>状态</th>
            </tr>
          </thead>
          <tbody>
            {cells.map((cell) => (
              <tr
                key={`${cell.index}:${cell.id}`}
                className={
                  selected?.index === cell.index ? 'is-current' : undefined
                }
              >
                <td>
                  <button
                    type="button"
                    onClick={() => setCellIndex(cell.index)}
                  >
                    第 {cell.index} 格 · {cell.language.toUpperCase()}
                  </button>
                </td>
                <td>
                  {[
                    cell.connection,
                    cell.resultVar,
                    cell.rows === undefined ? null : `${cell.rows} 行预览`,
                  ]
                    .filter(Boolean)
                    .join(' · ') ||
                    cell.groupTitle ||
                    '—'}
                </td>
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
                <td className={cell.ok ? undefined : 'dev-negative'}>
                  {cell.ok ? '完成' : '失败'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {selected && (
        <section className="dev-profile-cell">
          <h3>
            第 {selected.index} 格 ·{' '}
            {selected.groupTitle || selected.language.toUpperCase()}
          </h3>
          {selected.error && <p className="dev-negative">{selected.error}</p>}
          <div className="dev-profile-phases">
            {phases
              .filter((phase) => selected.phases[phase] !== undefined)
              .map((phase) => (
                <div key={phase}>
                  <span>{NOTEBOOK_PHASE_LABEL[phase]}</span>
                  <strong>{ms(selected.phases[phase])}</strong>
                </div>
              ))}
            {selected.codeCpuMs !== undefined && (
              <div>
                <span>Python 当前线程 CPU</span>
                <strong>{ms(selected.codeCpuMs)}</strong>
              </div>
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
            <details className="dev-run-log" open>
              <summary>Python 函数热点</summary>
              <table className="dev-data-table">
                <thead>
                  <tr>
                    <th>函数</th>
                    <th>调用次数</th>
                    <th>自身耗时</th>
                    <th>含子调用</th>
                  </tr>
                </thead>
                <tbody>
                  {selected.hotspots.map((item) => (
                    <tr key={`${item.file}:${item.line}:${item.name}`}>
                      <td title={`${item.file}:${item.line}`}>
                        {item.name}{' '}
                        {item.file &&
                          `· ${item.file.split(/[/\\]/).at(-1)}:${item.line}`}
                      </td>
                      <td>{item.calls}</td>
                      <td>{ms(item.selfMs)}</td>
                      <td>{ms(item.totalMs)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </details>
          )}
          <CodePreview text={selected.source} />
        </section>
      )}
    </>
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
