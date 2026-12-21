import type { GraphLibraryFile, MapDocument } from '../library/library';
import {
  parseGraphDocument,
  type ParsedGraphDocument,
} from './graph-link-parser';
import {
  buildGraphIndex,
  normalizeGraphPath,
  type GraphIndex,
} from './knowledge-graph-index';

export interface GraphExclusions {
  folders: readonly string[];
  files: readonly string[];
}

export const emptyGraphExclusions: GraphExclusions = { folders: [], files: [] };

export interface GraphIndexInput {
  documents: readonly MapDocument[];
  files?: Readonly<Record<string, GraphLibraryFile>>;
  drafts?: Readonly<
    Record<string, { source: string; revision: number; savedRevision: number }>
  >;
  exclusions?: GraphExclusions;
}

interface IndexedDocument {
  id: string;
  revision: string;
  source: string;
  parsed: ParsedGraphDocument;
}

export interface GraphIdentityHistory {
  files: [string, { id: string; revision: string }][];
  aliases: [string, string][];
}

export interface IndexUpdate {
  index: GraphIndex;
  editorNotePaths: ReadonlyMap<string, readonly string[]>;
  sources: ReadonlyMap<string, string>;
  failedPaths: string[];
}

/** Incrementally materializes one vault from the library watcher's snapshots. */
export class KnowledgeGraphIndexer {
  private catalog = new Map<string, IndexedDocument>();
  private files: Map<string, { id: string; revision: string }>;
  private historicalPaths: Map<string, string>;
  private pending = new Map<string, Promise<IndexedDocument>>();
  private sequence = 0;

  constructor(
    private readonly readMarkdown: (
      paths: string[],
    ) => Promise<Record<string, string>>,
    history?: GraphIdentityHistory,
  ) {
    this.files = new Map(history?.files ?? []);
    this.historicalPaths = new Map(history?.aliases ?? []);
  }

  identityHistory(): GraphIdentityHistory {
    return { files: [...this.files], aliases: [...this.historicalPaths] };
  }

  cancel() {
    this.sequence += 1;
  }

  async update(input: GraphIndexInput): Promise<IndexUpdate | undefined> {
    const sequence = ++this.sequence;
    const excludedFiles = new Set(
      input.exclusions?.files.map(normalizeGraphPath),
    );
    const excludedFolders = (input.exclusions?.folders ?? [])
      .map(normalizeGraphPath)
      .filter(Boolean);
    const included = (path: string) =>
      !excludedFiles.has(path) &&
      !excludedFolders.some((folder) => path.startsWith(`${folder}/`));
    const documents = input.documents.flatMap((doc) => {
      const path = normalizeGraphPath(doc.relativePath);
      return path && included(path) ? [{ ...doc, relativePath: path }] : [];
    });
    const attachments = Object.entries(input.files ?? {}).flatMap(
      ([path, file]) =>
        !file.contentRevision && included(path)
          ? [{ path, modifiedAt: file.modifiedAt }]
          : [],
    );
    const nextPaths = new Set(
      input.documents.map((doc) => normalizeGraphPath(doc.relativePath)),
    );
    const removedByRevision = new Map<
      string,
      Array<{ path: string; id: string }>
    >();
    for (const [path, item] of this.files) {
      if (nextPaths.has(path)) continue;
      const previous = removedByRevision.get(item.revision) ?? [];
      previous.push({ path, id: item.id });
      removedByRevision.set(item.revision, previous);
    }
    const addedRevisions = new Map<string, number>();
    for (const doc of documents) {
      const revision = input.files?.[doc.relativePath]?.contentRevision;
      if (revision && !this.files.has(doc.relativePath)) {
        addedRevisions.set(revision, (addedRevisions.get(revision) ?? 0) + 1);
      }
    }
    const updatedCatalog = new Map<string, IndexedDocument>();
    const identities = new Map<string, { id: string; revision: string }>();
    for (const [path, file] of this.files) {
      if (nextPaths.has(path)) identities.set(path, file);
    }
    const claimedIds = new Set([...identities.values()].map(({ id }) => id));
    const failures: string[] = [];
    for (let offset = 0; offset < documents.length; offset += 12) {
      const batch = documents.slice(offset, offset + 12);
      const requested: string[] = [];
      const sources = Promise.resolve().then<Record<string, string>>(() =>
        requested.length ? this.readMarkdown(requested) : {},
      );
      const parsed = await Promise.allSettled(
        batch.map((doc) => {
          const path = doc.relativePath;
          const previous = this.catalog.get(path);
          const file = input.files?.[path];
          const revision =
            file?.contentRevision ?? `${doc.id}:${doc.updatedAt}`;
          const draft = input.drafts?.[path];
          const renamed =
            addedRevisions.get(revision) === 1 &&
            removedByRevision.get(revision)?.length === 1
              ? removedByRevision.get(revision)?.[0]
              : undefined;
          const proposed = renamed?.id ?? doc.id;
          let id = this.files.get(path)?.id;
          if (!id) {
            id = claimedIds.has(proposed)
              ? `file:${path}:${revision}`
              : proposed;
            claimedIds.add(id);
          }
          identities.set(path, { id, revision });
          const dirty = draft && draft.revision !== draft.savedRevision;
          if (dirty) {
            const draftRevision = `draft:${draft.revision}:${draft.source}`;
            if (previous?.revision === draftRevision) return previous;
            return {
              id,
              revision: draftRevision,
              source: draft.source,
              parsed: parseGraphDocument(draft.source),
            };
          }
          if (previous?.revision === revision) return previous;
          const moved = renamed ? this.catalog.get(renamed.path) : undefined;
          if (moved?.revision === revision) return { ...moved, id };
          const jobKey = JSON.stringify([path, revision, id]);
          const existing = this.pending.get(jobKey);
          if (existing) return existing;
          requested.push(path);
          const job = sources
            .then((sourcesByPath) => {
              if (!Object.hasOwn(sourcesByPath, path))
                throw new Error(`缺少索引文件 ${path}`);
              const rawSource = sourcesByPath[path];
              return {
                id,
                revision,
                source: rawSource,
                parsed: parseGraphDocument(rawSource),
              };
            })
            .finally(() => this.pending.delete(jobKey));
          this.pending.set(jobKey, job);
          return job;
        }),
      );
      if (sequence !== this.sequence) return undefined;
      parsed.forEach((result, index) => {
        const path = batch[index].relativePath;
        if (result.status === 'fulfilled')
          updatedCatalog.set(path, result.value);
        else failures.push(path);
      });
    }
    if (sequence !== this.sequence) return undefined;
    const resolvedDocuments = documents.map((doc) => ({
      ...doc,
      id: identities.get(doc.relativePath)?.id ?? doc.id,
    }));
    for (const [path, previous] of this.files) {
      if (!nextPaths.has(path)) this.historicalPaths.set(path, previous.id);
    }
    this.catalog = updatedCatalog;
    this.files = identities;
    const liveIds = new Set([...identities.values()].map(({ id }) => id));
    for (const [path, id] of this.historicalPaths) {
      if (!liveIds.has(id) || nextPaths.has(path))
        this.historicalPaths.delete(path);
    }
    const editorNotePaths = new Map<string, string[]>();
    for (const [path, item] of updatedCatalog) {
      for (const { fileId } of item.parsed.editorFiles ?? []) {
        const paths = editorNotePaths.get(fileId);
        if (paths) paths.push(path);
        else editorNotePaths.set(fileId, [path]);
      }
    }
    return {
      editorNotePaths,
      index: buildGraphIndex(
        resolvedDocuments,
        new Map([...updatedCatalog].map(([path, item]) => [path, item.parsed])),
        attachments,
        this.historicalPaths,
      ),
      sources: new Map(
        [...updatedCatalog].map(([path, item]) => [path, item.source]),
      ),
      failedPaths: failures,
    };
  }
}
