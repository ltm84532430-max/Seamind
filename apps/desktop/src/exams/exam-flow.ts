import type {
  EpubExamAnswer,
  EpubExamGrade,
  EpubExamSelfReview,
  EpubExamSummary,
} from './epub-exams';
import { choiceTexts, type ExamPaperItem } from './exam-paper';
import type { ExamReviewSchedule } from './review-schedule';

export type ExamEntry = { exam: EpubExamSummary; schedule: ExamReviewSchedule };
export function isDue({ schedule }: ExamEntry) {
  return schedule.urgency === 'today' || schedule.urgency === 'overdue';
}

export function todayGroups(entries: ExamEntry[], recentId?: string | null) {
  const unfinished = entries.filter(({ exam }) => exam.status === 'inProgress');
  const started = unfinished.filter(
    ({ exam }) => (exam.answeredCount ?? 0) > 0,
  );
  const resume = started.find(({ exam }) => exam.id === recentId) ?? started[0];
  return {
    resume,
    due: entries.filter((entry) => entry !== resume && isDue(entry)),
    unfinished: unfinished.filter((entry) => entry !== resume && !isDue(entry)),
  };
}

export function masteryRate(exams: EpubExamSummary[]) {
  let total = 0,
    mastered = 0;
  for (const exam of exams) {
    mastered += exam.masteredCount ?? 0;
    total +=
      (exam.masteredCount ?? 0) +
      (exam.reviewCount ?? 0) +
      (exam.partialCount ?? 0);
  }
  return total ? Math.round((100 * mastered) / total) + '%' : '待自评';
}

export function isAnswerFilled(answer: EpubExamAnswer | undefined) {
  return Array.isArray(answer) ? answer.length > 0 : Boolean(answer?.trim());
}

export function resumeId(
  items: ExamPaperItem[],
  answers: Record<string, EpubExamAnswer>,
  last: string | null,
) {
  return (
    items.find(({ question }) => !isAnswerFilled(answers[question.id]))
      ?.question.id ??
    items.find(({ question }) => question.id === last)?.question.id ??
    items[0]?.question.id ??
    ''
  );
}

export function isOptionExpected(
  option: string,
  choiceKey: string | null,
  expected: EpubExamAnswer | undefined,
): boolean {
  if (expected === undefined) return false;
  const targets = (Array.isArray(expected) ? expected : [expected])
    .map((item) => String(item).trim())
    .filter(Boolean);
  const optNorm = option.trim();
  const keyUpper = choiceKey?.toUpperCase() ?? '';
  return targets.some((target) => {
    if (target === optNorm) return true;
    if (keyUpper && target.toUpperCase() === keyUpper) return true;
    return false;
  });
}

function isObjectiveWrong(
  item: ExamPaperItem,
  answer: EpubExamAnswer | undefined,
): boolean {
  const { question, choiceKeys } = item;
  if (
    question.type !== 'singleChoice' &&
    question.type !== 'multipleChoice' &&
    question.type !== 'trueFalse'
  ) {
    return false;
  }
  const options = choiceTexts(question);
  if (options.length === 0) return false;
  const expectedSet = new Set(
    options.filter((opt, idx) =>
      isOptionExpected(opt, choiceKeys[idx] ?? null, question.answer),
    ),
  );
  if (expectedSet.size === 0) return false;
  if (question.type === 'multipleChoice') {
    const selected = Array.isArray(answer) ? answer : [];
    return (
      selected.length !== expectedSet.size ||
      selected.some((val) => !expectedSet.has(val))
    );
  }
  return typeof answer !== 'string' || !expectedSet.has(answer);
}

export function isMistake(
  item: ExamPaperItem,
  answer: EpubExamAnswer | undefined,
  grade: EpubExamGrade | undefined,
) {
  return grade
    ? grade.maximum > 0 && grade.earned < grade.maximum
    : isObjectiveWrong(item, answer);
}
export function isQuestionFlagged(
  item: ExamPaperItem,
  answer: EpubExamAnswer | undefined,
  review: EpubExamSelfReview | undefined,
  grade: EpubExamGrade | undefined,
) {
  return (
    review === 'partial' ||
    review === 'review' ||
    isMistake(item, answer, grade)
  );
}

export function examReport(
  items: ExamPaperItem[],
  answers: Record<string, EpubExamAnswer>,
  grades: Record<string, EpubExamGrade>,
  reviews: Record<string, EpubExamSelfReview>,
) {
  let earned = 0,
    maximum = 0,
    provisional = 0;
  const mistakes: string[] = [],
    pending: string[] = [],
    unreviewed: string[] = [],
    weak: string[] = [];
  for (const item of items) {
    const { id, type } = item.question;
    const grade = grades[id];
    if (grade) {
      earned += grade.earned;
      maximum += grade.maximum;
      if (grade.provisional) provisional++;
    } else if (
      ['shortAnswer', 'comprehensive', 'engineering', 'cProgramming'].includes(
        type,
      )
    )
      pending.push(id);
    if (isMistake(item, answers[id], grade)) mistakes.push(id);
    if (!reviews[id]) unreviewed.push(id);
    if (reviews[id] === 'partial' || reviews[id] === 'review') weak.push(id);
  }
  return {
    earned: Math.round(earned * 100) / 100,
    maximum,
    provisional,
    mistakes,
    pending,
    unreviewed,
    weak,
  };
}
