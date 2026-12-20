import { convertFileSrc, invoke } from '@tauri-apps/api/core';
import { libraryApi } from '../library/library-api';
import { epubProgressKey } from '../ebook/ebook-storage';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { extractEpubSectionPlainText } from './epub-exams';
import {
  loadExamSourceSegments,
  resolveExamSourcePlan,
  type ExamTocItem,
  type ExamSourceSegment,
} from './epub-exam-source';
import type { ExamBook } from './exam-library';

export interface Chapter {
  label: string;
  start: number;
  end: number;
  href: string;
}
export interface BookSource {
  fingerprint: string;
  chapters: Chapter[];
  length: number;
  dispose: () => void;
  sample: (
    range: Chapter | null,
    count: number,
    signal: AbortSignal,
    progress: (value: string) => void,
  ) => Promise<ExamSourceSegment[]>;
}

export function representativePages(
  start: number,
  end: number,
  count: number,
  chapters: Chapter[] = [],
) {
  const size = Math.min(12, count, end - start + 1);
  const pages: number[] = [];
  for (let i = 0; i < size; i++) {
    const lo = start + Math.floor((i * (end - start + 1)) / size);
    const hi = start + Math.floor(((i + 1) * (end - start + 1)) / size) - 1;
    const mid = Math.floor((lo + hi) / 2);
    const heading = chapters.find(
      (c) =>
        c.start >= lo &&
        c.start <= hi &&
        !/版权|封面|目录|索引|contents|index|references/i.test(c.label),
    );
    pages.push(heading ? Math.min(heading.start + 1, heading.end, hi) : mid);
  }
  return pages;
}

// Cache a bounded number of short excerpts in memory, never whole documents.
const cache = new Map<string, string>();
function remember(key: string, text: string) {
  if (cache.size >= 128) cache.delete(cache.keys().next().value!);
  cache.set(key, text);
}
function excerpt(text: string) {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (
    clean.length < 50 ||
    /^(目录|contents|版权声明|copyright)\b/i.test(clean) ||
    clean.replace(/[^\p{L}\p{N}]/gu, '').length < 32
  )
    return '';
  if (clean.length <= 3000) return clean;
  const mid = Math.floor(clean.length / 2);
  return [
    clean.slice(0, 1000),
    clean.slice(mid - 500, mid + 500),
    clean.slice(-1000),
  ].join('\n…\n');
}
async function recognize(
  pdf: PDFDocumentProxy,
  pages: number[],
  signal: AbortSignal,
) {
  const sample = await pdf.extractPages([
    { includePages: pages.map((n) => n - 1) },
  ]);
  signal.throwIfAborted();
  if (!sample || sample.length > 18 * 1024 * 1024)
    throw new Error('识别页面过大，请缩小页码范围。');
  const pdfBase64 = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1]);
    reader.onerror = () => reject(new Error('抽样页面读取失败'));
    reader.readAsDataURL(
      new Blob([new Uint8Array(sample)], { type: 'application/pdf' }),
    );
  });
  signal.throwIfAborted();
  const requestId = crypto.randomUUID();
  const cancel = () =>
    void invoke('cancel_exam_sample', { requestId }).catch(() => {});
  signal.addEventListener('abort', cancel, { once: true });
  try {
    return await invoke<string[]>('recognize_exam_sample', {
      requestId,
      pdfBase64,
    });
  } finally {
    signal.removeEventListener('abort', cancel);
  }
}

async function openPdf(
  relativePath: string,
  signal: AbortSignal,
): Promise<BookSource> {
  const [
    { getDocument, GlobalWorkerOptions },
    { default: worker },
    layout,
    opened,
  ] = await Promise.all([
    import('pdfjs-dist'),
    import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
    import('../literature/paper-pdf-layout'),
    libraryApi.openPdfBook({ relativePath }),
  ]);
  signal.throwIfAborted();
  GlobalWorkerOptions.workerSrc = worker;
  const task = getDocument({ url: convertFileSrc(opened.path) });
  const dispose = () => void task.destroy().catch(() => {});
  signal.addEventListener('abort', dispose, { once: true });
  try {
    const pdf = await task.promise;
    const outline = await layout.readPdfOutline(pdf).catch(() => []);
    const chapters = outline.map((entry, i) => ({
      label: entry.title,
      start: entry.pageNumber,
      href: '#page=' + entry.pageNumber,
      end:
        (outline
          .slice(i + 1)
          .find(
            (o) => o.depth <= entry.depth && o.pageNumber > entry.pageNumber,
          )?.pageNumber ?? pdf.numPages + 1) - 1,
    }));
    return {
      fingerprint: opened.sha256,
      chapters,
      length: pdf.numPages,
      dispose,
      async sample(range, count, abort, progress) {
        const pages = representativePages(
          range?.start ?? 1,
          range?.end ?? pdf.numPages,
          count,
          chapters,
        );
        const texts = new Map<number, string>();
        const missing: number[] = [];
        const key = (n: number) => opened.sha256 + ':' + n;
        for (const n of pages) {
          abort.throwIfAborted();
          progress('抽取正文 · 第 ' + n + ' 页');
          let text = cache.get(key(n));
          if (!text) {
            const page = await pdf.getPage(n);
            try {
              const blocks = await layout.extractPageParagraphBlocks(page);
              text = excerpt(blocks.map((b) => b.text).join('\n'));
              if (!text)
                text = excerpt(
                  (await page.getTextContent()).items
                    .map((item) => ('str' in item ? item.str : ''))
                    .join(' '),
                );
            } catch {
              // Keep other usable pages when this PDF page has a damaged text layer.
              abort.throwIfAborted();
            } finally {
              page.cleanup();
            }
          }
          if (text) {
            texts.set(n, text);
            remember(key(n), text);
          } else missing.push(n);
        }
        abort.throwIfAborted();
        if (
          !texts.size ||
          ([...texts.values()].join('').length < 200 && missing.length)
        ) {
          const chosen = representativePages(0, missing.length - 1, 4).map(
            (i) => missing[i],
          );
          progress('文字较少，正在本地识别第 ' + chosen.join('、') + ' 页…');
          try {
            const ocr = await recognize(pdf, chosen, abort);
            chosen.forEach((page, i) => {
              const text = excerpt(ocr[i] ?? '');
              if (text) {
                remember(key(page), text);
                texts.set(page, text);
              }
            });
          } catch (error) {
            if (!texts.size)
              throw new Error(
                '未能识别扫描页，请改选页码或补充正文。' + String(error),
              );
          }
        }
        return pages
          .filter((n) => texts.has(n))
          .map((n) => ({
            sectionIndex: n - 1,
            label: '第 ' + n + ' 页',
            href: '#page=' + n,
            text: texts.get(n)!,
          }));
      },
    };
  } catch (e) {
    dispose();
    throw e;
  }
}

interface FoliateBook {
  toc?: ExamTocItem[];
  sections: { id: string; loadText: () => Promise<string | null> }[];
  resolveHref: (href: string) => { index: number } | null;
  destroy?: () => void;
}
export async function openBookSource(
  book: ExamBook,
  signal: AbortSignal,
): Promise<BookSource> {
  const relativePath = book.relativePath;
  if (book.kind === 'pdf') return openPdf(relativePath, signal);
  const path = await libraryApi.openEpubBook({ relativePath });
  // @ts-expect-error Foliate ships as an untyped JavaScript submodule.
  const { makeBook } = await import('../../../../packages/foliate-js/view.js');
  signal.throwIfAborted();
  const doc: FoliateBook = await makeBook(convertFileSrc(path));
  const dispose = () => doc.destroy?.();
  if (signal.aborted) {
    dispose();
    signal.throwIfAborted();
  }
  signal.addEventListener('abort', dispose, { once: true });
  const toc = doc.toc ?? [];
  const resolve = (href: string) => {
    try {
      return doc.resolveHref(href);
    } catch {
      return null;
    }
  };
  const chapters: Chapter[] = [];
  const visit = (items: ExamTocItem[]) => {
    for (const item of items) {
      const index = resolve(item.href)?.index;
      if (index !== undefined && index >= 0)
        chapters.push({
          start: index + 1,
          end: index + 1,
          href: item.href,
          label:
            (typeof item.label === 'string'
              ? item.label
              : Object.values(item.label ?? {})[0]) ||
            '第 ' + (index + 1) + ' 节',
        });
      visit(item.subitems ?? []);
    }
  };
  visit(toc);
  const fingerprint = epubProgressKey(book);
  return {
    fingerprint,
    chapters,
    length: doc.sections.length,
    dispose,
    async sample(range, count, abort, progress) {
      if (range) {
        const plan = resolveExamSourcePlan(
          toc,
          range.href,
          null,
          range.start - 1,
          resolve,
          'section',
        );
        if (!plan) throw new Error('章节定位失败，请试试全书要点。');
        const parts = await loadExamSourceSegments(
          plan,
          toc,
          doc.sections,
          resolve,
        );
        return representativePages(0, parts.length - 1, count)
          .map((i) => ({ ...parts[i], text: excerpt(parts[i].text) }))
          .filter((p) => p.text);
      }
      const result: ExamSourceSegment[] = [];
      for (const n of representativePages(
        1,
        doc.sections.length,
        count,
        chapters,
      )) {
        abort.throwIfAborted();
        const section = doc.sections[n - 1];
        if (!section?.loadText) continue;
        const chapter = chapters.find((c) => c.start === n);
        progress('抽取正文 · ' + (chapter?.label || '第 ' + n + ' 节'));
        const key = fingerprint + ':' + n;
        let text = cache.get(key);
        if (!text) {
          try {
            const raw = await section.loadText();
            if (!raw) continue;
            text = excerpt(extractEpubSectionPlainText(raw));
          } catch {
            abort.throwIfAborted();
            continue;
          }
        }
        if (!text) continue;
        remember(key, text);
        result.push({
          sectionIndex: n - 1,
          href: chapter?.href || section.id,
          label: chapter?.label || '第 ' + n + ' 节',
          text,
        });
      }
      return result;
    },
  };
}
