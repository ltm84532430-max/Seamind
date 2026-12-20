import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { isAnswerFilled } from './exam-flow';
import { epubApi } from '../ebook/epub-api';
import { getCodeLabLiveBridge } from '../terminal/codelab-live-bridge';
import {
  examCodeLanguageOf,
  listEpubExams,
  type EpubExam,
  type EpubExamAnswer,
  type EpubExamGrade,
  type EpubExamSelfReview,
  type EpubExamSummary,
} from './epub-exams';
import type { ExamCodeResult } from './EpubExamQuestion';

export function normalizeExam(raw?: EpubExam | null): EpubExam | null {
  if (!raw) return null;
  return {
    ...raw,
    attempts: Array.isArray(raw.attempts) ? raw.attempts : [],
    questions: Array.isArray(raw.questions) ? raw.questions : [],
    answers: raw.answers && typeof raw.answers === 'object' ? raw.answers : {},
    selfReviews:
      raw.selfReviews && typeof raw.selfReviews === 'object'
        ? raw.selfReviews
        : {},
    grades: raw.grades && typeof raw.grades === 'object' ? raw.grades : {},
    sourceSectionLabel: raw.sourceSectionLabel || '',
    bookTitle: raw.bookTitle || '',
    questionCount:
      typeof raw.questionCount === 'number'
        ? raw.questionCount
        : (raw.questions?.length ?? 0),
    status: raw.status || 'inProgress',
  };
}

export { isAnswerFilled } from './exam-flow';

export function getDifficultyLabel(difficulty?: string): string {
  if (difficulty === 'easy') return '简单';
  if (difficulty === 'hard') return '困难';
  return '中等';
}

export interface BookExamStats {
  totalExams: number;
  submittedExams: number;
  totalQuestions: number;
  answeredQuestions: number;
  totalMastered: number;
  totalPartial: number;
  totalReview: number;
  reviewedQuestions: number;
  masteryRate: number;
}

interface UseExamSessionOptions {
  provider?: { baseUrl: string; model: string };
  examId: string;
  bookKey: string;
  initialExam?: EpubExam;
  onBack: () => void;
  onExamReset?: (nextExam: EpubExam | null) => void;
}

export function useExamSession({
  provider,
  examId: initialExamId,
  bookKey,
  initialExam,
  onBack,
  onExamReset,
}: UseExamSessionOptions) {
  const [activeExamId, setActiveExamId] = useState(initialExamId);
  const [exam, setExam] = useState<EpubExam | null>(() =>
    normalizeExam(initialExam),
  );
  const [bookExams, setBookExams] = useState<EpubExamSummary[]>([]);
  const [answers, setAnswers] = useState<Record<string, EpubExamAnswer>>(
    initialExam?.answers ?? {},
  );
  const [selfReviews, setSelfReviews] = useState<
    Record<string, EpubExamSelfReview>
  >(initialExam?.selfReviews ?? {});
  const [grades, setGrades] = useState<Record<string, EpubExamGrade>>(
    initialExam?.grades ?? {},
  );
  const [codeResults, setCodeResults] = useState<
    Record<string, ExamCodeResult>
  >({});
  const [codeBusyId, setCodeBusyId] = useState('');
  const [gradingBusy, setGradingBusy] = useState(false);
  const [loading, setLoading] = useState(!initialExam);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [saveState, setSaveState] = useState<
    'idle' | 'saving' | 'saved' | 'failed'
  >('idle');

  const [loadAttempt, setLoadAttempt] = useState(0);
  const [saveAttempt, setSaveAttempt] = useState(0);
  const [gradingError, setGradingError] = useState('');
  const [codeError, setCodeError] = useState('');
  const [updatingGrade, setUpdatingGrade] = useState(false);
  const navigationBusy =
    busy || gradingBusy || Boolean(codeBusyId) || updatingGrade || loading;
  const saveQueueRef = useRef<Promise<void>>(Promise.resolve());
  const saveTimerRef = useRef<number | null>(null);
  const dirtyRef = useRef(false);
  const revisionRef = useRef(0);
  const onExamResetRef = useRef(onExamReset);
  onExamResetRef.current = onExamReset;

  const refreshBookExams = useCallback(async () => {
    try {
      const items = await listEpubExams(bookKey);
      setBookExams(items);
    } catch {
      // ignore non-critical list error
    }
  }, [bookKey]);

  useEffect(() => {
    void refreshBookExams();
  }, [refreshBookExams]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setSaveState('idle');
    setError('');
    setGradingError('');
    setCodeError('');
    void epubApi
      .getExam({ bookKey, examId: activeExamId })
      .then((loaded) => {
        if (!active) return;
        const normalized = normalizeExam(loaded);
        setExam(normalized);
        setAnswers(normalized?.answers ?? {});
        setSelfReviews(normalized?.selfReviews ?? {});
        setGrades(normalized?.grades ?? {});
        setCodeResults({});
        dirtyRef.current = false;
        revisionRef.current = 0;
        onExamResetRef.current?.(normalized);
      })
      .catch((cause) => {
        if (active) {
          setExam(null);
          setError(cause instanceof Error ? cause.message : String(cause));
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
      }
    };
  }, [bookKey, activeExamId, loadAttempt]);

  const enqueueSave = useCallback(
    (
      nextAnswers: Record<string, EpubExamAnswer>,
      nextReviews: Record<string, EpubExamSelfReview>,
      submitted: boolean,
    ) => {
      const operation = saveQueueRef.current
        .catch(() => undefined)
        .then(() =>
          epubApi.saveExamProgress({
            bookKey,
            examId: activeExamId,
            answers: nextAnswers,
            selfReviews: nextReviews,
            submitted,
          }),
        );
      saveQueueRef.current = operation.then(
        () => undefined,
        () => undefined,
      );
      return operation;
    },
    [bookKey, activeExamId],
  );

  useEffect(() => {
    if (!exam || loading || !dirtyRef.current) return;
    const revision = revisionRef.current;
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
    }
    saveTimerRef.current = window.setTimeout(() => {
      setSaveState('saving');
      void enqueueSave(answers, selfReviews, exam.status === 'submitted')
        .then(() => {
          if (revisionRef.current !== revision) return;
          dirtyRef.current = false;
          setSaveState('saved');
          setError('');
          void refreshBookExams();
        })
        .catch((cause) => {
          if (revisionRef.current !== revision) return;
          setError(cause instanceof Error ? cause.message : String(cause));
          setSaveState('failed');
        });
    }, 500);
    return () => {
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
      }
    };
  }, [
    answers,
    enqueueSave,
    exam,
    loading,
    refreshBookExams,
    selfReviews,
    saveAttempt,
  ]);

  const editAnswer = useCallback(
    (questionId: string, value: EpubExamAnswer) => {
      if (exam?.status === 'submitted' || busy) return;
      dirtyRef.current = true;
      revisionRef.current += 1;
      setSaveState('idle');
      setAnswers((current) => ({ ...current, [questionId]: value }));
    },
    [busy, exam?.status],
  );

  const editReview = useCallback(
    (questionId: string, value: EpubExamSelfReview) => {
      if (busy) return;
      dirtyRef.current = true;
      revisionRef.current += 1;
      setSaveState('idle');
      setSelfReviews((current) => ({ ...current, [questionId]: value }));
    },
    [busy],
  );

  const runCode = useCallback(
    async (questionId: string, submittedOverride?: boolean) => {
      if (!exam || codeBusyId) return;
      const question = exam.questions.find((item) => item.id === questionId);
      if (!question || question.type !== 'cProgramming') return;
      const source =
        typeof answers[questionId] === 'string'
          ? (answers[questionId] as string)
          : submittedOverride
            ? ''
            : (question.codeSpec?.starterCode ?? '');
      setCodeBusyId(questionId);
      if (!submittedOverride) setCodeError('');
      try {
        const lang = examCodeLanguageOf(question);
        const labEnv = getCodeLabLiveBridge()?.readNotebookEnvironment?.();
        const runtimePath =
          lang === 'python'
            ? labEnv?.python || null
            : lang === 'r'
              ? labEnv?.r || null
              : null;
        const result = await epubApi.runExamCode({
          bookKey,
          examId: activeExamId,
          questionId,
          source,
          runtimePath,
        });
        setCodeResults((current) => ({ ...current, [questionId]: result }));
        if (submittedOverride || exam.status === 'submitted') {
          setGrades((current) => ({ ...current, [questionId]: result.grade }));
        }
      } catch (cause) {
        setCodeError(
          '代码运行失败，可在该题重试。' +
            (cause instanceof Error ? cause.message : String(cause)),
        );
      } finally {
        setCodeBusyId('');
      }
    },
    [activeExamId, answers, bookKey, codeBusyId, exam],
  );

  const pendingAI =
    exam?.questions.some(
      (q) =>
        ['shortAnswer', 'comprehensive', 'engineering'].includes(q.type) &&
        !grades[q.id],
    ) ?? false;
  const gradeSubjective = useCallback(async () => {
    if (gradingBusy || !pendingAI) return;
    if (!provider?.model || !provider.baseUrl) {
      setGradingError('请先在模型设置中配置 AI 服务，再评阅主观题。');
      return;
    }
    setGradingBusy(true);
    setGradingError('');
    try {
      const result = await epubApi.gradeSubjective({
        bookKey,
        examId: activeExamId,
        baseUrl: provider.baseUrl,
        model: provider.model,
      });
      setGrades((current) => ({ ...current, ...result }));
      void refreshBookExams();
    } catch (cause) {
      setGradingError(
        `AI 评阅暂未完成：${cause instanceof Error ? cause.message : String(cause)}。已交卷答案保存在本机，可重试。`,
      );
    } finally {
      setGradingBusy(false);
    }
  }, [
    activeExamId,
    bookKey,
    pendingAI,
    provider,
    gradingBusy,
    refreshBookExams,
  ]);

  const overrideGrade = useCallback(
    async (questionId: string, earned: number) => {
      if (!Number.isFinite(earned) || navigationBusy) return;
      setUpdatingGrade(true);
      try {
        const grade = await epubApi.overrideGrade({
          bookKey,
          examId: activeExamId,
          questionId,
          earned,
        });
        setError('');
        setGrades((current) => ({ ...current, [questionId]: grade }));
        void refreshBookExams();
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : String(cause));
      } finally {
        setUpdatingGrade(false);
      }
    },
    [activeExamId, bookKey, navigationBusy, refreshBookExams],
  );

  const submitExam = useCallback(async () => {
    if (!exam || exam.status === 'submitted' || navigationBusy) return;
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    setBusy(true);
    setSaveState('saving');
    setError('');
    revisionRef.current += 1;
    dirtyRef.current = true;
    try {
      const submittedExam = await enqueueSave(answers, selfReviews, true);
      dirtyRef.current = false;
      setSaveState('saved');
      setExam(normalizeExam(submittedExam));
      setGrades(submittedExam.grades ?? {});
      void refreshBookExams();
      setCodeError('');
      for (const question of exam.questions) {
        if (
          question.type === 'cProgramming' &&
          typeof answers[question.id] === 'string' &&
          isAnswerFilled(answers[question.id])
        ) {
          await runCode(question.id, true);
        }
      }
      await gradeSubjective();
      void refreshBookExams();
    } catch (cause) {
      setSaveState('failed');
      setError(
        '交卷失败，请检查后重新交卷。' +
          (cause instanceof Error ? cause.message : String(cause)),
      );
    } finally {
      setBusy(false);
    }
  }, [
    answers,
    navigationBusy,
    enqueueSave,
    exam,
    gradeSubjective,
    refreshBookExams,
    runCode,
    selfReviews,
  ]);

  const restartExam = useCallback(async () => {
    if (!exam || exam.status !== 'submitted' || navigationBusy) return;
    const nextAttempt = (exam.attempts?.length ?? 0) + 2;
    const accepted = window.confirm(
      `开始第 ${nextAttempt} 次作答？本轮答案会清空，上次答案和自评会保存在历史记录中。`,
    );
    if (!accepted) return;
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    setBusy(true);
    setError('');
    try {
      await saveQueueRef.current.catch(() => undefined);
      if (dirtyRef.current) {
        await enqueueSave(answers, selfReviews, true);
        dirtyRef.current = false;
      }
      const restarted = await epubApi.restartExam({
        bookKey,
        examId: activeExamId,
      });
      const normalized = normalizeExam(restarted);
      setGradingError('');
      setCodeError('');
      revisionRef.current += 1;
      dirtyRef.current = false;
      setExam(normalized);
      setAnswers(normalized?.answers ?? {});
      setSelfReviews(normalized?.selfReviews ?? {});
      setGrades(normalized?.grades ?? {});
      setCodeResults({});
      setSaveState('saved');
      onExamResetRef.current?.(normalized);
      void refreshBookExams();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
      setSaveState(dirtyRef.current ? 'failed' : 'idle');
    } finally {
      setBusy(false);
    }
  }, [
    activeExamId,
    answers,
    bookKey,
    navigationBusy,
    enqueueSave,
    exam,
    refreshBookExams,
    selfReviews,
  ]);

  const deleteExam = useCallback(async () => {
    if (!exam || navigationBusy) return;
    const accepted = window.confirm(
      '删除这份试卷及其作答和自评？此操作无法撤销。',
    );
    if (!accepted) return;
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    setBusy(true);
    setError('');
    try {
      await saveQueueRef.current.catch(() => undefined);
      await epubApi.deleteExam({ bookKey, examId: activeExamId });
      const remaining = bookExams.filter((item) => item.id !== activeExamId);
      if (remaining.length > 0) {
        setBookExams(remaining);
        setActiveExamId(remaining[0].id);
        setBusy(false);
      } else {
        onBack();
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
      setBusy(false);
    }
  }, [activeExamId, bookExams, bookKey, navigationBusy, exam, onBack]);

  // Wait for pending writes before leaving. Never drop edits on a failed switch.
  const leave = useCallback(
    async (target?: string | (() => void)) => {
      if (target === activeExamId || navigationBusy) return;
      if (saveTimerRef.current !== null)
        window.clearTimeout(saveTimerRef.current);
      revisionRef.current++;
      setBusy(true);
      setError('');
      try {
        await saveQueueRef.current;
        if (exam && dirtyRef.current) {
          setSaveState('saving');
          await enqueueSave(answers, selfReviews, exam.status === 'submitted');
          dirtyRef.current = false;
          setSaveState('saved');
        }
        if (typeof target === 'function') target();
        else if (target) {
          setActiveExamId(target);
          void refreshBookExams();
        } else onBack();
      } catch (cause) {
        setSaveState('failed');
        setError(
          '保存失败，已保留当前作答。' +
            (cause instanceof Error ? cause.message : String(cause)),
        );
      } finally {
        setBusy(false);
      }
    },
    [
      activeExamId,
      answers,
      navigationBusy,
      enqueueSave,
      exam,
      onBack,
      selfReviews,
      refreshBookExams,
    ],
  );

  const sortedBookExams = useMemo(() => {
    return [...bookExams].sort((a, b) => {
      const idxA = a.sourceSectionIndex ?? 999999;
      const idxB = b.sourceSectionIndex ?? 999999;
      if (idxA !== idxB) return idxA - idxB;
      return a.createdAt - b.createdAt;
    });
  }, [bookExams]);

  const bookStats = useMemo<BookExamStats>(() => {
    let totalQuestions = 0;
    let answeredQuestions = 0;
    let totalMastered = 0;
    let totalPartial = 0;
    let totalReview = 0;
    let submittedExams = 0;

    for (const item of sortedBookExams) {
      const itemQCount = item.questionCount ?? 0;
      totalQuestions += itemQCount;
      if (item.status === 'submitted') {
        submittedExams += 1;
        if (item.id === activeExamId && exam) {
          const revs = Object.values(selfReviews);
          totalMastered += revs.filter((r) => r === 'mastered').length;
          totalPartial += revs.filter((r) => r === 'partial').length;
          totalReview += revs.filter((r) => r === 'review').length;
          answeredQuestions += item.answeredCount ?? itemQCount;
        } else {
          totalMastered += item.masteredCount ?? 0;
          totalPartial += item.partialCount ?? 0;
          totalReview += item.reviewCount ?? 0;
          answeredQuestions += item.answeredCount ?? itemQCount;
        }
      } else if (item.id === activeExamId && exam) {
        answeredQuestions += Object.values(answers).filter((a) =>
          isAnswerFilled(a),
        ).length;
      } else answeredQuestions += item.answeredCount ?? 0;
    }

    const reviewedQuestions = totalMastered + totalPartial + totalReview;
    const masteryRate =
      reviewedQuestions > 0
        ? Math.round((totalMastered / reviewedQuestions) * 100)
        : 0;

    return {
      totalExams: sortedBookExams.length,
      submittedExams,
      totalQuestions,
      answeredQuestions,
      totalMastered,
      totalPartial,
      totalReview,
      reviewedQuestions,
      masteryRate,
    };
  }, [activeExamId, answers, exam, selfReviews, sortedBookExams]);

  return {
    activeExamId,
    exam,
    sortedBookExams,
    bookStats,
    answers,
    selfReviews,
    grades,
    codeResults,
    codeBusyId,
    gradingBusy,
    loading,
    busy,
    error,
    saveState,
    editAnswer,
    editReview,
    runCode,
    gradeSubjective,
    overrideGrade,
    submitExam,
    restartExam,
    deleteExam,
    switchExam: (id: string) => leave(id),
    goBack: () => leave(),
    openSource: (open: () => void) => leave(open),
    navigationBusy,
    gradingError: pendingAI ? gradingError : '',
    pendingAI,
    codeError,
    updatingGrade,
    retrySave: () => setSaveAttempt((i) => i + 1),
    retryLoad: () => setLoadAttempt((i) => i + 1),
  };
}
