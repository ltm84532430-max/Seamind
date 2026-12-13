import type { ExamPaper } from './exam-paper';
import type {
  EpubExamAnswer,
  EpubExamSelfReview,
  EpubExamGrade,
} from './epub-exams';
import { isAnswerFilled, isMistake } from './exam-flow';

interface Props {
  paper: ExamPaper;
  activeId: string;
  answers: Record<string, EpubExamAnswer>;
  submitted: boolean;
  reviews: Record<string, EpubExamSelfReview>;
  grades: Record<string, EpubExamGrade>;
  onPick: (id: string) => void;
  onClose: () => void;
  onNext: () => void;
}

const states = {
  mastered: '已掌握',
  partial: '部分掌握',
  review: '需复习',
  answered: '已答',
  empty: '未答',
  pending: '待评阅',
  unchecked: '待自评',
};
export function ExamAnalyticsSidebar({
  paper,
  activeId,
  answers,
  submitted,
  reviews,
  grades,
  onPick,
  onClose,
  onNext,
}: Props) {
  const items = paper.sections.flatMap((section) => section.items);
  const done = items.filter(({ question: q }) =>
    isAnswerFilled(answers[q.id]),
  ).length;
  const reviewed = items.filter(({ question: q }) => reviews[q.id]).length;
  const progress = submitted ? reviewed : done;
  return (
    <aside className="exam-navigator" aria-label="答题卡">
      <header>
        <strong>答题卡</strong>
        <button
          type="button"
          className="exam-icon"
          aria-label="收起答题卡"
          onClick={onClose}
        >
          ×
        </button>
      </header>
      <div className="exam-progress">
        <span>{submitted ? '已自评' : '已答'}</span>
        <b>
          {progress} / {items.length}
        </b>
      </div>
      <progress
        value={progress}
        max={items.length || 1}
        aria-label={submitted ? '自评进度' : '作答进度'}
      />
      <div className="exam-nav-sections">
        {paper.sections.map((section) => (
          <section key={section.type}>
            <h3>
              {section.title}
              <small>
                {
                  section.items.filter(({ question: q }) =>
                    submitted ? reviews[q.id] : isAnswerFilled(answers[q.id]),
                  ).length
                }{' '}
                / {section.items.length}
              </small>
            </h3>
            <div>
              {section.items.map((item) => {
                const { id, type } = item.question;
                const state = submitted
                  ? !grades[id] &&
                    [
                      'shortAnswer',
                      'comprehensive',
                      'engineering',
                      'cProgramming',
                    ].includes(type)
                    ? 'pending'
                    : (reviews[id] ?? 'unchecked')
                  : isAnswerFilled(answers[id])
                    ? 'answered'
                    : 'empty';
                const wrong =
                  submitted && isMistake(item, answers[id], grades[id]);
                const label = `第 ${item.number} 题 · ${states[state]}${wrong ? ' · 有失分' : ''}`;
                return (
                  <button
                    type="button"
                    key={id}
                    className={`exam-nav-cell is-${state}`}
                    title={label}
                    aria-label={label}
                    aria-current={id === activeId ? 'step' : undefined}
                    onClick={() => onPick(id)}
                  >
                    {String(item.number).padStart(2, '0')}
                    <i aria-hidden="true">
                      {
                        {
                          answered: '✓',
                          mastered: '✓',
                          partial: '◐',
                          review: '!',
                          pending: '…',
                          unchecked: '',
                          empty: '',
                        }[state]
                      }
                    </i>
                  </button>
                );
              })}
            </div>
          </section>
        ))}
      </div>
      {progress < items.length && (
        <button className="exam-next-empty" type="button" onClick={onNext}>
          {submitted ? '下一待自评' : '下一未答'} <span>→</span>
        </button>
      )}
    </aside>
  );
}
