import type {
  CltParentKind,
  ProbabilityConfig,
  ProbabilityDistributionKind,
} from '../../domain/math-studio-types';
import type {
  CltSimulationResult,
  ProbabilityResult,
} from '../../solvers/math-solvers';
import { ScrubNumber } from '../ScrubNumber';

interface ProbabilityInspectorProps {
  config: ProbabilityConfig;
  isCltMode: boolean;
  cltResult: CltSimulationResult | null;
  probabilityResult: ProbabilityResult | null;
  cltPlaying: boolean;
  onToggleCltPlay: () => void;
  onStopCltPlay: () => void;
  onUpdate: (patch: Partial<ProbabilityConfig>) => void;
}

export function ProbabilityInspector({
  config,
  isCltMode,
  cltResult,
  probabilityResult,
  cltPlaying,
  onToggleCltPlay,
  onStopCltPlay,
  onUpdate,
}: ProbabilityInspectorProps) {
  return (
    <div className="math-controls-group">
      <div className="math-seg-row">
        <button
          type="button"
          className={`math-seg-btn${!isCltMode ? ' is-active' : ''}`}
          onClick={() => {
            onStopCltPlay();
            onUpdate({ mode: 'distribution' });
          }}
        >
          经典概率分布
        </button>
        <button
          type="button"
          className={`math-seg-btn${isCltMode ? ' is-active' : ''}`}
          onClick={() => onUpdate({ mode: 'clt' })}
        >
          中心极限定理 (CLT)
        </button>
      </div>

      {isCltMode && cltResult ? (
        <>
          <div className="math-seg-row">
            {(
              [
                ['exponential', '偏态指数'],
                ['uniform', '均匀分布'],
                ['bimodal', '双峰分布'],
                ['dice', '掷骰子'],
              ] as Array<[CltParentKind, string]>
            ).map(([p, label]) => (
              <button
                key={p}
                type="button"
                className={`math-seg-btn${(config.cltParent ?? 'exponential') === p ? ' is-active' : ''}`}
                onClick={() => onUpdate({ cltParent: p })}
              >
                {label}
              </button>
            ))}
          </div>

          <label className="math-slider-field">
            <div className="math-slider-head">
              <span>每组抽样容量 n（观察收敛为正态）</span>
              <ScrubNumber
                value={config.cltSampleSize ?? 8}
                min={1}
                max={40}
                step={1}
                precision={0}
                prefix="n = "
                onChange={(v) => {
                  onStopCltPlay();
                  onUpdate({ cltSampleSize: Math.round(v) });
                }}
              />
            </div>
            <div className="math-playback-row">
              <button
                type="button"
                className="math-chip-btn"
                onClick={onToggleCltPlay}
              >
                {cltPlaying ? '暂停' : '▶ n=1→30'}
              </button>
              <input
                type="range"
                min={1}
                max={40}
                value={config.cltSampleSize ?? 8}
                onChange={(e) => {
                  onStopCltPlay();
                  onUpdate({ cltSampleSize: Number(e.target.value) });
                }}
              />
            </div>
          </label>

          <label className="math-slider-field">
            <div className="math-slider-head">
              <span>独立抽样实验次数</span>
              <strong>{config.cltDraws ?? 1200}</strong>
            </div>
            <input
              type="range"
              min={200}
              max={4000}
              step={200}
              value={config.cltDraws ?? 1200}
              onChange={(e) => onUpdate({ cltDraws: Number(e.target.value) })}
            />
          </label>

          <div className="math-metrics-grid">
            <div className="math-metric-box">
              <span>理论标准误 σ/√n</span>
              <strong>{cltResult.seMean.toFixed(3)}</strong>
            </div>
            <div className="math-metric-box">
              <span>经验标准差</span>
              <strong>{cltResult.empiricalStd.toFixed(3)}</strong>
            </div>
            <div className="math-metric-box">
              <span>样本偏度（→0）</span>
              <strong>{cltResult.empiricalSkewness.toFixed(3)}</strong>
            </div>
          </div>
        </>
      ) : probabilityResult ? (
        <>
          <div className="math-seg-row">
            {(
              [
                ['normal', '正态'],
                ['binomial', '二项'],
                ['poisson', '泊松'],
                ['exponential', '指数'],
                ['beta', 'Beta'],
              ] as Array<[ProbabilityDistributionKind, string]>
            ).map(([dist, label]) => (
              <button
                key={dist}
                type="button"
                className={`math-seg-btn${config.distribution === dist ? ' is-active' : ''}`}
                onClick={() => onUpdate({ distribution: dist })}
              >
                {label}
              </button>
            ))}
          </div>

          {config.distribution === 'normal' && (
            <>
              <label className="math-slider-field">
                <div className="math-slider-head">
                  <span>均值 μ</span>
                  <ScrubNumber
                    value={config.mu}
                    min={-4}
                    max={4}
                    step={0.1}
                    onChange={(v) => onUpdate({ mu: v })}
                  />
                </div>
                <input
                  type="range"
                  min={-4}
                  max={4}
                  step={0.1}
                  value={config.mu}
                  onChange={(e) => onUpdate({ mu: Number(e.target.value) })}
                />
              </label>
              <label className="math-slider-field">
                <div className="math-slider-head">
                  <span>标准差 σ</span>
                  <ScrubNumber
                    value={config.sigma}
                    min={0.3}
                    max={3}
                    step={0.05}
                    onChange={(v) => onUpdate({ sigma: v })}
                  />
                </div>
                <input
                  type="range"
                  min={0.3}
                  max={3}
                  step={0.05}
                  value={config.sigma}
                  onChange={(e) => onUpdate({ sigma: Number(e.target.value) })}
                />
              </label>
            </>
          )}

          {config.distribution === 'binomial' && (
            <>
              <label className="math-slider-field">
                <div className="math-slider-head">
                  <span>试验次数 n</span>
                  <strong>{config.trials}</strong>
                </div>
                <input
                  type="range"
                  min={2}
                  max={50}
                  value={config.trials}
                  onChange={(e) => onUpdate({ trials: Number(e.target.value) })}
                />
              </label>
              <label className="math-slider-field">
                <div className="math-slider-head">
                  <span>成功概率 p</span>
                  <strong>{config.prob.toFixed(2)}</strong>
                </div>
                <input
                  type="range"
                  min={0.05}
                  max={0.95}
                  step={0.01}
                  value={config.prob}
                  onChange={(e) => onUpdate({ prob: Number(e.target.value) })}
                />
              </label>
            </>
          )}

          {(config.distribution === 'poisson' ||
            config.distribution === 'exponential') && (
            <label className="math-slider-field">
              <div className="math-slider-head">
                <span>速率参数 λ</span>
                <strong>{config.lambda.toFixed(2)}</strong>
              </div>
              <input
                type="range"
                min={0.3}
                max={config.distribution === 'poisson' ? 18 : 5}
                step={0.1}
                value={config.lambda}
                onChange={(e) => onUpdate({ lambda: Number(e.target.value) })}
              />
            </label>
          )}

          {config.distribution === 'beta' && (
            <>
              <label className="math-slider-field">
                <div className="math-slider-head">
                  <span>形状参数 α</span>
                  <strong>{config.alpha.toFixed(1)}</strong>
                </div>
                <input
                  type="range"
                  min={0.6}
                  max={15}
                  step={0.2}
                  value={config.alpha}
                  onChange={(e) => onUpdate({ alpha: Number(e.target.value) })}
                />
              </label>
              <label className="math-slider-field">
                <div className="math-slider-head">
                  <span>形状参数 β</span>
                  <strong>{config.beta.toFixed(1)}</strong>
                </div>
                <input
                  type="range"
                  min={0.6}
                  max={15}
                  step={0.2}
                  value={config.beta}
                  onChange={(e) => onUpdate({ beta: Number(e.target.value) })}
                />
              </label>
            </>
          )}

          <div className="math-scrub-strip">
            <span>阴影区间</span>
            <ScrubNumber
              prefix="a = "
              value={config.rangeA}
              min={-8}
              max={20}
              step={0.1}
              onChange={(v) => onUpdate({ rangeA: v })}
            />
            <ScrubNumber
              prefix="b = "
              value={config.rangeB}
              min={-8}
              max={20}
              step={0.1}
              onChange={(v) => onUpdate({ rangeB: v })}
            />
          </div>

          <label className="math-slider-field">
            <div className="math-slider-head">
              <span>蒙特卡洛抽样 N</span>
              <strong>{config.monteCarloSamples}</strong>
            </div>
            <input
              type="range"
              min={0}
              max={5000}
              step={100}
              value={config.monteCarloSamples}
              onChange={(e) =>
                onUpdate({ monteCarloSamples: Number(e.target.value) })
              }
            />
          </label>

          <div className="math-toggle-row">
            <label className="math-check">
              <input
                type="checkbox"
                checked={config.showCdf}
                onChange={(e) => onUpdate({ showCdf: e.target.checked })}
              />
              <span>叠加 CDF 曲线</span>
            </label>
            <button
              type="button"
              className="math-chip-btn"
              onClick={() =>
                onUpdate({
                  monteCarloSeed: (config.monteCarloSeed * 31 + 17) % 99991,
                })
              }
            >
              重新随机抽样
            </button>
          </div>

          <div className="math-metrics-grid">
            <div className="math-metric-box">
              <span>P(a ≤ X ≤ b)</span>
              <strong>
                {(probabilityResult.intervalProb * 100).toFixed(2)}%
              </strong>
            </div>
            <div className="math-metric-box">
              <span>理论 μ / σ</span>
              <strong>
                {probabilityResult.theoreticalMean.toFixed(2)} /{' '}
                {probabilityResult.theoreticalStd.toFixed(2)}
              </strong>
            </div>
            <div className="math-metric-box">
              <span>样本 μ̂ / σ̂</span>
              <strong>
                {probabilityResult.sampleMean.toFixed(2)} /{' '}
                {probabilityResult.sampleStd.toFixed(2)}
              </strong>
            </div>
          </div>
        </>
      ) : null}
    </div>
  );
}
