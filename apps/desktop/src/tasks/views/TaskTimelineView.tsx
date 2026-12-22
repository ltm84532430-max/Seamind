import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import type { LibrarySnapshot } from '../../library/library';
import type { WatchState } from '../../player/types';
import {
  formatCalendarDay,
  parseDateKey,
  shiftedDateByDays,
} from '../calendar-model';
import { resourceTargetProgress } from '../task-list-model';
import { formatMinuteOfDay, formatMinutesCompact } from '../task-short-syntax';
import {
  clampMinute,
  diffDateDays,
  formatIntradayRange,
  resolveTimelineSlot,
  snapMinute,
  type ResolvedTimelineSlot,
} from '../timeline-sync';
import { IconCheck, IconPlus } from '../components/TaskIcons';
import type { QuickAddContext } from '../components/TaskInlineQuickAdd';
import {
  TASK_RESOURCE_LABELS,
  type LearningPlan,
  type LearningTask,
  type TaskResource,
  type TaskResourceKind,
} from '../types';
import '../styles/task-timeline.css';

type TimelineScale = 'compact' | 'normal' | 'wide';
type HourDensity = 'compact' | 'normal';
type BarTone = 'sage' | 'amber' | 'lavender' | 'slate';

const SCALE_DAY_WIDTH: Record<TimelineScale, number> = {
  compact: 36,
  normal: 52,
  wide: 72,
};

const HOUR_HEIGHT: Record<HourDensity, number> = {
  compact: 34,
  normal: 48,
};

const RULER_WIDTH = 56;
const DAYS_BEFORE_CENTER = 18;
const TOTAL_DAYS = 64;
const HOURS = Array.from({ length: 24 }, (_, i) => i);

const RESOURCE_GLYPH: Record<TaskResourceKind, string> = {
  ebook: '阅',
  youtube: '影',
  doc: '文',
  mindmap: '图',
  math: '数',
  literature: '论',
  codelab: '码',
};

function isWeekendKey(dateKey: string): boolean {
  const parsed = parseDateKey(dateKey);
  if (!parsed) return false;
  const dow = new Date(
    Date.UTC(parsed.year, parsed.month - 1, parsed.day),
  ).getUTCDay();
  return dow === 0 || dow === 6;
}

export function isResourceStepComplete(
  resource: TaskResource,
  library: LibrarySnapshot | null,
  watch: Record<string, WatchState | null | 'error'>,
): boolean {
  if ((resource.manualValue ?? 0) >= 1 && !resource.targetUnit) return true;
  if (resource.targetUnit && resource.targetValue && resource.targetValue > 0) {
    const progress = resourceTargetProgress(resource, library, watch);
    return progress !== null && progress >= resource.targetValue;
  }
  if (resource.kind === 'youtube') {
    const st = watch[resource.resourceId];
    return Boolean(st && st !== 'error' && st.finished);
  }
  return false;
}

export function computeCompositeTaskProgress(
  task: LearningTask,
  subtasks: readonly LearningTask[],
  library: LibrarySnapshot | null,
  watch: Record<string, WatchState | null | 'error'>,
): { done: number; total: number; ratio: number } {
  const resourceTotal = task.resources.length;
  const resourceDone = task.resources.filter((r) =>
    isResourceStepComplete(r, library, watch),
  ).length;
  const subTotal = subtasks.length;
  const subDone = subtasks.filter((s) => s.status === 'done').length;
  const total = resourceTotal + subTotal;
  const done = resourceDone + subDone;
  if (task.status === 'done') {
    return { done: total || 1, total: total || 1, ratio: 1 };
  }
  if (total > 0) {
    return { done, total, ratio: Math.max(0, Math.min(1, done / total)) };
  }
  return {
    done: 0,
    total: 0,
    ratio: task.status === 'doing' ? 0.35 : 0,
  };
}

function resolveBarTone(task: LearningTask): BarTone {
  if (task.status === 'done') return 'sage';
  if (task.priority >= 3) return 'lavender';
  if (task.status === 'doing' || task.priority === 2) return 'amber';
  if (task.resources.length >= 2) return 'lavender';
  if (task.resources.length === 1) return 'sage';
  return 'slate';
}

function computeCardVisualWidth(
  title: string,
  isSubtask: boolean,
  extraPills: number,
): number {
  let textPx = 0;
  for (const ch of title) {
    textPx += ch.charCodeAt(0) > 255 ? 12.5 : 7.5;
  }
  const basePadding = isSubtask ? 46 : 64;
  const pillPx = extraPills * 20;
  const minW = isSubtask ? 116 : 148;
  const maxW = isSubtask ? 228 : 264;
  return Math.round(
    Math.max(minW, Math.min(maxW, textPx + basePadding + pillPx)),
  );
}

export interface TimelineScheduleCommit {
  scheduledDate: string;
  dueDate: string;
  scheduledStartMinute: number;
  estimateMinutes: number;
  deltaDays: number;
  mode: 'move' | 'resize';
}

interface PositionedNode {
  task: LearningTask;
  isSubtask: boolean;
  parentId: string | null;
  slot: ResolvedTimelineSlot;
  subtasks: readonly LearningTask[];
  tone: BarTone;
  progress: { done: number; total: number; ratio: number };
  left: number;
  top: number;
  width: number;
  height: number;
  spanLeft: number;
  spanWidth: number;
}

interface DragState {
  taskId: string;
  mode:
    'move' | 'axis-pull' | 'resize-start' | 'resize-end' | 'resize-duration';
  originClientX: number;
  originClientY: number;
  origStartDate: string;
  origEndDate: string;
  origStartMinute: number;
  origDurationMinutes: number;
  deltaDays: number;
  deltaMinutes: number;
  moved: boolean;
  longPressed: boolean;
}

interface LinkDragState {
  fromTaskId: string;
  fromX: number;
  fromY: number;
  pointerX: number;
  pointerY: number;
  hoverTargetId: string | null;
}

interface Props {
  tasks: readonly LearningTask[];
  archivedTasks: readonly LearningTask[];
  plans: readonly LearningPlan[];
  childrenByTaskId: ReadonlyMap<string, LearningTask[]>;
  library: LibrarySnapshot | null;
  watch: Record<string, WatchState | null | 'error'>;
  today: string;
  selectedId: string | null;
  busyTaskIds: ReadonlySet<string>;
  onSelectTask(id: string | null): void;
  onToggleCompletion(task: LearningTask): void;
  onCompleteAndArchive(task: LearningTask): Promise<void>;
  onRestoreTask(task: LearningTask): Promise<void>;
  onUpdateSchedule(
    task: LearningTask,
    commit: TimelineScheduleCommit,
  ): Promise<void>;
  onLinkTasks(fromTaskId: string, toTaskId: string): Promise<void>;
  onUnlinkTasks(fromTaskId: string, toTaskId: string): Promise<void>;
  onCreateSubtask(parent: LearningTask, title: string): Promise<void>;
  onQuickAdd(context: QuickAddContext | null): void;
}

export default function TaskTimelineView({
  tasks,
  archivedTasks,
  plans,
  childrenByTaskId,
  library,
  watch,
  today,
  selectedId,
  busyTaskIds,
  onSelectTask,
  onToggleCompletion,
  onCompleteAndArchive,
  onRestoreTask,
  onUpdateSchedule,
  onLinkTasks,
  onUnlinkTasks,
  onCreateSubtask,
  onQuickAdd,
}: Props) {
  const [scale, setScale] = useState<TimelineScale>('normal');
  const [hourDensity, setHourDensity] = useState<HourDensity>('normal');
  const [anchorDate, setAnchorDate] = useState<string>(today);
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [drag, setDrag] = useState<DragState | null>(null);
  const [linkDrag, setLinkDrag] = useState<LinkDragState | null>(null);
  const [hoveredTaskId, setHoveredTaskId] = useState<string | null>(null);
  const [selectedWire, setSelectedWire] = useState<{
    fromId: string;
    toId: string;
    x: number;
    y: number;
  } | null>(null);
  const [nowMinute, setNowMinute] = useState<number>(() => {
    const d = new Date();
    return d.getHours() * 60 + d.getMinutes();
  });

  const scrollRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLDivElement>(null);
  const hasCenteredRef = useRef(false);
  const suppressClickUntilRef = useRef<number>(0);
  const longPressTimerRef = useRef<number | null>(null);

  const clearLongPressTimer = useCallback(() => {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  }, []);

  useEffect(() => () => clearLongPressTimer(), [clearLongPressTimer]);

  const dayWidth = SCALE_DAY_WIDTH[scale];
  const hourHeight = HOUR_HEIGHT[hourDensity];
  const canvasHeight = 24 * hourHeight;

  useEffect(() => {
    const timer = window.setInterval(() => {
      const d = new Date();
      setNowMinute(d.getHours() * 60 + d.getMinutes());
    }, 60_000);
    return () => window.clearInterval(timer);
  }, []);

  const planNameById = useMemo(
    () => new Map(plans.map((p) => [p.id, p.title])),
    [plans],
  );

  // Build horizontal day grid
  const rangeStart = useMemo(
    () => shiftedDateByDays(anchorDate, -DAYS_BEFORE_CENTER),
    [anchorDate],
  );

  const days = useMemo(() => {
    const list: Array<{
      key: string;
      dayNum: number;
      monthKey: string;
      monthLabel: string;
      isWeekend: boolean;
      isToday: boolean;
    }> = [];
    for (let i = 0; i < TOTAL_DAYS; i += 1) {
      const key = shiftedDateByDays(rangeStart, i);
      const parsed = parseDateKey(key);
      const year = parsed?.year ?? 2026;
      const month = parsed?.month ?? 1;
      const dayNum = parsed?.day ?? 1;
      list.push({
        key,
        dayNum,
        monthKey: `${year}-${month}`,
        monthLabel: `${year}年${month}月`,
        isWeekend: isWeekendKey(key),
        isToday: key === today,
      });
    }
    return list;
  }, [rangeStart, today]);

  const monthGroups = useMemo(() => {
    const groups: Array<{ key: string; label: string; count: number }> = [];
    for (const day of days) {
      const last = groups[groups.length - 1];
      if (last && last.key === day.monthKey) {
        last.count += 1;
      } else {
        groups.push({ key: day.monthKey, label: day.monthLabel, count: 1 });
      }
    }
    return groups;
  }, [days]);

  const todayIndex = useMemo(
    () => days.findIndex((d) => d.key === today),
    [days, today],
  );

  // Separate active root tasks & subtasks so BOTH render as linkable components
  const rootTasks = useMemo(() => {
    const visible = tasks.filter(
      (t) => !t.archivedAt && !t.parentId && t.status !== 'cancelled',
    );
    return visible.sort((a, b) => {
      const aDate = a.scheduledDate ?? a.dueDate ?? '9999-99-99';
      const bDate = b.scheduledDate ?? b.dueDate ?? '9999-99-99';
      return (
        aDate.localeCompare(bDate) ||
        (a.scheduledStartMinute ?? 540) - (b.scheduledStartMinute ?? 540) ||
        a.position - b.position
      );
    });
  }, [tasks]);

  // Build 2D positioned nodes recursively (roots + all nested subtasks at any depth)
  const nodes = useMemo<PositionedNode[]>(() => {
    const list: PositionedNode[] = [];
    const visited = new Set<string>();

    const visitChildren = (
      parentTask: LearningTask,
      parentSlot: ResolvedTimelineSlot,
      parentTone: BarTone,
      ancestorMoveDeltaDays: number,
    ) => {
      const children = (childrenByTaskId.get(parentTask.id) ?? []).filter(
        (s) => !s.archivedAt && s.status !== 'cancelled',
      );
      children.forEach((child, childIdx) => {
        if (visited.has(child.id)) return;
        visited.add(child.id);

        const grandChildren = (childrenByTaskId.get(child.id) ?? []).filter(
          (s) => !s.archivedAt && s.status !== 'cancelled',
        );
        const baseChildSlot = resolveTimelineSlot(child, today, {
          parentSlot,
          siblingIndex: childIdx,
        });
        let childSlot = applyDragPreview(baseChildSlot, drag, child.id);
        if (ancestorMoveDeltaDays !== 0 && drag?.taskId !== child.id) {
          childSlot = {
            ...childSlot,
            startDate: shiftedDateByDays(
              childSlot.startDate,
              ancestorMoveDeltaDays,
            ),
            endDate: shiftedDateByDays(
              childSlot.endDate,
              ancestorMoveDeltaDays,
            ),
          };
        }

        const childStartOffset = diffDateDays(rangeStart, childSlot.startDate);
        const childSpanLeft = childStartOffset * dayWidth;
        const childSpanWidth = Math.max(
          dayWidth,
          childSlot.spanDays * dayWidth,
        );
        const childLeft = childSpanLeft + 4;
        const childWidth = computeCardVisualWidth(
          child.title,
          true,
          Math.min(2, new Set(child.resources.map((r) => r.kind)).size) +
            (grandChildren.length > 0 ? 1 : 0),
        );
        const childTop = (childSlot.startMinute / 60) * hourHeight;
        const childHeight = Math.max(
          32,
          (childSlot.durationMinutes / 60) * hourHeight,
        );
        const childTone: BarTone =
          child.status === 'done' ? 'sage' : parentTone;

        list.push({
          task: child,
          isSubtask: true,
          parentId: parentTask.id,
          slot: childSlot,
          subtasks: grandChildren,
          tone: childTone,
          progress: computeCompositeTaskProgress(
            child,
            grandChildren,
            library,
            watch,
          ),
          left: childLeft,
          top: childTop,
          width: childWidth,
          height: childHeight,
          spanLeft: childSpanLeft,
          spanWidth: childSpanWidth,
        });

        const nextMoveDelta =
          drag && drag.taskId === child.id && drag.mode === 'move'
            ? drag.deltaDays
            : ancestorMoveDeltaDays;
        visitChildren(child, childSlot, childTone, nextMoveDelta);
      });
    };

    rootTasks.forEach((task, rootIndex) => {
      if (visited.has(task.id)) return;
      visited.add(task.id);
      const subs = (childrenByTaskId.get(task.id) ?? []).filter(
        (s) => !s.archivedAt && s.status !== 'cancelled',
      );
      const baseSlot = resolveTimelineSlot(task, today, {
        fallbackRootIndex: rootIndex,
      });
      const appliedSlot = applyDragPreview(baseSlot, drag, task.id);
      const tone = resolveBarTone(task);

      const startOffset = diffDateDays(rangeStart, appliedSlot.startDate);
      const spanLeft = startOffset * dayWidth;
      const spanWidth = Math.max(dayWidth, appliedSlot.spanDays * dayWidth);
      const left = spanLeft + 3;
      const width = computeCardVisualWidth(
        task.title,
        false,
        Math.min(3, new Set(task.resources.map((r) => r.kind)).size) +
          (subs.length > 0 ? 1 : 0),
      );
      const top = (appliedSlot.startMinute / 60) * hourHeight;
      const height = Math.max(
        40,
        (appliedSlot.durationMinutes / 60) * hourHeight,
      );

      list.push({
        task,
        isSubtask: false,
        parentId: null,
        slot: appliedSlot,
        subtasks: subs,
        tone,
        progress: computeCompositeTaskProgress(task, subs, library, watch),
        left,
        top,
        width,
        height,
        spanLeft,
        spanWidth,
      });

      const rootMoveDelta =
        drag && drag.taskId === task.id && drag.mode === 'move'
          ? drag.deltaDays
          : 0;
      visitChildren(task, appliedSlot, tone, rootMoveDelta);
    });

    return list;
  }, [
    rootTasks,
    childrenByTaskId,
    today,
    drag,
    rangeStart,
    dayWidth,
    hourHeight,
    library,
    watch,
  ]);

  const nodeById = useMemo(
    () => new Map(nodes.map((n) => [n.task.id, n])),
    [nodes],
  );

  const totalSubtaskCount = useMemo(
    () => nodes.filter((n) => n.isSubtask).length,
    [nodes],
  );

  // Center horizontally around Today and vertically around earliest task or 08:00
  const scrollToFocus = useCallback(
    (targetHour?: number, smooth = true) => {
      const el = scrollRef.current;
      if (!el) return;
      const centerIdx = todayIndex >= 0 ? todayIndex : DAYS_BEFORE_CENTER;
      const targetX = Math.max(
        0,
        centerIdx * dayWidth + RULER_WIDTH - el.clientWidth * 0.42,
      );
      const focusHour =
        targetHour ??
        Math.max(
          6,
          Math.min(
            18,
            nodes.length > 0
              ? Math.floor(
                  Math.min(...nodes.map((n) => n.slot.startMinute)) / 60,
                ) - 1
              : 8,
          ),
        );
      const targetY = Math.max(0, focusHour * hourHeight - 24);
      el.scrollTo({
        left: targetX,
        top: targetY,
        behavior: smooth ? 'smooth' : 'auto',
      });
    },
    [dayWidth, hourHeight, nodes, todayIndex],
  );

  useEffect(() => {
    if (hasCenteredRef.current) return;
    hasCenteredRef.current = true;
    requestAnimationFrame(() => scrollToFocus(undefined, false));
  }, [scrollToFocus]);

  // Parent -> Subtask structural connection wires
  const parentWires = useMemo(() => {
    const list: Array<{
      id: string;
      parentId: string;
      childId: string;
      path: string;
      sx: number;
      sy: number;
      ex: number;
      ey: number;
      highlighted: boolean;
    }> = [];
    for (const node of nodes) {
      if (!node.isSubtask || !node.parentId) continue;
      const parent = nodeById.get(node.parentId);
      if (!parent) continue;
      const sx = parent.left + Math.min(24, parent.width * 0.22);
      const sy = parent.top + parent.height + 1;
      const ex = node.left - 1;
      const ey = node.top + node.height / 2;

      const deltaY = ey - sy;
      const c1x = sx;
      const c1y = sy + Math.max(24, Math.abs(deltaY) * 0.55);
      const c2x = ex - Math.max(24, Math.min(54, Math.abs(ex - sx) * 0.5 + 20));
      const c2y = ey;
      const path = `M ${sx} ${sy} C ${c1x} ${c1y}, ${c2x} ${c2y}, ${ex} ${ey}`;
      const highlighted =
        selectedId === parent.task.id ||
        selectedId === node.task.id ||
        hoveredTaskId === parent.task.id ||
        hoveredTaskId === node.task.id;

      list.push({
        id: `p:${parent.task.id}->${node.task.id}`,
        parentId: parent.task.id,
        childId: node.task.id,
        path,
        sx,
        sy,
        ex,
        ey,
        highlighted,
      });
    }
    return list;
  }, [nodes, nodeById, selectedId, hoveredTaskId]);

  // Prerequisite / Custom link wires (works across parents AND subtasks!)
  const dependencyWires = useMemo(() => {
    const list: Array<{
      id: string;
      fromId: string;
      toId: string;
      path: string;
      midX: number;
      midY: number;
      highlighted: boolean;
    }> = [];
    for (const target of nodes) {
      for (const prereqId of target.task.prerequisiteIds) {
        const source = nodeById.get(prereqId);
        if (!source) continue;
        const sx = source.left + source.width;
        const sy = source.top + source.height / 2;
        const ex = target.left - 3;
        const ey = target.top + target.height / 2;
        const spanX = Math.max(36, Math.abs(ex - sx) * 0.48);
        const path =
          ex >= sx - 8
            ? `M ${sx} ${sy} C ${sx + spanX} ${sy}, ${ex - spanX} ${ey}, ${ex} ${ey}`
            : `M ${sx} ${sy} C ${sx + 56} ${sy}, ${ex - 56} ${ey}, ${ex} ${ey}`;
        const midX = (sx + ex) / 2;
        const midY = (sy + ey) / 2;
        const highlighted =
          selectedId === source.task.id ||
          selectedId === target.task.id ||
          hoveredTaskId === source.task.id ||
          hoveredTaskId === target.task.id;

        list.push({
          id: `d:${source.task.id}->${target.task.id}`,
          fromId: source.task.id,
          toId: target.task.id,
          path,
          midX,
          midY,
          highlighted,
        });
      }
    }
    return list;
  }, [nodes, nodeById, selectedId, hoveredTaskId]);

  // 2D Drag, Long-Press Time-Axis Pull & Resize pointer handlers
  useEffect(() => {
    if (!drag) return;
    const onMove = (event: PointerEvent) => {
      const dx = event.clientX - drag.originClientX;
      const dy = event.clientY - drag.originClientY;
      const movedNow = Math.abs(dx) > 4 || Math.abs(dy) > 4;
      if (movedNow && !drag.longPressed) {
        clearLongPressTimer();
      }
      const moved = drag.moved || movedNow;
      const deltaDays = Math.round(dx / dayWidth);
      const rawDeltaMinutes = (dy / hourHeight) * 60;
      const deltaMinutes = snapMinute(rawDeltaMinutes, 15);
      setDrag((cur) =>
        cur ? { ...cur, deltaDays, deltaMinutes, moved } : null,
      );
    };
    const onUp = () => {
      clearLongPressTimer();
      const finished = drag;
      setDrag(null);
      if (finished.moved || finished.longPressed) {
        suppressClickUntilRef.current = performance.now() + 260;
      }
      if (!finished.moved) return;
      const node = nodeById.get(finished.taskId);
      if (!node) return;

      let nextStart = finished.origStartDate;
      let nextEnd = finished.origEndDate;
      let nextStartMinute = finished.origStartMinute;
      let nextDuration = finished.origDurationMinutes;

      if (finished.mode === 'move') {
        nextStart = shiftedDateByDays(
          finished.origStartDate,
          finished.deltaDays,
        );
        nextEnd = shiftedDateByDays(finished.origEndDate, finished.deltaDays);
        nextStartMinute = clampMinute(
          finished.origStartMinute + finished.deltaMinutes,
          0,
          1440 - 15,
        );
      } else if (finished.mode === 'axis-pull') {
        const candidate = shiftedDateByDays(
          finished.origEndDate,
          finished.deltaDays,
        );
        nextEnd =
          candidate >= finished.origStartDate
            ? candidate
            : finished.origStartDate;
        if (Math.abs(finished.deltaMinutes) >= 15) {
          nextDuration = Math.max(
            15,
            Math.min(
              1440 - finished.origStartMinute,
              finished.origDurationMinutes + finished.deltaMinutes,
            ),
          );
        }
      } else if (finished.mode === 'resize-start') {
        const candidate = shiftedDateByDays(
          finished.origStartDate,
          finished.deltaDays,
        );
        nextStart =
          candidate <= finished.origEndDate ? candidate : finished.origEndDate;
      } else if (finished.mode === 'resize-end') {
        const candidate = shiftedDateByDays(
          finished.origEndDate,
          finished.deltaDays,
        );
        nextEnd =
          candidate >= finished.origStartDate
            ? candidate
            : finished.origStartDate;
      } else if (finished.mode === 'resize-duration') {
        nextDuration = Math.max(
          15,
          Math.min(
            1440 - finished.origStartMinute,
            finished.origDurationMinutes + finished.deltaMinutes,
          ),
        );
      }

      const changed =
        nextStart !== finished.origStartDate ||
        nextEnd !== finished.origEndDate ||
        nextStartMinute !== finished.origStartMinute ||
        nextDuration !== finished.origDurationMinutes;

      if (changed) {
        void onUpdateSchedule(node.task, {
          scheduledDate: nextStart,
          dueDate: nextEnd,
          scheduledStartMinute: nextStartMinute,
          estimateMinutes: nextDuration,
          deltaDays: finished.mode === 'move' ? finished.deltaDays : 0,
          mode: finished.mode === 'move' ? 'move' : 'resize',
        });
      }
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
  }, [
    drag,
    dayWidth,
    hourHeight,
    nodeById,
    onUpdateSchedule,
    clearLongPressTimer,
  ]);

  // Drag-to-Connect wire pointer handlers
  useEffect(() => {
    if (!linkDrag) return;
    const onMove = (event: PointerEvent) => {
      const rect = canvasRef.current?.getBoundingClientRect();
      if (!rect) return;
      const px = event.clientX - rect.left;
      const py = event.clientY - rect.top;
      const el = document.elementFromPoint(event.clientX, event.clientY);
      const cardEl = el?.closest<HTMLElement>('[data-timeline-task-id]');
      const targetId = cardEl?.dataset.timelineTaskId ?? null;
      setLinkDrag((cur) =>
        cur
          ? {
              ...cur,
              pointerX: px,
              pointerY: py,
              hoverTargetId:
                targetId && targetId !== cur.fromTaskId ? targetId : null,
            }
          : null,
      );
    };
    const onUp = () => {
      const finished = linkDrag;
      setLinkDrag(null);
      suppressClickUntilRef.current = performance.now() + 260;
      if (
        finished.hoverTargetId &&
        finished.hoverTargetId !== finished.fromTaskId
      ) {
        void onLinkTasks(finished.fromTaskId, finished.hoverTargetId);
      }
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
  }, [linkDrag, onLinkTasks]);

  const startBarDrag = (
    event: ReactPointerEvent,
    node: PositionedNode,
    mode: DragState['mode'],
  ) => {
    if (event.button !== 0 || busyTaskIds.has(node.task.id)) return;
    event.stopPropagation();
    setSelectedWire(null);
    clearLongPressTimer();
    const taskId = node.task.id;
    setDrag({
      taskId,
      mode,
      originClientX: event.clientX,
      originClientY: event.clientY,
      origStartDate: node.slot.startDate,
      origEndDate: node.slot.endDate,
      origStartMinute: node.slot.startMinute,
      origDurationMinutes: node.slot.durationMinutes,
      deltaDays: 0,
      deltaMinutes: 0,
      moved: false,
      longPressed: mode === 'axis-pull',
    });

    // Long-press on card body (~220ms) pops out the precision Time-Axis Line for pulling!
    if (mode === 'move') {
      longPressTimerRef.current = window.setTimeout(() => {
        longPressTimerRef.current = null;
        setDrag((cur) => {
          if (!cur || cur.taskId !== taskId || cur.moved) return cur;
          return { ...cur, mode: 'axis-pull', longPressed: true };
        });
      }, 220);
    }
  };

  const startLinkDrag = (event: ReactPointerEvent, node: PositionedNode) => {
    if (event.button !== 0 || busyTaskIds.has(node.task.id)) return;
    event.stopPropagation();
    setSelectedWire(null);
    const fx = node.left + node.width;
    const fy = node.top + node.height / 2;
    setLinkDrag({
      fromTaskId: node.task.id,
      fromX: fx,
      fromY: fy,
      pointerX: fx + 12,
      pointerY: fy,
      hoverTargetId: null,
    });
  };

  const handleCanvasDoubleClick = (event: React.MouseEvent<HTMLDivElement>) => {
    if ((event.target as HTMLElement).closest('[data-timeline-task-id]')) {
      return;
    }
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect) return;
    const x = event.clientX - rect.left;
    const y = event.clientY - rect.top;
    const dayIdx = Math.max(
      0,
      Math.min(TOTAL_DAYS - 1, Math.floor(x / dayWidth)),
    );
    const clickedDay = days[dayIdx]?.key ?? today;
    const clickedHour = Math.max(0, Math.min(23, Math.floor(y / hourHeight)));
    const timeLabel = `${String(clickedHour).padStart(2, '0')}:00`;
    onQuickAdd({
      label: `${formatCalendarDay(clickedDay, false)} ${timeLabel}`,
      scheduledDate: clickedDay,
      dueDate: clickedDay,
      scheduledStartMinute: clickedHour * 60,
    });
  };

  const handleQuickAddSubtask = (
    event: React.MouseEvent,
    parent: LearningTask,
  ) => {
    event.stopPropagation();
    const existingCount = (childrenByTaskId.get(parent.id) ?? []).length;
    void onCreateSubtask(parent, `步骤 ${existingCount + 1}`);
  };

  const totalWidth = TOTAL_DAYS * dayWidth;
  const nowTop = (nowMinute / 60) * hourHeight;

  return (
    <div className="t-timeline">
      {/* Compact Timeline Toolbar */}
      <div className="t-tl-toolbar">
        <div className="t-tl-toolbar-left">
          <div className="t-tl-scale-group" role="group" aria-label="日期缩放">
            {(
              [
                ['compact', '月'],
                ['normal', '双周'],
                ['wide', '周'],
              ] as const
            ).map(([k, label]) => (
              <button
                key={k}
                type="button"
                className={`t-tl-scale-btn${scale === k ? ' is-active' : ''}`}
                onClick={() => setScale(k)}
              >
                {label}
              </button>
            ))}
          </div>

          <div
            className="t-tl-scale-group"
            role="group"
            aria-label="日内时间轴密度"
          >
            <button
              type="button"
              className={`t-tl-scale-btn${hourDensity === 'compact' ? ' is-active' : ''}`}
              onClick={() => setHourDensity('compact')}
            >
              紧凑24h
            </button>
            <button
              type="button"
              className={`t-tl-scale-btn${hourDensity === 'normal' ? ' is-active' : ''}`}
              onClick={() => setHourDensity('normal')}
            >
              标准24h
            </button>
          </div>

          <button
            type="button"
            className="t-tl-nav-btn"
            onClick={() => {
              setAnchorDate(today);
              requestAnimationFrame(() =>
                scrollToFocus(Math.max(0, Math.floor(nowMinute / 60) - 2)),
              );
            }}
          >
            定位此刻
          </button>

          <div className="t-tl-stepper" role="group" aria-label="切换周次">
            <button
              type="button"
              className="t-tl-step-btn"
              title="向前移动 14 天"
              aria-label="向前移动 14 天"
              onClick={() =>
                setAnchorDate((cur) => shiftedDateByDays(cur, -14))
              }
            >
              <svg
                width="13"
                height="13"
                viewBox="0 0 16 16"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.7"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M10 3.5 5.5 8 10 12.5" />
              </svg>
            </button>
            <button
              type="button"
              className="t-tl-step-btn"
              title="向后移动 14 天"
              aria-label="向后移动 14 天"
              onClick={() => setAnchorDate((cur) => shiftedDateByDays(cur, 14))}
            >
              <svg
                width="13"
                height="13"
                viewBox="0 0 16 16"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.7"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M6 3.5 10.5 8 6 12.5" />
              </svg>
            </button>
          </div>
        </div>

        <div className="t-tl-toolbar-right">
          <span className="t-tl-summary">
            主任务 <b>{rootTasks.length}</b> · 子任务 <b>{totalSubtaskCount}</b>{' '}
            · 已归档 <b>{archivedTasks.length}</b>
          </span>
          <span className="t-tl-tip">长按拉出时间轴 · 点击查看时间线</span>
        </div>
      </div>

      {/* Main 2D Scrollable Day × 00:00–24:00 Timeline */}
      <div
        className="t-tl-scroll"
        ref={scrollRef}
        onClick={() => {
          setSelectedWire(null);
          if (
            performance.now() >= suppressClickUntilRef.current &&
            selectedId
          ) {
            onSelectTask(null);
          }
        }}
      >
        <div
          className="t-tl-matrix"
          style={{ width: totalWidth + RULER_WIDTH }}
        >
          {/* Sticky Top Header (Corner + Dual-tier Month/Day) */}
          <div className="t-tl-header-shell">
            <div className="t-tl-corner" style={{ width: RULER_WIDTH }}>
              0–24h
            </div>
            <div className="t-tl-header" style={{ width: totalWidth }}>
              <div className="t-tl-months">
                {monthGroups.map((m) => (
                  <div
                    key={m.key}
                    className="t-tl-month-cell"
                    style={{ width: m.count * dayWidth }}
                  >
                    <span>{m.label}</span>
                  </div>
                ))}
              </div>
              <div className="t-tl-days">
                {days.map((d) => (
                  <div
                    key={d.key}
                    className={`t-tl-day-cell${d.isWeekend ? ' is-weekend' : ''}${d.isToday ? ' is-today' : ''}`}
                    style={{ width: dayWidth }}
                  >
                    <span className="t-tl-day-num">{d.dayNum}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* 2D Body: Left 00:00–24:00 Sticky Ruler + Right 2D Grid Canvas */}
          <div className="t-tl-body-shell" style={{ height: canvasHeight }}>
            {/* Left Sticky Vertical 00:00–24:00 Time Axis */}
            <div
              className="t-tl-time-ruler"
              style={{ width: RULER_WIDTH, height: canvasHeight }}
              aria-label="日内时间轴 0点至24点"
            >
              {HOURS.map((h) => (
                <div
                  key={h}
                  className="t-tl-hour-label"
                  style={{ top: h * hourHeight, height: hourHeight }}
                >
                  <span>{String(h).padStart(2, '0')}:00</span>
                </div>
              ))}
              <div
                className="t-tl-hour-end-label"
                style={{ top: canvasHeight - 14 }}
              >
                24:00
              </div>
              <div
                className="t-tl-now-badge"
                style={{ top: nowTop }}
                title="当前时刻"
              >
                {formatMinuteOfDay(nowMinute)}
              </div>
              {/* Active Task 0-24h Vertical Time Projection Bracket on Ruler */}
              {(() => {
                const activeAxisId =
                  drag && (drag.longPressed || drag.moved)
                    ? drag.taskId
                    : selectedId;
                const activeNode = activeAxisId
                  ? nodeById.get(activeAxisId)
                  : null;
                if (!activeNode) return null;
                const bracketTop =
                  (activeNode.slot.startMinute / 60) * hourHeight;
                const bracketHeight = Math.max(
                  12,
                  (activeNode.slot.durationMinutes / 60) * hourHeight,
                );
                return (
                  <div
                    className="t-tl-ruler-span"
                    style={{ top: bracketTop, height: bracketHeight }}
                    aria-hidden="true"
                  />
                );
              })()}
            </div>

            {/* Right 2D Day × Hour Interactive Canvas */}
            <div
              ref={canvasRef}
              className="t-tl-canvas"
              style={{ width: totalWidth, height: canvasHeight }}
              onDoubleClick={handleCanvasDoubleClick}
            >
              {/* Vertical Day Columns & Weekend Shading */}
              <div className="t-tl-bg-cols" aria-hidden="true">
                {days.map((d) => (
                  <div
                    key={d.key}
                    className={`t-tl-bg-col${d.isWeekend ? ' is-weekend' : ''}${d.isToday ? ' is-today' : ''}`}
                    style={{ width: dayWidth }}
                  />
                ))}
              </div>

              {/* Horizontal 00:00–24:00 Hour & Half-hour Gridlines */}
              <div className="t-tl-bg-hours" aria-hidden="true">
                {HOURS.map((h) => (
                  <div
                    key={h}
                    className="t-tl-hour-row"
                    style={{ top: h * hourHeight, height: hourHeight }}
                  />
                ))}
              </div>

              {/* Vertical Today Reference Line */}
              {todayIndex >= 0 && (
                <div
                  className="t-tl-today-line"
                  style={{ left: todayIndex * dayWidth + dayWidth / 2 }}
                  aria-hidden="true"
                />
              )}

              {/* Live Current-Time Horizontal Indicator Across Today */}
              {todayIndex >= 0 && (
                <div
                  className="t-tl-now-line"
                  style={{
                    top: nowTop,
                    left: todayIndex * dayWidth,
                    width: dayWidth,
                  }}
                  aria-hidden="true"
                />
              )}

              {/* SVG Layer: Parent->Subtask Wires + Dependency Arrows + Live Link Wire */}
              <svg
                className="t-tl-wires"
                width={totalWidth}
                height={canvasHeight}
              >
                <defs>
                  <marker
                    id="t-tl-arrow"
                    viewBox="0 0 8 8"
                    refX="6.5"
                    refY="4"
                    markerWidth="6"
                    markerHeight="6"
                    orient="auto"
                  >
                    <path
                      d="M 1 1 L 7 4 L 1 7"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.4"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </marker>
                </defs>

                {/* Structural Parent -> Subtask Connections */}
                {parentWires.map((w) => (
                  <g
                    key={w.id}
                    className={`t-tl-wire-parent-group${w.highlighted ? ' is-highlighted' : ''}`}
                  >
                    <path d={w.path} className="t-tl-wire-parent" />
                    <circle
                      cx={w.sx}
                      cy={w.sy}
                      r={2.5}
                      className="t-tl-wire-dot"
                    />
                    <circle
                      cx={w.ex}
                      cy={w.ey}
                      r={2.5}
                      className="t-tl-wire-dot"
                    />
                  </g>
                ))}

                {/* Prerequisite / Custom Linked Wires */}
                {dependencyWires.map((w) => (
                  <g
                    key={w.id}
                    className={`t-tl-wire-dep-group${w.highlighted ? ' is-highlighted' : ''}`}
                  >
                    <path
                      d={w.path}
                      className="t-tl-wire-hit"
                      onClick={(event) => {
                        event.stopPropagation();
                        setSelectedWire({
                          fromId: w.fromId,
                          toId: w.toId,
                          x: w.midX,
                          y: w.midY,
                        });
                      }}
                    />
                    <path
                      d={w.path}
                      className="t-tl-wire-dep"
                      markerEnd="url(#t-tl-arrow)"
                    />
                  </g>
                ))}

                {/* Live Rubber-Band Wire While Dragging From Port */}
                {linkDrag && (
                  <path
                    className="t-tl-wire-live"
                    d={`M ${linkDrag.fromX} ${linkDrag.fromY} C ${linkDrag.fromX + 44} ${linkDrag.fromY}, ${linkDrag.pointerX - 44} ${linkDrag.pointerY}, ${linkDrag.pointerX} ${linkDrag.pointerY}`}
                  />
                )}
              </svg>

              {/* Floating Disconnect Pill When Clicking a Dependency Wire */}
              {selectedWire && (
                <div
                  className="t-tl-wire-popover"
                  style={{ left: selectedWire.x, top: selectedWire.y }}
                  onClick={(e) => e.stopPropagation()}
                >
                  <button
                    type="button"
                    className="t-tl-wire-unlink-btn"
                    onClick={() => {
                      const target = selectedWire;
                      setSelectedWire(null);
                      void onUnlinkTasks(target.fromId, target.toId);
                    }}
                  >
                    断开连线 ×
                  </button>
                </div>
              )}

              {/* Empty Hint */}
              {nodes.length === 0 && (
                <div className="t-tl-empty-overlay">
                  <p>
                    双击画布任意日期与时段，或点击右下角「新建任务」添加长线
                  </p>
                </div>
              )}

              {/* 2D Parent Task Blocks & Linkable Subtask Component Cards */}
              {nodes.map((node) => {
                const { task, slot, isSubtask, tone, progress, subtasks } =
                  node;
                const isSelected = selectedId === task.id;
                const isBusy = busyTaskIds.has(task.id);
                const isDraggingThis = drag?.taskId === task.id && drag.moved;
                const isLinkTarget = linkDrag?.hoverTargetId === task.id;
                const timeRangeStr = formatIntradayRange(
                  slot.startMinute,
                  slot.durationMinutes,
                );
                const spanText =
                  slot.spanDays > 1 ? `${slot.spanDays}天` : '当日';
                const uniqueKinds = Array.from(
                  new Set(task.resources.map((r) => r.kind)),
                );
                const subDone = subtasks.filter(
                  (s) => s.status === 'done',
                ).length;

                if (isSubtask) {
                  const showTimeAxis =
                    isSelected ||
                    (drag?.taskId === task.id &&
                      (drag.longPressed || drag.moved));
                  return (
                    <div
                      key={task.id}
                      data-timeline-task-id={task.id}
                      className={`t-tl-subcard is-tone-${tone}${isSelected ? ' is-selected' : ''}${task.status === 'done' ? ' is-done' : ''}${isDraggingThis ? ' is-dragging' : ''}${drag?.taskId === task.id && drag.longPressed ? ' is-axis-pulling' : ''}${isLinkTarget ? ' is-link-target' : ''}`}
                      style={{
                        left: node.left,
                        top: node.top,
                        width: node.width,
                        height: node.height,
                      }}
                      title={`子任务：${task.title}\n跨度：${formatCalendarDay(slot.startDate, false)} → ${formatCalendarDay(slot.endDate, false)} (${spanText})\n时段：${timeRangeStr ?? ''}\n提示：点击显示时间轴线，长按可拉出并调整时间跨度`}
                      onMouseEnter={() => setHoveredTaskId(task.id)}
                      onMouseLeave={() =>
                        setHoveredTaskId((cur) =>
                          cur === task.id ? null : cur,
                        )
                      }
                      onPointerDown={(e) => startBarDrag(e, node, 'move')}
                      onClick={(e) => {
                        e.stopPropagation();
                        if (performance.now() < suppressClickUntilRef.current)
                          return;
                        onSelectTask(task.id);
                      }}
                    >
                      <div className="t-tl-subcard-inner">
                        <button
                          type="button"
                          className={`t-tl-sub-check${task.status === 'done' ? ' is-checked' : ''}`}
                          aria-label={
                            task.status === 'done'
                              ? `重新打开子任务 ${task.title}`
                              : `完成子任务 ${task.title}`
                          }
                          disabled={isBusy}
                          onPointerDown={(e) => e.stopPropagation()}
                          onClick={(e) => {
                            e.stopPropagation();
                            onToggleCompletion(task);
                          }}
                        >
                          {task.status === 'done' ? (
                            <IconCheck size={9} />
                          ) : null}
                        </button>

                        <span className="t-tl-sub-title">{task.title}</span>

                        {subtasks.length > 0 && (
                          <span className="t-tl-sub-count">
                            {subDone}/{subtasks.length}
                          </span>
                        )}

                        {uniqueKinds.length > 0 && (
                          <span className="t-tl-bar-links">
                            {uniqueKinds.slice(0, 2).map((k) => (
                              <span
                                key={k}
                                className="t-tl-link-pill"
                                title={TASK_RESOURCE_LABELS[k]}
                              >
                                {RESOURCE_GLYPH[k]}
                              </span>
                            ))}
                          </span>
                        )}

                        <button
                          type="button"
                          className="t-tl-add-child-btn"
                          title="添加子任务"
                          aria-label={`为 ${task.title} 添加子任务`}
                          disabled={isBusy}
                          onPointerDown={(e) => e.stopPropagation()}
                          onClick={(e) => handleQuickAddSubtask(e, task)}
                        >
                          <IconPlus size={11} />
                        </button>
                      </div>

                      <span
                        className="t-tl-handle-bottom"
                        title="上下拖动调整时长"
                        onPointerDown={(e) =>
                          startBarDrag(e, node, 'resize-duration')
                        }
                      />

                      {/* Link port for dragging dependency wires */}
                      <button
                        type="button"
                        className="t-tl-port"
                        title="按住拖拽连接到其他任务或子任务"
                        aria-label={`从子任务 ${task.title} 拖出连线`}
                        onPointerDown={(e) => startLinkDrag(e, node)}
                        onClick={(e) => e.stopPropagation()}
                      />

                      {showTimeAxis && (
                        <div
                          className={`t-tl-span-axis${drag?.taskId === task.id && drag.longPressed ? ' is-pulling' : ''}`}
                          style={{
                            left: node.spanLeft - node.left,
                            width: node.spanWidth,
                          }}
                          onPointerDown={(e) => e.stopPropagation()}
                          onClick={(e) => e.stopPropagation()}
                        >
                          <button
                            type="button"
                            className="t-tl-axis-knob is-start"
                            title="拖动调整开始日期"
                            aria-label="拖动调整开始日期"
                            onPointerDown={(e) =>
                              startBarDrag(e, node, 'resize-start')
                            }
                          />
                          <span className="t-tl-axis-line" aria-hidden="true" />
                          <span className="t-tl-axis-label">
                            {formatCalendarDay(slot.startDate, false)}
                            {slot.spanDays > 1
                              ? `–${formatCalendarDay(slot.endDate, false)}`
                              : ''}{' '}
                            · {spanText}
                            {timeRangeStr ? ` · ${timeRangeStr}` : ''}
                          </span>
                          <button
                            type="button"
                            className="t-tl-axis-knob is-end"
                            title="拖动调整截止日期"
                            aria-label="拖动调整截止日期"
                            onPointerDown={(e) =>
                              startBarDrag(e, node, 'resize-end')
                            }
                          />
                        </div>
                      )}
                    </div>
                  );
                }

                // Parent Task Block
                const planTitle = task.planId
                  ? planNameById.get(task.planId)
                  : null;
                const showParentAxis =
                  isSelected ||
                  (drag?.taskId === task.id &&
                    (drag.longPressed || drag.moved));
                return (
                  <div
                    key={task.id}
                    data-timeline-task-id={task.id}
                    className={`t-tl-bar is-tone-${tone}${isSelected ? ' is-selected' : ''}${isDraggingThis ? ' is-dragging' : ''}${drag?.taskId === task.id && drag.longPressed ? ' is-axis-pulling' : ''}${slot.unscheduledDate ? ' is-unscheduled' : ''}${isLinkTarget ? ' is-link-target' : ''}`}
                    style={{
                      left: node.left,
                      top: node.top,
                      width: node.width,
                      height: node.height,
                    }}
                    title={`${task.title}${planTitle ? ` · ${planTitle}` : ''}\n跨度：${formatCalendarDay(slot.startDate, false)} → ${formatCalendarDay(slot.endDate, false)} (${spanText})\n时段：${timeRangeStr ?? ''}\n子任务：${subDone}/${subtasks.length}\n提示：点击显示时间轴线，长按可拉出并调整时间跨度`}
                    onMouseEnter={() => setHoveredTaskId(task.id)}
                    onMouseLeave={() =>
                      setHoveredTaskId((cur) => (cur === task.id ? null : cur))
                    }
                    onPointerDown={(e) => startBarDrag(e, node, 'move')}
                    onClick={(e) => {
                      e.stopPropagation();
                      if (performance.now() < suppressClickUntilRef.current)
                        return;
                      onSelectTask(task.id);
                    }}
                  >
                    <span
                      className="t-tl-bar-fill"
                      style={{
                        width: `${Math.round(progress.ratio * 100)}%`,
                      }}
                      aria-hidden="true"
                    />

                    <div className="t-tl-bar-inner">
                      <button
                        type="button"
                        className={`t-tl-bar-badge${task.status === 'done' ? ' is-checked' : ''}`}
                        title="点击完成并归档下去"
                        aria-label={`完成并归档 ${task.title}`}
                        disabled={isBusy}
                        onPointerDown={(e) => e.stopPropagation()}
                        onClick={(e) => {
                          e.stopPropagation();
                          void onCompleteAndArchive(task);
                        }}
                      >
                        <span className="t-tl-badge-check" aria-hidden="true">
                          <IconCheck size={10} />
                        </span>
                      </button>

                      <div className="t-tl-bar-main">
                        <span className="t-tl-bar-title">{task.title}</span>
                        <span className="t-tl-bar-subinfo">
                          {timeRangeStr && <span>{timeRangeStr}</span>}
                          {subtasks.length > 0 && (
                            <span className="t-tl-sub-count">
                              {subDone}/{subtasks.length}
                            </span>
                          )}
                        </span>
                      </div>

                      {uniqueKinds.length > 0 && (
                        <span className="t-tl-bar-links">
                          {uniqueKinds.slice(0, 3).map((k) => (
                            <span
                              key={k}
                              className="t-tl-link-pill"
                              title={TASK_RESOURCE_LABELS[k]}
                            >
                              {RESOURCE_GLYPH[k]}
                            </span>
                          ))}
                        </span>
                      )}

                      <button
                        type="button"
                        className="t-tl-add-child-btn"
                        title="添加子任务"
                        aria-label={`为 ${task.title} 添加子任务`}
                        disabled={isBusy}
                        onPointerDown={(e) => e.stopPropagation()}
                        onClick={(e) => handleQuickAddSubtask(e, task)}
                      >
                        <IconPlus size={11} />
                      </button>
                    </div>

                    {/* Bottom Intraday Duration Resize Handle */}
                    <span
                      className="t-tl-handle-bottom"
                      title="上下拖动调整时长"
                      onPointerDown={(e) =>
                        startBarDrag(e, node, 'resize-duration')
                      }
                    />
                    {/* Right-Edge Drag-to-Connect Link Port */}
                    <button
                      type="button"
                      className="t-tl-port"
                      title="按住拖拽连接到其他任务或子任务"
                      aria-label={`从 ${task.title} 拖出连线`}
                      onPointerDown={(e) => startLinkDrag(e, node)}
                      onClick={(e) => e.stopPropagation()}
                    />

                    {showParentAxis && (
                      <div
                        className={`t-tl-span-axis${drag?.taskId === task.id && drag.longPressed ? ' is-pulling' : ''}`}
                        style={{
                          left: node.spanLeft - node.left,
                          width: node.spanWidth,
                        }}
                        onPointerDown={(e) => e.stopPropagation()}
                        onClick={(e) => e.stopPropagation()}
                      >
                        <button
                          type="button"
                          className="t-tl-axis-knob is-start"
                          title="拖动调整开始日期"
                          aria-label="拖动调整开始日期"
                          onPointerDown={(e) =>
                            startBarDrag(e, node, 'resize-start')
                          }
                        />
                        <span className="t-tl-axis-line" aria-hidden="true" />
                        <span className="t-tl-axis-label">
                          {formatCalendarDay(slot.startDate, false)}
                          {slot.spanDays > 1
                            ? `–${formatCalendarDay(slot.endDate, false)}`
                            : ''}{' '}
                          · {spanText}
                          {timeRangeStr ? ` · ${timeRangeStr}` : ''} (
                          {formatMinutesCompact(slot.durationMinutes)})
                        </span>
                        <button
                          type="button"
                          className="t-tl-axis-knob is-end"
                          title="拖动调整截止日期"
                          aria-label="拖动调整截止日期"
                          onPointerDown={(e) =>
                            startBarDrag(e, node, 'resize-end')
                          }
                        />
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>

      {/* Collapsible Bottom Archived Tray */}
      <section className="t-tl-archive" aria-label="已归档任务">
        <button
          type="button"
          className="t-tl-archive-toggle"
          aria-expanded={archiveOpen}
          onClick={() => setArchiveOpen((v) => !v)}
        >
          <span className="t-tl-archive-caret">{archiveOpen ? '▾' : '▸'}</span>
          <span>已归档任务</span>
          <span className="t-tl-archive-count">{archivedTasks.length}</span>
          <span className="t-tl-archive-hint">
            完成后的任务长线会自动归档收拢于此，点击可回看组合线图与反链
          </span>
        </button>

        {archiveOpen && (
          <div className="t-tl-archive-list">
            {archivedTasks.length === 0 ? (
              <div className="t-tl-archive-empty">暂无已归档任务</div>
            ) : (
              archivedTasks.map((item) => {
                const isSelected = selectedId === item.id;
                const kinds = Array.from(
                  new Set(item.resources.map((r) => r.kind)),
                );
                return (
                  <div
                    key={item.id}
                    className={`t-tl-archive-row${isSelected ? ' is-selected' : ''}`}
                    onClick={() => onSelectTask(item.id)}
                  >
                    <span className="t-tl-archive-check" aria-hidden="true">
                      ✓
                    </span>
                    <span className="t-tl-archive-title">{item.title}</span>
                    {kinds.length > 0 && (
                      <span className="t-tl-bar-links">
                        {kinds.map((k) => (
                          <span key={k} className="t-tl-link-pill">
                            {RESOURCE_GLYPH[k]}
                          </span>
                        ))}
                      </span>
                    )}
                    <span className="t-tl-archive-date">
                      {item.dueDate
                        ? formatCalendarDay(item.dueDate, false)
                        : '已归档'}
                    </span>
                    <button
                      type="button"
                      className="t-btn-ghost"
                      style={{ height: 24, fontSize: 11.5 }}
                      disabled={busyTaskIds.has(item.id)}
                      onClick={(e) => {
                        e.stopPropagation();
                        void onRestoreTask(item);
                      }}
                    >
                      恢复
                    </button>
                  </div>
                );
              })
            )}
          </div>
        )}
      </section>
    </div>
  );
}

function applyDragPreview(
  slot: ResolvedTimelineSlot,
  drag: DragState | null,
  taskId: string,
): ResolvedTimelineSlot {
  if (!drag || drag.taskId !== taskId || !drag.moved) return slot;
  if (drag.mode === 'move') {
    const startDate = shiftedDateByDays(drag.origStartDate, drag.deltaDays);
    const endDate = shiftedDateByDays(drag.origEndDate, drag.deltaDays);
    const startMinute = clampMinute(
      drag.origStartMinute + drag.deltaMinutes,
      0,
      1440 - 15,
    );
    return {
      ...slot,
      startDate,
      endDate,
      spanDays: Math.max(1, diffDateDays(startDate, endDate) + 1),
      startMinute,
      isExplicitTime: true,
    };
  }
  if (drag.mode === 'axis-pull') {
    const candidate = shiftedDateByDays(drag.origEndDate, drag.deltaDays);
    const endDate =
      candidate >= drag.origStartDate ? candidate : drag.origStartDate;
    const durationMinutes =
      Math.abs(drag.deltaMinutes) >= 15
        ? Math.max(
            15,
            Math.min(
              1440 - drag.origStartMinute,
              drag.origDurationMinutes + drag.deltaMinutes,
            ),
          )
        : slot.durationMinutes;
    return {
      ...slot,
      endDate,
      spanDays: Math.max(1, diffDateDays(slot.startDate, endDate) + 1),
      durationMinutes,
    };
  }
  if (drag.mode === 'resize-start') {
    const candidate = shiftedDateByDays(drag.origStartDate, drag.deltaDays);
    const startDate =
      candidate <= drag.origEndDate ? candidate : drag.origEndDate;
    return {
      ...slot,
      startDate,
      spanDays: Math.max(1, diffDateDays(startDate, slot.endDate) + 1),
    };
  }
  if (drag.mode === 'resize-end') {
    const candidate = shiftedDateByDays(drag.origEndDate, drag.deltaDays);
    const endDate =
      candidate >= drag.origStartDate ? candidate : drag.origStartDate;
    return {
      ...slot,
      endDate,
      spanDays: Math.max(1, diffDateDays(slot.startDate, endDate) + 1),
    };
  }
  if (drag.mode === 'resize-duration') {
    const durationMinutes = Math.max(
      15,
      Math.min(
        1440 - drag.origStartMinute,
        drag.origDurationMinutes + drag.deltaMinutes,
      ),
    );
    return {
      ...slot,
      durationMinutes,
    };
  }
  return slot;
}
