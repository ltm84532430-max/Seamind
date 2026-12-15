import type { MapDocument } from '../library/library';
import {
  parseGraphDocument,
  type ParsedGraphDocument,
  type ParsedGraphLink,
} from './graph-link-parser';

export interface GraphMemoEntry {
  docPath: string;
  content: string;
  charCount: number;
  updatedAt: number;
}

export interface GraphAttachment {
  path: string;
  modifiedAt: number;
}

export interface DocumentNode {
  id: string;
  path: string;
  title: string;
  folder: string;
  type: 'doc' | 'mindmap' | 'attachment' | 'unresolved' | 'tag' | 'memo';
  aliases: string[];
  tags: string[];
  modifiedAt: number;
  inDegree: number;
  outDegree: number;
  isOrphan: boolean;
  /** Bound document normalized path when `type === 'memo'` */
  memoDocPath?: string;
  /** Non-whitespace character count when `type === 'memo'` */
  memoCharCount?: number;
  /** Plain-text excerpt shown in Star Graph hover tooltip when `type === 'memo'` */
  memoExcerpt?: string;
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
  /** Virtual ghost nodes for missing wikilinks (Obsidian "Existing files only" off) */
  unresolvedNodes: ReadonlyMap<string, DocumentNode>;
  unresolvedEdges: readonly DocumentEdge[];
  /** Virtual tag nodes for #tags (Obsidian "Tags" toggle) */
  tagNodes: ReadonlyMap<string, DocumentNode>;
  tagEdges: readonly DocumentEdge[];
  /** Virtual reflection memo nodes bound to existing documents (only non-empty memos) */
  memoNodes?: ReadonlyMap<string, DocumentNode>;
  memoEdges?: readonly DocumentEdge[];
}

export interface GraphFilters {
  direction: 'all' | 'incoming' | 'outgoing';
  search?: string;
  folder?: string;
  tag?: string;
  type?: DocumentNode['type'];
  orphans?: 'include' | 'only' | 'hide';
  attachments?: boolean;
  /** Include unresolved ghost nodes (default false for backwards-compatible queries) */
  includeUnresolved?: boolean;
  /** Include #tag nodes and tag membership edges */
  includeTags?: boolean;
  /** Include non-empty document reflection memo nodes bound to their parent documents */
  includeMemos?: boolean;
  /** In local graph, include links between neighbors (default true) */
  neighborLinks?: boolean;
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

  // Build virtual ghost nodes for missing links (Obsidian-style unresolved nodes)
  const unresolvedNodes = new Map<string, DocumentNode>();
  const unresolvedEdgesMap = new Map<string, DocumentEdge>();
  for (const link of unresolvedLinks) {
    if (link.reason !== 'missing') continue;
    const cleanTarget = link.targetPath.replace(/\.md$/i, '').trim();
    if (!cleanTarget) continue;
    const ghostKey = key(cleanTarget);
    const ghostId = `unresolved:${ghostKey}`;
    let ghost = unresolvedNodes.get(ghostId);
    if (!ghost) {
      ghost = {
        id: ghostId,
        path: cleanTarget,
        title: fileName(cleanTarget) || cleanTarget,
        folder: folderOf(cleanTarget),
        type: 'unresolved',
        aliases: [],
        tags: [],
        modifiedAt: nodes.get(link.sourceId)?.modifiedAt ?? 0,
        inDegree: 0,
        outDegree: 0,
        isOrphan: false,
      };
      unresolvedNodes.set(ghostId, ghost);
    }
    const edgeId = JSON.stringify([link.sourceId, ghostId]);
    const existing = unresolvedEdgesMap.get(edgeId);
    if (existing) {
      existing.weight += 1;
      existing.occurrences.push(link);
    } else {
      ghost.inDegree += 1;
      unresolvedEdgesMap.set(edgeId, {
        id: edgeId,
        sourceId: link.sourceId,
        targetId: ghostId,
        type: link.type,
        weight: 1,
        occurrences: [link],
      });
    }
  }

  // Build virtual tag nodes & edges (Obsidian "Tags" filter toggle)
  const tagNodes = new Map<string, DocumentNode>();
  const tagEdges: DocumentEdge[] = [];
  for (const node of nodes.values()) {
    for (const rawTag of node.tags) {
      const cleanTag = rawTag.replace(/^#+/, '').trim();
      if (!cleanTag) continue;
      const tagId = `tag:${key(cleanTag)}`;
      let tagNode = tagNodes.get(tagId);
      if (!tagNode) {
        tagNode = {
          id: tagId,
          path: `#${cleanTag}`,
          title: `#${cleanTag}`,
          folder: '',
          type: 'tag',
          aliases: [],
          tags: [cleanTag],
          modifiedAt: node.modifiedAt,
          inDegree: 0,
          outDegree: 0,
          isOrphan: false,
        };
        tagNodes.set(tagId, tagNode);
      }
      tagNode.inDegree += 1;
      tagEdges.push({
        id: JSON.stringify([node.id, tagId]),
        sourceId: node.id,
        targetId: tagId,
        type: 'wikilink',
        weight: 1,
        occurrences: [],
      });
    }
  }

  return {
    nodes,
    byPath,
    edges: [...edges.values()],
    incomingIndex,
    outgoingIndex,
    unresolvedLinks,
    unresolvedNodes,
    unresolvedEdges: [...unresolvedEdgesMap.values()],
    tagNodes,
    tagEdges,
  };
}

/**
 * Evaluates an Obsidian-compatible graph search/group query against a node.
 * Supports: path:..., tag:#..., file:..., -negated tokens, and plain keywords.
 */
export function matchesGraphQuery(
  node: DocumentNode,
  rawQuery: string,
): boolean {
  const trimmed = rawQuery.trim();
  if (!trimmed) return true;
  const tokens = trimmed.match(/-?(?:path|tag|file):"[^"]*"|-?\S+/gi) ?? [];
  for (const rawToken of tokens) {
    const negated = rawToken.startsWith('-');
    const token = negated ? rawToken.slice(1) : rawToken;
    if (!token) continue;
    let matched = false;
    const colon = token.indexOf(':');
    if (colon > 0) {
      const op = token.slice(0, colon).toLowerCase();
      const val = key(token.slice(colon + 1).replace(/^"|"$/g, ''));
      if (op === 'path') {
        matched =
          key(node.path).includes(val) || key(node.folder).includes(val);
      } else if (op === 'tag') {
        const cleanVal = val.replace(/^#+/, '');
        matched =
          (node.type === 'tag' &&
            key(node.title.replace(/^#+/, '')).includes(cleanVal)) ||
          node.tags.some((t) => key(t.replace(/^#+/, '')).includes(cleanVal));
      } else if (op === 'file') {
        matched =
          key(node.title).includes(val) ||
          key(fileName(node.path)).includes(val) ||
          node.aliases.some((alias) => key(alias).includes(val));
      } else {
        const full = key(token);
        matched = [node.title, node.path, ...node.aliases, ...node.tags].some(
          (value) => key(value).includes(full),
        );
      }
    } else if (token.startsWith('#') && token.length > 1) {
      const cleanVal = key(token.slice(1));
      matched =
        (node.type === 'tag' &&
          key(node.title.replace(/^#+/, '')).includes(cleanVal)) ||
        node.tags.some((t) => key(t.replace(/^#+/, '')).includes(cleanVal));
    } else {
      const q = key(token);
      matched = [node.title, node.path, ...node.aliases, ...node.tags].some(
        (value) => key(value).includes(q),
      );
    }
    if (negated ? matched : !matched) return false;
  }
  return true;
}

export function queryGraph(
  index: GraphIndex,
  filters: GraphFilters,
  centerId?: string,
  depth?: number,
): GraphView {
  const allNodes = new Map<string, DocumentNode>(index.nodes);
  const allEdges: DocumentEdge[] = [...index.edges];
  const incoming = new Map<string, DocumentEdge[]>();
  const outgoing = new Map<string, DocumentEdge[]>();
  for (const [id, list] of index.incomingIndex) incoming.set(id, [...list]);
  for (const [id, list] of index.outgoingIndex) outgoing.set(id, [...list]);

  const appendVirtualEdge = (edge: DocumentEdge) => {
    allEdges.push(edge);
    if (!incoming.has(edge.targetId)) incoming.set(edge.targetId, []);
    if (!outgoing.has(edge.sourceId)) outgoing.set(edge.sourceId, []);
    incoming.get(edge.targetId)!.push(edge);
    outgoing.get(edge.sourceId)!.push(edge);
  };

  if (filters.includeUnresolved) {
    for (const [id, node] of index.unresolvedNodes) allNodes.set(id, node);
    for (const edge of index.unresolvedEdges) appendVirtualEdge(edge);
  }
  if (filters.includeTags) {
    for (const [id, node] of index.tagNodes) allNodes.set(id, node);
    for (const edge of index.tagEdges) appendVirtualEdge(edge);
  }
  if (filters.includeMemos && index.memoNodes && index.memoEdges) {
    for (const [id, node] of index.memoNodes) allNodes.set(id, node);
    for (const edge of index.memoEdges) appendVirtualEdge(edge);
  }

  // Recompute dynamic orphan status when virtual edges are active
  const hasVirtualEdges = Boolean(
    filters.includeUnresolved ||
    filters.includeTags ||
    (filters.includeMemos && index.memoEdges?.length),
  );
  const connectedIds = new Set<string>();
  if (hasVirtualEdges) {
    for (const edge of allEdges) {
      connectedIds.add(edge.sourceId);
      connectedIds.add(edge.targetId);
    }
  }

  let candidates = [...allNodes.values()];
  let candidateEdges: readonly DocumentEdge[] = allEdges;
  if (centerId && (depth !== undefined || filters.direction !== 'all')) {
    const seen = new Set([centerId]);
    const traversed = new Map<string, DocumentEdge>();
    let frontier = [centerId];
    for (let level = 0; level < (depth ?? 1) && frontier.length; level += 1) {
      const next: string[] = [];
      for (const id of frontier) {
        const incident = [
          ...(filters.direction !== 'outgoing' ? (incoming.get(id) ?? []) : []),
          ...(filters.direction !== 'incoming' ? (outgoing.get(id) ?? []) : []),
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
      .map((id) => allNodes.get(id))
      .filter((node): node is DocumentNode => Boolean(node));
    const includeNeighborLinks = filters.neighborLinks !== false;
    candidateEdges =
      filters.direction === 'all' && includeNeighborLinks
        ? candidates.flatMap((node) => outgoing.get(node.id) ?? [])
        : [...traversed.values()];
  }
  const searchRaw = filters.search?.trim() ?? '';
  const nodes = candidates.filter((node) => {
    if (node.type === 'attachment' && !filters.attachments) return false;
    if (node.id === centerId && depth !== undefined) return true;
    const isOrphan = hasVirtualEdges
      ? !connectedIds.has(node.id)
      : node.isOrphan;
    return (
      matchesGraphQuery(node, searchRaw) &&
      (filters.folder === undefined ||
        node.folder === filters.folder ||
        node.folder.startsWith(`${filters.folder}/`)) &&
      (!filters.tag || node.tags.includes(filters.tag)) &&
      (!filters.type || node.type === filters.type) &&
      (filters.orphans !== 'only' || isOrphan) &&
      (filters.orphans !== 'hide' || !isOrphan)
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

function extractMemoPlainExcerpt(markdown: string): string {
  const clean = markdown
    .replace(/\$\$[\s\S]*?\$\$/g, ' [公式] ')
    .replace(/\$([^$\n]+)\$/g, ' $1 ')
    .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, '$2')
    .replace(/\[\[([^\]]+)\]\]/g, '$1')
    .replace(/^[#>*\-\s]+/gm, '')
    .replace(/\s+/g, ' ')
    .trim();
  return clean.length > 130 ? `${clean.slice(0, 130)}…` : clean;
}

/**
 * Attaches non-empty document reflection memos onto a GraphIndex as virtual
 * `'memo'` nodes bound directly to their parent document nodes (plus any
 * outgoing `[[wikilinks]]` written inside the memo).
 */
export function attachDocumentMemosToIndex(
  index: GraphIndex,
  memos: ReadonlyMap<string, GraphMemoEntry>,
): GraphIndex {
  if (!memos.size) return index;

  const memoNodes = new Map<string, DocumentNode>();
  const memoEdges: DocumentEdge[] = [];

  // Build quick title/stem lookup for resolving wikilinks written inside memos
  const docLookupByName = new Map<string, string>();
  for (const node of index.nodes.values()) {
    if (node.type !== 'doc' && node.type !== 'mindmap') continue;
    const stem = fileName(node.path).replace(/\.md$/i, '');
    for (const candidate of [
      node.title,
      stem,
      node.path,
      node.path.replace(/\.md$/i, ''),
    ]) {
      const k = key(candidate);
      if (k && !docLookupByName.has(k)) {
        docLookupByName.set(k, node.id);
      }
    }
  }

  for (const [rawPath, record] of memos) {
    const charCount = record.content.replace(/\s+/g, '').length;
    if (charCount <= 0) continue;

    const normalizedPath = normalizeGraphPath(rawPath);
    if (!normalizedPath) continue;
    const parentNode = index.byPath.get(normalizedPath);
    if (!parentNode) continue;

    const parsedMemo = parseGraphDocument(record.content);
    const memoId = `memo:${parentNode.id}`;
    const memoNode: DocumentNode = {
      id: memoId,
      path: parentNode.path,
      title: `小记 · ${parentNode.title}`,
      folder: parentNode.folder,
      type: 'memo',
      aliases: [parentNode.title, '小记', '心得'],
      tags: [...new Set(parsedMemo.tags)],
      modifiedAt: record.updatedAt || parentNode.modifiedAt,
      inDegree: 1,
      outDegree: 0,
      isOrphan: false,
      memoDocPath: parentNode.path,
      memoCharCount: charCount,
      memoExcerpt: extractMemoPlainExcerpt(record.content),
    };
    memoNodes.set(memoId, memoNode);

    // Primary binding edge: Parent Document -> Memo
    memoEdges.push({
      id: `memo-bind:${parentNode.id}`,
      sourceId: parentNode.id,
      targetId: memoId,
      type: 'wikilink',
      weight: 1,
      occurrences: [],
    });

    // Optional secondary edges: [[wikilinks]] referenced inside the memo
    const linkedTargets = new Set<string>();
    for (const link of parsedMemo.links) {
      const targetRaw = link.target.split('#')[0]?.split('?')[0]?.trim() ?? '';
      if (!targetRaw) continue;
      const targetId = docLookupByName.get(
        key(targetRaw.replace(/\.md$/i, '')),
      );
      if (
        !targetId ||
        targetId === parentNode.id ||
        linkedTargets.has(targetId)
      ) {
        continue;
      }
      linkedTargets.add(targetId);
      memoNode.outDegree += 1;
      memoEdges.push({
        id: `memo-ref:${memoId}:${targetId}`,
        sourceId: memoId,
        targetId,
        type: link.type,
        weight: 1,
        occurrences: [link],
      });
    }
  }

  if (memoNodes.size === 0) return index;

  return {
    ...index,
    memoNodes,
    memoEdges,
  };
}
