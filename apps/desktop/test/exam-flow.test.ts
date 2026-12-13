import { describe, expect, it } from 'vitest';
import {
  examReport,
  isAnswerFilled,
  masteryRate,
  resumeId,
  todayGroups,
} from '../src/exams/exam-flow';
import { composeExamPaper } from '../src/exams/exam-paper';
import type {
  EpubExamSummary,
  EpubExamQuestion,
} from '../src/exams/epub-exams';
import {
  collectExamActivity,
  examYear,
  heatLevel,
} from '../src/exams/exam-activity';
import { scheduleExamReview } from '../src/exams/review-schedule';

const now = new Date(2026, 11, 13, 12).getTime();
function entry(
  id: string,
  answeredCount: number,
  status: EpubExamSummary['status'] = 'inProgress',
  due = false,
) {
  const exam: EpubExamSummary = {
    id,
    answeredCount,
    status,
    bookKey: 'book',
    bookTitle: '网络',
    sourceSectionLabel: '第一章',
    createdAt: now,
    questionCount: 10,
    attemptsCount: due ? 1 : 0,
    lastCompletedAt: due ? now - 2 * 86400000 : null,
  };
  return { exam, schedule: scheduleExamReview(exam, now) };
}
function question(
  id: string,
  type: EpubExamQuestion['type'],
): EpubExamQuestion {
  return {
    id,
    type,
    prompt: id,
    options:
      type === 'singleChoice' || type === 'multipleChoice'
        ? ['甲', '乙']
        : undefined,
    answer:
      type === 'multipleChoice'
        ? ['A', 'B']
        : type === 'trueFalse'
          ? '正确'
          : 'A',
    explanation: '解析',
  };
}
const items = composeExamPaper(
  [
    question('free', 'shortAnswer'),
    question('s', 'singleChoice'),
    question('bool', 'trueFalse'),
    question('multi', 'multipleChoice'),
    question('c', 'cProgramming'),
  ],
  { bookTitle: '教材', scopeLabel: '第1章' },
).sections.flatMap((s) => s.items);
describe('exam daily queue and grading', () => {
  it('keeps a resumed overdue retake in a single slot', () => {
    const recent = entry('last', 9, 'inProgress', true),
      overdue = entry('other', 10, 'submitted', true),
      fresh = entry('fresh', 0),
      inProgress = entry('doing', 1);
    expect(todayGroups([overdue, inProgress, recent, fresh], 'last')).toEqual({
      resume: recent,
      due: [overdue],
      unfinished: [inProgress, fresh],
    });
    expect(todayGroups([overdue, fresh], 'other')).toEqual({
      resume: undefined,
      due: [overdue],
      unfinished: [fresh],
    });
  });
  it('reports mastery only across self-assessed questions', () => {
    const { exam } = entry('x', 5);
    expect(masteryRate([exam])).toBe('待自评');
    expect(
      masteryRate([
        { ...exam, masteredCount: 1, reviewCount: 2, partialCount: 1 },
      ]),
    ).toBe('25%');
  });
  it('resumes at the first unfilled question in displayed order, then falls back to the last position', () => {
    const answers = {
      s: '甲',
      bool: '正确',
      multi: [],
      free: '  ',
      c: 'int main(){}',
    };
    expect(resumeId(items, answers, 'bool')).toBe('multi');
    expect(resumeId(items, { ...answers, multi: ['乙'] }, 'c')).toBe('free');
    expect(
      resumeId(items, { ...answers, multi: ['乙'], free: '答' }, 'bool'),
    ).toBe('bool');
    expect(isAnswerFilled(['乙'])).toBe(true);
    expect(isAnswerFilled(' \n')).toBe(false);
  });
  it('keeps pending and provisional grades separate and preserves paper order in the review queue', () => {
    const report = examReport(
      items,
      { multi: ['乙', '甲'], bool: '正确', s: '甲' },
      {
        s: { maximum: 2, earned: 0, feedback: '' },
        free: { maximum: 8, earned: 5.5, feedback: '', provisional: true },
      },
      { s: 'mastered', free: 'partial' },
    );
    expect(report).toEqual({
      maximum: 10,
      earned: 5.5,
      provisional: 1,
      mistakes: ['s', 'free'],
      pending: ['c'],
      weak: ['free'],
      unreviewed: ['multi', 'bool', 'c'],
    });
  });
  it('distinguishes wrong legacy choices from unavailable scores', () => {
    const report = examReport(
      items,
      { s: '甲', multi: ['乙'], bool: '错误' },
      {},
      {},
    );
    expect(report.mistakes).toEqual(['multi', 'bool']);
    expect(report.maximum).toBe(0);
    expect(report.pending).toEqual(['free', 'c']);
  });
});

describe('exam practice history', () => {
  it('groups local midnight, repeated rounds and multiple papers by actual answer date', () => {
    const a = entry('one', 2).exam;
    const b = entry('two', 1).exam;
    const last = new Date(2024, 11, 31, 23, 59).getTime();
    const next = new Date(2025, 0, 1, 0, 1).getTime();
    a.activity = [
      { at: last, count: 1, estimated: false },
      { at: next, count: 2, estimated: false },
      { at: next + 1000, count: 2, estimated: true },
    ];
    b.activity = [{ at: next, count: 1, estimated: false }];
    const { byDay, undated } = collectExamActivity([a, b], '2025-01-01');
    expect(undated).toBe(0);
    expect(byDay.get('2025-01-01')).toEqual({
      total: 5,
      estimated: 2,
      papers: new Map([
        ['one', 4],
        ['two', 1],
      ]),
    });
    const leap = examYear(byDay, 2024);
    expect(leap.days).toHaveLength(366);
    expect(leap.days[59].date).toBe('2024-02-29');
    expect(leap.days[365].done).toBe(1);
    expect(examYear(byDay, 2025)).toMatchObject({
      total: 5,
      activeDays: 1,
      estimated: 2,
    });
  });

  it('does not assign a previous completion date to a draft or double count legacy submissions', () => {
    const old = entry('submitted', 4, 'submitted', true).exam;
    const retry = entry('retry', 3, 'inProgress', true).exam;
    const blank = entry('blank', 8, 'submitted', true).exam;
    blank.activity = [];
    const { byDay, undated } = collectExamActivity(
      [old, retry, blank],
      '2026-12-13',
    );
    expect(undated).toBe(3);
    expect(byDay.get('2026-12-11')).toMatchObject({ total: 4, estimated: 4 });
  });

  it('keeps dated and undated records separate and matches legend thresholds', () => {
    const exam = entry('one', 9).exam;
    exam.activity = [
      { at: null, count: 4, estimated: false },
      { at: now, count: 5, estimated: false },
    ];
    const { byDay, undated } = collectExamActivity([exam], '2026-12-13');
    expect(undated).toBe(4);
    expect(byDay.get('2026-12-13')?.total).toBe(5);
    expect([0, 1, 4, 5, 9, 10, 19, 20, 40].map(heatLevel)).toEqual([
      0, 1, 1, 2, 2, 3, 3, 4, 4,
    ]);
  });
});
