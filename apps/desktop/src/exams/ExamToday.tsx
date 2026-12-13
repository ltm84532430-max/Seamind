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
  const action = (exam: EpubExamSummary) =>
    exam.status === 'submitted'
      ? '查看复盘'
      : exam.answeredCount === 0
        ? '开始作答'
        : '继续作答';
  const row = ({ exam, schedule }: ExamEntry) => (
    <button
      type="button"
      className="exam-today-row"
      key={exam.id}
      onClick={() => onOpen(exam)}
    >
      <span>
        <b>{exam.sourceSectionLabel || '未命名章节'}</b>
        <small>
          {exam.bookTitle} · {getDifficultyLabel(exam.difficulty)}
        </small>
      </span>
      <span>
        {exam.status !== 'submitted' && exam.answeredCount != null
          ? `已答 ${exam.answeredCount} / ${exam.questionCount}`
          : `${exam.questionCount} 题`}
      </span>
      <span className={schedule.urgency === 'overdue' ? 'is-late' : ''}>
        {schedule.urgency === 'overdue'
          ? `逾期 ${Math.abs(schedule.daysUntil ?? 0)} 天`
          : schedule.urgency === 'today'
            ? '今日到期'
            : exam.answeredCount === 0
              ? '未开始'
              : '进行中'}
      </span>
      <span>{action(exam)} →</span>
    </button>
  );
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
        {[
          ['今日复习', dueTotal.length],
          [
            '未完成',
            entries.filter((x) => x.exam.status === 'inProgress').length,
          ],
          [
            '三日内到期',
            entries.filter((x) => x.schedule.urgency === 'upcoming').length,
          ],
          [
            '已交卷',
            entries.filter((x) => x.exam.status === 'submitted').length,
          ],
          ['自评掌握率', masteryRate(entries.map((x) => x.exam))],
        ].map(([label, value]) => (
          <div key={label}>
            <span>{label}</span>
            <strong>{value}</strong>
          </div>
        ))}
      </div>
      {next ? (
        <section className="exam-today-pick">
          <div>
            <small>
              {resume
                ? '接着上次的进度'
                : isDue(next)
                  ? '优先复习'
                  : '下一份试卷'}{' '}
              {next.schedule.urgency === 'overdue'
                ? ` · 逾期 ${Math.abs(next.schedule.daysUntil ?? 0)} 天`
                : next.schedule.urgency === 'today'
                  ? ' · 今日到期'
                  : ''}
            </small>
            <h3>{next.exam.sourceSectionLabel || next.exam.bookTitle}</h3>
            <p>
              {next.exam.bookTitle} · {getDifficultyLabel(next.exam.difficulty)}{' '}
              · {next.exam.questionCount} 题
            </p>
            {next.exam.status === 'inProgress' &&
              next.exam.answeredCount != null && (
                <div>
                  <progress
                    max={next.exam.questionCount || 1}
                    value={next.exam.answeredCount}
                    aria-label="已答题数"
                  />{' '}
                  已答 {next.exam.answeredCount} / {next.exam.questionCount}
                </div>
              )}
          </div>
          <button className="exam-main" onClick={() => onOpen(next.exam)}>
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
          <section key={group.label}>
            <h3>
              {group.label} <small>{rest.length}</small>
            </h3>
            {rest.map(row)}
          </section>
        ) : null;
      })}
    </div>
  );
}
