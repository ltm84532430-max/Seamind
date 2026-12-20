import { epubApi } from '../ebook/epub-api';
import {
  examCodeLanguageLabel,
  examCodeLanguageOf,
  type EpubExam,
  type EpubExamDifficulty,
  type EpubExamQuestion,
  type ExamCodeLanguage,
} from './epub-exams';
import {
  describeBatchTrack,
  validateGeneratedExam,
  type ExamBatch,
  type ExamMix,
} from './epub-exam-generation';
import type { ExamSourceSegment } from './epub-exam-source';

export interface ExamDraft {
  scope: NonNullable<EpubExam['scope']>['kind'];
  label: string;
  href: string;
  mix: ExamMix;
  segments: ExamSourceSegment[];
  batches: ExamBatch[];
  questions: EpubExamQuestion[];
  nextIndex: number;
  codeLanguage?: ExamCodeLanguage;
  runtimePath?: string | null;
}

export interface ReusableCodeQuestionEntry {
  question: EpubExamQuestion;
  language: ExamCodeLanguage;
  examTitle: string;
  sectionHref: string;
}

function normalizedPromptKey(prompt: string): string {
  return prompt.normalize('NFKC').replace(/\s+/g, '').toLowerCase();
}

/**
 * Collects verified programming questions already generated in this book's exam
 * library so they can be directly reused without re-invoking AI + compiler.
 */
export async function collectReusableBookCodeQuestions(
  bookKey: string,
  preferredLanguage?: ExamCodeLanguage,
  preferredHref?: string | null,
): Promise<ReusableCodeQuestionEntry[]> {
  try {
    const summaries = await epubApi.listExams({ bookKey });
    if (!summaries.length) return [];
    const seenPrompts = new Set<string>();
    const entries: ReusableCodeQuestionEntry[] = [];
    // Inspect most recent 24 exams for this book
    const recent = [...summaries]
      .sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0))
      .slice(0, 24);
    const exams = await Promise.all(
      recent.map((summary) =>
        epubApi.getExam({ bookKey, examId: summary.id }).catch(() => null),
      ),
    );
    for (const exam of exams) {
      if (!exam) continue;
      for (const question of exam.questions ?? []) {
        if (question.type !== 'cProgramming') continue;
        const spec = question.codeSpec;
        if (!spec || !Array.isArray(spec.cases) || spec.cases.length < 4) {
          continue;
        }
        const key = normalizedPromptKey(question.prompt);
        if (!key || seenPrompts.has(key)) continue;
        seenPrompts.add(key);
        entries.push({
          question,
          language: examCodeLanguageOf(question),
          examTitle: exam.sourceSectionLabel || exam.scope?.label || '历史试卷',
          sectionHref:
            question.sourceRefs?.[0]?.href || exam.sourceSectionHref || '',
        });
      }
    }
    // Sort: matching chapter/href first, then matching language
    entries.sort((a, b) => {
      const aHref = preferredHref && a.sectionHref === preferredHref ? 1 : 0;
      const bHref = preferredHref && b.sectionHref === preferredHref ? 1 : 0;
      if (aHref !== bHref) return bHref - aHref;
      const aLang =
        preferredLanguage && a.language === preferredLanguage ? 1 : 0;
      const bLang =
        preferredLanguage && b.language === preferredLanguage ? 1 : 0;
      return bLang - aLang;
    });
    return entries;
  } catch {
    return [];
  }
}

export function cloneReusableQuestion(
  entry: ReusableCodeQuestionEntry,
  fallbackSource?: ExamSourceSegment,
): EpubExamQuestion {
  const existingRefs = entry.question.sourceRefs?.length
    ? entry.question.sourceRefs.map((ref) => ({ ...ref }))
    : fallbackSource
      ? [{ href: fallbackSource.href, label: fallbackSource.label }]
      : [];
  return {
    ...entry.question,
    id: crypto.randomUUID(),
    sourceRefs: existingRefs,
    rubric: entry.question.rubric?.map((item) => ({ ...item })),
    codeSpec: entry.question.codeSpec
      ? {
          language: examCodeLanguageOf(entry.question),
          starterCode: entry.question.codeSpec.starterCode,
          cases: entry.question.codeSpec.cases.map((c) => ({ ...c })),
        }
      : null,
  };
}

export async function generateExam(
  draft: ExamDraft,
  source: {
    bookKey: string;
    bookTitle: string;
    sourceFileFingerprint: string;
    sourceSectionIndex: number;
  },
  difficulty: EpubExamDifficulty,
  provider: { baseUrl: string; model: string },
  progress: (text: string) => void,
  checkpoint: (draft: ExamDraft) => void,
  signal?: AbortSignal,
): Promise<EpubExam> {
  let working = draft;
  const codeLang = working.codeLanguage ?? 'c';
  for (let index = draft.nextIndex; index < draft.batches.length; index++) {
    signal?.throwIfAborted();
    const batch = draft.batches[index];
    const trackDesc =
      batch.mix.cProgramming > 0
        ? `${examCodeLanguageLabel(codeLang)} 编程题 ${batch.mix.cProgramming} 题 · 本地验证`
        : describeBatchTrack(batch);
    progress(
      `正在生成第 ${index + 1} / ${draft.batches.length} 批（${trackDesc}）…`,
    );
    const questions = await epubApi.generateExamBatch({
      bookTitle: source.bookTitle,
      scopeLabel: draft.label,
      sources: batch.sources,
      mix: batch.mix,
      avoidPrompts: working.questions.map((q) => q.prompt),
      difficulty,
      baseUrl: provider.baseUrl,
      model: provider.model,
      codeLanguage: batch.mix.cProgramming > 0 ? codeLang : undefined,
      runtimePath:
        batch.mix.cProgramming > 0 ? (working.runtimePath ?? null) : null,
    });
    signal?.throwIfAborted();
    const next = [...working.questions, ...questions];
    const normalized = next.map((q) => normalizedPromptKey(q.prompt));
    if (new Set(normalized).size !== normalized.length)
      throw new Error(`第 ${index + 1} 批出现重复题目，请重试该批。`);
    validateGeneratedExam(questions, batch.mix, batch.sources);
    working = { ...working, questions: next, nextIndex: index + 1 };
    checkpoint(working);
  }
  validateGeneratedExam(working.questions, working.mix, working.segments);
  return {
    schemaVersion: 2,
    id: crypto.randomUUID(),
    ...source,
    sourceSectionHref: working.href,
    sourceSectionLabel: working.label,
    scope: { kind: working.scope, label: working.label, href: working.href },
    createdAt: Date.now(),
    questionCount: working.questions.length,
    difficulty,
    status: 'inProgress',
    submittedAt: null,
    questions: working.questions,
    answers: {},
    answeredAt: {},
    selfReviews: {},
    grades: {},
    attempts: [],
  };
}
