import {
  parseHtmlCardDefinition,
  type HtmlCardDefinition,
} from '../app/app-style-utils';
import { markdownBody } from '../mindmap/commands';

export const DEFAULT_DOC_HTML_WIDTH = 860;
export const DEFAULT_DOC_HTML_HEIGHT = 480;

export function clampDocHtmlWidth(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_DOC_HTML_WIDTH;
  return Math.max(180, Math.min(960, Math.round(value)));
}

export function clampDocHtmlHeight(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_DOC_HTML_HEIGHT;
  return Math.max(120, Math.min(700, Math.round(value)));
}

/**
 * Formats an imported local HTML asset as a canonical `seamind-html-card`
 * fenced code block compatible with both Knowledge Base documents and Mindmaps.
 */
export function formatHtmlCardMarkdownBlock(input: {
  assetId: string;
  entryPath: string;
  title: string;
  width?: number;
  height?: number;
}): string {
  const card: HtmlCardDefinition = {
    assetId: input.assetId.trim(),
    entryPath: input.entryPath.replace(/\\/g, '/').trim(),
    title: (input.title.trim() || '本地 HTML').slice(0, 120),
    width: clampDocHtmlWidth(input.width ?? DEFAULT_DOC_HTML_WIDTH),
    height: clampDocHtmlHeight(input.height ?? DEFAULT_DOC_HTML_HEIGHT),
  };
  return `\`\`\`seamind-html-card\n${JSON.stringify(card, null, 2)}\n\`\`\``;
}

/**
 * Inserts a fenced `seamind-html-card` block cleanly into Markdown source
 * at an optional cursor offset, or appends at the end with clean paragraph spacing.
 */
export function insertHtmlEmbedIntoMarkdown(
  source: string,
  blockMarkdown: string,
  cursorOffset?: number | null,
): string {
  const block = blockMarkdown.trim();
  if (!block) return source;
  if (
    typeof cursorOffset === 'number' &&
    Number.isFinite(cursorOffset) &&
    cursorOffset >= 0 &&
    cursorOffset <= source.length
  ) {
    const before = source.slice(0, cursorOffset).replace(/\s+$/, '');
    const after = source.slice(cursorOffset).replace(/^\s+/, '');
    const prefix = before ? `${before}\n\n` : '';
    const suffix = after ? `\n\n${after}` : '\n';
    return `${prefix}${block}${suffix}`;
  }
  const trimmed = source.trimEnd();
  return `${trimmed ? `${trimmed}\n\n` : ''}${block}\n`;
}

/**
 * Extracts and validates an `HtmlCardDefinition` from a rendered HTML card
 * placeholder element in `MarkdownPreview`.
 */
export function extractHtmlCardFromElement(
  el: HTMLElement,
): HtmlCardDefinition | null {
  return parseHtmlCardDefinition({
    assetId: el.dataset.seamindAssetId ?? el.dataset.assetId ?? '',
    entryPath: el.dataset.seamindEntryPath ?? el.dataset.entryPath ?? '',
    title: el.dataset.seamindTitle ?? el.dataset.title ?? el.textContent ?? '',
    width: Number(
      el.dataset.seamindWidth ?? el.dataset.width ?? DEFAULT_DOC_HTML_WIDTH,
    ),
    height: Number(
      el.dataset.seamindHeight ?? el.dataset.height ?? DEFAULT_DOC_HTML_HEIGHT,
    ),
  });
}

function insertBlockAtOffset(
  body: string,
  offset: number,
  block: string,
  newline: string,
): string {
  const before = body.slice(0, offset).replace(/(?:\r?\n)+$/, '');
  const after = body.slice(offset).replace(/^(?:\r?\n)+/, '');
  const sep = newline + newline;
  const parts: string[] = [];
  if (before) parts.push(before);
  parts.push(block);
  if (after) parts.push(after);
  return parts.join(sep) + newline;
}

/**
 * Moves a `seamind-html-card` fenced block from body line range `[fromStart, fromEnd)`
 * to target body line `toLine`, preserving YAML frontmatter and clean paragraph spacing.
 */
export function moveDocumentHtmlEmbed(
  markdown: string,
  fromStart: number,
  fromEnd: number,
  toLine: number,
  assetId: string,
): string {
  if (
    !Number.isInteger(fromStart) ||
    !Number.isInteger(fromEnd) ||
    !Number.isInteger(toLine) ||
    fromStart < 0 ||
    fromEnd <= fromStart ||
    (toLine >= fromStart && toLine <= fromEnd)
  ) {
    return markdown;
  }

  const body = markdownBody(markdown);
  const newline = markdown.includes('\r\n') ? '\r\n' : '\n';
  const offsets = [
    0,
    ...Array.from(body.matchAll(/\n/g), (match) => match.index + 1),
  ];
  const from = offsets[fromStart];
  const end = fromEnd >= offsets.length ? body.length : offsets[fromEnd];
  const to = toLine >= offsets.length ? body.length : offsets[toLine];
  if (from === undefined || end === undefined || to === undefined) {
    return markdown;
  }

  const rawSlice = body.slice(from, end).trim();
  if (
    !/^ {0,3}(?:`{3,}|~{3,})\s*seamind-html-card\b/i.test(rawSlice) ||
    (assetId && !rawSlice.includes(assetId))
  ) {
    return markdown;
  }

  // Remove the original fenced block cleanly along with at most one trailing blank line
  let removeEnd = end;
  const trailingBlank = body.slice(removeEnd).match(/^(?:\r?\n)/);
  if (trailingBlank && from > 0) {
    removeEnd += trailingBlank[0].length;
  }
  const removedLen = removeEnd - from;
  const withoutBlock = body.slice(0, from) + body.slice(removeEnd);
  const adjustedTo =
    to <= from
      ? to
      : Math.max(0, Math.min(withoutBlock.length, to - removedLen));

  const relocated = insertBlockAtOffset(
    withoutBlock,
    adjustedTo,
    rawSlice,
    newline,
  );
  const preamble = markdown.slice(0, markdown.length - body.length);
  return preamble
    ? preamble + newline + newline + relocated.replace(/^(?:\r?\n)+/, '')
    : relocated;
}
