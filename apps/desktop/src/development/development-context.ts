import type {
  ArchitectureLink,
  ArchitectureNode,
} from './architecture/architecture-api';
import type { RuntimeFilter, RuntimeHotspot } from './runtime-analysis';
import type {
  SwarmScopeMode,
  SwarmVisualMode,
} from './swarm/process-swarm-model';

export const SEAMIND_OPEN_NETTRACE_HOST_EVENT = 'seamind:open-nettrace-host';

export interface DevelopmentSwarmContext {
  scope: SwarmScopeMode;
  visualMode: SwarmVisualMode;
  selectedPid: number | null;
  selectedName: string | null;
  processCount: number;
  channelCount: number;
  totalMemoryBytes: number;
}

export interface SelectedRuntimeLink {
  source: string;
  target: string;
  count: number;
  inferred: number;
  recorded?: number;
  stack?: number;
  durationMs?: number | null;
}

export interface DevelopmentContext {
  section: 'code' | 'architecture' | 'swarm' | 'runs' | 'compare' | 'nettrace';
  root: string;
  swarm?: DevelopmentSwarmContext;
  nettrace?: {
    mode: 'real' | 'sim';
    activeHost?: string;
    targetCount: number;
    findings: string[];
    activeAlerts: number;
  };
  filePath?: string;
  notebookTitle?: string;
  notebookCells?: number;
  notebookSource?: Array<{
    index: number;
    language: string;
    groupTitle?: string;
    resultVar?: string;
    source: string;
  }>;
  runId?: string;
  baselineId?: string;
  targetId?: string;
  graph?: {
    node: Pick<
      ArchitectureNode,
      'id' | 'name' | 'path' | 'kind' | 'line'
    > | null;
    link: ArchitectureLink | null;
    filter: RuntimeFilter;
    runtimeOnly: boolean;
    atlas?: {
      title: string;
      summary: string;
      origin: string;
      members: string[];
      dependencies: string[];
      consumers: string[];
      evidence: string[];
    };
    runtimeNode?: RuntimeHotspot;
    runtimeLink?: SelectedRuntimeLink;
  };
}

let current: DevelopmentContext | null = null;
const subscribers = new Set<() => void>();

export const readDevelopmentContext = () => current;
export function subscribeDevelopmentContext(listener: () => void) {
  subscribers.add(listener);
  return () => {
    subscribers.delete(listener);
  };
}

export function publishDevelopmentContext(next: DevelopmentContext) {
  if (current) {
    const { notebookSource, ...fields } = next;
    const { notebookSource: previousSource, ...previousFields } = current;
    if (
      notebookSource === previousSource &&
      JSON.stringify(fields) === JSON.stringify(previousFields)
    )
      return;
  }
  current = next;
  for (const listener of subscribers) listener();
}

export function publicDevelopmentContext(snapshot = current) {
  if (!snapshot) return null;
  const {
    root,
    section,
    filePath,
    notebookTitle,
    notebookCells,
    runId,
    baselineId,
    targetId,
    graph,
    swarm,
    nettrace,
  } = snapshot;
  return {
    section,
    filePath,
    notebookTitle,
    notebookCells,
    runId,
    baselineId,
    targetId,
    graph,
    swarm,
    nettrace,
    project: root.split(/[/\\]/).filter(Boolean).at(-1) ?? '',
  };
}
