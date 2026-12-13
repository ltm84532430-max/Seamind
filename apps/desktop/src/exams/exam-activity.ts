import { dateKey, localToday } from '../tasks/calendar-model';
import {
  habitDateFromOrdinal,
  habitDateOrdinal,
} from '../tasks/habit-list-model';
import type { EpubExamSummary } from './epub-exams';

export type ActivitySelection = { date?: string; examId?: string };
type Day = { total: number; estimated: number; papers: Map<string, number> };

export function collectExamActivity(exams: EpubExamSummary[], today: string) {
  const byDay = new Map<string, Day>();
  let undated = 0;
  for (const exam of exams) {
    // Older clients only report the current round. A draft's lastCompletedAt
    // belongs to a different round and cannot date its answers.
    const records = exam.activity ?? [
      {
        at: exam.status === 'submitted' ? exam.lastCompletedAt : null,
        count: exam.answeredCount ?? 0,
        estimated: true,
      },
    ];
    for (const { at, count, estimated } of records) {
      if (!Number.isInteger(count) || count < 1) continue;
      const timestamp = at && at > 0 ? new Date(at) : null;
      const key =
        timestamp && Number.isFinite(timestamp.getTime())
          ? localToday(timestamp)
          : null;
      if (!key || key > today) {
        undated += count;
        continue;
      }
      const day = byDay.get(key) ?? {
        total: 0,
        estimated: 0,
        papers: new Map<string, number>(),
      };
      day.total += count;
      if (estimated) day.estimated += count;
      day.papers.set(exam.id, (day.papers.get(exam.id) ?? 0) + count);
      byDay.set(key, day);
    }
  }
  return { byDay, undated };
}

export function examYear(byDay: Map<string, Day>, year: number) {
  const first = habitDateOrdinal(dateKey(year, 1, 1))!;
  const end = habitDateOrdinal(dateKey(year, 12, 31))!;
  let total = 0,
    activeDays = 0,
    estimated = 0;
  const days = Array.from({ length: end - first + 1 }, (_, index) => {
    const date = habitDateFromOrdinal(first + index);
    const day = byDay.get(date);
    const done = day?.total ?? 0;
    total += done;
    estimated += day?.estimated ?? 0;
    if (done) activeDays++;
    return { date, done, skipped: 0 };
  });
  return { days, total, activeDays, estimated };
}

export const heatThresholds = [1, 5, 10, 20];
export function heatLevel(count: number) {
  return heatThresholds.filter((min) => count >= min).length;
}
