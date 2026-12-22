import { useEffect, useMemo, useRef, useState } from 'react';
import type { FormEvent, KeyboardEvent, RefObject } from 'react';
import { formatCalendarDay, shiftedDateByDays } from '../calendar-model';
import { TASK_PRIORITY_LABELS } from '../task-list-model';
import {
  formatMinuteOfDay,
  formatMinutesCompact,
  parseTaskShortSyntax,
} from '../task-short-syntax';
import type { ParsedShortSyntax } from '../task-short-syntax';
import type { LearningPlan, TaskTag } from '../types';
import { IconClose, IconPlay } from './TaskIcons';

export interface QuickAddContext {
  status?: 'todo' | 'doing';
  label: string;
  planId?: string | null;
  dueDate?: string | null;
  scheduledDate?: string | null;
  scheduledStartMinute?: number | null;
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
  onOpenFullModal?(prefillTitle: string): void;
  onClose(): void;
}

const PRIORITY_CYCLE = [0, 3, 2, 1] as const;

export default function TaskInlineQuickAdd({
  inputRef,
  plans,
  tags,
  today,
  context,
  disabled = false,
  onSubmit,
  onOpenFullModal,
  onClose,
}: Props) {
  const [text, setText] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [pickedDate, setPickedDate] = useState<string>(
    context?.dueDate ?? context?.scheduledDate ?? '',
  );
  const [pickedPriority, setPickedPriority] = useState<number>(0);
  const [pickedPlanId, setPickedPlanId] = useState<string>(
    context?.planId ?? '',
  );
  const popoverRef = useRef<HTMLFormElement>(null);

  const tomorrow = useMemo(() => shiftedDateByDays(today, 1), [today]);

  useEffect(() => {
    setPickedDate(context?.dueDate ?? context?.scheduledDate ?? '');
    setPickedPlanId(context?.planId ?? '');
  }, [context]);

  useEffect(() => {
    const onPointerDown = (event: MouseEvent) => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      const dock = popoverRef.current?.closest('.t-quick-add-dock');
      if (dock && dock.contains(target)) return;
      onClose();
    };
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [onClose]);

  const parsed = useMemo(
    () => parseTaskShortSyntax(text, plans, tags, today),
    [plans, tags, text, today],
  );

  const effectiveParsed = useMemo<ParsedShortSyntax>(() => {
    return {
      ...parsed,
      dueDate: parsed.dueDate ?? (pickedDate || null),
      scheduledDate: parsed.scheduledDate ?? (pickedDate || null),
      priority: parsed.priority ?? (pickedPriority > 0 ? pickedPriority : null),
      matchedPlanId: parsed.matchedPlanId ?? (pickedPlanId || null),
    };
  }, [parsed, pickedDate, pickedPlanId, pickedPriority]);

  const hasChips =
    parsed.tagNames.length > 0 ||
    parsed.planToken !== null ||
    parsed.estimateMinutes !== null ||
    parsed.scheduledDate !== null ||
    parsed.scheduledStartMinute !== null ||
    parsed.dueDate !== null ||
    parsed.priority !== null;

  const commit = async (startNow: boolean) => {
    if (disabled || submitting || !effectiveParsed.title.trim()) return;
    setSubmitting(true);
    try {
      const ok = await onSubmit(effectiveParsed, { startNow, context });
      if (ok) {
        setText('');
        setPickedPriority(0);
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

  const cyclePriority = () => {
    const idx = PRIORITY_CYCLE.indexOf(
      pickedPriority as (typeof PRIORITY_CYCLE)[number],
    );
    setPickedPriority(PRIORITY_CYCLE[(idx + 1) % PRIORITY_CYCLE.length]);
  };

  return (
    <form
      ref={popoverRef}
      className="t-quick-add-popover"
      onSubmit={handleSubmit}
      role="dialog"
      aria-label="新建任务"
    >
      <div className="t-qa-head">
        <div className="t-qa-head-left">
          <span className="t-qa-title">新建任务</span>
          {context && (
            <span className="t-quick-add-context">{context.label}</span>
          )}
        </div>
        <div className="t-qa-head-actions">
          {onOpenFullModal && (
            <button
              type="button"
              className="t-qa-text-btn"
              title="打开完整任务编辑器（可配置反链、备注、重复规则等）"
              onClick={() => {
                const draftTitle = parsed.title.trim() || text.trim();
                onClose();
                onOpenFullModal(draftTitle);
              }}
            >
              完整编辑
            </button>
          )}
          <button
            type="button"
            className="t-qa-close-btn"
            aria-label="关闭新建任务窗口"
            onClick={onClose}
          >
            <IconClose size={13} />
          </button>
        </div>
      </div>

      <div className="t-qa-body">
        <input
          ref={inputRef}
          className="t-qa-title-input"
          type="text"
          autoFocus
          value={text}
          maxLength={320}
          disabled={disabled || submitting}
          aria-label="任务标题（支持短语法）"
          placeholder="准备做什么？例如：复习线性代数 #数学 45m @明天 p1"
          onChange={(event) => setText(event.target.value)}
          onKeyDown={handleKeyDown}
        />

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

        <div className="t-qa-controls">
          <button
            type="button"
            className={`t-qa-pill${pickedDate === today ? ' is-active' : ''}`}
            onClick={() => setPickedDate((cur) => (cur === today ? '' : today))}
          >
            今天
          </button>
          <button
            type="button"
            className={`t-qa-pill${pickedDate === tomorrow ? ' is-active' : ''}`}
            onClick={() =>
              setPickedDate((cur) => (cur === tomorrow ? '' : tomorrow))
            }
          >
            明天
          </button>
          <input
            type="date"
            className={`t-qa-date-input${pickedDate && pickedDate !== today && pickedDate !== tomorrow ? ' is-active' : ''}`}
            aria-label="选择日期"
            value={pickedDate}
            onChange={(event) => setPickedDate(event.target.value)}
          />
          <button
            type="button"
            className={`t-qa-pill${pickedPriority > 0 ? ' is-priority' : ''}`}
            title="点击切换优先级"
            onClick={cyclePriority}
          >
            {pickedPriority > 0
              ? `优先级·${TASK_PRIORITY_LABELS[pickedPriority]}`
              : '优先级'}
          </button>
          {plans.length > 0 && (
            <select
              className="t-qa-plan-select"
              aria-label="归属计划"
              value={pickedPlanId}
              onChange={(event) => setPickedPlanId(event.target.value)}
            >
              <option value="">收集箱</option>
              {plans.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.title}
                </option>
              ))}
            </select>
          )}
        </div>
      </div>

      <div className="t-qa-foot">
        <span className="t-qa-hint">支持 #标签 +计划 45m · Enter 创建</span>
        <div className="t-qa-foot-actions">
          <button
            type="button"
            className="t-qa-start-btn"
            disabled={disabled || submitting || !effectiveParsed.title.trim()}
            title="Ctrl+Enter 创建并立即开始计时"
            onClick={() => void commit(true)}
          >
            <IconPlay size={10} />
            <span>并计时</span>
          </button>
          <button
            type="submit"
            className="t-btn-primary t-qa-submit-btn"
            disabled={disabled || submitting || !effectiveParsed.title.trim()}
          >
            创建
          </button>
        </div>
      </div>
    </form>
  );
}
