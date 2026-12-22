import { parseDateKey, shiftedDateByDays } from './calendar-model';
import { formatMinuteOfDay } from './task-short-syntax';
import type { LearningTask } from './types';

export interface ResolvedTimelineSlot {
  startDate: string;
  endDate: string;
  spanDays: number;
  startMinute: number;
  durationMinutes: number;
  isExplicitTime: boolean;
  unscheduledDate: boolean;
}

export function dateKeyToDayNum(dateKey: string): number {
  const parsed = parseDateKey(dateKey);
  if (!parsed) return 0;
  return Math.floor(
    Date.UTC(parsed.year, parsed.month - 1, parsed.day) / 86_400_000,
  );
}

export function diffDateDays(fromKey: string, toKey: string): number {
  return dateKeyToDayNum(toKey) - dateKeyToDayNum(fromKey);
}

/** Inclusive number of days spanned between scheduledDate and dueDate. */
export function computeDateSpanDays(
  scheduledDate?: string | null,
  dueDate?: string | null,
): number | null {
  const hasStart = Boolean(scheduledDate && parseDateKey(scheduledDate));
  const hasEnd = Boolean(dueDate && parseDateKey(dueDate));
  if (!hasStart && !hasEnd) return null;
  if (hasStart && hasEnd) {
    return Math.abs(diffDateDays(scheduledDate!, dueDate!)) + 1;
  }
  return 1;
}

export function clampMinute(minute: number, min = 0, max = 1425): number {
  return Math.max(min, Math.min(max, Math.round(minute)));
}

export function snapMinute(minute: number, step = 15): number {
  return Math.round(minute / step) * step;
}

export function formatIntradayRange(
  startMinute: number | null | undefined,
  durationMinutes?: number | null,
): string | null {
  if (startMinute == null || !Number.isFinite(startMinute)) return null;
  const start = clampMinute(startMinute, 0, 1439);
  const dur = Math.max(15, Math.min(1440 - start, durationMinutes ?? 60));
  const end = Math.min(1440, start + dur);
  const endStr = end >= 1440 ? '24:00' : formatMinuteOfDay(end);
  return `${formatMinuteOfDay(start)}–${endStr}`;
}

export function parseTimeInputToMinute(value: string): number | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const match = /^(\d{1,2}):(\d{2})$/.exec(trimmed);
  if (!match) return null;
  const h = Number(match[1]);
  const m = Number(match[2]);
  if (
    !Number.isInteger(h) ||
    !Number.isInteger(m) ||
    h < 0 ||
    h > 23 ||
    m < 0 ||
    m > 59
  ) {
    return null;
  }
  return h * 60 + m;
}

export function resolveDateBounds(
  task: Pick<LearningTask, 'scheduledDate' | 'dueDate' | 'estimateMinutes'>,
  today: string,
  parentBounds?: { startDate: string; endDate: string } | null,
): { startDate: string; endDate: string; unscheduledDate: boolean } {
  const hasStart = Boolean(
    task.scheduledDate && parseDateKey(task.scheduledDate),
  );
  const hasEnd = Boolean(task.dueDate && parseDateKey(task.dueDate));
  if (hasStart && hasEnd) {
    const s = task.scheduledDate!;
    const e = task.dueDate!;
    return s <= e
      ? { startDate: s, endDate: e, unscheduledDate: false }
      : { startDate: e, endDate: s, unscheduledDate: false };
  }
  if (hasStart) {
    const s = task.scheduledDate!;
    if (
      parentBounds &&
      s >= parentBounds.startDate &&
      s <= parentBounds.endDate
    ) {
      return { startDate: s, endDate: s, unscheduledDate: false };
    }
    const spanDays = Math.max(
      1,
      Math.min(4, Math.ceil((task.estimateMinutes ?? 60) / 180)),
    );
    return {
      startDate: s,
      endDate: shiftedDateByDays(s, spanDays - 1),
      unscheduledDate: false,
    };
  }
  if (hasEnd) {
    const e = task.dueDate!;
    if (
      parentBounds &&
      e >= parentBounds.startDate &&
      e <= parentBounds.endDate
    ) {
      return { startDate: e, endDate: e, unscheduledDate: false };
    }
    const spanDays = Math.max(
      1,
      Math.min(4, Math.ceil((task.estimateMinutes ?? 60) / 180)),
    );
    return {
      startDate: shiftedDateByDays(e, -(spanDays - 1)),
      endDate: e,
      unscheduledDate: false,
    };
  }
  if (parentBounds) {
    return {
      startDate: parentBounds.startDate,
      endDate: parentBounds.startDate,
      unscheduledDate: false,
    };
  }
  return {
    startDate: today,
    endDate: shiftedDateByDays(today, 1),
    unscheduledDate: true,
  };
}

/**
 * Resolves a task or subtask into a 2D (Day × 00:00–24:00) timeline rectangle.
 */
export function resolveTimelineSlot(
  task: Pick<
    LearningTask,
    | 'scheduledDate'
    | 'dueDate'
    | 'scheduledStartMinute'
    | 'estimateMinutes'
    | 'parentId'
  >,
  today: string,
  options: {
    parentSlot?: ResolvedTimelineSlot | null;
    siblingIndex?: number;
    fallbackRootIndex?: number;
  } = {},
): ResolvedTimelineSlot {
  const {
    parentSlot = null,
    siblingIndex = 0,
    fallbackRootIndex = 0,
  } = options;
  const isSubtask = Boolean(task.parentId);
  const bounds = resolveDateBounds(
    task,
    today,
    parentSlot
      ? { startDate: parentSlot.startDate, endDate: parentSlot.endDate }
      : null,
  );
  const spanDays = Math.max(
    1,
    diffDateDays(bounds.startDate, bounds.endDate) + 1,
  );
  const durationMinutes = Math.max(
    15,
    Math.min(720, task.estimateMinutes ?? (isSubtask ? 45 : 60)),
  );
  const isExplicitTime =
    task.scheduledStartMinute != null &&
    Number.isFinite(task.scheduledStartMinute);

  let startMinute: number;
  if (isExplicitTime) {
    startMinute = clampMinute(task.scheduledStartMinute!, 0, 1440 - 15);
  } else if (isSubtask && parentSlot) {
    const base =
      parentSlot.startMinute + Math.max(60, parentSlot.durationMinutes) + 30;
    startMinute = clampMinute(
      base + siblingIndex * 75,
      60,
      1440 - durationMinutes,
    );
  } else {
    // Stagger unassigned root tasks cleanly during daytime (08:30 onwards)
    startMinute = clampMinute(
      510 + (fallbackRootIndex % 7) * 90,
      60,
      1440 - durationMinutes,
    );
  }

  return {
    startDate: bounds.startDate,
    endDate: bounds.endDate,
    spanDays,
    startMinute,
    durationMinutes,
    isExplicitTime,
    unscheduledDate: bounds.unscheduledDate,
  };
}

/**
 * When a subtask moves outside its parent's [scheduledDate, dueDate] span,
 * returns the expanded date bounds for the parent so parent & child constraints stay synced.
 */
export function computeParentExpansionPatch(
  parent: Pick<LearningTask, 'scheduledDate' | 'dueDate'>,
  subStartDate: string,
  subEndDate: string,
): { scheduledDate: string; dueDate: string } | null {
  const curStart =
    parent.scheduledDate && parseDateKey(parent.scheduledDate)
      ? parent.scheduledDate
      : null;
  const curEnd =
    parent.dueDate && parseDateKey(parent.dueDate) ? parent.dueDate : null;

  const nextStart =
    !curStart || subStartDate < curStart ? subStartDate : curStart;
  const nextEnd = !curEnd || subEndDate > curEnd ? subEndDate : curEnd;

  if (nextStart === curStart && nextEnd === curEnd) {
    return null;
  }
  return { scheduledDate: nextStart, dueDate: nextEnd };
}

/**
 * When a parent task shifts or resizes its date range, computes child subtask
 * date updates so every subtask stays synchronized with its parent's time bounds.
 */
export function computeSyncedSubtaskDates(
  subtasks: ReadonlyArray<
    Pick<LearningTask, 'id' | 'scheduledDate' | 'dueDate' | 'archivedAt'>
  >,
  parentNextStart: string,
  parentNextEnd: string,
  deltaDays: number,
  mode: 'move' | 'resize',
): Array<{ id: string; scheduledDate: string; dueDate: string }> {
  const patches: Array<{ id: string; scheduledDate: string; dueDate: string }> =
    [];
  for (const sub of subtasks) {
    if (sub.archivedAt) continue;
    const hasStart = Boolean(
      sub.scheduledDate && parseDateKey(sub.scheduledDate),
    );
    const hasEnd = Boolean(sub.dueDate && parseDateKey(sub.dueDate));
    if (!hasStart && !hasEnd) continue;

    let s = hasStart ? sub.scheduledDate! : sub.dueDate!;
    let e = hasEnd ? sub.dueDate! : sub.scheduledDate!;
    if (s > e) [s, e] = [e, s];

    if (mode === 'move' && deltaDays !== 0) {
      const nextS = shiftedDateByDays(s, deltaDays);
      const nextE = shiftedDateByDays(e, deltaDays);
      if (nextS !== sub.scheduledDate || nextE !== sub.dueDate) {
        patches.push({ id: sub.id, scheduledDate: nextS, dueDate: nextE });
      }
      continue;
    }

    if (mode === 'resize') {
      const clampedS =
        s < parentNextStart
          ? parentNextStart
          : s > parentNextEnd
            ? parentNextEnd
            : s;
      const clampedE =
        e > parentNextEnd ? parentNextEnd : e < clampedS ? clampedS : e;
      if (clampedS !== sub.scheduledDate || clampedE !== sub.dueDate) {
        patches.push({
          id: sub.id,
          scheduledDate: clampedS,
          dueDate: clampedE,
        });
      }
    }
  }
  return patches;
}

/** Checks whether adding `fromId` as a prerequisite of `toId` would create a cycle. */
export function wouldCreateDependencyCycle(
  fromId: string,
  toId: string,
  byId: ReadonlyMap<string, Pick<LearningTask, 'id' | 'prerequisiteIds'>>,
): boolean {
  if (fromId === toId) return true;
  const visited = new Set<string>();
  const stack = [fromId];
  while (stack.length > 0) {
    const cur = stack.pop()!;
    if (cur === toId) return true;
    if (visited.has(cur)) continue;
    visited.add(cur);
    const node = byId.get(cur);
    if (!node) continue;
    for (const prereq of node.prerequisiteIds) {
      if (!visited.has(prereq)) stack.push(prereq);
    }
  }
  return false;
}
