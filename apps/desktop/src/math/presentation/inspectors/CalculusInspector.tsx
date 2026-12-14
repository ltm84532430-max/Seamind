import type { CalculusConfig } from '../../domain/math-studio-types';
import type { CalculusResult } from '../../solvers/math-solvers';
import { ScrubNumber } from '../ScrubNumber';

interface CalculusInspectorProps {
  config: CalculusConfig;
  result: CalculusResult;
  onUpdate: (patch: Partial<CalculusConfig>) => void;
}

export function CalculusInspector({
  config,
  result,
  onUpdate,
}: CalculusInspectorProps) {
  return (
    <div className="math-controls-group">
      <div className="math-seg-row">
        {(
          [
            ['integral', '定积分 · 黎曼和'],
            ['tangent', '导数 · 动态切线'],
            ['fourier', '傅里叶级数'],
          ] as const
        ).map(([mode, label]) => (
          <button
            key={mode}
            type="button"
            className={`math-seg-btn${config.mode === mode ? ' is-active' : ''}`}
            onClick={() => onUpdate({ mode })}
          >
            {label}
          </button>
        ))}
      </div>

      {config.mode !== 'fourier' ? (
        <>
          <label className="math-field">
            <span>函数表达式 f(x)</span>
            <input
              type="text"
              className="math-input math-mono"
              value={config.expression}
              onChange={(e) => onUpdate({ expression: e.target.value })}
            />
          </label>
          {!result.ok && (
            <div className="math-inline-error">{result.error}</div>
          )}
          <div className="math-preset-row">
            {[
              ['sin(x) + 0.12 * x^2 + 1.1', '正弦叠加'],
              ['exp(-0.25 * x^2) * cos(2 * x)', '阻尼高斯'],
              ['0.25 * x^3 - x', '三次拐点'],
              ['1 / (1 + exp(-x))', 'Sigmoid'],
            ].map(([expr, name]) => (
              <button
                key={name}
                type="button"
                className="math-chip-btn"
                onClick={() => onUpdate({ expression: expr })}
              >
                {name}
              </button>
            ))}
          </div>

          {config.mode === 'integral' ? (
            <>
              <div className="math-scrub-strip">
                <span>积分区间</span>
                <ScrubNumber
                  prefix="a = "
                  value={config.integralA}
                  min={-8}
                  max={8}
                  step={0.1}
                  onChange={(v) => onUpdate({ integralA: v })}
                />
                <ScrubNumber
                  prefix="b = "
                  value={config.integralB}
                  min={-8}
                  max={8}
                  step={0.1}
                  onChange={(v) => onUpdate({ integralB: v })}
                />
              </div>
              <label className="math-slider-field">
                <div className="math-slider-head">
                  <span>黎曼矩形细分数 n</span>
                  <ScrubNumber
                    value={config.riemannSteps}
                    min={2}
                    max={64}
                    step={1}
                    precision={0}
                    onChange={(v) => onUpdate({ riemannSteps: Math.round(v) })}
                  />
                </div>
                <input
                  type="range"
                  min={2}
                  max={64}
                  value={config.riemannSteps}
                  onChange={(e) =>
                    onUpdate({ riemannSteps: Number(e.target.value) })
                  }
                />
              </label>
              <div className="math-seg-row">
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
                    className={`math-seg-btn${config.riemannMethod === m ? ' is-active' : ''}`}
                    onClick={() => onUpdate({ riemannMethod: m })}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <div className="math-metrics-grid">
                <div className="math-metric-box">
                  <span>黎曼和近似</span>
                  <strong>{result.riemannSum.toFixed(5)}</strong>
                </div>
                <div className="math-metric-box">
                  <span>Gauss-Kronrod</span>
                  <strong>{result.simpsonIntegral.toFixed(5)}</strong>
                </div>
                <div className="math-metric-box">
                  <span>绝对误差</span>
                  <strong>
                    {Math.abs(
                      result.riemannSum - result.simpsonIntegral,
                    ).toFixed(5)}
                  </strong>
                </div>
              </div>
            </>
          ) : (
            <>
              <label className="math-slider-field">
                <div className="math-slider-head">
                  <span>切点位置 x₀</span>
                  <ScrubNumber
                    value={config.tangentX}
                    min={config.xMin}
                    max={config.xMax}
                    step={0.05}
                    onChange={(v) => onUpdate({ tangentX: v })}
                  />
                </div>
                <input
                  type="range"
                  min={config.xMin}
                  max={config.xMax}
                  step={0.05}
                  value={config.tangentX}
                  onChange={(e) =>
                    onUpdate({ tangentX: Number(e.target.value) })
                  }
                />
              </label>
              {result.tangentPoint && (
                <div className="math-metrics-grid">
                  <div className="math-metric-box">
                    <span>f(x₀)</span>
                    <strong>{result.tangentPoint.y.toFixed(4)}</strong>
                  </div>
                  <div className="math-metric-box">
                    <span>斜率 f′(x₀)</span>
                    <strong>{result.tangentPoint.slope.toFixed(4)}</strong>
                  </div>
                  <div className="math-metric-box">
                    <span>曲率 f″(x₀)</span>
                    <strong>
                      {result.tangentPoint.secondDeriv.toFixed(3)}
                    </strong>
                  </div>
                </div>
              )}
            </>
          )}
        </>
      ) : (
        <>
          <div className="math-seg-row">
            {(
              [
                ['square', '方波'],
                ['sawtooth', '锯齿波'],
                ['triangle', '三角波'],
              ] as const
            ).map(([w, label]) => (
              <button
                key={w}
                type="button"
                className={`math-seg-btn${config.fourierWave === w ? ' is-active' : ''}`}
                onClick={() => onUpdate({ fourierWave: w })}
              >
                {label}
              </button>
            ))}
          </div>
          <label className="math-slider-field">
            <div className="math-slider-head">
              <span>傅里叶谐波阶数 N</span>
              <ScrubNumber
                value={config.fourierTerms}
                min={1}
                max={30}
                step={1}
                precision={0}
                onChange={(v) => onUpdate({ fourierTerms: Math.round(v) })}
              />
            </div>
            <input
              type="range"
              min={1}
              max={30}
              value={config.fourierTerms}
              onChange={(e) =>
                onUpdate({ fourierTerms: Number(e.target.value) })
              }
            />
          </label>
          <div className="math-metrics-grid">
            <div className="math-metric-box">
              <span>L² 均方根误差</span>
              <strong>{result.fourierL2Error.toFixed(4)}</strong>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
