import type { ImportCandidate } from '../legacy-import';
import type { LearningPlan } from '../types';

interface Props {
  candidates: readonly ImportCandidate[];
  selectedKeys: readonly string[];
  mergeTargetPlanId: string;
  newPlanTitle: string;
  plans: readonly LearningPlan[];
  busy: string;
  error: string;
  onChangeSelected(keys: string[]): void;
  onChangeTargetPlan(id: string): void;
  onChangeNewPlanTitle(title: string): void;
  onSync(): void;
  onClose(): void;
}

export default function TaskImportModal({
  candidates,
  selectedKeys,
  mergeTargetPlanId,
  newPlanTitle,
  plans,
  busy,
  error,
  onChangeSelected,
  onChangeTargetPlan,
  onChangeNewPlanTitle,
  onSync,
  onClose,
}: Props) {
  return (
    <div
      className="t-modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busy) onClose();
      }}
    >
      <div
        className="t-modal"
        role="dialog"
        aria-modal="true"
        aria-label="导入已有计划"
      >
        <div className="t-modal-head">
          <strong>导入 / 同步外部计划</strong>
          <button type="button" className="t-btn-ghost" onClick={onClose}>
            关闭
          </button>
        </div>
        <div className="t-modal-body">
          {error && (
            <div
              className="t-notice is-error"
              role="alert"
              style={{ margin: 0 }}
            >
              {error}
            </div>
          )}
          <p
            style={{
              margin: 0,
              fontSize: 12,
              color: 'var(--ui-ink-muted)',
              lineHeight: 1.5,
            }}
          >
            已有任务状态与进度会完整保留；来源更新只覆盖未被本地修改的字段。
          </p>
          {candidates.length === 0 ? (
            <p className="t-panel-empty">当前书库和播放器没有可导入的计划。</p>
          ) : (
            <>
              <div className="t-form-grid">
                <label className="t-form-label">
                  同步到计划
                  <select
                    className="t-field"
                    value={mergeTargetPlanId}
                    disabled={Boolean(busy)}
                    onChange={(event) => onChangeTargetPlan(event.target.value)}
                  >
                    <option value="new">新建一个计划并合并所选来源</option>
                    {plans.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.title}
                      </option>
                    ))}
                  </select>
                </label>
                {mergeTargetPlanId === 'new' && (
                  <label className="t-form-label">
                    新计划名称
                    <input
                      className="t-field"
                      value={newPlanTitle}
                      maxLength={160}
                      disabled={Boolean(busy)}
                      onChange={(event) =>
                        onChangeNewPlanTitle(event.target.value)
                      }
                    />
                  </label>
                )}
              </div>
              {candidates.map((candidate) => {
                const checked = selectedKeys.includes(candidate.key);
                return (
                  <label
                    key={candidate.key}
                    className="t-res-card"
                    style={{
                      cursor: 'pointer',
                      flexDirection: 'row',
                      alignItems: 'center',
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      disabled={Boolean(busy)}
                      onChange={(event) =>
                        onChangeSelected(
                          event.target.checked
                            ? [...selectedKeys, candidate.key]
                            : selectedKeys.filter((k) => k !== candidate.key),
                        )
                      }
                    />
                    <div
                      style={{
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 2,
                      }}
                    >
                      <strong style={{ fontSize: 12.5 }}>
                        {candidate.label}
                      </strong>
                      <span
                        style={{ fontSize: 11, color: 'var(--ui-ink-muted)' }}
                      >
                        {candidate.source} · {candidate.draft.tasks.length}{' '}
                        个节点
                      </span>
                    </div>
                  </label>
                );
              })}
            </>
          )}
        </div>
        <div className="t-modal-foot">
          <button
            type="button"
            className="t-btn"
            disabled={Boolean(busy)}
            onClick={onClose}
          >
            取消
          </button>
          <button
            type="button"
            className="t-btn-primary"
            disabled={Boolean(busy) || selectedKeys.length === 0}
            onClick={onSync}
          >
            {busy === 'sync'
              ? '同步中…'
              : `确认同步 ${selectedKeys.length} 个来源`}
          </button>
        </div>
      </div>
    </div>
  );
}
