import type { GalaxyLink } from '../graph/galaxy-physics';
import type { MapDocument } from '../library/library';
import type { DocumentBacklink } from './document-backlinks';
import type { KnowledgeDocumentLocation } from './knowledge-document-location';
import {
  collectKnowledgeWikilinks,
  findWikilinkTarget,
} from './knowledge-markdown';

export interface RelationshipTarget {
  path: string;
  location?: KnowledgeDocumentLocation;
}

export interface PlannedRelationshipNode {
  id: string;
  parentId: string;
  title: string;
  target: RelationshipTarget;
  targetChapterId?: string;
}

type RelationshipDirection = 'in' | 'out' | 'both' | 'planned';

export interface RelationshipNode {
  id: string;
  title: string;
  kind: 'topic' | 'linked' | 'planned';
  target: RelationshipTarget;
  direction?: RelationshipDirection;
}

export interface RelationshipLink extends GalaxyLink {
  direction: RelationshipDirection;
  backlinks: readonly RelationshipTarget[];
  outgoing: readonly RelationshipTarget[];
  planTitles: readonly string[];
}

interface RelationshipsByFile {
  document: MapDocument;
  backlinks: RelationshipTarget[];
  outgoing: RelationshipTarget[];
  planTitles: string[];
  plannedTarget?: RelationshipTarget;
}

export const relationshipFileId = (path: string) => 'document:' + path;

function legacyPlannedLocation(
  plan: PlannedRelationshipNode,
): KnowledgeDocumentLocation | undefined {
  if (plan.target.location) return plan.target.location;
  const chapter = plan.targetChapterId?.match(/\/heading:([^/]+):\d+$/)?.[1];
  if (!chapter) return undefined;
  try {
    return { kind: 'anchor', anchor: decodeURIComponent(chapter) };
  } catch {
    return undefined;
  }
}

function collectPlansForFile(
  plans: readonly PlannedRelationshipNode[],
  currentPath: string,
  files: ReadonlyMap<string, MapDocument>,
  add: (file: MapDocument, plan: PlannedRelationshipNode) => void,
) {
  const planById = new Map(plans.map((plan) => [plan.id, plan]));
  const filePathById = new Map(
    [...files.keys()].map((path) => [relationshipFileId(path), path]),
  );
  for (const plan of plans) {
    const parentPath =
      planById.get(plan.parentId)?.target.path ??
      filePathById.get(plan.parentId.split('/heading:', 1)[0]);
    if (parentPath !== currentPath || plan.target.path === currentPath)
      continue;
    const file = files.get(plan.target.path);
    if (file) add(file, plan);
  }
}

export function buildKnowledgeRelationships(
  document: MapDocument,
  source: string,
  catalog: readonly MapDocument[],
  backlinks: readonly DocumentBacklink[],
  planned: readonly PlannedRelationshipNode[] = [],
): { rootId: string; nodes: RelationshipNode[]; links: RelationshipLink[] } {
  const currentPath = document.relativePath;
  const rootId = relationshipFileId(currentPath);
  const filesByPath = new Map(
    catalog
      .filter((entry) => entry.kind === 'doc')
      .map((entry) => [entry.relativePath, entry]),
  );
  const peers = new Map<string, RelationshipsByFile>();
  const getPeer = (file: MapDocument): RelationshipsByFile => {
    const existing = peers.get(file.relativePath);
    if (existing) return existing;
    const peer = {
      document: file,
      backlinks: [],
      outgoing: [],
      planTitles: [],
    };
    peers.set(file.relativePath, peer);
    return peer;
  };

  for (const backlink of backlinks) {
    const path = backlink.document.relativePath;
    if (path === currentPath || !filesByPath.has(path)) continue;
    const peer = getPeer(backlink.document);
    for (const location of backlink.occurrences) {
      peer.backlinks.push({ path, location });
    }
  }

  for (const { rawTarget, headingTarget } of collectKnowledgeWikilinks(
    source,
  )) {
    const destination = findWikilinkTarget(rawTarget, catalog);
    if (
      !destination ||
      destination.kind !== 'doc' ||
      destination.relativePath === currentPath
    )
      continue;
    const path = destination.relativePath;
    const location = headingTarget
      ? ({ kind: 'anchor', anchor: headingTarget } as const)
      : undefined;
    getPeer(destination).outgoing.push(
      location ? { path, location } : { path },
    );
  }

  collectPlansForFile(planned, currentPath, filesByPath, (file, plan) => {
    const peer = getPeer(file);
    peer.planTitles.push(plan.title);
    const location = legacyPlannedLocation(plan);
    peer.plannedTarget ??= location
      ? { path: file.relativePath, location }
      : { path: file.relativePath };
  });

  const nodes: RelationshipNode[] = [
    {
      id: rootId,
      title: document.title,
      kind: 'topic',
      target: { path: currentPath },
    },
  ];
  const links: RelationshipLink[] = [];
  for (const peer of peers.values()) {
    const {
      document: file,
      backlinks,
      outgoing,
      plannedTarget,
      planTitles,
    } = peer;
    const target = backlinks[0] ?? outgoing[0] ?? plannedTarget;
    if (!target) continue;
    const direction: RelationshipDirection = backlinks.length
      ? outgoing.length
        ? 'both'
        : 'in'
      : outgoing.length
        ? 'out'
        : 'planned';
    const fileId = relationshipFileId(file.relativePath);
    nodes.push({
      id: fileId,
      title: file.title,
      kind: direction === 'planned' ? 'planned' : 'linked',
      target,
      direction,
    });
    links.push({
      source: direction === 'in' ? fileId : rootId,
      target: direction === 'in' ? rootId : fileId,
      kind: 'cross_link',
      direction,
      backlinks,
      outgoing,
      planTitles,
    });
  }
  return { rootId, nodes, links };
}

export function readRelationshipPlan(
  storageKey: string,
): PlannedRelationshipNode[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(storageKey) ?? '[]');
    if (!Array.isArray(value)) return [];
    return value.filter(
      (item): item is PlannedRelationshipNode =>
        typeof item?.id === 'string' &&
        typeof item.title === 'string' &&
        typeof item.parentId === 'string' &&
        typeof item.target?.path === 'string' &&
        (item.targetChapterId === undefined ||
          typeof item.targetChapterId === 'string') &&
        (item.target.location === undefined ||
          (item.target.location?.kind === 'anchor' &&
            typeof item.target.location.anchor === 'string')),
    );
  } catch {
    return [];
  }
}
