import { type KeyboardEvent, useEffect, useId, useRef, useState } from 'react';
import {
  examCodeLanguageLabel,
  examCodeLanguageOf,
  type EpubExamAnswer,
  type EpubExamGrade,
  type EpubExamQuestion,
  type EpubExamSelfReview,
  type ExamCodeLanguage,
} from './epub-exams';
import {
  choiceKeysFor,
  choiceTexts,
  type ExamChoiceLayout,
} from './exam-paper';
import { pointsOf } from './exam-paper';
import { isOptionExpected } from './exam-flow';
export { isOptionExpected } from './exam-flow';
import { ExamRichText } from './ExamRichText';

export interface ExamCodeResult {
  evaluation: {
    stage: string;
    error: string;
    passed: number;
    total: number;
    cases: Array<{
      visible: boolean;
      passed: boolean;
      stdout: string;
      stderr: string;
      expectedStdout: string | null;
    }>;
  };
  grade: EpubExamGrade;
}

interface Props {
  question: EpubExamQuestion;
  index: number;
  answer: EpubExamAnswer | undefined;
  submitted: boolean;
  busy: boolean;
  review: EpubExamSelfReview | undefined;
  grade: EpubExamGrade | undefined;
  codeResult?: ExamCodeResult;
  codeBusy?: boolean;
  showPrompt: boolean;
  showAnswer: boolean;
  onAnswer: (value: EpubExamAnswer) => void;
  onReview: (value: EpubExamSelfReview) => void;
  onRunCode: () => void;
  onOpenInCodeLab?: (
    language: ExamCodeLanguage,
    source: string,
    title: string,
  ) => void;
  onOverride: (earned: number) => void;
  variant?: 'leaf' | 'paper';
  sectionNumber?: number;
  showItemPoints?: boolean;
  choiceLayout?: ExamChoiceLayout;
  choiceKeys?: Array<string | null>;
  answerLines?: number;
  focused?: boolean;
  onOpenSource?: (href: string) => void;
  onZoomQuestion?: (id: string) => void;
  onFocus?: (id: string) => void;
  reviewExpandSignal?: { open: boolean; version: number };
}

function typeLabel(
  type: EpubExamQuestion['type'],
  codeLang?: ExamCodeLanguage,
) {
  if (type === 'cProgramming') {
    if (codeLang === 'python') return 'Python 编程题';
    if (codeLang === 'cpp') return 'C++ 编程题';
    if (codeLang === 'r') return 'R 编程题';
    return 'C 编程题';
  }
  return {
    singleChoice: '单选题',
    multipleChoice: '多选题',
    trueFalse: '判断题',
    shortAnswer: '简答题',
    comprehensive: '综合题',
    engineering: '工程应用题',
  }[type];
}

function formatCodeLabExportSource(
  question: EpubExamQuestion,
  index: number,
  lang: ExamCodeLanguage,
  codeValue: string,
): string {
  const commentPrefix = lang === 'python' || lang === 'r' ? '# ' : '// ';
  const promptLines = question.prompt
    .trim()
    .split('\n')
    .slice(0, 8)
    .map((line) => `${commentPrefix}${line}`);
  const sampleLines = (question.codeSpec?.cases ?? [])
    .filter((item) => !item.hidden)
    .slice(0, 2)
    .flatMap((item, idx) => [
      `${commentPrefix}公开样例 ${idx + 1} 输入: ${item.stdin.replace(/\n/g, ' \\n ')}`,
      `${commentPrefix}公开样例 ${idx + 1} 输出: ${item.expectedStdout.replace(/\n/g, ' \\n ')}`,
    ]);
  const header = [
    `${commentPrefix}试卷第 ${index + 1} 题（${examCodeLanguageLabel(lang)}）`,
    ...promptLines,
    ...sampleLines,
    '',
  ].join('\n');
  return `${header}${codeValue}`;
}

function applyCodeEditorKeyDown(
  event: KeyboardEvent<HTMLTextAreaElement>,
  currentValue: string,
  onChange: (nextValue: string) => void,
) {
  const el = event.currentTarget;
  const start = el.selectionStart ?? 0;
  const end = el.selectionEnd ?? start;

  if (event.key === 'Tab') {
    event.preventDefault();
    const indent = '    ';
    if (start === end && !event.shiftKey) {
      const next =
        currentValue.slice(0, start) + indent + currentValue.slice(end);
      onChange(next);
      requestAnimationFrame(() => {
        el.selectionStart = el.selectionEnd = start + indent.length;
      });
      return;
    }

    const lineStart = currentValue.lastIndexOf('\n', start - 1) + 1;
    const rawLineEnd = currentValue.indexOf('\n', end);
    const lineEnd = rawLineEnd === -1 ? currentValue.length : rawLineEnd;
    const block = currentValue.slice(lineStart, lineEnd);
    const lines = block.split('\n');
    let firstDelta = 0;
    let totalDelta = 0;

    const updated = lines.map((line, idx) => {
      if (event.shiftKey) {
        const match = line.match(/^( {1,4}|\t)/);
        if (!match) return line;
        const removed = match[1].length;
        if (idx === 0) firstDelta = -removed;
        totalDelta -= removed;
        return line.slice(removed);
      }
      if (idx === 0) firstDelta = indent.length;
      totalDelta += indent.length;
      return indent + line;
    });

    const next =
      currentValue.slice(0, lineStart) +
      updated.join('\n') +
      currentValue.slice(lineEnd);
    onChange(next);
    requestAnimationFrame(() => {
      el.selectionStart = Math.max(lineStart, start + firstDelta);
      el.selectionEnd = Math.max(lineStart, end + totalDelta);
    });
    return;
  }

  if (event.key === 'Enter') {
    const lineStart = currentValue.lastIndexOf('\n', start - 1) + 1;
    const beforeCursor = currentValue.slice(lineStart, start);
    const indentMatch = beforeCursor.match(/^[ \t]+/);
    if (!indentMatch) return;
    event.preventDefault();
    const indent = indentMatch[0];
    const next =
      currentValue.slice(0, start) + '\n' + indent + currentValue.slice(end);
    onChange(next);
    requestAnimationFrame(() => {
      const caret = start + 1 + indent.length;
      el.selectionStart = el.selectionEnd = caret;
    });
  }
}

export default function EpubExamQuestion(props: Props) {
  const leafRef = useRef<HTMLElement>(null);
  const { question, answer, submitted, busy, grade } = props;
  const fieldId = useId();
  const isPaper = props.variant === 'paper';
  const [paperReviewOpen, setPaperReviewOpen] = useState(false);
  const [scoreError, setScoreError] = useState('');
  const lastExpandVersionRef = useRef(-1);

  useEffect(() => {
    if (
      props.reviewExpandSignal &&
      props.reviewExpandSignal.version !== lastExpandVersionRef.current
    ) {
      lastExpandVersionRef.current = props.reviewExpandSignal.version;
      setPaperReviewOpen(props.reviewExpandSignal.open);
    }
  }, [props.reviewExpandSignal]);
  const choices = choiceTexts(question);
  const choiceKeys =
    props.choiceKeys ?? choiceKeysFor(question.type, choices.length);
  const codeLang = examCodeLanguageOf(question);
  const codeLangLabel = examCodeLanguageLabel(codeLang);
  const isSubjective = [
    'shortAnswer',
    'comprehensive',
    'engineering',
    'cProgramming',
  ].includes(question.type);
  const isUntouchedStarter =
    question.type === 'cProgramming' &&
    typeof answer !== 'string' &&
    Boolean(question.codeSpec?.starterCode);
  const codeValue =
    typeof answer === 'string'
      ? answer
      : question.type === 'cProgramming'
        ? submitted
          ? ''
          : (question.codeSpec?.starterCode ?? '')
        : '';

  const renderReviewContent = () => (
    <>
      <div className="epub-exam-ai-solution">
        <strong>参考答案与解析</strong>
        {question.type === 'cProgramming' ? (
          <pre>
            {Array.isArray(question.answer)
              ? question.answer.join('、')
              : question.answer}
          </pre>
        ) : (
          <p>
            <ExamRichText
              text={
                Array.isArray(question.answer)
                  ? question.answer.join('、')
                  : question.answer
              }
            />
          </p>
        )}
        <p>
          <ExamRichText text={question.explanation} />
        </p>
      </div>
      {!!question.rubric?.length && (
        <div className="epub-exam-rubric">
          <strong>评分细则</strong>
          {question.rubric.map((item, idx) => (
            <div key={idx}>
              {item.criterion}
              <span>{item.points} 分</span>
            </div>
          ))}
        </div>
      )}
      {grade && (
        <div className="epub-exam-grade">
          <strong>
            {grade.provisional ? '建议得分' : '得分'}：{grade.earned} /{' '}
            {grade.maximum}
          </strong>
          <p>{grade.feedback}</p>
        </div>
      )}
      {!grade && isSubjective && <p>待评阅</p>}
      {isSubjective && question.type !== 'cProgramming' && (
        <label className="exam-override">
          {grade ? '人工调整' : '人工评分'}
          <input
            type="number"
            key={grade?.earned ?? 'empty'}
            disabled={busy}
            min="0"
            max={grade?.maximum ?? pointsOf(question)}
            step="0.5"
            defaultValue={grade?.earned ?? ''}
            onKeyDown={(event) => {
              if (event.key === 'Enter') event.currentTarget.blur();
            }}
            onBlur={(event) => {
              const field = event.currentTarget;
              const value = field.valueAsNumber;
              const ceiling = grade?.maximum ?? pointsOf(question);
              const edited = field.value !== field.defaultValue;
              field.value = field.defaultValue;
              if (!edited) return;
              if (!Number.isFinite(value) || value < 0 || value > ceiling) {
                setScoreError(`请输入 0 到 ${ceiling} 之间的分数`);
                return;
              }
              setScoreError('');
              if (value !== grade?.earned) props.onOverride(value);
            }}
          />{' '}
          / {grade?.maximum ?? pointsOf(question)} 分{' '}
          {scoreError && <span role="alert">{scoreError}</span>}
        </label>
      )}
      <div className="epub-exam-review-segmented">
        <span className="epub-exam-review-label">掌握度：</span>
        {(
          [
            ['mastered', '✓ 掌握'],
            ['partial', '◐ 部分'],
            ['review', '✗ 需复习'],
          ] as const
        ).map(([value, label]) => (
          <button
            key={value}
            type="button"
            className={`epub-exam-seg-btn is-${value}${props.review === value ? ' is-active' : ''}`}
            aria-pressed={props.review === value}
            onClick={() => props.onReview(value)}
            disabled={busy}
          >
            {label}
          </button>
        ))}
      </div>
    </>
  );

  const paper = (
    <article
      ref={leafRef}
      className={`${isPaper ? 'exam-paper-item' : 'epub-exam-leaf'}${isPaper && props.focused ? ' is-focused' : ''}`}
      id={props.showPrompt ? `exam-question-${fieldId}` : undefined}
      data-question-id={question.id}
      onClick={props.onFocus ? () => props.onFocus?.(question.id) : undefined}
      onFocusCapture={
        props.onFocus ? () => props.onFocus?.(question.id) : undefined
      }
    >
      {props.showPrompt && (
        <>
          {props.onZoomQuestion && (
            <button
              type="button"
              className="exam-zoom-one"
              aria-label={`聚焦第 ${props.index + 1} 题`}
              title="聚焦此题 · F"
              onClick={(event) => {
                event.stopPropagation();
                props.onZoomQuestion?.(question.id);
              }}
            >
              <svg
                viewBox="0 0 16 16"
                width="15"
                height="15"
                stroke="currentColor"
                fill="none"
                strokeWidth="1.4"
                aria-hidden="true"
              >
                <path d="M2 6V2h4m4 0h4v4m0 4v4h-4m-4 0H2v-4" />
                <circle cx="8" cy="8" r="2" />
              </svg>
            </button>
          )}
          {isPaper ? (
            <h3 className="exam-paper-prompt">
              <span className="exam-paper-number">
                {props.sectionNumber ?? props.index + 1}.
              </span>
              <span className="exam-paper-prompt-body">
                {props.showItemPoints && (
                  <span className="exam-paper-points">
                    （{pointsOf(question)}分）
                  </span>
                )}
                <ExamRichText text={question.prompt} />
              </span>
            </h3>
          ) : (
            <>
              <header className="epub-exam-leaf-header">
                <div className="epub-exam-leaf-header-left">
                  <span className="epub-exam-q-badge">
                    第 {props.index + 1} 题
                  </span>
                  <span className="epub-exam-q-type">
                    {typeLabel(question.type, codeLang)}
                  </span>
                </div>
                <span className="epub-exam-q-points">
                  {pointsOf(question)} 分
                </span>
              </header>
              <h2 className="epub-exam-leaf-prompt">
                <ExamRichText text={question.prompt} />
              </h2>
            </>
          )}
          {!!question.sourceRefs?.length && (!isPaper || submitted) && (
            <div className="epub-exam-leaf-sources">
              来源：
              {question.sourceRefs.map((ref, index) =>
                props.onOpenSource && ref.href && ref.href !== 'manual' ? (
                  <button
                    type="button"
                    className="exam-source-link"
                    key={index}
                    onClick={(e) => {
                      e.stopPropagation();
                      props.onOpenSource?.(ref.href);
                    }}
                  >
                    {ref.label}
                  </button>
                ) : (
                  <span key={index}>{ref.label} </span>
                ),
              )}
            </div>
          )}
          {question.codeSpec && (
            <div className="epub-exam-code-samples">
              <strong>公开样例</strong>
              {(question.codeSpec.cases ?? [])
                .filter((item) => !item.hidden)
                .map((item, idx) => (
                  <div key={idx}>
                    <span>样例 {idx + 1}</span>
                    <pre>
                      输入：{item.stdin || '（空）'}
                      {'\n'}输出：{item.expectedStdout || '（空）'}
                    </pre>
                  </div>
                ))}
            </div>
          )}
        </>
      )}
      {props.showAnswer && (
        <div className="epub-exam-leaf-answer">
          {!props.showPrompt && (
            <header className="epub-exam-leaf-header">
              <div className="epub-exam-leaf-header-left">
                <span className="epub-exam-q-badge">
                  第 {props.index + 1} 题 · 作答
                </span>
                <span className="epub-exam-q-type">
                  {typeLabel(question.type)}
                </span>
              </div>
              <span className="epub-exam-q-points">
                {pointsOf(question)} 分
              </span>
            </header>
          )}
          {isSubjective ? (
            <>
              <label
                className="epub-exam-answer-label"
                htmlFor={`exam-answer-${fieldId}`}
              >
                <span>
                  {question.type === 'cProgramming'
                    ? `${codeLangLabel} 源代码`
                    : '你的作答'}
                </span>
                {isUntouchedStarter && !submitted ? (
                  <span className="epub-exam-code-untouched-hint">
                    当前为起始模板（修改后计为已作答）
                  </span>
                ) : (
                  typeof answer === 'string' &&
                  answer.trim().length > 0 && (
                    <span className="epub-exam-answer-chars">
                      {answer.trim().length} 字
                    </span>
                  )
                )}
              </label>
              <textarea
                id={`exam-answer-${fieldId}`}
                className={
                  question.type === 'cProgramming'
                    ? 'epub-exam-code-editor'
                    : isPaper
                      ? 'exam-paper-answer-editor'
                      : 'epub-exam-answer-editor'
                }
                style={
                  isPaper && question.type !== 'cProgramming'
                    ? {
                        minHeight: Math.max(96, (props.answerLines || 4) * 24),
                      }
                    : undefined
                }
                placeholder={
                  submitted
                    ? ''
                    : question.type === 'cProgramming'
                      ? `在此编写 ${codeLangLabel} 代码，支持 Tab 缩进与运行公开样例…`
                      : '在此写下你的思路与作答，支持 $...$ 公式实时预览…'
                }
                spellCheck={question.type !== 'cProgramming'}
                value={codeValue}
                onChange={(event) => props.onAnswer(event.target.value)}
                onKeyDown={
                  question.type === 'cProgramming'
                    ? (event) =>
                        applyCodeEditorKeyDown(event, codeValue, (next) =>
                          props.onAnswer(next),
                        )
                    : undefined
                }
                disabled={submitted || busy}
                rows={question.type === 'cProgramming' ? 15 : 6}
              />
              {question.type !== 'cProgramming' &&
                typeof answer === 'string' &&
                answer.includes('$') && (
                  <div className="epub-exam-math-preview">
                    <span className="epub-exam-math-preview-label">
                      公式渲染预览
                    </span>
                    <ExamRichText text={answer} />
                  </div>
                )}
              {question.type === 'cProgramming' && (
                <>
                  <div className="epub-exam-code-actions">
                    <button
                      type="button"
                      className="epub-exam-code-run"
                      onClick={props.onRunCode}
                      disabled={props.codeBusy || busy || !codeValue.trim()}
                    >
                      {props.codeBusy
                        ? '正在运行测试…'
                        : submitted
                          ? '查看全部测试'
                          : '运行公开样例'}
                    </button>
                    {props.onOpenInCodeLab && (
                      <button
                        type="button"
                        className="epub-exam-code-lab-btn"
                        title={`在编辑器（${codeLangLabel}）中打开调试`}
                        onClick={() =>
                          props.onOpenInCodeLab?.(
                            codeLang,
                            formatCodeLabExportSource(
                              question,
                              props.index,
                              codeLang,
                              codeValue,
                            ),
                            `第 ${props.index + 1} 题（${codeLangLabel}）`,
                          )
                        }
                      >
                        在编辑器中调试
                      </button>
                    )}
                  </div>
                  {props.codeResult && (
                    <div className="epub-exam-code-results" role="status">
                      <strong>
                        {props.codeResult.evaluation?.error ||
                          `通过 ${props.codeResult.evaluation?.passed ?? 0} / ${props.codeResult.evaluation?.total ?? 0} 个测试`}
                      </strong>
                      {(props.codeResult.evaluation?.cases ?? []).map(
                        (item, idx) => (
                          <div
                            key={idx}
                            className={item.passed ? 'is-passed' : 'is-failed'}
                          >
                            {item.visible ? '公开' : '隐藏'}用例 {idx + 1}：
                            {item.passed ? '通过' : '未通过'}
                            {item.visible && !item.passed && (
                              <pre>
                                实际输出：{item.stdout || '（空）'}
                                {'\n'}预期输出：
                                {item.expectedStdout || '（空）'}
                                {'\n'}
                                {item.stderr}
                              </pre>
                            )}
                          </div>
                        ),
                      )}
                    </div>
                  )}
                </>
              )}
            </>
          ) : (
            <div
              className={
                isPaper
                  ? `exam-paper-options is-${props.choiceLayout ?? 'stack'}`
                  : 'epub-exam-options-grid'
              }
            >
              {choices.map((option, optionIndex) => {
                const choiceKey = choiceKeys[optionIndex] ?? null;
                const selected =
                  question.type === 'multipleChoice'
                    ? Array.isArray(answer) && answer.includes(option)
                    : answer === option;
                const expectedOpt =
                  submitted &&
                  isOptionExpected(option, choiceKey, question.answer);
                const statusClass = submitted
                  ? expectedOpt
                    ? ' is-correct'
                    : selected
                      ? ' is-wrong'
                      : ''
                  : '';
                return (
                  <label
                    key={`${question.id}-${optionIndex}`}
                    className={`${isPaper ? 'exam-paper-option' : 'epub-exam-option-item'}${selected ? ' is-selected' : ''}${statusClass}`}
                  >
                    <input
                      className="exam-option-native"
                      type={
                        question.type === 'multipleChoice'
                          ? 'checkbox'
                          : 'radio'
                      }
                      name={`exam-${fieldId}`}
                      checked={selected}
                      disabled={submitted || busy}
                      onChange={() => {
                        if (question.type === 'multipleChoice')
                          props.onAnswer(
                            selected
                              ? (answer as string[]).filter(
                                  (value) => value !== option,
                                )
                              : [
                                  ...(Array.isArray(answer) ? answer : []),
                                  option,
                                ],
                          );
                        else props.onAnswer(option);
                      }}
                    />
                    {choiceKey ? (
                      <span
                        className={`exam-option-key${question.type === 'multipleChoice' ? ' is-multi' : ''}`}
                      >
                        <span aria-hidden="true">{choiceKey}</span>
                        <span className="exam-sr-only">{`${choiceKey}.`}</span>
                      </span>
                    ) : question.type === 'trueFalse' ? (
                      <span
                        className="exam-option-key is-tf"
                        aria-hidden="true"
                      >
                        {optionIndex === 0 ? '✓' : '×'}
                      </span>
                    ) : null}
                    <span
                      className={
                        isPaper
                          ? 'exam-paper-option-text'
                          : 'epub-exam-option-text'
                      }
                    >
                      <ExamRichText text={option} />
                    </span>
                    <span className="exam-option-mark" aria-hidden="true">
                      {submitted && expectedOpt ? (
                        <svg
                          width="14"
                          height="14"
                          viewBox="0 0 20 20"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="2.3"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        >
                          <path d="M4.5 10.5 8.2 14.2 15.5 6.5" />
                        </svg>
                      ) : submitted && selected && !expectedOpt ? (
                        <svg
                          width="13"
                          height="13"
                          viewBox="0 0 20 20"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="2.2"
                          strokeLinecap="round"
                        >
                          <path d="m5.5 5.5 9 9m0-9-9 9" />
                        </svg>
                      ) : selected ? (
                        <svg
                          width="14"
                          height="14"
                          viewBox="0 0 20 20"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="2.3"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        >
                          <path d="M4.5 10.5 8.2 14.2 15.5 6.5" />
                        </svg>
                      ) : null}
                    </span>
                  </label>
                );
              })}
            </div>
          )}
          {question.type === 'multipleChoice' && (
            <small className="exam-chosen-count" aria-live="polite">
              多选 · 已选 {Array.isArray(answer) ? answer.length : 0} 项
            </small>
          )}
          {submitted && !isPaper && renderReviewContent()}
          {submitted && isPaper && (
            <details
              className="exam-paper-inline-review"
              open={paperReviewOpen}
            >
              <summary
                onClick={(event) => {
                  event.preventDefault();
                  event.stopPropagation();
                  setPaperReviewOpen((prev) => !prev);
                }}
              >
                {paperReviewOpen ? '收起参考答案与解析' : '查看参考答案与解析'}
              </summary>
              {renderReviewContent()}
            </details>
          )}
        </div>
      )}
    </article>
  );
  if (isPaper) return paper;
  return <div className="epub-exam-leaf-shell">{paper}</div>;
}
