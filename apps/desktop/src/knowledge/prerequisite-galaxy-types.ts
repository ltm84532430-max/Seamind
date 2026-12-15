export type PrereqNodeKind = 'root' | 'theory' | 'foundation' | 'application';

export type PrereqEdgeRelation = 'prerequisite' | 'application' | 'branch';

export interface PrereqGalaxyNode {
  id: string;
  kind: PrereqNodeKind;
  title: string;
  /** Inline concise definition & KaTeX formula summary (Markdown + $...$ / $$...$$) */
  summaryMarkdown: string;
  /** Reverse-bound Knowledge Base document relativePaths (not rendered as graph nodes) */
  boundDocPaths: string[];
  /** World-space position in galaxy coordinates */
  x: number;
  y: number;
  pinned?: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface PrereqGalaxyEdge {
  id: string;
  sourceId: string;
  targetId: string;
  relation: PrereqEdgeRelation;
  label?: string;
}

export interface PrereqGalaxyDoc {
  id: string;
  folderId: string;
  title: string;
  description: string;
  rootNodeId: string;
  nodes: PrereqGalaxyNode[];
  edges: PrereqGalaxyEdge[];
  createdAt: number;
  updatedAt: number;
}

export interface PrereqGalaxyFolder {
  id: string;
  name: string;
  createdAt: number;
}

export interface PrereqGalaxyVault {
  version: 1;
  folders: PrereqGalaxyFolder[];
  galaxies: PrereqGalaxyDoc[];
  activeGalaxyId: string;
}

export interface PrereqNodeKindMeta {
  kind: PrereqNodeKind;
  label: string;
  shortLabel: string;
  color: string;
  description: string;
  /** True when the node is an atomic bedrock axiom that cannot expand prerequisite children downwards */
  isTerminalPrerequisite: boolean;
}

export const PREREQ_NODE_META: Record<PrereqNodeKind, PrereqNodeKindMeta> = {
  root: {
    kind: 'root',
    label: '中心主题星',
    shortLabel: '中心',
    color: '#6366f1',
    description: '整个学科或专题星系的核心枢纽节点',
    isTerminalPrerequisite: false,
  },
  theory: {
    kind: 'theory',
    label: '理论节点',
    shortLabel: '理论',
    color: '#4a88d8',
    description: '核心定理、定义与基础理论，可继续拆解前置知识或延伸应用',
    isTerminalPrerequisite: false,
  },
  foundation: {
    kind: 'foundation',
    label: '底层常识前置',
    shortLabel: '常识',
    color: '#19a278',
    description: '最细分的底层常识（终结原子节点，可反向支撑多个上层理论）',
    isTerminalPrerequisite: true,
  },
  application: {
    kind: 'application',
    label: '应用节点',
    shortLabel: '应用',
    color: '#d4902a',
    description: '依托理论与底层前置落地求解的实际应用场景与工程方法',
    isTerminalPrerequisite: false,
  },
};

export const PREREQ_EDITABLE_KINDS: readonly Exclude<PrereqNodeKind, 'root'>[] =
  ['theory', 'foundation', 'application'];

export const PREREQ_EDGE_LABEL: Record<PrereqEdgeRelation, string> = {
  prerequisite: '前置依赖',
  application: '应用延伸',
  branch: '主题分支',
};
