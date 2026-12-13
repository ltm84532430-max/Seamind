import { parseDocument } from 'yaml';
import type { PureNode } from 'markmap-lib';
import {
  codeLanguageDisplayName,
  detectCodeLanguageFromSource,
  normalizeCodeBlockLanguage,
} from '../workbench/code-execution-service';
import { parseNodeTableInput } from './mindmap-table-paste';
import { parseNodeImageMarkdownInput } from './mindmap-image-paste';

export const MAX_MARKDOWN_NODE_NOTE_CHARS = 8_000;
export const MAX_AGENT_BRANCH_CHARS = 40_000;
export const MAX_MINDMAP_CODE_BLOCK_CHARS = 32_000;

export interface MarkdownNodeSource {
  kind: 'heading' | 'list' | 'block';
  id?: string;
  epubHref?: string;
  lineIndex: number;
  endLineIndex: number;
  prefix: string;
  level?: number;
  indent?: string;
  marker?: string;
  hasCheckbox?: boolean;
  label: string;
}

export type MindmapNodeOperation =
  'rename' | 'add_child' | 'add_sibling' | 'delete' | 'set_note';

export interface MarkdownCommandResult {
  markdown: string;
  lineIndex: number;
  nodeId?: string;
}

const frontmatterPattern = /^---\r?\n([\s\S]*?)\r?\n---(?=\r?\n|$)/;
const nodeIdInlinePattern = /<!--\s*seamind:id=([\w-]{1,128})\s*-->\s*$/;
const nodeIdLinePattern = /^\s*<!--\s*seamind:id=([\w-]{1,128})\s*-->\s*$/;
const nodeIdAnywherePattern = /<!--\s*seamind:id=[\w-]{1,128}\s*-->/g;
const epubHrefInlinePattern =
  /<!--\s*seamind:epub-href=([A-Za-z0-9%._~-]{1,4096})\s*-->/;
const epubHrefAnywherePattern =
  /<!--\s*seamind:epub-href=[A-Za-z0-9%._~-]{1,4096}\s*-->/g;

function frontmatterMatch(markdown: string): RegExpExecArray | null {
  return frontmatterPattern.exec(markdown);
}

export function markdownBody(markdown: string): string {
  const match = frontmatterMatch(markdown);
  if (!match) return markdown;
  return markdown.slice(match[0].length);
}

export function markdownForMindmap(markdown: string): string {
  const match = frontmatterMatch(markdown);
  if (!match) return maskNodeIdMarkers(markdown);
  const endIndex = match[0].length;
  return `${markdown.slice(0, endIndex)}${maskNodeIdMarkers(markdown.slice(endIndex))}`;
}

// Keep source positions aligned for the preview minimap and code-block edits.
export function markdownForMindmapPreview(markdown: string): string {
  return maskNodeIdMarkers(markdownBody(markdown));
}

function maskNodeIdMarkers(markdown: string): string {
  const newline = markdown.includes('\r\n') ? '\r\n' : '\n';
  const lines = markdown.split(/\r?\n/);
  let fenced = '';
  const masked = lines.map((line) => {
    const fence = line.match(/^\s*(`{3,}|~{3,})/);
    if (fenced) {
      if (
        fence &&
        fence[1][0] === fenced[0] &&
        fence[1].length >= fenced.length
      )
        fenced = '';
      return line;
    }
    if (fence) {
      fenced = fence[1];
      return line;
    }
    if (nodeIdLinePattern.test(line)) return ' '.repeat(line.length);
    if (/^\s{0,3}#{1,6}\s/.test(line) || /^\s*(?:[-+*]|\d+[.)])\s/.test(line)) {
      return line
        .replace(nodeIdAnywherePattern, (marker) => ' '.repeat(marker.length))
        .replace(epubHrefAnywherePattern, (marker) =>
          ' '.repeat(marker.length),
        );
    }
    return line;
  });
  return masked.join(newline);
}

export function normalizeMindmapText(value: string): string {
  const decoded = document.createElement('textarea');
  decoded.innerHTML = value;
  return decoded.value
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/<img\b[^>]*\balt=(["'])([^"']*)\1[^>]*>/gi, ' $2 ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/(\*\*|__)(.*?)\1/g, '$2')
    .replace(/[\\`*_~]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function nodeIdAtLine(lines: string[], lineIndex: number): string | undefined {
  const inlineId = lines[lineIndex]?.match(nodeIdInlinePattern)?.[1];
  if (inlineId) return inlineId;
  return lines[lineIndex - 1]?.match(nodeIdLinePattern)?.[1];
}

export function parseMarkdownNodeSource(
  line: string,
  lineIndex: number,
  endLineIndex = lineIndex + 1,
  id?: string,
): MarkdownNodeSource | null {
  const cleanLine = line.replace(nodeIdInlinePattern, '').trimEnd();
  const epubHref = (() => {
    const encoded = line.match(epubHrefInlinePattern)?.[1];
    if (!encoded) return undefined;
    try {
      const value = decodeURIComponent(encoded);
      // An address with control characters or backslashes is never a valid EPUB path.
      // eslint-disable-next-line no-control-regex
      return value && !/[\u0000-\u001f\\]/.test(value) ? value : undefined;
    } catch {
      return undefined;
    }
  })();
  const heading = cleanLine.match(/^(\s*)(#{1,6})(?:(\s+)(.*)|\s*)$/);
  if (heading) {
    const spacing = heading[3] || ' ';
    const content = (heading[4] ?? '').replace(/\s+#+\s*$/, '');
    return {
      kind: 'heading',
      ...(id ? { id } : {}),
      ...(epubHref ? { epubHref } : {}),
      lineIndex,
      endLineIndex,
      prefix: `${heading[1]}${heading[2]}${spacing}`,
      level: heading[2].length,
      label: normalizeMindmapText(content),
    };
  }

  const list = cleanLine.match(
    /^(\s*)([-+*]|\d+[.)])(?:(\s+)(?:\[([ xX])\]\s+)?(.*)|\s*)$/,
  );
  if (!list) return null;
  const indent = list[1];
  const marker = list[2];
  const spacing = list[3] || ' ';
  const taskPrefix = list[4] ? `[${list[4]}] ` : '';
  return {
    kind: 'list',
    ...(id ? { id } : {}),
    ...(epubHref ? { epubHref } : {}),
    lineIndex,
    endLineIndex,
    prefix: `${indent}${marker}${spacing}${taskPrefix}`,
    indent,
    marker,
    hasCheckbox: Boolean(list[4]),
    label: normalizeMindmapText(list[5] ?? ''),
  };
}

export function buildMarkdownNodeSourceMap(
  markdown: string,
  root: PureNode,
): Map<string, MarkdownNodeSource> {
  const lines = markdown.split(/\r?\n/);
  const result = new Map<string, MarkdownNodeSource>();
  const usedNodeIds = new Set<string>();
  let nodeId = 0;

  const visit = (node: PureNode, parentPath = '') => {
    nodeId += 1;
    const path = parentPath ? `${parentPath}.${nodeId}` : `${nodeId}`;
    const payload = node.payload as Record<string, unknown> | undefined;
    const lineRange = payload?.lines;
    const lineValues = Array.isArray(lineRange)
      ? lineRange.map(Number)
      : typeof lineRange === 'string'
        ? lineRange.split(',').map(Number)
        : [];
    const lineIndex = lineValues[0];
    const rawEndLineIndex = lineValues[1];
    if (
      Number.isInteger(lineIndex) &&
      lineIndex >= 0 &&
      lineIndex < lines.length
    ) {
      const endLineIndex =
        Number.isInteger(rawEndLineIndex) && rawEndLineIndex > lineIndex
          ? Math.min(rawEndLineIndex, lines.length)
          : lineIndex + 1;
      const candidateId = nodeIdAtLine(lines, lineIndex);
      const uniqueId =
        candidateId && !usedNodeIds.has(candidateId) ? candidateId : undefined;
      const source = parseMarkdownNodeSource(
        lines[lineIndex],
        lineIndex,
        endLineIndex,
        uniqueId,
      );
      if (source) {
        result.set(path, source);
        if (uniqueId) usedNodeIds.add(uniqueId);
      } else if (
        normalizeMindmapText(node.content) ||
        lines[lineIndex]?.trim()
      ) {
        const blockId =
          candidateId && !usedNodeIds.has(candidateId)
            ? candidateId
            : undefined;
        const rawLabel = normalizeMindmapText(node.content);
        const label = rawLabel || (/<img\b/i.test(node.content) ? '图片' : '');
        result.set(path, {
          kind: 'block',
          ...(blockId ? { id: blockId } : {}),
          lineIndex,
          endLineIndex,
          prefix: '',
          label,
        });
        if (blockId) usedNodeIds.add(blockId);
      }
    }
    node.children.forEach((child) => visit(child, path));
  };

  visit(root);
  return result;
}

export function findSourcePathForLine(
  lineIndex: number,
  sources: Map<string, MarkdownNodeSource>,
): string | null {
  return (
    [...sources.entries()]
      .filter(
        ([, source]) =>
          lineIndex === source.lineIndex ||
          (lineIndex > source.lineIndex && lineIndex < source.endLineIndex),
      )
      .sort((left, right) => {
        const leftSource = left[1];
        const rightSource = right[1];
        const leftRange = leftSource.endLineIndex - leftSource.lineIndex;
        const rightRange = rightSource.endLineIndex - rightSource.lineIndex;
        if (leftRange !== rightRange) return leftRange - rightRange;
        return right[0].split('.').length - left[0].split('.').length;
      })[0]?.[0] || null
  );
}

export function findMarkmapNodeByPath<
  T extends {
    state?: { path?: string };
    children?: T[];
  },
>(root: T | undefined, path: string): T | null {
  if (!root) return null;
  if (root.state?.path === path) return root;
  for (const child of root.children || []) {
    const match = findMarkmapNodeByPath(child, path);
    if (match) return match;
  }
  return null;
}

function headingSubtreeEnd(
  lines: string[],
  source: MarkdownNodeSource,
): number {
  if (source.kind !== 'heading' || source.level === undefined) {
    return Math.min(
      lines.length,
      Math.max(source.lineIndex + 1, source.endLineIndex),
    );
  }
  let fence: { marker: string; length: number } | null = null;
  for (let index = source.lineIndex + 1; index < lines.length; index += 1) {
    const line = lines[index];
    const fenceMatch = line.match(/^\s*(`{3,}|~{3,})/);
    if (fence) {
      if (
        fenceMatch &&
        fenceMatch[1][0] === fence.marker &&
        fenceMatch[1].length >= fence.length
      ) {
        fence = null;
      }
      continue;
    }
    if (fenceMatch) {
      fence = { marker: fenceMatch[1][0], length: fenceMatch[1].length };
      continue;
    }
    const next = parseMarkdownNodeSource(line, index);
    if (next?.kind === 'heading' && (next.level || 7) <= source.level)
      return index;
  }
  return lines.length;
}

function markdownNodeInsertionIndex(
  markdown: string,
  source: MarkdownNodeSource,
): number {
  const lines = markdown.split(/\r?\n/);
  let end =
    source.kind === 'heading'
      ? headingSubtreeEnd(lines, source)
      : source.kind === 'list'
        ? Math.min(
            lines.length,
            Math.max(source.lineIndex + 1, source.endLineIndex),
          )
        : source.lineIndex + 1;
  if (source.kind === 'heading' || source.kind === 'list') {
    while (end > source.lineIndex + 1 && !lines[end - 1]?.trim()) {
      end -= 1;
    }
  }
  return end;
}

function createNodeId(): string {
  const randomUUID = crypto.randomUUID;
  if (typeof randomUUID === 'function') return randomUUID.call(crypto);
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = [...bytes].map((value) => value.toString(16).padStart(2, '0'));
  return `${hex.slice(0, 4).join('')}-${hex.slice(4, 6).join('')}-${hex.slice(6, 8).join('')}-${hex.slice(8, 10).join('')}-${hex.slice(10).join('')}`;
}

export function ensureMarkdownNodeId(
  markdown: string,
  source: MarkdownNodeSource,
): { markdown: string; nodeId: string; lineIndex: number } {
  if (source.id)
    return { markdown, nodeId: source.id, lineIndex: source.lineIndex };
  const lines = markdown.split(/\r?\n/);
  if (source.lineIndex < 0 || source.lineIndex >= lines.length)
    throw new Error('找不到这个节点的 Markdown 源位置。');
  const nodeId = createNodeId();
  if (source.kind === 'heading' || source.kind === 'list') {
    const cleanLine = lines[source.lineIndex]
      .replace(nodeIdAnywherePattern, '')
      .trimEnd();
    lines[source.lineIndex] = `${cleanLine} <!-- seamind:id=${nodeId} -->`;
    return { markdown: lines.join('\n'), nodeId, lineIndex: source.lineIndex };
  }
  const markerLine = lines[source.lineIndex - 1];
  if (markerLine && nodeIdLinePattern.test(markerLine)) {
    lines[source.lineIndex - 1] = `<!-- seamind:id=${nodeId} -->`;
    return { markdown: lines.join('\n'), nodeId, lineIndex: source.lineIndex };
  }
  lines.splice(source.lineIndex, 0, `<!-- seamind:id=${nodeId} -->`);
  return {
    markdown: lines.join('\n'),
    nodeId,
    lineIndex: source.lineIndex + 1,
  };
}

function parseYamlFrontmatter(markdown: string) {
  const match = frontmatterMatch(markdown);
  const document = parseDocument(match?.[1] || '');
  if (document.errors.length)
    throw new Error(
      'Markdown YAML frontmatter 格式有误，无法安全写入节点备注。',
    );
  return { match, document };
}

export function getMarkdownNodeNote(markdown: string, nodeId: string): string {
  return getMarkdownNodeNotes(markdown).get(nodeId) || '';
}

export function getMarkdownNodeNotes(markdown: string): Map<string, string> {
  try {
    const { document } = parseYamlFrontmatter(markdown);
    const data = document.toJS() as {
      seamind?: { notes?: Record<string, unknown> };
    } | null;
    const notes = data?.seamind?.notes;
    if (!notes || typeof notes !== 'object' || Array.isArray(notes))
      return new Map();
    return new Map(
      Object.entries(notes).filter(
        (entry): entry is [string, string] => typeof entry[1] === 'string',
      ),
    );
  } catch {
    return new Map();
  }
}

export function setMarkdownNodeNote(
  markdown: string,
  nodeId: string,
  note: string,
): string {
  if (note.length > MAX_MARKDOWN_NODE_NOTE_CHARS) {
    throw new Error(
      `节点备注不能超过 ${MAX_MARKDOWN_NODE_NOTE_CHARS.toLocaleString()} 个字符。`,
    );
  }
  const { match, document } = parseYamlFrontmatter(markdown);
  const raw = document.toJS() as Record<string, unknown> | null;
  if (
    raw !== null &&
    raw !== undefined &&
    (typeof raw !== 'object' || Array.isArray(raw))
  ) {
    throw new Error('Markdown YAML frontmatter 根节点必须是对象，未写入备注。');
  }
  const metadata = raw && typeof raw === 'object' ? raw : {};
  const seamindValue = metadata.seamind;
  if (
    seamindValue !== undefined &&
    (!seamindValue ||
      typeof seamindValue !== 'object' ||
      Array.isArray(seamindValue))
  ) {
    throw new Error('YAML frontmatter 中的 seamind 字段不是对象，未写入备注。');
  }
  const seamind = (seamindValue || {}) as Record<string, unknown>;
  const notesValue = seamind.notes;
  if (
    notesValue !== undefined &&
    (!notesValue || typeof notesValue !== 'object' || Array.isArray(notesValue))
  ) {
    throw new Error(
      'YAML frontmatter 中的 seamind.notes 不是对象，未写入备注。',
    );
  }
  const notes = { ...((notesValue || {}) as Record<string, unknown>) };
  if (note.trim()) notes[nodeId] = note;
  else delete notes[nodeId];

  if (Object.keys(notes).length) seamind.notes = notes;
  else delete seamind.notes;
  if (Object.keys(seamind).length) metadata.seamind = seamind;
  else delete metadata.seamind;
  document.set('seamind', metadata.seamind ?? null);
  if (!metadata.seamind) document.delete('seamind');

  const serialized = document.toString().trimEnd();
  if (match) {
    return `---\n${serialized}\n---${markdown.slice(match[0].length)}`;
  }
  if (!metadata.seamind) return markdown;
  return `---\n${serialized}\n---\n\n${markdown}`;
}

function nodeMarker(nodeId: string): string {
  return ` <!-- seamind:id=${nodeId} -->`;
}

function encodeNodeMetadata(value: string): string {
  return encodeURIComponent(value).replace(
    /[!'()*]/g,
    (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

function withNodeMarker(
  line: string,
  nodeId: string,
  epubHref?: string,
): string {
  const cleanLine = line
    .replace(nodeIdInlinePattern, '')
    .replace(epubHrefAnywherePattern, '')
    .trimEnd();
  const chapterMarker = epubHref
    ? ` <!-- seamind:epub-href=${encodeNodeMetadata(epubHref)} -->`
    : '';
  return `${cleanLine}${chapterMarker}${nodeMarker(nodeId)}`;
}

function encodeNodeLineBreaks(value: string): string {
  return value
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.trim())
    .join('&#10;')
    .trim();
}

function formatNewNode(
  source: MarkdownNodeSource,
  operation: 'add_child' | 'add_sibling',
  text: string,
): string {
  const nodeId = createNodeId();
  text = encodeNodeLineBreaks(text);
  const label = text.trim() || '新主题';
  if (source.kind === 'heading' && source.level !== undefined) {
    const level = operation === 'add_child' ? source.level + 1 : source.level;
    // Markdown headings cap at ###### (level 6); deeper child nodes seamlessly
    // continue as Markdown list items so the mind map hierarchy can grow without limit.
    if (level > 6) {
      return `- ${label}${nodeMarker(nodeId)}`;
    }
    return `${'#'.repeat(level)} ${label}${nodeMarker(nodeId)}`;
  }
  if (source.kind === 'list') {
    const stepIndent =
      operation === 'add_child'
        ? ' '.repeat(Math.max(2, (source.marker?.length ?? 1) + 1))
        : '';
    const indent = `${source.indent || ''}${stepIndent}`;
    const isOrderedMarker = /^\d+[.)]$/.test(source.marker || '');
    const marker =
      operation === 'add_child' && isOrderedMarker ? '-' : source.marker || '-';
    const taskPrefix = source.hasCheckbox ? '[ ] ' : '';
    return `${indent}${marker} ${taskPrefix}${label}${nodeMarker(nodeId)}`;
  }
  throw new Error('只有标题或列表节点可以添加子节点或同级节点。');
}

export function applyMarkdownNodeCommand(
  markdown: string,
  source: MarkdownNodeSource,
  operation: MindmapNodeOperation,
  text = '',
): MarkdownCommandResult {
  if (operation === 'delete') {
    const lines = markdown.split(/\r?\n/);
    const endLineIndex =
      source.kind === 'heading'
        ? headingSubtreeEnd(lines, source)
        : Math.min(
            lines.length,
            Math.max(source.lineIndex + 1, source.endLineIndex),
          );
    const markerLine = lines[source.lineIndex - 1]?.match(nodeIdLinePattern);
    const removeMarkerLine = source.kind === 'block' && Boolean(markerLine);
    const startLineIndex = source.lineIndex - Number(removeMarkerLine);
    const removed = lines.splice(
      startLineIndex,
      Math.max(1, endLineIndex - source.lineIndex + Number(removeMarkerLine)),
    );
    let nextMarkdown = lines.join('\n');
    const idCounts = new Map<string, number>();
    for (const match of markdownBody(markdown).matchAll(
      /<!--\s*seamind:id=([\w-]{1,128})\s*-->/g,
    )) {
      idCounts.set(match[1], (idCounts.get(match[1]) || 0) + 1);
    }
    const removedIds = [
      ...removed.join('\n').matchAll(/<!--\s*seamind:id=([\w-]{1,128})\s*-->/g),
    ]
      .map((match) => match[1])
      .filter((nodeId) => idCounts.get(nodeId) === 1);
    for (const nodeId of removedIds)
      nextMarkdown = setMarkdownNodeNote(nextMarkdown, nodeId, '');
    return { markdown: nextMarkdown, lineIndex: startLineIndex };
  }

  const ensured = ensureMarkdownNodeId(markdown, source);
  const currentSource = {
    ...source,
    id: ensured.nodeId,
    lineIndex: ensured.lineIndex,
  };
  const lines = ensured.markdown.split(/\r?\n/);

  if (operation === 'set_note') {
    return {
      markdown: setMarkdownNodeNote(ensured.markdown, ensured.nodeId, text),
      lineIndex: ensured.lineIndex,
      nodeId: ensured.nodeId,
    };
  }

  if (operation === 'rename') {
    if (currentSource.kind === 'block')
      throw new Error('目前只能改写标题或列表节点。');
    const tableInput = parseNodeTableInput(text);
    if (tableInput) {
      const insertLines: string[] = [];
      if (
        currentSource.lineIndex > 0 &&
        lines[currentSource.lineIndex - 1]?.trim() !== ''
      ) {
        insertLines.push('');
      }
      if (tableInput.prefixText) {
        insertLines.push(
          withNodeMarker(
            `${currentSource.prefix}${encodeNodeLineBreaks(tableInput.prefixText)}`,
            ensured.nodeId,
            currentSource.epubHref,
          ),
        );
        insertLines.push('');
        insertLines.push(...tableInput.tableMarkdown.split('\n'));
      } else {
        insertLines.push(`<!-- seamind:id=${ensured.nodeId} -->`);
        insertLines.push(...tableInput.tableMarkdown.split('\n'));
      }
      if (tableInput.suffixText) {
        insertLines.push('', tableInput.suffixText);
      }
      const nextLineAfterTarget = lines[currentSource.lineIndex + 1];
      if (
        nextLineAfterTarget !== undefined &&
        nextLineAfterTarget.trim() !== ''
      ) {
        insertLines.push('');
      }
      const tableStartOffset = tableInput.prefixText
        ? insertLines.findIndex((line) => line.trimStart().startsWith('|'))
        : insertLines.findIndex((line) => line.trimStart().startsWith('|'));
      lines.splice(currentSource.lineIndex, 1, ...insertLines);
      return {
        markdown: lines.join('\n'),
        lineIndex: currentSource.lineIndex + Math.max(0, tableStartOffset),
        nodeId: ensured.nodeId,
      };
    }
    const imageInput = parseNodeImageMarkdownInput(text);
    if (imageInput) {
      const insertLines: string[] = [];
      if (
        currentSource.lineIndex > 0 &&
        lines[currentSource.lineIndex - 1]?.trim() !== ''
      ) {
        insertLines.push('');
      }
      if (imageInput.prefixText) {
        insertLines.push(
          withNodeMarker(
            `${currentSource.prefix}${encodeNodeLineBreaks(imageInput.prefixText)}`,
            ensured.nodeId,
            currentSource.epubHref,
          ),
          '',
          imageInput.imageMarkdown,
        );
      } else {
        insertLines.push(
          `<!-- seamind:id=${ensured.nodeId} -->`,
          imageInput.imageMarkdown,
        );
      }
      if (imageInput.suffixText) {
        insertLines.push('', imageInput.suffixText);
      }
      const nextLineAfterTarget = lines[currentSource.lineIndex + 1];
      if (
        nextLineAfterTarget !== undefined &&
        nextLineAfterTarget.trim() !== ''
      ) {
        insertLines.push('');
      }
      const imageOffset = insertLines.indexOf(imageInput.imageMarkdown);
      lines.splice(currentSource.lineIndex, 1, ...insertLines);
      return {
        markdown: lines.join('\n'),
        lineIndex: currentSource.lineIndex + Math.max(0, imageOffset),
        nodeId: ensured.nodeId,
      };
    }
    const encodedLabel = encodeNodeLineBreaks(text);
    if (!encodedLabel.trim()) {
      throw new Error('节点文本不能为空；如需移除该节点请点击「删除」。');
    }
    lines[currentSource.lineIndex] = withNodeMarker(
      `${currentSource.prefix}${encodedLabel}`,
      ensured.nodeId,
      currentSource.epubHref,
    );
    return {
      markdown: lines.join('\n'),
      lineIndex: currentSource.lineIndex,
      nodeId: ensured.nodeId,
    };
  }

  const insertionIndex = markdownNodeInsertionIndex(
    ensured.markdown,
    currentSource,
  );
  const tableInput = parseNodeTableInput(text);
  if (tableInput) {
    const newNodeId = createNodeId();
    const insertLines: string[] = [];
    if (insertionIndex > 0 && lines[insertionIndex - 1]?.trim() !== '') {
      insertLines.push('');
    }
    if (tableInput.prefixText) {
      insertLines.push(
        formatNewNode(currentSource, operation, tableInput.prefixText),
        '',
      );
    } else {
      insertLines.push(`<!-- seamind:id=${newNodeId} -->`);
    }
    const tableLines = tableInput.tableMarkdown.split('\n');
    const tableLineOffset = insertLines.length;
    insertLines.push(...tableLines);
    if (tableInput.suffixText) {
      insertLines.push('', tableInput.suffixText);
    }
    if (
      lines[insertionIndex] !== undefined &&
      lines[insertionIndex].trim() !== ''
    ) {
      insertLines.push('');
    }
    lines.splice(insertionIndex, 0, ...insertLines);
    return {
      markdown: lines.join('\n'),
      lineIndex: insertionIndex + tableLineOffset,
      nodeId: ensured.nodeId,
    };
  }
  const imageInput = parseNodeImageMarkdownInput(text);
  if (imageInput) {
    const newNodeId = createNodeId();
    const insertLines: string[] = [];
    if (insertionIndex > 0 && lines[insertionIndex - 1]?.trim() !== '') {
      insertLines.push('');
    }
    if (imageInput.prefixText) {
      insertLines.push(
        formatNewNode(currentSource, operation, imageInput.prefixText),
        '',
      );
    } else {
      insertLines.push(`<!-- seamind:id=${newNodeId} -->`);
    }
    const imageOffset = insertLines.length;
    insertLines.push(imageInput.imageMarkdown);
    if (imageInput.suffixText) {
      insertLines.push('', imageInput.suffixText);
    }
    if (
      lines[insertionIndex] !== undefined &&
      lines[insertionIndex].trim() !== ''
    ) {
      insertLines.push('');
    }
    lines.splice(insertionIndex, 0, ...insertLines);
    return {
      markdown: lines.join('\n'),
      lineIndex: insertionIndex + imageOffset,
      nodeId: ensured.nodeId,
    };
  }
  lines.splice(
    insertionIndex,
    0,
    formatNewNode(currentSource, operation, text),
  );
  return {
    markdown: lines.join('\n'),
    lineIndex: insertionIndex,
    nodeId: ensured.nodeId,
  };
}

function branchHeadings(markdown: string) {
  const lines = markdown
    .replace(/\r\n?/g, '\n')
    .replace(/<!--\s*seamind:id=[\w-]{1,128}\s*-->/g, '')
    .split('\n');
  const headings: Array<{ index: number; level: number; text: string }> = [];
  let fence: { marker: string; length: number } | null = null;
  lines.forEach((line, index) => {
    const fenceMatch = line.match(/^\s*(`{3,}|~{3,})/);
    if (fence) {
      if (
        fenceMatch &&
        fenceMatch[1][0] === fence.marker &&
        fenceMatch[1].length >= fence.length
      )
        fence = null;
      return;
    }
    if (fenceMatch) {
      fence = { marker: fenceMatch[1][0], length: fenceMatch[1].length };
      return;
    }
    const heading = line.match(/^\s{0,3}(#{1,6})\s+(.+?)\s*#*\s*$/);
    if (heading)
      headings.push({
        index,
        level: heading[1].length,
        text: heading[2].trim(),
      });
  });
  return { lines, headings };
}

/** Inserts a generated Markdown outline under a selected heading or list node. */
export function applyMarkdownNodeBranch(
  markdown: string,
  source: MarkdownNodeSource,
  branchMarkdown: string,
): MarkdownCommandResult {
  if (source.kind === 'block') {
    throw new Error(
      '代码或媒体节点暂不支持继续下探，请选择普通标题或列表节点。',
    );
  }
  const normalized = branchMarkdown.trim();
  if (!normalized || normalized.length > MAX_AGENT_BRANCH_CHARS) {
    throw new Error(
      `下探分支必须为 1 到 ${MAX_AGENT_BRANCH_CHARS.toLocaleString()} 个字符。`,
    );
  }
  if (/^---\s*(?:\r?\n|$)/.test(normalized)) {
    throw new Error('下探分支不能包含 Markdown YAML frontmatter。');
  }
  const parsed = branchHeadings(normalized);
  if (!parsed.headings.length) {
    throw new Error('下探结果必须包含 Markdown 标题层级，才能生成节点结构。');
  }
  const firstHeading = parsed.headings[0];
  if (parsed.lines.slice(0, firstHeading.index).some((line) => line.trim())) {
    throw new Error('下探内容必须从标题节点开始。');
  }
  const minimumLevel = Math.min(
    ...parsed.headings.map((heading) => heading.level),
  );
  const ensured = ensureMarkdownNodeId(markdown, source);
  const currentSource = {
    ...source,
    id: ensured.nodeId,
    lineIndex: ensured.lineIndex,
  };
  const insertionIndex = markdownNodeInsertionIndex(
    ensured.markdown,
    currentSource,
  );
  const output: string[] = [];
  let fence: { marker: string; length: number } | null = null;
  let currentDepth = 0;
  let activeHeadingLevel = source.level || 1;

  parsed.lines.forEach((line, index) => {
    const fenceMatch = line.match(/^\s*(`{3,}|~{3,})/);
    if (!fence) {
      const heading = parsed.headings.find((item) => item.index === index);
      if (heading) {
        const depth = heading.level - minimumLevel;
        const nodeId = createNodeId();
        if (source.kind === 'heading') {
          const level = (source.level || 1) + 1 + depth;
          activeHeadingLevel = level;
          if (level > 6) {
            const listIndent = '  '.repeat(level - 7);
            output.push(`${listIndent}- ${heading.text}${nodeMarker(nodeId)}`);
          } else {
            output.push(
              `${'#'.repeat(level)} ${heading.text}${nodeMarker(nodeId)}`,
            );
          }
        } else {
          const indent = `${source.indent || ''}  ${'  '.repeat(depth)}`;
          output.push(`${indent}- ${heading.text}${nodeMarker(nodeId)}`);
        }
        currentDepth = depth;
        return;
      }
      if (fenceMatch) {
        fence = { marker: fenceMatch[1][0], length: fenceMatch[1].length };
      }
    } else if (
      fenceMatch &&
      fenceMatch[1][0] === fence.marker &&
      fenceMatch[1].length >= fence.length
    ) {
      fence = null;
    }

    if (source.kind === 'list') {
      const contentIndent = `${source.indent || ''}  ${'  '.repeat(currentDepth + 1)}`;
      output.push(line.trim() ? `${contentIndent}${line.trimStart()}` : '');
    } else if (activeHeadingLevel > 6) {
      const contentIndent = '  '.repeat(activeHeadingLevel - 6);
      output.push(line.trim() ? `${contentIndent}${line.trimStart()}` : '');
    } else {
      output.push(line);
    }
  });

  const lines = ensured.markdown.split(/\r?\n/);
  const before =
    source.kind === 'heading' && lines[insertionIndex - 1]?.trim() ? [''] : [];
  const branch = [...before, ...output];
  const insertionLineIndex = insertionIndex + before.length;
  lines.splice(insertionIndex, 0, ...branch);
  return {
    markdown: lines.join('\n'),
    lineIndex: insertionLineIndex,
    nodeId: ensured.nodeId,
  };
}

export interface MarkdownCodeFenceInfo {
  index: number;
  language: string;
  rawLanguage: string;
  source: string;
  startLine: number;
  endLine: number;
  indent: string;
  lineCount: number;
}

export function extractMarkdownCodeFences(
  markdown: string,
): MarkdownCodeFenceInfo[] {
  const lines = markdown.split(/\r?\n/);
  const fm = frontmatterMatch(markdown);
  const startScanLine = fm ? fm[0].split(/\r?\n/).length : 0;
  const results: MarkdownCodeFenceInfo[] = [];
  let i = startScanLine;

  while (i < lines.length) {
    const opening = lines[i].match(/^([ \t]*)(`{3,}|~{3,})[ \t]*(.*)$/);
    if (!opening) {
      i += 1;
      continue;
    }
    const indent = opening[1];
    const fence = opening[2];
    const rawLang = opening[3].trim().split(/[ \t]+/, 1)[0] ?? '';
    let end = i + 1;
    while (end < lines.length) {
      const closing = lines[end].match(/^[ \t]*(`{3,}|~{3,})[ \t]*$/);
      if (
        closing &&
        closing[1][0] === fence[0] &&
        closing[1].length >= fence.length
      ) {
        break;
      }
      end += 1;
    }
    if (end >= lines.length) {
      i += 1;
      continue;
    }
    const bodyLines = lines.slice(i + 1, end).map((line) => {
      if (indent && line.startsWith(indent)) return line.slice(indent.length);
      return line;
    });
    results.push({
      index: results.length,
      language: normalizeCodeBlockLanguage(rawLang),
      rawLanguage: rawLang,
      source: bodyLines.join('\n'),
      startLine: i,
      endLine: end + 1,
      indent,
      lineCount: bodyLines.length,
    });
    i = end + 1;
  }
  return results;
}

function chooseCodeFenceDelimiter(code: string): string {
  let maxTicks = 2;
  for (const match of code.matchAll(/`{3,}/g)) {
    if (match[0].length > maxTicks) maxTicks = match[0].length;
  }
  return '`'.repeat(maxTicks + 1);
}

function buildFencedCodeLines(
  language: string,
  code: string,
  indent = '',
): string[] {
  const normalizedCode = code.replace(/\r\n?/g, '\n').replace(/\n+$/, '');
  const fence = chooseCodeFenceDelimiter(normalizedCode);
  const cleanLang = normalizeCodeBlockLanguage(language);
  const langTag = cleanLang === 'text' ? 'text' : cleanLang;
  const bodyLines = normalizedCode
    .split('\n')
    .map((line) =>
      indent ? (line.length > 0 ? `${indent}${line}` : '') : line,
    );
  return [`${indent}${fence}${langTag}`, ...bodyLines, `${indent}${fence}`];
}

export interface InsertCodeBlockOptions {
  language: string;
  code: string;
  title?: string;
}

function buildChildBlockInsertion(
  markdown: string,
  source: MarkdownNodeSource,
  options: {
    title: string;
    fallbackTitle: string;
    buildBodyLines: (indent: string) => string[];
    omitHeadingWhenLevelFits?: boolean;
  },
): MarkdownCommandResult {
  const ensured = ensureMarkdownNodeId(markdown, source);
  const currentSource: MarkdownNodeSource = {
    ...source,
    id: ensured.nodeId,
    lineIndex: ensured.lineIndex,
  };
  const lines = ensured.markdown.split(/\r?\n/);
  const insertionIndex = markdownNodeInsertionIndex(
    ensured.markdown,
    currentSource,
  );
  const cleanTitle = options.title
    .replace(/\r\n?/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const childNodeId = createNodeId();
  const blockLines: string[] = [];

  if (currentSource.kind === 'heading' && currentSource.level !== undefined) {
    const childLevel = currentSource.level + 1;
    if (cleanTitle) {
      if (childLevel > 6) {
        blockLines.push(`- ${cleanTitle}${nodeMarker(childNodeId)}`);
        blockLines.push(...options.buildBodyLines('  '));
      } else {
        blockLines.push(
          `${'#'.repeat(childLevel)} ${cleanTitle}${nodeMarker(childNodeId)}`,
        );
        blockLines.push(...options.buildBodyLines(''));
      }
    } else if (childLevel > 6) {
      blockLines.push(`- ${options.fallbackTitle}${nodeMarker(childNodeId)}`);
      blockLines.push(...options.buildBodyLines('  '));
    } else if (options.omitHeadingWhenLevelFits) {
      blockLines.push(...options.buildBodyLines(''));
    } else {
      blockLines.push(
        `${'#'.repeat(childLevel)} ${options.fallbackTitle}${nodeMarker(childNodeId)}`,
      );
      blockLines.push(...options.buildBodyLines(''));
    }
  } else {
    const stepIndent = ' '.repeat(
      Math.max(2, (currentSource.marker?.length ?? 1) + 1),
    );
    const childIndent = `${currentSource.indent || ''}${stepIndent}`;
    const label = cleanTitle || options.fallbackTitle;
    blockLines.push(`${childIndent}- ${label}${nodeMarker(childNodeId)}`);
    blockLines.push(...options.buildBodyLines(`${childIndent}  `));
  }

  const needsBlankBefore =
    currentSource.kind === 'heading' &&
    insertionIndex > 0 &&
    Boolean(lines[insertionIndex - 1]?.trim());
  const inserted = needsBlankBefore ? ['', ...blockLines] : blockLines;
  const lineIndex = insertionIndex + (needsBlankBefore ? 1 : 0);
  lines.splice(insertionIndex, 0, ...inserted);
  return {
    markdown: lines.join('\n'),
    lineIndex,
    nodeId: childNodeId,
  };
}

export function applyInsertCodeBlockCommand(
  markdown: string,
  source: MarkdownNodeSource,
  options: InsertCodeBlockOptions,
): MarkdownCommandResult {
  if (source.kind === 'block') {
    throw new Error(
      '不能在代码块或媒体节点下继续插入子代码块，请选择标题或列表节点。',
    );
  }
  const cleanCode = options.code.replace(/\r\n?/g, '\n').replace(/\n+$/, '');
  if (!cleanCode.trim()) {
    throw new Error('代码块内容不能为空。');
  }
  if (cleanCode.length > MAX_MINDMAP_CODE_BLOCK_CHARS) {
    throw new Error(
      `代码块不能超过 ${MAX_MINDMAP_CODE_BLOCK_CHARS.toLocaleString()} 个字符。`,
    );
  }
  return buildChildBlockInsertion(markdown, source, {
    title: options.title ?? '',
    fallbackTitle: `${codeLanguageDisplayName(options.language)} 代码块`,
    omitHeadingWhenLevelFits: true,
    buildBodyLines: (indent) =>
      buildFencedCodeLines(options.language, cleanCode, indent),
  });
}

export interface InsertExcelTableOptions {
  title?: string;
  tableMarkdown?: string;
  excelFence?: string;
}

export function applyInsertExcelTableCommand(
  markdown: string,
  source: MarkdownNodeSource,
  options: InsertExcelTableOptions,
): MarkdownCommandResult {
  if (source.kind === 'block') {
    throw new Error(
      '不能在代码块、表格或媒体节点下继续挂载 Excel 表格，请选择标题或列表节点。',
    );
  }
  const rawPayload = (options.excelFence ?? options.tableMarkdown ?? '')
    .replace(/\r\n?/g, '\n')
    .trim();
  if (!rawPayload) {
    throw new Error('Excel 表格内容不能为空。');
  }
  return buildChildBlockInsertion(markdown, source, {
    title: options.title ?? '',
    fallbackTitle: 'Excel 表格',
    omitHeadingWhenLevelFits: true,
    buildBodyLines: (indent) => {
      const payloadLines = rawPayload
        .split('\n')
        .map((line) => (indent && line.length > 0 ? `${indent}${line}` : line));
      // Blank line separation ensures Markdown list item wrapping does not swallow the GFM table.
      return indent ? ['', ...payloadLines] : payloadLines;
    },
  });
}

export interface InsertImageItem {
  markdown: string;
}

export function applyInsertImagesCommand(
  markdown: string,
  source: MarkdownNodeSource,
  images: InsertImageItem[],
): MarkdownCommandResult {
  if (source.kind === 'block') {
    throw new Error(
      '不能在代码块、表格或媒体节点下继续插入图片，请选择标题或列表节点。',
    );
  }
  const cleanImages = images
    .map((item) => item.markdown.replace(/\r\n?/g, ' ').trim())
    .filter(Boolean);
  if (cleanImages.length === 0) {
    throw new Error('请至少选择一张有效图片。');
  }

  const ensured = ensureMarkdownNodeId(markdown, source);
  const currentSource: MarkdownNodeSource = {
    ...source,
    id: ensured.nodeId,
    lineIndex: ensured.lineIndex,
  };
  const lines = ensured.markdown.split(/\r?\n/);
  const normalizedLabel = source.label.trim();

  // If the selected node is a freshly created placeholder ("新主题" / empty)
  // and only one image was chosen, place the image directly inside that node.
  if (
    cleanImages.length === 1 &&
    (!normalizedLabel || normalizedLabel === '新主题')
  ) {
    const rawLine = lines[currentSource.lineIndex] ?? '';
    const markerMatch = rawLine.match(nodeIdInlinePattern);
    const markerText = markerMatch
      ? markerMatch[0]
      : nodeMarker(ensured.nodeId);
    const prefix =
      currentSource.kind === 'heading' && currentSource.level !== undefined
        ? `${'#'.repeat(currentSource.level)} `
        : `${currentSource.indent || ''}${currentSource.marker || '-'} `;
    lines[currentSource.lineIndex] = `${prefix}${cleanImages[0]}${markerText}`;
    return {
      markdown: lines.join('\n'),
      lineIndex: currentSource.lineIndex,
      nodeId: ensured.nodeId,
    };
  }

  const insertionIndex = markdownNodeInsertionIndex(
    ensured.markdown,
    currentSource,
  );
  const insertedLines: string[] = [];
  let firstChildId = '';

  if (currentSource.kind === 'heading' && currentSource.level !== undefined) {
    const childLevel = currentSource.level + 1;
    const prefix = childLevel > 6 ? '- ' : `${'#'.repeat(childLevel)} `;
    for (const imgMd of cleanImages) {
      const id = createNodeId();
      if (!firstChildId) firstChildId = id;
      insertedLines.push(`${prefix}${imgMd}${nodeMarker(id)}`);
    }
  } else {
    const stepIndent = ' '.repeat(
      Math.max(2, (currentSource.marker?.length ?? 1) + 1),
    );
    const childIndent = `${currentSource.indent || ''}${stepIndent}`;
    for (const imgMd of cleanImages) {
      const id = createNodeId();
      if (!firstChildId) firstChildId = id;
      insertedLines.push(`${childIndent}- ${imgMd}${nodeMarker(id)}`);
    }
  }

  const needsBlankBefore =
    currentSource.kind === 'heading' &&
    insertionIndex > 0 &&
    Boolean(lines[insertionIndex - 1]?.trim());
  const finalLines = needsBlankBefore ? ['', ...insertedLines] : insertedLines;
  const lineIndex = insertionIndex + (needsBlankBefore ? 1 : 0);
  lines.splice(insertionIndex, 0, ...finalLines);
  return {
    markdown: lines.join('\n'),
    lineIndex,
    nodeId: firstChildId,
  };
}

export function applyConvertNodeToCodeBlockCommand(
  markdown: string,
  source: MarkdownNodeSource,
  options?: { language?: string; title?: string },
): MarkdownCommandResult {
  if (source.kind === 'block') {
    throw new Error('该节点已经是独立块节点。');
  }
  const ensured = ensureMarkdownNodeId(markdown, source);
  const lines = ensured.markdown.split(/\r?\n/);
  const rawLine = lines[ensured.lineIndex] ?? '';
  const stripped = rawLine
    .replace(nodeIdInlinePattern, '')
    .replace(epubHrefAnywherePattern, '')
    .trimEnd();
  const bodyRaw = stripped.startsWith(source.prefix)
    ? stripped.slice(source.prefix.length)
    : source.label;
  const decodedCode = bodyRaw.replace(/&#10;/gi, '\n').trim();
  if (!decodedCode) {
    throw new Error('所选节点内容为空，无法转为代码块。');
  }
  const language = options?.language
    ? normalizeCodeBlockLanguage(options.language)
    : detectCodeLanguageFromSource(decodedCode);
  const firstCommentMatch = decodedCode
    .split('\n')[0]
    ?.match(/^\s*(?:#|\/\/|--)\s*(.+)$/);
  const inferredTitle =
    options?.title?.trim() ||
    firstCommentMatch?.[1]?.trim().slice(0, 48) ||
    `${codeLanguageDisplayName(language)} 代码块`;

  const updatedHeadingLine = withNodeMarker(
    `${source.prefix}${inferredTitle}`,
    ensured.nodeId,
    source.epubHref,
  );
  const fenceIndent =
    source.kind === 'list'
      ? `${source.indent || ''}${' '.repeat(Math.max(2, (source.marker?.length ?? 1) + 1))}`
      : '';
  const fenced = buildFencedCodeLines(language, decodedCode, fenceIndent);
  lines.splice(ensured.lineIndex, 1, updatedHeadingLine, ...fenced);
  return {
    markdown: lines.join('\n'),
    lineIndex: ensured.lineIndex + 1,
    nodeId: ensured.nodeId,
  };
}

export function applyReplaceCodeBlockCommand(
  markdown: string,
  options: {
    language: string;
    code: string;
    startLine?: number;
    endLine?: number;
    blockIndex?: number;
  },
): { markdown: string; lineIndex: number; endLineIndex: number } {
  const cleanCode = options.code.replace(/\r\n?/g, '\n').replace(/\n+$/, '');
  if (cleanCode.length > MAX_MINDMAP_CODE_BLOCK_CHARS) {
    throw new Error(
      `代码块不能超过 ${MAX_MINDMAP_CODE_BLOCK_CHARS.toLocaleString()} 个字符。`,
    );
  }
  const fences = extractMarkdownCodeFences(markdown);
  let target: MarkdownCodeFenceInfo | undefined;
  if (options.startLine !== undefined) {
    target = fences.find(
      (f) =>
        f.startLine === options.startLine ||
        (options.endLine !== undefined &&
          f.startLine <= options.endLine &&
          f.endLine >= options.startLine!),
    );
  }
  if (!target && options.blockIndex !== undefined) {
    target = fences[options.blockIndex];
  }
  if (!target) {
    throw new Error('找不到要更新的代码块位置，请重新读取导图后再试。');
  }
  const lineEnding = markdown.includes('\r\n') ? '\r\n' : '\n';
  const lines = markdown.split(/\r?\n/);
  const replacement = buildFencedCodeLines(
    options.language || target.language,
    cleanCode,
    target.indent,
  );
  lines.splice(
    target.startLine,
    target.endLine - target.startLine,
    ...replacement,
  );
  return {
    markdown: lines.join(lineEnding),
    lineIndex: target.startLine,
    endLineIndex: target.startLine + replacement.length,
  };
}
