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

type BacklinkOccurrence = Extract<
  KnowledgeDocumentLocation,
  { kind: 'reference' | 'line' }
>;

export interface DocumentBacklink {
  document: MapDocument;
  count: number;
  firstLine: number;
  occurrences: readonly BacklinkOccurrence[];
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
          const { line, context, target: rawTarget } = ref;
          const resolved =
            ref.syntax === 'wiki'
              ? findWikilinkTarget(rawTarget, documents)
              : undefined;
          if (resolved?.relativePath !== target.path)
            return { kind: 'line', lineIndex: line, context };
          const key = JSON.stringify([line, rawTarget]);
          const occurrence = counts.get(key) ?? 0;
          counts.set(key, occurrence + 1);
          return {
            kind: 'reference',
            rawTarget,
            targetPath: target.path,
            lineIndex: line,
            context,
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

  if (vault.store) {
    return {
      backlinks: indexedBacklinks,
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
    onRetry: () => setRetry((value) => value + 1),
  };
}
