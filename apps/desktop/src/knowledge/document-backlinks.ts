import { useEffect, useMemo, useState } from 'react';
import type { MapDocument } from '../library/library';
import { libraryApi } from '../library/library-api';
import {
  collectKnowledgeWikilinks,
  findWikilinkTarget,
} from './knowledge-markdown';
import type { KnowledgeDocumentLocation } from './knowledge-document-location';
import { normalizeGraphPath } from './knowledge-graph-index';
import { useVaultGraph } from './vault-graph-store';

export type BacklinkOccurrence = Extract<
  KnowledgeDocumentLocation,
  { kind: 'reference' | 'line' }
> & {
  surroundingContext?: string;
  raw?: string;
  displayText?: string;
};

export interface DocumentBacklink {
  document: MapDocument;
  count: number;
  firstLine: number;
  occurrences: readonly BacklinkOccurrence[];
}

export interface IncomingUnlinkedOccurrence {
  lineIndex: number;
  startCol: number;
  endCol: number;
  matchedTerm: string;
  lineText: string;
  surroundingContext: string;
}

export interface IncomingUnlinkedMention {
  document: MapDocument;
  count: number;
  occurrences: readonly IncomingUnlinkedOccurrence[];
}

type References = ReturnType<typeof collectKnowledgeWikilinks>;
export type OpenKnowledgeDocuments = Readonly<
  Record<string, { source: string }>
>;
const referenceCache = new Map<string, Promise<References>>();

function documentReferences(document: MapDocument): Promise<References> {
  const key = JSON.stringify([
    document.id,
    document.relativePath,
    document.updatedAt,
  ]);
  const cached = referenceCache.get(key);
  if (cached) return cached;
  const references = libraryApi
    .openDocument({ relativePath: document.relativePath })
    .then(({ markdown }) => collectKnowledgeWikilinks(markdown))
    .catch((error) => {
      referenceCache.delete(key);
      throw error;
    });
  referenceCache.set(key, references);
  if (referenceCache.size > 512) {
    const oldest = referenceCache.keys().next().value;
    if (oldest) referenceCache.delete(oldest);
  }
  return references;
}

export function resolveDocumentBacklink(
  referenceDocument: MapDocument,
  references: References,
  currentPath: string,
  documents: readonly MapDocument[],
): DocumentBacklink | null {
  if (referenceDocument.relativePath === currentPath) return null;
  const matched = references.flatMap(
    ({ rawTarget, lineIndex, context, occurrence }): BacklinkOccurrence[] =>
      findWikilinkTarget(rawTarget, documents)?.relativePath === currentPath
        ? [
            {
              kind: 'reference',
              targetPath: currentPath,
              rawTarget,
              lineIndex,
              context,
              occurrence,
            },
          ]
        : [],
  );
  return matched.length
    ? {
        document: referenceDocument,
        count: matched.length,
        firstLine: matched[0].lineIndex,
        occurrences: matched,
      }
    : null;
}

interface BacklinkState {
  backlinks: DocumentBacklink[];
  loading: boolean;
  failed: number;
}

interface LoadedBacklinks extends BacklinkState {
  path: string;
  catalog: readonly MapDocument[];
}

const empty: BacklinkState = { backlinks: [], loading: false, failed: 0 };

export function useDocumentBacklinks(
  enabled: boolean,
  currentPath: string,
  documents: readonly MapDocument[] | undefined,
  openDocuments?: OpenKnowledgeDocuments,
) {
  const [snapshot, setSnapshot] = useState<LoadedBacklinks>();
  const [retry, setRetry] = useState(0);
  const vault = useVaultGraph(enabled);
  const indexedBacklinks = useMemo(() => {
    if (!enabled || !vault.store || !documents) return [];
    const path = normalizeGraphPath(currentPath);
    const target = path ? vault.index.byPath.get(path) : undefined;
    if (!target) return [];
    const byPath = new Map(
      documents.map((doc) => [normalizeGraphPath(doc.relativePath), doc]),
    );
    return (vault.index.incomingIndex.get(target.id) ?? []).flatMap(
      (edge): DocumentBacklink[] => {
        if (edge.sourceId === target.id) return [];
        const source = vault.index.nodes.get(edge.sourceId);
        const document = source ? byPath.get(source.path) : undefined;
        if (!document) return [];
        const counts = new Map<string, number>();
        const occurrences = edge.occurrences.map((ref): BacklinkOccurrence => {
          const {
            line,
            context,
            surroundingContext,
            target: rawTarget,
            raw,
            displayText,
          } = ref;
          const resolved =
            ref.syntax === 'wiki'
              ? findWikilinkTarget(rawTarget, documents)
              : undefined;
          if (resolved?.relativePath !== target.path)
            return {
              kind: 'line',
              lineIndex: line,
              context,
              surroundingContext,
              raw,
              displayText,
            };
          const key = JSON.stringify([line, rawTarget]);
          const occurrence = counts.get(key) ?? 0;
          counts.set(key, occurrence + 1);
          return {
            kind: 'reference',
            rawTarget,
            targetPath: target.path,
            lineIndex: line,
            context,
            surroundingContext,
            raw,
            displayText,
            occurrence,
          };
        });
        return [
          {
            document,
            occurrences,
            count: occurrences.length,
            firstLine: occurrences[0].lineIndex,
          },
        ];
      },
    );
  }, [currentPath, documents, enabled, vault.index, vault.store]);
  useEffect(() => {
    if (!enabled || vault.store || !documents?.length) return;
    const candidates = documents.filter(
      (doc) => doc.kind === 'doc' && doc.relativePath !== currentPath,
    );
    if (!candidates.length) {
      setSnapshot({ ...empty, path: currentPath, catalog: documents });
      return;
    }
    let cancelled = false;
    setSnapshot({
      backlinks: [],
      loading: true,
      failed: 0,
      path: currentPath,
      catalog: documents,
    });
    void (async () => {
      const backlinks: DocumentBacklink[] = [];
      let failed = 0;
      for (
        let offset = 0;
        offset < candidates.length && !cancelled;
        offset += 8
      ) {
        const batch = candidates.slice(offset, offset + 8);
        const results = await Promise.allSettled(
          batch.map((document) => {
            const openDocument = openDocuments?.[document.relativePath];
            return openDocument
              ? collectKnowledgeWikilinks(openDocument.source)
              : documentReferences(document);
          }),
        );
        if (cancelled) return;
        results.forEach((result, index) => {
          if (result.status === 'rejected') {
            failed += 1;
            return;
          }
          const backlink = resolveDocumentBacklink(
            batch[index],
            result.value,
            currentPath,
            documents,
          );
          if (backlink) backlinks.push(backlink);
        });
      }
      if (!cancelled)
        setSnapshot({
          backlinks,
          loading: false,
          failed,
          path: currentPath,
          catalog: documents,
        });
    })();
    return () => {
      cancelled = true;
    };
  }, [enabled, currentPath, documents, openDocuments, retry, vault.store]);

  const incomingUnlinkedMentions = useMemo(() => {
    if (!enabled || !vault.store || !documents) return [];
    const path = normalizeGraphPath(currentPath);
    const target = path ? vault.index.byPath.get(path) : undefined;
    if (!target) return [];
    return findIncomingUnlinkedMentions(
      target.path,
      [target.title, ...target.aliases],
      vault.sources,
      documents,
    );
  }, [
    currentPath,
    documents,
    enabled,
    vault.index,
    vault.sources,
    vault.store,
  ]);

  if (vault.store) {
    return {
      backlinks: indexedBacklinks,
      incomingUnlinkedMentions,
      sources: vault.sources,
      loading: vault.loading,
      failed: vault.failedPaths.length,
      onRetry: vault.store.retry,
    };
  }

  return {
    ...(enabled && documents?.length
      ? snapshot?.path === currentPath && snapshot.catalog === documents
        ? snapshot
        : { ...empty, loading: true }
      : empty),
    incomingUnlinkedMentions: [] as IncomingUnlinkedMention[],
    sources: vault.sources,
    onRetry: () => setRetry((value) => value + 1),
  };
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function isAsciiWord(term: string): boolean {
  return /^[A-Za-z0-9_]+$/.test(term);
}

/**
 * Masks inline code, existing wikilinks, markdown links, and HTML/Obsidian comments
 * with same-length placeholders so column offsets remain exact.
 */
function maskNonPlainMarkdown(line: string): string {
  const mask = (m: string) => '\u0000'.repeat(m.length);
  return line
    .replace(/(`+).*?\1/g, mask)
    .replace(/!?\[\[[^\]\n]+\]\]/g, mask)
    .replace(/!?\[[^\]]*\]\([^)]+\)/g, mask)
    .replace(/<!--.*?-->/g, mask)
    .replace(/%%.*?%%/g, mask);
}

/**
 * Scans all other indexed vault Markdown documents for unlinked plain-text mentions
 * of the target document's title or aliases (Obsidian Backlinks "Unlinked mentions").
 */
export function findIncomingUnlinkedMentions(
  targetPath: string,
  candidateTerms: readonly string[],
  sources: ReadonlyMap<string, string>,
  documents: readonly MapDocument[],
  maxFiles = 40,
): IncomingUnlinkedMention[] {
  const normalizedTarget = normalizeGraphPath(targetPath);
  if (!normalizedTarget) return [];
  const terms = [
    ...new Set(
      candidateTerms.map((t) => t.trim()).filter((t) => t.length >= 2),
    ),
  ].sort((a, b) => b.length - a.length);
  if (terms.length === 0) return [];

  const byPath = new Map<string, MapDocument>();
  for (const doc of documents) {
    const norm = normalizeGraphPath(doc.relativePath);
    if (norm && doc.kind === 'doc') byPath.set(norm, doc);
  }

  const pattern = new RegExp(
    terms
      .map((term) =>
        isAsciiWord(term) ? `\\b${escapeRegExp(term)}\\b` : escapeRegExp(term),
      )
      .join('|'),
    'gi',
  );

  const results: IncomingUnlinkedMention[] = [];

  for (const [docPath, rawSource] of sources) {
    if (docPath === normalizedTarget) continue;
    const doc = byPath.get(docPath);
    if (!doc) continue;
    const lines = rawSource.replace(/^\uFEFF/, '').split(/\r?\n/);
    const fmEnd =
      lines[0]?.trim() === '---'
        ? lines.findIndex((l, i) => i > 0 && /^(---|\.\.\.)$/.test(l.trim()))
        : -1;
    let fence: string | null = null;
    const occurrences: IncomingUnlinkedOccurrence[] = [];

    for (let i = fmEnd + 1; i < lines.length; i += 1) {
      const line = lines[i];
      const fenceMatch = /^\s*(`{3,}|~{3,})/.exec(line);
      if (fence) {
        if (fenceMatch && fenceMatch[1].startsWith(fence)) fence = null;
        continue;
      }
      if (fenceMatch) {
        fence = fenceMatch[1];
        continue;
      }
      const masked = maskNonPlainMarkdown(line);
      pattern.lastIndex = 0;
      let match = pattern.exec(masked);
      while (match) {
        const startCol = match.index;
        const endCol = startCol + match[0].length;
        const matchedTerm = line.slice(startCol, endCol);
        const surroundStart = Math.max(fmEnd + 1, i - 1);
        const surroundEnd = Math.min(lines.length - 1, i + 1);
        const surroundingContext = lines
          .slice(surroundStart, surroundEnd + 1)
          .map((item) => item.trim())
          .filter(Boolean)
          .join('\n');
        occurrences.push({
          lineIndex: i,
          startCol,
          endCol,
          matchedTerm,
          lineText: line.trim(),
          surroundingContext,
        });
        if (occurrences.length >= 12) break;
        match = pattern.exec(masked);
      }
      if (occurrences.length >= 12) break;
    }

    if (occurrences.length > 0) {
      results.push({
        document: doc,
        count: occurrences.length,
        occurrences,
      });
      if (results.length >= maxFiles) break;
    }
  }

  results.sort(
    (a, b) => b.count - a.count || b.document.updatedAt - a.document.updatedAt,
  );
  return results;
}

/**
 * Rewrites a specific unlinked occurrence in a source document into a [[wikilink]].
 */
export function linkIncomingMentionInMarkdown(
  source: string,
  occurrence: Pick<
    IncomingUnlinkedOccurrence,
    'lineIndex' | 'startCol' | 'endCol' | 'matchedTerm'
  >,
  targetTitle: string,
  targetPath: string,
  useShortestTitle = true,
): string | null {
  const eol = source.includes('\r\n') ? '\r\n' : '\n';
  const lines = source.split(/\r?\n/);
  const line = lines[occurrence.lineIndex];
  if (line === undefined) return null;
  const slice = line.slice(occurrence.startCol, occurrence.endCol);
  if (slice.toLowerCase() !== occurrence.matchedTerm.toLowerCase()) return null;
  const linkTarget = useShortestTitle ? targetTitle : targetPath;
  const replacement =
    linkTarget.toLowerCase() === slice.toLowerCase()
      ? `[[${slice}]]`
      : `[[${linkTarget}|${slice}]]`;
  lines[occurrence.lineIndex] =
    line.slice(0, occurrence.startCol) +
    replacement +
    line.slice(occurrence.endCol);
  return lines.join(eol);
}

/**
 * Unwraps wikilinks pointing to a deleted note back into their original plain text
 * (alias if present, otherwise the deleted note's title), and removes orphan
 * `^seamind-...` block anchors that were generated for selection-linked notes.
 */
export function stripDeletedNoteWikilinks(
  source: string,
  deletedDoc: Pick<MapDocument, 'relativePath' | 'title'>,
  allDocuments: readonly MapDocument[],
): { source: string; changed: boolean } {
  const deletedNorm = normalizeGraphPath(deletedDoc.relativePath);
  if (!deletedNorm) return { source, changed: false };
  const deletedLower = deletedNorm.normalize('NFC').toLowerCase();
  const deletedStemLower = deletedLower.replace(/\.md$/i, '');

  const eol = source.includes('\r\n') ? '\r\n' : '\n';
  const lines = source.split(/\r?\n/);
  const fmEnd =
    lines[0]?.trim() === '---'
      ? lines.findIndex((l, i) => i > 0 && /^(---|\.\.\.)$/.test(l.trim()))
      : -1;

  let fence: string | null = null;
  let changed = false;
  const wikiRe = /(!?)\[\[([^\]\n|]+?)(?:\|([^\]\n]+?))?\]\]/g;
  const unwrappedLineIndices = new Set<number>();

  const matchesDeletedTarget = (rawTarget: string): boolean => {
    const notePart = rawTarget.split('#')[0].trim().replaceAll('\\', '/');
    if (!notePart) return false;
    const norm = normalizeGraphPath(notePart);
    if (norm) {
      const lower = norm.normalize('NFC').toLowerCase();
      if (lower === deletedLower || lower === deletedStemLower) return true;
    }
    const resolved = findWikilinkTarget(rawTarget, allDocuments);
    if (resolved) {
      const resolvedNorm = normalizeGraphPath(resolved.relativePath);
      if (resolvedNorm?.normalize('NFC').toLowerCase() === deletedLower) {
        return true;
      }
    }
    return false;
  };

  for (let i = fmEnd + 1; i < lines.length; i += 1) {
    const line = lines[i];
    const fenceMatch = /^\s*(`{3,}|~{3,})/.exec(line);
    if (fence) {
      if (fenceMatch && fenceMatch[1].startsWith(fence)) fence = null;
      continue;
    }
    if (fenceMatch) {
      fence = fenceMatch[1];
      continue;
    }
    if (!line.includes('[[')) continue;

    // Preserve inline code spans and comments untouched
    const protectedRanges: Array<[number, number]> = [];
    const protectRe = /(`+).*?\1|<!--.*?-->|%%.*?%%/g;
    let pMatch = protectRe.exec(line);
    while (pMatch) {
      protectedRanges.push([pMatch.index, pMatch.index + pMatch[0].length]);
      pMatch = protectRe.exec(line);
    }
    const inProtected = (idx: number) =>
      protectedRanges.some(([s, e]) => idx >= s && idx < e);

    let nextLine = '';
    let last = 0;
    let lineChanged = false;
    wikiRe.lastIndex = 0;
    let m = wikiRe.exec(line);
    while (m) {
      const start = m.index;
      if (!inProtected(start) && matchesDeletedTarget(m[2])) {
        nextLine += line.slice(last, start);
        const alias = m[3]?.trim();
        const fallback =
          deletedDoc.title.trim() ||
          m[2]
            .split('#')[0]
            .replaceAll('\\', '/')
            .split('/')
            .pop()
            ?.replace(/\.md$/i, '') ||
          '';
        nextLine += alias || fallback;
        last = start + m[0].length;
        lineChanged = true;
      }
      m = wikiRe.exec(line);
    }

    if (lineChanged) {
      nextLine += line.slice(last);
      // Clean trailing auto-generated ^seamind-... block anchor on the same line
      nextLine = nextLine.replace(/[ \t]+\^seamind-[a-z0-9_-]+\s*$/i, '');
      lines[i] = nextLine;
      unwrappedLineIndices.add(i);
      changed = true;
    }
  }

  if (!changed) return { source, changed: false };

  // Also strip standalone ^seamind-... line immediately following an unwrapped block
  const finalLines: string[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    if (
      /^\s*\^seamind-[a-z0-9_-]+\s*$/i.test(lines[i]) &&
      (unwrappedLineIndices.has(i - 1) ||
        (lines[i - 1]?.trim() === '' && unwrappedLineIndices.has(i - 2)))
    ) {
      if (
        finalLines.length > 0 &&
        finalLines[finalLines.length - 1].trim() === ''
      ) {
        finalLines.pop();
      }
      continue;
    }
    finalLines.push(lines[i]);
  }

  return { source: finalLines.join(eol), changed: true };
}
