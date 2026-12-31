import type { LibrarySnapshot, MapDocument } from '../../../library/library';
import {
  isInternalAssetCategory,
  normalizeKnowledgeFolderPath,
  UNFILED_FOLDER,
} from '../../../knowledge/knowledge-notes';

export type IdeKnowledgeKind = 'doc' | 'mindmap';
export type IdeKnowledgeSortMode = 'order' | 'recent';

export interface IdeKnowledgePartitionNode {
  path: string;
  name: string;
  depth: number;
  children: IdeKnowledgePartitionNode[];
  items: MapDocument[];
  totalCount: number;
}

interface MutablePartitionNode {
  path: string;
  name: string;
  depth: number;
  children: Map<string, MutablePartitionNode>;
  items: MapDocument[];
}

function compareNaturalZh(a: string, b: string): number {
  return a.localeCompare(b, 'zh-CN', {
    numeric: true,
    sensitivity: 'base',
  });
}

function comparePartitionNames(a: string, b: string): number {
  const aUnfiled = a === UNFILED_FOLDER;
  const bUnfiled = b === UNFILED_FOLDER;
  if (aUnfiled !== bUnfiled) return aUnfiled ? 1 : -1;
  return compareNaturalZh(a, b);
}

function matchesSearchTokens(
  doc: MapDocument,
  categoryPath: string,
  tokens: readonly string[],
): boolean {
  if (tokens.length === 0) return true;
  const haystack = [
    doc.title,
    categoryPath,
    doc.relativePath,
    ...(doc.tags ?? []),
  ]
    .join(' ')
    .toLocaleLowerCase();
  return tokens.every((tok) => haystack.includes(tok));
}

export function countKnowledgeByKind(snapshot: LibrarySnapshot | null): {
  docCount: number;
  mindmapCount: number;
} {
  if (!snapshot) return { docCount: 0, mindmapCount: 0 };
  let docCount = 0;
  let mindmapCount = 0;
  for (const doc of snapshot.documents) {
    const cat = normalizeKnowledgeFolderPath(doc.category || '');
    if (isInternalAssetCategory(cat)) continue;
    if (doc.kind === 'mindmap') mindmapCount += 1;
    else docCount += 1;
  }
  return { docCount, mindmapCount };
}

/**
 * Builds a deterministic hierarchical partition tree of Knowledge Base documents
 * or mindmaps, ordered by folder partition hierarchy and natural numeric/chapter order
 * (or most recently updated), with instant multi-token search filtering.
 */
export function buildIdeKnowledgePartitions(
  snapshot: LibrarySnapshot | null,
  kind: IdeKnowledgeKind,
  query: string,
  sortMode: IdeKnowledgeSortMode = 'order',
): IdeKnowledgePartitionNode[] {
  if (!snapshot) return [];

  const tokens = query
    .trim()
    .toLocaleLowerCase()
    .split(/\s+/)
    .map((t) => t.replace(/^#/, ''))
    .filter(Boolean);

  const roots = new Map<string, MutablePartitionNode>();

  const ensurePartition = (rawPath: string): MutablePartitionNode => {
    const clean = normalizeKnowledgeFolderPath(rawPath) || UNFILED_FOLDER;
    const segments = clean.split('/').filter(Boolean);
    let level = roots;
    let parentPath = '';
    let node: MutablePartitionNode | undefined;

    for (let i = 0; i < segments.length; i += 1) {
      const seg = segments[i];
      const fullPath = parentPath ? `${parentPath}/${seg}` : seg;
      node = level.get(seg);
      if (!node) {
        node = {
          path: fullPath,
          name: seg,
          depth: i,
          children: new Map(),
          items: [],
        };
        level.set(seg, node);
      }
      parentPath = fullPath;
      level = node.children;
    }

    return node!;
  };

  for (const doc of snapshot.documents) {
    const docKind: IdeKnowledgeKind =
      doc.kind === 'mindmap' ? 'mindmap' : 'doc';
    if (docKind !== kind) continue;
    const normalizedCat = normalizeKnowledgeFolderPath(doc.category || '');
    if (isInternalAssetCategory(normalizedCat)) continue;
    const partitionPath = normalizedCat || UNFILED_FOLDER;
    if (!matchesSearchTokens(doc, partitionPath, tokens)) continue;
    ensurePartition(partitionPath).items.push(doc);
  }

  const sortItems = (items: MapDocument[]): MapDocument[] => {
    const copy = [...items];
    if (sortMode === 'recent') {
      copy.sort(
        (a, b) =>
          b.updatedAt - a.updatedAt || compareNaturalZh(a.title, b.title),
      );
    } else {
      copy.sort(
        (a, b) =>
          compareNaturalZh(a.title, b.title) ||
          compareNaturalZh(a.relativePath, b.relativePath),
      );
    }
    return copy;
  };

  const finalize = (node: MutablePartitionNode): IdeKnowledgePartitionNode => {
    const children = [...node.children.values()]
      .map(finalize)
      .filter((c) => c.totalCount > 0)
      .sort((a, b) => comparePartitionNames(a.name, b.name));
    const items = sortItems(node.items);
    const totalCount =
      items.length + children.reduce((sum, c) => sum + c.totalCount, 0);
    return {
      path: node.path,
      name: node.name,
      depth: node.depth,
      children,
      items,
      totalCount,
    };
  };

  return [...roots.values()]
    .map(finalize)
    .filter((root) => root.totalCount > 0)
    .sort((a, b) => comparePartitionNames(a.name, b.name));
}

/**
 * Flattens all currently expanded partition items in exact visual order for keyboard stepping.
 */
export function flattenVisibleKnowledgeItems(
  roots: readonly IdeKnowledgePartitionNode[],
  collapsedPaths: ReadonlySet<string>,
  forceExpandAll = false,
): MapDocument[] {
  const out: MapDocument[] = [];
  const visit = (node: IdeKnowledgePartitionNode) => {
    if (!forceExpandAll && collapsedPaths.has(node.path)) return;
    for (const item of node.items) out.push(item);
    for (const child of node.children) visit(child);
  };
  for (const root of roots) visit(root);
  return out;
}
