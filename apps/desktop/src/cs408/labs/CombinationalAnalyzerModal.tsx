import { useCallback, useEffect, useState } from 'react';
import {
  edaAnalyzeCircuit,
  edaAnalyzeTruthTable,
  edaParseExpression,
  edaSynthesizeCircuit,
  type CombinationalAnalysis,
  type EdaProject,
  type KMapGrid,
  type KMapLoop,
  type SynthesisMode,
  type TruthCell,
  type TruthTableOutput,
} from '../engines/eda-client';
import {
  LabDivider,
  LabPaneHeader,
  LabToolGroup,
} from '../components/LabChrome';

const LOOP_COLORS = [
  '#2563eb', // cobalt
  '#16a34a', // emerald
  '#d97706', // amber
  '#9333ea', // violet
  '#dc2626', // crimson
  '#0891b2', // cyan
] as const;

const CELL_W = 54;
const CELL_H = 42;
const LABEL_W = 46;
const LABEL_H = 30;

function cycleTruthCell(c: TruthCell): TruthCell {
  if (c === 'zero') return 'one';
  if (c === 'one') return 'dontcare';
  return 'zero';
}

function truthSymbol(c: TruthCell): string {
  switch (c) {
    case 'one':
      return '1';
    case 'dontcare':
      return 'X';
    case 'error':
      return 'E';
    default:
      return '0';
  }
}

/** Renders exact colored SVG rectangles (including toroidal wrap-around splits) for K-Map Prime Implicants. */
function renderLoopSegments(
  lp: KMapLoop,
  nRows: number,
  nCols: number,
  inset: number,
  color: string,
  highlighted: boolean,
  dimmed: boolean,
) {
  const rowSegs: Array<[number, number]> = lp.wrapsRow
    ? [
        [nRows - 1, 1],
        [0, 1],
      ]
    : [[lp.rowStart, lp.rowSpan]];
  const colSegs: Array<[number, number]> = lp.wrapsCol
    ? [
        [nCols - 1, 1],
        [0, 1],
      ]
    : [[lp.colStart, lp.colSpan]];

  return rowSegs.flatMap(([r0, rs], ri) =>
    colSegs.map(([c0, cs], ci) => {
      const x = LABEL_W + c0 * CELL_W + inset;
      const y = LABEL_H + r0 * CELL_H + inset;
      const w = cs * CELL_W - inset * 2;
      const h = rs * CELL_H - inset * 2;
      return (
        <rect
          key={`${lp.implicantIndex}-${ri}-${ci}`}
          x={x}
          y={y}
          width={Math.max(8, w)}
          height={Math.max(8, h)}
          rx={8}
          fill={color}
          fillOpacity={highlighted ? 0.22 : dimmed ? 0.03 : 0.1}
          stroke={color}
          strokeWidth={highlighted ? 2.5 : 1.7}
          strokeOpacity={dimmed ? 0.22 : 0.92}
          strokeDasharray={lp.wrapsRow || lp.wrapsCol ? '5 2.5' : undefined}
          style={{ pointerEvents: 'none', transition: 'all 120ms ease' }}
        />
      );
    }),
  );
}

function InteractiveKMap({
  grid,
  hoveredLoopIdx,
  onToggleCell,
}: {
  grid: KMapGrid;
  hoveredLoopIdx: number | null;
  onToggleCell: (rowIndex: number) => void;
}) {
  const nRows = grid.cells.length;
  const nCols = grid.cells[0]?.length ?? 0;
  const svgW = LABEL_W + nCols * CELL_W + 10;
  const svgH = LABEL_H + nRows * CELL_H + 10;

  return (
    <svg
      viewBox={`0 0 ${svgW} ${svgH}`}
      className="cs-kmap-svg"
      style={{ width: Math.min(320, svgW * 1.15), height: 'auto' }}
    >
      {/* Top-left axis slash header */}
      <line
        x1={4}
        y1={4}
        x2={LABEL_W - 4}
        y2={LABEL_H - 4}
        className="cs-kmap-axis-line"
      />
      <text x={LABEL_W - 6} y={13} textAnchor="end" className="cs-kmap-var-lbl">
        {grid.colVars.join('')}
      </text>
      <text
        x={7}
        y={LABEL_H - 5}
        textAnchor="start"
        className="cs-kmap-var-lbl"
      >
        {grid.rowVars.join('')}
      </text>

      {/* Column Gray labels */}
      {grid.colLabels.map((lbl, ci) => (
        <text
          key={`cl-${ci}`}
          x={LABEL_W + ci * CELL_W + CELL_W / 2}
          y={LABEL_H - 8}
          textAnchor="middle"
          className="cs-kmap-gray-lbl cs-mono"
        >
          {lbl}
        </text>
      ))}

      {/* Row Gray labels */}
      {grid.rowLabels.map((lbl, ri) => (
        <text
          key={`rl-${ri}`}
          x={LABEL_W - 8}
          y={LABEL_H + ri * CELL_H + CELL_H / 2 + 4}
          textAnchor="end"
          className="cs-kmap-gray-lbl cs-mono"
        >
          {lbl}
        </text>
      ))}

      {/* Grid cells */}
      {grid.cells.map((row, ri) =>
        row.map((cell, ci) => {
          const x = LABEL_W + ci * CELL_W;
          const y = LABEL_H + ri * CELL_H;
          const isHigh = cell.value === 'one';
          const isDc = cell.value === 'dontcare';
          return (
            <g
              key={`c-${ri}-${ci}`}
              className="cs-kmap-cell-g"
              onClick={() => onToggleCell(cell.rowIndex)}
            >
              <rect
                x={x}
                y={y}
                width={CELL_W}
                height={CELL_H}
                className={`cs-kmap-cell-bg${isHigh ? ' is-one' : isDc ? ' is-dc' : ''}`}
              />
              <text
                x={x + 4}
                y={y + 11}
                className="cs-kmap-minterm-idx cs-mono"
              >
                m{cell.rowIndex}
              </text>
              <text
                x={x + CELL_W / 2}
                y={y + CELL_H / 2 + 6}
                textAnchor="middle"
                className={`cs-kmap-cell-val cs-mono${isHigh ? ' is-one' : isDc ? ' is-dc' : ''}`}
              >
                {truthSymbol(cell.value)}
              </text>
            </g>
          );
        }),
      )}

      {/* Colored Prime Implicant Loop Overlays */}
      {grid.loops.map((lp, idx) => {
        const color = LOOP_COLORS[lp.colorIndex % LOOP_COLORS.length];
        const inset = 4 + (idx % 4) * 3;
        const highlighted = hoveredLoopIdx === lp.implicantIndex;
        const dimmed = hoveredLoopIdx !== null && !highlighted;
        return renderLoopSegments(
          lp,
          nRows,
          nCols,
          inset,
          color,
          highlighted,
          dimmed,
        );
      })}
    </svg>
  );
}

function defaultTruthTable(numVars: number): {
  inputs: string[];
  outputs: TruthTableOutput[];
} {
  const names = ['A', 'B', 'C', 'D', 'E', 'F'].slice(0, numVars);
  const rows = 1 << numVars;
  const cells: TruthCell[] = Array.from({ length: rows }, (_, i) => {
    if (numVars === 3) {
      // Majority function (Cout of Full Adder)
      const pop = ((i >> 2) & 1) + ((i >> 1) & 1) + (i & 1);
      return pop >= 2 ? 'one' : 'zero';
    }
    if (numVars === 4) {
      // Classic 4-corner wrap-around + don't-care showcase: B'D' + ABC
      const a = (i >> 3) & 1;
      const b = (i >> 2) & 1;
      const c = (i >> 1) & 1;
      const d = i & 1;
      if (!b && !d) return 'one';
      if (a && b && c && d) return 'dontcare';
      if (a && b && c) return 'one';
      return 'zero';
    }
    return i === 1 || i === 2 ? 'one' : 'zero';
  });
  return { inputs: names, outputs: [{ name: 'F', cells }] };
}

export function CombinationalAnalyzerModal({
  sessionId,
  drillPath,
  onClose,
  onSynthesized,
}: {
  sessionId: string;
  drillPath: string[];
  onClose: () => void;
  onSynthesized: (project: EdaProject) => void;
}) {
  const [analysis, setAnalysis] = useState<CombinationalAnalysis | null>(null);
  const [activeOutIdx, setActiveOutIdx] = useState(0);
  const [exprInput, setExprInput] = useState("F = A'B + AB'");
  const [hoveredLoopIdx, setHoveredLoopIdx] = useState<number | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const runTableAnalysis = useCallback(
    async (inputs: string[], outputs: TruthTableOutput[]) => {
      setBusy(true);
      try {
        const res = await edaAnalyzeTruthTable(inputs, outputs);
        setAnalysis(res);
        setActiveOutIdx((prev) =>
          Math.min(prev, Math.max(0, res.results.length - 1)),
        );
        const active =
          res.results[Math.min(activeOutIdx, res.results.length - 1)];
        if (active) {
          setExprInput(`${active.name} = ${active.sopExpression}`);
        }
        setStatusMsg(null);
      } catch (err) {
        setStatusMsg(String(err));
      } finally {
        setBusy(false);
      }
    },
    [activeOutIdx],
  );

  const extractFromCanvas = useCallback(async () => {
    setBusy(true);
    try {
      const res = await edaAnalyzeCircuit(sessionId, drillPath);
      setAnalysis(res);
      setActiveOutIdx(0);
      if (res.results[0]) {
        setExprInput(
          `${res.results[0].name} = ${res.results[0].sopExpression}`,
        );
      }
      setStatusMsg(
        res.truncated
          ? '已从画布反推真值表（输入位超过 6 位，已自动截取前 6 位）。'
          : '已从当前 Rust 仿真电路实时反推真值表并完成 Q-M 化简。',
      );
    } catch {
      // Fallback to 4-variable K-map showcase if active canvas is sequential/no inputs
      const def = defaultTruthTable(4);
      await runTableAnalysis(def.inputs, def.outputs);
      setStatusMsg(
        '当前画布无纯组合输入/输出引脚，已载入 4 变量卡诺图演练模板。',
      );
    } finally {
      setBusy(false);
    }
  }, [sessionId, drillPath, runTableAnalysis]);

  useEffect(() => {
    void extractFromCanvas();
  }, [extractFromCanvas]);

  const handleToggleCell = (rowIndex: number) => {
    if (!analysis) return;
    const nextOutputs = analysis.outputs.map((o, idx) =>
      idx !== activeOutIdx
        ? o
        : {
            ...o,
            cells: o.cells.map((c, r) =>
              r === rowIndex ? cycleTruthCell(c) : c,
            ),
          },
    );
    void runTableAnalysis(analysis.inputs, nextOutputs);
  };

  const handleParseExpr = async () => {
    setBusy(true);
    try {
      const res = await edaParseExpression(exprInput);
      setAnalysis(res);
      setActiveOutIdx(0);
      setStatusMsg('表达式解析完成，已同步更新真值表与卡诺图。');
    } catch (err) {
      setStatusMsg(String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleSynthesize = async (mode: SynthesisMode) => {
    if (!analysis) return;
    setBusy(true);
    try {
      const proj = await edaSynthesizeCircuit({
        name: analysis.results.map((r) => r.name).join('_') || 'Synth',
        inputs: analysis.inputs,
        outputs: analysis.outputs,
        mode,
      });
      onSynthesized(proj);
      onClose();
    } catch (err) {
      setStatusMsg(`自动综合失败：${String(err)}`);
    } finally {
      setBusy(false);
    }
  };

  const activeRes = analysis?.results[activeOutIdx] ?? null;

  return (
    <div className="cs-eda-modal-backdrop" onClick={onClose}>
      <div className="cs-eda-modal" onClick={(e) => e.stopPropagation()}>
        {/* Header Bar */}
        <div className="cs-eda-modal-head">
          <div className="cs-inline-actions">
            <strong>组合逻辑分析仪 · 卡诺图与 Quine-McCluskey 自动综合</strong>
            <span className="cs-eda-engine-pill cs-mono">
              Rust Q-M + Spine Synthesizer
            </span>
          </div>
          <button type="button" className="cs-ghost-btn" onClick={onClose}>
            关闭 ×
          </button>
        </div>

        {/* Control Toolbar */}
        <div
          className="cs-cmdbar"
          style={{ borderBottom: '1px solid var(--ui-border-subtle)' }}
        >
          <div className="cs-cmdbar-left">
            <button
              type="button"
              className="cs-pill-btn"
              onClick={() => void extractFromCanvas()}
            >
              从当前画布反推
            </button>
            <LabDivider />
            <LabToolGroup title="新建 N 变量卡诺图模板">
              {[2, 3, 4].map((nv) => (
                <button
                  key={nv}
                  type="button"
                  className={analysis?.inputs.length === nv ? 'is-on' : ''}
                  onClick={() => {
                    const def = defaultTruthTable(nv);
                    void runTableAnalysis(def.inputs, def.outputs);
                  }}
                >
                  {nv} 变量
                </button>
              ))}
            </LabToolGroup>
          </div>

          <div
            className="cs-cmdbar-right"
            style={{ flex: 1, justifyContent: 'flex-end' }}
          >
            <input
              type="text"
              className="cs-eda-expr-input cs-mono"
              placeholder="输入布尔表达式，如 F = A'B + AB' 或 ~(A&B)^C"
              value={exprInput}
              onChange={(e) => setExprInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void handleParseExpr();
              }}
            />
            <button
              type="button"
              className="cs-pill-btn"
              disabled={busy}
              onClick={() => void handleParseExpr()}
            >
              解析表达式
            </button>
          </div>
        </div>

        {statusMsg && <div className="cs-eda-modal-notice">{statusMsg}</div>}

        {/* 3-Pane Synchronized Analyzer Body */}
        {analysis && activeRes && (
          <div className="cs-eda-modal-grid">
            {/* Pane 1: Interactive Truth Table (0 / 1 / X) */}
            <div className="cs-eda-modal-pane">
              <LabPaneHeader
                title="真值表 (点击翻转 0/1/X)"
                meta={`${analysis.inputs.length} 输入 · ${1 << analysis.inputs.length} 行`}
              />
              <div className="cs-table-scroll">
                <table className="cs-truth-table">
                  <thead>
                    <tr>
                      <th className="cs-muted">#</th>
                      {analysis.inputs.map((inp) => (
                        <th key={inp}>{inp}</th>
                      ))}
                      <th className="cs-truth-sep" />
                      {analysis.outputs.map((out, oi) => (
                        <th
                          key={out.name}
                          className={`is-out${oi === activeOutIdx ? ' is-selected-col' : ''}`}
                          style={{ cursor: 'pointer' }}
                          onClick={() => setActiveOutIdx(oi)}
                        >
                          {out.name}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {Array.from(
                      { length: 1 << analysis.inputs.length },
                      (_, r) => {
                        const n = analysis.inputs.length;
                        const hoveredImp =
                          hoveredLoopIdx !== null
                            ? activeRes.sopImplicants[hoveredLoopIdx]
                            : null;
                        const isRowLit = hoveredImp?.cells.includes(r) ?? false;
                        return (
                          <tr key={r} className={isRowLit ? 'is-current' : ''}>
                            <td className="cs-muted cs-mono">{r}</td>
                            {analysis.inputs.map((_, vi) => {
                              const bit = (r >> (n - 1 - vi)) & 1;
                              return (
                                <td key={vi} className={bit ? 'is-high' : ''}>
                                  {bit}
                                </td>
                              );
                            })}
                            <td className="cs-truth-sep" />
                            {analysis.outputs.map((out, oi) => {
                              const cell = out.cells[r];
                              return (
                                <td
                                  key={out.name}
                                  className={`cs-kmap-tt-cell${
                                    cell === 'one'
                                      ? ' is-high'
                                      : cell === 'dontcare'
                                        ? ' is-dc'
                                        : ''
                                  }`}
                                  onClick={() => {
                                    setActiveOutIdx(oi);
                                    const nextOutputs = analysis.outputs.map(
                                      (oo, idx) =>
                                        idx !== oi
                                          ? oo
                                          : {
                                              ...oo,
                                              cells: oo.cells.map((cc, rr) =>
                                                rr === r
                                                  ? cycleTruthCell(cc)
                                                  : cc,
                                              ),
                                            },
                                    );
                                    void runTableAnalysis(
                                      analysis.inputs,
                                      nextOutputs,
                                    );
                                  }}
                                >
                                  {truthSymbol(cell)}
                                </td>
                              );
                            })}
                          </tr>
                        );
                      },
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Pane 2: Interactive Gray-Code Karnaugh Map */}
            <div className="cs-eda-modal-pane">
              <LabPaneHeader
                title={`卡诺图 · 输出 ${activeRes.name}`}
                meta={
                  activeRes.kmap
                    ? `${activeRes.kmap.loops.length} 个质蕴含项圈`
                    : '支持 2~4 变量'
                }
                actions={
                  analysis.outputs.length > 1 && (
                    <div className="cs-inline-actions">
                      {analysis.outputs.map((o, idx) => (
                        <button
                          key={o.name}
                          type="button"
                          className={`cs-mini-btn${idx === activeOutIdx ? ' is-on' : ''}`}
                          onClick={() => setActiveOutIdx(idx)}
                        >
                          {o.name}
                        </button>
                      ))}
                    </div>
                  )
                }
              />
              <div className="cs-kmap-stage">
                {activeRes.kmap ? (
                  <>
                    <InteractiveKMap
                      grid={activeRes.kmap}
                      hoveredLoopIdx={hoveredLoopIdx}
                      onToggleCell={handleToggleCell}
                    />
                    <div className="cs-kmap-loop-legend">
                      {activeRes.kmap.loops.length === 0 ? (
                        <span className="cs-muted">恒为 0（无最小项圈选）</span>
                      ) : (
                        activeRes.kmap.loops.map((lp) => {
                          const color =
                            LOOP_COLORS[lp.colorIndex % LOOP_COLORS.length];
                          return (
                            <span
                              key={lp.implicantIndex}
                              className={`cs-kmap-pill cs-mono${hoveredLoopIdx === lp.implicantIndex ? ' is-on' : ''}`}
                              style={{ borderColor: color, color }}
                              onMouseEnter={() =>
                                setHoveredLoopIdx(lp.implicantIndex)
                              }
                              onMouseLeave={() => setHoveredLoopIdx(null)}
                            >
                              {lp.term}
                              {(lp.wrapsRow || lp.wrapsCol) && ' ↻'}
                            </span>
                          );
                        })
                      )}
                    </div>
                    <p className="cs-muted" style={{ margin: 0, fontSize: 11 }}>
                      单击格子翻转 0 → 1 →
                      X；悬停上方蕴含项胶囊可高亮对应彩色圈与真值表行（虚线表示跨边界环绕圈）。
                    </p>
                  </>
                ) : (
                  <p className="cs-muted" style={{ padding: 16 }}>
                    当前为 {analysis.inputs.length} 变量真值表，右侧已通过 Rust
                    Quine-McCluskey 算法给出精确最简式并支持一键自动综合。
                  </p>
                )}
              </div>
            </div>

            {/* Pane 3: Minimized Formulas & Spine Auto-Synthesis */}
            <div className="cs-eda-modal-pane">
              <LabPaneHeader
                title="最简表达式与自动综合"
                meta="Q-M 精确极小化"
              />
              <div className="cs-dock-body cs-stack">
                <div className="cs-eda-formula-card">
                  <span className="cs-panel-kicker">最简与或式 (SOP)</span>
                  <code className="cs-eda-formula-code">
                    {activeRes.name} = {activeRes.sopExpression}
                  </code>
                </div>
                <div className="cs-eda-formula-card">
                  <span className="cs-panel-kicker">最简或与式 (POS)</span>
                  <code className="cs-eda-formula-code">
                    {activeRes.name} = {activeRes.posExpression}
                  </code>
                </div>
                <div className="cs-eda-formula-card">
                  <span className="cs-panel-kicker">
                    纯与非门实现 (Pure NAND)
                  </span>
                  <code className="cs-eda-formula-code">
                    {activeRes.name} = {activeRes.nandExpression}
                  </code>
                </div>

                <div className="cs-stack" style={{ marginTop: 6 }}>
                  <button
                    type="button"
                    className="cs-primary-btn"
                    style={{ height: 32 }}
                    disabled={busy}
                    onClick={() => void handleSynthesize('standard')}
                  >
                    一键综合标准门电路 → 画布
                  </button>
                  <button
                    type="button"
                    className="cs-pill-btn"
                    style={{ height: 30 }}
                    disabled={busy}
                    onClick={() => void handleSynthesize('purenand')}
                  >
                    一键综合纯 NAND 门电路 → 画布
                  </button>
                </div>
                <p className="cs-muted" style={{ margin: 0, fontSize: 11 }}>
                  脊柱自动综合将直接在左栏生成输入及反相脊柱总线、共享最小项门并布线至输出引脚，推送后即可在
                  Rust 引擎中实时验证。
                </p>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
