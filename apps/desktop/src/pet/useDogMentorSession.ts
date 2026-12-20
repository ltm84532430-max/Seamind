import { useCallback, useEffect, useRef, useState } from 'react';
import { agentProfiles, runAgentSession } from '../agent/runtime';
import { isAgentSessionCancelledError } from '../agent/session';
import type { AgentCapabilities } from '../agent/tool-api';
import {
  buildWorkspaceContextPrompt,
  createFallbackTerminalCapabilities,
} from '../agent/tools/terminal-bridge';
import type { AgentCallEvent, AgentChatMessage } from '../agent/types';
import {
  TASK_TIMER_EVENT,
  type TaskTimerBroadcastDetail,
} from '../stores/use-task-timer-store';
import {
  habitApi,
  RESOURCE_PROGRESS_EVENT,
  taskApi,
  TASKS_CHANGED_EVENT,
} from '../tasks/task-api';
import type { HabitSnapshot, TaskSnapshot } from '../tasks/types';
import type {
  AgentWorkspaceContextSnapshot,
  TerminalWorkspaceBridge,
} from '../terminal/terminal-types';
import { readCrossWorkspacePaneText } from '../terminal/workspace-cross-bus';
import type { CatToolStep } from './cat-pet-types';
import { selectCatAgentToolDefinitions } from './cat-quick-actions';
import {
  createInitialDogGovernorState,
  evaluateDogProactiveAlert,
  snoozeDogAlertKind,
} from './dog-governor';
import { buildDogMentorSystemPrompt } from './dog-mentor-prompts';
import type {
  DogMentorTurn,
  DogPetPrefs,
  DogProactiveAlert,
  DogSensorSnapshot,
} from './dog-pet-types';
import {
  analyzePendingHabits,
  analyzeUnfinishedTasks,
  DogDwellTracker,
  localTodayDateString,
  resolveActivePageIdentity,
} from './dog-sensors';

export interface UseDogMentorSessionOptions {
  enabled: boolean;
  prefsRef: React.RefObject<DogPetPrefs>;
  workspaceContext: AgentWorkspaceContextSnapshot;
  bridge?: TerminalWorkspaceBridge;
  bubbleOpenRef: React.RefObject<boolean>;
  lastActivityMsRef: React.RefObject<number>;
  lastKeydownMsRef: React.RefObject<number>;
  onStatusChange: (
    status: 'idle' | 'reading' | 'grading' | 'alert' | 'praise',
    options?: { bubbleOpen?: boolean; whisper?: string },
  ) => void;
}

function buildInitialSensorSnapshot(
  ctx: AgentWorkspaceContextSnapshot,
): DogSensorSnapshot {
  const page = resolveActivePageIdentity(ctx);
  return {
    todayDate: localTodayDateString(),
    unfinishedTasks: [],
    overdueCount: 0,
    dueTodayCount: 0,
    stalledCount: 0,
    completedTaskCount: 0,
    pendingHabits: [],
    completedHabitCount: 0,
    currentPageKey: page.key,
    currentPageLabel: page.label,
    currentPageWorkspace: page.workspace,
    currentPageDwellSeconds: 0,
    todayTotalDwellSeconds: 0,
    workspaceBreakdown: [],
    lastRefreshedAt: Date.now(),
  };
}

export function useDogMentorSession({
  enabled,
  prefsRef,
  workspaceContext,
  bridge,
  bubbleOpenRef,
  lastActivityMsRef,
  lastKeydownMsRef,
  onStatusChange,
}: UseDogMentorSessionOptions) {
  const [turns, setTurns] = useState<DogMentorTurn[]>([]);
  const [apiHistory, setApiHistory] = useState<AgentChatMessage[]>([]);
  const [isBusy, setIsBusy] = useState(false);
  const [activeAlert, setActiveAlert] = useState<DogProactiveAlert | null>(
    null,
  );
  const [hasUnread, setHasUnread] = useState(false);
  const [sensorSnapshot, setSensorSnapshot] = useState<DogSensorSnapshot>(() =>
    buildInitialSensorSnapshot(workspaceContext),
  );

  const apiHistoryRef = useRef(apiHistory);
  apiHistoryRef.current = apiHistory;
  const isBusyRef = useRef(isBusy);
  isBusyRef.current = isBusy;
  const sensorRef = useRef(sensorSnapshot);
  sensorRef.current = sensorSnapshot;
  const activeAlertRef = useRef(activeAlert);
  activeAlertRef.current = activeAlert;
  const workspaceContextRef = useRef(workspaceContext);
  workspaceContextRef.current = workspaceContext;

  const taskSnapRef = useRef<TaskSnapshot | null>(null);
  const habitSnapRef = useRef<HabitSnapshot | null>(null);
  const prevDoneCountRef = useRef<{ tasks: number; habits: number } | null>(
    null,
  );
  const dwellTrackerRef = useRef<DogDwellTracker | null>(null);
  if (!dwellTrackerRef.current) {
    dwellTrackerRef.current = new DogDwellTracker();
  }
  const governorRef = useRef(createInitialDogGovernorState());
  const activeAbortRef = useRef<{
    turnId: string;
    controller: AbortController;
  } | null>(null);
  const cancelledTurnIdsRef = useRef<Set<string>>(new Set());

  const rebuildSnapshot = useCallback((nowMs: number = Date.now()) => {
    const todayDate = localTodayDateString(new Date(nowMs));
    const taskStats = analyzeUnfinishedTasks(
      taskSnapRef.current,
      todayDate,
      nowMs,
    );
    const habitStats = analyzePendingHabits(habitSnapRef.current, todayDate);
    const page = resolveActivePageIdentity(workspaceContextRef.current);
    const tracker = dwellTrackerRef.current!;

    const next: DogSensorSnapshot = {
      todayDate,
      unfinishedTasks: taskStats.unfinishedTasks,
      overdueCount: taskStats.overdueCount,
      dueTodayCount: taskStats.dueTodayCount,
      stalledCount: taskStats.stalledCount,
      completedTaskCount: taskStats.completedTaskCount,
      pendingHabits: habitStats.pendingHabits,
      completedHabitCount: habitStats.completedHabitCount,
      currentPageKey: page.key,
      currentPageLabel: page.label,
      currentPageWorkspace: page.workspace,
      currentPageDwellSeconds: tracker.getPageDwellSeconds(page.key),
      todayTotalDwellSeconds: tracker.getTodayTotalSeconds(),
      workspaceBreakdown: tracker.getWorkspaceBreakdown(),
      lastRefreshedAt: nowMs,
    };
    sensorRef.current = next;
    setSensorSnapshot(next);
    return next;
  }, []);

  const refreshTasksAndHabits = useCallback(async () => {
    const today = localTodayDateString();
    try {
      const [tasksRes, habitsRes] = await Promise.all([
        taskApi.snapshot().catch(() => null),
        habitApi.snapshot(today, today).catch(() => null),
      ]);
      if (tasksRes) taskSnapRef.current = tasksRes;
      if (habitsRes) habitSnapRef.current = habitsRes;

      const snap = rebuildSnapshot(Date.now());
      const prev = prevDoneCountRef.current;
      if (prev) {
        if (snap.completedTaskCount > prev.tasks) {
          onStatusChange('praise', {
            whisper: '任务 +1 完成啦！哈吉汪给你鼓掌 🌟',
          });
        } else if (snap.completedHabitCount > prev.habits) {
          onStatusChange('praise', {
            whisper: '今日习惯打卡成功！连胜保持住汪~',
          });
        }
      }
      prevDoneCountRef.current = {
        tasks: snap.completedTaskCount,
        habits: snap.completedHabitCount,
      };
    } catch {
      // Ignore transient IPC errors
    }
  }, [onStatusChange, rebuildSnapshot]);

  // Subscribe to Seamind task/habit events while Haji-Wang is enabled
  useEffect(() => {
    if (!enabled) return;
    void refreshTasksAndHabits();
    const onTaskEvent = () => {
      void refreshTasksAndHabits();
    };
    const onTimerEvent = (event: Event) => {
      const detail = (event as CustomEvent<TaskTimerBroadcastDetail>).detail;
      if (!detail) return;
      if (detail.type === 'started') {
        onStatusChange('reading', {
          whisper: detail.taskTitle
            ? `专注「${detail.taskTitle}」，哈吉汪陪你一起汪~`
            : '开始专注学习啦，哈吉汪陪着你！',
        });
      } else if (detail.type === 'phase-complete') {
        if (detail.phase === 'short-break' || detail.phase === 'long-break') {
          onStatusChange('praise', {
            whisper: `这一轮完成啦！起身休息 ${detail.suggestedBreakMinutes ?? 5} 分钟吧~`,
          });
        } else {
          onStatusChange('reading', {
            whisper: '休息结束，新一轮专注开始！',
          });
        }
      }
    };
    window.addEventListener(TASKS_CHANGED_EVENT, onTaskEvent);
    window.addEventListener(RESOURCE_PROGRESS_EVENT, onTaskEvent);
    window.addEventListener(TASK_TIMER_EVENT, onTimerEvent);
    const pollId = window.setInterval(onTaskEvent, 90_000);
    return () => {
      window.removeEventListener(TASKS_CHANGED_EVENT, onTaskEvent);
      window.removeEventListener(RESOURCE_PROGRESS_EVENT, onTaskEvent);
      window.removeEventListener(TASK_TIMER_EVENT, onTimerEvent);
      window.clearInterval(pollId);
    };
  }, [enabled, refreshTasksAndHabits]);

  // Immediately update current page label when workspace changes
  useEffect(() => {
    if (!enabled) return;
    rebuildSnapshot(Date.now());
  }, [enabled, rebuildSnapshot, workspaceContext]);

  // 2-second active dwell clock + anti-interruption proactive governor check
  useEffect(() => {
    if (!enabled) return;
    const tracker = dwellTrackerRef.current!;
    const intervalId = window.setInterval(() => {
      const nowMs = Date.now();
      const page = resolveActivePageIdentity(workspaceContextRef.current);
      tracker.tick(page, 2, {
        nowMs,
        isHidden: document.hidden,
        lastActivityMs: lastActivityMsRef.current,
      });

      const snap = rebuildSnapshot(nowMs);
      if (activeAlertRef.current) return;

      const isUserTyping = nowMs - lastKeydownMsRef.current < 4000;
      const alert = evaluateDogProactiveAlert(governorRef.current, {
        proactiveLevel: prefsRef.current.proactiveLevel,
        isUserTyping,
        bubbleOpen: bubbleOpenRef.current,
        isBusy: isBusyRef.current,
        dwellQuizMinutes: prefsRef.current.dwellQuizMinutes,
        dwellBreakMinutes: prefsRef.current.dwellBreakMinutes,
        snapshot: snap,
        nowMs,
      });
      if (alert) {
        setActiveAlert(alert);
        setHasUnread(true);
        onStatusChange('alert', {
          bubbleOpen: bubbleOpenRef.current,
          whisper: alert.whisper,
        });
      }
    }, 2000);

    return () => {
      window.clearInterval(intervalId);
      tracker.flush(Date.now());
    };
  }, [
    bubbleOpenRef,
    enabled,
    lastActivityMsRef,
    lastKeydownMsRef,
    onStatusChange,
    prefsRef,
    rebuildSnapshot,
  ]);

  const handleSnoozeAlert = useCallback(
    (alert: DogProactiveAlert) => {
      snoozeDogAlertKind(governorRef.current, alert.kind, 60 * 60_000);
      setActiveAlert(null);
      setHasUnread(false);
      onStatusChange('idle', { bubbleOpen: bubbleOpenRef.current });
    },
    [bubbleOpenRef, onStatusChange],
  );

  const handleDismissAlert = useCallback(() => {
    setActiveAlert(null);
    setHasUnread(false);
    if (!isBusyRef.current) {
      onStatusChange('idle', { bubbleOpen: bubbleOpenRef.current });
    }
  }, [bubbleOpenRef, onStatusChange]);

  const handleCancelActive = useCallback(() => {
    const active = activeAbortRef.current;
    if (!active) return;
    cancelledTurnIdsRef.current.add(active.turnId);
    active.controller.abort();
    activeAbortRef.current = null;
    const now = Date.now();
    setTurns((prev) =>
      prev.map((t) =>
        t.id === active.turnId
          ? {
              ...t,
              status: 'cancelled',
              finishedAt: now,
              durationMs: now - t.startedAt,
              error: '已停止本次提问/批改',
            }
          : t,
      ),
    );
    setIsBusy(false);
    onStatusChange('idle', { bubbleOpen: bubbleOpenRef.current });
  }, [bubbleOpenRef, onStatusChange]);

  const handleSubmitPrompt = useCallback(
    async (rawInput: string) => {
      const rawText = rawInput.trim();
      if (!rawText || isBusyRef.current) return;

      const providerBaseUrl =
        bridge?.provider?.baseUrl || 'https://api.openai.com/v1';
      const providerModel = bridge?.provider?.model || 'gpt-4o-mini';

      const startedAt = Date.now();
      const turnId = `dog-turn-${startedAt}-${Math.random().toString(36).slice(2, 6)}`;
      const controller = new AbortController();
      activeAbortRef.current = { turnId, controller };

      setIsBusy(true);
      setHasUnread(false);
      onStatusChange('reading', { whisper: '哈吉汪正在备课看这页…' });

      setTurns((prev) => [
        ...prev,
        {
          id: turnId,
          userText: rawText,
          status: 'running',
          steps: [],
          reply: '',
          startedAt,
        },
      ]);

      try {
        // Focus strictly on read-only tools for the current page during Phase 2 mentoring
        const allFocused = selectCatAgentToolDefinitions(null, rawText, {
          workspaceContext,
          scopeMode: 'focused',
          mentions: [],
        });
        const readOnlyTools = allFocused.filter((tool) => {
          const name = tool.function.name;
          return (
            !name.includes('propose') &&
            !name.includes('delete') &&
            !name.includes('update') &&
            !name.includes('send_command')
          );
        });

        const effectiveCaps: AgentCapabilities = {
          ...(bridge?.capabilities ??
            createFallbackTerminalCapabilities(bridge?.activeMindmapTitle)),
          readTerminalPane: async (input?: {
            paneIndex?: number;
            maxLines?: number;
          }) => {
            const paneIndex = input?.paneIndex ?? 1;
            const maxLines = input?.maxLines ?? 80;
            const snap = readCrossWorkspacePaneText(paneIndex, maxLines);
            if (!snap) {
              throw new Error(`未找到第 ${paneIndex} 终端窗格。`);
            }
            return { ...snap };
          },
        };

        const systemPromptOverride = [
          buildDogMentorSystemPrompt(
            prefsRef.current.persona,
            sensorRef.current,
          ),
          buildWorkspaceContextPrompt(workspaceContext, 'focused'),
        ]
          .filter(Boolean)
          .join('\n\n');

        const sessionRes = await runAgentSession({
          profile: agentProfiles['terminal-agent'],
          prompt: rawText,
          history: apiHistoryRef.current,
          provider: { baseUrl: providerBaseUrl, model: providerModel },
          capabilities: effectiveCaps,
          customTools: readOnlyTools.length > 0 ? readOnlyTools : allFocused,
          systemPromptOverride,
          signal: controller.signal,
          onEvent: (event: AgentCallEvent) => {
            if (cancelledTurnIdsRef.current.has(turnId)) return;
            if (event.kind !== 'tool') return;
            const step: CatToolStep = {
              id: event.id,
              label:
                event.label && event.label !== event.name
                  ? event.label
                  : event.name,
              name: event.name,
              status: event.status,
              summary: event.summary,
              durationMs: event.durationMs,
            };
            if (event.status === 'running') {
              onStatusChange('grading', { whisper: `${step.label}…` });
            }
            setTurns((prev) =>
              prev.map((t) => {
                if (t.id !== turnId) return t;
                const idx = t.steps.findIndex((s) => s.id === step.id);
                const nextSteps =
                  idx >= 0
                    ? t.steps.map((s, i) => (i === idx ? step : s))
                    : [...t.steps, step];
                return { ...t, steps: nextSteps };
              }),
            );
          },
        });

        if (cancelledTurnIdsRef.current.has(turnId)) return;
        setApiHistory(sessionRes.history);
        const finishedAt = Date.now();
        setTurns((prev) =>
          prev.map((t) =>
            t.id === turnId
              ? {
                  ...t,
                  status: 'completed',
                  finishedAt,
                  durationMs: finishedAt - t.startedAt,
                  reply: sessionRes.reply,
                }
              : t,
          ),
        );

        if (!bubbleOpenRef.current) {
          setHasUnread(true);
          onStatusChange('alert', {
            bubbleOpen: false,
            whisper: '汪！题目/点评准备好啦，点我看看~',
          });
        } else {
          onStatusChange('praise', {
            bubbleOpen: true,
            whisper: '看看老师的点评吧汪~',
          });
        }
      } catch (err) {
        if (
          cancelledTurnIdsRef.current.has(turnId) ||
          isAgentSessionCancelledError(err)
        ) {
          return;
        }
        const message = err instanceof Error ? err.message : String(err);
        const finishedAt = Date.now();
        setTurns((prev) =>
          prev.map((t) =>
            t.id === turnId
              ? {
                  ...t,
                  status: 'failed',
                  finishedAt,
                  durationMs: finishedAt - t.startedAt,
                  error: message,
                }
              : t,
          ),
        );
        onStatusChange('idle', { bubbleOpen: bubbleOpenRef.current });
      } finally {
        if (activeAbortRef.current?.turnId === turnId) {
          activeAbortRef.current = null;
          setIsBusy(false);
        }
      }
    },
    [bridge, bubbleOpenRef, onStatusChange, prefsRef, workspaceContext],
  );

  const clearHistory = useCallback(() => {
    setTurns([]);
    setApiHistory([]);
  }, []);

  const clearUnread = useCallback(() => {
    setHasUnread(false);
  }, []);

  return {
    turns,
    isBusy,
    isBusyRef,
    activeAlert,
    hasUnread,
    sensorSnapshot,
    refreshTasksAndHabits,
    handleSubmitPrompt,
    handleCancelActive,
    handleSnoozeAlert,
    handleDismissAlert,
    clearHistory,
    clearUnread,
  };
}
