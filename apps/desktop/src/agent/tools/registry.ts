import type { ActiveWorkspace } from '../../app/app-storage';
import type {
  AgentCapabilities,
  AgentToolResult,
  ToolHandler,
} from '../tool-api';
import type { AgentToolDefinition, AgentToolDescriptor } from '../types';
import { favoritesHandlers, favoritesToolCatalog } from './favorites';
import { developmentHandlers, developmentToolCatalog } from './development';
import {
  documentStudyHandlers,
  documentStudyToolCatalog,
} from './document-study';
import {
  engineeringStudioHandlers,
  engineeringStudioToolCatalog,
} from './engineering-studio-tools';
import { cs408Handlers, cs408ToolCatalog } from './cs408-tools';
import { feedHandlers, feedToolCatalog } from './feed';
import { learningPathHandlers, learningPathToolCatalog } from './learning-path';
import { mathStudioHandlers, mathStudioToolCatalog } from './math-studio-tools';
import { mindmapHandlers, mindmapToolCatalog } from './mindmap';
import { parseObject } from './parse';
import { PROCESS_SWARM_TOOL_NAMES } from './process-swarm-tools';
import { readerHandlers, readerToolCatalog } from './reader';
import {
  terminalBridgeHandlers,
  terminalBridgeToolCatalog,
} from './terminal-bridge';
import {
  WORKSPACE_TOOL_NAMES,
  workspaceToolCatalog,
  workspaceToolHandlers,
} from './workspace-tools';

export const agentToolCatalog: AgentToolDescriptor[] = [
  ...workspaceToolCatalog,
  ...feedToolCatalog,
  ...readerToolCatalog,
  ...mindmapToolCatalog,
  ...learningPathToolCatalog,
  ...favoritesToolCatalog,
  ...developmentToolCatalog,
  ...mathStudioToolCatalog,
  ...engineeringStudioToolCatalog,
  ...cs408ToolCatalog,
  ...terminalBridgeToolCatalog,
  ...documentStudyToolCatalog,
];

export const agentTools: AgentToolDefinition[] = agentToolCatalog.map(
  ({ name, description, inputSchema }) => ({
    type: 'function',
    function: { name, description, parameters: inputSchema },
  }),
);

export const agentToolSurfaces = [
  'workspace',
  'mindmap',
  'learning-path',
  'favorites',
  'reader',
  'feed',
  'terminal-agent',
  'document-study',
  'development',
  'math',
  'engineering',
  'cs408',
] as const;

export type AgentToolSurface = (typeof agentToolSurfaces)[number];

const SURFACE_TOOL_NAMES: Record<AgentToolSurface, readonly string[]> = {
  workspace: workspaceToolCatalog.map((tool) => tool.name),
  mindmap: mindmapToolCatalog.map((tool) => tool.name),
  'learning-path': learningPathToolCatalog.map((tool) => tool.name),
  favorites: favoritesToolCatalog.map((tool) => tool.name),
  reader: readerToolCatalog.map((tool) => tool.name),
  feed: feedToolCatalog.map((tool) => tool.name),
  'terminal-agent': terminalBridgeToolCatalog.map((tool) => tool.name),
  'document-study': documentStudyToolCatalog.map((tool) => tool.name),
  development: developmentToolCatalog.map((tool) => tool.name),
  math: mathStudioToolCatalog.map((tool) => tool.name),
  engineering: engineeringStudioToolCatalog.map((tool) => tool.name),
  cs408: cs408ToolCatalog.map((tool) => tool.name),
};

const byName = new Map(agentToolCatalog.map((tool) => [tool.name, tool]));
const definitions = new Map(
  agentTools.map((tool) => [tool.function.name, tool]),
);

export function agentToolDefinitionsNamed(
  names: readonly string[],
): AgentToolDefinition[] {
  return names.map((name) => {
    const tool = definitions.get(name);
    if (!tool) throw new Error('缺少工具定义：' + name);
    return tool;
  });
}

export function catalogEntriesNamed(
  names: readonly string[],
): AgentToolDescriptor[] {
  return names.map((name) => {
    const tool = byName.get(name);
    if (!tool) throw new Error(`缺少工具定义：${name}`);
    return tool;
  });
}

export function agentToolDefinitionsFor(
  surface: AgentToolSurface,
): AgentToolDefinition[] {
  const allowed = new Set(SURFACE_TOOL_NAMES[surface]);
  return agentTools.filter((tool) => allowed.has(tool.function.name));
}

export function agentToolCatalogForWorkspace(
  workspace: ActiveWorkspace,
): AgentToolDescriptor[] | null {
  switch (workspace) {
    case 'mindmap':
      return catalogEntriesNamed([
        'seamind_get_workspace_state',
        ...SURFACE_TOOL_NAMES.mindmap,
        'library_list_categories',
        'library_list_documents',
        'knowledge_get_document_outline',
        'knowledge_propose_section_patch',
        'knowledge_propose_create_document',
        'logic_chain_list',
        'logic_chain_get',
        'logic_chain_propose_update',
      ]);
    case 'knowledge':
      return catalogEntriesNamed([
        'seamind_get_workspace_state',
        ...SURFACE_TOOL_NAMES.mindmap,
        'library_list_categories',
        'library_list_documents',
        'knowledge_get_document_outline',
        'knowledge_propose_section_patch',
        'knowledge_propose_create_document',
        'logic_chain_list',
        'logic_chain_get',
        'logic_chain_propose_update',
      ]);
    case 'player':
      return catalogEntriesNamed([
        'seamind_get_workspace_state',
        ...SURFACE_TOOL_NAMES['learning-path'],
        ...SURFACE_TOOL_NAMES.favorites,
      ]);
    case 'reader':
      return catalogEntriesNamed([
        'seamind_get_workspace_state',
        ...SURFACE_TOOL_NAMES.reader,
        'library_list_categories',
        'library_search',
        'library_read_document',
      ]);
    case 'feed':
      return catalogEntriesNamed([
        'seamind_get_workspace_state',
        ...SURFACE_TOOL_NAMES.feed,
      ]);
    case 'exams':
      return catalogEntriesNamed([
        'seamind_get_workspace_state',
        'exam_list_papers',
        'exam_get_paper',
        'code_run_c',
        'code_run_python',
      ]);
    case 'literature':
      return catalogEntriesNamed([
        'seamind_get_workspace_state',
        'literature_list_papers',
        'literature_get_paper',
        'library_search',
        'library_read_document',
      ]);
    case 'tasks':
      return catalogEntriesNamed([
        'seamind_get_workspace_state',
        'tasks_list',
        'tasks_propose_update',
        'library_search',
      ]);
    case 'development':
      return catalogEntriesNamed([
        'seamind_get_workspace_state',
        ...SURFACE_TOOL_NAMES.development,
        ...PROCESS_SWARM_TOOL_NAMES,
        'ide_get_workspace_state',
        'ide_get_test_records',
      ]);
    case 'math':
      return catalogEntriesNamed([
        'seamind_get_workspace_state',
        ...SURFACE_TOOL_NAMES.math,
        'code_run_python',
      ]);
    case 'editor':
    case 'lab':
    case 'agent':
    case 'terminal':
      return [...agentToolCatalog];
    default:
      return catalogEntriesNamed([...WORKSPACE_TOOL_NAMES]);
  }
}

export function mcpToolSpecs(tools: AgentToolDescriptor[]) {
  return tools.map(
    ({ name, description, permission, inputSchema, version }) => ({
      name,
      description,
      inputSchema,
      annotations: {
        readOnlyHint: permission === 'read',
        destructiveHint: permission === 'user_approval',
        openWorldHint: false,
      },
      _meta: {
        'seamind/version': version,
        'seamind/permission': permission,
        ...(permission === 'user_approval'
          ? { 'anthropic/requiresUserInteraction': true }
          : {}),
      },
    }),
  );
}

const toolHandlers = new Map<string, ToolHandler>();
for (const group of [
  workspaceToolHandlers,
  feedHandlers,
  readerHandlers,
  mindmapHandlers,
  learningPathHandlers,
  favoritesHandlers,
  developmentHandlers,
  mathStudioHandlers,
  engineeringStudioHandlers,
  cs408Handlers,
  terminalBridgeHandlers,
  documentStudyHandlers,
]) {
  for (const [name, handler] of Object.entries(group) as Array<
    [string, ToolHandler]
  >) {
    if (toolHandlers.has(name)) throw new Error(`重复的工具：${name}`);
    toolHandlers.set(name, handler);
  }
}

for (const tool of agentToolCatalog) {
  if (!toolHandlers.has(tool.name)) {
    throw new Error(`工具 ${tool.name} 没有执行函数。`);
  }
}

export async function executeAgentTool(
  name: string,
  rawArguments: string,
  capabilities: AgentCapabilities,
): Promise<AgentToolResult> {
  const handler = toolHandlers.get(name);
  if (!handler) throw new Error(`模型请求了未注册的工具：${name}`);
  return handler(parseObject(rawArguments), capabilities);
}
