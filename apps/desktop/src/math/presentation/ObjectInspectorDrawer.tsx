import { FORMULA_EXPRESSION_PALETTE } from '../domain/math-studio-types';
import {
  DEFAULT_SURFACE_RADIUS,
  MAX_SURFACE_SAMPLES,
  resolveSurfaceDomain,
  setSurfaceBoundary,
} from '../scene-graph/surface-domain';
import type { Matrix3x3 } from '../step-through/math-process-types';
import type {
  MathSceneObject,
  MathStrokeStyle,
} from '../scene-graph/math-scene-types';
import { ScrubNumber } from './ScrubNumber';

interface ObjectInspectorDrawerProps {
  obj: MathSceneObject;
  onPatch: (patch: Partial<MathSceneObject>) => void;
}

const STROKE_OPTIONS: ReadonlyArray<{ id: MathStrokeStyle; label: string }> = [
  { id: 'solid', label: '实线' },
  { id: 'dashed', label: '虚线' },
  { id: 'dotted', label: '点线' },
];

const MATRIX_PRESETS: ReadonlyArray<{
  label: string;
  dim: 2 | 3;
  matrix: Matrix3x3;
}> = [
  {
    label: '旋转 45°',
    dim: 2,
    matrix: [
      [0.71, -0.71, 0],
      [0.71, 0.71, 0],
      [0, 0, 1],
    ],
  },
  {
    label: '水平剪切',
    dim: 2,
    matrix: [
      [1, 1.2, 0],
      [0, 1, 0],
      [0, 0, 1],
    ],
  },
  {
    label: '对称拉伸',
    dim: 2,
    matrix: [
      [2.0, 0.5, 0],
      [0.5, 1.2, 0],
      [0, 0, 1],
    ],
  },
  {
    label: '奇异降维',
    dim: 2,
    matrix: [
      [1.6, 0.8, 0],
      [0.8, 0.4, 0],
      [0, 0, 1],
    ],
  },
];

const ODE_PRESETS: ReadonlyArray<{
  label: string;
  raw: string;
  dxExpr: string;
  dyExpr: string;
  dzExpr: string;
  initial: [number, number, number];
  dt: number;
  steps: number;
}> = [
  {
    label: 'Lorenz',
    raw: 'lorenz(10, 28, 8/3)',
    dxExpr: '10 * (y - x)',
    dyExpr: 'x * (28 - z) - y',
    dzExpr: 'x * y - (8 / 3) * z',
    initial: [0.1, 0, 0],
    dt: 0.008,
    steps: 2400,
  },
  {
    label: 'Rössler',
    raw: 'ode: rossler',
    dxExpr: '-y - z',
    dyExpr: 'x + 0.2 * y',
    dzExpr: '0.2 + z * (x - 5.7)',
    initial: [0.2, 0.2, 0.2],
    dt: 0.025,
    steps: 2200,
  },
  {
    label: 'Van der Pol',
    raw: 'ode: vanderpol',
    dxExpr: 'y',
    dyExpr: '1.5 * (1 - x^2) * y - x',
    dzExpr: '0',
    initial: [0.5, 0.5, 0],
    dt: 0.02,
    steps: 1400,
  },
];

function cloneMat(m: Matrix3x3): Matrix3x3 {
  return [
    [m[0][0], m[0][1], m[0][2]],
    [m[1][0], m[1][1], m[1][2]],
    [m[2][0], m[2][1], m[2][2]],
  ];
}

function formatMatrixRaw(dim: 2 | 3, m: Matrix3x3): string {
  const rows = m
    .slice(0, dim)
    .map(
      (r) =>
        `[${r
          .slice(0, dim)
          .map((v) => Number(v.toFixed(2)))
          .join(', ')}]`,
    )
    .join(', ');
  return `A = [${rows}]`;
}

export function ObjectInspectorDrawer({
  obj,
  onPatch,
}: ObjectInspectorDrawerProps) {
  const patchStyle = (partial: Partial<MathSceneObject['style']>) => {
    onPatch({ style: { ...obj.style, ...partial } });
  };
  const surface =
    obj.kind === 'surface-3d' ? resolveSurfaceDomain(obj.domain) : null;
  const patchDomain = (partial: Partial<MathSceneObject['domain']>) => {
    onPatch({ domain: { ...obj.domain, ...partial } });
  };

  return (
    <div className="math-obj-drawer" onClick={(e) => e.stopPropagation()}>
      {/* 1. Universal Style Controls: Color Swatches, Stroke, Line Width, Opacity, Reveal */}
      <div className="math-obj-drawer-section">
        <strong className="math-section-label">外观</strong>
        <div className="math-obj-swatch-row">
          <div className="math-obj-swatches">
            {FORMULA_EXPRESSION_PALETTE.map((hex) => (
              <button
                key={hex}
                type="button"
                className={`math-obj-swatch${obj.color.toLowerCase() === hex.toLowerCase() ? ' is-selected' : ''}`}
                style={{ backgroundColor: hex }}
                aria-label={`颜色 ${hex}`}
                onClick={() => onPatch({ color: hex })}
              />
            ))}
            <input
              type="color"
              className="math-obj-color-input"
              value={obj.color}
              title="自定义颜色"
              onChange={(e) => onPatch({ color: e.target.value })}
            />
          </div>
          <div className="math-obj-seg-group">
            {STROKE_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                className={`math-obj-seg-btn${obj.style.stroke === opt.id ? ' is-active' : ''}`}
                onClick={() => patchStyle({ stroke: opt.id })}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        <div className="math-obj-metrics-grid">
          <div className="math-obj-field">
            <span>线宽 px</span>
            <ScrubNumber
              value={obj.style.lineWidth}
              min={0.8}
              max={4.5}
              step={0.1}
              precision={1}
              onChange={(v) => patchStyle({ lineWidth: v })}
            />
          </div>
          <div className="math-obj-field">
            <span>不透明</span>
            <ScrubNumber
              value={obj.style.opacity}
              min={0.1}
              max={1}
              step={0.05}
              precision={2}
              onChange={(v) => patchStyle({ opacity: v })}
            />
          </div>
          <div
            className="math-obj-field"
            title={
              obj.kind === 'point-plane' && obj.pointPlaneData?.mode === 'plane'
                ? '1.00 表示无限延展平面；调小于 1 即显现有限边界并随数值缩放'
                : '控制曲线/路径渐进生长比例'
            }
          >
            <span>
              {obj.kind === 'point-plane' &&
              obj.pointPlaneData?.mode === 'plane'
                ? '路径生长 (1=无限)'
                : '路径生长'}
            </span>
            <ScrubNumber
              value={obj.revealProgress ?? 1}
              min={0.05}
              max={1}
              step={0.05}
              precision={2}
              onChange={(v) => onPatch({ revealProgress: v })}
            />
          </div>
        </div>
        {obj.kind === 'surface-3d' && (
          <div className="math-obj-toggle-row">
            <button
              type="button"
              className={`math-obj-toggle-pill${obj.style.showSurfaceGrid ? ' is-active' : ''}`}
              aria-pressed={Boolean(obj.style.showSurfaceGrid)}
              disabled={obj.style.wireframe}
              onClick={() =>
                patchStyle({
                  showSurfaceGrid: !obj.style.showSurfaceGrid,
                })
              }
            >
              曲面网格
            </button>
            <button
              type="button"
              aria-pressed={obj.style.showContours !== false}
              disabled={obj.style.wireframe}
              className={`math-obj-toggle-pill${obj.style.showContours !== false ? ' is-active' : ''}`}
              onClick={() =>
                patchStyle({ showContours: obj.style.showContours === false })
              }
            >
              等高线
            </button>
            <button
              type="button"
              className={`math-obj-toggle-pill${obj.style.wireframe ? ' is-active' : ''}`}
              aria-pressed={Boolean(obj.style.wireframe)}
              onClick={() => patchStyle({ wireframe: !obj.style.wireframe })}
            >
              线框模式
            </button>
          </div>
        )}
      </div>

      {/* 2. Domain & Sampling Controls for curves / surfaces / implicit / polar */}
      {(obj.kind === 'explicit-2d' ||
        obj.kind === 'implicit-2d' ||
        obj.kind === 'polar-2d' ||
        obj.kind === 'parametric-curve' ||
        obj.kind === 'surface-3d' ||
        obj.kind === 'inequality-2d') && (
        <div className="math-obj-drawer-section">
          <strong className="math-section-label">计算参数</strong>
          {surface && (
            <div
              className="math-obj-toggle-row math-surface-boundary"
              role="group"
              aria-label="曲面范围"
            >
              <span>范围</span>
              {(
                [
                  ['disk', '圆形'],
                  ['square', '方形'],
                  ['custom', '自定义'],
                ] as const
              ).map(([mode, label]) => (
                <button
                  key={mode}
                  type="button"
                  className={`math-obj-toggle-pill${surface.surfaceBoundary === mode ? ' is-active' : ''}`}
                  aria-pressed={surface.surfaceBoundary === mode}
                  onClick={() =>
                    onPatch({ domain: setSurfaceBoundary(surface, mode) })
                  }
                >
                  {label}
                </button>
              ))}
              <button
                type="button"
                className="math-obj-mini-chip"
                title="恢复以原点为中心、半径为 5 的圆形范围"
                onClick={() =>
                  onPatch({
                    domain: setSurfaceBoundary(
                      surface,
                      'disk',
                      DEFAULT_SURFACE_RADIUS,
                    ),
                  })
                }
              >
                默认范围
              </button>
            </div>
          )}
          <div className="math-obj-metrics-grid">
            {surface && surface.surfaceBoundary !== 'custom' ? (
              <div className="math-obj-field math-surface-radius">
                <span>
                  {surface.surfaceBoundary === 'disk' ? '半径' : '半宽'}
                </span>
                <ScrubNumber
                  value={surface.max}
                  min={0.25}
                  max={40}
                  step={0.25}
                  precision={2}
                  onChange={(r) =>
                    onPatch({
                      domain: setSurfaceBoundary(
                        surface,
                        surface.surfaceBoundary,
                        r,
                      ),
                    })
                  }
                />
                <span>X / Y ±{surface.max}</span>
              </div>
            ) : (
              <>
                <div className="math-obj-field">
                  <span>
                    {obj.kind === 'polar-2d'
                      ? 'θ 下限'
                      : obj.kind === 'parametric-curve'
                        ? 't 下限'
                        : 'X 下限'}
                  </span>
                  <ScrubNumber
                    value={obj.domain.min}
                    min={-40}
                    max={40}
                    step={0.25}
                    precision={2}
                    onChange={(v) => patchDomain({ min: v })}
                  />
                </div>
                <div className="math-obj-field">
                  <span>
                    {obj.kind === 'polar-2d'
                      ? 'θ 上限'
                      : obj.kind === 'parametric-curve'
                        ? 't 上限'
                        : 'X 上限'}
                  </span>
                  <ScrubNumber
                    value={obj.domain.max}
                    min={-40}
                    max={40}
                    step={0.25}
                    precision={2}
                    onChange={(v) => patchDomain({ max: v })}
                  />
                </div>
              </>
            )}
            <div className="math-obj-field">
              <span>采样点数</span>
              <ScrubNumber
                value={surface?.samples ?? obj.domain.samples}
                min={obj.kind === 'surface-3d' ? 16 : 40}
                max={obj.kind === 'surface-3d' ? MAX_SURFACE_SAMPLES : 600}
                step={obj.kind === 'surface-3d' ? 4 : 20}
                precision={0}
                onChange={(v) => patchDomain({ samples: Math.round(v) })}
              />
            </div>
          </div>

          {(surface?.surfaceBoundary === 'custom' ||
            obj.kind === 'implicit-2d') && (
            <div className="math-obj-metrics-grid">
              <div className="math-obj-field">
                <span>Y 下限</span>
                <ScrubNumber
                  value={obj.domain.min2 ?? obj.domain.min}
                  min={-40}
                  max={40}
                  step={0.25}
                  precision={2}
                  onChange={(v) => patchDomain({ min2: v })}
                />
              </div>
              <div className="math-obj-field">
                <span>Y 上限</span>
                <ScrubNumber
                  value={obj.domain.max2 ?? obj.domain.max}
                  min={-40}
                  max={40}
                  step={0.25}
                  precision={2}
                  onChange={(v) => patchDomain({ max2: v })}
                />
              </div>
            </div>
          )}

          {obj.kind === 'explicit-2d' && (
            <>
              <div className="math-obj-toggle-row">
                <button
                  type="button"
                  className={`math-obj-toggle-pill${obj.style.showKeyPoints !== false ? ' is-active' : ''}`}
                  onClick={() =>
                    patchStyle({
                      showKeyPoints: obj.style.showKeyPoints === false,
                    })
                  }
                >
                  零点与极值
                </button>
                <button
                  type="button"
                  className={`math-obj-toggle-pill${obj.style.showDerivative ? ' is-active' : ''}`}
                  onClick={() =>
                    patchStyle({ showDerivative: !obj.style.showDerivative })
                  }
                >
                  叠加导数 f&apos;(x)
                </button>
                <button
                  type="button"
                  className={`math-obj-toggle-pill${obj.style.showIntegral ? ' is-active' : ''}`}
                  onClick={() =>
                    patchStyle({ showIntegral: !obj.style.showIntegral })
                  }
                >
                  积分阴影 ∫
                </button>
              </div>
              {obj.style.showIntegral && (
                <div className="math-obj-metrics-grid">
                  <div className="math-obj-field">
                    <span>积分下限 a</span>
                    <ScrubNumber
                      value={obj.style.integralA ?? 0}
                      min={-20}
                      max={20}
                      step={0.1}
                      precision={2}
                      onChange={(v) => patchStyle({ integralA: v })}
                    />
                  </div>
                  <div className="math-obj-field">
                    <span>积分上限 b</span>
                    <ScrubNumber
                      value={obj.style.integralB ?? 3.14}
                      min={-20}
                      max={20}
                      step={0.1}
                      precision={2}
                      onChange={(v) => patchStyle({ integralB: v })}
                    />
                  </div>
                </div>
              )}
            </>
          )}

          {obj.kind === 'inequality-2d' && (
            <div className="math-obj-toggle-row">
              {(['<=', '>=', '<', '>'] as const).map((op) => (
                <button
                  key={op}
                  type="button"
                  className={`math-obj-toggle-pill${(obj.inequalityOp ?? '<=') === op ? ' is-active' : ''}`}
                  onClick={() => {
                    const rhs = obj.raw.replace(
                      /^[^=<>≤≥]+(?:<=|>=|≤|≥|<|>|=)\s*/,
                      '',
                    );
                    onPatch({
                      inequalityOp: op,
                      raw: `y ${op} ${rhs || '0'}`,
                    });
                  }}
                >
                  y {op} f(x)
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* 3. Visual Matrix Grid Editor */}
      {obj.kind === 'matrix-transform' && obj.matrixData && (
        <div className="math-obj-drawer-section">
          <div className="math-obj-toggle-row">
            {([2, 3] as const).map((dim) => (
              <button
                key={dim}
                type="button"
                className={`math-obj-toggle-pill${obj.matrixData!.dimension === dim ? ' is-active' : ''}`}
                onClick={() =>
                  onPatch({
                    raw: formatMatrixRaw(dim, obj.matrixData!.matrix),
                    matrixData: { ...obj.matrixData!, dimension: dim },
                  })
                }
              >
                {dim}×{dim}
              </button>
            ))}
            {MATRIX_PRESETS.map((p) => (
              <button
                key={p.label}
                type="button"
                className="math-obj-mini-chip"
                onClick={() =>
                  onPatch({
                    raw: formatMatrixRaw(p.dim, p.matrix),
                    matrixData: {
                      ...obj.matrixData!,
                      dimension: p.dim,
                      matrix: cloneMat(p.matrix),
                    },
                  })
                }
              >
                {p.label}
              </button>
            ))}
          </div>

          <div
            className={`math-obj-matrix-grid is-dim-${obj.matrixData.dimension}`}
          >
            {Array.from({ length: obj.matrixData.dimension }).map((_, r) =>
              Array.from({ length: obj.matrixData!.dimension }).map((__, c) => (
                <ScrubNumber
                  key={`${r}-${c}`}
                  value={obj.matrixData!.matrix[r]![c]!}
                  min={-12}
                  max={12}
                  step={0.1}
                  precision={2}
                  onChange={(v) => {
                    const nextM = cloneMat(obj.matrixData!.matrix);
                    nextM[r]![c] = v;
                    onPatch({
                      raw: formatMatrixRaw(obj.matrixData!.dimension, nextM),
                      matrixData: { ...obj.matrixData!, matrix: nextM },
                    });
                  }}
                />
              )),
            )}
          </div>

          <div className="math-obj-metrics-grid">
            <div className="math-obj-field">
              <span>形变进度 t</span>
              <ScrubNumber
                value={obj.matrixData.t}
                min={0}
                max={1}
                step={0.05}
                precision={2}
                onChange={(v) =>
                  onPatch({ matrixData: { ...obj.matrixData!, t: v } })
                }
              />
            </div>
          </div>

          <div className="math-obj-toggle-row">
            <button
              type="button"
              className={`math-obj-toggle-pill${obj.matrixData.showGrid ? ' is-active' : ''}`}
              onClick={() =>
                onPatch({
                  matrixData: {
                    ...obj.matrixData!,
                    showGrid: !obj.matrixData!.showGrid,
                  },
                })
              }
            >
              变换网格
            </button>
            <button
              type="button"
              className={`math-obj-toggle-pill${obj.matrixData.showUnitRegion ? ' is-active' : ''}`}
              onClick={() =>
                onPatch({
                  matrixData: {
                    ...obj.matrixData!,
                    showUnitRegion: !obj.matrixData!.showUnitRegion,
                  },
                })
              }
            >
              行列式面积
            </button>
            <button
              type="button"
              className={`math-obj-toggle-pill${obj.matrixData.showSvd ? ' is-active' : ''}`}
              onClick={() =>
                onPatch({
                  matrixData: {
                    ...obj.matrixData!,
                    showSvd: !obj.matrixData!.showSvd,
                  },
                })
              }
            >
              SVD 椭圆
            </button>
          </div>
        </div>
      )}

      {/* 4. Interactive Vector Endpoint Controls */}
      {obj.kind === 'vector' && obj.vectorData && (
        <div className="math-obj-drawer-section">
          <div className="math-obj-toggle-row">
            <button
              type="button"
              className={`math-obj-toggle-pill${!obj.vectorData.is3d ? ' is-active' : ''}`}
              onClick={() =>
                onPatch({
                  vectorData: {
                    ...obj.vectorData!,
                    is3d: false,
                    tip: [obj.vectorData!.tip[0], obj.vectorData!.tip[1], 0],
                  },
                })
              }
            >
              2D 向量
            </button>
            <button
              type="button"
              className={`math-obj-toggle-pill${obj.vectorData.is3d ? ' is-active' : ''}`}
              onClick={() =>
                onPatch({ vectorData: { ...obj.vectorData!, is3d: true } })
              }
            >
              3D 向量
            </button>
            <button
              type="button"
              className="math-obj-mini-chip"
              onClick={() => {
                const [tx, ty, tz] = obj.vectorData!.tip;
                const len = Math.hypot(tx, ty, tz) || 1;
                const u: [number, number, number] = [
                  Number((tx / len).toFixed(3)),
                  Number((ty / len).toFixed(3)),
                  Number((tz / len).toFixed(3)),
                ];
                onPatch({
                  raw: obj.vectorData!.is3d
                    ? `v = (${u[0]}, ${u[1]}, ${u[2]})`
                    : `v = (${u[0]}, ${u[1]})`,
                  vectorData: { ...obj.vectorData!, origin: [0, 0, 0], tip: u },
                });
              }}
            >
              单位化
            </button>
          </div>
          <div className="math-obj-metrics-grid">
            {(['x', 'y', ...(obj.vectorData.is3d ? ['z'] : [])] as const).map(
              (axis, i) => (
                <div key={axis} className="math-obj-field">
                  <span>终点 {axis}</span>
                  <ScrubNumber
                    value={obj.vectorData!.tip[i]!}
                    min={-20}
                    max={20}
                    step={0.1}
                    precision={2}
                    onChange={(v) => {
                      const nextTip: [number, number, number] = [
                        ...obj.vectorData!.tip,
                      ];
                      nextTip[i] = v;
                      onPatch({
                        raw: obj.vectorData!.is3d
                          ? `v = (${nextTip[0]}, ${nextTip[1]}, ${nextTip[2]})`
                          : `v = (${nextTip[0]}, ${nextTip[1]})`,
                        vectorData: { ...obj.vectorData!, tip: nextTip },
                      });
                    }}
                  />
                </div>
              ),
            )}
          </div>
        </div>
      )}

      {/* 5. Point / Plane Controls */}
      {obj.kind === 'point-plane' && obj.pointPlaneData && (
        <div className="math-obj-drawer-section">
          <div className="math-obj-toggle-row">
            <button
              type="button"
              className={`math-obj-toggle-pill${obj.pointPlaneData.mode === 'point' ? ' is-active' : ''}`}
              onClick={() =>
                onPatch({
                  pointPlaneData: { ...obj.pointPlaneData!, mode: 'point' },
                })
              }
            >
              可拖拽点
            </button>
            <button
              type="button"
              className={`math-obj-toggle-pill${obj.pointPlaneData.mode === 'plane' ? ' is-active' : ''}`}
              onClick={() =>
                onPatch({
                  pointPlaneData: { ...obj.pointPlaneData!, mode: 'plane' },
                })
              }
            >
              空间平面
            </button>
          </div>
          {obj.pointPlaneData.mode === 'point' ? (
            <div className="math-obj-metrics-grid">
              {(['x', 'y', 'z'] as const).map((ax, idx) => (
                <div key={ax} className="math-obj-field">
                  <span>{ax}</span>
                  <ScrubNumber
                    value={obj.pointPlaneData!.coords[idx]!}
                    min={-20}
                    max={20}
                    step={0.1}
                    precision={2}
                    onChange={(v) => {
                      const next: [number, number, number] = [
                        ...obj.pointPlaneData!.coords,
                      ];
                      next[idx] = v;
                      onPatch({
                        raw: `P = (${next.join(', ')})`,
                        pointPlaneData: {
                          ...obj.pointPlaneData!,
                          coords: next,
                        },
                      });
                    }}
                  />
                </div>
              ))}
            </div>
          ) : (
            <div className="math-obj-metrics-grid">
              {(['a', 'b', 'c'] as const).map((ax, idx) => (
                <div key={ax} className="math-obj-field">
                  <span>法向 {ax}</span>
                  <ScrubNumber
                    value={obj.pointPlaneData!.normal[idx]!}
                    min={-10}
                    max={10}
                    step={0.1}
                    precision={2}
                    onChange={(v) => {
                      const nextN: [number, number, number] = [
                        ...obj.pointPlaneData!.normal,
                      ];
                      nextN[idx] = v;
                      onPatch({
                        pointPlaneData: {
                          ...obj.pointPlaneData!,
                          normal: nextN,
                        },
                      });
                    }}
                  />
                </div>
              ))}
              <div className="math-obj-field">
                <span>常数 d</span>
                <ScrubNumber
                  value={obj.pointPlaneData.rhs}
                  min={-24}
                  max={24}
                  step={0.1}
                  precision={2}
                  onChange={(v) =>
                    onPatch({
                      pointPlaneData: { ...obj.pointPlaneData!, rhs: v },
                    })
                  }
                />
              </div>
              <div className="math-obj-toggle-row">
                <button
                  type="button"
                  className={`math-obj-toggle-pill${obj.pointPlaneData.showNormal !== false ? ' is-active' : ''}`}
                  onClick={() =>
                    onPatch({
                      pointPlaneData: {
                        ...obj.pointPlaneData!,
                        showNormal: obj.pointPlaneData!.showNormal === false,
                      },
                    })
                  }
                >
                  原点贯穿法向量 n
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* 6. ODE System Controls (Lorenz / Rössler / Van der Pol + History Trail) */}
      {obj.kind === 'ode-system' && obj.odeData && (
        <div className="math-obj-drawer-section">
          <div className="math-obj-toggle-row">
            {ODE_PRESETS.map((p) => (
              <button
                key={p.label}
                type="button"
                className="math-obj-mini-chip"
                onClick={() =>
                  onPatch({
                    raw: p.raw,
                    odeData: {
                      ...obj.odeData!,
                      dxExpr: p.dxExpr,
                      dyExpr: p.dyExpr,
                      dzExpr: p.dzExpr,
                      initial: [...p.initial] as [number, number, number],
                      dt: p.dt,
                      steps: p.steps,
                    },
                  })
                }
              >
                {p.label}
              </button>
            ))}
          </div>

          <div className="math-obj-ode-inputs">
            <label>
              <span>dx/dt</span>
              <input
                type="text"
                value={obj.odeData.dxExpr}
                onChange={(e) =>
                  onPatch({
                    raw: 'ode: custom',
                    odeData: { ...obj.odeData!, dxExpr: e.target.value },
                  })
                }
              />
            </label>
            <label>
              <span>dy/dt</span>
              <input
                type="text"
                value={obj.odeData.dyExpr}
                onChange={(e) =>
                  onPatch({
                    raw: 'ode: custom',
                    odeData: { ...obj.odeData!, dyExpr: e.target.value },
                  })
                }
              />
            </label>
            <label>
              <span>dz/dt</span>
              <input
                type="text"
                value={obj.odeData.dzExpr}
                onChange={(e) =>
                  onPatch({
                    raw: 'ode: custom',
                    odeData: { ...obj.odeData!, dzExpr: e.target.value },
                  })
                }
              />
            </label>
          </div>

          <div className="math-obj-metrics-grid">
            {(['x₀', 'y₀', 'z₀'] as const).map((lbl, idx) => (
              <div key={lbl} className="math-obj-field">
                <span>初值 {lbl}</span>
                <ScrubNumber
                  value={obj.odeData!.initial[idx]!}
                  min={-25}
                  max={25}
                  step={0.05}
                  precision={2}
                  onChange={(v) => {
                    const nextInit: [number, number, number] = [
                      ...obj.odeData!.initial,
                    ];
                    nextInit[idx] = v;
                    onPatch({
                      odeData: { ...obj.odeData!, initial: nextInit },
                    });
                  }}
                />
              </div>
            ))}
          </div>

          <div className="math-obj-metrics-grid">
            <div className="math-obj-field">
              <span>尾迹长度</span>
              <ScrubNumber
                value={obj.odeData.trailFraction}
                min={0.1}
                max={1}
                step={0.05}
                precision={2}
                onChange={(v) =>
                  onPatch({ odeData: { ...obj.odeData!, trailFraction: v } })
                }
              />
            </div>
            <div className="math-obj-field">
              <span>积分步数</span>
              <ScrubNumber
                value={obj.odeData.steps}
                min={200}
                max={4500}
                step={200}
                precision={0}
                onChange={(v) =>
                  onPatch({
                    odeData: { ...obj.odeData!, steps: Math.round(v) },
                  })
                }
              />
            </div>
          </div>
        </div>
      )}

      {/* 7. Vector Field Density Controls */}
      {obj.kind === 'vector-field' && (
        <div className="math-obj-drawer-section">
          <div className="math-obj-metrics-grid">
            <div className="math-obj-field">
              <span>空间范围</span>
              <ScrubNumber
                value={Math.abs(obj.domain.max || 2.4)}
                min={1.2}
                max={5}
                step={0.2}
                precision={1}
                onChange={(v) => patchDomain({ min: -v, max: v })}
              />
            </div>
            <div className="math-obj-field">
              <span>密度 N³</span>
              <ScrubNumber
                value={Math.min(7, Math.max(3, obj.domain.samples || 5))}
                min={3}
                max={7}
                step={1}
                precision={0}
                onChange={(v) => patchDomain({ samples: Math.round(v) })}
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
