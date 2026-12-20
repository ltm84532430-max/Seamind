import type { EpubExamQuestion } from './epub-exams';
import type { ExamSourceSegment } from './epub-exam-source';

export type ExamMix = {
  objective: number;
  comprehensive: number;
  engineering: number;
  cProgramming: number;
};

export type ExamBatchTrack = 'objective' | 'subjective' | 'programming';

export interface ExamBatch {
  sources: ExamSourceSegment[];
  mix: ExamMix;
  track?: ExamBatchTrack;
}

export function defaultExamMix(count: number, cRelevant: boolean): ExamMix {
  const cProgramming = cRelevant ? Math.max(1, Math.round(count * 0.1)) : 0;
  const engineering = Math.round(count * 0.2);
  const comprehensive = Math.round(count * 0.3);
  return {
    objective: count - cProgramming - engineering - comprehensive,
    comprehensive,
    engineering,
    cProgramming,
  };
}

export function examMixTotal(mix: ExamMix): number {
  return mix.objective + mix.comprehensive + mix.engineering + mix.cProgramming;
}

export function describeBatchTrack(batch: ExamBatch): string {
  const total = examMixTotal(batch.mix);
  if (batch.mix.cProgramming > 0 && batch.mix.cProgramming === total) {
    return `编程题 ${total} 题`;
  }
  if (batch.mix.objective > 0 && batch.mix.objective === total) {
    return `客观题 ${total} 题`;
  }
  if (batch.mix.comprehensive > 0 && batch.mix.engineering === 0) {
    return `综合题 ${batch.mix.comprehensive} 题`;
  }
  if (batch.mix.engineering > 0 && batch.mix.comprehensive === 0) {
    return `工程题 ${batch.mix.engineering} 题`;
  }
  return `主观题 ${total} 题`;
}

function splitSegment(
  segment: ExamSourceSegment,
  limit = 7_000,
): ExamSourceSegment[] {
  if (segment.text.length <= limit) return [segment];
  const result: ExamSourceSegment[] = [];
  let offset = 0;
  while (offset < segment.text.length) {
    let end = Math.min(segment.text.length, offset + limit);
    if (end < segment.text.length) {
      const boundary = segment.text.lastIndexOf('\n', end);
      if (boundary > offset + limit / 2) end = boundary + 1;
    }
    result.push({ ...segment, text: segment.text.slice(offset, end) });
    offset = end;
  }
  return result;
}

function splitCount(total: number, maxPerBatch: number): number[] {
  if (total <= 0) return [];
  const batchCount = Math.ceil(total / maxPerBatch);
  const base = Math.floor(total / batchCount);
  const rem = total % batchCount;
  return Array.from({ length: batchCount }, (_, i) => base + (i < rem ? 1 : 0));
}

/**
 * Splits exam generation into focused, single-track, right-sized batches:
 * - Objective track: up to 5 questions / batch (compact choice/TF schema)
 * - Subjective track (comprehensive / engineering): up to 2 questions / batch
 *   (prevents long LaTeX proofs/derivations from hitting model output limits)
 * - Programming track: 1 question / batch (dedicated compile & test self-repair)
 *
 * Every source fragment is guaranteed to be assigned to at least one batch,
 * while never exceeding 6 sources or the batch's question slot capacity.
 */
export function makeExamBatches(
  segments: ExamSourceSegment[],
  mix: ExamMix,
): ExamBatch[] {
  const count = examMixTotal(mix);
  if (
    !count ||
    count > 50 ||
    Object.values(mix).some((value) => !Number.isInteger(value) || value < 0)
  ) {
    throw new Error('试卷题型数量无效。');
  }
  const chunks = segments.flatMap((segment) => splitSegment(segment));
  if (!chunks.length) throw new Error('当前范围没有可用于出题的正文。');
  if (chunks.length > count) {
    throw new Error(
      '正文过长，当前题数不足以覆盖全部片段。请增加题数或缩小范围。',
    );
  }

  const planned: Array<{ mix: ExamMix; track: ExamBatchTrack; slots: number }> =
    [];

  for (const n of splitCount(mix.objective, 5)) {
    planned.push({
      track: 'objective',
      slots: n,
      mix: { objective: n, comprehensive: 0, engineering: 0, cProgramming: 0 },
    });
  }
  for (const n of splitCount(mix.comprehensive, 2)) {
    planned.push({
      track: 'subjective',
      slots: n,
      mix: { objective: 0, comprehensive: n, engineering: 0, cProgramming: 0 },
    });
  }
  for (const n of splitCount(mix.engineering, 2)) {
    planned.push({
      track: 'subjective',
      slots: n,
      mix: { objective: 0, comprehensive: 0, engineering: n, cProgramming: 0 },
    });
  }
  for (let i = 0; i < mix.cProgramming; i++) {
    planned.push({
      track: 'programming',
      slots: 1,
      mix: { objective: 0, comprehensive: 0, engineering: 0, cProgramming: 1 },
    });
  }

  // Allocate every source chunk across planned batches so all chunks are covered
  // without ever assigning more chunks to a batch than its question slots (<= 5).
  const batchSources: ExamSourceSegment[][] = planned.map(() => []);
  let chunkIndex = 0;

  // Pass 1: give 1 chunk to each batch in order until chunks run out or all batches have 1.
  for (let i = 0; i < planned.length && chunkIndex < chunks.length; i++) {
    batchSources[i].push(chunks[chunkIndex++]);
  }

  // Pass 2: if there are still unassigned chunks, distribute them into batches with spare slot capacity.
  let guard = 0;
  while (chunkIndex < chunks.length && guard < chunks.length * 4) {
    guard++;
    let progressed = false;
    for (let i = 0; i < planned.length && chunkIndex < chunks.length; i++) {
      const cap = Math.min(6, planned[i].slots);
      if (batchSources[i].length < cap) {
        batchSources[i].push(chunks[chunkIndex++]);
        progressed = true;
      }
    }
    if (!progressed) break;
  }

  if (chunkIndex !== chunks.length) {
    throw new Error('正文分批未覆盖全部章节。');
  }

  // Pass 3: any extra batches (when planned.length > chunks.length) receive a
  // rotating representative chunk so they still have rich source text to draw from.
  for (let i = 0; i < planned.length; i++) {
    if (batchSources[i].length === 0) {
      batchSources[i].push(chunks[i % chunks.length]);
    }
  }

  return planned.map((item, idx) => ({
    sources: batchSources[idx],
    mix: item.mix,
    track: item.track,
  }));
}

export function validateGeneratedExam(
  questions: EpubExamQuestion[],
  mix: ExamMix,
  segments: ExamSourceSegment[],
) {
  if (questions.length !== examMixTotal(mix))
    throw new Error('生成的题数与设置不一致。');
  const actual: ExamMix = {
    objective: 0,
    comprehensive: 0,
    engineering: 0,
    cProgramming: 0,
  };
  const seen = new Set<string>();
  const covered = new Set<string>();
  for (const question of questions) {
    const key = question.prompt
      .normalize('NFKC')
      .replace(/\s+/g, '')
      .toLowerCase();
    if (seen.has(key))
      throw new Error('生成的试卷存在重复题目，请重试失败批次。');
    seen.add(key);
    if (question.type === 'comprehensive') actual.comprehensive++;
    else if (question.type === 'engineering') actual.engineering++;
    else if (question.type === 'cProgramming') actual.cProgramming++;
    else actual.objective++;
    question.sourceRefs?.forEach((ref) => covered.add(ref.href));
  }
  if (
    (Object.keys(mix) as Array<keyof ExamMix>).some(
      (key) => actual[key] !== mix[key],
    )
  ) {
    throw new Error('生成的题型配比与设置不一致。');
  }
  const missing = segments.find((segment) => !covered.has(segment.href));
  if (missing) throw new Error(`试卷未覆盖「${missing.label}」；请重试。`);
}
