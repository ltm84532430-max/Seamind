import type { LinearAlgebraConfig } from '../../domain/math-studio-types';
import type { LinearAlgebraResult } from '../../solvers/math-solvers';

interface LinearAlgebraInspectorProps {
  config: LinearAlgebraConfig;
  result: LinearAlgebraResult;
  onUpdate: (patch: Partial<LinearAlgebraConfig>) => void;
  onSetMatrixCell: (row: number, col: number, raw: string) => void;
  onStartPlayback: () => void;
}

export function LinearAlgebraInspector({
  config,
  result,
  onUpdate,
  onSetMatrixCell,
  onStartPlayback,
}: LinearAlgebraInspectorProps) {
  return (
    <div className="math-controls-group">
      <div className="math-seg-row">
        <button
          type="button"
          className={`math-seg-btn${config.dimension === 2 ? ' is-active' : ''}`}
          onClick={() => onUpdate({ dimension: 2 })}
        >
          2×2 平面变换
        </button>
        <button
          type="button"
          className={`math-seg-btn${config.dimension === 3 ? ' is-active' : ''}`}
          onClick={() => onUpdate({ dimension: 3 })}
        >
          3×3 空间变换
        </button>
      </div>

      <div className="math-matrix-section">
        <span className="math-section-label">可编辑变换矩阵 A</span>
        <div
          className={`math-matrix-grid${config.dimension === 3 ? ' is-3x3' : ''}`}
        >
          {Array.from({ length: config.dimension }, (_, r) =>
            Array.from({ length: config.dimension }, (__, c) => (
              <input
                key={`${r}-${c}`}
                type="number"
                step={0.1}
                className="math-matrix-cell"
                value={config.matrix[r]![c]}
                onChange={(e) => onSetMatrixCell(r, c, e.target.value)}
              />
            )),
          )}
        </div>
      </div>

      <div className="math-preset-row">
        <button
          type="button"
          className="math-chip-btn"
          onClick={() =>
            onUpdate({
              matrix: [
                [1, 0.85, 0],
                [0, 1, 0],
                [0, 0, 1],
              ],
              t: 1,
            })
          }
        >
          水平剪切
        </button>
        <button
          type="button"
          className="math-chip-btn"
          onClick={() =>
            onUpdate({
              matrix: [
                [0.71, -0.71, 0],
                [0.71, 0.71, 0],
                [0, 0, 1],
              ],
              t: 1,
            })
          }
        >
          旋转 45°
        </button>
        <button
          type="button"
          className="math-chip-btn"
          onClick={() =>
            onUpdate({
              dimension: 2,
              matrix: [
                [1.9, 0.9, 0],
                [0.3, 0.85, 0],
                [0, 0, 1],
              ],
              showSvdEllipse: true,
              t: 1,
            })
          }
        >
          SVD 椭圆
        </button>
        <button
          type="button"
          className="math-chip-btn"
          onClick={() => {
            onUpdate({
              dimension: 2,
              matrix: [
                [1.2, 0.6, 0],
                [1.2, 0.6, 0],
                [0, 0, 1],
              ],
              t: 0,
            });
            onStartPlayback();
          }}
        >
          ▶ 演示奇异降维
        </button>
      </div>

      <div className="math-toggle-row">
        <label className="math-check">
          <input
            type="checkbox"
            checked={config.showGrid}
            onChange={(e) => onUpdate({ showGrid: e.target.checked })}
          />
          <span>变换网格</span>
        </label>
        <label className="math-check">
          <input
            type="checkbox"
            checked={config.showUnitRegion}
            onChange={(e) => onUpdate({ showUnitRegion: e.target.checked })}
          />
          <span>行列式区域</span>
        </label>
        <label className="math-check">
          <input
            type="checkbox"
            checked={config.showEigenvectors}
            onChange={(e) => onUpdate({ showEigenvectors: e.target.checked })}
          />
          <span>特征直线</span>
        </label>
        {config.dimension === 2 && (
          <label className="math-check">
            <input
              type="checkbox"
              checked={Boolean(config.showSvdEllipse)}
              onChange={(e) => onUpdate({ showSvdEllipse: e.target.checked })}
            />
            <span>SVD 单位圆→椭圆</span>
          </label>
        )}
      </div>

      <div className="math-metrics-grid">
        <div className="math-metric-box">
          <span>det(A)</span>
          <strong>{result.determinant.toFixed(3)}</strong>
        </div>
        <div className="math-metric-box">
          <span>tr(A)</span>
          <strong>{result.trace.toFixed(3)}</strong>
        </div>
        {result.svd2d && (
          <div className="math-metric-box">
            <span>条件数 κ(A)</span>
            <strong>
              {Number.isFinite(result.svd2d.conditionNumber)
                ? result.svd2d.conditionNumber.toFixed(2)
                : '∞'}
            </strong>
          </div>
        )}
      </div>

      <div className="math-eigen-list">
        <span className="math-section-label">
          特征值 λ
          {result.svd2d
            ? ` · 奇异值 σ₁=${result.svd2d.sigma1.toFixed(2)}, σ₂=${result.svd2d.sigma2.toFixed(2)}`
            : ''}
        </span>
        {result.eigen.map((ev, idx) => (
          <div key={idx} className="math-eigen-row">
            <strong>λ{idx + 1}</strong>
            <span>
              {Math.abs(ev.imag) < 1e-5
                ? ev.real.toFixed(3)
                : `${ev.real.toFixed(2)} ${ev.imag >= 0 ? '+' : '−'} ${Math.abs(ev.imag).toFixed(2)}i`}
            </span>
            <span className="math-eigen-vec">
              {ev.vector
                ? `[${ev.vector
                    .slice(0, config.dimension)
                    .map((v) => v.toFixed(2))
                    .join(', ')}]`
                : '复旋转'}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}
