import { useEffect, useMemo, useRef, useState } from 'react';
import katex from 'katex';
import type {
  MathProcessConfig,
  MathProcessKind,
  MathProcessStep,
  MathProcessTrace,
  Matrix3x3,
} from './math-process-types';
import { FORMULA_EXPRESSION_PALETTE } from '../domain/math-studio-types';
import type { SceneCameraPose } from '../engines/MathSceneGraphViewport';
import { ScrubNumber } from '../presentation/ScrubNumber';
import { StoryDeckEditor } from './StoryDeckEditor';
import {
  createBuiltinStoryDeck,
  type BuiltinStoryTemplateId,
} from './story-deck-runtime';
import type { MathStoryDeck, MatrixChainFactor } from './story-deck-types';
import { createDefaultMatrixChainConfig } from './tracers/matrix-chain-tracer';

interface MathProcessPaneProps {
  config: MathProcessConfig;
  trace: MathProcessTrace;
  currentStep: MathProcessStep;
  storyDeck?: MathStoryDeck;
  onChangeStoryDeck?: (next: MathStoryDeck) => void;
  onImportDeckFromWorkbench?: () => void;
  onCaptureCamera?: () => SceneCameraPose | null;
  onChangeConfig: (
    updater: (prev: MathProcessConfig) => MathProcessConfig,
  ) => void;
  onSelectStep: (stepIndex: number) => void;
}

const STRUCTURED_PROCESS_KINDS: ReadonlyArray<{
  id: Exclude<MathProcessKind, 'story-deck'>;
  label: string;
  desc: string;
}> = [
  { id: 'matrix-chain', label: '矩阵连乘链', desc: '任意 K 因子连续左乘形变' },
  {
    id: 'matrix-multiply',
    label: '矩阵 A · B',
    desc: '分步复合变换与逐格点积',
  },
  { id: 'svd-decompose', label: 'SVD UΣVᵀ', desc: '旋转 → 拉伸 → 再旋转分解' },
  {
    id: 'integral-process',
    label: '定积分微元',
    desc: '黎曼累加与原函数 F(x)',
  },
  { id: 'taylor-expansion', label: '泰勒逼近', desc: '高阶多项式逐阶收敛' },
  {
    id: 'gaussian-elimination',
    label: '高斯消元',
    desc: '行变换与不变几何交点',
  },
];

const STORY_PRESETS: ReadonlyArray<{
  id: BuiltinStoryTemplateId;
  label: string;
  desc: string;
}> = [
  {
    id: 'polar-bend-story',
    label: '极坐标弯曲推演',
    desc: '直角余弦波连续卷曲为玫瑰线',
  },
  {
    id: 'fourier-square-story',
    label: '傅里叶逼近方波',
    desc: '谐波叠加与吉布斯现象',
  },
  {
    id: 'lorenz-butterfly-story',
    label: '洛伦兹蝴蝶效应',
    desc: 'RK4 奇异吸引子双轨演化',
  },
];

function fmtCell(v: number): string {
  const rounded = Math.round(v * 100) / 100;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(2);
}

function KatexFormula({ latex }: { latex: string }) {
  const html = useMemo(() => {
    try {
      return katex.renderToString(latex, {
        displayMode: true,
        throwOnError: false,
        strict: false,
      });
    } catch {
      return latex;
    }
  }, [latex]);

  return (
    <div
      className="math-proc-katex"
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}

function cloneMat3(m: Matrix3x3): Matrix3x3 {
  return [
    [m[0][0], m[0][1], m[0][2]],
    [m[1][0], m[1][1], m[1][2]],
    [m[2][0], m[2][1], m[2][2]],
  ];
}

export function MathProcessPane({
  config,
  trace,
  currentStep,
  storyDeck,
  onChangeStoryDeck,
  onImportDeckFromWorkbench,
  onCaptureCamera,
  onChangeConfig,
  onSelectStep,
}: MathProcessPaneProps) {
  const [presetMenuOpen, setPresetMenuOpen] = useState(false);
  const menuWrapRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!presetMenuOpen) return;
    const onOutside = (ev: MouseEvent) => {
      if (
        menuWrapRef.current &&
        !menuWrapRef.current.contains(ev.target as Node)
      ) {
        setPresetMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onOutside);
    return () => document.removeEventListener('mousedown', onOutside);
  }, [presetMenuOpen]);

  const activeModeTitle = useMemo(() => {
    if (config.kind === 'story-deck') {
      return storyDeck?.title ? `故事板 · ${storyDeck.title}` : '自由故事板';
    }
    return (
      STRUCTURED_PROCESS_KINDS.find((k) => k.id === config.kind)?.label ??
      '推演预设'
    );
  }, [config.kind, storyDeck?.title]);

  const activePhase = useMemo(
    () =>
      trace.phases.find((p) => p.id === currentStep.phaseId) ?? trace.phases[0],
    [trace.phases, currentStep.phaseId],
  );

  const updateMatrixCell = (
    which: 'matrixA' | 'matrixB',
    r: number,
    c: number,
    raw: string,
  ) => {
    const val = Number(raw);
    if (!Number.isFinite(val)) return;
    onChangeConfig((prev) => {
      const nextMat = cloneMat3(prev.matrixMultiply[which]);
      nextMat[r]![c] = val;
      return {
        ...prev,
        matrixMultiply: {
          ...prev.matrixMultiply,
          [which]: nextMat,
        },
      };
    });
  };

  const updateSvdCell = (r: number, c: number, raw: string) => {
    const val = Number(raw);
    if (!Number.isFinite(val)) return;
    onChangeConfig((prev) => {
      const nextMat = cloneMat3(
        prev.svdDecompose?.matrix ?? [
          [1.9, 0.9, 0],
          [0.3, 0.85, 0],
          [0, 0, 1],
        ],
      );
      nextMat[r]![c] = val;
      return {
        ...prev,
        svdDecompose: { matrix: nextMat },
      };
    });
  };

  const updateGaussCell = (r: number, c: number, raw: string) => {
    const val = Number(raw);
    if (!Number.isFinite(val)) return;
    onChangeConfig((prev) => {
      const aug = prev.gaussianElimination.augmented.map(
        (row) => [...row] as [number, number, number, number],
      ) as [
        [number, number, number, number],
        [number, number, number, number],
        [number, number, number, number],
      ];
      aug[r]![c] = val;
      return {
        ...prev,
        currentStep: 0,
        gaussianElimination: {
          ...prev.gaussianElimination,
          augmented: aug,
        },
      };
    });
  };

  const handleSelectStructuredKind = (
    kind: Exclude<MathProcessKind, 'story-deck'>,
  ) => {
    setPresetMenuOpen(false);
    onChangeConfig((prev) => ({
      ...prev,
      kind,
      currentStep: 0,
    }));
  };

  const handleSelectStoryTemplate = (templateId: BuiltinStoryTemplateId) => {
    setPresetMenuOpen(false);
    const nextDeck = createBuiltinStoryDeck(templateId);
    onChangeStoryDeck?.(nextDeck);
    onChangeConfig((prev) => ({
      ...prev,
      kind: 'story-deck',
      currentStep: 0,
    }));
    onSelectStep(0);
  };

  const handleImportWorkbenchStory = () => {
    setPresetMenuOpen(false);
    onChangeConfig((prev) => ({
      ...prev,
      kind: 'story-deck',
      currentStep: 0,
    }));
    onImportDeckFromWorkbench?.();
  };

  return (
    <div className="math-proc-pane">
      {/* Unified compact preset & mode dropdown */}
      <div className="math-proc-selector-bar">
        <div className="math-proc-menu-anchor" ref={menuWrapRef}>
          <button
            type="button"
            className={`math-proc-preset-trigger${presetMenuOpen ? ' is-open' : ''}`}
            aria-expanded={presetMenuOpen}
            aria-haspopup="menu"
            onClick={() => setPresetMenuOpen((v) => !v)}
          >
            <span className="math-proc-preset-tag">
              {config.kind === 'story-deck' ? '故事板' : '模式'}
            </span>
            <span className="math-proc-preset-name">{activeModeTitle}</span>
            <span className="math-proc-preset-caret" aria-hidden="true">
              ▾
            </span>
          </button>

          {presetMenuOpen && (
            <div className="math-proc-preset-menu" role="menu">
              <div className="math-proc-preset-group">
                <span className="math-proc-preset-group-label">
                  自由故事板预设
                </span>
                <button
                  type="button"
                  role="menuitem"
                  className="math-proc-preset-item"
                  onClick={handleImportWorkbenchStory}
                >
                  <strong>从「对象工坊」编排当前画布</strong>
                  <span>抓取对象与自由参数自动生成多步脚本</span>
                </button>
                {STORY_PRESETS.map((st) => {
                  const active =
                    config.kind === 'story-deck' &&
                    storyDeck?.id === `deck-${st.id.replace('-story', '')}`;
                  return (
                    <button
                      key={st.id}
                      type="button"
                      role="menuitem"
                      className={`math-proc-preset-item${active ? ' is-active' : ''}`}
                      onClick={() => handleSelectStoryTemplate(st.id)}
                    >
                      <strong>{st.label}</strong>
                      <span>{st.desc}</span>
                    </button>
                  );
                })}
              </div>

              <div className="math-proc-preset-group">
                <span className="math-proc-preset-group-label">
                  结构化推演模式
                </span>
                {STRUCTURED_PROCESS_KINDS.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    role="menuitem"
                    className={`math-proc-preset-item${config.kind === item.id ? ' is-active' : ''}`}
                    onClick={() => handleSelectStructuredKind(item.id)}
                  >
                    <strong>{item.label}</strong>
                    <span>{item.desc}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        {config.kind === 'story-deck' && onImportDeckFromWorkbench && (
          <button
            type="button"
            className="math-proc-sync-btn"
            title="从「对象工坊」重新同步最新对象与参数"
            onClick={onImportDeckFromWorkbench}
          >
            ↻ 同步画布
          </button>
        )}
      </div>

      {/* Universal Story Deck Director */}
      {config.kind === 'story-deck' && storyDeck && onChangeStoryDeck ? (
        <StoryDeckEditor
          deck={storyDeck}
          currentSlideIndex={storyDeck.currentSlideIndex}
          onChangeDeck={onChangeStoryDeck}
          onSelectSlide={(idx) => {
            onChangeStoryDeck({ ...storyDeck, currentSlideIndex: idx });
            onSelectStep(idx);
          }}
          onCaptureCamera={onCaptureCamera}
        />
      ) : (
        <>
          {/* Current step metacognitive narration & formula */}
          <section className="math-proc-step-card">
            <div className="math-proc-step-head">
              {activePhase && (
                <span className="math-proc-phase-chip">
                  <i
                    className="math-proc-phase-dot"
                    style={{ backgroundColor: activePhase.accent }}
                  />
                  {activePhase.label}
                </span>
              )}
              <span className="math-proc-step-idx">
                第 {currentStep.index + 1} / {trace.steps.length} 步
              </span>
              {currentStep.diffBadge && (
                <span className="math-proc-diff-badge">
                  {currentStep.diffBadge}
                </span>
              )}
            </div>
            <h3 className="math-proc-step-title">{currentStep.title}</h3>
            <KatexFormula latex={currentStep.formulaLatex} />
            <p className="math-proc-narration">{currentStep.narration}</p>
          </section>

          {/* Algebraic Micro-Stage */}
          <section className="math-proc-algebra-card">
            {currentStep.algebra.kind === 'matrix-multiply' &&
              (() => {
                const alg = currentStep.algebra;
                const dim = alg.dimension;
                const indices = dim === 2 ? [0, 1] : [0, 1, 2];
                let commutes = true;
                if (alg.compareBA) {
                  for (const r of indices) {
                    for (const c of indices) {
                      const abVal = alg.matrixC[r]?.[c] ?? 0;
                      const baVal = alg.compareBA[r]?.[c] ?? 0;
                      if (Math.abs(abVal - baVal) > 1e-4) {
                        commutes = false;
                      }
                    }
                  }
                }

                return (
                  <div className="math-proc-matmul-wrap">
                    <div className="math-proc-matmul-stage">
                      {/* Matrix A */}
                      <div className="math-proc-mat-box">
                        <span className="math-proc-mat-label">左乘 A</span>
                        <div
                          className={`math-proc-mat-grid ${dim === 3 ? 'is-3x3' : 'is-2x2'}`}
                        >
                          {indices.map((r) =>
                            indices.map((c) => {
                              const hit = alg.highlightRowA === r;
                              return (
                                <span
                                  key={`a-${r}-${c}`}
                                  className={`math-proc-mat-cell ${hit ? 'is-row-hit' : ''}`}
                                >
                                  {fmtCell(alg.matrixA[r]![c]!)}
                                </span>
                              );
                            }),
                          )}
                        </div>
                      </div>

                      <span className="math-proc-mat-op">×</span>

                      {/* Matrix B */}
                      <div className="math-proc-mat-box">
                        <span className="math-proc-mat-label">右乘 B</span>
                        <div
                          className={`math-proc-mat-grid ${dim === 3 ? 'is-3x3' : 'is-2x2'}`}
                        >
                          {indices.map((r) =>
                            indices.map((c) => {
                              const hit = alg.highlightColB === c;
                              return (
                                <span
                                  key={`b-${r}-${c}`}
                                  className={`math-proc-mat-cell ${hit ? 'is-col-hit' : ''}`}
                                >
                                  {fmtCell(alg.matrixB[r]![c]!)}
                                </span>
                              );
                            }),
                          )}
                        </div>
                      </div>

                      <span className="math-proc-mat-op">=</span>

                      {/* Result Matrix C */}
                      <div className="math-proc-mat-box">
                        <span className="math-proc-mat-label">乘积 C</span>
                        <div
                          className={`math-proc-mat-grid ${dim === 3 ? 'is-3x3' : 'is-2x2'}`}
                        >
                          {indices.map((r) =>
                            indices.map((c) => {
                              const val = alg.matrixC[r]?.[c] ?? null;
                              const active =
                                alg.activeCellC?.row === r &&
                                alg.activeCellC?.col === c;
                              return (
                                <span
                                  key={`c-${r}-${c}`}
                                  className={`math-proc-mat-cell ${active ? 'is-cell-active' : ''} ${val === null ? 'is-pending' : ''}`}
                                >
                                  {val === null ? '·' : fmtCell(val)}
                                </span>
                              );
                            }),
                          )}
                        </div>
                      </div>
                    </div>

                    {alg.dotExpansion && (
                      <div className="math-proc-dot-strip">
                        {alg.dotExpansion}
                      </div>
                    )}

                    <div className="math-proc-det-strip">
                      <span>
                        det(A) = <strong>{fmtCell(alg.detA)}</strong>
                      </span>
                      <span>×</span>
                      <span>
                        det(B) = <strong>{fmtCell(alg.detB)}</strong>
                      </span>
                      <span>=</span>
                      <span className="is-accent">
                        det(A·B) = <strong>{fmtCell(alg.detAB)}</strong>
                      </span>
                    </div>

                    {alg.compareBA && (
                      <div className="math-proc-compare-ba">
                        <div className="math-proc-compare-head">
                          <span>交换顺序对比 B · A（舞台紫色虚线）</span>
                          <span
                            className={`math-proc-compare-tag ${commutes ? 'is-equal' : 'is-diff'}`}
                          >
                            {commutes ? 'A·B = B·A' : 'A·B ≠ B·A'}
                          </span>
                        </div>
                        <div
                          className={`math-proc-mat-grid is-compact ${dim === 3 ? 'is-3x3' : 'is-2x2'}`}
                        >
                          {indices.map((r) =>
                            indices.map((c) => (
                              <span
                                key={`ba-${r}-${c}`}
                                className="math-proc-mat-cell is-ba"
                              >
                                {fmtCell(alg.compareBA![r]![c]!)}
                              </span>
                            )),
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })()}

            {currentStep.algebra.kind === 'svd-decompose' &&
              (() => {
                const alg = currentStep.algebra;
                const matBox = (
                  label: string,
                  m: Matrix3x3,
                  highlight: boolean,
                ) => (
                  <div className="math-proc-mat-box">
                    <span className="math-proc-mat-label">{label}</span>
                    <div
                      className={`math-proc-mat-grid is-2x2 ${highlight ? 'is-svd-hi' : ''}`}
                    >
                      {[0, 1].map((r) =>
                        [0, 1].map((c) => (
                          <span
                            key={`${label}-${r}-${c}`}
                            className={`math-proc-mat-cell ${highlight ? 'is-cell-active' : ''}`}
                          >
                            {fmtCell(m[r]![c]!)}
                          </span>
                        )),
                      )}
                    </div>
                  </div>
                );
                return (
                  <div className="math-proc-matmul-wrap">
                    <div className="math-proc-matmul-stage">
                      {matBox(
                        'U (左旋转)',
                        alg.matrixU,
                        alg.stageTag === 'USigmaVt',
                      )}
                      <span className="math-proc-mat-op">×</span>
                      {matBox(
                        'Σ (主轴拉伸)',
                        alg.matrixSigma,
                        alg.stageTag === 'SigmaVt',
                      )}
                      <span className="math-proc-mat-op">×</span>
                      {matBox(
                        'Vᵀ (右旋转)',
                        alg.matrixVt,
                        alg.stageTag === 'Vt',
                      )}
                    </div>
                    <div className="math-proc-det-strip">
                      <span>
                        σ₁ = <strong>{fmtCell(alg.sigma1)}</strong>
                      </span>
                      <span>·</span>
                      <span>
                        σ₂ = <strong>{fmtCell(alg.sigma2)}</strong>
                      </span>
                      <span>·</span>
                      <span>
                        κ(A) ={' '}
                        <strong>
                          {Number.isFinite(alg.conditionNumber)
                            ? fmtCell(alg.conditionNumber)
                            : '∞'}
                        </strong>
                      </span>
                      <span>·</span>
                      <span className="is-accent">
                        det(A) = <strong>{fmtCell(alg.detA)}</strong>
                      </span>
                    </div>
                  </div>
                );
              })()}

            {currentStep.algebra.kind === 'integral-process' &&
              (() => {
                const alg = currentStep.algebra;
                return (
                  <div className="math-proc-int-wrap">
                    <div className="math-proc-metric-grid">
                      <div className="math-proc-metric">
                        <span>累积黎曼和 S</span>
                        <strong>{alg.runningSum.toFixed(4)}</strong>
                      </div>
                      <div className="math-proc-metric">
                        <span>精确参考值</span>
                        <strong>{alg.exactIntegral.toFixed(4)}</strong>
                      </div>
                      <div className="math-proc-metric">
                        <span>误差 |Δ|</span>
                        <strong>{alg.error.toFixed(4)}</strong>
                      </div>
                    </div>
                    <div className="math-proc-sub-meta">
                      区间 [{alg.a.toFixed(2)}, {alg.b.toFixed(2)}] · 分段 n ={' '}
                      {alg.n} · 步宽 Δx = {alg.dx.toFixed(3)}
                    </div>
                    {alg.recentBlocks.length > 0 && (
                      <div className="math-proc-block-list">
                        {alg.recentBlocks.map((blk) => (
                          <div
                            key={blk.index}
                            className={`math-proc-block-row ${alg.activeIndex === blk.index ? 'is-active' : ''}`}
                          >
                            <span>#{blk.index + 1}</span>
                            <span>x = {blk.sampleX.toFixed(2)}</span>
                            <span>h = {blk.height.toFixed(2)}</span>
                            <strong>ΔA = {blk.area.toFixed(3)}</strong>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })()}

            {currentStep.algebra.kind === 'taylor-expansion' &&
              (() => {
                const alg = currentStep.algebra;
                return (
                  <div className="math-proc-taylor-wrap">
                    <div className="math-proc-metric-grid">
                      <div className="math-proc-metric">
                        <span>当前阶数</span>
                        <strong>N = {alg.order}</strong>
                      </div>
                      <div className="math-proc-metric">
                        <span>邻域最大误差</span>
                        <strong>{alg.maxError.toExponential(2)}</strong>
                      </div>
                      <div className="math-proc-metric">
                        <span>较上一阶</span>
                        <strong>
                          {alg.prevMaxError === null
                            ? '基准'
                            : alg.maxError <= alg.prevMaxError
                              ? `↓ ${((1 - alg.maxError / Math.max(1e-9, alg.prevMaxError)) * 100).toFixed(0)}%`
                              : '同阶'}
                        </strong>
                      </div>
                    </div>
                    <div className="math-proc-term-list">
                      {alg.terms.map((t) => (
                        <div
                          key={t.k}
                          className={`math-proc-term-row ${t.isNew ? 'is-new' : ''}`}
                        >
                          <span className="math-proc-term-k">k={t.k}</span>
                          <span className="math-proc-term-c">
                            c = {t.coeff.toFixed(4)}
                          </span>
                          <span className="math-proc-term-tex">
                            {t.termLatex}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })()}

            {currentStep.algebra.kind === 'gaussian-elimination' &&
              (() => {
                const alg = currentStep.algebra;
                const dim = alg.dimension;
                const varNames = dim === 2 ? ['x', 'y'] : ['x', 'y', 'z'];
                return (
                  <div className="math-proc-gauss-wrap">
                    <div className="math-proc-gauss-op">{alg.opLabel}</div>
                    <div className="math-proc-gauss-table">
                      {alg.augmented.map((row, r) => (
                        <div
                          key={`gr-${r}`}
                          className={`math-proc-gauss-row ${alg.changedRow === r ? 'is-changed' : ''}`}
                        >
                          <span className="math-proc-gauss-rlabel">
                            R{r + 1}
                          </span>
                          {row.slice(0, dim).map((v, c) => {
                            const isPivot =
                              alg.pivotRow === r && alg.pivotCol === c;
                            return (
                              <span
                                key={`gc-${r}-${c}`}
                                className={`math-proc-gauss-cell ${isPivot ? 'is-pivot' : ''}`}
                              >
                                {fmtCell(v)}
                              </span>
                            );
                          })}
                          <span className="math-proc-gauss-sep">|</span>
                          <span className="math-proc-gauss-cell is-rhs">
                            {fmtCell(row[dim] ?? 0)}
                          </span>
                        </div>
                      ))}
                    </div>
                    {alg.solution && (
                      <div className="math-proc-gauss-sol">
                        解向量：
                        {alg.solution.map((val, idx) => (
                          <strong key={idx}>
                            {varNames[idx]} = {fmtCell(val)}
                          </strong>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })()}
          </section>

          {/* Editable inputs & curated presets */}
          <section className="math-proc-editor-card">
            {config.kind === 'matrix-multiply' &&
              (() => {
                const mm = config.matrixMultiply;
                const dim = mm.dimension;
                const idxs = dim === 2 ? [0, 1] : [0, 1, 2];
                return (
                  <div className="math-proc-editor-body">
                    <div className="math-proc-editor-row">
                      <div className="math-proc-dim-group">
                        <button
                          type="button"
                          className={`math-proc-mini-btn ${dim === 2 ? 'is-active' : ''}`}
                          onClick={() =>
                            onChangeConfig((p) => ({
                              ...p,
                              currentStep: 0,
                              matrixMultiply: {
                                ...p.matrixMultiply,
                                dimension: 2,
                              },
                            }))
                          }
                        >
                          2×2
                        </button>
                        <button
                          type="button"
                          className={`math-proc-mini-btn ${dim === 3 ? 'is-active' : ''}`}
                          onClick={() =>
                            onChangeConfig((p) => ({
                              ...p,
                              currentStep: 0,
                              matrixMultiply: {
                                ...p.matrixMultiply,
                                dimension: 3,
                              },
                            }))
                          }
                        >
                          3×3
                        </button>
                      </div>

                      <label className="math-proc-check">
                        <input
                          type="checkbox"
                          checked={mm.showCommutativeCompare}
                          onChange={(e) =>
                            onChangeConfig((p) => ({
                              ...p,
                              matrixMultiply: {
                                ...p.matrixMultiply,
                                showCommutativeCompare: e.target.checked,
                              },
                            }))
                          }
                        />
                        <span>终步对比 B·A</span>
                      </label>
                    </div>

                    <div className="math-proc-preset-row">
                      <button
                        type="button"
                        className="math-proc-preset-btn"
                        onClick={() => {
                          onChangeConfig((p) => ({
                            ...p,
                            currentStep: 0,
                            matrixMultiply: {
                              ...p.matrixMultiply,
                              dimension: 2,
                              matrixA: [
                                [1, 2, 0],
                                [3, 4, 0],
                                [0, 0, 1],
                              ],
                              matrixB: [
                                [2, 0, 0],
                                [1, 3, 0],
                                [0, 0, 1],
                              ],
                            },
                          }));
                        }}
                      >
                        经典 2×2
                      </button>
                      <button
                        type="button"
                        className="math-proc-preset-btn"
                        onClick={() => {
                          onChangeConfig((p) => ({
                            ...p,
                            currentStep: 0,
                            matrixMultiply: {
                              ...p.matrixMultiply,
                              dimension: 2,
                              matrixA: [
                                [0, -1, 0],
                                [1, 0, 0],
                                [0, 0, 1],
                              ],
                              matrixB: [
                                [1, 1.2, 0],
                                [0, 1, 0],
                                [0, 0, 1],
                              ],
                            },
                          }));
                        }}
                      >
                        旋转×剪切
                      </button>
                      <button
                        type="button"
                        className="math-proc-preset-btn"
                        onClick={() => {
                          onChangeConfig((p) => ({
                            ...p,
                            currentStep: 0,
                            matrixMultiply: {
                              ...p.matrixMultiply,
                              dimension: 2,
                              matrixA: [
                                [1, 2, 0],
                                [0.5, 1, 0],
                                [0, 0, 1],
                              ],
                              matrixB: [
                                [1.5, -0.5, 0],
                                [0.5, 1.5, 0],
                                [0, 0, 1],
                              ],
                            },
                          }));
                        }}
                      >
                        奇异降维
                      </button>
                      <button
                        type="button"
                        className="math-proc-preset-btn"
                        onClick={() => {
                          onChangeConfig((p) => ({
                            ...p,
                            currentStep: 0,
                            matrixMultiply: {
                              ...p.matrixMultiply,
                              dimension: 3,
                              matrixA: [
                                [1, 0.5, 0],
                                [0, 1.2, 0.4],
                                [0, 0, 1],
                              ],
                              matrixB: [
                                [0, -1, 0],
                                [1, 0, 0],
                                [0.3, 0, 1.2],
                              ],
                            },
                          }));
                        }}
                      >
                        3×3 空间复合
                      </button>
                    </div>

                    <div className="math-proc-twin-inputs">
                      <div className="math-proc-input-col">
                        <span className="math-proc-input-title">
                          左乘矩阵 A（第 2 步）
                        </span>
                        <div
                          className={`math-proc-input-grid ${dim === 3 ? 'is-3x3' : 'is-2x2'}`}
                        >
                          {idxs.map((r) =>
                            idxs.map((c) => (
                              <input
                                key={`in-a-${r}-${c}`}
                                type="number"
                                step="0.5"
                                value={mm.matrixA[r]![c]!}
                                aria-label={`矩阵 A 第 ${r + 1} 行第 ${c + 1} 列`}
                                onChange={(e) =>
                                  updateMatrixCell(
                                    'matrixA',
                                    r,
                                    c,
                                    e.target.value,
                                  )
                                }
                              />
                            )),
                          )}
                        </div>
                      </div>

                      <div className="math-proc-input-col">
                        <span className="math-proc-input-title">
                          右乘矩阵 B（第 1 步）
                        </span>
                        <div
                          className={`math-proc-input-grid ${dim === 3 ? 'is-3x3' : 'is-2x2'}`}
                        >
                          {idxs.map((r) =>
                            idxs.map((c) => (
                              <input
                                key={`in-b-${r}-${c}`}
                                type="number"
                                step="0.5"
                                value={mm.matrixB[r]![c]!}
                                aria-label={`矩阵 B 第 ${r + 1} 行第 ${c + 1} 列`}
                                onChange={(e) =>
                                  updateMatrixCell(
                                    'matrixB',
                                    r,
                                    c,
                                    e.target.value,
                                  )
                                }
                              />
                            )),
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })()}

            {config.kind === 'svd-decompose' &&
              (() => {
                const sm = config.svdDecompose?.matrix ?? [
                  [1.9, 0.9, 0],
                  [0.3, 0.85, 0],
                  [0, 0, 1],
                ];
                return (
                  <div className="math-proc-editor-body">
                    <div className="math-proc-preset-row">
                      {[
                        {
                          label: '椭圆拉伸',
                          m: [
                            [1.9, 0.9, 0],
                            [0.3, 0.85, 0],
                            [0, 0, 1],
                          ] as Matrix3x3,
                        },
                        {
                          label: '纯剪切',
                          m: [
                            [1, 1.4, 0],
                            [0, 1, 0],
                            [0, 0, 1],
                          ] as Matrix3x3,
                        },
                        {
                          label: '近奇异病态',
                          m: [
                            [2.1, 1.9, 0],
                            [1.0, 0.95, 0],
                            [0, 0, 1],
                          ] as Matrix3x3,
                        },
                        {
                          label: '反射缩放',
                          m: [
                            [1.6, 0.7, 0],
                            [0.7, -1.2, 0],
                            [0, 0, 1],
                          ] as Matrix3x3,
                        },
                      ].map((preset) => (
                        <button
                          key={preset.label}
                          type="button"
                          className="math-proc-preset-btn"
                          onClick={() =>
                            onChangeConfig((p) => ({
                              ...p,
                              currentStep: 0,
                              svdDecompose: { matrix: preset.m },
                            }))
                          }
                        >
                          {preset.label}
                        </button>
                      ))}
                    </div>
                    <span className="math-proc-input-title">
                      目标变换矩阵 A（2×2）
                    </span>
                    <div className="math-proc-input-grid is-2x2">
                      {[0, 1].map((r) =>
                        [0, 1].map((c) => (
                          <input
                            key={`svd-${r}-${c}`}
                            type="number"
                            step="0.1"
                            value={sm[r]![c]!}
                            onChange={(e) =>
                              updateSvdCell(r, c, e.target.value)
                            }
                          />
                        )),
                      )}
                    </div>
                  </div>
                );
              })()}

            {config.kind === 'integral-process' &&
              (() => {
                const ip = config.integralProcess;
                return (
                  <div className="math-proc-editor-body">
                    <label className="math-proc-field">
                      <span>被积函数 f(x)</span>
                      <input
                        type="text"
                        value={ip.expression}
                        onChange={(e) =>
                          onChangeConfig((p) => ({
                            ...p,
                            integralProcess: {
                              ...p.integralProcess,
                              expression: e.target.value,
                            },
                          }))
                        }
                      />
                    </label>
                    <div className="math-proc-preset-row">
                      {[
                        {
                          label: '波浪抛物线',
                          expr: 'sin(x) + 0.15 * x^2 + 0.9',
                          a: 0,
                          b: 4,
                        },
                        { label: 'x²', expr: 'x^2', a: 0, b: 3 },
                        {
                          label: 'cos(x)+1.2',
                          expr: 'cos(x) + 1.2',
                          a: -1.5,
                          b: 3,
                        },
                        {
                          label: '高斯钟形',
                          expr: '2 * exp(-0.4 * x^2)',
                          a: -2.5,
                          b: 2.5,
                        },
                      ].map((preset) => (
                        <button
                          key={preset.label}
                          type="button"
                          className="math-proc-preset-btn"
                          onClick={() =>
                            onChangeConfig((p) => ({
                              ...p,
                              currentStep: 0,
                              integralProcess: {
                                ...p.integralProcess,
                                expression: preset.expr,
                                a: preset.a,
                                b: preset.b,
                              },
                            }))
                          }
                        >
                          {preset.label}
                        </button>
                      ))}
                    </div>
                    <div className="math-proc-scrub-row">
                      <span>
                        区间 [
                        <ScrubNumber
                          value={ip.a}
                          min={-8}
                          max={ip.b - 0.5}
                          step={0.25}
                          onChange={(v) =>
                            onChangeConfig((p) => ({
                              ...p,
                              integralProcess: { ...p.integralProcess, a: v },
                            }))
                          }
                        />
                        ,{' '}
                        <ScrubNumber
                          value={ip.b}
                          min={ip.a + 0.5}
                          max={10}
                          step={0.25}
                          onChange={(v) =>
                            onChangeConfig((p) => ({
                              ...p,
                              integralProcess: { ...p.integralProcess, b: v },
                            }))
                          }
                        />
                        ]
                      </span>
                      <span>
                        分段 n ={' '}
                        <ScrubNumber
                          value={ip.subintervals}
                          min={2}
                          max={12}
                          step={1}
                          precision={0}
                          onChange={(v) =>
                            onChangeConfig((p) => ({
                              ...p,
                              currentStep: 0,
                              integralProcess: {
                                ...p.integralProcess,
                                subintervals: Math.round(v),
                              },
                            }))
                          }
                        />
                      </span>
                    </div>
                    <div className="math-proc-dim-group">
                      {(
                        [
                          ['left', '左端点'],
                          ['midpoint', '中点法'],
                          ['right', '右端点'],
                        ] as const
                      ).map(([m, label]) => (
                        <button
                          key={m}
                          type="button"
                          className={`math-proc-mini-btn ${ip.method === m ? 'is-active' : ''}`}
                          onClick={() =>
                            onChangeConfig((p) => ({
                              ...p,
                              integralProcess: {
                                ...p.integralProcess,
                                method: m,
                              },
                            }))
                          }
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>
                );
              })()}

            {config.kind === 'taylor-expansion' &&
              (() => {
                const tp = config.taylorExpansion;
                return (
                  <div className="math-proc-editor-body">
                    <label className="math-proc-field">
                      <span>目标函数 f(x)</span>
                      <input
                        type="text"
                        value={tp.expression}
                        onChange={(e) =>
                          onChangeConfig((p) => ({
                            ...p,
                            currentStep: 0,
                            taylorExpansion: {
                              ...p.taylorExpansion,
                              expression: e.target.value,
                            },
                          }))
                        }
                      />
                    </label>
                    <div className="math-proc-preset-row">
                      {[
                        { label: 'sin(x)', expr: 'sin(x)', c: 0, maxOrder: 7 },
                        { label: 'cos(x)', expr: 'cos(x)', c: 0, maxOrder: 6 },
                        { label: 'exp(x)', expr: 'exp(x)', c: 0, maxOrder: 5 },
                        {
                          label: 'ln(1+x)',
                          expr: 'ln(1 + x)',
                          c: 0,
                          maxOrder: 5,
                        },
                      ].map((preset) => (
                        <button
                          key={preset.label}
                          type="button"
                          className="math-proc-preset-btn"
                          onClick={() =>
                            onChangeConfig((p) => ({
                              ...p,
                              currentStep: 0,
                              taylorExpansion: {
                                ...p.taylorExpansion,
                                expression: preset.expr,
                                center: preset.c,
                                maxOrder: preset.maxOrder,
                              },
                            }))
                          }
                        >
                          {preset.label}
                        </button>
                      ))}
                    </div>
                    <div className="math-proc-scrub-row">
                      <span>
                        展开中心 x₀ ={' '}
                        <ScrubNumber
                          value={tp.center}
                          min={-3}
                          max={3}
                          step={0.25}
                          onChange={(v) =>
                            onChangeConfig((p) => ({
                              ...p,
                              currentStep: 0,
                              taylorExpansion: {
                                ...p.taylorExpansion,
                                center: v,
                              },
                            }))
                          }
                        />
                      </span>
                      <span>
                        最高阶 N ={' '}
                        <ScrubNumber
                          value={tp.maxOrder}
                          min={2}
                          max={8}
                          step={1}
                          precision={0}
                          onChange={(v) =>
                            onChangeConfig((p) => ({
                              ...p,
                              currentStep: 0,
                              taylorExpansion: {
                                ...p.taylorExpansion,
                                maxOrder: Math.round(v),
                              },
                            }))
                          }
                        />
                      </span>
                    </div>
                  </div>
                );
              })()}

            {config.kind === 'gaussian-elimination' &&
              (() => {
                const ge = config.gaussianElimination;
                const dim = ge.dimension;
                const rows = dim === 2 ? [0, 1] : [0, 1, 2];
                return (
                  <div className="math-proc-editor-body">
                    <div className="math-proc-editor-row">
                      <div className="math-proc-dim-group">
                        <button
                          type="button"
                          className={`math-proc-mini-btn ${dim === 2 ? 'is-active' : ''}`}
                          onClick={() =>
                            onChangeConfig((p) => ({
                              ...p,
                              currentStep: 0,
                              gaussianElimination: {
                                ...p.gaussianElimination,
                                dimension: 2,
                              },
                            }))
                          }
                        >
                          2×2 方程组
                        </button>
                        <button
                          type="button"
                          className={`math-proc-mini-btn ${dim === 3 ? 'is-active' : ''}`}
                          onClick={() =>
                            onChangeConfig((p) => ({
                              ...p,
                              currentStep: 0,
                              gaussianElimination: {
                                ...p.gaussianElimination,
                                dimension: 3,
                              },
                            }))
                          }
                        >
                          3×3 方程组
                        </button>
                      </div>

                      <div className="math-proc-preset-row">
                        <button
                          type="button"
                          className="math-proc-preset-btn"
                          onClick={() =>
                            onChangeConfig((p) => ({
                              ...p,
                              currentStep: 0,
                              gaussianElimination: {
                                dimension: 2,
                                augmented: [
                                  [2, 1, 0, 5],
                                  [1, -1, 0, 1],
                                  [0, 0, 1, 1],
                                ],
                              },
                            }))
                          }
                        >
                          经典 2×2
                        </button>
                        <button
                          type="button"
                          className="math-proc-preset-btn"
                          onClick={() =>
                            onChangeConfig((p) => ({
                              ...p,
                              currentStep: 0,
                              gaussianElimination: {
                                dimension: 3,
                                augmented: [
                                  [1, 1, 1, 6],
                                  [0, 2, 5, -4],
                                  [2, 5, -1, 27],
                                ],
                              },
                            }))
                          }
                        >
                          经典 3×3
                        </button>
                      </div>
                    </div>

                    <span className="math-proc-input-title">
                      增广矩阵 [A | b]
                    </span>
                    <div className="math-proc-gauss-inputs">
                      {rows.map((r) => (
                        <div
                          key={`ge-r-${r}`}
                          className="math-proc-gauss-in-row"
                        >
                          {rows.map((c) => (
                            <input
                              key={`ge-${r}-${c}`}
                              type="number"
                              step="1"
                              value={ge.augmented[r]![c]!}
                              onChange={(e) =>
                                updateGaussCell(r, c, e.target.value)
                              }
                            />
                          ))}
                          <span className="math-proc-gauss-sep">|</span>
                          <input
                            type="number"
                            step="1"
                            className="is-rhs"
                            value={ge.augmented[r]![3]!}
                            onChange={(e) =>
                              updateGaussCell(r, 3, e.target.value)
                            }
                          />
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })()}

            {/* Arbitrary K-Factor Matrix Chain Editor */}
            {config.kind === 'matrix-chain' &&
              (() => {
                const mc =
                  config.matrixChain ?? createDefaultMatrixChainConfig();
                const dim = mc.dimension;
                const patchChain = (
                  updater: (prev: typeof mc) => typeof mc,
                ) => {
                  onChangeConfig((prev) => ({
                    ...prev,
                    currentStep: 0,
                    matrixChain: updater(
                      prev.matrixChain ?? createDefaultMatrixChainConfig(),
                    ),
                  }));
                };

                const updateFactorCell = (
                  fIdx: number,
                  r: number,
                  c: number,
                  val: number,
                ) => {
                  patchChain((prev) => ({
                    ...prev,
                    factors: prev.factors.map((f, idx) => {
                      if (idx !== fIdx) return f;
                      const nextM = cloneMat3(f.matrix);
                      nextM[r]![c] = val;
                      return { ...f, matrix: nextM };
                    }),
                  }));
                };

                const addFactor = () => {
                  patchChain((prev) => {
                    const nextNum = prev.factors.length + 1;
                    const nextFactor: MatrixChainFactor = {
                      id: `mc-${Date.now().toString(36)}`,
                      label: `M${nextNum}`,
                      color:
                        FORMULA_EXPRESSION_PALETTE[
                          prev.factors.length %
                            FORMULA_EXPRESSION_PALETTE.length
                        ]!,
                      matrix: [
                        [1.2, 0.3, 0],
                        [0, 1.1, 0],
                        [0, 0, 1],
                      ],
                    };
                    return { ...prev, factors: [...prev.factors, nextFactor] };
                  });
                };

                return (
                  <div className="math-proc-chain-editor">
                    <div className="math-proc-input-head">
                      <div className="math-proc-dim-toggle">
                        {([2, 3] as const).map((d) => (
                          <button
                            key={d}
                            type="button"
                            className={`math-proc-dim-btn${dim === d ? ' is-active' : ''}`}
                            onClick={() =>
                              patchChain((prev) => ({ ...prev, dimension: d }))
                            }
                          >
                            {d}×{d}
                          </button>
                        ))}
                      </div>
                      <div className="math-proc-preset-row">
                        <button
                          type="button"
                          className="math-proc-preset-btn"
                          onClick={() =>
                            patchChain(() => createDefaultMatrixChainConfig())
                          }
                        >
                          旋转·拉伸·剪切
                        </button>
                        <button
                          type="button"
                          className="math-proc-preset-btn"
                          onClick={() =>
                            patchChain(() => ({
                              dimension: 2,
                              showReverseCompare: true,
                              factors: [
                                {
                                  id: 'pdp-1',
                                  label: 'P⁻¹ (换基)',
                                  color: '#10b981',
                                  matrix: [
                                    [0.5, 0.5, 0],
                                    [-0.5, 0.5, 0],
                                    [0, 0, 1],
                                  ],
                                },
                                {
                                  id: 'pdp-2',
                                  label: 'D (特征拉伸)',
                                  color: '#0ea5e9',
                                  matrix: [
                                    [2.4, 0, 0],
                                    [0, 0.6, 0],
                                    [0, 0, 1],
                                  ],
                                },
                                {
                                  id: 'pdp-3',
                                  label: 'P (还原基)',
                                  color: '#f59e0b',
                                  matrix: [
                                    [1, -1, 0],
                                    [1, 1, 0],
                                    [0, 0, 1],
                                  ],
                                },
                              ],
                            }))
                          }
                        >
                          相似对角化 P·D·P⁻¹
                        </button>
                        <button
                          type="button"
                          className="math-proc-preset-btn"
                          onClick={addFactor}
                        >
                          + 添加因子
                        </button>
                      </div>
                    </div>

                    <div className="math-chain-factors-list">
                      {mc.factors.map((f, fIdx) => (
                        <div key={f.id} className="math-chain-factor-card">
                          <div className="math-chain-factor-head">
                            <span
                              className="math-story-dot"
                              style={{ backgroundColor: f.color }}
                            />
                            <span className="math-chain-order-tag">
                              第 {fIdx + 1} 步
                            </span>
                            <input
                              type="text"
                              className="math-chain-label-input"
                              value={f.label}
                              onChange={(e) =>
                                patchChain((prev) => ({
                                  ...prev,
                                  factors: prev.factors.map((item, idx) =>
                                    idx === fIdx
                                      ? { ...item, label: e.target.value }
                                      : item,
                                  ),
                                }))
                              }
                            />
                            {mc.factors.length > 2 && (
                              <button
                                type="button"
                                className="math-obj-icon-btn is-danger"
                                title="移除此矩阵因子"
                                onClick={() =>
                                  patchChain((prev) => ({
                                    ...prev,
                                    factors: prev.factors.filter(
                                      (_, idx) => idx !== fIdx,
                                    ),
                                  }))
                                }
                              >
                                ×
                              </button>
                            )}
                          </div>
                          <div className={`math-obj-matrix-grid is-dim-${dim}`}>
                            {Array.from({ length: dim }).map((_, r) =>
                              Array.from({ length: dim }).map((__, c) => (
                                <ScrubNumber
                                  key={`${f.id}-${r}-${c}`}
                                  value={f.matrix[r]![c]!}
                                  min={-12}
                                  max={12}
                                  step={0.1}
                                  precision={2}
                                  onChange={(v) =>
                                    updateFactorCell(fIdx, r, c, v)
                                  }
                                />
                              )),
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })()}
          </section>

          {/* Quick clickable step outline */}
          <section className="math-proc-outline-card">
            <div className="math-proc-outline-title">推演步骤目录</div>
            <div className="math-proc-outline-list">
              {trace.steps.map((s) => (
                <button
                  key={s.index}
                  type="button"
                  className={`math-proc-outline-item ${s.index === currentStep.index ? 'is-active' : ''}`}
                  onClick={() => onSelectStep(s.index)}
                >
                  <span className="math-proc-outline-num">{s.index + 1}</span>
                  <span className="math-proc-outline-text">{s.title}</span>
                  {s.guess && (
                    <span className="math-proc-outline-guess">猜</span>
                  )}
                </button>
              ))}
            </div>
          </section>
        </>
      )}
    </div>
  );
}
