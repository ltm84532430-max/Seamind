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
  const pct = items.length ? Math.round((progress / items.length) * 100) : 0;

  return (
    <aside className="exam-navigator" aria-label="答题卡">
      <header>
        <strong>答题卡</strong>
        <button
          type="button"
          className="exam-icon"
          aria-label="收起答题卡"
          title="收起答题卡"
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
      <div
        className="exam-nav-progress-track"
        role="progressbar"
        aria-label={submitted ? '自评进度' : '作答进度'}
        aria-valuenow={progress}
        aria-valuemin={0}
        aria-valuemax={items.length || 1}
      >
        <span
          className={`exam-nav-progress-fill${pct === 100 ? ' is-complete' : ''}`}
          style={{ width: `${pct}%` }}
        />
      </div>
      <div className="exam-nav-sections">
        {paper.sections.map((section) => {
          const sectionDone = section.items.filter(({ question: q }) =>
            submitted ? reviews[q.id] : isAnswerFilled(answers[q.id]),
          ).length;
          return (
            <section key={section.type}>
              <h3>
                <span>{section.title}</span>
                <small>
                  {sectionDone} / {section.items.length}
                </small>
              </h3>
              <div>
                {section.items.map((item) => {
                  const { id, type } = item.question;
                  const state: keyof typeof states = submitted
                    ? !grades[id] &&
                      [
                        'shortAnswer',
                        'comprehensive',
                        'engineering',
                        'cProgramming',
                      ].includes(type)
                      ? 'pending'
                      : ((reviews[id] as EpubExamSelfReview | undefined) ??
                        'unchecked')
                    : isAnswerFilled(answers[id])
                      ? 'answered'
                      : 'empty';
                  const wrong =
                    submitted && isMistake(item, answers[id], grades[id]);
                  const label = `第 ${item.number} 题 · ${states[state]}${wrong ? ' · 有失分' : ''}`;
                  const showDot = state !== 'empty' && state !== 'unchecked';
                  return (
                    <button
                      type="button"
                      key={id}
                      className={`exam-nav-cell is-${state}${wrong ? ' is-mistake' : ''}`}
                      title={label}
                      aria-label={label}
                      aria-current={id === activeId ? 'step' : undefined}
                      onClick={() => onPick(id)}
                    >
                      <span>{String(item.number).padStart(2, '0')}</span>
                      {showDot && (
                        <i className="exam-nav-dot" aria-hidden="true" />
                      )}
                    </button>
                  );
                })}
              </div>
            </section>
          );
        })}
      </div>
      {progress < items.length && (
        <button className="exam-next-empty" type="button" onClick={onNext}>
          {submitted ? '下一待自评' : '下一未答'} <span>→</span>
        </button>
      )}
    </aside>
  );
}
