import { useMemo, useState } from 'react';
import type { FormEvent, KeyboardEvent, RefObject } from 'react';
import { formatCalendarDay } from '../calendar-model';
import { TASK_PRIORITY_LABELS } from '../task-list-model';
import {
  formatMinuteOfDay,
  formatMinutesCompact,
  parseTaskShortSyntax,
} from '../task-short-syntax';
import type { ParsedShortSyntax } from '../task-short-syntax';
import type { LearningPlan, TaskTag } from '../types';
import { IconPlay } from './TaskIcons';

export interface QuickAddContext {
  status?: 'todo' | 'doing';
  label: string;
  planId?: string | null;
  dueDate?: string | null;
  scheduledDate?: string | null;
  isUrgent?: boolean;
  isImportant?: boolean;
}

interface Props {
  inputRef: RefObject<HTMLInputElement | null>;
  plans: readonly LearningPlan[];
  tags: readonly TaskTag[];
  today: string;
  context: QuickAddContext | null;
  disabled?: boolean;
  onSubmit(
    parsed: ParsedShortSyntax,
    options: { startNow: boolean; context: QuickAddContext | null },
  ): Promise<boolean>;
  onClose(): void;
}

export default function TaskInlineQuickAdd({
  inputRef,
  plans,
  tags,
  today,
  context,
  disabled = false,
  onSubmit,
  onClose,
}: Props) {
  const [text, setText] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const parsed = useMemo(
    () => parseTaskShortSyntax(text, plans, tags, today),
    [plans, tags, text, today],
  );

  const hasChips =
    parsed.tagNames.length > 0 ||
    parsed.planToken !== null ||
    parsed.estimateMinutes !== null ||
    parsed.scheduledDate !== null ||
    parsed.scheduledStartMinute !== null ||
    parsed.dueDate !== null ||
    parsed.priority !== null;

  const commit = async (startNow: boolean) => {
    if (disabled || submitting || !parsed.title.trim()) return;
    setSubmitting(true);
    try {
      const ok = await onSubmit(parsed, { startNow, context });
      if (ok) {
        setText('');
        onClose();
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    void commit(false);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      void commit(true);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      setText('');
      onClose();
    }
  };

  return (
    <form
      className="t-quick-add"
      onSubmit={handleSubmit}
      aria-label="快速添加任务"
    >
      <div className="t-quick-add-row">
        <div className="t-quick-add-box">
          {context && (
            <span className="t-quick-add-context">{context.label}</span>
          )}
          <input
            ref={inputRef}
            className="t-quick-add-input"
            type="text"
            autoFocus
            value={text}
            maxLength={320}
            disabled={disabled || submitting}
            aria-label="快速添加任务（支持短语法）"
            placeholder="输入任务标题，支持 #标签 +计划 45m @明天 @09:00 p1（Esc 关闭）"
            onChange={(event) => setText(event.target.value)}
            onKeyDown={handleKeyDown}
          />
        </div>
        <button
          type="submit"
          className="t-btn"
          disabled={disabled || submitting || !parsed.title.trim()}
        >
          添加
        </button>
        <button
          type="button"
          className="t-btn-primary"
          disabled={disabled || submitting || !parsed.title.trim()}
          title="Ctrl+Enter 创建并立即开始计时"
          onClick={() => void commit(true)}
        >
          <IconPlay size={11} />
          <span>并计时</span>
        </button>
        <button type="button" className="t-btn-ghost" onClick={onClose}>
          取消
        </button>
      </div>
      {text.trim().length > 0 && hasChips && (
        <div className="t-quick-add-chips" aria-live="polite">
          {parsed.planToken && (
            <span className="t-qa-chip is-plan">+{parsed.planToken}</span>
          )}
          {parsed.tagNames.map((name) => (
            <span key={name} className="t-qa-chip is-tag">
              #{name}
              {!tags.some((t) => t.title.toLowerCase() === name.toLowerCase())
                ? ' (新)'
                : ''}
            </span>
          ))}
          {parsed.estimateMinutes && (
            <span className="t-qa-chip is-time">
              {formatMinutesCompact(parsed.estimateMinutes)}
            </span>
          )}
          {parsed.scheduledDate && (
            <span className="t-qa-chip is-time">
              @
              {parsed.scheduledDate === today
                ? '今天'
                : formatCalendarDay(parsed.scheduledDate, false)}
              {parsed.scheduledStartMinute != null
                ? ` ${formatMinuteOfDay(parsed.scheduledStartMinute)}`
                : ''}
            </span>
          )}
          {parsed.dueDate && (
            <span className="t-qa-chip is-due">
              !
              {parsed.dueDate === today
                ? '今天'
                : formatCalendarDay(parsed.dueDate, false)}
            </span>
          )}
          {parsed.priority != null && (
            <span className="t-qa-chip is-priority">
              {TASK_PRIORITY_LABELS[parsed.priority] ?? `P${parsed.priority}`}
            </span>
          )}
        </div>
      )}
    </form>
  );
}
