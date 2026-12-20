import type { ExamPaper } from './exam-paper';
import type {
  EpubExamGrade,
  EpubExamSelfReview,
  EpubExamAnswer,
} from './epub-exams';
import { examReport } from './exam-flow';
import type { BookExamStats } from './useExamSession';

export function ExamResult({
  paper,
  answers,
  reviews,
  grades,
  report,
  bookStats,
  onReview,
  onPaper,
  onHistory,
  attempt,
  grading,
  canRetry,
  onRetry,
}: {
  paper: ExamPaper;
  answers: Record<string, EpubExamAnswer>;
  reviews: Record<string, EpubExamSelfReview>;
  grades: Record<string, EpubExamGrade>;
  report: ReturnType<typeof examReport>;
  bookStats: BookExamStats;
  onReview: (ids: string[]) => void;
  onPaper: () => void;
  onHistory: () => void;
  attempt: number;
  grading: boolean;
  canRetry: boolean;
  onRetry: () => void;
}) {
  const { earned, maximum, mistakes, pending, unreviewed, provisional, weak } =
    report;
  return (
    <section className="exam-result" aria-label="本次作答结果">
      <header>
        <div>
          <small>第 {attempt} 次作答 · 已交卷</small>
          <h2>本次作答结果</h2>
        </div>
        {attempt > 1 && (
          <button type="button" onClick={onHistory}>
            历史作答
          </button>
        )}
      </header>
      <div className="exam-results-line" aria-live="polite">
        <div>
          <span>已评得分</span>
          <strong>
            {maximum ? earned : '—'} <small>/ {maximum || '—'}</small>
          </strong>
        </div>
        {(
          [
            ['错题', mistakes],
            ['待评阅', pending],
            ['待自评', unreviewed],
          ] as const
        ).map(([label, ids]) => {
          return (
            <button
              type="button"
              key={label}
              disabled={!ids.length}
              onClick={() => onReview(ids)}
            >
              <span>{label}</span>
              <strong>{ids.length}</strong>
            </button>
          );
        })}
      </div>
      <p>
        全卷 {paper.totalPoints} 分
        {provisional > 0 && ` · 含 ${provisional} 道 AI 建议得分`}
        {pending.length > 0 && ' · 待评题暂不计分'}
        {!maximum && !pending.length && ' · 这份历史试卷没有评分记录'}
        {grading
          ? ' · 正在评阅…'
          : canRetry && (
              <button type="button" onClick={onRetry}>
                重试主观题评阅
              </button>
            )}
      </p>
      <div className="exam-result-actions">
        {mistakes.length > 0 ? (
          <button
            type="button"
            className="exam-main"
            onClick={() => onReview(mistakes)}
          >
            从第一道错题开始复盘 →
          </button>
        ) : (
          unreviewed.length > 0 && (
            <button
              type="button"
              className="exam-main"
              onClick={() => onReview(unreviewed)}
            >
              逐题自评 →
            </button>
          )
        )}
        <button type="button" onClick={onPaper}>
          查看完整试卷
        </button>
        {weak.length > 0 && (
          <button type="button" onClick={() => onReview(weak)}>
            薄弱题 ({weak.length})
          </button>
        )}
      </div>
      <div className="exam-breakdown">
        <h3>题型分析</h3>
        {paper.sections.map((section) => {
          const info = examReport(section.items, answers, grades, reviews);
          const pct = info.maximum
            ? Math.min(100, Math.round((info.earned / info.maximum) * 100))
            : 0;
          return (
            <div key={section.type} className="exam-breakdown-row">
              <span>{section.title}</span>
              <span
                className="exam-breakdown-track"
                role="progressbar"
                aria-label={section.title}
                aria-valuenow={info.earned}
                aria-valuemin={0}
                aria-valuemax={info.maximum || 1}
              >
                <span
                  className="exam-breakdown-fill"
                  style={{ width: `${pct}%` }}
                />
              </span>
              <span>
                {info.maximum
                  ? `${info.earned} / ${info.maximum} 分`
                  : info.pending.length
                    ? '待评阅'
                    : '无评分'}
              </span>
            </div>
          );
        })}
      </div>
      <p>
        本书已交 {bookStats.submittedExams} / {bookStats.totalExams} 套 ·{' '}
        {bookStats.reviewedQuestions
          ? `已掌握 ${bookStats.totalMastered} 题 · 部分掌握 ${bookStats.totalPartial} 题 · 需复习 ${bookStats.totalReview} 题 · 掌握率 ${bookStats.masteryRate}%`
          : '待自评'}
      </p>
    </section>
  );
}
