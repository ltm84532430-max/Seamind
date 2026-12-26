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

export interface ConstellationOptions {
  maxNodes?: number;
  width?: number;
  height?: number;
  focusFamily?: string | null;
  includeGitChurn?: boolean;
  activeFilePath?: string | null;
}

export interface ConstellationNode {
  idx: number;
  id: string;
  name: string;
  path: string;
  dir: string;
  familyKey: string;
  language: string;
  kind: 'file' | 'cluster' | 'symbol' | 'external' | string;
  lines: number;
  symbolCount: number;
  topSymbols: [string, number][];
  memberCount: number;
  fanIn: number;
  fanOut: number;
  couplingHeat: number;
  pagerank: number;
  churnCount: number;
  churnHeat: number;
  inCycle: boolean;
  cycleId: number | null;
  isGodFile: boolean;
  isHub: boolean;
  colorIndex: number;
  radius: number;
  x0: number;
  y0: number;
  xc: number;
  yc: number;
  line: number | null;
  symbolKind: string | null;
  sourceHash: string | null;
}

export interface ConstellationEdge {
  from: number;
  to: number;
  kind: 'dir' | 'import' | 'call' | 'ipc' | string;
  inferred: boolean;
  count: number;
  line: number;
  label: string;
  isCycle: boolean;
  isCrossFamily: boolean;
}

export interface ConstellationFamilyAnchor {
  key: string;
  label: string;
  totalCount: number;
  visibleCount: number;
  totalLines: number;
  cycleCount: number;
  colorIndex: number;
  slotRatio: number;
  barWidth: number;
  zoneX: number;
  zoneY: number;
  memberIndices: number[];
}

export interface ConstellationCycleSummary {
  id: number;
  nodeIndices: number[];
  paths: string[];
}

export interface ConstellationStats {
  totalFiles: number;
  visibleNodes: number;
  collapsedClusters: number;
  totalLines: number;
  totalSymbols: number;
  importEdges: number;
  callEdges: number;
  ipcEdges: number;
  dirEdges: number;
  cycleCount: number;
  cycleNodeCount: number;
  godFileCount: number;
  hubCount: number;
  crossFamilyEdges: number;
  gitCommitsScanned: number;
  computeMs: number;
  engine: string;
}

export interface ConstellationSnapshot {
  indexedAt: number | null;
  rootName: string;
  mode: 'repo' | 'symbol' | string;
  worldWidth: number;
  worldHeight: number;
  focusFamily: string | null;
  focusFileId: string | null;
  focusFilePath: string | null;
  nodes: ConstellationNode[];
  edges: ConstellationEdge[];
  families: ConstellationFamilyAnchor[];
  allFamilies: ConstellationFamilyAnchor[];
  languages: [string, number][];
  cycles: ConstellationCycleSummary[];
  stats: ConstellationStats;
}

export const PROJECT_NODE_ID = 'project';
export const ARCHITECTURE_PAGE_SIZE = 72;

export const architectureApi = {
  atlas: (root: string) =>
    invoke<AtlasSnapshot>('development_graph_atlas', { root }),
  constellation: (root: string, options?: ConstellationOptions) =>
    invoke<ConstellationSnapshot>('development_graph_constellation', {
      root,
      options: options ?? null,
    }),
  fileSymbols: (
    root: string,
    fileId: string,
    width?: number,
    height?: number,
  ) =>
    invoke<ConstellationSnapshot>('development_graph_file_symbols', {
      root,
      fileId,
      width: width ?? null,
      height: height ?? null,
    }),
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
