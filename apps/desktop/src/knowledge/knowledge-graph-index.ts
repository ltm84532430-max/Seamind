import type { MapDocument } from '../library/library';
import type { ParsedGraphDocument, ParsedGraphLink } from './graph-link-parser';

export interface GraphAttachment {
  path: string;
  modifiedAt: number;
}

export interface DocumentNode {
  id: string;
  path: string;
  title: string;
  folder: string;
  type: 'doc' | 'mindmap' | 'attachment';
  aliases: string[];
  tags: string[];
  modifiedAt: number;
  inDegree: number;
  outDegree: number;
  isOrphan: boolean;
}

export interface GraphOccurrence extends ParsedGraphLink {
  heading?: string;
  blockId?: string;
}

export interface DocumentEdge {
  id: string;
  sourceId: string;
  targetId: string;
  type: GraphOccurrence['type'];
  weight: number;
  occurrences: GraphOccurrence[];
}

export interface UnresolvedLink extends GraphOccurrence {
  sourceId: string;
  sourcePath: string;
  targetPath: string;
  reason: 'missing' | 'ambiguous' | 'outside-root';
}

export interface GraphIndex {
  nodes: ReadonlyMap<string, DocumentNode>;
  byPath: ReadonlyMap<string, DocumentNode>;
  edges: readonly DocumentEdge[];
  incomingIndex: ReadonlyMap<string, readonly DocumentEdge[]>;
  outgoingIndex: ReadonlyMap<string, readonly DocumentEdge[]>;
  unresolvedLinks: readonly UnresolvedLink[];
}

export interface GraphFilters {
  direction: 'all' | 'incoming' | 'outgoing';
  search?: string;
  folder?: string;
  tag?: string;
  type?: DocumentNode['type'];
  orphans?: 'include' | 'only' | 'hide';
  attachments?: boolean;
}

export interface GraphView {
  nodes: DocumentNode[];
  edges: DocumentEdge[];
}

export function normalizeGraphPath(path: string): string | null {
  const parts: string[] = [];
  for (const segment of path.replaceAll('\\', '/').split('/')) {
    if (!segment || segment === '.') continue;
    if (segment === '..') {
      if (!parts.length) return null;
      parts.pop();
    } else {
      parts.push(segment);
    }
  }
  return parts.join('/');
}

function decode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function key(value: string) {
  return value.normalize('NFC').toLowerCase();
}

function folderOf(path: string) {
  return path.slice(0, Math.max(0, path.lastIndexOf('/')));
}

function fileName(path: string) {
  return path.slice(path.lastIndexOf('/') + 1);
}

function register(byKey: Map<string, Set<string>>, name: string, id: string) {
  const normalized = key(name);
  if (!byKey.has(normalized)) byKey.set(normalized, new Set());
  byKey.get(normalized)!.add(id);
}

export function buildGraphIndex(
  documents: readonly MapDocument[],
  parsed: ReadonlyMap<string, ParsedGraphDocument>,
  attachments: readonly GraphAttachment[] = [],
  historicalPaths: ReadonlyMap<string, string> = new Map(),
): GraphIndex {
  const nodes = new Map<string, DocumentNode>();
  const byPath = new Map<string, DocumentNode>();
  const paths = new Map<string, Set<string>>();
  const names = new Map<string, Set<string>>();
  const addNode = (node: DocumentNode) => {
    nodes.set(node.id, node);
    byPath.set(node.path, node);
    register(paths, node.path, node.id);
    if (/\.md$/i.test(node.path))
      register(paths, node.path.slice(0, -3), node.id);
    for (const name of [
      node.title,
      fileName(node.path),
      fileName(node.path).replace(/\.md$/i, ''),
      ...node.aliases,
    ]) {
      register(names, name, node.id);
    }
  };

  for (const doc of documents) {
    const path = normalizeGraphPath(doc.relativePath);
    if (!path || byPath.has(path)) continue;
    const id = doc.id || `path:${path}`;
    const content = parsed.get(path);
    addNode({
      id,
      path,
      title: doc.title,
      folder: folderOf(path),
      type: doc.kind,
      aliases: content?.aliases ?? [],
      tags: [...new Set([...(doc.tags ?? []), ...(content?.tags ?? [])])],
      modifiedAt: doc.updatedAt,
      inDegree: 0,
      outDegree: 0,
      isOrphan: true,
    });
  }
  for (const item of attachments) {
    const path = normalizeGraphPath(item.path);
    if (!path || byPath.has(path)) continue;
    addNode({
      id: `attachment:${path}`,
      path,
      title: fileName(path),
      folder: folderOf(path),
      type: 'attachment',
      aliases: [],
      tags: [],
      modifiedAt: item.modifiedAt,
      inDegree: 0,
      outDegree: 0,
      isOrphan: true,
    });
  }
  const currentPaths = new Set(paths.keys());
  const currentNames = new Set(names.keys());
  for (const [path, id] of historicalPaths) {
    if (!nodes.has(id) || byPath.has(path)) continue;
    if (!currentPaths.has(key(path))) register(paths, path, id);
    const stem = path.replace(/\.md$/i, '');
    if (!currentPaths.has(key(stem))) register(paths, stem, id);
    for (const name of [fileName(path), fileName(stem)]) {
      if (!currentNames.has(key(name))) register(names, name, id);
    }
  }

  const lookupPath = (path: string) => {
    const exact = byPath.get(path) ?? byPath.get(`${path}.md`);
    return exact ? new Set([exact.id]) : paths.get(key(path));
  };

  const edges = new Map<string, DocumentEdge>();
  const unresolvedLinks: UnresolvedLink[] = [];
  for (const node of nodes.values()) {
    for (const link of parsed.get(node.path)?.links ?? []) {
      const separator = link.target.indexOf('#');
      const rawPath =
        separator < 0 ? link.target : link.target.slice(0, separator);
      const anchor =
        separator < 0 ? '' : decode(link.target.slice(separator + 1)).trim();
      const targetPath = decode(rawPath.split('?')[0])
        .trim()
        .replaceAll('\\', '/');
      const fragment = anchor.startsWith('^')
        ? { blockId: anchor.slice(1) }
        : anchor
          ? { heading: anchor }
          : {};
      const occurrence = { ...link, ...fragment };
      const rootPath = normalizeGraphPath(targetPath);
      const relative = normalizeGraphPath(`${node.folder}/${targetPath}`);
      const explicitRelative = /^(?:\.{1,2})(?:\/|$)/.test(targetPath);
      const absolute = targetPath.startsWith('/');
      const simpleWiki =
        link.syntax === 'wiki' && !absolute && !explicitRelative;
      const vaultQualified = simpleWiki && targetPath.includes('/');
      const query = absolute || vaultQualified ? rootPath : relative;
      if (!targetPath) continue;
      const candidates =
        query === null
          ? undefined
          : (lookupPath(query) ??
            (simpleWiki && rootPath !== null
              ? vaultQualified && relative !== null
                ? lookupPath(relative)
                : (lookupPath(rootPath) ?? names.get(key(targetPath)))
              : undefined));
      if (candidates?.size !== 1) {
        unresolvedLinks.push({
          ...occurrence,
          sourceId: node.id,
          sourcePath: node.path,
          targetPath,
          reason:
            query === null
              ? 'outside-root'
              : candidates?.size
                ? 'ambiguous'
                : 'missing',
        });
        continue;
      }
      const targetId = candidates.values().next().value!;
      if (targetId === node.id) continue;
      const id = JSON.stringify([node.id, targetId]);
      const edge = edges.get(id);
      if (edge) {
        edge.occurrences.push(occurrence);
        edge.weight += 1;
      } else {
        edges.set(id, {
          id,
          sourceId: node.id,
          targetId,
          type: occurrence.type,
          weight: 1,
          occurrences: [occurrence],
        });
      }
    }
  }

  const incomingIndex = new Map<string, DocumentEdge[]>();
  const outgoingIndex = new Map<string, DocumentEdge[]>();
  for (const edge of edges.values()) {
    const source = nodes.get(edge.sourceId)!;
    const target = nodes.get(edge.targetId)!;
    source.outDegree += 1;
    target.inDegree += 1;
    source.isOrphan = target.isOrphan = false;
    if (!incomingIndex.has(edge.targetId)) incomingIndex.set(edge.targetId, []);
    if (!outgoingIndex.has(edge.sourceId)) outgoingIndex.set(edge.sourceId, []);
    incomingIndex.get(edge.targetId)!.push(edge);
    outgoingIndex.get(edge.sourceId)!.push(edge);
  }
  return {
    nodes,
    byPath,
    edges: [...edges.values()],
    incomingIndex,
    outgoingIndex,
    unresolvedLinks,
  };
}

export function queryGraph(
  index: GraphIndex,
  filters: GraphFilters,
  centerId?: string,
  depth?: number,
): GraphView {
  let candidates = [...index.nodes.values()];
  let candidateEdges = index.edges;
  if (centerId && (depth !== undefined || filters.direction !== 'all')) {
    const seen = new Set([centerId]);
    const traversed = new Map<string, DocumentEdge>();
    let frontier = [centerId];
    for (let level = 0; level < (depth ?? 1) && frontier.length; level += 1) {
      const next: string[] = [];
      for (const id of frontier) {
        const incident = [
          ...(filters.direction !== 'outgoing'
            ? (index.incomingIndex.get(id) ?? [])
            : []),
          ...(filters.direction !== 'incoming'
            ? (index.outgoingIndex.get(id) ?? [])
            : []),
        ];
        for (const edge of incident) {
          traversed.set(edge.id, edge);
          const neighbor = edge.sourceId === id ? edge.targetId : edge.sourceId;
          if (seen.has(neighbor)) continue;
          seen.add(neighbor);
          next.push(neighbor);
        }
      }
      frontier = next;
    }
    candidates = [...seen]
      .map((id) => index.nodes.get(id))
      .filter((node): node is DocumentNode => Boolean(node));
    candidateEdges =
      filters.direction === 'all'
        ? candidates.flatMap((node) => index.outgoingIndex.get(node.id) ?? [])
        : [...traversed.values()];
  }
  const search = key(filters.search?.trim() ?? '');
  const nodes = candidates.filter((node) => {
    if (node.type === 'attachment' && !filters.attachments) return false;
    if (node.id === centerId && depth !== undefined) return true;
    return (
      (!search ||
        [node.title, node.path, ...node.aliases, ...node.tags].some((value) =>
          key(value).includes(search),
        )) &&
      (filters.folder === undefined ||
        node.folder === filters.folder ||
        node.folder.startsWith(`${filters.folder}/`)) &&
      (!filters.tag || node.tags.includes(filters.tag)) &&
      (!filters.type || node.type === filters.type) &&
      (filters.orphans !== 'only' || node.isOrphan) &&
      (filters.orphans !== 'hide' || !node.isOrphan)
    );
  });
  const visible = new Set(nodes.map(({ id }) => id));
  return {
    nodes,
    edges: candidateEdges.filter(
      ({ sourceId, targetId }) =>
        visible.has(sourceId) && visible.has(targetId),
    ),
  };
}
