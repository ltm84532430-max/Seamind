import { collectMarkdownMediaReferences } from '../../knowledge/markdown-media';

export interface MarkdownOutlineHeading {
  index: number;
  level: number;
  text: string;
  /** 1-based line number of the heading itself. */
  startLine: number;
  /** 1-based inclusive end line of the section (up to the next heading of same or higher level). */
  endLine: number;
  /** Character offset of the heading line in the original document. */
  offset: number;
  /** Character length of the section (including heading). */
  charCount: number;
}

export interface MarkdownDocumentOutline {
  totalLines: number;
  totalChars: number;
  wordCount: number;
  localImageCount: number;
  headings: MarkdownOutlineHeading[];
}

export type MarkdownSectionPatchOperation =
  | 'replace_section'
  | 'insert_after_heading'
  | 'insert_before_heading'
  | 'replace_lines';

export interface MarkdownSectionPatchInput {
  operation: MarkdownSectionPatchOperation;
  headingQuery?: string;
  headingIndex?: number;
  startLine?: number;
  endLine?: number;
  /** For `insert_after_heading`: when true, inserts at the end of the matched section instead of right below the heading line. */
  atSectionEnd?: boolean;
  content: string;
}

export interface MarkdownSectionPatchResult {
  nextMarkdown: string;
  targetStartLine: number;
  targetEndLine: number;
  matchedHeading: string | null;
  diffPreview: string;
}

function normalizeEol(raw: string): { lines: string[]; eol: string } {
  const eol = raw.includes('\r\n') ? '\r\n' : '\n';
  return { lines: raw.split(/\r?\n/), eol };
}

/**
 * Parses Markdown ATX headings (`#` .. `######`) while ignoring `#` inside fenced code blocks,
 * and computes exact 1-based `[startLine, endLine]` section spans for surgical editing.
 */
export function parseMarkdownOutline(
  markdown: string,
): MarkdownDocumentOutline {
  const raw = markdown ?? '';
  const lines = raw === '' ? [] : raw.split(/\r?\n/);
  const rawHeadings: Array<{
    level: number;
    text: string;
    startLine: number;
    offset: number;
  }> = [];

  let inFence = false;
  let fenceChar = '';
  let offset = 0;

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const trimmed = line.trim();
    const fenceMatch = /^(`{3,}|~{3,})/.exec(trimmed);
    if (fenceMatch) {
      const ch = fenceMatch[1][0];
      if (!inFence) {
        inFence = true;
        fenceChar = ch;
      } else if (ch === fenceChar) {
        inFence = false;
        fenceChar = '';
      }
    } else if (!inFence) {
      const headingMatch = /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(trimmed);
      if (headingMatch) {
        rawHeadings.push({
          level: headingMatch[1].length,
          text: headingMatch[2].trim().slice(0, 160),
          startLine: i + 1,
          offset,
        });
      }
    }
    offset += line.length + 1;
  }

  const headings: MarkdownOutlineHeading[] = rawHeadings.map((h, idx) => {
    let endLine = lines.length;
    for (let j = idx + 1; j < rawHeadings.length; j += 1) {
      if (rawHeadings[j].level <= h.level) {
        endLine = rawHeadings[j].startLine - 1;
        break;
      }
    }
    while (endLine > h.startLine && lines[endLine - 1]?.trim() === '') {
      endLine -= 1;
    }
    const sectionText = lines.slice(h.startLine - 1, endLine).join('\n');
    return {
      index: idx,
      level: h.level,
      text: h.text,
      startLine: h.startLine,
      endLine: Math.max(h.startLine, endLine),
      offset: h.offset,
      charCount: sectionText.length,
    };
  });

  const cjkChars = (raw.match(/[\u4e00-\u9fff]/g) ?? []).length;
  const latinWords = (
    raw.replace(/[\u4e00-\u9fff]/g, ' ').match(/[A-Za-z0-9_]+/g) ?? []
  ).length;

  return {
    totalLines: lines.length,
    totalChars: raw.length,
    wordCount: cjkChars + latinWords,
    localImageCount: collectMarkdownMediaReferences(raw).length,
    headings,
  };
}

function findTargetHeading(
  headings: readonly MarkdownOutlineHeading[],
  headingQuery?: string,
  headingIndex?: number,
): MarkdownOutlineHeading {
  if (typeof headingIndex === 'number' && Number.isInteger(headingIndex)) {
    const byIdx = headings[headingIndex];
    if (!byIdx) {
      throw new Error(
        `找不到索引为 ${headingIndex} 的章节标题（文档共有 ${headings.length} 个标题）。`,
      );
    }
    return byIdx;
  }

  const query = (headingQuery ?? '').trim().replace(/^#+\s*/, '');
  if (!query) {
    throw new Error('请提供 headingQuery 或 headingIndex 来定位目标章节。');
  }
  const lower = query.toLowerCase();

  const exact = headings.find((h) => h.text.trim().toLowerCase() === lower);
  if (exact) return exact;

  const partial = headings.find((h) => h.text.toLowerCase().includes(lower));
  if (partial) return partial;

  const sample = headings
    .slice(0, 8)
    .map((h) => `L${h.startLine}: ${h.text}`)
    .join('；');
  throw new Error(
    `未在当前文档中找到匹配「${query}」的章节标题。已有标题：${sample || '（无标题）'}`,
  );
}

function buildCompactDiffPreview(
  beforeLines: readonly string[],
  afterLines: readonly string[],
  startLine: number,
  maxLines = 48,
): string {
  const out: string[] = [];
  out.push(`@@ L${startLine} @@`);
  for (const line of beforeLines.slice(0, Math.floor(maxLines / 2))) {
    out.push(`- ${line}`);
  }
  if (beforeLines.length > Math.floor(maxLines / 2)) {
    out.push(
      `- …（省略其余 ${beforeLines.length - Math.floor(maxLines / 2)} 行旧内容）`,
    );
  }
  for (const line of afterLines.slice(0, Math.floor(maxLines / 2))) {
    out.push(`+ ${line}`);
  }
  if (afterLines.length > Math.floor(maxLines / 2)) {
    out.push(
      `+ …（省略其余 ${afterLines.length - Math.floor(maxLines / 2)} 行新内容）`,
    );
  }
  return out.join('\n');
}

/**
 * Applies a surgical section or line-range patch to a Markdown document without touching unrelated sections.
 */
export function applyMarkdownSectionPatch(
  markdown: string,
  patch: MarkdownSectionPatchInput,
): MarkdownSectionPatchResult {
  const raw = markdown ?? '';
  const { lines, eol } = normalizeEol(raw);
  const patchLines = patch.content.replace(/\r\n/g, '\n').split('\n');

  if (patch.operation === 'replace_lines') {
    const startLine = patch.startLine ?? 0;
    const endLine = patch.endLine ?? startLine;
    if (
      !Number.isInteger(startLine) ||
      !Number.isInteger(endLine) ||
      startLine < 1 ||
      endLine < startLine ||
      (lines.length > 0 && startLine > lines.length + 1)
    ) {
      throw new Error(
        `无效的行号范围 L${startLine}–L${endLine}（文档共 ${lines.length} 行）。`,
      );
    }
    const clampedEnd = Math.min(lines.length, endLine);
    const beforeSlice = lines.slice(startLine - 1, clampedEnd);
    const nextLines = [
      ...lines.slice(0, startLine - 1),
      ...patchLines,
      ...lines.slice(clampedEnd),
    ];
    return {
      nextMarkdown: nextLines.join(eol),
      targetStartLine: startLine,
      targetEndLine: clampedEnd,
      matchedHeading: null,
      diffPreview: buildCompactDiffPreview(beforeSlice, patchLines, startLine),
    };
  }

  const outline = parseMarkdownOutline(raw);
  const heading = findTargetHeading(
    outline.headings,
    patch.headingQuery,
    patch.headingIndex,
  );

  if (patch.operation === 'replace_section') {
    const beforeSlice = lines.slice(heading.startLine - 1, heading.endLine);
    const nextLines = [
      ...lines.slice(0, heading.startLine - 1),
      ...patchLines,
      ...lines.slice(heading.endLine),
    ];
    return {
      nextMarkdown: nextLines.join(eol),
      targetStartLine: heading.startLine,
      targetEndLine: heading.endLine,
      matchedHeading: heading.text,
      diffPreview: buildCompactDiffPreview(
        beforeSlice,
        patchLines,
        heading.startLine,
      ),
    };
  }

  if (patch.operation === 'insert_before_heading') {
    const insertIdx = heading.startLine - 1;
    const insertion = [...patchLines, ''];
    const nextLines = [
      ...lines.slice(0, insertIdx),
      ...insertion,
      ...lines.slice(insertIdx),
    ];
    return {
      nextMarkdown: nextLines.join(eol),
      targetStartLine: heading.startLine,
      targetEndLine: heading.startLine,
      matchedHeading: heading.text,
      diffPreview: buildCompactDiffPreview([], patchLines, heading.startLine),
    };
  }

  // insert_after_heading
  const insertAtLine = patch.atSectionEnd ? heading.endLine : heading.startLine;
  const insertion = ['', ...patchLines];
  const nextLines = [
    ...lines.slice(0, insertAtLine),
    ...insertion,
    ...lines.slice(insertAtLine),
  ];
  return {
    nextMarkdown: nextLines.join(eol),
    targetStartLine: insertAtLine + 1,
    targetEndLine: insertAtLine + 1,
    matchedHeading: heading.text,
    diffPreview: buildCompactDiffPreview([], patchLines, insertAtLine + 1),
  };
}
