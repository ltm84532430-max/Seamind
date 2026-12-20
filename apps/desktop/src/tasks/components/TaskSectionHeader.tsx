import type { ReactNode } from 'react';
import { formatMinutesCompact } from '../task-short-syntax';
import { IconCheckCircle, IconPlus } from './TaskIcons';

interface Props {
  title: string;
  count: number;
  unit?: string;
  totalMinutes?: number;
  collapsible?: boolean;
  expanded?: boolean;
  onToggle?(): void;
  onAdd?(): void;
  addLabel?: string;
  extra?: ReactNode;
}

/** Unified calm header for Matrix quadrants, List source groups, Board columns, and Planner days. */
export default function TaskSectionHeader({
  title,
  count,
  unit = '任务',
  totalMinutes = 0,
  collapsible = false,
  expanded = true,
  onToggle,
  onAdd,
  addLabel,
  extra,
}: Props) {
  const durationLabel = formatMinutesCompact(totalMinutes);
  return (
    <header className="t-section-head">
      <div className="t-section-head-left">
        {collapsible && onToggle ? (
          <button
            type="button"
            className="t-section-title"
            aria-expanded={expanded}
            onClick={onToggle}
            title={title}
          >
            <span aria-hidden="true">{expanded ? '⌄' : '›'}</span>
            <span>{title}</span>
          </button>
        ) : (
          <h3 className="t-section-title" title={title}>
            {title}
          </h3>
        )}
      </div>
      <div className="t-section-head-right">
        {durationLabel && (
          <span className="t-section-stat">{durationLabel}</span>
        )}
        <span className="t-section-stat" title={`共 ${count} 项${unit}`}>
          <IconCheckCircle size={12} />
          <span>{count}</span>
        </span>
        {extra}
        {onAdd && (
          <button
            type="button"
            className="t-section-add"
            aria-label={addLabel ?? `在 ${title} 中新建${unit}`}
            title={addLabel ?? `在 ${title} 中新建${unit}`}
            onClick={onAdd}
          >
            <IconPlus size={14} />
          </button>
        )}
      </div>
    </header>
  );
}
