import { useEffect, useState } from 'react';
import type { FormEvent, KeyboardEvent, RefObject } from 'react';
import { formatCalendarDay } from '../calendar-model';
import type { HabitCategory } from '../types';

export interface HabitQuickAddContext {
  categoryId: string;
  startDate: string;
  label?: string;
}

interface Props {
  inputRef: RefObject<HTMLInputElement | null>;
  categories: readonly HabitCategory[];
  today: string;
  context: HabitQuickAddContext;
  disabled?: boolean;
  onSubmit(input: {
    title: string;
    categoryId: string;
    intervalDays: number;
    startDate: string;
  }): Promise<boolean>;
  onOpenFullModal(seed: {
    title: string;
    categoryId: string;
    intervalDays: number;
    startDate: string;
  }): void;
  onClose(): void;
}

const CADENCE_OPTIONS: ReadonlyArray<[number, string]> = [
  [1, '每天'],
  [2, '隔天'],
  [3, '每 3 天'],
  [7, '每周'],
];

/**
 * Compact collapsible quick-add bar mirroring TaskInlineQuickAdd:
 * - Single calm row with title input, inline category & cadence pickers.
 * - Enter creates immediately; Ctrl+Enter or "完整表单" promotes into HabitEditorModal.
 */
export default function HabitInlineQuickAdd({
  inputRef,
  categories,
  today,
  context,
  disabled = false,
  onSubmit,
  onOpenFullModal,
  onClose,
}: Props) {
  const [title, setTitle] = useState('');
  const [categoryId, setCategoryId] = useState(context.categoryId);
  const [intervalDays, setIntervalDays] = useState(1);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    setCategoryId(context.categoryId);
  }, [context.categoryId]);

  const commit = async () => {
    const trimmed = title.trim();
    if (disabled || submitting || !trimmed) return;
    setSubmitting(true);
    try {
      const ok = await onSubmit({
        title: trimmed,
        categoryId,
        intervalDays,
        startDate: context.startDate,
      });
      if (ok) {
        setTitle('');
        onClose();
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    void commit();
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      setTitle('');
      onClose();
    } else if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      onOpenFullModal({
        title: title.trim(),
        categoryId,
        intervalDays,
        startDate: context.startDate,
      });
    }
  };

  const dateBadge =
    context.startDate !== today
      ? formatCalendarDay(context.startDate, false)
      : context.label;

  return (
    <form
      className="t-quick-add"
      onSubmit={handleSubmit}
      aria-label="快速添加习惯"
    >
      <div className="t-quick-add-row">
        <div className="t-quick-add-box">
          {dateBadge && (
            <span className="t-quick-add-context">{dateBadge}</span>
          )}
          <input
            ref={inputRef}
            className="t-quick-add-input"
            type="text"
            autoFocus
            value={title}
            maxLength={120}
            disabled={disabled || submitting}
            aria-label="新习惯名称"
            placeholder="输入习惯名称，回车立即创建（Esc 关闭）"
            onChange={(event) => setTitle(event.target.value)}
            onKeyDown={handleKeyDown}
          />
          <select
            className="h-quick-add-select"
            aria-label="选择习惯分类"
            disabled={disabled || submitting}
            value={categoryId}
            onChange={(event) => setCategoryId(event.target.value)}
          >
            <option value="">未分类</option>
            {categories.map((category) => (
              <option key={category.id} value={category.id}>
                {category.name}
              </option>
            ))}
          </select>
          <select
            className="h-quick-add-select"
            aria-label="选择重复周期"
            disabled={disabled || submitting}
            value={intervalDays}
            onChange={(event) => setIntervalDays(Number(event.target.value))}
          >
            {CADENCE_OPTIONS.map(([days, label]) => (
              <option key={days} value={days}>
                {label}
              </option>
            ))}
          </select>
        </div>

        <button
          type="submit"
          className="t-btn-primary"
          disabled={disabled || submitting || !title.trim()}
        >
          {submitting ? '添加中…' : '添加'}
        </button>
        <button
          type="button"
          className="t-btn"
          disabled={disabled || submitting}
          title="打开完整编辑表单设置开始日期或备注 (Ctrl+Enter)"
          onClick={() =>
            onOpenFullModal({
              title: title.trim(),
              categoryId,
              intervalDays,
              startDate: context.startDate,
            })
          }
        >
          完整表单
        </button>
        <button type="button" className="t-btn-ghost" onClick={onClose}>
          取消
        </button>
      </div>
    </form>
  );
}
