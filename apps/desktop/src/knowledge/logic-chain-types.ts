export type LogicChainDirection = 'LR' | 'TB';

export type LogicChainDensity = 'compact' | 'summary';

export type LogicChainNodeKind = 'doc' | 'concept';

export type LogicChainNodeTone =
  'neutral' | 'teal' | 'blue' | 'amber' | 'violet' | 'rose';

export type LogicChainEdgeRelation =
  'derives' | 'requires' | 'generalizes' | 'applies' | 'contrast';

export interface LogicChainNode {
  id: string;
  kind: LogicChainNodeKind;
  /** Normalized relativePath of the Knowledge Base document (zero mutation to .md files) */
  docPath?: string;
  /** Display title; doc nodes automatically reflect live title if available */
  title: string;
  /** Optional hand-authored 1-line core takeaway / logical conclusion */
  takeaway?: string;
  /** Optional short stage badge such as "01", "公理", "核心" */
  stageTag?: string;
  tone: LogicChainNodeTone;
  x: number;
  y: number;
  createdAt: number;
  updatedAt: number;
}

export interface LogicChainEdge {
  id: string;
  fromId: string;
  toId: string;
  relation: LogicChainEdgeRelation;
  /** Optional custom label overriding the relation preset label */
  label?: string;
  dashed?: boolean;
}

export interface LogicChainViewport {
  x: number;
  y: number;
  zoom: number;
}

export interface LogicChainMap {
  id: string;
  title: string;
  description?: string;
  direction: LogicChainDirection;
  density: LogicChainDensity;
  nodes: LogicChainNode[];
  edges: LogicChainEdge[];
  viewport: LogicChainViewport;
  createdAt: number;
  updatedAt: number;
}

export interface LogicChainVault {
  version: 1;
  activeChainId: string;
  chains: LogicChainMap[];
}

export interface LogicChainRelationMeta {
  id: LogicChainEdgeRelation;
  label: string;
  dashedDefault?: boolean;
}

export const LOGIC_CHAIN_RELATIONS: readonly LogicChainRelationMeta[] = [
  { id: 'derives', label: '推导' },
  { id: 'requires', label: '前置依赖' },
  { id: 'generalizes', label: '推广' },
  { id: 'applies', label: '应用' },
  { id: 'contrast', label: '对照', dashedDefault: true },
] as const;

export const LOGIC_CHAIN_RELATION_LABEL: Record<
  LogicChainEdgeRelation,
  string
> = {
  derives: '推导',
  requires: '前置依赖',
  generalizes: '推广',
  applies: '应用',
  contrast: '对照',
};

export interface LogicChainToneMeta {
  id: LogicChainNodeTone;
  label: string;
}

export const LOGIC_CHAIN_TONES: readonly LogicChainToneMeta[] = [
  { id: 'neutral', label: '墨灰' },
  { id: 'teal', label: '青瓷' },
  { id: 'blue', label: '钴蓝' },
  { id: 'amber', label: '琥珀' },
  { id: 'violet', label: '鸢尾' },
  { id: 'rose', label: '赤陶' },
] as const;

export const SEAMIND_LOGIC_CHAIN_DROP_NOTE_EVENT =
  'seamind:knowledge-logic-chain-drop-note';

export interface LogicChainDropNoteDetail {
  relativePath: string;
  title: string;
  category: string;
  clientX: number;
  clientY: number;
}
