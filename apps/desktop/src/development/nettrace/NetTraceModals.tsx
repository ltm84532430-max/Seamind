import { useState } from 'react';
import type { NetTraceSettings, OverviewRow } from './types';
import { formatBytes } from './types';

interface SettingsModalProps {
  settings: NetTraceSettings;
  dbBytes: number;
  onSave: (next: NetTraceSettings) => void;
  onClearHistory: () => void;
  onClose: () => void;
}

export function NetTraceSettingsModal({
  settings,
  dbBytes,
  onSave,
  onClearHistory,
  onClose,
}: SettingsModalProps) {
  const [draft, setDraft] = useState<NetTraceSettings>(settings);
  const [confirmClear, setConfirmClear] = useState(false);

  return (
    <div
      className="nt-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="网络追踪设置"
    >
      <div className="nt-modal-card">
        <div className="nt-modal-head">
          <h3>网络追踪引擎设置</h3>
          <button type="button" onClick={onClose} aria-label="关闭">
            ×
          </button>
        </div>

        <div className="nt-modal-body">
          <div className="nt-form-row">
            <label>运行模式</label>
            <div className="nt-seg-group">
              <button
                type="button"
                className={draft.mode === 'real' ? 'is-active' : undefined}
                onClick={() => setDraft({ ...draft, mode: 'real' })}
              >
                真实网络
              </button>
              <button
                type="button"
                className={draft.mode === 'sim' ? 'is-active' : undefined}
                onClick={() => setDraft({ ...draft, mode: 'sim' })}
              >
                模拟演练
              </button>
            </div>
          </div>

          <div className="nt-form-row">
            <label htmlFor="nt-pps">全局发包配额上限 (25–200 pps)</label>
            <input
              id="nt-pps"
              type="number"
              min={25}
              max={200}
              step={5}
              value={draft.ppsLimit}
              onChange={(e) =>
                setDraft({ ...draft, ppsLimit: Number(e.target.value) || 50 })
              }
            />
          </div>

          <div className="nt-form-grid-2">
            <label>
              延迟警告线 (ms)
              <input
                type="number"
                min={10}
                max={2000}
                value={draft.warnMs}
                onChange={(e) =>
                  setDraft({ ...draft, warnMs: Number(e.target.value) || 100 })
                }
              />
            </label>
            <label>
              高延迟红线 (ms)
              <input
                type="number"
                min={20}
                max={5000}
                value={draft.badMs}
                onChange={(e) =>
                  setDraft({ ...draft, badMs: Number(e.target.value) || 200 })
                }
              />
            </label>
          </div>

          <div className="nt-form-row">
            <label className="nt-checkbox-label">
              <input
                type="checkbox"
                checked={draft.alertsEnabled}
                onChange={(e) =>
                  setDraft({ ...draft, alertsEnabled: e.target.checked })
                }
              />
              启用中断与持续丢包防抖告警
            </label>
            <select
              value={draft.alertLossPct}
              disabled={!draft.alertsEnabled}
              onChange={(e) =>
                setDraft({ ...draft, alertLossPct: Number(e.target.value) })
              }
            >
              <option value={5}>持续丢包 ≥ 5%</option>
              <option value={10}>持续丢包 ≥ 10%</option>
              <option value={20}>持续丢包 ≥ 20%</option>
            </select>
          </div>

          <div className="nt-form-row">
            <label htmlFor="nt-retain">SQLite 历史保留周期</label>
            <select
              id="nt-retain"
              value={draft.retentionDays}
              onChange={(e) =>
                setDraft({ ...draft, retentionDays: Number(e.target.value) })
              }
            >
              <option value={7}>7 天</option>
              <option value={30}>30 天</option>
              <option value={90}>90 天</option>
              <option value={365}>365 天</option>
              <option value={0}>永久保留</option>
            </select>
          </div>

          <div className="nt-form-block">
            <label className="nt-checkbox-label">
              <input
                type="checkbox"
                checked={draft.publicGeoLookup}
                onChange={(e) =>
                  setDraft({ ...draft, publicGeoLookup: e.target.checked })
                }
              />
              真实模式下允许在线解析公网路由器地理坐标与 AS（本地缓存）
            </label>
            <p className="nt-form-hint">
              严格遵循隐私保护：内网 RFC1918、CGNAT (100.64/10) 与链路本地 IP
              绝不外发；关闭时仍支持内置主流 DNS 坐标与模拟演练 44
              城离线地理模型。
            </p>
          </div>

          <div className="nt-form-row nt-danger-zone">
            <div>
              <strong>当前数据库体积：{formatBytes(dbBytes)}</strong>
              <p className="nt-form-hint">
                清空历史采样记录（保留目标列表与配置）
              </p>
            </div>
            {confirmClear ? (
              <div className="nt-inline-actions">
                <button
                  type="button"
                  className="nt-btn-danger"
                  onClick={() => {
                    onClearHistory();
                    setConfirmClear(false);
                  }}
                >
                  确认清空
                </button>
                <button type="button" onClick={() => setConfirmClear(false)}>
                  取消
                </button>
              </div>
            ) : (
              <button type="button" onClick={() => setConfirmClear(true)}>
                清空历史数据
              </button>
            )}
          </div>
        </div>

        <div className="nt-modal-foot">
          <button type="button" onClick={onClose}>
            取消
          </button>
          <button
            type="button"
            className="nt-btn-primary"
            onClick={() => {
              onSave(draft);
              onClose();
            }}
          >
            保存设置
          </button>
        </div>
      </div>
    </div>
  );
}

interface ReportModalProps {
  targets: OverviewRow[];
  initialTargetId: number | null;
  hasMapPng: boolean;
  onExport: (
    targetId: number,
    format: 'html' | 'csv' | 'json',
    includeMap: boolean,
  ) => void;
  onClose: () => void;
}

export function NetTraceReportModal({
  targets,
  initialTargetId,
  hasMapPng,
  onExport,
  onClose,
}: ReportModalProps) {
  const onlyTargets = targets.filter((r) => r.kind === 'target');
  const [targetId, setTargetId] = useState<number>(
    initialTargetId ?? onlyTargets[0]?.targetId ?? 0,
  );
  const [format, setFormat] = useState<'html' | 'csv' | 'json'>('html');
  const [includeMap, setIncludeMap] = useState(true);

  return (
    <div
      className="nt-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="导出 ISP 诊断报告"
    >
      <div className="nt-modal-card">
        <div className="nt-modal-head">
          <h3>导出 ISP 网络诊断报告</h3>
          <button type="button" onClick={onClose} aria-label="关闭">
            ×
          </button>
        </div>

        <div className="nt-modal-body">
          <div className="nt-form-row">
            <label htmlFor="nt-rep-target">报告目标</label>
            <select
              id="nt-rep-target"
              value={targetId}
              onChange={(e) => setTargetId(Number(e.target.value))}
            >
              {onlyTargets.map((t) => (
                <option key={t.targetId} value={t.targetId}>
                  {t.host} {t.dst ? `(${t.dst})` : ''}
                </option>
              ))}
            </select>
          </div>

          <div className="nt-form-row">
            <label>导出格式</label>
            <div className="nt-seg-group">
              <button
                type="button"
                className={format === 'html' ? 'is-active' : undefined}
                onClick={() => setFormat('html')}
              >
                HTML 工单报告
              </button>
              <button
                type="button"
                className={format === 'csv' ? 'is-active' : undefined}
                onClick={() => setFormat('csv')}
              >
                CSV 表格
              </button>
              <button
                type="button"
                className={format === 'json' ? 'is-active' : undefined}
                onClick={() => setFormat('json')}
              >
                JSON 结构化
              </button>
            </div>
          </div>

          {format === 'html' && (
            <label className="nt-checkbox-label">
              <input
                type="checkbox"
                checked={includeMap && hasMapPng}
                disabled={!hasMapPng}
                onChange={(e) => setIncludeMap(e.target.checked)}
              />
              内嵌世界路由轨迹图 PNG（需在追踪路由图页开启导出）
            </label>
          )}

          <p className="nt-form-hint">
            HTML 报告为单文件自包含格式（含诊断结论、内嵌 SVG
            波形、逐跳明细与路由变更），适合直接附在 ISP / 机房故障工单中；CSV
            自动转义公式注入字符。
          </p>
        </div>

        <div className="nt-modal-foot">
          <button type="button" onClick={onClose}>
            取消
          </button>
          <button
            type="button"
            className="nt-btn-primary"
            disabled={!targetId}
            onClick={() => {
              onExport(targetId, format, includeMap && hasMapPng);
              onClose();
            }}
          >
            选择路径并导出
          </button>
        </div>
      </div>
    </div>
  );
}
