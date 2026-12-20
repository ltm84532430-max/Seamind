import type { ReactNode } from 'react';
import type { TaskSourceGroup, TaskTreeEntry } from '../task-list-model';
import type { LearningTask } from '../types';
import TaskSectionHeader from '../components/TaskSectionHeader';
import type { QuickAddContext } from '../components/TaskInlineQuickAdd';

interface ListViewProps {
  isToday: boolean;
  todaySections: ReadonlyArray<{
    key: 'overdue' | 'due' | 'completed';
    label: string;
    tasks: LearningTask[];
    entries: TaskTreeEntry[];
  }>;
  taskGroups: readonly TaskSourceGroup[];
  collapsedSourceGroups: ReadonlySet<string>;
  filteringTree: boolean;
  renderCard(entry: TaskTreeEntry): ReactNode;
  onToggleSourceGroup(collapseKey: string): void;
  onQuickAdd(context: QuickAddContext): void;
  onResetFilters?(): void;
}

export default function TaskListView({
  isToday,
  todaySections,
  taskGroups,
  collapsedSourceGroups,
  filteringTree,
  renderCard,
  onToggleSourceGroup,
  onQuickAdd,
  onResetFilters,
}: ListViewProps) {
  if (isToday) {
    const hasAny = todaySections.some((s) => s.tasks.length > 0);
    return (
      <div className="t-scroll-surface">
        <div className="t-list-container">
          {hasAny ? (
            todaySections.map(
              (section) =>
                section.tasks.length > 0 && (
                  <section key={section.key} className="t-panel">
                    <TaskSectionHeader
                      title={section.label}
                      count={section.tasks.length}
                      totalMinutes={section.tasks.reduce(
                        (acc, t) =>
                          t.status === 'done'
                            ? acc
                            : acc + (t.estimateMinutes ?? 0),
                        0,
                      )}
                      onAdd={
                        section.key !== 'completed'
                          ? () => onQuickAdd({ label: '今日' })
                          : undefined
                      }
                    />
                    <div className="t-panel-list">
                      {section.entries.map(renderCard)}
                    </div>
                  </section>
                ),
            )
          ) : (
            <div className="t-empty-state">
              <span>今天没有到期或逾期的任务，享受专注时光。</span>
              <div style={{ display: 'flex', gap: 8 }}>
                {onResetFilters && (
                  <button
                    type="button"
                    className="t-btn"
                    onClick={onResetFilters}
                  >
                    清除筛选
                  </button>
                )}
                <button
                  type="button"
                  className="t-btn-primary"
                  onClick={() => onQuickAdd({ label: '今日' })}
                >
                  + 添加今日任务
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="t-scroll-surface">
      <div className="t-list-container">
        {taskGroups.length > 0 ? (
          taskGroups.map((group) => {
            const expanded =
              filteringTree || !collapsedSourceGroups.has(group.collapseKey);
            const title = group.sourceKey
              ? group.sourceTitle
              : group.planTitle === '未归类任务'
                ? '收集箱'
                : group.planTitle;
            const totalMinutes = group.tasks
              .filter((t) => t.status !== 'done' && t.status !== 'cancelled')
              .reduce((acc, t) => acc + (t.estimateMinutes ?? 0), 0);
            return (
              <section key={group.key} className="t-panel">
                <TaskSectionHeader
                  title={title}
                  count={group.tasks.length}
                  totalMinutes={totalMinutes}
                  collapsible={!filteringTree}
                  expanded={expanded}
                  onToggle={() => onToggleSourceGroup(group.collapseKey)}
                  onAdd={() =>
                    onQuickAdd({
                      label: title,
                      planId: group.planId,
                    })
                  }
                />
                {expanded && (
                  <div className="t-panel-list">
                    {group.entries.map((entry) => renderCard(entry))}
                  </div>
                )}
              </section>
            );
          })
        ) : (
          <div className="t-empty-state">
            <span>这个范围内还没有任务。</span>
            <div style={{ display: 'flex', gap: 8 }}>
              {onResetFilters && (
                <button
                  type="button"
                  className="t-btn"
                  onClick={onResetFilters}
                >
                  清除筛选
                </button>
              )}
              <button
                type="button"
                className="t-btn-primary"
                onClick={() => onQuickAdd({ label: '新建任务' })}
              >
                + 新建任务
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
