import { isDue, masteryRate, todayGroups, type ExamEntry } from './exam-flow';
import type { EpubExamSummary } from './epub-exams';
import { getDifficultyLabel } from './useExamSession';

export function ExamToday({
  entries,
  recentId,
  onOpen,
  onBrowse,
  onShelf,
}: {
  entries: ExamEntry[];
  recentId: string | null;
  onOpen: (exam: EpubExamSummary) => void;
  onBrowse: () => void;
  onShelf: () => void;
}) {
  const { resume, due, unfinished } = todayGroups(entries, recentId);
  const dueTotal = entries.filter(isDue);
  const minutes = Math.round(
    dueTotal.reduce((acc, { exam }) => acc + exam.questionCount, 0) * 1.5,
  );
  const next = resume ?? due[0] ?? unfinished[0];
  const mastery = masteryRate(entries.map((x) => x.exam));
  const masteryPct = mastery.endsWith('%') ? parseInt(mastery, 10) : null;

  const action = (exam: EpubExamSummary) =>
    exam.status === 'submitted'
      ? '查看复盘'
      : exam.answeredCount === 0
        ? '开始作答'
        : '继续作答';

  const row = ({ exam, schedule }: ExamEntry) => {
    const inProgress =
      exam.status !== 'submitted' && exam.answeredCount != null;
    const answered = exam.answeredCount ?? 0;
    const total = Math.max(1, exam.questionCount);
    const pct = Math.min(100, Math.round((answered / total) * 100));

    const statusTone =
      schedule.urgency === 'overdue'
        ? 'is-danger'
        : schedule.urgency === 'today'
          ? 'is-warning'
          : exam.answeredCount === 0
            ? ''
            : 'is-accent';

    const statusText =
      schedule.urgency === 'overdue'
        ? `逾期 ${Math.abs(schedule.daysUntil ?? 0)} 天`
        : schedule.urgency === 'today'
          ? '今日到期'
          : exam.answeredCount === 0
            ? '未开始'
            : '进行中';

    return (
      <button
        type="button"
        className="exam-today-row"
        key={exam.id}
        onClick={() => onOpen(exam)}
      >
        <span className="exam-today-row-main">
          <b>{exam.sourceSectionLabel || '未命名章节'}</b>
          <small>
            {exam.bookTitle} · {getDifficultyLabel(exam.difficulty)}
          </small>
        </span>

        <span className="exam-today-row-progress">
          {inProgress ? (
            <>
              <span className="exam-row-mini-track" aria-hidden="true">
                <span
                  className="exam-row-mini-fill"
                  style={{ width: `${pct}%` }}
                />
              </span>
              <span>
                已答 {answered} / {exam.questionCount}
              </span>
            </>
          ) : (
            <span>{exam.questionCount} 题</span>
          )}
        </span>

        <span className="exam-today-row-status">
          <span className={`exam-pill${statusTone ? ` ${statusTone}` : ''}`}>
            {statusText}
          </span>
        </span>

        <span className="exam-today-row-cta">{action(exam)} →</span>
      </button>
    );
  };

  const nextAnswered = next?.exam.answeredCount ?? 0;
  const nextTotal = Math.max(1, next?.exam.questionCount ?? 1);
  const nextPct = Math.min(100, Math.round((nextAnswered / nextTotal) * 100));

  return (
    <div className="exam-today">
      <div className="exam-today-heading">
        <div>
          <h2>今日学习</h2>
          <p>
            {minutes
              ? `含逾期在内，共 ${dueTotal.length} 份试卷待复习 · 预计 ${minutes} 分钟`
              : '今天没有到期的复习'}
          </p>
        </div>
        <button type="button" onClick={entries.length ? onBrowse : onShelf}>
          {entries.length ? '浏览全部试卷 →' : '前往电子书出题 →'}
        </button>
      </div>

      <div className="exam-today-stats">
        <div
          className={`exam-today-stat-card${dueTotal.length > 0 ? ' is-alert' : ''}`}
        >
          <span className="exam-today-stat-label">今日复习</span>
          <div className="exam-today-stat-val">
            <strong>{dueTotal.length}</strong>
          </div>
        </div>
        <div className="exam-today-stat-card">
          <span className="exam-today-stat-label">未完成</span>
          <div className="exam-today-stat-val">
            <strong>
              {entries.filter((x) => x.exam.status === 'inProgress').length}
            </strong>
          </div>
        </div>
        <div className="exam-today-stat-card">
          <span className="exam-today-stat-label">三日内到期</span>
          <div className="exam-today-stat-val">
            <strong>
              {entries.filter((x) => x.schedule.urgency === 'upcoming').length}
            </strong>
          </div>
        </div>
        <div className="exam-today-stat-card">
          <span className="exam-today-stat-label">已交卷</span>
          <div className="exam-today-stat-val">
            <strong>
              {entries.filter((x) => x.exam.status === 'submitted').length}
            </strong>
          </div>
        </div>
        <div
          className={`exam-today-stat-card${masteryPct != null ? ' is-accent' : ''}`}
        >
          <span className="exam-today-stat-label">自评掌握率</span>
          <div className="exam-today-stat-val">
            <strong>{mastery}</strong>
          </div>
          {masteryPct != null && (
            <span className="exam-today-stat-bar" aria-hidden="true">
              <span
                className="exam-today-stat-bar-fill"
                style={{ width: `${Math.min(100, Math.max(0, masteryPct))}%` }}
              />
            </span>
          )}
        </div>
      </div>

      {next ? (
        <section className="exam-today-pick">
          <div className="exam-today-pick-main">
            <div className="exam-today-pick-badges">
              <span className="exam-pill is-accent">
                {resume
                  ? '接着上次的进度'
                  : isDue(next)
                    ? '优先复习'
                    : '下一份试卷'}
              </span>
              {next.schedule.urgency === 'overdue' && (
                <span className="exam-pill is-danger">
                  逾期 {Math.abs(next.schedule.daysUntil ?? 0)} 天
                </span>
              )}
              {next.schedule.urgency === 'today' && (
                <span className="exam-pill is-warning">今日到期</span>
              )}
            </div>
            <h3>{next.exam.sourceSectionLabel || next.exam.bookTitle}</h3>
            <p className="exam-today-pick-meta">
              {next.exam.bookTitle} · {getDifficultyLabel(next.exam.difficulty)}{' '}
              · {next.exam.questionCount} 题
            </p>
            {next.exam.status === 'inProgress' &&
              next.exam.answeredCount != null && (
                <div className="exam-today-pick-progress">
                  <span
                    className="exam-progress-track"
                    role="progressbar"
                    aria-label="已答题数"
                    aria-valuenow={nextAnswered}
                    aria-valuemin={0}
                    aria-valuemax={next.exam.questionCount || 1}
                  >
                    <span
                      className="exam-progress-fill"
                      style={{ width: `${nextPct}%` }}
                    />
                  </span>
                  <span>
                    已答 {nextAnswered} / {next.exam.questionCount}（{nextPct}
                    %）
                  </span>
                </div>
              )}
          </div>
          <button
            type="button"
            className="exam-main"
            onClick={() => onOpen(next.exam)}
          >
            {action(next.exam)} →
          </button>
        </section>
      ) : (
        <p className="exam-center-empty">
          {entries.length
            ? '已完成全部作答，可查看历史试卷或回到教材。'
            : '在电子书中选择章节即可生成第一份试卷。'}
        </p>
      )}

      {[
        { label: '今日复习', items: due },
        { label: '未完成试卷', items: unfinished },
      ].map((group) => {
        const rest = group.items.filter((x) => x !== next);
        return rest.length ? (
          <section key={group.label} className="exam-panel">
            <header className="exam-panel-head">
              <h3>
                <span>{group.label}</span>
                <span className="exam-panel-count">{rest.length}</span>
              </h3>
            </header>
            <div className="exam-panel-list">{rest.map(row)}</div>
          </section>
        ) : null;
      })}
    </div>
  );
}
