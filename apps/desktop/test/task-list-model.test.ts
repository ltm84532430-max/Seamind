import { describe, expect, it, vi } from 'vitest';
import {
  blankTask,
  buildTaskTreeEntries,
  collectTaskDescendantIds,
  compareTasksBy,
  countPlanActiveTasks,
  extractSortedVideoIds,
  groupArchivedTasks,
  readTaskView,
  todayTaskGroup,
  writeTaskView,
} from '../src/tasks/task-list-model';
import type { LearningTask } from '../src/tasks/types';

describe('task list model', () => {
  function treeTask(
    id: string,
    parentId: string | null,
    position: number,
  ): LearningTask {
    return {
      id,
      title: id,
      parentId,
      position,
      priority: 0,
      dueDate: null,
      createdAt: 1,
      updatedAt: 1,
    } as LearningTask;
  }

  it('keeps hidden descendants in their collapsed branch', () => {
    const tasks = [
      treeTask('leaf', 'child', 0),
      treeTask('child', 'stage', 1),
      treeTask('stage', null, 2),
      treeTask('next stage', null, 3),
    ];
    const collapsed = new Set(['stage']);
    expect(
      buildTaskTreeEntries(tasks, collapsed, new Set(), 'position').map(
        ({ task }) => task.id,
      ),
    ).toEqual(['stage', 'next stage']);
    expect(
      buildTaskTreeEntries(
        tasks,
        new Set(),
        new Set(['stage', 'child']),
        'position',
      ).map(({ task, depth, context }) => [task.id, depth, context]),
    ).toEqual([
      ['stage', 0, true],
      ['child', 1, true],
      ['leaf', 2, false],
      ['next stage', 0, false],
    ]);
    expect([...collapsed]).toEqual(['stage']);
  });

  it('sorts siblings and shows orphaned or cyclic records only once', () => {
    const tasks = [
      treeTask('child 2', 'stage', 3),
      treeTask('orphan', 'missing', 4),
      treeTask('child 1', 'stage', 2),
      treeTask('stage', null, 0),
      treeTask('cycle a', 'cycle b', 5),
      treeTask('cycle b', 'cycle a', 6),
    ];
    expect(
      buildTaskTreeEntries(tasks, new Set(), new Set(), 'position').map(
        ({ task, depth }) => [task.id, depth],
      ),
    ).toEqual([
      ['stage', 0],
      ['child 1', 1],
      ['child 2', 1],
      ['orphan', 0],
      ['cycle a', 0],
      ['cycle b', 1],
    ]);
  });

  it('shows due and overdue tasks and keeps completions in today’s list', () => {
    const today = '2026-12-02';
    const task = {
      status: 'todo' as const,
      dueDate: today,
      archivedAt: null,
      completedAt: null,
    };
    const completedAt = new Date(2026, 11, 2, 10).getTime();
    expect(todayTaskGroup(task, today)).toBe('due');
    expect(todayTaskGroup({ ...task, dueDate: '2026-11-30' }, today)).toBe(
      'overdue',
    );
    for (const dueDate of [null, '2026-12-03', '2026-11-31']) {
      expect(todayTaskGroup({ ...task, dueDate }, today)).toBeNull();
    }
    expect(todayTaskGroup({ ...task, status: 'cancelled' }, today)).toBeNull();
    expect(
      todayTaskGroup({ ...task, archivedAt: completedAt }, today),
    ).toBeNull();
    for (const timestamp of [completedAt / 1000, completedAt]) {
      expect(
        todayTaskGroup(
          { ...task, status: 'done', completedAt: timestamp },
          today,
        ),
      ).toBe('completed');
    }
    expect(
      todayTaskGroup(
        { ...task, status: 'done', completedAt: completedAt / 1000 - 86_400 },
        today,
      ),
    ).toBeNull();
  });

  it('counts only non-archived tasks belonging to a plan', () => {
    const tasks = [
      { planId: 'p1', archivedAt: null },
      { planId: 'p1', archivedAt: 1700000000 },
      { planId: 'p2', archivedAt: null },
      { planId: null, archivedAt: null },
    ];
    expect(countPlanActiveTasks(tasks, 'p1')).toBe(1);
    expect(countPlanActiveTasks(tasks, 'p2')).toBe(1);
    expect(countPlanActiveTasks(tasks, 'missing')).toBe(0);
  });

  it('sorts tasks by priority, dueDate, updatedAt, and default position', () => {
    const a = {
      position: 2,
      createdAt: 100,
      updatedAt: 200,
      priority: 1,
      dueDate: '2026-11-15',
      title: 'A',
    };
    const b = {
      position: 1,
      createdAt: 200,
      updatedAt: 500,
      priority: 3,
      dueDate: '2026-11-10',
      title: 'B',
    };
    const c = {
      position: 0,
      createdAt: 300,
      updatedAt: 100,
      priority: 0,
      dueDate: null,
      title: 'C',
    };

    expect(
      [a, b, c]
        .sort((l, r) => compareTasksBy(l, r, 'priority'))
        .map((t) => t.title),
    ).toEqual(['B', 'A', 'C']);
    expect(
      [a, b, c]
        .sort((l, r) => compareTasksBy(l, r, 'dueDate'))
        .map((t) => t.title),
    ).toEqual(['B', 'A', 'C']);
    expect(
      [a, b, c]
        .sort((l, r) => compareTasksBy(l, r, 'updatedAt'))
        .map((t) => t.title),
    ).toEqual(['B', 'A', 'C']);
    expect(
      [a, b, c]
        .sort((l, r) => compareTasksBy(l, r, 'position'))
        .map((t) => t.title),
    ).toEqual(['C', 'B', 'A']);
  });

  it('collects all descendant task ids safely even with cycles', () => {
    const tasks = [
      { id: 't1', parentId: null },
      { id: 't2', parentId: 't1' },
      { id: 't3', parentId: 't2' },
      { id: 't4', parentId: 't3' },
      { id: 'other', parentId: null },
    ];
    expect([...collectTaskDescendantIds(tasks, 't1')].sort()).toEqual([
      't2',
      't3',
      't4',
    ]);

    const cyclic = [
      { id: 'a', parentId: 'b' },
      { id: 'b', parentId: 'a' },
    ];
    expect([...collectTaskDescendantIds(cyclic, 'a')]).toEqual(['b']);
  });

  it('builds a blank task from an ebook resource and groups archives by day', () => {
    const draft = blankTask(null, {
      kind: 'ebook',
      resourceId: 'book',
      title: '线性代数',
      rootPath: '/library',
      relativePath: 'math.epub',
    });
    expect(draft.title).toBe('阅读 线性代数');
    expect(draft.resources).toHaveLength(1);
    expect(draft.status).toBe('todo');

    const archived = groupArchivedTasks([
      {
        id: 'a',
        title: '较早',
        archivedAt: Date.parse('2026-11-14T08:00:00'),
        completedAt: null,
        position: 1,
      } as never,
      {
        id: 'b',
        title: '较晚',
        archivedAt: Date.parse('2026-11-15T08:00:00') / 1000,
        completedAt: null,
        position: 2,
      } as never,
    ]);
    expect(archived.map((group) => group.tasks.map((task) => task.id))).toEqual(
      [['b'], ['a']],
    );
  });

  it('remembers the task board view', () => {
    const values = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
    });
    writeTaskView('calendar');
    expect(readTaskView()).toBe('calendar');
    writeTaskView('board');
    expect(readTaskView()).toBe('board');
    vi.unstubAllGlobals();
  });

  it('extracts sorted unique YouTube resource ids', () => {
    const key1 = extractSortedVideoIds([
      {
        resources: [
          {
            kind: 'youtube',
            resourceId: 'vid-b',
            title: 'B',
            targetKind: 'video',
            baseline: 0,
            target: 1,
            targetUnit: 'percent',
          },
          {
            kind: 'ebook',
            resourceId: 'book-1',
            title: 'Book',
            targetKind: 'progress',
            baseline: 0,
            target: 1,
            targetUnit: 'percent',
          },
        ],
      },
      {
        resources: [
          {
            kind: 'youtube',
            resourceId: 'vid-a',
            title: 'A',
            targetKind: 'video',
            baseline: 0,
            target: 1,
            targetUnit: 'percent',
          },
          {
            kind: 'youtube',
            resourceId: 'vid-b',
            title: 'B2',
            targetKind: 'video',
            baseline: 0,
            target: 1,
            targetUnit: 'percent',
          },
        ],
      },
    ]);
    expect(key1).toBe('vid-a,vid-b');
  });
});
