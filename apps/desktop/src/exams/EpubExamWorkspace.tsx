import {
  Component,
  useLayoutEffect,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type {
  CSSProperties,
  ErrorInfo,
  PointerEvent as ReactPointerEvent,
  ReactNode,
} from 'react';
import type {
  EpubExam,
  EpubExamAnswer,
  EpubExamSelfReview,
  ExamCodeLanguage,
} from './epub-exams';
import { formatEpubExamDate } from './epub-exams';
import { choiceTexts, composeExamPaper } from './exam-paper';
import { ExamPaperSheet } from './ExamPaperSheet';
import EpubExamQuestion from './EpubExamQuestion';
import { ExamAnalyticsSidebar } from './ExamAnalyticsSidebar';
import {
  getDifficultyLabel,
  normalizeExam,
  useExamSession,
} from './useExamSession';
import type { PaperFilterMode } from './ExamPaperSheet';
import { examReport, isAnswerFilled, resumeId } from './exam-flow';
import { ExamResult } from './ExamResult';
import { ExamScratchpad } from './ExamScratchpad';
import {
  loadExamScratchpad,
  loadScratchpadPrefs,
  saveScratchpadPrefs,
  type ScratchpadPrefs,
} from './exam-scratchpad-store';
import './epub-exam-v2.css';
import './exam-desk.css';

export { normalizeExam };

export interface EpubExamWorkspaceProps {
  provider?: { baseUrl: string; model: string };
  examId: string;
  bookKey: string;
  onBack: () => void;
  initialExam?: EpubExam;
  active?: boolean;
  onOpenSource?: (href?: string) => void;
  onOpenInCodeLab?: (
    language: ExamCodeLanguage,
    source: string,
    title: string,
  ) => void;
  navigationRef?: { current: ((action: () => void) => void) | null };
  onExamChange?: (examId: string) => void;
  onStatusChanged?: () => void;
}

interface ExamErrorBoundaryProps {
  onBack: () => void;
  children: ReactNode;
}

interface ExamErrorBoundaryState {
  hasError: boolean;
  error: Error | null;
}

export class ExamErrorBoundary extends Component<
  ExamErrorBoundaryProps,
  ExamErrorBoundaryState
> {
  override state: ExamErrorBoundaryState = {
    hasError: false,
    error: null,
  };

  static getDerivedStateFromError(error: Error): ExamErrorBoundaryState {
    return { hasError: true, error };
  }

  override componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error(
      '[ExamErrorBoundary] Uncaught render error in exam workspace:',
      error,
      errorInfo,
    );
  }

  override render() {
    if (this.state.hasError) {
      return (
        <div className="epub-exam-workspace-shell">
          <main className="epub-exam-stage">
            <div className="epub-exam-page-error">
              <button
                type="button"
                className="epub-exam-back-btn"
                onClick={this.props.onBack}
              >
                ← 返回试卷列表
              </button>
              <h2
                style={{
                  fontSize: '1.1rem',
                  fontWeight: 600,
                  color: 'var(--exam-ink, #0f172a)',
                  margin: '16px 0 8px',
                }}
              >
                试卷加载发生异常
              </h2>
              <p
                role="alert"
                style={{
                  color: 'var(--exam-muted, #64748b)',
                  fontSize: '0.9rem',
                  marginBottom: '16px',
                }}
              >
                {this.state.error?.message || '未知渲染错误，已阻止应用白屏。'}
              </p>
              <button
                type="button"
                className="epub-exam-action-btn is-primary"
                onClick={() => {
                  this.setState({ hasError: false, error: null });
                }}
              >
                重试加载
              </button>
            </div>
          </main>
        </div>
      );
    }
    return this.props.children;
  }
}

function formatExamAnswer(answer: EpubExamAnswer | undefined): string {
  if (answer === undefined || answer === '') return '未作答';
  return Array.isArray(answer) ? answer.join('、') || '未作答' : answer;
}

function formatSelfReview(review: EpubExamSelfReview | undefined): string {
  if (review === 'mastered') return '已掌握';
  if (review === 'partial') return '部分掌握';
  if (review === 'review') return '需复习';
  return '未自评';
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  return (
    (tag === 'INPUT' &&
      !['radio', 'checkbox'].includes((target as HTMLInputElement).type)) ||
    tag === 'TEXTAREA' ||
    tag === 'SELECT'
  );
}

type View = 'paper' | 'spread' | 'workspace';
type Popup = 'check' | 'history' | 'card' | 'help' | null;
type Session = ReturnType<typeof useExamSession>;

function ExamDialog({
  children,
  close,
  title,
  side,
}: {
  children: ReactNode;
  close: () => void;
  title: string;
  side?: 'start' | 'end';
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = dialog.current;
    el?.showModal();
    return () => el?.close();
  }, []);
  return (
    <dialog
      ref={dialog}
      className={`exam-dialog ${side ? 'is-' + side : ''}`}
      aria-label={title}
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) close();
      }}
    >
      <div className="exam-dialog-content">{children}</div>
    </dialog>
  );
}

function EpubExamWorkspaceInner(props: EpubExamWorkspaceProps) {
  const session = useExamSession(props);
  const { exam, loading, error, retryLoad, goBack } = session;
  const { navigationRef } = props;
  const previousStatus = useRef(exam?.status);
  useEffect(() => {
    if (!exam) return;
    if (previousStatus.current && previousStatus.current !== exam.status)
      props.onStatusChanged?.();
    previousStatus.current = exam.status;
  }, [exam?.status, props.onStatusChanged]);
  useLayoutEffect(() => {
    if (!navigationRef) return;
    navigationRef.current = (action) => void session.openSource(action);
    return () => {
      navigationRef.current = null;
    };
  }, [navigationRef, session]);
  useEffect(() => {
    if (exam && !loading) props.onExamChange?.(exam.id);
  }, [exam, loading, props.onExamChange]);
  if (loading || !exam || !exam.questions.length)
    return (
      <div className="epub-exam-workspace-shell exam-desk">
        <div className="exam-fallback" role="status">
          {loading ? (
            '正在载入试卷…'
          ) : (
            <>
              <p>{error || '这份试卷暂时没有题目。'}</p>
              <button onClick={() => void goBack()}>返回试卷</button>
              <button onClick={retryLoad}>重新载入</button>
            </>
          )}
        </div>
      </div>
    );
  return (
    <ExamDesk
      key={`${exam.id}-${exam.attempts.length}-${exam.status}`}
      exam={exam}
      session={session}
      active={props.active ?? true}
      onOpenSource={props.onOpenSource}
      onOpenInCodeLab={props.onOpenInCodeLab}
    />
  );
}

function ExamDesk({
  exam,
  session,
  active,
  onOpenSource,
  onOpenInCodeLab,
}: {
  exam: EpubExam;
  session: Session;
  active: boolean;
  onOpenSource?: (href?: string) => void;
  onOpenInCodeLab?: (
    language: ExamCodeLanguage,
    source: string,
    title: string,
  ) => void;
}) {
  const {
    answers,
    grades,
    selfReviews,
    bookStats,
    saveState,
    busy,
    codeBusyId,
    codeResults,
    navigationBusy,
    gradingBusy,
    gradingError,
    codeError,
    error,
    editAnswer,
    editReview,
    runCode,
    overrideGrade,
    gradeSubjective,
    submitExam,
    restartExam,
    deleteExam,
    goBack,
    retrySave,
  } = session;
  const submitted = exam.status === 'submitted';
  const attempt = exam.attempts.length + 1;
  const paper = useMemo(
    () =>
      composeExamPaper(exam.questions, {
        bookTitle: exam.bookTitle,
        scopeLabel: exam.sourceSectionLabel || exam.scope?.label || '',
      }),
    [exam],
  );
  const items = useMemo(() => paper.sections.flatMap((s) => s.items), [paper]);
  const ids = useMemo(() => items.map((item) => item.question.id), [items]);
  const positionKey = `seamind.exam.position:${exam.bookKey}:${exam.id}:${attempt}`;
  const [current, setCurrent] = useState(() =>
    submitted
      ? ids[0]
      : resumeId(
          items,
          answers,
          typeof window === 'undefined'
            ? null
            : window.localStorage.getItem(positionKey),
        ),
  );
  const [view, setView] = useState<View>('paper');
  const [filter, setFilter] = useState<PaperFilterMode>('all');
  const [wide, setWide] = useState(() => {
    if (typeof window === 'undefined') return true;
    try {
      return window.localStorage.getItem('seamind.exam.wideWidth') !== '0';
    } catch {
      return true;
    }
  });
  const [white, setWhite] = useState(false);
  const [scratchpadOpen, setScratchpadOpen] = useState(false);
  const [scratchpadPrefs, setScratchpadPrefs] = useState<ScratchpadPrefs>(() =>
    loadScratchpadPrefs(),
  );
  const [hasScratchpadStrokes, setHasScratchpadStrokes] = useState(() =>
    Object.values(loadExamScratchpad(exam.bookKey, exam.id).pages).some(
      (list) => list.length > 0,
    ),
  );
  const [popup, setPopup] = useState<Popup>(null);
  const [hiddenCard, setHiddenCard] = useState(false);
  const [width, setWidth] = useState(1200);
  const [focus, setFocus] = useState<{
    id: string;
    scroll: number;
    queue?: string[];
  } | null>(null);
  const [jump, setJump] = useState(() =>
    !submitted && current !== ids[0] ? 1 : 0,
  );
  const desk = useRef<HTMLDivElement>(null);
  const main = useRef<HTMLElement>(null);
  const toolbar = useRef<HTMLElement>(null);
  const restoring = useRef<number | null>(null);
  const cardOpen = !focus && width >= 900 && !hiddenCard;
  const pageSize =
    view === 'spread' && !focus && width - (cardOpen ? 244 : 0) >= 980 ? 2 : 1;
  const index = Math.max(0, ids.indexOf(current));
  const first = index - (index % pageSize);
  const remaining = ids.filter((id) => !isAnswerFilled(answers[id]));
  const report = useMemo(
    () => examReport(items, answers, grades, selfReviews),
    [items, answers, grades, selfReviews],
  );
  const navigation = focus?.queue ?? ids;
  const position = navigation.indexOf(current);
  const close = () => setPopup(null);
  const paperScroller = () =>
    main.current?.querySelector<HTMLElement>(
      '.exam-paper-host:not([hidden]) .exam-paper-scroll',
    );
  const closeMenus = () =>
    toolbar.current
      ?.querySelectorAll('details[open]')
      .forEach((menu) => menu.removeAttribute('open'));
  const jumpTo = (id: string) => {
    if (!id) return;
    close();
    if (focus?.queue && !focus.queue.includes(id))
      setFocus({ ...focus, queue: undefined });
    if (!focus && filter !== 'all') setFilter('all');
    setCurrent(id);
    setJump((n) => n + 1);
  };
  const advance = (direction: number) =>
    jumpTo(navigation[position + direction]);
  const nextEmpty = () => {
    const pending = submitted ? report.unreviewed : remaining;
    const target = pending.find((id) => ids.indexOf(id) > index) ?? pending[0];
    if (target) jumpTo(target);
  };
  const zoom = (id: string, queue?: string[]) => {
    setFocus({
      id: current,
      scroll:
        paperScroller()?.scrollTop ??
        main.current?.querySelector('.epub-exam-leaf')?.scrollTop ??
        0,
      queue,
    });
    setCurrent(id);
    setJump((n) => n + 1);
  };
  const unzoom = () => {
    if (!focus) return;
    restoring.current = focus.scroll;
    setCurrent(focus.id);
    setFocus(null);
    setJump((n) => n + 1);
  };
  const chooseView = (mode: View) => {
    setView(mode);
    setFilter('all');
    closeMenus();
    setJump((n) => n + 1);
  };
  const showResults = () => {
    closeMenus();
    setFocus(null);
    setView('paper');
    setFilter('all');
    restoring.current = 0;
    setCurrent(ids[0]);
    setJump((n) => n + 1);
  };
  useLayoutEffect(() => {
    const el = desk.current;
    if (!el) return;
    const measure = () => {
      if (el.clientWidth) setWidth(el.clientWidth);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    if (!submitted) window.localStorage.setItem(positionKey, current);
  }, [submitted, positionKey, current]);
  const lastJump = useRef(0);
  useLayoutEffect(() => {
    const el = main.current;
    const scroller = paperScroller();
    const navigating = lastJump.current !== jump;
    lastJump.current = jump;
    // On resize keep the same question in view, but leave an overview at the top alone.
    if (!navigating && !scroller?.scrollTop) return;
    if (desk.current?.clientWidth && desk.current.clientWidth !== width) {
      lastJump.current = -1;
      return;
    }
    const offset = restoring.current;
    restoring.current = null;
    if (scroller) {
      if (offset !== null) {
        scroller.scrollTop = offset;
        return;
      }
      const target = Array.from(
        scroller.querySelectorAll<HTMLElement>('.exam-paper-item'),
      ).find((el) => el.dataset.questionId === current);
      if (!target) return;
      const top = scroller.getBoundingClientRect().top;
      const sticky =
        scroller
          .querySelector('.exam-paper-sticky-bar')
          ?.getBoundingClientRect().height ?? 0;
      scroller.scrollTop +=
        target.getBoundingClientRect().top - top - sticky - 22;
    } else {
      el?.querySelectorAll<HTMLElement>('.epub-exam-leaf').forEach((leaf) => {
        leaf.scrollTop = offset ?? 0;
      });
    }
    // A change to current alone is also produced by manual scrolling.
  }, [jump, width, hiddenCard, wide]);
  useEffect(() => {
    if (!active) return;
    const outside = (event: Event) => {
      if (
        event.target instanceof Node &&
        !toolbar.current?.contains(event.target)
      )
        closeMenus();
    };
    const key = (event: KeyboardEvent) => {
      if (
        popup ||
        (event.target instanceof Element &&
          event.target.closest('.exam-rail, .exam-lib-dialog')) ||
        event.defaultPrevented ||
        event.isComposing ||
        event.ctrlKey ||
        event.metaKey ||
        event.altKey ||
        desk.current?.offsetWidth === 0
      )
        return;
      if (event.key === 'Escape') {
        if (toolbar.current?.querySelector('details[open]')) closeMenus();
        else if (scratchpadOpen && scratchpadPrefs.dock === 'expanded') {
          event.preventDefault();
          updateScratchpadPrefs({ dock: 'right' });
        } else if (focus) {
          event.preventDefault();
          unzoom();
        }
        return;
      }
      if (
        event.target instanceof Element &&
        event.target.closest('.exam-scratchpad')
      ) {
        return;
      }
      if (
        isEditableTarget(event.target) ||
        toolbar.current?.querySelector('details[open]')
      )
        return;
      const pressed = event.key.toLowerCase();
      if (pressed === 'w') {
        event.preventDefault();
        toggleScratchpad();
        return;
      }
      if (pressed === 'f') {
        event.preventDefault();
        if (focus) unzoom();
        else zoom(current);
        return;
      }
      if (pressed === 'j' || pressed === 'k') {
        event.preventDefault();
        advance(pressed === 'j' ? 1 : -1);
        return;
      }
      if (['arrowleft', 'arrowright'].includes(pressed)) {
        event.preventDefault();
        if (pageSize === 2)
          jumpTo(ids[first + (pressed === 'arrowright' ? 2 : -2)]);
        else advance(pressed === 'arrowright' ? 1 : -1);
        return;
      }
      if (submitted || busy || event.repeat || !/^([1-4]|[a-d])$/.test(pressed))
        return;
      const question = items[index].question;
      const option =
        choiceTexts(question)[
          'abcd'.includes(pressed)
            ? 'abcd'.indexOf(pressed)
            : Number(pressed) - 1
        ];
      if (!option) return;
      event.preventDefault();
      const value = answers[current];
      if (question.type === 'multipleChoice') {
        const list = Array.isArray(value) ? value : [];
        editAnswer(
          current,
          list.includes(option)
            ? list.filter((v) => v !== option)
            : [...list, option],
        );
      } else editAnswer(current, option);
    };
    const before = () => {
      if (view === 'paper' && !focus)
        document.documentElement.dataset.printExam = 'paper';
    };
    const after = () => {
      delete document.documentElement.dataset.printExam;
    };
    window.addEventListener('beforeprint', before);
    window.addEventListener('afterprint', after);
    document.addEventListener('pointerdown', outside);
    window.addEventListener('keydown', key);
    return () => {
      window.removeEventListener('beforeprint', before);
      window.removeEventListener('afterprint', after);
      document.removeEventListener('pointerdown', outside);
      window.removeEventListener('keydown', key);
      after();
    };
  });
  const nav = (
    <ExamAnalyticsSidebar
      paper={paper}
      activeId={current}
      answers={answers}
      submitted={submitted}
      reviews={selfReviews}
      grades={grades}
      onPick={jumpTo}
      onNext={nextEmpty}
      onClose={() => (popup ? close() : setHiddenCard(true))}
    />
  );
  useEffect(() => {
    setHasScratchpadStrokes(
      Object.values(loadExamScratchpad(exam.bookKey, exam.id).pages).some(
        (list) => list.length > 0,
      ),
    );
  }, [exam.bookKey, exam.id]);

  const updateScratchpadPrefs = (patch: Partial<ScratchpadPrefs>) => {
    setScratchpadPrefs((prev) => {
      const next = { ...prev, ...patch };
      saveScratchpadPrefs(next);
      return next;
    });
  };

  const toggleScratchpad = () => {
    setScratchpadOpen((open) => {
      const next = !open;
      if (next && scratchpadPrefs.dock === 'right' && width < 1280) {
        setHiddenCard(true);
      }
      return next;
    });
  };

  const handleScratchpadResizeStart = (
    event: ReactPointerEvent<HTMLDivElement>,
  ) => {
    if (event.button !== 0 || scratchpadPrefs.dock === 'expanded') return;
    event.preventDefault();
    const isRight = scratchpadPrefs.dock === 'right';
    const startCoord = isRight ? event.clientX : event.clientY;
    const startSize = scratchpadPrefs.size;
    let latestSize = startSize;

    const onMove = (moveEvent: PointerEvent) => {
      const delta =
        startCoord - (isRight ? moveEvent.clientX : moveEvent.clientY);
      latestSize = isRight
        ? Math.max(260, Math.min(720, Math.round(startSize + delta)))
        : Math.max(180, Math.min(560, Math.round(startSize + delta)));
      setScratchpadPrefs((prev) => ({ ...prev, size: latestSize }));
    };

    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      saveScratchpadPrefs({ ...scratchpadPrefs, size: latestSize });
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  const toggleCard = () => {
    if (focus || width < 900) setPopup('card');
    else setHiddenCard(!hiddenCard);
  };
  const jumpToSource = onOpenSource
    ? (href: string) => void session.openSource(() => onOpenSource(href))
    : undefined;
  const renderQuestion = (slot: number, answerOnly = false) => {
    const item = items[slot];
    if (!item) return null;
    const q = item.question;
    return (
      <EpubExamQuestion
        key={q.id + String(answerOnly)}
        index={slot}
        question={q}
        onOpenSource={jumpToSource}
        answer={answers[q.id]}
        review={selfReviews[q.id]}
        grade={grades[q.id]}
        busy={busy || session.updatingGrade}
        submitted={submitted}
        codeBusy={Boolean(codeBusyId)}
        codeResult={codeResults[q.id]}
        showAnswer={!!focus || view === 'spread' || answerOnly}
        showPrompt={!answerOnly}
        focused={q.id === current}
        onFocus={setCurrent}
        onAnswer={(value) => editAnswer(q.id, value)}
        onReview={(value) => editReview(q.id, value)}
        onRunCode={() => void runCode(q.id)}
        onOpenInCodeLab={onOpenInCodeLab}
        onOverride={(value) => void overrideGrade(q.id, value)}
      />
    );
  };
  const remainingLabel = remaining.length
    ? `剩余 ${remaining.length} 题未答`
    : '全部已答';
  const toggleMenu = (event: React.SyntheticEvent<HTMLDetailsElement>) => {
    const el = event.currentTarget;
    if (el.open)
      toolbar.current?.querySelectorAll('details[open]').forEach((menu) => {
        if (menu !== el) menu.removeAttribute('open');
      });
  };

  return (
    <div
      ref={desk}
      className={`epub-exam-workspace-shell exam-desk${focus ? ' is-zoomed' : ''}${cardOpen ? ' has-card' : ''}${scratchpadOpen ? ` has-scratchpad-${scratchpadPrefs.dock}` : ''}`}
      style={
        scratchpadOpen && scratchpadPrefs.dock !== 'expanded'
          ? ({
              '--exam-sp-size': `${scratchpadPrefs.size}px`,
            } as CSSProperties)
          : undefined
      }
    >
      <header className="exam-tools" ref={toolbar}>
        <button
          type="button"
          onClick={focus ? unzoom : () => void goBack()}
          disabled={!focus && navigationBusy}
          className="exam-back"
        >
          {focus ? '← 卷面' : '← 试卷'}
        </button>
        <div className="exam-breadcrumb">
          <span>{exam.bookTitle}</span>
          <strong title={paper.scopeLabel}>
            {paper.scopeLabel || '当前试卷'}
          </strong>
        </div>
        <small className="exam-round">
          第 {attempt} 次 · {submitted ? '已交卷' : '未交卷'}
        </small>
        <span role="status" className={`exam-save is-${saveState}`}>
          {saveState === 'saving'
            ? '保存中…'
            : saveState === 'failed'
              ? '保存失败'
              : saveState === 'saved'
                ? '已保存'
                : submitted
                  ? '已交卷'
                  : '自动保存'}
        </span>
        {submitted && !focus && <button onClick={showResults}>成绩</button>}
        <button
          type="button"
          aria-pressed={scratchpadOpen}
          title="打开 / 收起鼠标手写草稿白板 · W"
          onClick={toggleScratchpad}
        >
          白板
          {hasScratchpadStrokes && (
            <i className="exam-scratchpad-toggle-dot" aria-hidden="true" />
          )}
        </button>
        <button
          onClick={toggleCard}
          aria-expanded={cardOpen || popup === 'card'}
        >
          答题卡
        </button>
        <button
          type="button"
          className="exam-focus-toggle"
          title="聚焦当前题 · F"
          onClick={focus ? unzoom : () => zoom(current)}
        >
          {focus ? '退出聚焦' : '聚焦'}
        </button>
        {!focus && (
          <details onToggle={toggleMenu}>
            <summary>视图</summary>
            <div className="exam-menu">
              {(
                [
                  ['paper', '整卷'],
                  ['spread', '左右翻页'],
                  ['workspace', '分栏'],
                ] as const
              ).map(([mode, label]) => (
                <button
                  key={mode}
                  aria-pressed={view === mode}
                  onClick={() => chooseView(mode)}
                >
                  {label}
                </button>
              ))}
              {view === 'paper' && (
                <>
                  <hr />
                  <button
                    aria-pressed={wide}
                    onClick={() =>
                      setWide((prev) => {
                        const next = !prev;
                        try {
                          window.localStorage.setItem(
                            'seamind.exam.wideWidth',
                            next ? '1' : '0',
                          );
                        } catch {
                          // Ignore unavailable storage.
                        }
                        return next;
                      })
                    }
                  >
                    宽幅卷面
                  </button>
                  <button aria-pressed={white} onClick={() => setWhite(!white)}>
                    仿真白纸
                  </button>
                  <button
                    onClick={() => {
                      closeMenus();
                      window.print();
                    }}
                  >
                    打印 / 导出 PDF
                  </button>
                </>
              )}
            </div>
          </details>
        )}
        <details onToggle={toggleMenu}>
          <summary aria-label="更多操作">···</summary>
          <div className="exam-menu" onClick={closeMenus}>
            {onOpenSource && (
              <button
                disabled={navigationBusy}
                onClick={() => void session.openSource(onOpenSource)}
              >
                对照原文
              </button>
            )}
            <button
              onClick={() => setPopup('history')}
              disabled={attempt === 1}
            >
              历史作答 ({attempt - 1})
            </button>
            <button onClick={() => setPopup('help')}>快捷键与帮助</button>
            {submitted && (
              <button
                disabled={navigationBusy}
                onClick={() => void restartExam()}
              >
                重新作答
              </button>
            )}
            <hr />
            <button
              className="exam-remove"
              disabled={navigationBusy}
              onClick={() => void deleteExam()}
            >
              删除试卷
            </button>
          </div>
        </details>
      </header>
      <div className="exam-desk-notices">
        {error && (
          <div role="alert">
            {error}{' '}
            {saveState === 'failed' && (
              <button onClick={retrySave}>重试保存</button>
            )}
          </div>
        )}
        {codeError && <div role="alert">{codeError}</div>}
        {gradingError && (
          <div role="alert">
            {gradingError}{' '}
            <button
              disabled={navigationBusy}
              onClick={() => void gradeSubjective()}
            >
              重试评阅
            </button>
          </div>
        )}
      </div>
      <div className="exam-reading">
        <main ref={main} className="exam-writing">
          {view === 'paper' && (
            <div className="exam-paper-host" hidden={!!focus}>
              <ExamPaperSheet
                onOpenSource={jumpToSource}
                exam={exam}
                paper={paper}
                answers={answers}
                submitted={submitted}
                busy={busy || session.updatingGrade}
                reviews={selfReviews}
                grades={grades}
                codeResults={codeResults}
                codeBusyId={codeBusyId}
                onAnswer={editAnswer}
                onReview={editReview}
                onRunCode={(id) => void runCode(id)}
                onOpenInCodeLab={onOpenInCodeLab}
                onOverride={(id, value) => void overrideGrade(id, value)}
                focusId={current}
                onFocus={setCurrent}
                onZoomQuestion={zoom}
                wideWidth={wide}
                whiteSurface={white}
                scrollLockNonce={jump}
                filter={filter}
                onFilter={(mode) => {
                  setFilter(mode);
                  if (mode === 'all') {
                    setJump((j) => j + 1);
                    return;
                  }
                  const target =
                    mode === 'unanswered'
                      ? remaining[0]
                      : ids.find(
                          (id) =>
                            report.weak.includes(id) ||
                            report.mistakes.includes(id),
                        );
                  if (target) {
                    setCurrent(target);
                    setJump((j) => j + 1);
                  }
                }}
                intro={
                  submitted ? (
                    <ExamResult
                      paper={paper}
                      answers={answers}
                      reviews={selfReviews}
                      grades={grades}
                      report={report}
                      bookStats={bookStats}
                      onReview={(queue) => zoom(queue[0], queue)}
                      onPaper={() => jumpTo(ids[0])}
                      onHistory={() => setPopup('history')}
                      attempt={attempt}
                      grading={busy || gradingBusy}
                      canRetry={
                        session.pendingAI && !gradingError && !navigationBusy
                      }
                      onRetry={() => void gradeSubjective()}
                    />
                  ) : null
                }
              />
            </div>
          )}
          {(focus || view !== 'paper') && (
            <div
              className={`exam-leaves ${!focus && view === 'workspace' ? 'is-split' : pageSize === 2 ? 'is-double' : 'is-solo'}`}
            >
              {renderQuestion(first)}
              {pageSize === 2 && renderQuestion(first + 1)}
              {!focus && view === 'workspace' && renderQuestion(index, true)}
            </div>
          )}
        </main>
        {scratchpadOpen && (
          <ExamScratchpad
            bookKey={exam.bookKey}
            examId={exam.id}
            questionId={current}
            questionNumber={index + 1}
            dock={scratchpadPrefs.dock}
            paper={scratchpadPrefs.paper}
            scope={scratchpadPrefs.scope}
            onDockChange={(dock) => {
              if (dock === 'right' && width < 1280) setHiddenCard(true);
              updateScratchpadPrefs({ dock });
            }}
            onPaperChange={(paper) => updateScratchpadPrefs({ paper })}
            onScopeChange={(scope) => updateScratchpadPrefs({ scope })}
            onResizeStart={handleScratchpadResizeStart}
            onHasStrokesChange={setHasScratchpadStrokes}
            onClose={() => setScratchpadOpen(false)}
          />
        )}
        {cardOpen && nav}
      </div>
      <footer className="exam-controls">
        <div>
          <button
            type="button"
            disabled={position <= 0}
            onClick={() => advance(-1)}
            title="上一题 · K"
          >
            ← 上一题
          </button>
          <span aria-live="polite">
            {position + 1} / {navigation.length}
          </span>
          <button
            type="button"
            disabled={position >= navigation.length - 1}
            onClick={() => advance(1)}
            title="下一题 · J"
          >
            下一题 →
          </button>
        </div>
        {!submitted ? (
          <>
            <button
              className="exam-remaining"
              disabled={!remaining.length}
              onClick={nextEmpty}
            >
              {remainingLabel}
            </button>
            <button
              type="button"
              className="exam-main"
              onClick={() => setPopup('check')}
              disabled={navigationBusy}
            >
              {busy ? '处理中…' : '检查并交卷'}
            </button>
          </>
        ) : (
          <>
            <button
              className="exam-remaining"
              disabled={!report.mistakes.length}
              onClick={() => {
                if (focus) {
                  setFocus({ ...focus, queue: report.mistakes });
                  setCurrent(report.mistakes[0]);
                  setJump((n) => n + 1);
                } else zoom(report.mistakes[0], report.mistakes);
              }}
            >
              错题 {report.mistakes.length}
            </button>
            {focus ? (
              <button className="exam-main" onClick={showResults}>
                成绩概览
              </button>
            ) : (
              <button
                className="exam-main"
                disabled={navigationBusy}
                onClick={() => void restartExam()}
              >
                重新作答
              </button>
            )}
          </>
        )}
      </footer>
      {popup && (
        <ExamDialog
          close={close}
          title={
            {
              card: '答题卡',
              check: '交卷检查',
              history: '历史作答',
              help: '快捷键与帮助',
            }[popup]
          }
          side={popup === 'card' ? 'end' : undefined}
        >
          {popup === 'card' && nav}
          {popup === 'check' && (
            <section className="exam-check">
              <h2>交卷检查</h2>
              <p>
                共 {items.length} 题 · 已答 {items.length - remaining.length} 题
                · {remainingLabel}
              </p>
              <div className="exam-missing">
                {remaining.map((id) => (
                  <button key={id} onClick={() => jumpTo(id)}>
                    <b>第 {ids.indexOf(id) + 1} 题</b>
                    <span>{items[ids.indexOf(id)].question.prompt}</span>
                    前往作答 →
                  </button>
                ))}
              </div>
              <p>
                第 {attempt} 次作答。交卷后将锁定本轮答案。
                {remaining.length > 0
                  ? '还有未作答的题目，确认仍要交卷吗？'
                  : ''}
              </p>
              <footer>
                <button onClick={close}>返回检查</button>
                <button
                  className="exam-main"
                  disabled={navigationBusy}
                  onClick={() => {
                    close();
                    void submitExam();
                  }}
                >
                  确认交卷
                </button>
              </footer>
            </section>
          )}
          {popup === 'history' && (
            <section className="exam-check">
              <h2>历史作答</h2>
              {exam.attempts.map((past, idx) => (
                <details key={idx}>
                  <summary>
                    第 {idx + 1} 次 · {formatEpubExamDate(past.completedAt)}
                  </summary>
                  {items.map(({ question: q, number }) => (
                    <div key={q.id}>
                      <b>
                        {number}. {q.prompt}
                      </b>
                      <p>我的答案 · {formatExamAnswer(past.answers?.[q.id])}</p>
                      <p>
                        {formatSelfReview(past.selfReviews?.[q.id])}{' '}
                        {past.grades?.[q.id] &&
                          ` · ${past.grades[q.id].earned} / ${past.grades[q.id].maximum} 分`}
                      </p>
                    </div>
                  ))}
                </details>
              ))}
              <footer>
                <button onClick={close}>关闭</button>
              </footer>
            </section>
          )}
          {popup === 'help' && (
            <section className="exam-check">
              <h2>快捷键与帮助</h2>
              <div className="exam-kbd-grid">
                <kbd className="exam-kbd">A–D / 1–4</kbd>
                <span>选择当前题选项</span>
                <kbd className="exam-kbd">J / K</kbd>
                <span>下一题 / 上一题</span>
                <kbd className="exam-kbd">← / →</kbd>
                <span>翻页或切换题目</span>
                <kbd className="exam-kbd">F</kbd>
                <span>切换单题聚焦模式</span>
                <kbd className="exam-kbd">W</kbd>
                <span>打开 / 收起草稿白板</span>
                <kbd className="exam-kbd">Esc</kbd>
                <span>退出聚焦、全屏白板或关闭菜单</span>
              </div>
              <p className="exam-help-meta">
                主观题支持 $...$ 与 $$...$$ 公式预览；编程题可用 Tab
                缩进并运行公开样例。
              </p>
              <p className="exam-help-meta">
                {getDifficultyLabel(exam.difficulty)}难度 · 满分{' '}
                {paper.totalPoints} 分 · 共 {paper.questionCount} 题
              </p>
              <footer>
                <button className="exam-main" onClick={close}>
                  知道了
                </button>
              </footer>
            </section>
          )}
        </ExamDialog>
      )}
    </div>
  );
}
export function EpubExamWorkspace(props: EpubExamWorkspaceProps) {
  return (
    <ExamErrorBoundary onBack={props.onBack}>
      <EpubExamWorkspaceInner {...props} />
    </ExamErrorBoundary>
  );
}
