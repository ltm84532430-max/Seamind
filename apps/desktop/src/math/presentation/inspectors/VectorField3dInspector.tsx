import type { VectorField3dConfig } from '../../domain/math-studio-types';
import type { VectorField3dResult } from '../../solvers/math-solvers';

interface VectorField3dInspectorProps {
  config: VectorField3dConfig;
  result: VectorField3dResult;
  onUpdate: (patch: Partial<VectorField3dConfig>) => void;
}

export function VectorField3dInspector({
  config,
  result,
  onUpdate,
}: VectorField3dInspectorProps) {
  return (
    <div className="math-controls-group">
      <label className="math-field">
        <span>X 分量 u(x, y, z)</span>
        <input
          type="text"
          className="math-input math-mono"
          value={config.uExpr}
          onChange={(e) => onUpdate({ uExpr: e.target.value })}
        />
      </label>
      <label className="math-field">
        <span>Y 分量 v(x, y, z)</span>
        <input
          type="text"
          className="math-input math-mono"
          value={config.vExpr}
          onChange={(e) => onUpdate({ vExpr: e.target.value })}
        />
      </label>
      <label className="math-field">
        <span>Z 分量 w(x, y, z)</span>
        <input
          type="text"
          className="math-input math-mono"
          value={config.wExpr}
          onChange={(e) => onUpdate({ wExpr: e.target.value })}
        />
      </label>
      {!result.ok && <div className="math-inline-error">{result.error}</div>}
      <div className="math-preset-row">
        <button
          type="button"
          className="math-chip-btn"
          onClick={() =>
            onUpdate({
              uExpr: '-y',
              vExpr: 'x',
              wExpr: '0.35 * sin(x) * cos(y) - 0.15 * z',
            })
          }
        >
          螺旋涡旋
        </button>
        <button
          type="button"
          className="math-chip-btn"
          onClick={() =>
            onUpdate({
              uExpr: 'x / (x^2 + y^2 + z^2 + 0.5)',
              vExpr: 'y / (x^2 + y^2 + z^2 + 0.5)',
              wExpr: 'z / (x^2 + y^2 + z^2 + 0.5)',
            })
          }
        >
          点源辐射场
        </button>
        <button
          type="button"
          className="math-chip-btn"
          onClick={() =>
            onUpdate({
              uExpr: 'y - z',
              vExpr: 'z - x',
              wExpr: 'x - y',
            })
          }
        >
          斜轴环流
        </button>
      </div>
      <label className="math-slider-field">
        <div className="math-slider-head">
          <span>空间采样密度</span>
          <strong>
            {config.density}³ = {Math.pow(config.density, 3)} 箭头
          </strong>
        </div>
        <input
          type="range"
          min={3}
          max={8}
          value={config.density}
          onChange={(e) => onUpdate({ density: Number(e.target.value) })}
        />
      </label>
      <label className="math-check">
        <input
          type="checkbox"
          checked={config.showStreamlines}
          onChange={(e) => onUpdate({ showStreamlines: e.target.checked })}
        />
        <span>显示 RK4 流线轨迹</span>
      </label>
    </div>
  );
}
