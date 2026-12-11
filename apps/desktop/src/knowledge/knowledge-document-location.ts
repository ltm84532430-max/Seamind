import type { MapDocument } from '../library/library';
import { markdownBody } from '../mindmap/commands';
import { extractMarkdownHeadings } from '../workbench/markdown-outline';
import { collectKnowledgeBlockAnchors } from './knowledge-block-anchors';
import {
  collectKnowledgeWikilinks,
  findWikilinkTarget,
} from './knowledge-markdown';
import { normalizeKnowledgePath } from './knowledge-split-model';

export type KnowledgeDocumentLocation =
  | { kind: 'anchor'; anchor: string }
  | { kind: 'line'; lineIndex: number; context: string }
  | {
      kind: 'reference';
      targetPath: string;
      lineIndex: number;
      rawTarget: string;
      context?: string;
      occurrence?: number;
    };

export interface KnowledgeLocationRequest {
  path: string;
  paneIndex: number;
  nonce: number;
  location: KnowledgeDocumentLocation;
}

export interface ResolvedKnowledgeDocumentLocation {
  lineIndex: number;
  bodyLineIndex: number;
  headingIndex?: number;
  blockId?: string;
  reference?: {
    rawTarget: string;
    occurrence: number;
    priorBodyLines: readonly number[];
  };
}

function normalizedText(value: string): string {
  return value.normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase();
}

function readableAnchor(anchor: string): string {
  try {
    return decodeURIComponent(anchor).trim();
  } catch {
    return anchor.trim();
  }
}

function headingSlug(text: string): string {
  return normalizedText(text)
    .replace(/[^\p{L}\p{M}\p{N}\s_-]/gu, '')
    .replace(/\s+/g, '-');
}

export function resolveKnowledgeDocumentLocation(
  source: string,
  target: KnowledgeDocumentLocation,
  documents: readonly MapDocument[] = [],
): ResolvedKnowledgeDocumentLocation | null {
  const prefix = source.slice(0, source.length - markdownBody(source).length);
  const bodyOffset = prefix.split('\n').length - 1;
  const atLine = (lineIndex: number) => ({
    lineIndex,
    bodyLineIndex: Math.max(0, lineIndex - bodyOffset),
  });

  if (target.kind === 'line') {
    const lines = source.split(/\r?\n/);
    if (lines[target.lineIndex]?.trim() === target.context)
      return atLine(target.lineIndex);
    const matches = lines.flatMap((line, index) =>
      line.trim() === target.context ? [index] : [],
    );
    return matches.length === 1 ? atLine(matches[0]) : null;
  }

  if (target.kind === 'anchor') {
    const anchor = readableAnchor(target.anchor);
    if (!anchor) return null;
    if (anchor.startsWith('^')) {
      const marker = collectKnowledgeBlockAnchors(source).find(
        (entry) => entry.id === anchor.slice(1),
      );
      return marker
        ? { ...atLine(marker.lineIndex), blockId: marker.id }
        : null;
    }
    const headings = extractMarkdownHeadings(source);
    const matchText = (heading: string, text: string) =>
      normalizedText(heading) === normalizedText(text) ||
      headingSlug(heading) === normalizedText(text);
    const levels = anchor
      .split('#')
      .map((text) => text.trim())
      .filter(Boolean);
    const parents: typeof headings = [];
    const candidates: number[] = [];
    headings.forEach((heading, index) => {
      while (parents.at(-1) && parents.at(-1)!.depth >= heading.depth)
        parents.pop();
      const chain = [...parents, heading];
      if (
        matchText(heading.text, anchor) ||
        (levels.length > 1 &&
          chain.length >= levels.length &&
          levels.every((part, depth) =>
            matchText(chain[chain.length - levels.length + depth].text, part),
          ))
      ) {
        candidates.push(index);
      }
      parents.push(heading);
    });
    const matched = candidates.length === 1 ? candidates[0] : -1;
    return matched >= 0
      ? { ...atLine(headings[matched].lineIndex), headingIndex: matched }
      : null;
  }

  const rawTarget = normalizedText(target.rawTarget);
  const targetPath = normalizeKnowledgePath(target.targetPath);
  const candidates = collectKnowledgeWikilinks(source).filter((link) => {
    if (normalizedText(link.rawTarget) !== rawTarget) return false;
    if (!documents.length) return true;
    const linkedDoc = findWikilinkTarget(link.rawTarget, documents);
    return Boolean(
      linkedDoc &&
      normalizeKnowledgePath(linkedDoc.relativePath) === targetPath,
    );
  });
  if (!candidates.length) return null;

  const lines = source.split(/\r?\n/);
  const actualOccurrence = target.occurrence ?? 0;
  const pickOnLine = (lineIndex: number) =>
    candidates.filter((candidate) => candidate.lineIndex === lineIndex)[
      actualOccurrence
    ];
  const context = target.context?.trim();
  const exact =
    !context || lines[target.lineIndex]?.trim() === context
      ? pickOnLine(target.lineIndex)
      : undefined;
  const contextLines = context
    ? [...new Set(candidates.map((candidate) => candidate.lineIndex))].filter(
        (index) => lines[index]?.trim() === context,
      )
    : [];
  const sameContext =
    contextLines.length === 1 ? pickOnLine(contextLines[0]) : undefined;
  const found =
    exact ??
    sameContext ??
    (candidates.length === 1 && actualOccurrence === 0
      ? candidates[0]
      : undefined);
  if (!found) return null;
  const occurrence = Math.min(
    actualOccurrence,
    candidates.filter((candidate) => candidate.lineIndex === found.lineIndex)
      .length - 1,
  );

  return {
    ...atLine(found.lineIndex),
    reference: {
      rawTarget: found.rawTarget,
      occurrence,
      priorBodyLines: candidates
        .filter((candidate) => candidate.lineIndex < found.lineIndex)
        .map((candidate) => candidate.lineIndex - bodyOffset),
    },
  };
}
