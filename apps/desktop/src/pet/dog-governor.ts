import type { ActiveWorkspace } from '../app/app-storage';
import type {
  DogAlertKind,
  DogProactiveAlert,
  DogProactiveLevel,
  DogSensorSnapshot,
} from './dog-pet-types';
import { formatDwellDurationZh } from './dog-sensors';

export interface DogGovernorState {
  startedAtMs: number;
  /** Last trigger timestamp per alert kind */
  lastFiredByKind: Partial<Record<DogAlertKind, number>>;
  /** Explicit snooze expiration per alert kind */
  snoozedUntilByKind: Partial<Record<DogAlertKind, number>>;
  /** Page keys already quizzed/break-nudged in the current dwell milestone */
  firedPageMilestones: Record<string, number>;
  /** Alert IDs explicitly dismissed */
  dismissedIds: Record<string, boolean>;
}

export interface DogGovernorInput {
  proactiveLevel: DogProactiveLevel;
  isUserTyping: boolean;
  bubbleOpen: boolean;
  isBusy: boolean;
  dwellQuizMinutes: number;
  dwellBreakMinutes: number;
  snapshot: DogSensorSnapshot;
  nowMs: number;
}

const STUDY_RICH_WORKSPACES: ReadonlySet<ActiveWorkspace> = new Set([
  'knowledge',
  'reader',
  'lab',
  'mindmap',
  'literature',
  'exams',
  'player',
]);

export function createInitialDogGovernorState(
  nowMs: number = Date.now(),
): DogGovernorState {
  return {
    startedAtMs: nowMs,
    lastFiredByKind: {},
    snoozedUntilByKind: {},
    firedPageMilestones: {},
    dismissedIds: {},
  };
}

export function snoozeDogAlertKind(
  state: DogGovernorState,
  kind: DogAlertKind,
  durationMs: number,
  nowMs: number = Date.now(),
): void {
  state.snoozedUntilByKind[kind] = nowMs + durationMs;
}

function getCooldownMs(kind: DogAlertKind, level: DogProactiveLevel): number {
  const min = 60_000;
  if (level === 'strict') {
    switch (kind) {
      case 'dwell_break':
        return 30 * min;
      case 'dwell_quiz':
        return 18 * min;
      case 'task_overdue':
        return 25 * min;
      case 'task_pending':
        return 40 * min;
      case 'habit_pending':
        return 60 * min;
    }
  }
  if (level === 'light') {
    switch (kind) {
      case 'dwell_break':
        return 60 * min;
      case 'dwell_quiz':
        return 60 * min;
      case 'task_overdue':
        return 90 * min;
      case 'task_pending':
        return 180 * min;
      case 'habit_pending':
        return 240 * min;
    }
  }
  // companion (default)
  switch (kind) {
    case 'dwell_break':
      return 45 * min;
    case 'dwell_quiz':
      return 30 * min;
    case 'task_overdue':
      return 45 * min;
    case 'task_pending':
      return 75 * min;
    case 'habit_pending':
      return 120 * min;
  }
}

function canFireKind(
  state: DogGovernorState,
  kind: DogAlertKind,
  level: DogProactiveLevel,
  nowMs: number,
): boolean {
  const snoozedUntil = state.snoozedUntilByKind[kind] ?? 0;
  if (nowMs < snoozedUntil) return false;
  const lastFired = state.lastFiredByKind[kind] ?? 0;
  if (lastFired > 0 && nowMs - lastFired < getCooldownMs(kind, level)) {
    return false;
  }
  return true;
}

/**
 * Pure, deterministic anti-interruption governor.
 * Decides whether Haji-Wang should gently surface a mentor/task/dwell nudge right now.
 */
export function evaluateDogProactiveAlert(
  state: DogGovernorState,
  input: DogGovernorInput,
): DogProactiveAlert | null {
  const {
    proactiveLevel,
    isUserTyping,
    bubbleOpen,
    isBusy,
    dwellQuizMinutes,
    dwellBreakMinutes,
    snapshot,
    nowMs,
  } = input;

  // Hard anti-interruption guards
  if (proactiveLevel === 'silent' || isUserTyping || bubbleOpen || isBusy) {
    return null;
  }

  const pageDwellSec = snapshot.currentPageDwellSeconds;
  const pageLabel = snapshot.currentPageLabel;
  const breakThresholdSec = Math.max(10, dwellBreakMinutes) * 60;
  const quizThresholdSec = Math.max(5, dwellQuizMinutes) * 60;

  // 1. Long continuous immersion -> gentle break / recap nudge
  if (
    pageDwellSec >= breakThresholdSec &&
    canFireKind(state, 'dwell_break', proactiveLevel, nowMs)
  ) {
    const milestoneKey = `break:${snapshot.currentPageKey}`;
    const lastMilestone = state.firedPageMilestones[milestoneKey] ?? 0;
    if (pageDwellSec - lastMilestone >= breakThresholdSec) {
      state.lastFiredByKind.dwell_break = nowMs;
      state.firedPageMilestones[milestoneKey] = pageDwellSec;
      const dur = formatDwellDurationZh(pageDwellSec);
      return {
        id: `dwell_break:${snapshot.currentPageKey}:${Math.floor(pageDwellSec / 60)}`,
        kind: 'dwell_break',
        title: `你在${pageLabel}已经沉浸 ${dur} 啦`,
        body: '记得喝口水、眨眨眼！要不要趁热让哈吉汪用 1 分钟帮你总结一下刚才的内容，或者考你一道核心题巩固记忆？',
        whisper: `汪！这页已经看 ${dur} 了，休息或自测一下？`,
        createdAt: nowMs,
        primaryActionLabel: '就这页考考我',
        quizPrompt: `我已经在「${pageLabel}」沉浸了 ${dur}。请先读取当前页面真实内容，用代码老师身份向我提 1–2 个直击核心的检验问题（不要先给答案，等我回答后你再点评）。`,
      };
    }
  }

  // 2. Medium dwell on study-rich pages -> Socratic comprehension check-in
  if (
    STUDY_RICH_WORKSPACES.has(snapshot.currentPageWorkspace) &&
    pageDwellSec >= quizThresholdSec &&
    canFireKind(state, 'dwell_quiz', proactiveLevel, nowMs)
  ) {
    const milestoneKey = `quiz:${snapshot.currentPageKey}`;
    const lastMilestone = state.firedPageMilestones[milestoneKey] ?? 0;
    if (pageDwellSec - lastMilestone >= quizThresholdSec) {
      state.lastFiredByKind.dwell_quiz = nowMs;
      state.firedPageMilestones[milestoneKey] = pageDwellSec;
      const dur = formatDwellDurationZh(pageDwellSec);
      return {
        id: `dwell_quiz:${snapshot.currentPageKey}:${Math.floor(pageDwellSec / 60)}`,
        kind: 'dwell_quiz',
        title: `沉浸学习检测 · ${pageLabel}`,
        body: `你在这页专注了 ${dur}，状态很棒！哈吉汪可以针对刚看的内容出 1 道小问题，帮你检验是否真正吃透。`,
        whisper: `专注 ${dur} 啦！要不要哈吉汪考考你？`,
        createdAt: nowMs,
        primaryActionLabel: '考考我这一页',
        quizPrompt: `我刚刚在「${pageLabel}」专注学习了 ${dur}。请读取当前页面内容，挑一个最容易理解偏差或写错的关键点向我提问（不要剧透答案，等我作答后你再批改）。`,
      };
    }
  }

  // Initial grace window (2.5 min after launch in companion/light, 45s in strict) before nudging tasks
  const graceMs = proactiveLevel === 'strict' ? 45_000 : 150_000;
  if (nowMs - state.startedAtMs < graceMs) {
    return null;
  }

  // 3. Overdue unfinished tasks
  const topOverdue = snapshot.unfinishedTasks.find(
    (t) => t.urgency === 'overdue',
  );
  if (topOverdue && canFireKind(state, 'task_overdue', proactiveLevel, nowMs)) {
    state.lastFiredByKind.task_overdue = nowMs;
    const moreText =
      snapshot.overdueCount > 1
        ? `（另有 ${snapshot.overdueCount - 1} 条超期任务）`
        : '';
    return {
      id: `task_overdue:${topOverdue.id}:${snapshot.todayDate}`,
      kind: 'task_overdue',
      title: `超期任务提醒 · ${topOverdue.urgencyLabel}`,
      body: `「${topOverdue.title}」还没有完成${moreText}。要不要现在先推进一小步，或者让哈吉汪帮你拆成 15 分钟可执行清单？`,
      whisper: `汪！有 ${snapshot.overdueCount} 条超期任务等你处理~`,
      createdAt: nowMs,
      primaryActionLabel: '立刻去处理',
      taskId: topOverdue.id,
      taskResource: topOverdue.primaryResource,
    };
  }

  // Light mode stops after overdue + dwell nudges
  if (proactiveLevel === 'light') {
    return null;
  }

  // 4. Due-today or stalled 'doing' tasks (companion & strict)
  const topUrgent = snapshot.unfinishedTasks.find(
    (t) => t.urgency === 'due_today' || t.urgency === 'stalled',
  );
  if (topUrgent && canFireKind(state, 'task_pending', proactiveLevel, nowMs)) {
    state.lastFiredByKind.task_pending = nowMs;
    return {
      id: `task_pending:${topUrgent.id}:${snapshot.todayDate}`,
      kind: 'task_pending',
      title:
        topUrgent.urgency === 'due_today'
          ? '今日到期任务提醒'
          : `停滞任务提醒 · ${topUrgent.urgencyLabel}`,
      body: `「${topUrgent.title}」正在等你收尾，当前还有 ${snapshot.unfinishedTasks.length} 条未完成任务。`,
      whisper: `汪~ 「${topUrgent.title.slice(0, 12)}」还没做完哦`,
      createdAt: nowMs,
      primaryActionLabel: '跳转到任务',
      taskId: topUrgent.id,
      taskResource: topUrgent.primaryResource,
    };
  }

  // 5. Pending daily habits
  const firstHabit = snapshot.pendingHabits[0];
  if (
    firstHabit &&
    canFireKind(state, 'habit_pending', proactiveLevel, nowMs)
  ) {
    state.lastFiredByKind.habit_pending = nowMs;
    return {
      id: `habit_pending:${firstHabit.id}:${snapshot.todayDate}`,
      kind: 'habit_pending',
      title: `今日习惯打卡提醒（待完成 ${snapshot.pendingHabits.length} 项）`,
      body: `别忘了今天的日常习惯「${firstHabit.title}」，打个卡保持连胜吧！`,
      whisper: `今日还有 ${snapshot.pendingHabits.length} 个习惯没打卡汪~`,
      createdAt: nowMs,
      primaryActionLabel: '去任务中心打卡',
    };
  }

  return null;
}
