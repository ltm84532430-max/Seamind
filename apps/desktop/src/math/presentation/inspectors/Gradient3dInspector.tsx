import type {
  Gradient3dConfig,
  GradientOptimizerKind,
} from '../../domain/math-studio-types';
import type { Gradient3dResult } from '../../solvers/math-solvers';
import { ScrubNumber } from '../ScrubNumber';

interface Gradient3dInspectorProps {
  config: Gradient3dConfig;
  result: Gradient3dResult;
  onUpdate: (patch: Partial<Gradient3dConfig>) => void;
  onToggleOptimizer: (opt: GradientOptimizerKind) => void;
  onStartPlayback: () => void;
}

export function Gradient3dInspector({
  config,
  result,
  onUpdate,
  onToggleOptimizer,
  onStartPlayback,
}: Gradient3dInspectorProps) {
  return (
    <div className="math-controls-group">
      <label className="math-field">
        <span>损失曲面 z = f(x, y)</span>
        <input
          type="text"
          className="math-input math-mono"
          value={config.expression}
          onChange={(e) => onUpdate({ expression: e.target.value })}
        />
      </label>
      {!result.ok && <div className="math-inline-error">{result.error}</div>}
      {result.warning && (
        <div role="status" className="math-inline-error">
          {result.warning}
        </div>
      )}
      <div className="math-preset-row">
        {[
          [
            '0.28 * x^2 + 0.85 * y^2 + 0.25 * sin(1.6 * x) * cos(1.6 * y)',
            '非凸波浪碗',
          ],
          ['0.32 * (x^2 - y^2) + 0.06 * (x^4 + y^4)', '双曲鞍面'],
          ['0.04 * ((1 - x)^2 + 12 * (y - 0.4 * x^2)^2)', 'Rosenbrock 谷'],
        ].map(([expr, name]) => (
          <button
            key={name}
            type="button"
            className="math-chip-btn"
            onClick={() => {
              onUpdate({ expression: expr, currentStep: 0 });
              onStartPlayback();
            }}
          >
            {name}
          </button>
        ))}
      </div>

      <div className="math-toggle-row">
        {(
          [
            ['sgd', '梯度下降 (橙)'],
            ['momentum', 'Momentum (蓝)'],
            ['adam', 'Adam (绿)'],
          ] as const
        ).map(([opt, label]) => (
          <label key={opt} className="math-check">
            <input
              type="checkbox"
              checked={config.optimizers.includes(opt)}
              onChange={() => onToggleOptimizer(opt)}
            />
            <span>{label}</span>
          </label>
        ))}
      </div>

      <div className="math-scrub-strip">
        <span>起点坐标</span>
        <ScrubNumber
          prefix="x₀ = "
          value={config.startX}
          min={-3.2}
          max={3.2}
          step={0.1}
          onChange={(v) => onUpdate({ startX: v })}
        />
        <ScrubNumber
          prefix="y₀ = "
          value={config.startY}
          min={-3.2}
          max={3.2}
          step={0.1}
          onChange={(v) => onUpdate({ startY: v })}
        />
      </div>

      <label className="math-slider-field">
        <div className="math-slider-head">
          <span>学习率 η</span>
          <ScrubNumber
            value={config.learningRate}
            min={0.01}
            max={0.45}
            step={0.005}
            precision={3}
            onChange={(v) => onUpdate({ learningRate: v })}
          />
        </div>
        <input
          type="range"
          min={0.01}
          max={0.45}
          step={0.005}
          value={config.learningRate}
          onChange={(e) => onUpdate({ learningRate: Number(e.target.value) })}
        />
      </label>

      <div className="math-toggle-row">
        <label className="math-check">
          <input
            type="checkbox"
            checked={config.showTangentPlane}
            onChange={(e) => onUpdate({ showTangentPlane: e.target.checked })}
          />
          <span>切平面与 −∇f 箭头</span>
        </label>
        <label className="math-check">
          <input
            type="checkbox"
            checked={config.showContours}
            onChange={(e) => onUpdate({ showContours: e.target.checked })}
          />
          <span>着色器等高线与投影</span>
        </label>
      </div>

      <div className="math-eigen-list math-optimizer-readings">
        <span className="math-section-label">优化器实时读数</span>
        {config.optimizers.map((opt) => {
          const path = result.trajectories[opt];
          const pt = path[Math.min(path.length - 1, config.currentStep)];
          if (!pt) return null;
          return (
            <div key={opt} className="math-eigen-row">
              <strong>{opt.toUpperCase()}</strong>
              <span>Loss = {pt.z.toFixed(4)}</span>
              <span className="math-eigen-vec">
                ‖∇f‖ = {pt.gradNorm.toFixed(3)}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
