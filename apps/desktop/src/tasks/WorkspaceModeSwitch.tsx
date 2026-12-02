import { formatBadgeCount } from './habit-list-model';

export default function WorkspaceModeSwitch({
  mode,
  pendingHabits,
  onSwitch,
}: {
  mode: 'tasks' | 'habits';
  pendingHabits: number;
  onSwitch(): void;
}) {
  const habitsActive = mode === 'habits';
  return (
    <div
      className="task-workspace-switch workspace-mode-switch"
      role="group"
      aria-label="工作区"
    >
      <button
        type="button"
        className={habitsActive ? '' : 'is-active'}
        aria-pressed={!habitsActive}
        onClick={habitsActive ? onSwitch : undefined}
      >
        任务
      </button>
      <button
        type="button"
        className={habitsActive ? 'is-active' : ''}
        aria-pressed={habitsActive}
        onClick={habitsActive ? undefined : onSwitch}
      >
        <span>习惯</span>
        {pendingHabits > 0 && (
          <span
            className="task-switch-badge"
            title={`今日待打卡 ${pendingHabits} 项`}
            aria-label={`今日待打卡 ${pendingHabits} 项`}
          >
            {formatBadgeCount(pendingHabits)}
          </span>
        )}
      </button>
    </div>
  );
}
