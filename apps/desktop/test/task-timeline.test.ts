import { afterEach, describe, expect, it, vi } from 'vitest';
import type { LearningTask, TaskResource } from '../src/tasks/types';
import { readTaskView, writeTaskView } from '../src/tasks/task-list-model';
import {
  computeDateSpanDays,
  computeParentExpansionPatch,
  computeSyncedSubtaskDates,
  formatIntradayRange,
  parseTimeInputToMinute,
  resolveTimelineSlot,
  wouldCreateDependencyCycle,
} from '../src/tasks/timeline-sync';
import {
  computeCompositeTaskProgress,
  isResourceStepComplete,
} from '../src/tasks/views/TaskTimelineView';

function makeTask(overrides: Partial<LearningTask> = {}): LearningTask {
  return {
    id: 'task-1',
    planId: null,
    parentId: null,
    title: '实现完整任务时间线',
    note: null,
    status: 'doing',
    priority: 2,
    dueDate: '2026-12-23',
    position: 0,
    optional: false,
    resources: [],
    prerequisiteIds: [],
    tagIds: [],
    estimateMinutes: 120,
    timeSpentSeconds: 0,
    scheduledDate: '2026-12-20',
    scheduledStartMinute: 540,
    isUrgent: false,
    isImportant: false,
    recurrenceRule: null,
    externalRefJson: null,
    originKey: null,
    revision: 1,
    createdAt: 1797852000,
    updatedAt: 1797852000,
    completedAt: null,
    archivedAt: null,
    sourceKey: null,
    sourcePresent: false,
    ...overrides,
  };
}

function makeResource(overrides: Partial<TaskResource> = {}): TaskResource {
  return {
    kind: 'ebook',
    resourceId: 'book-1',
    title: '深入理解计算机系统',
    ...overrides,
  };
}

describe('TaskTimelineView composite progress helpers', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('persists and restores timeline view mode via writeTaskView/readTaskView', () => {
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => {
        store.set(key, value);
      },
      removeItem: (key: string) => {
        store.delete(key);
      },
      clear: () => {
        store.clear();
      },
      key: () => null,
      length: 0,
    });

    writeTaskView('timeline');
    expect(readTaskView()).toBe('timeline');
  });

  it('marks manual backlink resource complete when manualValue >= 1 without targetUnit', () => {
    const doneRes = makeResource({ manualValue: 1 });
    const pendingRes = makeResource({ manualValue: 0 });
    expect(isResourceStepComplete(doneRes, null, {})).toBe(true);
    expect(isResourceStepComplete(pendingRes, null, {})).toBe(false);
  });

  it('marks video backlink complete when watch state is finished', () => {
    const biliRes = makeResource({
      kind: 'youtube',
      resourceId: 'bili:BV1CQALzCEzA',
      title: 'B站线性代数',
    });
    expect(
      isResourceStepComplete(biliRes, null, {
        'bili:BV1CQALzCEzA': {
          progressSeconds: 249,
          durationSeconds: 249,
          finished: true,
          resumeSeconds: 0,
        },
      }),
    ).toBe(true);
    expect(isResourceStepComplete(biliRes, null, {})).toBe(false);
  });

  it('aggregates cross-workspace backlinks and subtasks into composite progress', () => {
    const task = makeTask({
      resources: [
        makeResource({ kind: 'ebook', resourceId: 'r1', manualValue: 1 }),
        makeResource({
          kind: 'youtube',
          resourceId: 'bili:BV123',
          manualValue: 0,
        }),
        makeResource({ kind: 'codelab', resourceId: 'r3', manualValue: 1 }),
      ],
    });
    const subtasks = [
      makeTask({ id: 'sub-1', parentId: 'task-1', status: 'done' }),
      makeTask({ id: 'sub-2', parentId: 'task-1', status: 'todo' }),
    ];

    const progress = computeCompositeTaskProgress(task, subtasks, null, {});
    expect(progress.done).toBe(3);
    expect(progress.total).toBe(5);
    expect(progress.ratio).toBeCloseTo(0.6);
  });

  it('returns ratio 1 for completed tasks and fallback ratio for doing/todo tasks without children', () => {
    const doneTask = makeTask({ status: 'done' });
    expect(computeCompositeTaskProgress(doneTask, [], null, {}).ratio).toBe(1);

    const doingTask = makeTask({ status: 'doing' });
    expect(computeCompositeTaskProgress(doingTask, [], null, {}).ratio).toBe(
      0.35,
    );

    const todoTask = makeTask({ status: 'todo' });
    expect(computeCompositeTaskProgress(todoTask, [], null, {}).ratio).toBe(0);
  });
});

describe('2D 0-24h timeline & parent-child constraint sync helpers', () => {
  it('computes inclusive multi-day span and formats intraday 00:00-24:00 ranges', () => {
    expect(computeDateSpanDays('2026-12-20', '2026-12-23')).toBe(4);
    expect(computeDateSpanDays('2026-12-21', '2026-12-21')).toBe(1);
    expect(computeDateSpanDays(null, null)).toBeNull();
    expect(formatIntradayRange(540, 90)).toBe('09:00–10:30');
    expect(formatIntradayRange(1380, 60)).toBe('23:00–24:00');
    expect(parseTimeInputToMinute('09:30')).toBe(570);
    expect(parseTimeInputToMinute('25:00')).toBeNull();
  });

  it('positions unscheduled subtasks below parent on the 0-24h axis and within parent dates', () => {
    const parent = makeTask({
      scheduledDate: '2026-12-20',
      dueDate: '2026-12-23',
      scheduledStartMinute: 540,
      estimateMinutes: 60,
    });
    const parentSlot = resolveTimelineSlot(parent, '2026-12-21');
    expect(parentSlot.spanDays).toBe(4);
    expect(parentSlot.startMinute).toBe(540);

    const sub = makeTask({
      id: 'sub-1',
      parentId: parent.id,
      scheduledDate: null,
      dueDate: null,
      scheduledStartMinute: null,
      estimateMinutes: null,
    });
    const subSlot = resolveTimelineSlot(sub, '2026-12-21', {
      parentSlot,
      siblingIndex: 0,
    });
    expect(subSlot.startDate).toBe('2026-12-20');
    expect(subSlot.startMinute).toBeGreaterThan(parentSlot.startMinute);
  });

  it('expands parent bounds when a subtask moves outside parent date span', () => {
    const parent = makeTask({
      scheduledDate: '2026-12-20',
      dueDate: '2026-12-23',
    });
    expect(
      computeParentExpansionPatch(parent, '2026-12-21', '2026-12-22'),
    ).toBeNull();
    expect(
      computeParentExpansionPatch(parent, '2026-12-19', '2026-12-25'),
    ).toEqual({
      scheduledDate: '2026-12-19',
      dueDate: '2026-12-25',
    });
  });

  it('shifts subtasks when parent moves and clamps subtasks when parent resizes narrower', () => {
    const subs = [
      makeTask({
        id: 's1',
        parentId: 'task-1',
        scheduledDate: '2026-12-20',
        dueDate: '2026-12-21',
      }),
      makeTask({
        id: 's2',
        parentId: 'task-1',
        scheduledDate: '2026-12-23',
        dueDate: '2026-12-23',
      }),
    ];

    const moved = computeSyncedSubtaskDates(
      subs,
      '2026-12-22',
      '2026-12-25',
      2,
      'move',
    );
    expect(moved).toEqual([
      { id: 's1', scheduledDate: '2026-12-22', dueDate: '2026-12-23' },
      { id: 's2', scheduledDate: '2026-12-25', dueDate: '2026-12-25' },
    ]);

    const clamped = computeSyncedSubtaskDates(
      subs,
      '2026-12-21',
      '2026-12-22',
      0,
      'resize',
    );
    expect(clamped).toEqual([
      { id: 's1', scheduledDate: '2026-12-21', dueDate: '2026-12-21' },
      { id: 's2', scheduledDate: '2026-12-22', dueDate: '2026-12-22' },
    ]);
  });

  it('detects dependency cycles before linking two tasks', () => {
    const a = makeTask({ id: 'a', prerequisiteIds: [] });
    const b = makeTask({ id: 'b', prerequisiteIds: ['a'] });
    const c = makeTask({ id: 'c', prerequisiteIds: ['b'] });
    const byId = new Map([
      ['a', a],
      ['b', b],
      ['c', c],
    ]);
    expect(wouldCreateDependencyCycle('c', 'a', byId)).toBe(true);
    expect(wouldCreateDependencyCycle('a', 'c', byId)).toBe(false);
    expect(wouldCreateDependencyCycle('a', 'a', byId)).toBe(true);
  });
});
