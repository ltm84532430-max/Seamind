import type { FavoriteCategoryColor, LearningPathInput } from '../player/types';

export interface MindmapCodeBlockSnapshot {
  blockIndex: number;
  language: string;
  lineCount: number;
  startLine: number;
  endLine: number;
  preview: string;
}

export interface MindmapNodeSnapshot {
  path: string;
  nodeId: string | null;
  label: string;
  note: string;
  noteTruncated: boolean;
  allowedOperations: NodeEditOperation[];
  editable: boolean;
  codeBlocks?: MindmapCodeBlockSnapshot[];
  children: MindmapNodeSnapshot[];
}

export interface ActiveMindmapSnapshot {
  title: string;
  revision: number;
  relativePath: string | null;
  nodeCount: number;
  truncated: boolean;
  markdown: string;
  codeBlocks?: MindmapCodeBlockSnapshot[];
  root: MindmapNodeSnapshot;
}

export type NodeEditOperation =
  | 'rename'
  | 'add_child'
  | 'add_sibling'
  | 'add_branch'
  | 'add_code_block'
  | 'update_code_block'
  | 'delete'
  | 'set_note';

export type AgentAnalysisMode = 'drilldown' | 'visualization';

export interface GeneratedHtmlAsset {
  assetId: string;
  entryPath: 'index.html';
  title: string;
  html: string;
}

export interface NodeEditProposal {
  baseRevision: number;
  baseRelativePath: string | null;
  baseMarkdown: string;
  baseTitle: string;
  markdown: string;
  title: string;
  nodeId: string | null;
  nodePath: string;
  operation: NodeEditOperation;
  previousLabel: string;
  nextLabel: string;
  previousNote?: string;
  nextNote?: string;
  rationale: string;
  analysisMode?: AgentAnalysisMode;
  branchMarkdown?: string;
  htmlAssets?: GeneratedHtmlAsset[];
}

export type LearningPathProposalMode = 'create' | 'replace' | 'append_nodes';

export interface LearningPathProposal {
  mode: LearningPathProposalMode;
  existingTitle?: string | null;
  existingNodeCount?: number;
  input: LearningPathInput;
  addedNodeCount: number;
  videoCount: number;
  stageCount: number;
  rationale: string;
}

export interface FavoritesCategorizationProposal {
  newCategories: Array<{
    name: string;
    color: FavoriteCategoryColor;
  }>;
  assignments: Array<{
    videoId: string;
    videoTitle: string;
    channelName: string | null;
    currentCategoryName: string | null;
    targetCategoryName: string;
    isNewCategory: boolean;
    note: string | null;
  }>;
  rationale: string;
}

export interface KnowledgeNoteUpdateProposal {
  kind: 'update';
  content: string;
  mode: 'append' | 'overwrite';
  chapterTarget?: string;
  rationale: string;
}

export interface KnowledgeExcerptProposal {
  kind: 'excerpt';
  excerpt: string;
  commentary?: string;
  chapterLabel?: string;
}

export type KnowledgeNoteProposal =
  KnowledgeNoteUpdateProposal | KnowledgeExcerptProposal;

export interface ActiveKnowledgeDocumentSnapshot {
  title: string;
  relativePath: string | null;
  category: string;
  kind: 'doc' | 'mindmap';
  markdown: string;
  dirty?: boolean;
  openTabs?: Array<{
    title: string;
    relativePath: string;
    active: boolean;
  }>;
}

export type KnowledgeDocumentEditMode = 'replace' | 'append' | 'create_copy';

export interface KnowledgeDocumentEditProposal {
  mode: KnowledgeDocumentEditMode;
  targetRelativePath: string | null;
  targetTitle: string;
  targetCategory: string;
  newTitle?: string;
  content: string;
  rationale: string;
  mediaCount?: number;
  patchSummary?: string;
  diffPreview?: string;
}

export type LogicChainUpdateAction =
  | 'create_chain'
  | 'add_doc_node'
  | 'add_concept_node'
  | 'connect_edge'
  | 'remove_edge'
  | 'auto_layout';

export interface LogicChainUpdateProposal {
  action: LogicChainUpdateAction;
  vaultRoot: string;
  chainId?: string;
  chainTitle?: string;
  direction?: 'LR' | 'TB';
  docPath?: string;
  nodeTitle?: string;
  takeaway?: string;
  tone?: 'neutral' | 'teal' | 'amber' | 'violet' | 'rose';
  connectFromId?: string;
  fromId?: string;
  toId?: string;
  edgeId?: string;
  relation?: 'derives' | 'requires' | 'generalizes' | 'applies' | 'contrast';
  rationale: string;
}

export type PublishManifestUpdateAction =
  | 'create_folder'
  | 'add_custom_file'
  | 'add_knowledge_doc'
  | 'move_item'
  | 'update_custom_file';

export interface PublishManifestUpdateProposal {
  action: PublishManifestUpdateAction;
  projectId: string;
  projectName: string;
  folderPath?: string;
  title?: string;
  content?: string;
  customTargetPath?: string;
  sourcePath?: string;
  sourceRoot?: string;
  itemId?: string;
  dropKind?: 'into-folder' | 'before-item' | 'after-item';
  targetItemId?: string;
  rationale: string;
}

export type TaskUpdateAction = 'create_task' | 'update_status' | 'update_task';

export interface TaskUpdateProposal {
  action: TaskUpdateAction;
  taskId?: string;
  planId?: string | null;
  title: string;
  status: 'todo' | 'doing' | 'done' | 'cancelled';
  priority?: number;
  dueDate?: string | null;
  note?: string | null;
  rationale: string;
}

export interface ReaderChapterProposal {
  kind: 'chapter';
  chapterTarget: string;
  reason: string;
}

export interface AgentToolCall {
  id: string;
  type: 'function';
  function: {
    name: string;
    arguments: string;
  };
}

export interface AgentChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | null;
  tool_call_id?: string;
  tool_calls?: AgentToolCall[];
}

export interface CompletionUsage {
  promptTokens?: number;
  completionTokens?: number;
  totalTokens?: number;
}

export interface AgentTurnUsage {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  reportedRequests: number;
  requestCount: number;
  promptReportedRequests: number;
  completionReportedRequests: number;
  totalReportedRequests: number;
  contextTokensEstimate: number;
}

export interface ModelContextWindow {
  tokens: number;
  sourceLabel: string;
  sourceUrl: string;
  verifiedOn: string;
}

export interface AgentModelRequestEvent {
  id: string;
  kind: 'model';
  round: number;
  status: 'running' | 'done' | 'failed';
  startedAt: number;
  endedAt?: number;
  durationMs?: number;
  contextTokensEstimate: number;
  usage?: CompletionUsage;
}

export interface AgentToolDefinition {
  type: 'function';
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
}

export interface AgentToolDescriptor {
  version: 1;
  name: string;
  description: string;
  permission: 'read' | 'user_approval';
  inputSchema: Record<string, unknown>;
}

export type AgentToolArtifact =
  | {
      kind: 'table';
      title: string;
      columns: string[];
      rows: Array<Array<string | number | boolean | null>>;
      totalRows?: number | null;
      truncated?: boolean;
      engine?: string;
    }
  | {
      kind: 'file-ref';
      title: string;
      path: string;
      mediaType?: 'image' | 'data' | 'document';
    }
  | {
      kind: 'terminal-output';
      title: string;
      stdout?: string;
      stderr?: string;
    };

export interface AgentToolAction {
  id: string;
  kind: 'tool';
  round: number;
  name: string;
  label: string;
  summary: string;
  status: 'running' | 'done' | 'failed' | 'approval';
  startedAt: number;
  endedAt?: number;
  durationMs?: number;
  inputArgs?: Record<string, unknown>;
  outputPreview?: string;
  errorDetail?: string;
  artifacts?: AgentToolArtifact[];
}

export type AgentCallEvent = AgentModelRequestEvent | AgentToolAction;

export interface AgentTurnDetails {
  providerLabel: string;
  model: string;
  mode: AgentAnalysisMode;
  targetLabel: string;
  status: 'running' | 'completed' | 'proposal' | 'failed';
  startedAt: number;
  endedAt?: number;
  durationMs?: number;
  contextWindow: ModelContextWindow | null;
  usage: AgentTurnUsage;
  events: AgentCallEvent[];
}
