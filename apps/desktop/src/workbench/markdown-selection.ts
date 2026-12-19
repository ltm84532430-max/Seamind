import { markdownBody } from '../mindmap/commands';
import { collectKnowledgeBlockAnchors } from '../knowledge/knowledge-block-anchors';
import {
  previewSourceBlockRange,
  previewSourceBlockSelector,
} from './markdown-preview-source';

const marks = {
  highlight: { tag: 'mark', delimiters: ['=='] },
  bold: { tag: 'strong, b', delimiters: ['**', '__'] },
  italic: { tag: 'em, i', delimiters: ['*', '_'] },
  strike: { tag: 's, del', delimiters: ['~~'] },
} as const;

export type MarkdownMark = keyof typeof marks;

interface TextSourceRange {
  from: number;
  to: number;
  active: Partial<Record<MarkdownMark, boolean>>;
  remove: Partial<Record<MarkdownMark, string>>;
}

interface SelectionAnchorBlock {
  endOffset: number;
  endingLine: number;
  standalone: boolean;
}

const markNames = Object.keys(marks) as MarkdownMark[];
const generatedText =
  'a, code, pre, svg, button, .kb-article-code, .katex, .seamind-footnotes, [contenteditable="true"]';

function occurrences(haystack: string, needle: string): number[] {
  const offsets: number[] = [];
  for (
    let index = haystack.indexOf(needle);
    index >= 0;
    index = haystack.indexOf(needle, index + needle.length)
  ) {
    offsets.push(index);
  }
  return offsets;
}

function findTextSource(
  node: Text,
  start: number,
  end: number,
  root: HTMLElement,
  source: string,
  bodyOffset: number,
  lineOffsets: readonly number[],
): TextSourceRange | null {
  const parent = node.parentElement;
  if (!parent || parent.closest(generatedText)) return null;
  const block = parent.closest(previewSourceBlockSelector);
  const lines = block && root.contains(block) && previewSourceBlockRange(block);
  if (!lines || !block || lines[0] >= lineOffsets.length) return null;
  const blockStart = bodyOffset + lineOffsets[lines[0]];
  const blockEnd =
    lines[1] < lineOffsets.length
      ? bodyOffset + lineOffsets[lines[1]]
      : source.length;
  const raw = source.slice(blockStart, blockEnd);
  const normalized = raw.replaceAll('\r\n', '\n');
  const needle = node.data.trim();
  if (!needle) return null;

  const sourceMatches = occurrences(normalized, needle);
  const displayMatches = occurrences(block.textContent ?? '', needle);
  if (sourceMatches.length !== displayMatches.length || !sourceMatches.length)
    return null;
  const prefix = node.ownerDocument.createRange();
  prefix.selectNodeContents(block);
  const leadingWhitespace = node.data.length - node.data.trimStart().length;
  prefix.setEnd(node, leadingWhitespace);
  const occurrenceIndex = displayMatches.indexOf(prefix.toString().length);
  if (occurrenceIndex < 0) return null;

  const removedReturns = Array.from(
    raw.matchAll(/\r\n/g),
    (match, index) => match.index - index,
  );
  const rawOffset = (position: number) =>
    blockStart +
    position +
    removedReturns.filter((offset) => offset < position).length;
  const normalStart = sourceMatches[occurrenceIndex];
  const from = rawOffset(normalStart + start - leadingWhitespace);
  const to = rawOffset(normalStart + end - leadingWhitespace);
  if (
    source.slice(from, to).replaceAll('\r\n', '\n') !==
      node.data.slice(start, end) ||
    source.slice(from - 1, from) === '\\'
  )
    return null;
  const active: TextSourceRange['active'] = {};
  const remove: TextSourceRange['remove'] = {};
  for (const name of markNames) {
    const mark = parent.closest(marks[name].tag);
    if (!mark || !block.contains(mark)) continue;
    active[name] = true;
    if (node.data.slice(start, end) !== mark.textContent) continue;
    const delimiter = marks[name].delimiters.find(
      (value) =>
        source.slice(from - value.length, from) === value &&
        source.slice(to, to + value.length) === value,
    );
    if (delimiter) remove[name] = delimiter;
  }
  return { from, to, active, remove };
}

export interface MarkdownPreviewSelection {
  source: string;
  text: string;
  parts: TextSourceRange[];
  linkable: boolean;
  footnoteOffset?: number;
  anchorBlock?: SelectionAnchorBlock;
}

function locateSelectionAnchorBlock(
  node: Text,
  root: HTMLElement,
  source: string,
  bodyOffset: number,
  lineOffsets: readonly number[],
): SelectionAnchorBlock | undefined {
  const parent = node.parentElement;
  const mapped = parent?.closest(previewSourceBlockSelector);
  if (!mapped || !root.contains(mapped)) return undefined;
  let block = mapped;
  for (
    let ancestor = mapped.parentElement;
    ancestor && ancestor !== root;
    ancestor = ancestor.parentElement
  ) {
    if (
      ancestor.matches('blockquote, table, ul, ol') &&
      previewSourceBlockRange(ancestor)
    )
      block = ancestor;
  }
  const range = previewSourceBlockRange(block);
  if (!range) return undefined;
  const end =
    range[1] < lineOffsets.length
      ? bodyOffset + lineOffsets[range[1]]
      : source.length;
  const endOffset = source.slice(0, end).trimEnd().length;
  return {
    endOffset,
    endingLine: source.slice(0, endOffset).split('\n').length - 1,
    standalone: block.tagName !== 'P',
  };
}

export function readMarkdownPreviewSelection(
  root: HTMLElement,
  range: Range,
  source: string,
): MarkdownPreviewSelection | null {
  if (range.collapsed || !root.contains(range.commonAncestorContainer))
    return null;
  const text = range.toString().trim();
  if (!text) return null;
  const body = markdownBody(source);
  const lineOffsets = [
    0,
    ...Array.from(body.matchAll(/\n/g), (match) => match.index + 1),
  ];
  const parts: TextSourceRange[] = [];
  const common = range.commonAncestorContainer;
  const walker = common.ownerDocument!.createTreeWalker(
    common,
    NodeFilter.SHOW_TEXT,
  );
  let skippedText = false;
  let footnoteOffset: number | undefined;
  let anchorBlock: SelectionAnchorBlock | undefined;
  let node =
    common.nodeType === Node.TEXT_NODE
      ? (common as Text)
      : (walker.nextNode() as Text | null);
  for (; node; node = walker.nextNode() as Text | null) {
    if (!range.intersectsNode(node)) continue;
    const start = range.startContainer === node ? range.startOffset : 0;
    const end =
      range.endContainer === node ? range.endOffset : node.data.length;
    const selected = node.data.slice(start, end);
    if (!selected.trim()) continue;
    const from = start + selected.length - selected.trimStart().length;
    const to = start + selected.trimEnd().length;
    const part = findTextSource(
      node,
      from,
      to,
      root,
      source,
      source.length - body.length,
      lineOffsets,
    );
    if (part && part.from < part.to && (parts.at(-1)?.to ?? -1) <= part.from) {
      parts.push(part);
      anchorBlock = locateSelectionAnchorBlock(
        node,
        root,
        source,
        source.length - body.length,
        lineOffsets,
      );
      const closingMarks = Object.values(part.remove).filter(Boolean);
      footnoteOffset =
        part.to + Math.max(0, ...closingMarks.map((mark) => mark.length));
    } else {
      skippedText = true;
      const block = node.parentElement?.closest(previewSourceBlockSelector);
      const lines =
        block && root.contains(block) && previewSourceBlockRange(block);
      if (
        lines &&
        block.matches('p, li, blockquote, td, th, h1, h2, h3, h4, h5, h6')
      ) {
        const end = lineOffsets[lines[1]] ?? body.length;
        footnoteOffset =
          source.length - body.length + body.slice(0, end).trimEnd().length;
      }
    }
  }
  return {
    source,
    text,
    parts,
    footnoteOffset,
    anchorBlock,
    linkable: !skippedText && parts.length === 1 && !/[[\]|\r\n]/.test(text),
  };
}

export function applySelectionMark(
  selection: MarkdownPreviewSelection,
  mark: MarkdownMark,
): string {
  let source = selection.source;
  const remove = selection.parts.every((part) => part.active[mark]);
  for (const part of [...selection.parts].reverse()) {
    const { from, to } = part;
    const content = source.slice(from, to);
    if (remove) {
      const delimiter = part.remove[mark];
      if (delimiter)
        source =
          source.slice(0, from - delimiter.length) +
          content +
          source.slice(to + delimiter.length);
    } else if (!part.active[mark]) {
      const delimiter = marks[mark].delimiters[0];
      source =
        source.slice(0, from) +
        delimiter +
        content +
        delimiter +
        source.slice(to);
    }
  }
  return source;
}

export function linkSelection(
  selection: MarkdownPreviewSelection,
  target: string,
): string {
  if (!selection.linkable || /[[\]|#\r\n]/.test(target))
    return selection.source;
  const { from, to } = selection.parts[0];
  return (
    selection.source.slice(0, from) +
    '[[' +
    target +
    '|' +
    selection.text +
    ']]' +
    selection.source.slice(to)
  );
}

export function linkSelectionWithSourceAnchor(
  selection: MarkdownPreviewSelection,
  target: string,
  blockId: string,
): { source: string; blockId: string } | null {
  const block = selection.anchorBlock;
  const part = selection.parts[0];
  if (
    !block ||
    !part ||
    block.endOffset < part.to ||
    !/^[A-Za-z0-9-]{1,128}$/.test(blockId)
  )
    return null;
  const linked = linkSelection(selection, target);
  if (linked === selection.source) return null;
  const existing = collectKnowledgeBlockAnchors(selection.source);
  const anchor = existing.find(
    ({ lineIndex, standalone }) =>
      lineIndex === block.endingLine && (!block.standalone || standalone),
  );
  if (anchor) return { source: linked, blockId: anchor.id };
  if (existing.some(({ id }) => id === blockId)) return null;
  const offset = block.endOffset + linked.length - selection.source.length;
  const newline = selection.source.includes('\r\n') ? '\r\n' : '\n';
  const marker = block.standalone
    ? newline + newline + '^' + blockId + newline
    : ' ^' + blockId;
  return {
    source: linked.slice(0, offset) + marker + linked.slice(offset),
    blockId,
  };
}
