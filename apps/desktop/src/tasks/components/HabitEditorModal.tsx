import { useEffect } from 'react';
import type { FormEvent } from 'react';
import { habitCategoryColor } from '../habit-list-model';
import WorkspaceDatePicker from '../WorkspaceDatePicker';
import type { HabitCategory } from '../types';

export type HabitDraft = {
  id: string | null;
  title: string;
  note: string;
  categoryId: string;
  repeatMode: 'daily' | 'interval';
  intervalDays: number;
  startDate: string;
  active: boolean;
};

interface Props {
  draft: HabitDraft;
  categories: readonly HabitCategory[];
  today: string;
  saving: boolean;
  error: string;
  onChange(next: HabitDraft): void;
  onSubmit(event: FormEvent<HTMLFormElement>): void;
  onDelete(): void;
  onClose(): void;
}

const CADENCE_PRESETS: ReadonlyArray<{
  key: string;
  label: string;
  mode: 'daily' | 'interval';
  days: number;
}> = [
  { key: '1', label: '每天', mode: 'daily', days: 1 },
  { key: '2', label: '隔天', mode: 'interval', days: 2 },
  { key: '3', label: '每 3 天', mode: 'interval', days: 3 },
  { key: '7', label: '每周', mode: 'interval', days: 7 },
];

export default function HabitEditorModal({
  draft,
  categories,
  today,
  saving,
  error,
  onChange,
  onSubmit,
  onDelete,
  onClose,
}: Props) {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.key !== 'Escape' ||
        event.defaultPrevented ||
        event.isComposing ||
        saving
      ) {
        return;
      }
      if (document.querySelector('.t-modal-habit :popover-open')) return;
      event.preventDefault();
      onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose, saving]);

  const isCustomInterval =
    draft.repeatMode === 'interval' && ![2, 3, 7].includes(draft.intervalDays);

  return (
    <div
      className="t-modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !saving) onClose();
      }}
    >
      <form
        className="t-modal t-modal-habit"
        onSubmit={onSubmit}
        role="dialog"
        aria-modal="true"
        aria-label={draft.id ? '编辑习惯' : '新建习惯'}
      >
        <div className="t-modal-head">
          <strong>{draft.id ? '编辑习惯' : '新建习惯'}</strong>
          <button
            type="button"
            className="t-btn-ghost"
            aria-label="关闭"
            disabled={saving}
            onClick={onClose}
          >
            关闭
          </button>
        </div>

        <div className="t-modal-body">
          <label className="t-form-label">
            名称
            <input
              className="t-field"
              autoFocus
              required
              maxLength={120}
              value={draft.title}
              placeholder="例如：每日阅读 30 分钟"
              onChange={(event) =>
                onChange({ ...draft, title: event.target.value })
              }
            />
          </label>

          <div className="t-form-label">
            <span>分类</span>
            <div
              className="h-chip-group"
              role="radiogroup"
              aria-label="习惯分类"
            >
              <button
                type="button"
                role="radio"
                aria-checked={draft.categoryId === ''}
                className={`h-chip${draft.categoryId === '' ? ' is-selected' : ''}`}
                onClick={() => onChange({ ...draft, categoryId: '' })}
              >
                <i className="t-tag-dot is-slate" aria-hidden="true" />
                <span>未分类</span>
              </button>
              {categories.map((category) => {
                const color = habitCategoryColor(category.id, categories);
                const selected = draft.categoryId === category.id;
                return (
                  <button
                    key={category.id}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    className={`h-chip${selected ? ' is-selected' : ''}`}
                    onClick={() =>
                      onChange({ ...draft, categoryId: category.id })
                    }
                  >
                    <i
                      className="t-tag-dot"
                      style={color ? { backgroundColor: color } : undefined}
                      aria-hidden="true"
                    />
                    <span>{category.name}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="t-form-grid">
            <div className="t-form-label">
              <span>重复周期</span>
              <div
                className="h-cadence-bar"
                role="radiogroup"
                aria-label="重复周期"
              >
                {CADENCE_PRESETS.map((preset) => {
                  const active =
                    preset.mode === 'daily'
                      ? draft.repeatMode === 'daily'
                      : draft.repeatMode === 'interval' &&
                        draft.intervalDays === preset.days;
                  return (
                    <button
                      key={preset.key}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      className={`h-chip${active ? ' is-selected' : ''}`}
                      onClick={() =>
                        onChange({
                          ...draft,
                          repeatMode: preset.mode,
                          intervalDays:
                            preset.mode === 'daily'
                              ? draft.intervalDays || 3
                              : preset.days,
                        })
                      }
                    >
                      {preset.label}
                    </button>
                  );
                })}
                <button
                  type="button"
                  role="radio"
                  aria-checked={isCustomInterval}
                  className={`h-chip${isCustomInterval ? ' is-selected' : ''}`}
                  onClick={() =>
                    onChange({
                      ...draft,
                      repeatMode: 'interval',
                      intervalDays: [2, 3, 7].includes(draft.intervalDays)
                        ? 4
                        : Math.max(2, draft.intervalDays || 4),
                    })
                  }
                >
                  自定义
                </button>
              </div>
              {draft.repeatMode === 'interval' && (
                <div className="h-cadence-custom">
                  <span>每</span>
                  <input
                    type="number"
                    min={2}
                    max={365}
                    required
                    aria-label="间隔天数"
                    className="t-field"
                    value={draft.intervalDays > 0 ? draft.intervalDays : ''}
                    onChange={(event) => {
                      const raw = event.target.value;
                      onChange({
                        ...draft,
                        repeatMode: 'interval',
                        intervalDays: raw === '' ? 0 : Number(raw),
                      });
                    }}
                  />
                  <span>天打卡一次</span>
                </div>
              )}
            </div>

            <div className="t-form-label">
              <span>开始日期</span>
              <WorkspaceDatePicker
                label="开始日期"
                value={draft.startDate}
                today={today}
                onChange={(date) => {
                  if (date) onChange({ ...draft, startDate: date });
                }}
              />
            </div>
          </div>

          <label className="t-form-label">
            备注
            <textarea
              className="t-textarea"
              rows={2}
              style={{ minHeight: 64 }}
              maxLength={4000}
              value={draft.note}
              placeholder="可选：触发时机、最小行动标准等…"
              onChange={(event) =>
                onChange({ ...draft, note: event.target.value })
              }
            />
          </label>

          <label className="h-switch-row">
            <span className="h-switch-copy">
              <strong>启用此习惯</strong>
              <small>开启后按重复周期出现在今日打卡与日历中</small>
            </span>
            <input
              type="checkbox"
              className="h-switch-input"
              checked={draft.active}
              onChange={(event) =>
                onChange({ ...draft, active: event.target.checked })
              }
            />
          </label>

          {error && (
            <div
              className="t-notice is-error"
              role="alert"
              style={{ margin: 0 }}
            >
              {error}
            </div>
          )}
        </div>

        <div className="t-modal-foot">
          {draft.id && (
            <button
              type="button"
              className="t-btn-danger"
              style={{ marginRight: 'auto' }}
              disabled={saving}
              onClick={onDelete}
            >
              删除习惯
            </button>
          )}
          <button
            type="button"
            className="t-btn"
            disabled={saving}
            onClick={onClose}
          >
            取消
          </button>
          <button
            type="submit"
            className="t-btn-primary"
            disabled={
              saving ||
              !draft.title.trim() ||
              !draft.startDate ||
              (draft.repeatMode === 'interval' &&
                (!Number.isInteger(draft.intervalDays) ||
                  draft.intervalDays < 2 ||
                  draft.intervalDays > 365))
            }
          >
            {saving ? '保存中…' : '保存习惯'}
          </button>
        </div>
      </form>
    </div>
  );
}
