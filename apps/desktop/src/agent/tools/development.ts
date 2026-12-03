import type { AgentToolDescriptor } from '../types';
import type { ToolHandler } from '../tool-api';
import type { DevelopmentEvidenceKind } from '../../development/development-evidence';

const field = { type: 'string' } as const;
const limit = { type: 'integer', minimum: 1, maximum: 30 } as const;
const tools: Array<{
  kind: DevelopmentEvidenceKind;
  description: string;
  properties?: Record<string, unknown>;
  required?: string[];
}> = [
  {
    kind: 'context',
    description:
      '读取开发工作台当前项目、选中节点和运行记录。有代码分析问题时先调用。',
  },
  {
    kind: 'search',
    description: '在当前项目索引中搜索模块、文件和函数。',
    properties: { query: field, limit },
    required: ['query'],
  },
  {
    kind: 'inspect',
    description: '读取节点、静态调用和源码证据。默认使用当前节点或选中的连线。',
    properties: { id: field, limit },
  },
  {
    kind: 'source',
    description:
      '分页读取项目源码或选中实验本。用 cellStart 和 limit 浏览单元列表，用 cellIndex 读取对应单元。',
    properties: {
      path: field,
      startLine: { type: 'integer' },
      lineCount: { type: 'integer' },
      cellIndex: { type: 'integer' },
      cellStart: { type: 'integer' },
      limit,
    },
  },
  {
    kind: 'git',
    description: '读取当前 Git 路径的最近提交，或通过完整哈希看单次提交变更。',
    properties: { path: field, commit: field, limit },
  },
  {
    kind: 'runs',
    description: '列出本地运行记录 ID 和状态。',
    properties: { limit },
  },
  {
    kind: 'trace',
    description:
      '根据选定运行记录读取实测调用、异常、耗时和实验本各阶段。区分显式关系、栈重建与区间推断。',
    properties: { runId: field, limit },
  },
  {
    kind: 'compare',
    description: '读取两次同类型录制的耗时与调用差异。',
    properties: { baselineId: field, targetId: field, limit },
  },
];

export const developmentToolCatalog: AgentToolDescriptor[] = tools.map(
  ({ kind, description, properties = {}, required = [] }) => ({
    name: `development_${kind}`,
    description,
    permission: 'read',
    version: 1,
    inputSchema: {
      type: 'object',
      properties,
      required,
      additionalProperties: false,
    },
  }),
);

export const DEVELOPMENT_TOOL_NAMES = developmentToolCatalog.map(
  (tool) => tool.name,
);

export const developmentHandlers: Record<string, ToolHandler> =
  Object.fromEntries(
    tools.map(({ kind }) => [
      `development_${kind}`,
      (async (input, capabilities) => {
        if (!capabilities.readDevelopment)
          throw new Error('开发工作台的读取能力尚未连接。');
        return {
          version: 1,
          permission: 'read',
          name: `development_${kind}`,
          label: '开发工作台证据',
          summary: `已读取${{ context: '当前上下文', search: '索引搜索结果', inspect: '节点与关系', source: '源码片段', git: 'Git 记录', runs: '运行列表', trace: '运行证据', compare: '运行对比' }[kind]}`,
          result: { evidence: await capabilities.readDevelopment(kind, input) },
        };
      }) satisfies ToolHandler,
    ]),
  );
