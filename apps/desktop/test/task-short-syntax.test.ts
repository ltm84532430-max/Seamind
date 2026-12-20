import { describe, expect, it } from 'vitest';
import {
  formatElapsedClock,
  formatMinuteOfDay,
  formatMinutesCompact,
  parseTaskShortSyntax,
} from '../src/tasks/task-short-syntax';
import type { LearningPlan, TaskTag } from '../src/tasks/types';

const PLANS: LearningPlan[] = [
  {
    id: 'p-math',
    title: '数学冲刺',
    description: null,
    originKey: null,
    createdAt: 0,
    updatedAt: 0,
  },
  {
    id: 'p-algo',
    title: 'Algorithm Study',
    description: null,
    originKey: null,
    createdAt: 0,
    updatedAt: 0,
  },
];

const TAGS: TaskTag[] = [
  {
    id: 't-la',
    title: '线性代数',
    color: 'teal',
    position: 0,
    createdAt: 0,
  },
  {
    id: 't-review',
    title: '复习',
    color: 'amber',
    position: 1,
    createdAt: 0,
  },
];

describe('parseTaskShortSyntax', () => {
  it('parses Chinese & English mixed tokens accurately', () => {
    const result = parseTaskShortSyntax(
      '精读矩阵分解讲义 #线性代数 #新标签 +数学 45m @明天 @09:30 !2026-12-30 p1',
      PLANS,
      TAGS,
      '2026-12-20',
    );
    expect(result.title).toBe('精读矩阵分解讲义');
    expect(result.tagNames).toEqual(['线性代数', '新标签']);
    expect(result.matchedTagIds).toEqual(['t-la']);
    expect(result.matchedPlanId).toBe('p-math');
    expect(result.planToken).toBe('数学冲刺');
    expect(result.estimateMinutes).toBe(45);
    expect(result.scheduledDate).toBe('2026-12-21');
    expect(result.scheduledStartMinute).toBe(9 * 60 + 30);
    expect(result.dueDate).toBe('2026-12-30');
    expect(result.priority).toBe(3);
  });

  it('supports combined durations, decimal hours, and Chinese duration words', () => {
    expect(
      parseTaskShortSyntax('任务A 1.5h', PLANS, TAGS, '2026-12-20')
        .estimateMinutes,
    ).toBe(90);
    expect(
      parseTaskShortSyntax('任务B 2h15m', PLANS, TAGS, '2026-12-20')
        .estimateMinutes,
    ).toBe(135);
    expect(
      parseTaskShortSyntax('任务C 45分钟', PLANS, TAGS, '2026-12-20')
        .estimateMinutes,
    ).toBe(45);
    expect(
      parseTaskShortSyntax('任务D 2小时', PLANS, TAGS, '2026-12-20')
        .estimateMinutes,
    ).toBe(120);
  });

  it('preserves unmatched + tokens such as C++ in the title', () => {
    const result = parseTaskShortSyntax(
      '复习 C++ 模板与 +algo p2',
      PLANS,
      TAGS,
      '2026-12-20',
    );
    expect(result.title).toBe('复习 C++ 模板与');
    expect(result.matchedPlanId).toBe('p-algo');
    expect(result.priority).toBe(2);
  });

  it('defaults scheduledDate to today when only @HH:MM is supplied', () => {
    const result = parseTaskShortSyntax(
      '晨读 @08:15 p3',
      PLANS,
      TAGS,
      '2026-12-20',
    );
    expect(result.scheduledDate).toBe('2026-12-20');
    expect(result.scheduledStartMinute).toBe(8 * 60 + 15);
    expect(result.priority).toBe(1);
  });

  it('resolves relative weekdays cleanly', () => {
    // 2026-12-20 is Sunday
    const result = parseTaskShortSyntax(
      '周会 @周三',
      PLANS,
      TAGS,
      '2026-12-20',
    );
    expect(result.scheduledDate).toBe('2026-12-23');
  });

  it('formats durations, elapsed clocks, and minute-of-day labels', () => {
    expect(formatMinutesCompact(45)).toBe('45m');
    expect(formatMinutesCompact(60)).toBe('1h');
    expect(formatMinutesCompact(95)).toBe('1h35m');
    expect(formatElapsedClock(65)).toBe('01:05');
    expect(formatElapsedClock(3665)).toBe('1:01:05');
    expect(formatMinuteOfDay(570)).toBe('09:30');
  });
});
