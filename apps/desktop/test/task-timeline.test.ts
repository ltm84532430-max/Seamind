import { afterEach, describe, expect, it, vi } from 'vitest';
import type { LearningTask, TaskResource } from '../src/tasks/types';
import { readTaskView, writeTaskView } from '../src/tasks/task-list-model';
import {
  buildTimelineTree,
  computeDateSpanDays,
  computeParentExpansionPatch,
  computeSyncedSubtaskDates,
  formatIntradayRange,
  parseTimeInputToMinute,
  resolveTimelineSlot,
  timelineDropSlot,
  timelineDuration,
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

  it('keeps undated tasks out of the time grid even under a scheduled parent', () => {
    const parent = makeTask({
      scheduledDate: '2026-12-20',
      dueDate: '2026-12-23',
      scheduledStartMinute: 540,
      estimateMinutes: 60,
    });
    const parentSlot = resolveTimelineSlot(parent)!;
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
    expect(resolveTimelineSlot(sub, { parentSlot })).toBeNull();
    expect(resolveTimelineSlot({ ...sub, parentId: null })).toBeNull();
    const model = buildTimelineTree([parent, sub]);
    expect(model.pendingCount).toBe(1);
    expect(model.backlog.get(null)?.branches[0].children[0].task.id).toBe(
      'sub-1',
    );
    expect(model.tree[0].slot).toEqual(parentSlot);
  });

  it('keeps imported stages independent of their books when a single item is scheduled', () => {
    const unscheduled = {
      scheduledDate: null,
      scheduledStartMinute: null,
      dueDate: null,
      planId: 'python',
    };
    const stage = makeTask({ ...unscheduled, id: 'stage', title: '第一阶段' });
    const book = makeTask({
      ...unscheduled,
      id: 'book',
      parentId: stage.id,
      resources: [makeResource()],
    });
    const sibling = makeTask({ ...book, id: 'other' });
    expect(buildTimelineTree([stage, book, sibling]).pendingCount).toBe(3);
    const scheduled = {
      ...book,
      scheduledDate: '2026-12-26',
      scheduledStartMinute: 615,
    };
    const { tree, backlog, pendingCount } = buildTimelineTree([
      stage,
      scheduled,
      sibling,
    ]);
    expect(tree[0].slot).toBeNull();
    expect(tree[0].children[0].slot).toMatchObject({
      startDate: '2026-12-26',
      startMinute: 615,
    });
    expect(tree[0].children[1].slot).toBeNull();
    expect(pendingCount).toBe(2);
    expect(backlog.get('python')?.count).toBe(2);
    expect(
      computeParentExpansionPatch(stage, '2026-12-26', '2026-12-26'),
    ).toBeNull();
    expect(
      computeSyncedSubtaskDates(
        [sibling],
        '2026-12-26',
        '2026-12-26',
        1,
        'move',
      ),
    ).toEqual([]);
    expect(buildTimelineTree([scheduled]).tree[0].slot).not.toBeNull();
  });

  it('counts only active undated tasks and retains deadline-only tasks on the grid', () => {
    const undated = { scheduledDate: null, dueDate: null };
    const model = buildTimelineTree([
      makeTask({ ...undated, id: 'done', status: 'done' }),
      makeTask({ ...undated, id: 'cancel', status: 'cancelled' }),
      makeTask({ ...undated, id: 'archive', archivedAt: 123 }),
      makeTask({ ...undated, id: 'invalid', scheduledDate: '2026-02-30' }),
      makeTask({ id: 'deadline', scheduledDate: null, dueDate: '2026-12-23' }),
    ]);
    expect(model.pendingCount).toBe(1);
    expect(model.backlog.get(null)?.branches[0].task.id).toBe('invalid');
    expect(
      model.tree.find((b) => b.task.id === 'deadline')?.slot?.endDate,
    ).toBe('2026-12-23');
  });

  it('maps a canvas-relative drop to its date and quarter hour at each zoom level', () => {
    const days = [{ key: '2026-12-31' }, { key: '2027-01-01' }];
    for (const width of [36, 52, 72]) {
      for (const height of [34, 48]) {
        expect(
          timelineDropSlot(width + 1, height * 9.3, width, height, days),
        ).toEqual({
          column: 1,
          date: '2027-01-01',
          minute: 555,
        });
        expect(
          timelineDropSlot(0, height * 24 - 1, width, height, days)?.minute,
        ).toBe(1425);
        expect(timelineDropSlot(-1, 0, width, height, days)).toBeNull();
        expect(timelineDropSlot(width * 2, 0, width, height, days)).toBeNull();
        expect(
          timelineDropSlot(1, height * 24, width, height, days),
        ).toBeNull();
      }
    }
    expect(timelineDuration({ parentId: 'stage' })).toBe(45);
    expect(timelineDuration({ parentId: null, estimateMinutes: 90 })).toBe(90);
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
