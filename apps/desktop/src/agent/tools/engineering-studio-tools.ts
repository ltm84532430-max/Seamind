import { isTauri } from '@tauri-apps/api/core';
import {
  analyzePlanArchitecture,
  blankPlan,
  canUsePath,
  canvasGroupTones,
  canvasSides,
  connect,
  createGroupAroundNodes,
  findNodesInGroup,
  isCodeLanguage,
  languages,
  moveNode,
  newGroup,
  newNode,
  nextRecommendedNode,
  relations,
  stages,
  withoutGroup,
  withoutNodes,
  type CanvasGroupTone,
  type CanvasSide,
  type CodeLanguage,
  type EngineeringEdge,
  type EngineeringGroup,
  type EngineeringNode,
  type EngineeringPlan,
  type RequirementProfile,
} from '../../terminal/engineering-studio/model';
import {
  categories,
  exampleStarters,
  languageMatrix,
  suggest,
  topics,
} from '../../terminal/engineering-studio/knowledge';
import {
  STUDIO_ICON_LIST,
  resolveStudioNodeIcon,
  resolveStudioNodeLanguageIcon,
} from '../../terminal/engineering-studio/node-icons';
import {
  crossLanguageIdioms,
  names as languageNames,
  renderTemplate,
  templatesFor,
} from '../../terminal/engineering-studio/templates';
import {
  sensitive,
  shareable,
  validateProposals,
  type Source,
} from '../../terminal/engineering-studio/proposals';
import { liveEditor } from '../../terminal/engineering-studio/bridge';
import {
  captureGroupMemberships,
  computeLayeredBlueprintLayout,
  fitGroupsToMembers,
  type LayoutDirection,
} from '../../terminal/engineering-studio/studio-layout';
import {
  dispatchOpenEngineeringStudio,
  getActiveStudioRuntime,
  mutateStudioDraftsLive,
  mutateStudioPlanLive,
  readStudioDraftsLive,
} from '../../terminal/engineering-studio/studio-runtime';
import { ideApi } from '../../terminal/ide/ide-api';
import type { AgentToolResult, ToolHandler } from '../tool-api';
import type { AgentToolDescriptor } from '../types';
import { assertOnlyKeys, optionalString, requireString, schema } from './parse';

export const ENGINEERING_STUDIO_TOOL_NAMES = [
  'engineering_get_plan',
  'engineering_list_plans',
  'engineering_manage_plan',
  'engineering_apply_blueprint',
  'engineering_mutate_nodes',
  'engineering_mutate_edges',
  'engineering_mutate_groups',
  'engineering_layout_canvas',
  'engineering_query_knowledge',
  'engineering_analyze_architecture',
  'engineering_read_project_file',
  'engineering_propose_code_changes',
] as const;

type EngineeringToolName = (typeof ENGINEERING_STUDIO_TOOL_NAMES)[number];

function asRecord(value: unknown): Record<string, unknown> | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return undefined;
  }
  return value as Record<string, unknown>;
}

function asString(value: unknown, maxLen = 1000): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  return trimmed.slice(0, maxLen);
}

function parseSide(value: unknown): CanvasSide | undefined {
  return typeof value === 'string' &&
    (canvasSides as readonly string[]).includes(value)
    ? (value as CanvasSide)
    : undefined;
}

function parseTone(value: unknown): CanvasGroupTone {
  return typeof value === 'string' &&
    (canvasGroupTones as readonly string[]).includes(value)
    ? (value as CanvasGroupTone)
    : 'neutral';
}

function parseRelation(value: unknown): EngineeringEdge['kind'] {
  return typeof value === 'string' &&
    (relations as readonly string[]).includes(value)
    ? (value as EngineeringEdge['kind'])
    : '调用';
}

function parseStage(value: unknown): EngineeringNode['stage'] | undefined {
  return typeof value === 'string' &&
    (stages as readonly string[]).includes(value)
    ? (value as EngineeringNode['stage'])
    : undefined;
}

function parseDirection(value: unknown): LayoutDirection {
  return value === 'DOWN' ? 'DOWN' : 'RIGHT';
}

function parseCanvasMode(
  value: unknown,
): 'full' | 'split' | 'closed' | undefined {
  return value === 'full' || value === 'split' || value === 'closed'
    ? value
    : undefined;
}

function parseProfilePatch(
  raw: unknown,
  base?: RequirementProfile,
): RequirementProfile | undefined {
  const rec = asRecord(raw);
  if (!rec) return base;
  const next: RequirementProfile = { ...(base ?? {}) };
  if (
    rec.scale === 'small' ||
    rec.scale === 'medium' ||
    rec.scale === 'large'
  ) {
    next.scale = rec.scale;
  }
  if (
    rec.users === 'single' ||
    rec.users === 'team' ||
    rec.users === 'public'
  ) {
    next.users = rec.users;
  }
  if (
    rec.realtime === 'batch' ||
    rec.realtime === 'near-realtime' ||
    rec.realtime === 'streaming'
  ) {
    next.realtime = rec.realtime;
  }
  if (
    rec.surface === 'cli' ||
    rec.surface === 'desktop' ||
    rec.surface === 'web'
  ) {
    next.surface = rec.surface;
  }
  return Object.keys(next).length ? next : undefined;
}

function mergeDecisions(
  current: EngineeringPlan['decisions'],
  patch: unknown,
): EngineeringPlan['decisions'] {
  const rec = asRecord(patch);
  if (!rec) return current;
  const next = { ...current };
  for (const [key, val] of Object.entries(rec)) {
    const cleanKey = key.trim().slice(0, 60);
    if (!cleanKey || Object.hasOwn(Object.prototype, cleanKey)) continue;
    if (typeof val === 'string' && val.trim()) {
      next[cleanKey] = {
        choice: val.trim().slice(0, 120),
        reason: next[cleanKey]?.reason ?? '',
      };
      continue;
    }
    const obj = asRecord(val);
    if (obj && typeof obj.choice === 'string' && obj.choice.trim()) {
      next[cleanKey] = {
        choice: obj.choice.trim().slice(0, 120),
        reason:
          typeof obj.reason === 'string' ? obj.reason.trim().slice(0, 400) : '',
      };
    }
  }
  return next;
}

function resolveNodeIdRef(
  planNodes: readonly EngineeringNode[],
  ref: string,
  refMap?: ReadonlyMap<string, string>,
): string | null {
  const trimmed = ref.trim();
  if (!trimmed) return null;
  if (refMap?.has(trimmed)) return refMap.get(trimmed)!;
  const byId = planNodes.find((n) => n.id === trimmed);
  if (byId) return byId.id;
  const byTitle = planNodes.filter(
    (n) => n.title.trim().toLowerCase() === trimmed.toLowerCase(),
  );
  if (byTitle.length === 1) return byTitle[0]!.id;
  return null;
}

function summarizePlan(
  plan: EngineeringPlan,
  root: string,
  mounted: boolean,
  selectedNodeId: string,
  openFiles: string[],
  planCount: number,
) {
  const issues = analyzePlanArchitecture(plan);
  const nextRec = nextRecommendedNode(plan);
  const groups = (plan.groups ?? []).map((g) => ({
    ...g,
    memberIds: findNodesInGroup(g, plan.nodes),
  }));
  return {
    root: root || '@scratch',
    mounted,
    planCount,
    planId: plan.id,
    name: plan.name,
    goal: plan.goal,
    constraints: plan.constraints,
    profile: plan.profile ?? null,
    decisions: plan.decisions,
    skipped: plan.skipped ?? [],
    selectedNodeId: selectedNodeId || null,
    openFiles,
    nodes: plan.nodes.map((n) => {
      const iconMeta = resolveStudioNodeIcon(n);
      const langMeta = resolveStudioNodeLanguageIcon(n);
      return {
        id: n.id,
        title: n.title,
        group: n.group,
        note: n.note,
        stage: n.stage,
        x: Math.round(n.x),
        y: Math.round(n.y),
        icon: n.icon ?? iconMeta.id,
        languageBadge: langMeta?.id ?? null,
        parent: n.parent ?? null,
        path: n.path ?? null,
        line: n.line ?? null,
        symbol: n.symbol ?? null,
        templates: n.templates ?? [],
      };
    }),
    edges: plan.edges.map((e) => ({
      from: e.from,
      to: e.to,
      kind: e.kind,
      fromSide: e.fromSide ?? null,
      toSide: e.toSide ?? null,
    })),
    groups,
    health: {
      healthy: issues.length === 0,
      issueCount: issues.length,
      issues,
      nextRecommended: nextRec
        ? {
            nodeId: nextRec.node.id,
            title: nextRec.node.title,
            group: nextRec.node.group,
            stage: nextRec.node.stage,
            reason: nextRec.reason,
          }
        : null,
    },
  };
}

export const engineeringStudioToolCatalog: AgentToolDescriptor[] = [
  {
    version: 1,
    name: 'engineering_get_plan',
    description:
      '只读读取 Seamind「工程思维工坊」当前激活工程方案的完整状态：需求目标、约束画像、技术选型决策、全部画布节点（含坐标/图标/语言徽标/源码绑定/关联模板）、带四向锚点的连线、白板分组框、静态架构健康诊断、推荐下一步以及 IDE 已打开的安全源码清单。修改或设计架构前应先调用此工具感知现场。',
    permission: 'read',
    inputSchema: schema({
      projectRoot: {
        type: 'string',
        maxLength: 600,
        description: '可选：指定项目根目录；省略则自动定位当前活动工程。',
      },
    }),
  },
  {
    version: 1,
    name: 'engineering_list_plans',
    description:
      '只读列出当前工程下的全部工程方案草稿（含节点数/连线数/分组数与激活态）以及内置可一键载入的参考案例（股票 CSV 预测、电商全链路系统设计）。',
    permission: 'read',
    inputSchema: schema({
      projectRoot: { type: 'string', maxLength: 600 },
    }),
  },
  {
    version: 1,
    name: 'engineering_manage_plan',
    description:
      '管理工程方案本身：支持新建方案(create)、切换方案(switch)、重命名(rename)、载入参考案例(load_example)、更新需求与约束画像(update_requirements)、批量设置或跳过技术选型决策(set_decisions)。实时生效且支持 Ctrl+Z 撤销。',
    permission: 'read',
    inputSchema: schema(
      {
        action: {
          type: 'string',
          enum: [
            'create',
            'switch',
            'rename',
            'load_example',
            'update_requirements',
            'set_decisions',
          ],
        },
        projectRoot: { type: 'string', maxLength: 600 },
        planId: { type: 'string', maxLength: 120 },
        name: { type: 'string', maxLength: 120 },
        exampleId: { type: 'string', enum: ['stock-ml', 'ecommerce-full'] },
        goal: { type: 'string', maxLength: 3000 },
        constraints: { type: 'string', maxLength: 3000 },
        profile: {
          type: 'object',
          description:
            '可选约束画像：{ scale?: "small"|"medium"|"large", users?: "single"|"team"|"public", realtime?: "batch"|"near-realtime"|"streaming", surface?: "cli"|"desktop"|"web" }',
        },
        decisions: {
          type: 'object',
          description:
            '技术选型字典，如 { "负载均衡": { "choice": "Nginx + Keepalived", "reason": "单机房高可用四/七层转发" } }',
        },
        skipped: {
          type: 'array',
          items: { type: 'string' },
          description: '可选：要标记为跳过的选型层级名称数组',
        },
        openCanvas: {
          type: 'string',
          enum: ['full', 'split', 'closed'],
          description: '可选：顺便展开或切换工程画布视图',
        },
      },
      ['action'],
    ),
  },
  {
    version: 1,
    name: 'engineering_apply_blueprint',
    description:
      '核心一站式构图与架构落地工具：在一次原子操作中批量创建/扩展架构图或细粒度脚本流程图（支持同时写入节点、四向带箭头连线、白板分组框、技术决策与需求目标），自动执行无重叠分层排版、分组框紧贴包裹并自适应画布视野，全程合并为 1 步 Ctrl+Z 撤销。当用户要求设计系统架构（如负载均衡、微服务、数据管道）或脚本流程（如 Python/R/Rust 数据类型→分支循环→类）时，优先直接调用此工具在画布中画出来！',
    permission: 'read',
    inputSchema: schema(
      {
        mode: {
          type: 'string',
          enum: ['merge', 'replace'],
          description:
            'merge（默认）：保留现有画布并增量追加；replace：用新蓝图替换当前方案的节点、连线与分组。',
        },
        projectRoot: { type: 'string', maxLength: 600 },
        planName: { type: 'string', maxLength: 120 },
        goal: { type: 'string', maxLength: 3000 },
        constraints: { type: 'string', maxLength: 3000 },
        profile: { type: 'object' },
        decisions: {
          type: 'object',
          description:
            '可选：同时写入技术选型决策，如 { "负载均衡": { "choice": "Nginx", "reason": "..." } }',
        },
        nodes: {
          type: 'array',
          minItems: 1,
          maxItems: 80,
          description:
            '节点数组，每项为 { ref?: string(供 edges/groups 引用的短别名), title: string, group?: string(分层名或语言名如 "Python"/"R"/"Rust"/"接入层"/"存储层"), note?: string(简明职责), icon?: string(如 "gateway"/"postgresql"/"redis"/"mq"/"service"/"docker"/"datatype"/"operator"/"branch"/"loop"/"func"/"struct"/"r"/"python"/"rust"), stage?: "待实现"|"进行中"|"已完成", path?: string, templates?: string[], x?: number, y?: number }',
        },
        edges: {
          type: 'array',
          maxItems: 200,
          description:
            '连线数组，每项为 { from: string(ref 或现有节点 ID/标题), to: string, kind?: "调用"|"依赖"|"数据流", fromSide?: "top"|"right"|"bottom"|"left", toSide?: "top"|"right"|"bottom"|"left" }',
        },
        groups: {
          type: 'array',
          maxItems: 24,
          description:
            '白板分组框数组，每项为 { title: string, tone?: "neutral"|"sapphire"|"emerald"|"amber"|"violet"|"rose", memberRefs?: string[](要包裹的节点 ref 或现有节点 ID), x?: number, y?: number, width?: number, height?: number }',
        },
        direction: {
          type: 'string',
          enum: ['RIGHT', 'DOWN'],
          description: '分层排版方向：RIGHT（左→右，默认）或 DOWN（上→下）。',
        },
        autoLayout: {
          type: 'boolean',
          description:
            '是否自动执行分层排版并包裹分组框（默认 true）；若你传入了精确坐标可设 false。',
        },
        openCanvas: {
          type: 'string',
          enum: ['full', 'split', 'closed'],
          description:
            '可选：落地后是否自动展开画布（默认保持当前状态；传 "full" 或 "split" 可立刻展现画布）。',
        },
      },
      ['nodes'],
    ),
  },
  {
    version: 1,
    name: 'engineering_mutate_nodes',
    description:
      '精细操作画布节点：支持单次批量新增(add)、局部更新(update：改名、改语言/分层 group、显式 icon、状态 stage、备注、坐标、绑定源码 path/line/symbol、关联代码模板 templates)、删除(deleteIds，自动清理连线)或调整层级嵌套(reparent)。实时生效且 1 步 Ctrl+Z 撤销。',
    permission: 'read',
    inputSchema: schema({
      projectRoot: { type: 'string', maxLength: 600 },
      add: {
        type: 'array',
        maxItems: 40,
        description: '要新增的节点数组（同 blueprint nodes 结构）',
      },
      update: {
        type: 'array',
        maxItems: 60,
        description:
          '要更新的节点数组，每项需包含 id（节点 ID 或唯一标题）及任意待更新字段',
      },
      deleteIds: {
        type: 'array',
        items: { type: 'string' },
        maxItems: 60,
        description: '要删除的节点 ID 或唯一标题数组',
      },
      reparent: {
        type: 'array',
        maxItems: 40,
        description:
          '层级调整数组：每项为 { id: string, targetId?: string, inside?: boolean }',
      },
      fit: { type: 'boolean' },
    }),
  },
  {
    version: 1,
    name: 'engineering_mutate_edges',
    description:
      '精细操控画布连线：支持批量建立连线(connect，可指定调用/依赖/数据流与四向锚点 fromSide/toSide)、修改已有连线(update)或删除连线(disconnect)。实时生效且支持 Ctrl+Z 撤销。',
    permission: 'read',
    inputSchema: schema({
      projectRoot: { type: 'string', maxLength: 600 },
      connect: {
        type: 'array',
        maxItems: 80,
        description:
          '待新建连线数组：{ from, to, kind?: "调用"|"依赖"|"数据流", fromSide?, toSide? }',
      },
      update: {
        type: 'array',
        maxItems: 80,
        description:
          '待修改连线数组：{ from, to, kind?, newKind?, fromSide?, toSide? }',
      },
      disconnect: {
        type: 'array',
        maxItems: 80,
        description:
          '待删除连线数组：{ from, to, kind? }（省略 kind 则删两点间所有边）',
      },
    }),
  },
  {
    version: 1,
    name: 'engineering_mutate_groups',
    description:
      '精细操控画布上的白板逻辑分组框：支持新建分组(create，可直接传 nodeIds 自动包裹成组)、编辑分组(update：重命名、切换 6 色板 tone、调整位置尺寸)、删除分组(delete，includeMembers 默认 false 仅移除外框保留卡片，设为 true 连同内部卡片一并删除)。',
    permission: 'read',
    inputSchema: schema({
      projectRoot: { type: 'string', maxLength: 600 },
      create: {
        type: 'array',
        maxItems: 20,
        description:
          '{ title: string, tone?: "neutral"|"sapphire"|"emerald"|"amber"|"violet"|"rose", nodeIds?: string[], x?, y?, width?, height? }',
      },
      update: {
        type: 'array',
        maxItems: 20,
        description: '{ id: string, title?, tone?, x?, y?, width?, height? }',
      },
      delete: {
        type: 'array',
        maxItems: 20,
        description: '{ id: string, includeMembers?: boolean }',
      },
    }),
  },
  {
    version: 1,
    name: 'engineering_layout_canvas',
    description:
      '控制工程画布排版与视口：按指定方向（RIGHT/DOWN）自动分层整理节点并重新包裹所有分组框、自适应居中视野(fit)、聚焦高亮某个节点(focusNodeId)，或切换画布模式(full/split/closed)。',
    permission: 'read',
    inputSchema: schema({
      projectRoot: { type: 'string', maxLength: 600 },
      direction: { type: 'string', enum: ['RIGHT', 'DOWN'] },
      algorithm: {
        type: 'string',
        enum: ['layered', 'elk'],
        description:
          '默认 layered（确定性分组拓扑排版）；elk 调用画布 ELK 引擎。',
      },
      fit: { type: 'boolean', description: '是否自适应画布视野，默认 true。' },
      focusNodeId: {
        type: 'string',
        maxLength: 120,
        description: '可选：选中并聚焦到指定节点 ID 或标题。',
      },
      openCanvas: {
        type: 'string',
        enum: ['full', 'split', 'closed'],
        description: '可选：切换画布展示模式。',
      },
    }),
  },
  {
    version: 1,
    name: 'engineering_query_knowledge',
    description:
      '查询工程思维工坊内置知识库与能力目录：覆盖 12 类软件工程知识体系、23 门语言对比矩阵、9 门深度语言（Python/TS/JS/Java/C/C++/Rust/SQL/R）细粒度代码模板（含真实模板 ID）、当前方案的智能选型建议(suggest)以及全部可用画布图标 ID(icons)。',
    permission: 'read',
    inputSchema: schema({
      mode: {
        type: 'string',
        enum: ['all', 'templates', 'topics', 'languages', 'suggest', 'icons'],
        description: '查询范围，默认 all。',
      },
      language: {
        type: 'string',
        enum: [...languages],
        description: '可选：筛选指定深度语言的模板。',
      },
      category: {
        type: 'string',
        maxLength: 80,
        description:
          '可选：按 12 类知识分类过滤（如「软件架构」「数据库」「后端开发」）。',
      },
      query: {
        type: 'string',
        maxLength: 160,
        description: '可选：关键词搜索。',
      },
      includeCode: {
        type: 'boolean',
        description: '是否在 templates 结果中附带模板代码预览（默认 false）。',
      },
      projectRoot: { type: 'string', maxLength: 600 },
    }),
  },
  {
    version: 1,
    name: 'engineering_analyze_architecture',
    description:
      '对当前工程方案执行离线静态拓扑分析：检测循环依赖、孤立模块、高扇出过重职责与缺失测试/评估环节，并基于拓扑依赖顺序给出下一步最优先推进的模块与待锁定选型清单。',
    permission: 'read',
    inputSchema: schema({
      projectRoot: { type: 'string', maxLength: 600 },
    }),
  },
  {
    version: 1,
    name: 'engineering_read_project_file',
    description:
      '安全只读当前 IDE 工程内的源码文件列表或指定源码内容（自动排除 .env / 密钥 / 配置 / 二进制文件，优先读取编辑器未保存实时缓冲，支持 startLine/endLine 行号切片）。在提出代码修改提案前应先用此工具核对精确原文。',
    permission: 'read',
    inputSchema: schema({
      projectRoot: { type: 'string', maxLength: 600 },
      path: {
        type: 'string',
        maxLength: 600,
        description:
          '项目内相对文件路径（如 src/main.py）；省略则返回项目可用源码文件列表。',
      },
      startLine: {
        type: 'integer',
        minimum: 1,
        description: '可选：1-based 起始行号。',
      },
      endLine: {
        type: 'integer',
        minimum: 1,
        description: '可选：1-based 结束行号（含）。',
      },
    }),
  },
  {
    version: 1,
    name: 'engineering_propose_code_changes',
    description:
      '受控源码变更提案工具（绝不静默改磁盘）：根据已读取的源码提出新建文件或精确差异替换（before 必须在原文中唯一匹配），经路径白名单与敏感信息校验后推入工坊右侧「逐文件 Diff 确认清单」，由用户逐文件点击「接受」或「跳过」。',
    permission: 'user_approval',
    inputSchema: schema(
      {
        projectRoot: { type: 'string', maxLength: 600 },
        summary: {
          type: 'string',
          minLength: 1,
          maxLength: 1200,
          description: '本次代码改动的简明设计说明与注意事项。',
        },
        files: {
          type: 'array',
          minItems: 1,
          maxItems: 16,
          description:
            '变更文件数组：新建传 { path, create: true, content, depends?: string[] }；修改已有文件传 { path, edits: [{ before, after }], depends?: string[] }',
        },
      },
      ['summary', 'files'],
    ),
  },
];

export const engineeringStudioHandlers: Record<
  EngineeringToolName,
  ToolHandler
> = {
  async engineering_get_plan(input): Promise<AgentToolResult> {
    assertOnlyKeys(input, ['projectRoot']);
    const projectRoot = optionalString(input, 'projectRoot', 600);
    const live = await readStudioDraftsLive(projectRoot);
    const host = live.controller?.getHost();
    const openFiles = host
      ? Object.values(host.files)
          .filter(
            (f) => !f.isBinary && !f.truncated && shareable(f.relativePath),
          )
          .map((f) => f.relativePath)
      : [];
    const summaryData = summarizePlan(
      live.plan,
      live.root,
      live.mounted,
      live.controller?.getSelectedNodeId() ?? '',
      openFiles,
      live.drafts.plans.length,
    );
    return {
      version: 1,
      permission: 'read',
      name: 'engineering_get_plan',
      label: '读取工程方案状态',
      summary: `方案「${live.plan.name}」· ${live.plan.nodes.length} 节点 · ${live.plan.edges.length} 连线 · ${(live.plan.groups ?? []).length} 分组`,
      result: summaryData,
    };
  },

  async engineering_list_plans(input): Promise<AgentToolResult> {
    assertOnlyKeys(input, ['projectRoot']);
    const projectRoot = optionalString(input, 'projectRoot', 600);
    const live = await readStudioDraftsLive(projectRoot);
    return {
      version: 1,
      permission: 'read',
      name: 'engineering_list_plans',
      label: '列出工程方案与案例',
      summary: `当前工程共有 ${live.drafts.plans.length} 套方案草稿，内置 ${exampleStarters.length} 个参考案例`,
      result: {
        root: live.root || '@scratch',
        mounted: live.mounted,
        currentPlanId: live.drafts.current,
        plans: live.drafts.plans.map((p) => ({
          id: p.id,
          name: p.name,
          isCurrent: p.id === live.drafts.current,
          goal: p.goal.slice(0, 200),
          nodeCount: p.nodes.length,
          edgeCount: p.edges.length,
          groupCount: (p.groups ?? []).length,
          decisionCount: Object.keys(p.decisions).length,
        })),
        examples: exampleStarters.map((ex) => ({
          id: ex.id,
          title: ex.title,
          badge: ex.badge,
          subtitle: ex.subtitle,
        })),
      },
    };
  },

  async engineering_manage_plan(input): Promise<AgentToolResult> {
    assertOnlyKeys(input, [
      'action',
      'projectRoot',
      'planId',
      'name',
      'exampleId',
      'goal',
      'constraints',
      'profile',
      'decisions',
      'skipped',
      'openCanvas',
    ]);
    const action = requireString(input, 'action', 40);
    const projectRoot = optionalString(input, 'projectRoot', 600);
    const openMode = parseCanvasMode(input.openCanvas);

    let summaryText = '';
    let resultPlan: EngineeringPlan;

    if (action === 'create') {
      const name = optionalString(input, 'name', 120) || '新建工程方案';
      const created = blankPlan(name);
      if (typeof input.goal === 'string')
        created.goal = input.goal.slice(0, 3000);
      if (typeof input.constraints === 'string') {
        created.constraints = input.constraints.slice(0, 3000);
      }
      created.profile = parseProfilePatch(input.profile);
      created.decisions = mergeDecisions({}, input.decisions);
      const res = await mutateStudioDraftsLive(
        (d) => ({ ...d, current: created.id, plans: [...d.plans, created] }),
        { projectRoot },
      );
      resultPlan = res.plan;
      summaryText = `已新建并切换至工程方案「${resultPlan.name}」`;
    } else if (action === 'switch') {
      const targetId = requireString(input, 'planId', 120);
      const res = await mutateStudioDraftsLive(
        (d) => {
          const hit = d.plans.find(
            (p) => p.id === targetId || p.name === targetId,
          );
          if (!hit) throw new Error(`未找到方案：${targetId}`);
          return { ...d, current: hit.id };
        },
        { projectRoot },
      );
      resultPlan = res.plan;
      summaryText = `已切换至方案「${resultPlan.name}」`;
    } else if (action === 'load_example') {
      const exId = requireString(input, 'exampleId', 40);
      const starter = exampleStarters.find((e) => e.id === exId);
      if (!starter) throw new Error(`未找到内置案例：${exId}`);
      const example = starter.create();
      const res = await mutateStudioDraftsLive(
        (d) => ({ ...d, current: example.id, plans: [...d.plans, example] }),
        { projectRoot },
      );
      resultPlan = res.plan;
      summaryText = `已载入参考案例「${starter.title}」（${resultPlan.nodes.length} 节点 · ${resultPlan.edges.length} 连线）`;
    } else if (action === 'rename') {
      const name = requireString(input, 'name', 120);
      const res = await mutateStudioPlanLive((p) => ({ ...p, name }), {
        projectRoot,
      });
      resultPlan = res.plan;
      summaryText = `已将方案重命名为「${name}」`;
    } else if (action === 'update_requirements') {
      const res = await mutateStudioPlanLive(
        (p) => ({
          ...p,
          ...(typeof input.name === 'string' && input.name.trim()
            ? { name: input.name.trim().slice(0, 120) }
            : {}),
          ...(typeof input.goal === 'string'
            ? { goal: input.goal.slice(0, 3000) }
            : {}),
          ...(typeof input.constraints === 'string'
            ? { constraints: input.constraints.slice(0, 3000) }
            : {}),
          profile: parseProfilePatch(input.profile, p.profile),
        }),
        { projectRoot },
      );
      resultPlan = res.plan;
      summaryText = `已更新方案「${resultPlan.name}」的需求与边界约束`;
    } else if (action === 'set_decisions') {
      const skippedArr = Array.isArray(input.skipped)
        ? input.skipped
            .filter((s): s is string => typeof s === 'string' && !!s.trim())
            .map((s) => s.trim().slice(0, 60))
        : undefined;
      const res = await mutateStudioPlanLive(
        (p) => {
          const decisions = mergeDecisions(p.decisions, input.decisions);
          const decidedKeys = new Set(Object.keys(decisions));
          const mergedSkipped = skippedArr
            ? [...new Set([...(p.skipped ?? []), ...skippedArr])].filter(
                (k) => !decidedKeys.has(k),
              )
            : (p.skipped ?? []).filter((k) => !decidedKeys.has(k));
          return {
            ...p,
            decisions,
            skipped: mergedSkipped.length ? mergedSkipped : undefined,
          };
        },
        { projectRoot },
      );
      resultPlan = res.plan;
      summaryText = `已更新技术选型决策（当前共确定 ${Object.keys(resultPlan.decisions).length} 项）`;
    } else {
      throw new Error(`不支持的 action：${action}`);
    }

    if (openMode) {
      dispatchOpenEngineeringStudio(openMode, projectRoot);
    }

    return {
      version: 1,
      permission: 'read',
      name: 'engineering_manage_plan',
      label: `更新工程方案 · ${action}`,
      summary: summaryText,
      result: {
        ok: true,
        action,
        planId: resultPlan.id,
        name: resultPlan.name,
        goal: resultPlan.goal,
        constraints: resultPlan.constraints,
        profile: resultPlan.profile ?? null,
        decisions: resultPlan.decisions,
        skipped: resultPlan.skipped ?? [],
        nodeCount: resultPlan.nodes.length,
        edgeCount: resultPlan.edges.length,
      },
    };
  },

  async engineering_apply_blueprint(input): Promise<AgentToolResult> {
    assertOnlyKeys(input, [
      'mode',
      'projectRoot',
      'planName',
      'goal',
      'constraints',
      'profile',
      'decisions',
      'nodes',
      'edges',
      'groups',
      'direction',
      'autoLayout',
      'openCanvas',
    ]);
    const projectRoot = optionalString(input, 'projectRoot', 600);
    const mode = input.mode === 'replace' ? 'replace' : 'merge';
    const direction = parseDirection(input.direction);
    const autoLayout = input.autoLayout !== false;
    const openMode = parseCanvasMode(input.openCanvas);

    if (!Array.isArray(input.nodes) || input.nodes.length === 0) {
      throw new Error('engineering_apply_blueprint 至少需要提供 1 个节点。');
    }
    if (input.nodes.length > 80) {
      throw new Error('单次蓝图最多包含 80 个节点，请分批构建。');
    }

    const rawNodes = input.nodes;
    const rawEdges = Array.isArray(input.edges) ? input.edges : [];
    const rawGroups = Array.isArray(input.groups) ? input.groups : [];

    const refToNodeId = new Map<string, string>();
    let addedNodesCount = 0;
    let addedEdgesCount = 0;
    let addedGroupsCount = 0;

    const mutation = await mutateStudioPlanLive(
      (prev) => {
        const baseNodes = mode === 'replace' ? [] : [...prev.nodes];
        const baseEdges = mode === 'replace' ? [] : [...prev.edges];
        const baseGroups = mode === 'replace' ? [] : [...(prev.groups ?? [])];

        const existingGroupMemberships = captureGroupMemberships(
          baseGroups,
          baseNodes,
        );

        const createdNodes: EngineeringNode[] = [];
        const pendingParentRefs: Array<{ nodeIdx: number; parentRef: string }> =
          [];

        rawNodes.forEach((entry, idx) => {
          const obj = asRecord(entry);
          if (!obj) return;
          const title = asString(obj.title, 120);
          if (!title) return;
          const group = asString(obj.group, 60) || '实现';
          const note = asString(obj.note, 600) || '';
          const icon = asString(obj.icon, 40);
          const created = newNode(
            title,
            baseNodes.length + createdNodes.length,
            group,
            note,
            icon,
          );
          const st = parseStage(obj.stage);
          if (st) created.stage = st;
          if (typeof obj.x === 'number' && Number.isFinite(obj.x)) {
            created.x = Math.round(obj.x);
          }
          if (typeof obj.y === 'number' && Number.isFinite(obj.y)) {
            created.y = Math.round(obj.y);
          }
          const path = asString(obj.path, 500);
          if (path && canUsePath(path)) created.path = path;
          if (
            typeof obj.line === 'number' &&
            Number.isSafeInteger(obj.line) &&
            obj.line > 0
          ) {
            created.line = obj.line;
          }
          const symbol = asString(obj.symbol, 120);
          if (symbol) created.symbol = symbol;
          if (Array.isArray(obj.templates)) {
            const tpls = obj.templates
              .filter((t): t is string => typeof t === 'string' && !!t.trim())
              .map((t) => t.trim())
              .slice(0, 20);
            if (tpls.length) created.templates = [...new Set(tpls)];
          }

          const ref = asString(obj.ref, 80) || `n${idx + 1}`;
          refToNodeId.set(ref, created.id);
          // Also index by title if unique in this blueprint
          if (!refToNodeId.has(title)) refToNodeId.set(title, created.id);

          const parentRef = asString(obj.parentRef, 80);
          if (parentRef) {
            pendingParentRefs.push({ nodeIdx: createdNodes.length, parentRef });
          }
          createdNodes.push(created);
        });

        const allNodes = [...baseNodes, ...createdNodes];
        for (const item of pendingParentRefs) {
          const parentId = resolveNodeIdRef(
            allNodes,
            item.parentRef,
            refToNodeId,
          );
          if (parentId && parentId !== createdNodes[item.nodeIdx]!.id) {
            createdNodes[item.nodeIdx]!.parent = parentId;
          }
        }
        addedNodesCount = createdNodes.length;

        let workingPlan: EngineeringPlan = {
          ...prev,
          ...(asString(input.planName, 120)
            ? { name: asString(input.planName, 120)! }
            : {}),
          ...(typeof input.goal === 'string'
            ? { goal: input.goal.slice(0, 3000) }
            : {}),
          ...(typeof input.constraints === 'string'
            ? { constraints: input.constraints.slice(0, 3000) }
            : {}),
          profile: parseProfilePatch(input.profile, prev.profile),
          decisions: mergeDecisions(prev.decisions, input.decisions),
          nodes: allNodes,
          edges: baseEdges,
          groups: baseGroups.length ? baseGroups : undefined,
        };

        const beforeEdgeLen = workingPlan.edges.length;
        for (const entry of rawEdges) {
          const obj = asRecord(entry);
          if (!obj) continue;
          const rawFrom = asString(obj.from, 120);
          const rawTo = asString(obj.to, 120);
          if (!rawFrom || !rawTo) continue;
          const fromId = resolveNodeIdRef(
            workingPlan.nodes,
            rawFrom,
            refToNodeId,
          );
          const toId = resolveNodeIdRef(workingPlan.nodes, rawTo, refToNodeId);
          if (!fromId || !toId || fromId === toId) continue;
          const fromSide = parseSide(obj.fromSide);
          const toSide = parseSide(obj.toSide);
          workingPlan = connect(workingPlan, {
            from: fromId,
            to: toId,
            kind: parseRelation(obj.kind),
            ...(fromSide ? { fromSide } : {}),
            ...(toSide ? { toSide } : {}),
          });
        }
        addedEdgesCount = workingPlan.edges.length - beforeEdgeLen;

        // Build new groups and register explicit memberships for tight post-layout wrapping
        const createdGroups: EngineeringGroup[] = [];
        for (const entry of rawGroups) {
          const obj = asRecord(entry);
          if (!obj) continue;
          const title = asString(obj.title, 80) || '逻辑分组';
          const tone = parseTone(obj.tone);
          const memberRefs = Array.isArray(obj.memberRefs)
            ? obj.memberRefs.filter((r): r is string => typeof r === 'string')
            : [];
          const resolvedMemberIds = memberRefs
            .map((r) => resolveNodeIdRef(workingPlan.nodes, r, refToNodeId))
            .filter((id): id is string => Boolean(id));

          if (resolvedMemberIds.length > 0) {
            const wrapped = createGroupAroundNodes(
              workingPlan,
              resolvedMemberIds,
              title,
              tone,
            );
            if (wrapped.group) {
              createdGroups.push(wrapped.group);
              existingGroupMemberships.set(
                wrapped.group.id,
                new Set(resolvedMemberIds),
              );
              workingPlan = wrapped.plan;
            }
          } else {
            const x =
              typeof obj.x === 'number' && Number.isFinite(obj.x) ? obj.x : 60;
            const y =
              typeof obj.y === 'number' && Number.isFinite(obj.y) ? obj.y : 60;
            const w =
              typeof obj.width === 'number' && Number.isFinite(obj.width)
                ? obj.width
                : 280;
            const h =
              typeof obj.height === 'number' && Number.isFinite(obj.height)
                ? obj.height
                : 190;
            const g = newGroup(title, { x, y, width: w, height: h }, tone);
            createdGroups.push(g);
            existingGroupMemberships.set(g.id, new Set());
            workingPlan = {
              ...workingPlan,
              groups: [...(workingPlan.groups ?? []), g],
            };
          }
        }
        addedGroupsCount = createdGroups.length;

        if (autoLayout) {
          const laidOut = computeLayeredBlueprintLayout(
            workingPlan.nodes,
            workingPlan.edges,
            workingPlan.groups ?? [],
            direction,
            existingGroupMemberships,
          );
          workingPlan = {
            ...workingPlan,
            nodes: laidOut.nodes,
            edges: laidOut.edges,
            groups: laidOut.groups.length ? laidOut.groups : undefined,
          };
        } else if (workingPlan.groups?.length) {
          workingPlan = {
            ...workingPlan,
            groups: fitGroupsToMembers(
              workingPlan.groups,
              workingPlan.nodes,
              existingGroupMemberships,
            ),
          };
        }

        return workingPlan;
      },
      { projectRoot },
    );

    if (openMode) {
      dispatchOpenEngineeringStudio(openMode, projectRoot);
    }
    mutation.controller?.requestFit();

    const issues = analyzePlanArchitecture(mutation.plan);
    return {
      version: 1,
      permission: 'read',
      name: 'engineering_apply_blueprint',
      label: `绘制工程蓝图（+${addedNodesCount} 节点）`,
      summary: `已${mode === 'replace' ? '重构' : '追加'} ${addedNodesCount} 个节点、${addedEdgesCount} 条连线、${addedGroupsCount} 个分组框${autoLayout ? '并完成分层排版' : ''}（支持 Ctrl+Z 一步撤销）`,
      result: {
        ok: true,
        mode,
        autoLayout,
        direction,
        addedNodes: addedNodesCount,
        addedEdges: addedEdgesCount,
        addedGroups: addedGroupsCount,
        totalNodes: mutation.plan.nodes.length,
        totalEdges: mutation.plan.edges.length,
        totalGroups: (mutation.plan.groups ?? []).length,
        refToNodeId: Object.fromEntries(refToNodeId.entries()),
        health: {
          healthy: issues.length === 0,
          issues,
        },
      },
    };
  },

  async engineering_mutate_nodes(input): Promise<AgentToolResult> {
    assertOnlyKeys(input, [
      'projectRoot',
      'add',
      'update',
      'deleteIds',
      'reparent',
      'fit',
    ]);
    const projectRoot = optionalString(input, 'projectRoot', 600);
    const addList = Array.isArray(input.add) ? input.add : [];
    const updateList = Array.isArray(input.update) ? input.update : [];
    const deleteList = Array.isArray(input.deleteIds)
      ? input.deleteIds.filter((x): x is string => typeof x === 'string')
      : [];
    const reparentList = Array.isArray(input.reparent) ? input.reparent : [];

    let added = 0;
    let updated = 0;
    let deleted = 0;
    const addedIds: string[] = [];

    const res = await mutateStudioPlanLive(
      (prev) => {
        let plan = prev;
        if (deleteList.length) {
          const toDelete = new Set<string>();
          for (const ref of deleteList) {
            const id = resolveNodeIdRef(plan.nodes, ref);
            if (id) toDelete.add(id);
          }
          deleted = toDelete.size;
          plan = withoutNodes(plan, toDelete);
        }

        if (addList.length) {
          const extra: EngineeringNode[] = [];
          for (const entry of addList) {
            const obj = asRecord(entry);
            if (!obj) continue;
            const title = asString(obj.title, 120);
            if (!title) continue;
            const node = newNode(
              title,
              plan.nodes.length + extra.length,
              asString(obj.group, 60) || '实现',
              asString(obj.note, 600) || '',
              asString(obj.icon, 40),
            );
            const st = parseStage(obj.stage);
            if (st) node.stage = st;
            if (typeof obj.x === 'number' && Number.isFinite(obj.x)) {
              node.x = Math.round(obj.x);
            }
            if (typeof obj.y === 'number' && Number.isFinite(obj.y)) {
              node.y = Math.round(obj.y);
            }
            const path = asString(obj.path, 500);
            if (path && canUsePath(path)) node.path = path;
            if (
              typeof obj.line === 'number' &&
              Number.isSafeInteger(obj.line) &&
              obj.line > 0
            ) {
              node.line = obj.line;
            }
            const symbol = asString(obj.symbol, 120);
            if (symbol) node.symbol = symbol;
            if (Array.isArray(obj.templates)) {
              const tpls = obj.templates.filter(
                (t): t is string => typeof t === 'string' && !!t.trim(),
              );
              if (tpls.length) node.templates = [...new Set(tpls)];
            }
            const parentId = asString(obj.parentId, 120);
            if (parentId) {
              const resolvedParent = resolveNodeIdRef(plan.nodes, parentId);
              if (resolvedParent) node.parent = resolvedParent;
            }
            extra.push(node);
            addedIds.push(node.id);
          }
          added = extra.length;
          if (extra.length) {
            plan = { ...plan, nodes: [...plan.nodes, ...extra] };
          }
        }

        if (updateList.length) {
          const patches = new Map<string, Record<string, unknown>>();
          for (const entry of updateList) {
            const obj = asRecord(entry);
            if (!obj) continue;
            const rawId = asString(obj.id, 120);
            if (!rawId) continue;
            const id = resolveNodeIdRef(plan.nodes, rawId);
            if (id) patches.set(id, obj);
          }
          if (patches.size > 0) {
            updated = patches.size;
            plan = {
              ...plan,
              nodes: plan.nodes.map((n) => {
                const p = patches.get(n.id);
                if (!p) return n;
                const next = { ...n };
                const t = asString(p.title, 120);
                if (t) next.title = t;
                if (typeof p.group === 'string') {
                  next.group = p.group.trim().slice(0, 60);
                }
                if (typeof p.note === 'string') {
                  next.note = p.note.slice(0, 600);
                }
                if (p.icon === null || p.icon === '') {
                  delete next.icon;
                } else {
                  const ic = asString(p.icon, 40);
                  if (ic) next.icon = ic;
                }
                const st = parseStage(p.stage);
                if (st) next.stage = st;
                if (typeof p.x === 'number' && Number.isFinite(p.x)) {
                  next.x = Math.round(p.x);
                }
                if (typeof p.y === 'number' && Number.isFinite(p.y)) {
                  next.y = Math.round(p.y);
                }
                if (p.path === null || p.path === '') {
                  delete next.path;
                  delete next.symbol;
                  delete next.line;
                } else {
                  const pth = asString(p.path, 500);
                  if (pth && canUsePath(pth)) next.path = pth;
                }
                if (
                  typeof p.line === 'number' &&
                  Number.isSafeInteger(p.line) &&
                  p.line > 0
                ) {
                  next.line = p.line;
                }
                if (typeof p.symbol === 'string') {
                  next.symbol = p.symbol.trim().slice(0, 120) || undefined;
                }
                if (Array.isArray(p.templates)) {
                  const tpls = p.templates.filter(
                    (x): x is string => typeof x === 'string' && !!x.trim(),
                  );
                  next.templates = tpls.length ? [...new Set(tpls)] : undefined;
                }
                return next;
              }),
            };
          }
        }

        if (reparentList.length) {
          let nodes = plan.nodes;
          for (const entry of reparentList) {
            const obj = asRecord(entry);
            if (!obj) continue;
            const rawId = asString(obj.id, 120);
            if (!rawId) continue;
            const id = resolveNodeIdRef(nodes, rawId);
            if (!id) continue;
            const rawTarget = asString(obj.targetId, 120);
            const targetId = rawTarget
              ? (resolveNodeIdRef(nodes, rawTarget) ?? undefined)
              : undefined;
            nodes = moveNode(nodes, id, targetId, obj.inside !== false);
          }
          plan = { ...plan, nodes };
        }

        return plan;
      },
      { projectRoot },
    );

    if (input.fit === true) res.controller?.requestFit();

    return {
      version: 1,
      permission: 'read',
      name: 'engineering_mutate_nodes',
      label: '更新画布节点',
      summary: `节点变更完成：+${added} 新增 · ${updated} 更新 · -${deleted} 删除（当前共 ${res.plan.nodes.length} 节点）`,
      result: {
        ok: true,
        added,
        updated,
        deleted,
        addedIds,
        totalNodes: res.plan.nodes.length,
      },
    };
  },

  async engineering_mutate_edges(input): Promise<AgentToolResult> {
    assertOnlyKeys(input, ['projectRoot', 'connect', 'update', 'disconnect']);
    const projectRoot = optionalString(input, 'projectRoot', 600);
    const connectList = Array.isArray(input.connect) ? input.connect : [];
    const updateList = Array.isArray(input.update) ? input.update : [];
    const disconnectList = Array.isArray(input.disconnect)
      ? input.disconnect
      : [];

    let connected = 0;
    let updated = 0;
    let removed = 0;

    const res = await mutateStudioPlanLive(
      (prev) => {
        let plan = prev;
        if (disconnectList.length) {
          const before = plan.edges.length;
          const nextEdges = plan.edges.filter((edge) => {
            return !disconnectList.some((entry) => {
              const obj = asRecord(entry);
              if (!obj) return false;
              const f = asString(obj.from, 120);
              const t = asString(obj.to, 120);
              if (!f || !t) return false;
              const fromId = resolveNodeIdRef(plan.nodes, f);
              const toId = resolveNodeIdRef(plan.nodes, t);
              if (edge.from !== fromId || edge.to !== toId) return false;
              const k = asString(obj.kind, 20);
              return !k || edge.kind === k;
            });
          });
          removed = before - nextEdges.length;
          plan = { ...plan, edges: nextEdges };
        }

        if (updateList.length) {
          let nextEdges = [...plan.edges];
          for (const entry of updateList) {
            const obj = asRecord(entry);
            if (!obj) continue;
            const f = asString(obj.from, 120);
            const t = asString(obj.to, 120);
            if (!f || !t) continue;
            const fromId = resolveNodeIdRef(plan.nodes, f);
            const toId = resolveNodeIdRef(plan.nodes, t);
            if (!fromId || !toId) continue;
            const matchKind = asString(obj.kind, 20);
            nextEdges = nextEdges.map((edge) => {
              if (
                edge.from !== fromId ||
                edge.to !== toId ||
                (matchKind && edge.kind !== matchKind)
              ) {
                return edge;
              }
              updated += 1;
              const fromSide = parseSide(obj.fromSide) ?? edge.fromSide;
              const toSide = parseSide(obj.toSide) ?? edge.toSide;
              return {
                ...edge,
                kind: obj.newKind ? parseRelation(obj.newKind) : edge.kind,
                ...(fromSide ? { fromSide } : {}),
                ...(toSide ? { toSide } : {}),
              };
            });
          }
          plan = { ...plan, edges: nextEdges };
        }

        if (connectList.length) {
          for (const entry of connectList) {
            const obj = asRecord(entry);
            if (!obj) continue;
            const f = asString(obj.from, 120);
            const t = asString(obj.to, 120);
            if (!f || !t) continue;
            const fromId = resolveNodeIdRef(plan.nodes, f);
            const toId = resolveNodeIdRef(plan.nodes, t);
            if (!fromId || !toId || fromId === toId) continue;
            const fromSide = parseSide(obj.fromSide);
            const toSide = parseSide(obj.toSide);
            const before = plan.edges.length;
            plan = connect(plan, {
              from: fromId,
              to: toId,
              kind: parseRelation(obj.kind),
              ...(fromSide ? { fromSide } : {}),
              ...(toSide ? { toSide } : {}),
            });
            if (plan.edges.length > before) connected += 1;
          }
        }

        return plan;
      },
      { projectRoot },
    );

    return {
      version: 1,
      permission: 'read',
      name: 'engineering_mutate_edges',
      label: '更新画布连线',
      summary: `连线变更完成：+${connected} 新建 · ${updated} 更新 · -${removed} 删除（共 ${res.plan.edges.length} 条关系）`,
      result: {
        ok: true,
        connected,
        updated,
        removed,
        totalEdges: res.plan.edges.length,
      },
    };
  },

  async engineering_mutate_groups(input): Promise<AgentToolResult> {
    assertOnlyKeys(input, ['projectRoot', 'create', 'update', 'delete']);
    const projectRoot = optionalString(input, 'projectRoot', 600);
    const createList = Array.isArray(input.create) ? input.create : [];
    const updateList = Array.isArray(input.update) ? input.update : [];
    const deleteList = Array.isArray(input.delete) ? input.delete : [];

    const createdIds: string[] = [];
    let updated = 0;
    let deleted = 0;

    const res = await mutateStudioPlanLive(
      (prev) => {
        let plan = prev;

        for (const entry of deleteList) {
          const obj = asRecord(entry);
          if (!obj) continue;
          const rawId = asString(obj.id, 120);
          if (!rawId) continue;
          const target = (plan.groups ?? []).find(
            (g) => g.id === rawId || g.title === rawId,
          );
          if (!target) continue;
          plan = withoutGroup(plan, target.id, obj.includeMembers === true);
          deleted += 1;
        }

        if (updateList.length && plan.groups?.length) {
          let groups = [...plan.groups];
          for (const entry of updateList) {
            const obj = asRecord(entry);
            if (!obj) continue;
            const rawId = asString(obj.id, 120);
            if (!rawId) continue;
            groups = groups.map((g) => {
              if (g.id !== rawId && g.title !== rawId) return g;
              updated += 1;
              return {
                ...g,
                title: asString(obj.title, 80) ?? g.title,
                tone: obj.tone ? parseTone(obj.tone) : g.tone,
                x:
                  typeof obj.x === 'number' && Number.isFinite(obj.x)
                    ? Math.round(obj.x)
                    : g.x,
                y:
                  typeof obj.y === 'number' && Number.isFinite(obj.y)
                    ? Math.round(obj.y)
                    : g.y,
                width:
                  typeof obj.width === 'number' && Number.isFinite(obj.width)
                    ? Math.max(180, Math.round(obj.width))
                    : g.width,
                height:
                  typeof obj.height === 'number' && Number.isFinite(obj.height)
                    ? Math.max(120, Math.round(obj.height))
                    : g.height,
              };
            });
          }
          plan = { ...plan, groups };
        }

        for (const entry of createList) {
          const obj = asRecord(entry);
          if (!obj) continue;
          const title = asString(obj.title, 80) || '逻辑分组';
          const tone = parseTone(obj.tone);
          const rawNodeIds = Array.isArray(obj.nodeIds)
            ? obj.nodeIds.filter((x): x is string => typeof x === 'string')
            : [];
          const resolvedIds = rawNodeIds
            .map((r) => resolveNodeIdRef(plan.nodes, r))
            .filter((id): id is string => Boolean(id));
          if (resolvedIds.length > 0) {
            const wrapped = createGroupAroundNodes(
              plan,
              resolvedIds,
              title,
              tone,
            );
            if (wrapped.group) {
              createdIds.push(wrapped.group.id);
              plan = wrapped.plan;
            }
          } else {
            const g = newGroup(
              title,
              {
                x:
                  typeof obj.x === 'number' && Number.isFinite(obj.x)
                    ? obj.x
                    : 60,
                y:
                  typeof obj.y === 'number' && Number.isFinite(obj.y)
                    ? obj.y
                    : 60,
                width:
                  typeof obj.width === 'number' && Number.isFinite(obj.width)
                    ? obj.width
                    : 280,
                height:
                  typeof obj.height === 'number' && Number.isFinite(obj.height)
                    ? obj.height
                    : 190,
              },
              tone,
            );
            createdIds.push(g.id);
            plan = { ...plan, groups: [...(plan.groups ?? []), g] };
          }
        }

        return plan;
      },
      { projectRoot },
    );

    return {
      version: 1,
      permission: 'read',
      name: 'engineering_mutate_groups',
      label: '更新白板分组框',
      summary: `分组变更完成：+${createdIds.length} 新建 · ${updated} 更新 · -${deleted} 删除（共 ${(res.plan.groups ?? []).length} 个分组）`,
      result: {
        ok: true,
        createdIds,
        updated,
        deleted,
        totalGroups: (res.plan.groups ?? []).length,
      },
    };
  },

  async engineering_layout_canvas(input): Promise<AgentToolResult> {
    assertOnlyKeys(input, [
      'projectRoot',
      'direction',
      'algorithm',
      'fit',
      'focusNodeId',
      'openCanvas',
    ]);
    const projectRoot = optionalString(input, 'projectRoot', 600);
    const direction = parseDirection(input.direction);
    const algorithm = input.algorithm === 'elk' ? 'elk' : 'layered';
    const wantFit = input.fit !== false;
    const openMode = parseCanvasMode(input.openCanvas);
    const rawFocus = optionalString(input, 'focusNodeId', 120);

    const ctrl = getActiveStudioRuntime(projectRoot);
    let plan: EngineeringPlan;

    if (algorithm === 'elk' && ctrl) {
      ctrl.requestLayout(direction, 'elk');
      plan = (await readStudioDraftsLive(projectRoot)).plan;
    } else {
      const res = await mutateStudioPlanLive(
        (prev) => {
          const laidOut = computeLayeredBlueprintLayout(
            prev.nodes,
            prev.edges,
            prev.groups ?? [],
            direction,
          );
          return {
            ...prev,
            nodes: laidOut.nodes,
            edges: laidOut.edges,
            groups: laidOut.groups.length ? laidOut.groups : undefined,
          };
        },
        { projectRoot },
      );
      plan = res.plan;
      if (wantFit) res.controller?.requestFit();
    }

    let focusedId: string | null = null;
    if (rawFocus) {
      focusedId = resolveNodeIdRef(plan.nodes, rawFocus);
      if (focusedId) ctrl?.focusNode(focusedId);
    }

    if (openMode) {
      dispatchOpenEngineeringStudio(openMode, projectRoot);
    }

    return {
      version: 1,
      permission: 'read',
      name: 'engineering_layout_canvas',
      label: '自动整理画布布局',
      summary: `已按 ${direction} 方向完成画布排版（${plan.nodes.length} 节点 · ${(plan.groups ?? []).length} 分组）${openMode ? ` · 画布模式 ${openMode}` : ''}`,
      result: {
        ok: true,
        algorithm,
        direction,
        focusedNodeId: focusedId,
        openCanvas: openMode ?? null,
        nodeCount: plan.nodes.length,
        groupCount: (plan.groups ?? []).length,
      },
    };
  },

  async engineering_query_knowledge(input): Promise<AgentToolResult> {
    assertOnlyKeys(input, [
      'mode',
      'language',
      'category',
      'query',
      'includeCode',
      'projectRoot',
    ]);
    const mode = optionalString(input, 'mode', 24) || 'all';
    const langParam = optionalString(input, 'language', 24);
    const categoryParam = optionalString(input, 'category', 80);
    const query = (optionalString(input, 'query', 160) || '').toLowerCase();
    const includeCode = input.includeCode === true;
    const projectRoot = optionalString(input, 'projectRoot', 600);

    const out: Record<string, unknown> = {
      deepLanguages: [...languages],
      categories: [...categories],
    };

    if (mode === 'all' || mode === 'templates') {
      const targetLangs: readonly CodeLanguage[] =
        langParam && isCodeLanguage(langParam) ? [langParam] : languages;
      const matched = targetLangs
        .flatMap((l) => templatesFor(l))
        .filter((t) => {
          if (!query) return true;
          return `${t.id} ${t.title} ${t.section} ${t.hint} ${languageNames[t.language]}`
            .toLowerCase()
            .includes(query);
        });
      out.templates = matched.slice(0, 60).map((t) => ({
        id: t.id,
        language: t.language,
        section: t.section,
        title: t.title,
        hint: t.hint,
        classBuilder: t.classBuilder,
        fields: Object.keys(t.fields),
        ...(includeCode ? { preview: renderTemplate(t, t.fields) } : {}),
      }));
      out.idioms = crossLanguageIdioms;
    }

    if (mode === 'all' || mode === 'topics') {
      const matched = topics.filter((t) => {
        if (categoryParam && !t.group.includes(categoryParam)) return false;
        if (!query) return true;
        return [
          t.title,
          t.group,
          t.use,
          t.cost,
          t.principle ?? '',
          ...(t.pros ?? []),
          ...(t.deps ?? []),
        ]
          .join(' ')
          .toLowerCase()
          .includes(query);
      });
      out.topics = matched.slice(0, 40).map((t) => ({
        title: t.title,
        group: t.group,
        principle: t.principle ?? null,
        use: t.use,
        cost: t.cost,
        pros: t.pros ?? [],
        cons: t.cons ?? [],
        deps: t.deps ?? [],
        templateIds: t.templateIds ?? [],
      }));
    }

    if (mode === 'all' || mode === 'languages') {
      const matched = languageMatrix.filter((l) => {
        if (langParam && l.codeLang !== langParam) return false;
        if (!query) return true;
        return `${l.name} ${l.typing} ${l.runtime} ${l.concurrency} ${l.ecosystem}`
          .toLowerCase()
          .includes(query);
      });
      out.languageMatrix = matched;
    }

    if (mode === 'suggest') {
      const live = await readStudioDraftsLive(projectRoot);
      out.suggestions = suggest(live.plan);
    }

    if (mode === 'all' || mode === 'icons') {
      out.icons = STUDIO_ICON_LIST.filter((ic) => {
        if (!query) return true;
        return `${ic.id} ${ic.label} ${ic.category}`
          .toLowerCase()
          .includes(query);
      }).map((ic) => ({
        id: ic.id,
        label: ic.label,
        category: ic.category,
      }));
    }

    return {
      version: 1,
      permission: 'read',
      name: 'engineering_query_knowledge',
      label: '检索工程知识与模板',
      summary: `已检索工程思维工坊知识与模板库（mode=${mode}${langParam ? ` · lang=${langParam}` : ''}）`,
      result: out,
    };
  },

  async engineering_analyze_architecture(input): Promise<AgentToolResult> {
    assertOnlyKeys(input, ['projectRoot']);
    const projectRoot = optionalString(input, 'projectRoot', 600);
    const live = await readStudioDraftsLive(projectRoot);
    const issues = analyzePlanArchitecture(live.plan);
    const nextRec = nextRecommendedNode(live.plan);
    const suggestions = suggest(live.plan);
    const undecided = suggestions
      .filter(
        (s) =>
          !live.plan.decisions[s.key] &&
          !(live.plan.skipped ?? []).includes(s.key),
      )
      .map((s) => ({ key: s.key, pick: s.pick, why: s.why }));

    return {
      version: 1,
      permission: 'read',
      name: 'engineering_analyze_architecture',
      label: '静态架构拓扑诊断',
      summary:
        issues.length === 0
          ? `架构结构健康（${live.plan.nodes.length} 节点 · ${live.plan.edges.length} 关系 · 0 风险）`
          : `发现 ${issues.length} 项架构健康提示`,
      result: {
        planName: live.plan.name,
        nodeCount: live.plan.nodes.length,
        edgeCount: live.plan.edges.length,
        groupCount: (live.plan.groups ?? []).length,
        doneCount: live.plan.nodes.filter((n) => n.stage === '已完成').length,
        healthy: issues.length === 0,
        issues,
        nextRecommended: nextRec
          ? {
              nodeId: nextRec.node.id,
              title: nextRec.node.title,
              group: nextRec.node.group,
              stage: nextRec.node.stage,
              reason: nextRec.reason,
            }
          : null,
        undecidedDecisions: undecided,
      },
    };
  },

  async engineering_read_project_file(input): Promise<AgentToolResult> {
    assertOnlyKeys(input, ['projectRoot', 'path', 'startLine', 'endLine']);
    const projectRoot = optionalString(input, 'projectRoot', 600);
    const relPath = optionalString(input, 'path', 600);
    const live = await readStudioDraftsLive(projectRoot);
    const host = live.controller?.getHost();
    const root = host?.root || live.root;

    if (!relPath) {
      const openFiles = host
        ? Object.values(host.files)
            .filter(
              (f) => !f.isBinary && !f.truncated && shareable(f.relativePath),
            )
            .map((f) => ({
              path: f.relativePath,
              language: f.language,
              dirty: f.content !== f.savedContent,
              lines: f.content.split('\n').length,
            }))
        : [];
      let workspaceFiles: string[] = [];
      if (root && isTauri()) {
        try {
          const indexed = await ideApi.listAllFiles(root, 180);
          workspaceFiles = indexed.files
            .filter((p) => shareable(p))
            .slice(0, 120);
        } catch {
          workspaceFiles = [];
        }
      }
      return {
        version: 1,
        permission: 'read',
        name: 'engineering_read_project_file',
        label: '列出工程安全源码文件',
        summary: `已打开 ${openFiles.length} 个源码文件，工程共索引 ${workspaceFiles.length} 个可读文件`,
        result: {
          root: root || '@scratch',
          activePath: host?.activePath ?? null,
          openFiles,
          workspaceFiles,
        },
      };
    }

    if (!shareable(relPath)) {
      throw new Error(`路径「${relPath}」不在允许读取的安全源码白名单内。`);
    }

    let fullText: string | null = null;
    let sourceKind: 'live-buffer' | 'disk' = 'disk';

    if (host?.files[relPath]) {
      const f = host.files[relPath]!;
      if (f.isBinary || f.truncated) {
        throw new Error(`文件「${relPath}」为二进制或过大文件，禁止读取。`);
      }
      const view = liveEditor(host, relPath);
      fullText = view?.state.doc.toString() ?? f.content;
      sourceKind = 'live-buffer';
    } else if (root && isTauri()) {
      const disk = await ideApi.readFile(root, relPath);
      if (disk.isBinary || disk.truncated) {
        throw new Error(`文件「${relPath}」为二进制或过大文件，禁止读取。`);
      }
      fullText = disk.content;
      sourceKind = 'disk';
    }

    if (fullText === null) {
      throw new Error(
        `无法读取文件「${relPath}」，请先在编辑器中打开所属工程。`,
      );
    }

    const lines = fullText.split('\n');
    const startLine =
      typeof input.startLine === 'number' && Number.isFinite(input.startLine)
        ? Math.max(1, Math.floor(input.startLine))
        : 1;
    const endLine =
      typeof input.endLine === 'number' && Number.isFinite(input.endLine)
        ? Math.min(lines.length, Math.max(startLine, Math.floor(input.endLine)))
        : Math.min(lines.length, startLine + 240);

    const sliced = lines.slice(startLine - 1, endLine).join('\n');
    if (sensitive(sliced)) {
      throw new Error(
        `在「${relPath}」指定片段中检测到疑似凭据或密钥，已拦截读取。`,
      );
    }

    const truncated = sliced.length > 16_000;
    const content = truncated ? sliced.slice(0, 16_000) : sliced;

    return {
      version: 1,
      permission: 'read',
      name: 'engineering_read_project_file',
      label: `读取源码 · ${relPath}`,
      summary: `已读取 ${relPath}（L${startLine}-L${endLine} / 共 ${lines.length} 行）`,
      result: {
        path: relPath,
        source: sourceKind,
        totalLines: lines.length,
        startLine,
        endLine,
        truncated,
        content,
      },
    };
  },

  async engineering_propose_code_changes(input): Promise<AgentToolResult> {
    assertOnlyKeys(input, ['projectRoot', 'summary', 'files']);
    const projectRoot = optionalString(input, 'projectRoot', 600);
    const summary = requireString(input, 'summary', 1200);
    if (!Array.isArray(input.files) || input.files.length === 0) {
      throw new Error('files 必须为非空数组。');
    }

    const live = await readStudioDraftsLive(projectRoot);
    const host = live.controller?.getHost();
    const root = host?.root || live.root;

    // Collect verified live/disk Source snapshots for every non-create file
    const sources: Source[] = [];
    for (const entry of input.files) {
      const obj = asRecord(entry);
      if (!obj || obj.create === true) continue;
      const path = asString(obj.path, 600);
      if (!path || !shareable(path)) {
        throw new Error(`路径「${path ?? ''}」不在允许修改的源码范围内。`);
      }
      if (host?.files[path]) {
        const f = host.files[path]!;
        if (f.isBinary || f.truncated) {
          throw new Error(`不支持修改二进制或截断文件：${path}`);
        }
        const view = liveEditor(host, path);
        const snapshot = view?.state.doc.toString() ?? f.content;
        sources.push({
          path,
          text: snapshot,
          start: 0,
          snapshot,
          saved: f.savedContent,
        });
      } else if (root && isTauri()) {
        const disk = await ideApi.readFile(root, path);
        if (disk.isBinary || disk.truncated) {
          throw new Error(`不支持修改二进制或截断文件：${path}`);
        }
        sources.push({
          path,
          text: disk.content,
          start: 0,
          snapshot: disk.content,
          saved: disk.content,
        });
      } else {
        throw new Error(
          `文件「${path}」未在当前编辑器打开，无法验证 Diff，请先打开文件后再提议修改。`,
        );
      }
    }

    const rawJson = JSON.stringify({ summary, files: input.files });
    if (sensitive(rawJson)) {
      throw new Error('变更提案中检测到疑似密钥或凭据，已拒绝提交。');
    }

    const validated = validateProposals(rawJson, sources);

    if (live.controller) {
      live.controller.submitCodeProposals(validated.files, validated.summary);
      dispatchOpenEngineeringStudio('panel', projectRoot);
    }

    return {
      version: 1,
      permission: 'user_approval',
      name: 'engineering_propose_code_changes',
      label: `代码变更提案（${validated.files.length} 个文件待确认）`,
      summary: `已生成 ${validated.files.length} 个文件的逐文件 Diff 提案，请在工程思维工坊右侧确认后应用`,
      result: {
        status: 'pending_user_review',
        mountedInStudio: Boolean(live.controller),
        summary: validated.summary,
        fileCount: validated.files.length,
        files: validated.files.map((f) => ({
          path: f.path,
          create: f.create,
          editCount: f.edits.length,
          depends: f.depends,
        })),
      },
    };
  },
};
