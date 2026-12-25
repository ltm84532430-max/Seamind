import { useState } from 'react';
import type { PythonEnvInfo } from '../terminal-api';
import { formatParamCount } from './ide-model';
import type { IdeInteractiveRunEntry, IdeTensorInspectItem } from './ide-types';

export interface IdeInteractivePanelProps {
  pythonEnvs: PythonEnvInfo[];
  selectedPythonPath: string;
  kernelState: 'idle' | 'starting' | 'ready' | 'running' | 'error';
  runs: IdeInteractiveRunEntry[];
  inspectedVars: IdeTensorInspectItem[];
  onSelectPythonPath: (path: string) => void;
  onResetKernel: () => void;
  onClearRuns: () => void;
  onRefreshVars: () => void;
  onClose: () => void;
}

function fmtStat(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  const abs = Math.abs(v);
  if (abs !== 0 && (abs < 1e-3 || abs >= 1e4)) return v.toExponential(2);
  return v.toFixed(3);
}

export function IdeInteractivePanel({
  pythonEnvs,
  selectedPythonPath,
  kernelState,
  runs,
  inspectedVars,
  onSelectPythonPath,
  onResetKernel,
  onClearRuns,
  onRefreshVars,
  onClose,
}: IdeInteractivePanelProps) {
  const [tab, setTab] = useState<'output' | 'tensors'>('output');

  const tensorLike = inspectedVars.filter((v) => v.category !== 'value');
  const scalarLike = inspectedVars.filter((v) => v.category === 'value');
  const nanAlertCount = tensorLike.filter(
    (v) => (v.nanCount ?? 0) > 0 || (v.infCount ?? 0) > 0,
  ).length;

  return (
    <aside
      className="ide-interactive-panel"
      aria-label="交互式运行与张量显微镜"
    >
      <div className="ide-panel-head">
        <div className="ide-interactive-head-left">
          <span
            className={`ide-kernel-dot is-${kernelState}`}
            title={`Python 内核状态：${kernelState}`}
          />
          <span className="ide-panel-title">交互台 · ML 显微镜</span>
        </div>
        <div className="ide-panel-actions">
          <button
            type="button"
            className="ide-panel-icon-btn"
            title="重置并清空持久化 Python 内核"
            onClick={onResetKernel}
          >
            重启内核
          </button>
          <button
            type="button"
            className="ide-panel-icon-btn"
            title="清空输出历史"
            onClick={onClearRuns}
          >
            清空
          </button>
          <button
            type="button"
            className="ide-panel-icon-btn"
            title="关闭右侧交互面板"
            onClick={onClose}
          >
            ×
          </button>
        </div>
      </div>

      {/* Python Environment Selector */}
      <div className="ide-interactive-env-row">
        <select
          className="ide-env-select"
          aria-label="选择交互执行 Python 环境"
          value={selectedPythonPath}
          onChange={(e) => onSelectPythonPath(e.target.value)}
        >
          <option value="">自动检测默认 Python</option>
          {pythonEnvs.map((env) => (
            <option key={env.id} value={env.pythonPath}>
              {env.label}
              {env.version ? ` (${env.version})` : ''}
            </option>
          ))}
        </select>
        <button
          type="button"
          className="ide-panel-icon-btn"
          title="重新扫描当前内核里的张量与变量"
          onClick={onRefreshVars}
        >
          ↻
        </button>
      </div>

      {/* Output vs Tensor Microscope Tabs */}
      <div className="ide-interactive-tabs" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'output'}
          className={`ide-interactive-tab${tab === 'output' ? ' is-active' : ''}`}
          onClick={() => setTab('output')}
        >
          执行输出 ({runs.length})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'tensors'}
          className={`ide-interactive-tab${tab === 'tensors' ? ' is-active' : ''}`}
          onClick={() => setTab('tensors')}
        >
          张量 & 变量 ({inspectedVars.length})
          {nanAlertCount > 0 && (
            <span className="ide-nan-pill">NaN/Inf ×{nanAlertCount}</span>
          )}
        </button>
      </div>

      <div className="ide-panel-scroll ide-interactive-scroll">
        {tab === 'output' ? (
          runs.length === 0 ? (
            <div className="ide-panel-empty">
              <p>
                在任意 <code>.py</code> 文件中写 <code># %%</code>{' '}
                即可出现内联运行按钮，或直接按 <strong>Shift+Enter</strong>{' '}
                交互执行当前区块 / 选中代码。
              </p>
            </div>
          ) : (
            runs.map((run) => (
              <div
                key={run.id}
                className={`ide-run-card${run.ok ? '' : ' is-error'}`}
              >
                <div className="ide-run-head">
                  <span className="ide-run-idx">In [{run.runIndex}]</span>
                  <strong className="ide-run-title">{run.cellTitle}</strong>
                  <span className="ide-run-ms">{run.durationMs} ms</span>
                </div>
                {run.stdout.trim() && (
                  <pre className="ide-run-pre">{run.stdout}</pre>
                )}
                {run.resultText.trim() && (
                  <pre className="ide-run-pre is-result">{run.resultText}</pre>
                )}
                {run.images.length > 0 && (
                  <div className="ide-run-images">
                    {run.images.map((src, i) => (
                      <img
                        key={i}
                        src={
                          src.startsWith('data:')
                            ? src
                            : `data:image/png;base64,${src}`
                        }
                        alt={`输出图表 ${i + 1}`}
                        className="ide-run-img"
                      />
                    ))}
                  </div>
                )}
                {(run.stderr.trim() || run.error) && (
                  <pre className="ide-run-pre is-err">
                    {run.error || run.stderr}
                  </pre>
                )}
              </div>
            ))
          )
        ) : inspectedVars.length === 0 ? (
          <div className="ide-panel-empty">
            <p>
              运行 Python 区块后，这里的张量显微镜会自动展示 Tensor / ndarray /
              nn.Module 维度、设备、分布与 NaN 告警。
            </p>
          </div>
        ) : (
          <div className="ide-tensor-list">
            {tensorLike.map((item) => {
              const hasAnomaly =
                (item.nanCount ?? 0) > 0 || (item.infCount ?? 0) > 0;
              return (
                <div
                  key={item.name}
                  className={`ide-tensor-card${hasAnomaly ? ' is-anomaly' : ''}`}
                >
                  <div className="ide-tensor-head">
                    <strong className="ide-tensor-name">{item.name}</strong>
                    <span className="ide-tensor-type">{item.typeName}</span>
                    {item.device && (
                      <span
                        className={`ide-tensor-dev${item.device.includes('cuda') ? ' is-cuda' : ''}`}
                      >
                        {item.device}
                      </span>
                    )}
                  </div>
                  <div className="ide-tensor-meta">
                    {item.shape && (
                      <span className="ide-tensor-pill is-shape">
                        {item.shape}
                      </span>
                    )}
                    {item.dtype && (
                      <span className="ide-tensor-pill">{item.dtype}</span>
                    )}
                    {item.requiresGrad && (
                      <span className="ide-tensor-pill is-grad">grad</span>
                    )}
                    {item.paramCount !== undefined && (
                      <span className="ide-tensor-pill is-shape">
                        {formatParamCount(item.paramCount)} params
                      </span>
                    )}
                    {hasAnomaly && (
                      <span className="ide-nan-pill">
                        {item.nanCount ? `NaN:${item.nanCount}` : ''}{' '}
                        {item.infCount ? `Inf:${item.infCount}` : ''}
                      </span>
                    )}
                  </div>
                  {(item.category === 'tensor' ||
                    item.category === 'array') && (
                    <div className="ide-tensor-stats">
                      <span>min {fmtStat(item.min)}</span>
                      <span>max {fmtStat(item.max)}</span>
                      <span>μ {fmtStat(item.mean)}</span>
                      <span>σ {fmtStat(item.std)}</span>
                      {item.gradNorm !== null &&
                        item.gradNorm !== undefined && (
                          <span className="is-grad">
                            ‖∇‖ {fmtStat(item.gradNorm)}
                          </span>
                        )}
                    </div>
                  )}
                  {item.preview && (
                    <div className="ide-tensor-preview">{item.preview}</div>
                  )}
                </div>
              );
            })}

            {scalarLike.length > 0 && (
              <div className="ide-var-table">
                {scalarLike.map((v) => (
                  <div key={v.name} className="ide-var-row">
                    <strong>{v.name}</strong>
                    <em>{v.typeName}</em>
                    <span>{v.preview}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </aside>
  );
}
