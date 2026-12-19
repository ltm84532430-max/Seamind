import { Channel, invoke } from '@tauri-apps/api/core';
import type { AtlasSnapshot } from './atlas/graph';

export interface ArchitectureMeta {
  engine: string;
  indexedAt: number;
  fileCount: number;
  moduleCount: number;
  symbolCount: number;
  importCount: number;
  callCount: number;
  unresolvedCount: number;
  skippedCount: number;
  syntaxErrors: number;
  reusedFiles: number;
  truncated: boolean;
  languages: Record<string, number>;
}

export interface ArchitectureNode {
  id: string;
  parentId: string | null;
  kind: 'project' | 'module' | 'file' | 'symbol';
  name: string;
  path: string;
  language: string | null;
  qualifiedName: string | null;
  symbolKind: string | null;
  line: number | null;
  endLine: number | null;
  lines: number;
  children: number;
  sourceHash: string | null;
}

export interface SourceEvidence {
  path: string;
  line: number;
  label: string;
}
export type RelationKind = 'import' | 'call';
export type RelationQuality = 'direct' | 'inferred' | 'unresolved';

export interface ArchitectureLink {
  source: string;
  target: string;
  kind: RelationKind;
  quality: RelationQuality;
  count: number;
}

export interface ArchitectureRelation {
  source: ArchitectureNode;
  target: ArchitectureNode | null;
  kind: RelationKind;
  quality: RelationQuality;
  evidence: SourceEvidence;
}

export interface ArchitectureSlice {
  focus: ArchitectureNode;
  breadcrumbs: ArchitectureNode[];
  nodes: ArchitectureNode[];
  links: ArchitectureLink[];
}

export interface ArchitectureDetails {
  node: ArchitectureNode;
  inbound: ArchitectureRelation[];
  outbound: ArchitectureRelation[];
  unresolved: ArchitectureRelation[];
}

export interface IndexProgress {
  phase: 'scan' | 'resolve' | 'save';
  files: number;
}
export interface RuntimePoint {
  path: string;
  name: string;
  line: number | null;
  count: number;
  durationMs: number;
  timed: number;
  errors: number;
}
export interface RuntimePair {
  source: number;
  target: number;
  count: number;
  inferred: number;
}
export interface RuntimeOverlayInput {
  sourceRoot: string | null;
  sourcePath: string | null;
  sourceHash: string | null;
  points: RuntimePoint[];
  calls: RuntimePair[];
}

export interface RuntimeLink {
  scope: string;
  source: string;
  target: string;
  count: number;
  inferred?: number;
}

export interface RuntimeOverlay {
  counts: Record<string, number>;
  metrics?: Record<
    string,
    { durationMs: number; timed: number; errors: number }
  >;
  links: RuntimeLink[];
  matchedSymbols: number;
  matchedFiles: number;
  unmatched: number;
  staleSource: string | null;
}

export const PROJECT_NODE_ID = 'project';
export const ARCHITECTURE_PAGE_SIZE = 72;

export const architectureApi = {
  atlas: (root: string) =>
    invoke<AtlasSnapshot>('development_graph_atlas', { root }),
  status: (root: string) =>
    invoke<ArchitectureMeta | null>('development_graph_status', { root }),
  index: (
    root: string,
    jobId: string,
    receive: (progress: IndexProgress) => void,
  ) => {
    const onProgress = new Channel<IndexProgress>();
    onProgress.onmessage = receive;
    return invoke<ArchitectureMeta>('development_graph_index', {
      root,
      jobId,
      onProgress,
    });
  },
  cancel: (jobId: string) =>
    invoke<void>('development_graph_cancel', { jobId }),
  slice: (root: string, focus: string, offset = 0) =>
    invoke<ArchitectureSlice>('development_graph_slice', {
      root,
      focus,
      offset,
    }),
  search: (root: string, query: string) =>
    invoke<ArchitectureNode[]>('development_graph_search', { root, query }),
  details: (root: string, id: string) =>
    invoke<ArchitectureDetails>('development_graph_details', { root, id }),
  evidence: (root: string, link: ArchitectureLink) =>
    invoke<ArchitectureRelation[]>('development_graph_link', {
      root,
      source: link.source,
      target: link.target,
      kind: link.kind,
      quality: link.quality,
    }),
  overlay: (root: string, request: RuntimeOverlayInput) =>
    invoke<RuntimeOverlay>('development_graph_overlay', { root, request }),
};
