import React, { useEffect, useState } from 'react';
import { literatureApi } from './literature-api';
import type {
  MineruBackend,
  MineruConfig,
  MineruDevice,
  MineruInstallProgressEvent,
  MineruLang,
  MineruModelSource,
  MineruParseMethod,
  MineruRuntime,
  MineruStatus,
} from './mineru-types';

interface PaperMineruSettingsModalProps {
  open: boolean;
  status: MineruStatus | null;
  config: MineruConfig | null;
  checkingStatus: boolean;
  onRefreshStatus: () => Promise<void>;
  onSaveConfig: (next: MineruConfig) => Promise<void>;
  onClose: () => void;
}

const DEFAULT_CONFIG: MineruConfig = {
  runtime: 'auto',
  backend: 'pipeline',
  device: 'auto',
  lang: 'ch',
  parseMethod: 'auto',
  formulaEnable: true,
  tableEnable: true,
  modelSource: 'modelscope',
  executablePath: null,
  wslDistro: null,
  localServerUrl: 'http://127.0.0.1:8000',
};

export const PaperMineruSettingsModal: React.FC<
  PaperMineruSettingsModalProps
> = ({
  open,
  status,
  config,
  checkingStatus,
  onRefreshStatus,
  onSaveConfig,
  onClose,
}) => {
  const [draft, setDraft] = useState<MineruConfig>(config ?? DEFAULT_CONFIG);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [installing, setInstalling] = useState(false);
  const [installProgress, setInstallProgress] =
    useState<MineruInstallProgressEvent | null>(null);
  const [installLogs, setInstallLogs] = useState<string[]>([]);
  const [installWithCuda, setInstallWithCuda] = useState(true);
  const [installExtra, setInstallExtra] = useState<
    'default' | 'torch' | 'full'
  >('default');
  const [copiedCmd, setCopiedCmd] = useState<string | null>(null);

  useEffect(() => {
    if (config) setDraft(config);
  }, [config, open]);

  useEffect(() => {
    if (status) {
      setInstallWithCuda(Boolean(status.gpu));
    }
  }, [status?.gpu?.name]);

  useEffect(() => {
    if (!open) return;
    let active = true;
    let unlisten: (() => void) | null = null;
    void literatureApi
      .listenMineruInstallProgress((event) => {
        if (!active) return;
        setInstallProgress(event);
        if (event.logLine) {
          setInstallLogs((prev) => [...prev.slice(-60), event.logLine!]);
        }
        if (event.done) {
          setInstalling(false);
        }
      })
      .then((fn) => {
        if (!active) fn();
        else unlisten = fn;
      })
      .catch(() => {});
    return () => {
      active = false;
      unlisten?.();
    };
  }, [open]);

  if (!open) return null;

  const handleSave = async () => {
    setSaving(true);
    setSaveError('');
    try {
      await onSaveConfig(draft);
      await onRefreshStatus();
      onClose();
    } catch (cause) {
      setSaveError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setSaving(false);
    }
  };

  const handleInstallManagedEnv = async () => {
    setInstalling(true);
    setSaveError('');
    setInstallLogs([]);
    setInstallProgress({
      stage: 'preparing',
      percent: 4,
      message: '正在启动本地隔离虚拟环境安装流程…',
      logLine: null,
      done: false,
      error: null,
    });
    try {
      await literatureApi.installMineruLocalEnv({
        enableCuda: installExtra !== 'default' && installWithCuda,
        packageExtra: installExtra,
      });
      await onRefreshStatus();
    } catch (cause) {
      const msg = cause instanceof Error ? cause.message : String(cause);
      setSaveError(msg);
    } finally {
      setInstalling(false);
    }
  };

  const handleCancelInstall = async () => {
    try {
      await literatureApi.cancelMineruLocalInstall();
    } catch {
      // Ignore cancel errors when installer already exited.
    }
  };

  const copyCommand = async (id: string, cmd: string) => {
    try {
      await navigator.clipboard.writeText(cmd);
      setCopiedCmd(id);
      window.setTimeout(() => setCopiedCmd(null), 1600);
    } catch {
      // Ignore clipboard permission failure.
    }
  };

  const wslSetupCmd =
    'uv venv --python 3.12 ~/.venvs/mineru && source ~/.venvs/mineru/bin/activate && uv pip install -U mineru';
  const localApiCmd = 'mineru server start';

  return (
    <div
      className="mineru-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="本地 MinerU 引擎与 GPU 配置"
      onClick={onClose}
    >
      <div
        className="mineru-modal"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="mineru-modal-head">
          <div>
            <h3>本地 MinerU 解析引擎配置</h3>
            <p>
              纯本地运行（不调用外部云端 API），支持本机 NVIDIA GPU / WSL2 GPU /
              本地自建服务
            </p>
          </div>
          <button
            type="button"
            className="mineru-modal-close"
            onClick={onClose}
            aria-label="关闭配置"
          >
            ×
          </button>
        </div>

        <div className="mineru-modal-body">
          {/* 硬件与本地环境诊断 */}
          <section className="mineru-settings-section">
            <div className="mineru-settings-section-head">
              <span>本机硬件与运行环境诊断</span>
              <button
                type="button"
                className="mineru-btn-ghost"
                disabled={checkingStatus || installing}
                onClick={() => void onRefreshStatus()}
              >
                {checkingStatus ? '探测中…' : '重新检测'}
              </button>
            </div>

            <div className="mineru-probe-grid">
              <div className="mineru-probe-card">
                <span className="mineru-probe-label">本地 GPU 硬件</span>
                <strong className={status?.gpu ? 'is-ok' : ''}>
                  {status?.gpu
                    ? `${status.gpu.name} (${(status.gpu.vramMb / 1024).toFixed(1)} GB)`
                    : '未检测到 NVIDIA GPU（CPU 可用）'}
                </strong>
                <small>
                  {status?.gpu
                    ? `推荐后端：${status.gpu.recommendedBackend} · 设备：cuda`
                    : '推荐后端：pipeline · 设备：cpu'}
                </small>
              </div>

              <div className="mineru-probe-card">
                <span className="mineru-probe-label">Windows 本地 CLI</span>
                <strong className={status?.localCli.available ? 'is-ok' : ''}>
                  {status?.localCli.available
                    ? status.localCli.version || '已就绪'
                    : '未安装'}
                </strong>
                <small title={status?.localCli.executable ?? ''}>
                  {status?.localCli.executable ??
                    status?.localCli.message ??
                    '等待检测'}
                </small>
              </div>

              <div className="mineru-probe-card">
                <span className="mineru-probe-label">WSL2 Linux GPU</span>
                <strong className={status?.wslCli.available ? 'is-ok' : ''}>
                  {status?.wslCli.available
                    ? `${status.wslCli.activeDistro} · 已就绪`
                    : status?.wslCli.distros.length
                      ? `已发现 ${status.wslCli.distros.join(', ')}`
                      : '未检测到发行版'}
                </strong>
                <small>{status?.wslCli.message ?? '等待检测'}</small>
              </div>

              <div className="mineru-probe-card">
                <span className="mineru-probe-label">本地自建 HTTP 服务</span>
                <strong className={status?.localHttp.available ? 'is-ok' : ''}>
                  {status?.localHttp.available ? '服务在线' : '未启动（可选）'}
                </strong>
                <small>
                  {status?.localHttp.message ?? 'http://127.0.0.1:8000'}
                </small>
              </div>
            </div>

            {/* 一键部署本地隔离虚拟环境 */}
            <div className="mineru-install-box">
              <div className="mineru-install-box-top">
                <div>
                  <strong>一键部署本地 MinerU 隔离环境</strong>
                  <span>
                    将在应用目录独立创建 Python 虚拟环境（不污染系统
                    Python），使用
                    {status?.uvAvailable
                      ? ' uv 高速安装'
                      : ' Python venv + pip'}
                    。
                  </span>
                </div>
                <div className="mineru-install-actions">
                  <select
                    aria-label="安装组件集"
                    value={installExtra}
                    disabled={installing}
                    onChange={(event) =>
                      setInstallExtra(
                        event.target.value as 'default' | 'torch' | 'full',
                      )
                    }
                  >
                    <option value="default">
                      mineru（推荐 · ONNX DirectML GPU + llama.cpp，秒装）
                    </option>
                    <option value="torch">
                      mineru[torch]（可选 · PyTorch CUDA 后端，需 ~2.4GB）
                    </option>
                    <option value="full">
                      mineru[full]（可选 · 完整 LMDeploy/vLLM 后端）
                    </option>
                  </select>
                  {status?.gpu && installExtra !== 'default' && (
                    <label className="mineru-inline-check">
                      <input
                        type="checkbox"
                        checked={installWithCuda}
                        disabled={installing}
                        onChange={(event) =>
                          setInstallWithCuda(event.target.checked)
                        }
                      />
                      <span>安装 CUDA PyTorch（2.4GB）</span>
                    </label>
                  )}
                  {installing ? (
                    <button
                      type="button"
                      className="mineru-btn-danger"
                      onClick={() => void handleCancelInstall()}
                    >
                      取消安装
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="mineru-btn-primary"
                      onClick={() => void handleInstallManagedEnv()}
                    >
                      {status?.localCli.available
                        ? '更新本地环境'
                        : '一键安装本地环境'}
                    </button>
                  )}
                </div>
              </div>

              {installProgress && (
                <div className="mineru-install-progress">
                  <div className="mineru-progress-row">
                    <span>{installProgress.message}</span>
                    <em>{installProgress.percent}%</em>
                  </div>
                  <div className="mineru-progress-bar">
                    <div
                      className="mineru-progress-fill"
                      style={{ width: `${installProgress.percent}%` }}
                    />
                  </div>
                  {installLogs.length > 0 && (
                    <pre className="mineru-log-box">
                      {installLogs.slice(-8).join('\n')}
                    </pre>
                  )}
                </div>
              )}

              <div className="mineru-cmd-hints">
                <div className="mineru-cmd-row">
                  <span>WSL2 手动 GPU 安装：</span>
                  <code>{wslSetupCmd}</code>
                  <button
                    type="button"
                    className="mineru-btn-ghost"
                    onClick={() => void copyCommand('wsl', wslSetupCmd)}
                  >
                    {copiedCmd === 'wsl' ? '已复制' : '复制'}
                  </button>
                </div>
                <div className="mineru-cmd-row">
                  <span>本地常驻服务启动：</span>
                  <code>{localApiCmd}</code>
                  <button
                    type="button"
                    className="mineru-btn-ghost"
                    onClick={() => void copyCommand('api', localApiCmd)}
                  >
                    {copiedCmd === 'api' ? '已复制' : '复制'}
                  </button>
                </div>
              </div>
            </div>
          </section>

          {/* 解析参数配置 */}
          <section className="mineru-settings-section">
            <div className="mineru-settings-section-head">
              <span>本地解析参数</span>
            </div>

            <div className="mineru-form-grid">
              <label className="mineru-field">
                <span>运行通道</span>
                <select
                  value={draft.runtime}
                  onChange={(event) =>
                    setDraft({
                      ...draft,
                      runtime: event.target.value as MineruRuntime,
                    })
                  }
                >
                  <option value="auto">
                    自动选择（本机 CLI → WSL2 → 本地 HTTP）
                  </option>
                  <option value="local_cli">Windows 本地 CLI</option>
                  <option value="wsl_cli">WSL2 Linux GPU CLI</option>
                  <option value="local_http">
                    本地自建 HTTP（mineru-api）
                  </option>
                </select>
              </label>

              <label className="mineru-field">
                <span>解析档位 / 后端</span>
                <select
                  value={draft.backend}
                  onChange={(event) =>
                    setDraft({
                      ...draft,
                      backend: event.target.value as MineruBackend,
                    })
                  }
                >
                  <option value="pipeline">
                    basic / pipeline（推荐 · ONNX DirectML
                    GPU：版面+公式+表格+OCR）
                  </option>
                  <option value="flash">
                    flash（极速模式 · 电子版论文秒级提取）
                  </option>
                  <option value="hybrid-auto-engine">
                    standard / hybrid（高精度 · ONNX + 内置 llama.cpp VLM）
                  </option>
                  <option value="vlm-auto-engine">
                    advanced / vlm（最高精度 VLM 端到端）
                  </option>
                  <option value="vlm-http-client">
                    vlm-http-client（连本地自建 vLLM 服务）
                  </option>
                </select>
              </label>

              <label className="mineru-field">
                <span>计算设备（Device）</span>
                <select
                  value={draft.device}
                  onChange={(event) =>
                    setDraft({
                      ...draft,
                      device: event.target.value as MineruDevice,
                    })
                  }
                >
                  <option value="auto">
                    自动（有 NVIDIA GPU 自动启用 CUDA）
                  </option>
                  <option value="cuda">强制本地 GPU（CUDA）</option>
                  <option value="cpu">强制 CPU（低显存/无独显）</option>
                </select>
              </label>

              <label className="mineru-field">
                <span>论文主语言（OCR）</span>
                <select
                  value={draft.lang}
                  onChange={(event) =>
                    setDraft({
                      ...draft,
                      lang: event.target.value as MineruLang,
                    })
                  }
                >
                  <option value="ch">中文 + 英文论文（ch）</option>
                  <option value="en">纯英文论文（en）</option>
                  <option value="chinese_cht">繁体中文（chinese_cht）</option>
                  <option value="japan">日文（japan）</option>
                  <option value="korean">韩文（korean）</option>
                </select>
              </label>

              <label className="mineru-field">
                <span>文本提取策略</span>
                <select
                  value={draft.parseMethod}
                  onChange={(event) =>
                    setDraft({
                      ...draft,
                      parseMethod: event.target.value as MineruParseMethod,
                    })
                  }
                >
                  <option value="auto">自动判断电子版 / 扫描件（推荐）</option>
                  <option value="txt">仅原生文本层（最快）</option>
                  <option value="ocr">强制全页 OCR（扫描件/影印版）</option>
                </select>
              </label>

              <label className="mineru-field">
                <span>权重模型镜像源</span>
                <select
                  value={draft.modelSource}
                  onChange={(event) =>
                    setDraft({
                      ...draft,
                      modelSource: event.target.value as MineruModelSource,
                    })
                  }
                >
                  <option value="modelscope">ModelScope（国内高速下载）</option>
                  <option value="huggingface">HuggingFace 官方源</option>
                  <option value="local">仅使用本机已下载缓存（离线）</option>
                </select>
              </label>

              <label className="mineru-field mineru-field-wide">
                <span>自定义 mineru 可执行文件路径（可选）</span>
                <input
                  type="text"
                  placeholder="留空自动探测应用虚拟环境与系统 PATH，例如 C:\...\Scripts\mineru.exe"
                  value={draft.executablePath ?? ''}
                  onChange={(event) =>
                    setDraft({
                      ...draft,
                      executablePath: event.target.value.trim() || null,
                    })
                  }
                />
              </label>

              {status && status.wslCli.distros.length > 0 && (
                <label className="mineru-field">
                  <span>WSL2 发行版</span>
                  <select
                    value={draft.wslDistro ?? ''}
                    onChange={(event) =>
                      setDraft({
                        ...draft,
                        wslDistro: event.target.value || null,
                      })
                    }
                  >
                    <option value="">默认（{status.wslCli.distros[0]}）</option>
                    {status.wslCli.distros.map((d) => (
                      <option key={d} value={d}>
                        {d}
                      </option>
                    ))}
                  </select>
                </label>
              )}

              <label className="mineru-field">
                <span>本地自建服务地址（仅限本机/局域网）</span>
                <input
                  type="text"
                  placeholder="http://127.0.0.1:8000"
                  value={draft.localServerUrl ?? ''}
                  onChange={(event) =>
                    setDraft({
                      ...draft,
                      localServerUrl: event.target.value.trim() || null,
                    })
                  }
                />
              </label>
            </div>

            <div className="mineru-toggle-row">
              <label className="mineru-inline-check">
                <input
                  type="checkbox"
                  checked={draft.formulaEnable}
                  onChange={(event) =>
                    setDraft({ ...draft, formulaEnable: event.target.checked })
                  }
                />
                <span>启用数学公式识别（LaTeX）</span>
              </label>
              <label className="mineru-inline-check">
                <input
                  type="checkbox"
                  checked={draft.tableEnable}
                  onChange={(event) =>
                    setDraft({ ...draft, tableEnable: event.target.checked })
                  }
                />
                <span>启用复杂表格结构还原（HTML）</span>
              </label>
            </div>
          </section>

          {saveError && (
            <div className="mineru-inline-error" role="alert">
              {saveError}
            </div>
          )}
        </div>

        <div className="mineru-modal-foot">
          <button type="button" className="mineru-btn-ghost" onClick={onClose}>
            取消
          </button>
          <button
            type="button"
            className="mineru-btn-primary"
            disabled={saving || installing}
            onClick={() => void handleSave()}
          >
            {saving ? '保存中…' : '保存配置'}
          </button>
        </div>
      </div>
    </div>
  );
};
