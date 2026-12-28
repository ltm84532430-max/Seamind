import { focusedWorkspaceState } from '../workspace-focus';
import {
  getLogicChainVaultSnapshot,
  normalizeLogicDocPath,
  validateLogicEdge,
} from '../../knowledge/logic-chain-store';
import { literatureApi } from '../../literature/literature-api';
import {
  buildPublishFolderTree,
  computeFallbackPublishTargetPath,
  countPendingPublishItems,
  flattenPublishFolderTree,
  loadPublishStore,
  normalizePublishFolderPath,
} from '../../publish/publish-model';
import { taskApi } from '../../tasks/task-api';
import type { TaskStatus } from '../../tasks/types';
import {
  loadRecentIdeProjects,
  readStoredIdeEditorMode,
} from '../../terminal/ide/ide-model';
import {
  formatTestDuration,
  loadIdeTestRecords,
} from '../../terminal/ide/ide-testing-model';
import type {
  AgentCapabilities,
  AgentToolResult,
  ToolHandler,
} from '../tool-api';
import type {
  AgentToolDescriptor,
  KnowledgeDocumentEditProposal,
  LogicChainUpdateAction,
  LogicChainUpdateProposal,
  PublishManifestUpdateAction,
  PublishManifestUpdateProposal,
  TaskUpdateAction,
  TaskUpdateProposal,
} from '../types';
import {
  applyMarkdownSectionPatch,
  parseMarkdownOutline,
  type MarkdownSectionPatchOperation,
} from './markdown-section-patch';
import {
  assertOnlyKeys,
  optionalString,
  requireInteger,
  requireString,
  requireText,
  schema,
} from './parse';

const MAX_SECTION_PATCH_CHARS = 120_000;

export const WORKSPACE_TOOL_NAMES = [
  'seamind_get_workspace_state',
  'library_list_categories',
  'library_list_documents',
  'knowledge_get_document_outline',
  'knowledge_propose_section_patch',
  'knowledge_propose_create_document',
  'logic_chain_list',
  'logic_chain_get',
  'logic_chain_propose_update',
  'publish_list_projects',
  'publish_get_project',
  'publish_propose_manifest_update',
  'ide_read_current_file',
  'ide_get_workspace_state',
  'ide_get_test_records',
  'tasks_list',
  'tasks_propose_update',
  'literature_get_paper',
] as const;

export const workspaceToolCatalog: AgentToolDescriptor[] = [
  {
    version: 1,
    name: 'seamind_get_workspace_state',
    description:
      '只读获取可见分屏、实际焦点 targetWorkspace、子页面和选中对象摘要。用户说“当前、这里、这个”时优先核对，activeWorkspace 仅代表主栏。',
    permission: 'read',
    inputSchema: schema({}),
  },
  {
    version: 1,
    name: 'library_list_categories',
    description:
      '只读列出本地知识库的全部目录分类及每个目录下的文档数/导图数，支持按 prefix 筛选子树，适合先浏览知识库结构再按目录读取或新建文档。',
    permission: 'read',
    inputSchema: schema({
      prefix: {
        type: 'string',
        maxLength: 200,
        description:
          '可选：按分类前缀过滤（如「数学MATH」或「python技术积累」）。',
      },
    }),
  },
  {
    version: 1,
    name: 'library_list_documents',
    description:
      '只读按分类、类型（doc / mindmap / all）与标签分页列举本地知识库文档，按最近更新时间倒序返回标题、分类、相对路径、标签与更新时间。',
    permission: 'read',
    inputSchema: schema({
      category: {
        type: 'string',
        maxLength: 200,
        description: '可选：按分类路径过滤（匹配该分类及其子分类）。',
      },
      kind: {
        type: 'string',
        enum: ['all', 'doc', 'mindmap'],
        description: '可选：文档类型过滤，默认 all。',
      },
      tag: {
        type: 'string',
        maxLength: 80,
        description: '可选：按标签名过滤。',
      },
      limit: {
        type: 'integer',
        minimum: 1,
        maximum: 80,
        description: '可选：每页返回条数，默认 30，最大 80。',
      },
      offset: {
        type: 'integer',
        minimum: 0,
        description: '可选：分页偏移量，默认 0。',
      },
    }),
  },
  {
    version: 1,
    name: 'knowledge_get_document_outline',
    description:
      '只读提取当前打开的知识库文档（或指定 relativePath 文档）的标题大纲、每个章节的精确起止行号（startLine..endLine）、字符数、字数与本地图片数。用于按章节精准定位，避免一次性拉取超长全文。',
    permission: 'read',
    inputSchema: schema({
      relativePath: {
        type: 'string',
        maxLength: 1000,
        description:
          '可选：指定知识库相对路径；省略则读取当前打开的知识库文档。',
      },
    }),
  },
  {
    version: 1,
    name: 'knowledge_propose_section_patch',
    description:
      '对当前打开的知识库 Markdown 文档提出章节级/行号级精准补丁提案（replace_section 替换某章节、insert_after_heading 在标题下或章节末尾插入、insert_before_heading 在标题前插入、replace_lines 替换指定行范围），不改动无关段落。请先调用 knowledge_get_document_outline 获取准确标题或行号；提交后在 Seamind 弹窗确认才会写入。',
    permission: 'user_approval',
    inputSchema: schema(
      {
        operation: {
          type: 'string',
          enum: [
            'replace_section',
            'insert_after_heading',
            'insert_before_heading',
            'replace_lines',
          ],
          description: '精准补丁方式。',
        },
        headingQuery: {
          type: 'string',
          maxLength: 180,
          description: '按标题文本匹配目标章节（支持精确或子串匹配）。',
        },
        headingIndex: {
          type: 'integer',
          minimum: 0,
          description:
            '可选：按 knowledge_get_document_outline 返回的标题 index 精确指定。',
        },
        startLine: {
          type: 'integer',
          minimum: 1,
          description: 'operation=replace_lines 时的 1-based 起始行号。',
        },
        endLine: {
          type: 'integer',
          minimum: 1,
          description: 'operation=replace_lines 时的 1-based 结束行号（含）。',
        },
        atSectionEnd: {
          type: 'boolean',
          description:
            'operation=insert_after_heading 时为 true 表示插在该章节末尾，false 表示紧跟标题下方。',
        },
        content: {
          type: 'string',
          minLength: 1,
          maxLength: MAX_SECTION_PATCH_CHARS,
          description: '要写入或插入的 Markdown 片段。',
        },
        rationale: {
          type: 'string',
          minLength: 1,
          maxLength: 500,
          description: '本次章节修改的简明说明。',
        },
      },
      ['operation', 'content', 'rationale'],
    ),
  },
  {
    version: 1,
    name: 'knowledge_propose_create_document',
    description:
      '提议在本地知识库的指定分类目录（支持多级路径如「python技术积累/基础语法」）中新建一篇独立 Markdown 文档，用户在 Seamind 确认后创建并打开。',
    permission: 'user_approval',
    inputSchema: schema(
      {
        category: {
          type: 'string',
          minLength: 1,
          maxLength: 200,
          description:
            '目标分类目录路径（例如「python技术积累」或「数学MATH/线性代数」）。',
        },
        title: {
          type: 'string',
          minLength: 1,
          maxLength: 180,
          description: '新文档标题（不含 .md 后缀亦可）。',
        },
        content: {
          type: 'string',
          minLength: 1,
          maxLength: MAX_SECTION_PATCH_CHARS,
          description: '新文档的完整 Markdown 正文。',
        },
        rationale: {
          type: 'string',
          minLength: 1,
          maxLength: 500,
          description: '新建该笔记的目的说明。',
        },
      },
      ['category', 'title', 'content', 'rationale'],
    ),
  },
  {
    version: 1,
    name: 'logic_chain_list',
    description:
      '只读列出当前知识库「文档逻辑导图」中的全部传导链与文件夹分组，返回每条传导链的 ID、标题、方向、节点数、连线数、是否置顶与当前激活状态。',
    permission: 'read',
    inputSchema: schema({}),
  },
  {
    version: 1,
    name: 'logic_chain_get',
    description:
      '只读获取指定文档逻辑传导链（省略 chainId 则取当前激活链）的完整节点列表（doc 文档卡 / concept 结论卡）与有向推导连线（derives / requires / generalizes / applies / contrast）。',
    permission: 'read',
    inputSchema: schema({
      chainId: {
        type: 'string',
        maxLength: 120,
        description: '可选：目标传导链 ID；省略则返回当前激活传导链。',
      },
    }),
  },
  {
    version: 1,
    name: 'logic_chain_propose_update',
    description:
      '提议更新文档逻辑导图：支持新建传导链（create_chain）、将知识库文档加入画布（add_doc_node）、添加逻辑结论卡（add_concept_node）、连接有向传导边（connect_edge，自动校验无环 DAG）、删除连线（remove_edge）或自动分层排版（auto_layout）。需用户在 Seamind 确认后生效。',
    permission: 'user_approval',
    inputSchema: schema(
      {
        action: {
          type: 'string',
          enum: [
            'create_chain',
            'add_doc_node',
            'add_concept_node',
            'connect_edge',
            'remove_edge',
            'auto_layout',
          ],
        },
        chainId: {
          type: 'string',
          maxLength: 120,
          description: '目标传导链 ID（省略则作用于当前激活链）。',
        },
        chainTitle: {
          type: 'string',
          maxLength: 120,
          description: 'action=create_chain 时的传导链名称。',
        },
        direction: {
          type: 'string',
          enum: ['LR', 'TB'],
          description: '可选：排版方向（LR 左→右，TB 上→下）。',
        },
        docPath: {
          type: 'string',
          maxLength: 600,
          description: 'action=add_doc_node 时的知识库文档相对路径。',
        },
        nodeTitle: {
          type: 'string',
          maxLength: 160,
          description: '节点显示标题（add_doc_node / add_concept_node）。',
        },
        takeaway: {
          type: 'string',
          maxLength: 1200,
          description: 'action=add_concept_node 时的核心结论/推导要点。',
        },
        tone: {
          type: 'string',
          enum: ['neutral', 'teal', 'amber', 'violet', 'rose'],
        },
        connectFromId: {
          type: 'string',
          maxLength: 120,
          description: 'action=add_doc_node 时可选的前置节点 ID，自动连线。',
        },
        fromId: {
          type: 'string',
          maxLength: 120,
          description: 'action=connect_edge 时的源节点 ID。',
        },
        toId: {
          type: 'string',
          maxLength: 120,
          description: 'action=connect_edge 时的目标节点 ID。',
        },
        relation: {
          type: 'string',
          enum: ['derives', 'requires', 'generalizes', 'applies', 'contrast'],
          description:
            '连线关系类型：derives(推导) / requires(前置依赖) / generalizes(推广) / applies(应用) / contrast(对照)，默认 derives。',
        },
        edgeId: {
          type: 'string',
          maxLength: 120,
          description: 'action=remove_edge 时的边 ID。',
        },
        rationale: {
          type: 'string',
          minLength: 1,
          maxLength: 400,
          description: '本次逻辑导图调整的意图说明。',
        },
      },
      ['action', 'rationale'],
    ),
  },
  {
    version: 1,
    name: 'publish_list_projects',
    description:
      '只读列出知识发布工作台中的所有独立开源仓库项目，包含项目 ID、名称、绑定 GitHub 仓库、目录数、收录篇数、待同步数与最近提交哈希。',
    permission: 'read',
    inputSchema: schema({}),
  },
  {
    version: 1,
    name: 'publish_get_project',
    description:
      '只读查看指定开源知识发布项目的层级目录树、有序发布文件清单、目标仓库路径与站点配置（省略 projectId 则查看当前激活项目）。',
    permission: 'read',
    inputSchema: schema({
      projectId: {
        type: 'string',
        maxLength: 120,
        description: '可选：项目 ID 或项目名称；省略则取当前激活项目。',
      },
    }),
  },
  {
    version: 1,
    name: 'publish_propose_manifest_update',
    description:
      '提议维护开源知识发布项目清单：支持新建目录/子目录（create_folder）、添加自建文档如 README.md（add_custom_file）、从知识库加入已有文档（add_knowledge_doc）、移动/重排文件位置（move_item）或更新自建文件内容（update_custom_file）。需用户确认后生效。',
    permission: 'user_approval',
    inputSchema: schema(
      {
        action: {
          type: 'string',
          enum: [
            'create_folder',
            'add_custom_file',
            'add_knowledge_doc',
            'move_item',
            'update_custom_file',
          ],
        },
        projectId: {
          type: 'string',
          maxLength: 120,
          description: '可选：目标项目 ID；省略则取当前激活发布项目。',
        },
        folderPath: {
          type: 'string',
          maxLength: 300,
          description: '目标目录或子目录路径（如「Python基本知识/第一周」）。',
        },
        title: {
          type: 'string',
          maxLength: 180,
          description:
            '文件名或标题（add_custom_file / add_knowledge_doc / update_custom_file）。',
        },
        content: {
          type: 'string',
          maxLength: MAX_SECTION_PATCH_CHARS,
          description: '自建文件正文内容。',
        },
        customTargetPath: {
          type: 'string',
          maxLength: 300,
          description: '可选：仓库根相对路径（如 README.md、LICENSE）。',
        },
        sourceRelativePath: {
          type: 'string',
          maxLength: 600,
          description: 'action=add_knowledge_doc 时知识库中的文档相对路径。',
        },
        itemId: {
          type: 'string',
          maxLength: 120,
          description:
            'action=move_item / update_custom_file 时的目标条目 ID。',
        },
        dropKind: {
          type: 'string',
          enum: ['into-folder', 'before-item', 'after-item'],
          description: 'action=move_item 时的放置方式，默认 into-folder。',
        },
        targetItemId: {
          type: 'string',
          maxLength: 120,
          description: 'dropKind 为 before-item / after-item 时的锚点条目 ID。',
        },
        rationale: {
          type: 'string',
          minLength: 1,
          maxLength: 400,
          description: '本次发布清单修改说明。',
        },
      },
      ['action', 'rationale'],
    ),
  },
  {
    version: 1,
    name: 'ide_read_current_file',
    description:
      '只读获取当前聚焦编辑区的文本，包含未保存修改。按字符偏移分段读取，不能传入路径或读取其他标签。',
    permission: 'read',
    inputSchema: schema({
      offset: { type: 'integer', minimum: 0 },
      limit: { type: 'integer', minimum: 1, maximum: 12000 },
    }),
  },
  {
    version: 1,
    name: 'ide_get_workspace_state',
    description:
      '只读获取 Seamind 编辑器（IDE）的当前状态：最近打开的工程根目录列表、编辑器模式（project/notebook）、是否开启双页连续代码阅读以及最近测试概况。',
    permission: 'read',
    inputSchema: schema({}),
  },
  {
    version: 1,
    name: 'ide_get_test_records',
    description:
      '只读查询编辑器测试栏保存的代码运行计时与静态/动态测试记录（覆盖 C++、R、Java、Python、Rust），支持按语言、工程路径筛选并返回耗时、状态与诊断摘要。',
    permission: 'read',
    inputSchema: schema({
      language: {
        type: 'string',
        maxLength: 32,
        description: '可选：按语言过滤（python / cpp / c / rust / java / r）。',
      },
      projectRoot: {
        type: 'string',
        maxLength: 600,
        description: '可选：按工程目录子串过滤。',
      },
      limit: {
        type: 'integer',
        minimum: 1,
        maximum: 50,
        description: '可选：返回最近条数，默认 15。',
      },
    }),
  },
  {
    version: 1,
    name: 'tasks_list',
    description:
      '只读获取 Seamind 任务中心的学习计划与任务清单，支持按状态（open / todo / doing / done / all）、计划 ID 或关键词筛选，返回优先级、截止日期、预计时长与备注。',
    permission: 'read',
    inputSchema: schema({
      status: {
        type: 'string',
        enum: ['open', 'todo', 'doing', 'done', 'all'],
        description: '可选：任务状态筛选，默认 open（todo + doing）。',
      },
      planId: {
        type: 'string',
        maxLength: 120,
        description: '可选：按学习计划 ID 过滤。',
      },
      query: {
        type: 'string',
        maxLength: 160,
        description: '可选：按标题或备注关键词筛选。',
      },
      limit: {
        type: 'integer',
        minimum: 1,
        maximum: 80,
        description: '可选：最多返回条数，默认 30。',
      },
    }),
  },
  {
    version: 1,
    name: 'tasks_propose_update',
    description:
      '提议在任务中心新建任务（create_task）、切换任务状态（update_status）或编辑任务属性（update_task），需用户在 Seamind 弹窗确认后写入数据库。',
    permission: 'user_approval',
    inputSchema: schema(
      {
        action: {
          type: 'string',
          enum: ['create_task', 'update_status', 'update_task'],
        },
        taskId: {
          type: 'string',
          maxLength: 120,
          description: 'update_status / update_task 时必填的任务 ID。',
        },
        planId: {
          type: 'string',
          maxLength: 120,
          description: '可选：归属的学习计划 ID。',
        },
        title: {
          type: 'string',
          maxLength: 200,
          description: '任务标题（create_task 时必填）。',
        },
        status: {
          type: 'string',
          enum: ['todo', 'doing', 'done', 'cancelled'],
          description: '任务状态，默认 todo。',
        },
        priority: {
          type: 'integer',
          minimum: 0,
          maximum: 3,
          description: '可选：优先级 0(普通) ~ 3(最高)。',
        },
        dueDate: {
          type: 'string',
          maxLength: 32,
          description: '可选：截止日期 YYYY-MM-DD。',
        },
        note: {
          type: 'string',
          maxLength: 2000,
          description: '可选：任务备注或验收要点。',
        },
        rationale: {
          type: 'string',
          minLength: 1,
          maxLength: 400,
          description: '本次任务变更说明。',
        },
      },
      ['action', 'rationale'],
    ),
  },
  {
    version: 1,
    name: 'literature_get_paper',
    description:
      '只读按 paperId 读取 Seamind 论文库中单篇论文的完整元信息（作者、年份、期刊/会议、DOI/arXiv、摘要、标签、评分、阅读状态、个人笔记与 PDF 批注列表）。请先用 literature_list_papers 获取 paperId。',
    permission: 'read',
    inputSchema: schema(
      {
        paperId: {
          type: 'string',
          minLength: 1,
          maxLength: 160,
          description: '来自 literature_list_papers 的论文 ID。',
        },
      },
      ['paperId'],
    ),
  },
];

function joinFsPath(root: string, rel: string): string {
  const cleanRoot = root.replace(/[\\/]+$/, '');
  const cleanRel = rel.replace(/^[\\/]+/, '');
  if (cleanRoot.includes('\\')) {
    return `${cleanRoot}\\${cleanRel.replace(/\//g, '\\')}`;
  }
  return `${cleanRoot}/${cleanRel.replace(/\\/g, '/')}`;
}

async function seamind_get_workspace_state(
  input: Record<string, unknown>,
  capabilities: AgentCapabilities,
): Promise<AgentToolResult> {
  assertOnlyKeys(input, []);
  const liveState = capabilities.getWorkspaceState?.() ?? {};
  const focused = focusedWorkspaceState(liveState);
  if (focused) {
    return {
      version: 1,
      permission: 'read',
      name: 'seamind_get_workspace_state',
      label: '读取当前页面',
      summary: '已读取可见分屏与当前焦点',
      result: focused,
    };
  }
  const snapshot = capabilities.getLibrarySnapshot?.() ?? null;
  const currentDoc = capabilities.readCurrentKnowledgeDocument?.() ?? null;
  let currentMindmapSummary: Record<string, unknown> | null = null;
  try {
    const mm = capabilities.getCurrentMindmap();
    currentMindmapSummary = {
      title: mm.title,
      relativePath: mm.relativePath,
      revision: mm.revision,
      nodeCount: mm.nodeCount,
    };
  } catch {
    currentMindmapSummary = null;
  }

  const vaultRoot = snapshot?.rootPath ?? '';
  const logicVault = getLogicChainVaultSnapshot(vaultRoot);
  const activeChain =
    logicVault.chains.find((c) => c.id === logicVault.activeChainId) ??
    logicVault.chains[0] ??
    null;

  const publishStore = loadPublishStore();
  const activePublish =
    publishStore.projects.find((p) => p.id === publishStore.activeProjectId) ??
    null;
  const recentIdeProjects = loadRecentIdeProjects();
  const recentTestRecords = loadIdeTestRecords();

  const result: Record<string, unknown> = {
    ...liveState,
    knowledgeBase: {
      rootPath: snapshot?.rootPath ?? null,
      totalDocuments: snapshot?.documents.length ?? 0,
      docCount: snapshot?.documents.filter((d) => d.kind === 'doc').length ?? 0,
      mindmapCount:
        snapshot?.documents.filter((d) => d.kind === 'mindmap').length ?? 0,
      ebookCount: snapshot?.books.length ?? 0,
      currentDocument: currentDoc
        ? {
            title: currentDoc.title,
            relativePath: currentDoc.relativePath,
            category: currentDoc.category,
            dirty: Boolean(currentDoc.dirty),
            chars: currentDoc.markdown.length,
            openTabs: currentDoc.openTabs ?? [],
          }
        : null,
    },
    mindmap: currentMindmapSummary,
    logicChains: {
      totalChains: logicVault.chains.length,
      activeChain: activeChain
        ? {
            id: activeChain.id,
            title: activeChain.title,
            nodeCount: activeChain.nodes.length,
            edgeCount: activeChain.edges.length,
          }
        : null,
    },
    publish: {
      totalProjects: publishStore.projects.length,
      activeProject: activePublish
        ? {
            id: activePublish.id,
            name: activePublish.name,
            repo:
              activePublish.siteConfig.owner && activePublish.siteConfig.repo
                ? `${activePublish.siteConfig.owner}/${activePublish.siteConfig.repo}`
                : null,
            itemCount: activePublish.items.length,
            pendingCount: countPendingPublishItems(activePublish),
          }
        : null,
    },
    ide: {
      activeOrRecentRoot: recentIdeProjects[0] ?? null,
      recentProjectsCount: recentIdeProjects.length,
      editorMode: readStoredIdeEditorMode(),
      dualPageEnabled:
        typeof localStorage !== 'undefined' &&
        localStorage.getItem('seamind.ide.dualPage') === '1',
      testRecordsCount: recentTestRecords.length,
    },
  };

  return {
    version: 1,
    permission: 'read',
    name: 'seamind_get_workspace_state',
    label: '感知 Seamind 工作区状态',
    summary: `主区 ${String(liveState.activeWorkspace ?? '未知')}${currentDoc ? ` · 当前文档「${currentDoc.title}」` : ''}`,
    result,
  };
}

async function library_list_categories(
  input: Record<string, unknown>,
  capabilities: AgentCapabilities,
): Promise<AgentToolResult> {
  assertOnlyKeys(input, ['prefix']);
  const prefix = optionalString(input, 'prefix', 200);
  const snapshot = capabilities.getLibrarySnapshot?.() ?? null;
  if (!snapshot) {
    throw new Error('本地知识库快照尚未加载，请先在 Seamind 中打开文件库。');
  }

  const stats = new Map<
    string,
    {
      category: string;
      docCount: number;
      mindmapCount: number;
      totalCount: number;
    }
  >();
  for (const doc of snapshot.documents) {
    const cat =
      normalizePublishFolderPath(doc.category || '未分类') || '未分类';
    if (prefix) {
      const cleanPrefix = normalizePublishFolderPath(prefix).toLowerCase();
      if (
        cat.toLowerCase() !== cleanPrefix &&
        !cat.toLowerCase().startsWith(`${cleanPrefix}/`)
      ) {
        continue;
      }
    }
    const cur = stats.get(cat) ?? {
      category: cat,
      docCount: 0,
      mindmapCount: 0,
      totalCount: 0,
    };
    if (doc.kind === 'mindmap') cur.mindmapCount += 1;
    else cur.docCount += 1;
    cur.totalCount += 1;
    stats.set(cat, cur);
  }

  const categories = [...stats.values()].sort((a, b) =>
    a.category.localeCompare(b.category, 'zh-CN'),
  );
  return {
    version: 1,
    permission: 'read',
    name: 'library_list_categories',
    label: '列出知识库目录分类',
    summary: `共 ${categories.length} 个分类目录，涵盖 ${snapshot.documents.length} 篇内容。`,
    result: {
      rootPath: snapshot.rootPath,
      totalCategories: categories.length,
      categories,
    },
  };
}

async function library_list_documents(
  input: Record<string, unknown>,
  capabilities: AgentCapabilities,
): Promise<AgentToolResult> {
  assertOnlyKeys(input, ['category', 'kind', 'tag', 'limit', 'offset']);
  const category = optionalString(input, 'category', 200);
  const kind = (optionalString(input, 'kind', 20) || 'all') as
    'all' | 'doc' | 'mindmap';
  if (kind !== 'all' && kind !== 'doc' && kind !== 'mindmap') {
    throw new Error('kind 仅支持 all、doc 或 mindmap。');
  }
  const tag = optionalString(input, 'tag', 80)?.toLowerCase();
  const limit =
    input.limit === undefined
      ? 30
      : Math.max(1, Math.min(80, requireInteger(input, 'limit')));
  const offset =
    input.offset === undefined ? 0 : requireInteger(input, 'offset');

  const snapshot = capabilities.getLibrarySnapshot?.() ?? null;
  if (!snapshot) {
    throw new Error('本地知识库快照尚未加载。');
  }

  const cleanCat = category
    ? normalizePublishFolderPath(category).toLowerCase()
    : null;

  const filtered = snapshot.documents
    .filter((doc) => {
      if (kind !== 'all' && doc.kind !== kind) return false;
      if (cleanCat) {
        const docCat = normalizePublishFolderPath(
          doc.category || '',
        ).toLowerCase();
        if (docCat !== cleanCat && !docCat.startsWith(`${cleanCat}/`)) {
          return false;
        }
      }
      if (tag) {
        const tags = (doc.tags ?? []).map((t) => t.toLowerCase());
        if (!tags.includes(tag)) return false;
      }
      return true;
    })
    .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));

  const page = filtered.slice(offset, offset + limit).map((d) => ({
    id: d.id,
    title: d.title,
    category: d.category,
    kind: d.kind,
    relativePath: d.relativePath,
    tags: d.tags,
    updatedAt: d.updatedAt,
  }));

  return {
    version: 1,
    permission: 'read',
    name: 'library_list_documents',
    label: '列举知识库文档',
    summary: `返回 ${page.length} / ${filtered.length} 篇知识文档。`,
    result: {
      total: filtered.length,
      offset,
      limit,
      hasMore: offset + page.length < filtered.length,
      documents: page,
    },
  };
}

async function knowledge_get_document_outline(
  input: Record<string, unknown>,
  capabilities: AgentCapabilities,
): Promise<AgentToolResult> {
  assertOnlyKeys(input, ['relativePath']);
  const relativePath = optionalString(input, 'relativePath', 1000);

  let title = '';
  let resolvedPath: string | null = null;
  let category = '';
  let markdown = '';

  if (relativePath) {
    const opened = await capabilities.readDocument(relativePath);
    title = opened.document.title;
    resolvedPath = opened.document.relativePath;
    category = opened.document.category;
    markdown = opened.markdown;
  } else {
    const current = capabilities.readCurrentKnowledgeDocument?.() ?? null;
    if (!current) {
      throw new Error(
        '当前未打开知识库文档，请传入 relativePath 或先在知识库中打开目标文档。',
      );
    }
    title = current.title;
    resolvedPath = current.relativePath;
    category = current.category;
    markdown = current.markdown;
  }

  const outline = parseMarkdownOutline(markdown);
  return {
    version: 1,
    permission: 'read',
    name: 'knowledge_get_document_outline',
    label: `文档大纲「${title}」`,
    summary: `共 ${outline.headings.length} 个章节标题，${outline.totalLines} 行 / ${outline.wordCount} 词。`,
    result: {
      document: {
        title,
        relativePath: resolvedPath,
        category,
      },
      ...outline,
    },
  };
}

async function knowledge_propose_section_patch(
  input: Record<string, unknown>,
  capabilities: AgentCapabilities,
): Promise<AgentToolResult> {
  assertOnlyKeys(input, [
    'operation',
    'headingQuery',
    'headingIndex',
    'startLine',
    'endLine',
    'atSectionEnd',
    'content',
    'rationale',
  ]);
  const operation = input.operation as MarkdownSectionPatchOperation;
  if (
    operation !== 'replace_section' &&
    operation !== 'insert_after_heading' &&
    operation !== 'insert_before_heading' &&
    operation !== 'replace_lines'
  ) {
    throw new Error('operation 不受支持。');
  }
  const headingQuery = optionalString(input, 'headingQuery', 180);
  const headingIndex =
    input.headingIndex === undefined
      ? undefined
      : requireInteger(input, 'headingIndex');
  const startLine =
    input.startLine === undefined
      ? undefined
      : requireInteger(input, 'startLine');
  const endLine =
    input.endLine === undefined ? undefined : requireInteger(input, 'endLine');
  const atSectionEnd = input.atSectionEnd === true;
  const content = requireText(input, 'content', MAX_SECTION_PATCH_CHARS, 1);
  const rationale = requireString(input, 'rationale', 500, 1);

  const current = capabilities.readCurrentKnowledgeDocument?.() ?? null;
  if (!current) {
    throw new Error(
      '当前知识库没有打开中的文档，无法执行章节精准补丁。请先打开目标文档或使用 knowledge_propose_create_document。',
    );
  }

  const patched = applyMarkdownSectionPatch(current.markdown, {
    operation,
    headingQuery,
    headingIndex,
    startLine,
    endLine,
    atSectionEnd,
    content,
  });

  const targetDesc = patched.matchedHeading
    ? `章节「${patched.matchedHeading}」(L${patched.targetStartLine}–L${patched.targetEndLine})`
    : `L${patched.targetStartLine}–L${patched.targetEndLine}`;

  const proposal: KnowledgeDocumentEditProposal = {
    mode: 'replace',
    targetRelativePath: current.relativePath,
    targetTitle: current.title,
    targetCategory: current.category || '我的笔记',
    content: patched.nextMarkdown,
    rationale,
    patchSummary: `${operation} · ${targetDesc}`,
    diffPreview: patched.diffPreview,
  };

  return {
    version: 1,
    permission: 'user_approval',
    name: 'knowledge_propose_section_patch',
    label: `精准修订「${current.title}」· ${targetDesc}`,
    summary: `已生成 ${targetDesc} 局部补丁预览，等待确认写入。`,
    result: {
      status: 'awaiting_user_approval',
      operation,
      targetTitle: current.title,
      targetRelativePath: current.relativePath,
      matchedHeading: patched.matchedHeading,
      targetStartLine: patched.targetStartLine,
      targetEndLine: patched.targetEndLine,
    },
    knowledgeDocumentProposal: proposal,
  };
}

async function knowledge_propose_create_document(
  input: Record<string, unknown>,
): Promise<AgentToolResult> {
  assertOnlyKeys(input, ['category', 'title', 'content', 'rationale']);
  const category = normalizePublishFolderPath(
    requireString(input, 'category', 200, 1),
  );
  if (!category) throw new Error('category 不能为空。');
  const rawTitle = requireString(input, 'title', 180, 1).replace(/\.md$/i, '');
  const content = requireText(input, 'content', MAX_SECTION_PATCH_CHARS, 1);
  const rationale = requireString(input, 'rationale', 500, 1);

  const proposal: KnowledgeDocumentEditProposal = {
    mode: 'create_copy',
    targetRelativePath: null,
    targetTitle: rawTitle,
    targetCategory: category,
    newTitle: rawTitle,
    content,
    rationale,
    patchSummary: `新建文档 · ${category}/${rawTitle}.md`,
  };

  return {
    version: 1,
    permission: 'user_approval',
    name: 'knowledge_propose_create_document',
    label: `新建知识库文档「${rawTitle}」`,
    summary: `将在「${category}」下新建「${rawTitle}.md」（${content.length.toLocaleString()} 字），等待确认。`,
    result: {
      status: 'awaiting_user_approval',
      category,
      title: rawTitle,
      chars: content.length,
    },
    knowledgeDocumentProposal: proposal,
  };
}

async function logic_chain_list(
  input: Record<string, unknown>,
  capabilities: AgentCapabilities,
): Promise<AgentToolResult> {
  assertOnlyKeys(input, []);
  const rootPath = capabilities.getLibrarySnapshot?.()?.rootPath ?? '';
  const vault = getLogicChainVaultSnapshot(rootPath);
  const folders = vault.folders.map((f) => ({
    id: f.id,
    name: f.name,
  }));
  const chains = vault.chains.map((c) => ({
    id: c.id,
    title: c.title,
    folderId: c.folderId ?? null,
    pinned: Boolean(c.pinned),
    direction: c.direction,
    nodeCount: c.nodes.length,
    edgeCount: c.edges.length,
    isActive: c.id === vault.activeChainId,
    updatedAt: c.updatedAt,
  }));
  return {
    version: 1,
    permission: 'read',
    name: 'logic_chain_list',
    label: '列出文档逻辑导图',
    summary: `共 ${chains.length} 条逻辑传导链。`,
    result: {
      vaultRoot: rootPath || 'default',
      activeChainId: vault.activeChainId,
      folders,
      chains,
    },
  };
}

async function logic_chain_get(
  input: Record<string, unknown>,
  capabilities: AgentCapabilities,
): Promise<AgentToolResult> {
  assertOnlyKeys(input, ['chainId']);
  const chainId = optionalString(input, 'chainId', 120);
  const rootPath = capabilities.getLibrarySnapshot?.()?.rootPath ?? '';
  const vault = getLogicChainVaultSnapshot(rootPath);
  const chain = chainId
    ? vault.chains.find((c) => c.id === chainId || c.title === chainId)
    : (vault.chains.find((c) => c.id === vault.activeChainId) ??
      vault.chains[0]);
  if (!chain) {
    throw new Error(`未找到逻辑传导链：${chainId ?? '(当前无链)'}`);
  }
  return {
    version: 1,
    permission: 'read',
    name: 'logic_chain_get',
    label: `读取逻辑导图「${chain.title}」`,
    summary: `包含 ${chain.nodes.length} 个节点、${chain.edges.length} 条传导连线。`,
    result: {
      id: chain.id,
      title: chain.title,
      direction: chain.direction,
      pinned: Boolean(chain.pinned),
      nodes: chain.nodes.map((n) => ({
        id: n.id,
        kind: n.kind,
        title: n.title,
        docPath: n.docPath ?? null,
        takeaway: n.takeaway ?? null,
        stageTag: n.stageTag ?? null,
        tone: n.tone,
      })),
      edges: chain.edges.map((e) => ({
        id: e.id,
        fromId: e.fromId,
        toId: e.toId,
        relation: e.relation,
        label: e.label ?? null,
      })),
    },
  };
}

async function logic_chain_propose_update(
  input: Record<string, unknown>,
  capabilities: AgentCapabilities,
): Promise<AgentToolResult> {
  assertOnlyKeys(input, [
    'action',
    'chainId',
    'chainTitle',
    'direction',
    'docPath',
    'nodeTitle',
    'takeaway',
    'tone',
    'connectFromId',
    'fromId',
    'toId',
    'relation',
    'edgeId',
    'rationale',
  ]);
  const action = input.action as LogicChainUpdateAction;
  const rationale = requireString(input, 'rationale', 400, 1);
  const rootPath = capabilities.getLibrarySnapshot?.()?.rootPath ?? '';
  const vault = getLogicChainVaultSnapshot(rootPath);

  const requestedChainId = optionalString(input, 'chainId', 120);
  const targetChain = requestedChainId
    ? vault.chains.find(
        (c) => c.id === requestedChainId || c.title === requestedChainId,
      )
    : (vault.chains.find((c) => c.id === vault.activeChainId) ??
      vault.chains[0]);

  if (action !== 'create_chain' && !targetChain) {
    throw new Error('未找到目标逻辑传导链，请先调用 logic_chain_list 确认。');
  }

  const direction = optionalString(input, 'direction', 8) as
    'LR' | 'TB' | undefined;
  const tone = optionalString(input, 'tone', 16) as
    LogicChainUpdateProposal['tone'] | undefined;
  const relation = (optionalString(input, 'relation', 20) || 'derives') as
    'derives' | 'requires' | 'generalizes' | 'applies' | 'contrast';

  const proposal: LogicChainUpdateProposal = {
    action,
    vaultRoot: rootPath,
    chainId: targetChain?.id,
    chainTitle: optionalString(input, 'chainTitle', 120) ?? targetChain?.title,
    direction,
    tone,
    relation,
    rationale,
  };

  if (action === 'create_chain') {
    proposal.chainTitle = requireString(input, 'chainTitle', 120, 1);
  } else if (action === 'add_doc_node') {
    const docPath = normalizeLogicDocPath(
      requireString(input, 'docPath', 600, 1),
    );
    proposal.docPath = docPath;
    proposal.nodeTitle =
      optionalString(input, 'nodeTitle', 160) ||
      docPath.split('/').pop()?.replace(/\.md$/i, '') ||
      docPath;
    proposal.connectFromId = optionalString(input, 'connectFromId', 120);
  } else if (action === 'add_concept_node') {
    proposal.nodeTitle = requireString(input, 'nodeTitle', 160, 1);
    proposal.takeaway = optionalString(input, 'takeaway', 1200);
  } else if (action === 'connect_edge') {
    const fromId = requireString(input, 'fromId', 120, 1);
    const toId = requireString(input, 'toId', 120, 1);
    const check = validateLogicEdge(targetChain!, fromId, toId);
    if (!check.ok) throw new Error(check.reason);
    proposal.fromId = fromId;
    proposal.toId = toId;
  } else if (action === 'remove_edge') {
    proposal.edgeId = requireString(input, 'edgeId', 120, 1);
  }

  return {
    version: 1,
    permission: 'user_approval',
    name: 'logic_chain_propose_update',
    label: `逻辑导图提案 · ${action}`,
    summary: `已生成逻辑导图变更预览（${proposal.chainTitle ?? '传导链'}），等待用户确认。`,
    result: {
      status: 'awaiting_user_approval',
      action,
      chainId: proposal.chainId ?? null,
      chainTitle: proposal.chainTitle ?? null,
    },
    logicChainProposal: proposal,
  };
}

async function publish_list_projects(
  input: Record<string, unknown>,
): Promise<AgentToolResult> {
  assertOnlyKeys(input, []);
  const store = loadPublishStore();
  const projects = store.projects.map((p) => ({
    id: p.id,
    name: p.name,
    description: p.description,
    owner: p.siteConfig.owner || null,
    repo: p.siteConfig.repo || null,
    branch: p.siteConfig.branch,
    enableSite: p.siteConfig.enableSite,
    folderCount: p.folders.length,
    itemCount: p.items.length,
    pendingCount: countPendingPublishItems(p),
    lastCommitHash: p.lastCommitHash,
    lastSyncedAt: p.lastSyncedAt,
    isActive: p.id === store.activeProjectId,
  }));
  return {
    version: 1,
    permission: 'read',
    name: 'publish_list_projects',
    label: '列出知识发布项目',
    summary: `共 ${projects.length} 个独立开源发布项目。`,
    result: {
      activeProjectId: store.activeProjectId,
      projects,
    },
  };
}

async function publish_get_project(
  input: Record<string, unknown>,
): Promise<AgentToolResult> {
  assertOnlyKeys(input, ['projectId']);
  const queryId = optionalString(input, 'projectId', 120);
  const store = loadPublishStore();
  const project = queryId
    ? store.projects.find((p) => p.id === queryId || p.name === queryId)
    : (store.projects.find((p) => p.id === store.activeProjectId) ??
      store.projects[0]);
  if (!project) {
    throw new Error(`未找到发布项目：${queryId ?? '(尚未创建开源发布项目)'}`);
  }
  const byFolder = new Map<string, typeof project.items>();
  for (const item of project.items) {
    const key = normalizePublishFolderPath(item.folder) || item.folder;
    const arr = byFolder.get(key) ?? [];
    arr.push(item);
    byFolder.set(key, arr);
  }
  const tree = buildPublishFolderTree(project.folders, byFolder);
  const folderOptions = flattenPublishFolderTree(tree);
  return {
    version: 1,
    permission: 'read',
    name: 'publish_get_project',
    label: `发布项目「${project.name}」`,
    summary: `共 ${folderOptions.length} 个目录、${project.items.length} 篇文件。`,
    result: {
      id: project.id,
      name: project.name,
      description: project.description,
      repo:
        project.siteConfig.owner && project.siteConfig.repo
          ? `${project.siteConfig.owner}/${project.siteConfig.repo}`
          : null,
      branch: project.siteConfig.branch,
      enableSite: project.siteConfig.enableSite,
      folders: folderOptions,
      items: project.items.map((item, index) => ({
        index,
        id: item.id,
        title: item.title,
        folder: item.folder,
        sourceKind: item.sourceKind,
        targetPath: computeFallbackPublishTargetPath(
          item,
          project.siteConfig.enableSite,
        ),
        synced: Boolean(item.lastSyncedHash),
      })),
    },
  };
}

async function publish_propose_manifest_update(
  input: Record<string, unknown>,
  capabilities: AgentCapabilities,
): Promise<AgentToolResult> {
  assertOnlyKeys(input, [
    'action',
    'projectId',
    'folderPath',
    'title',
    'content',
    'customTargetPath',
    'sourceRelativePath',
    'itemId',
    'dropKind',
    'targetItemId',
    'rationale',
  ]);
  const action = input.action as PublishManifestUpdateAction;
  const rationale = requireString(input, 'rationale', 400, 1);
  const queryId = optionalString(input, 'projectId', 120);
  const store = loadPublishStore();
  const project = queryId
    ? store.projects.find((p) => p.id === queryId || p.name === queryId)
    : (store.projects.find((p) => p.id === store.activeProjectId) ??
      store.projects[0]);
  if (!project) {
    throw new Error(
      '未找到目标开源发布项目，请先用 publish_list_projects 确认。',
    );
  }

  const proposal: PublishManifestUpdateProposal = {
    action,
    projectId: project.id,
    projectName: project.name,
    rationale,
  };

  if (action === 'create_folder') {
    const folderPath = normalizePublishFolderPath(
      requireString(input, 'folderPath', 300, 1),
    );
    if (!folderPath) throw new Error('folderPath 不能为空。');
    proposal.folderPath = folderPath;
  } else if (action === 'add_custom_file') {
    proposal.folderPath =
      normalizePublishFolderPath(
        optionalString(input, 'folderPath', 300) || '',
      ) ||
      project.folders[0] ||
      '知识笔记';
    proposal.title = requireString(input, 'title', 180, 1);
    proposal.content = requireText(
      input,
      'content',
      MAX_SECTION_PATCH_CHARS,
      1,
    );
    proposal.customTargetPath = optionalString(input, 'customTargetPath', 300);
  } else if (action === 'add_knowledge_doc') {
    const relPath = requireString(input, 'sourceRelativePath', 600, 1);
    const snapshot = capabilities.getLibrarySnapshot?.() ?? null;
    if (!snapshot?.rootPath) {
      throw new Error('本地知识库根目录未配置，无法引用知识库文档。');
    }
    const matchedDoc = snapshot.documents.find(
      (d) => d.relativePath === relPath,
    );
    proposal.folderPath =
      normalizePublishFolderPath(
        optionalString(input, 'folderPath', 300) || '',
      ) ||
      project.folders[0] ||
      '知识笔记';
    proposal.title =
      optionalString(input, 'title', 180) ||
      matchedDoc?.title ||
      relPath.split('/').pop() ||
      relPath;
    proposal.sourceRoot = snapshot.rootPath;
    proposal.sourcePath = joinFsPath(snapshot.rootPath, relPath);
  } else if (action === 'move_item') {
    proposal.itemId = requireString(input, 'itemId', 120, 1);
    proposal.folderPath = normalizePublishFolderPath(
      requireString(input, 'folderPath', 300, 1),
    );
    const dropKind = (optionalString(input, 'dropKind', 20) ||
      'into-folder') as 'into-folder' | 'before-item' | 'after-item';
    proposal.dropKind = dropKind;
    if (dropKind !== 'into-folder') {
      proposal.targetItemId = requireString(input, 'targetItemId', 120, 1);
    }
  } else if (action === 'update_custom_file') {
    proposal.itemId = requireString(input, 'itemId', 120, 1);
    proposal.content = requireText(
      input,
      'content',
      MAX_SECTION_PATCH_CHARS,
      1,
    );
    proposal.title = optionalString(input, 'title', 180);
  }

  return {
    version: 1,
    permission: 'user_approval',
    name: 'publish_propose_manifest_update',
    label: `发布项目变更 · ${project.name}`,
    summary: `已生成「${project.name}」的 ${action} 预览，等待确认生效。`,
    result: {
      status: 'awaiting_user_approval',
      action,
      projectId: project.id,
      projectName: project.name,
    },
    publishManifestProposal: proposal,
  };
}

async function ide_read_current_file(
  input: Record<string, unknown>,
  capabilities: AgentCapabilities,
): Promise<AgentToolResult> {
  assertOnlyKeys(input, ['offset', 'limit']);
  const offset =
    input.offset === undefined ? 0 : requireInteger(input, 'offset');
  const limit =
    input.limit === undefined ? 6000 : requireInteger(input, 'limit');
  if (!limit || limit > 12000)
    throw new Error('每次可读取 1 到 12000 个字符。');
  const state = capabilities.getWorkspaceState?.();
  const page = state?.activePage as { id?: string } | undefined;
  if (
    state?.targetWorkspace !== 'editor' ||
    state.targetSubView !== 'code' ||
    !page?.id
  )
    throw new Error('请先聚焦编辑器中的文本文件。');
  const file = capabilities.readCurrentEditorFile?.();
  if (!file || file.id !== page.id)
    throw new Error('当前编辑文件已切换或不可读取。');
  const content = file.content.slice(offset, offset + limit);
  const end = offset + content.length;
  return {
    version: 1,
    permission: 'read',
    name: 'ide_read_current_file',
    label: '读取当前编辑文件',
    summary: file.relativePath + ' · ' + content.length + ' 字符',
    result: {
      relativePath: file.relativePath,
      language: file.language,
      dirty: file.dirty,
      cursorLine: file.cursorLine,
      content,
      offset,
      totalChars: file.content.length,
      nextOffset: end < file.content.length ? end : null,
    },
  };
}

async function ide_get_workspace_state(
  input: Record<string, unknown>,
  capabilities: AgentCapabilities,
): Promise<AgentToolResult> {
  const state = capabilities.getWorkspaceState?.();
  assertOnlyKeys(input, []);
  const recentProjects = loadRecentIdeProjects();
  const records = loadIdeTestRecords();
  const latest = records[0] ?? null;
  const dualPageEnabled =
    typeof localStorage !== 'undefined' &&
    localStorage.getItem('seamind.ide.dualPage') === '1';

  return {
    version: 1,
    permission: 'read',
    name: 'ide_get_workspace_state',
    label: '读取 IDE 编辑器状态',
    summary: recentProjects[0]
      ? `最近工程：${recentProjects[0]}（共 ${records.length} 条测试记录）`
      : '当前尚未打开 IDE 工程目录。',
    result: {
      activePage: state?.targetWorkspace === 'editor' ? state.activePage : null,
      activeOrRecentProjectRoot: recentProjects[0] ?? null,
      recentProjects,
      editorMode: readStoredIdeEditorMode(),
      dualPageEnabled,
      testRecordCount: records.length,
      latestTestSummary: latest
        ? latest.kind === 'code-run'
          ? {
              kind: 'code-run',
              language: latest.result.language,
              file: latest.result.targetPath ?? latest.result.title,
              status: latest.result.status,
              duration: formatTestDuration(latest.result.totalMs),
            }
          : {
              kind: 'static-check',
              language: latest.result.language,
              file: latest.result.target,
              status: latest.result.passed ? 'passed' : 'failed',
              duration: formatTestDuration(latest.result.durationMs),
            }
        : null,
    },
  };
}

async function ide_get_test_records(
  input: Record<string, unknown>,
): Promise<AgentToolResult> {
  assertOnlyKeys(input, ['language', 'projectRoot', 'limit']);
  const langFilter = optionalString(input, 'language', 32)?.toLowerCase();
  const rootFilter = optionalString(input, 'projectRoot', 600)?.toLowerCase();
  const limit =
    input.limit === undefined
      ? 15
      : Math.max(1, Math.min(50, requireInteger(input, 'limit')));

  const records = loadIdeTestRecords()
    .filter((rec) => {
      if (langFilter && rec.result.language.toLowerCase() !== langFilter) {
        return false;
      }
      if (rootFilter && !rec.projectRoot.toLowerCase().includes(rootFilter)) {
        return false;
      }
      return true;
    })
    .slice(0, limit)
    .map((rec) =>
      rec.kind === 'code-run'
        ? {
            id: rec.id,
            kind: 'code-run',
            projectRoot: rec.projectRoot,
            targetPath: rec.result.targetPath ?? rec.result.title,
            language: rec.result.language,
            mode: rec.result.mode,
            status: rec.result.status,
            durationMs: rec.result.totalMs,
            durationLabel: formatTestDuration(rec.result.totalMs),
            exitCode: rec.result.exitCode,
            passedCount: rec.result.passedCount,
            failedCount: rec.result.failedCount,
            stdoutSnippet: rec.result.stdout.slice(0, 600),
            stderrSnippet: rec.result.stderr.slice(0, 600),
            timestamp: rec.result.timestamp,
          }
        : {
            id: rec.id,
            kind: 'static-check',
            projectRoot: rec.projectRoot,
            target: rec.result.target,
            language: rec.result.language,
            tool: rec.result.tool,
            status: rec.result.passed ? 'passed' : 'failed',
            durationMs: rec.result.durationMs,
            durationLabel: formatTestDuration(rec.result.durationMs),
            errorCount: rec.result.errorCount,
            warningCount: rec.result.warningCount,
            diagnosticSample: rec.result.diagnostics.slice(0, 8),
            timestamp: rec.result.timestamp,
          },
    );

  return {
    version: 1,
    permission: 'read',
    name: 'ide_get_test_records',
    label: '查询 IDE 测试与计时记录',
    summary: `返回 ${records.length} 条代码运行/测试记录。`,
    result: {
      count: records.length,
      records,
    },
  };
}

async function tasks_list(
  input: Record<string, unknown>,
): Promise<AgentToolResult> {
  assertOnlyKeys(input, ['status', 'planId', 'query', 'limit']);
  const statusFilter = optionalString(input, 'status', 20) || 'open';
  const planId = optionalString(input, 'planId', 120);
  const query = optionalString(input, 'query', 160)?.toLowerCase();
  const limit =
    input.limit === undefined
      ? 30
      : Math.max(1, Math.min(80, requireInteger(input, 'limit')));

  const snapshot = await taskApi.snapshot();
  const activeTasks = snapshot.tasks.filter((t) => !t.archivedAt);
  const filtered = activeTasks
    .filter((t) => {
      if (statusFilter === 'open') {
        if (t.status !== 'todo' && t.status !== 'doing') return false;
      } else if (statusFilter !== 'all' && t.status !== statusFilter) {
        return false;
      }
      if (planId && t.planId !== planId) return false;
      if (query) {
        const hay = `${t.title} ${t.note ?? ''}`.toLowerCase();
        if (!hay.includes(query)) return false;
      }
      return true;
    })
    .sort((a, b) => b.priority - a.priority || a.position - b.position)
    .slice(0, limit);

  return {
    version: 1,
    permission: 'read',
    name: 'tasks_list',
    label: '读取任务中心列表',
    summary: `返回 ${filtered.length} 条任务（总未归档 ${activeTasks.length} 条，计划 ${snapshot.plans.length} 个）。`,
    result: {
      totalActive: activeTasks.length,
      openCount: activeTasks.filter(
        (t) => t.status === 'todo' || t.status === 'doing',
      ).length,
      plans: snapshot.plans.map((p) => ({
        id: p.id,
        title: p.title,
        description: p.description,
      })),
      tasks: filtered.map((t) => ({
        id: t.id,
        planId: t.planId,
        title: t.title,
        status: t.status,
        priority: t.priority,
        dueDate: t.dueDate,
        estimateMinutes: t.estimateMinutes ?? null,
        note: t.note ? t.note.slice(0, 400) : null,
        updatedAt: t.updatedAt,
      })),
    },
  };
}

async function tasks_propose_update(
  input: Record<string, unknown>,
): Promise<AgentToolResult> {
  assertOnlyKeys(input, [
    'action',
    'taskId',
    'planId',
    'title',
    'status',
    'priority',
    'dueDate',
    'note',
    'rationale',
  ]);
  const action = input.action as TaskUpdateAction;
  const rationale = requireString(input, 'rationale', 400, 1);
  const status = (optionalString(input, 'status', 20) || 'todo') as TaskStatus;
  if (
    status !== 'todo' &&
    status !== 'doing' &&
    status !== 'done' &&
    status !== 'cancelled'
  ) {
    throw new Error('status 仅支持 todo / doing / done / cancelled。');
  }

  let taskId = optionalString(input, 'taskId', 120);
  let title = optionalString(input, 'title', 200) || '';
  let planId = optionalString(input, 'planId', 120) ?? null;
  let priority =
    input.priority === undefined
      ? undefined
      : Math.max(0, Math.min(3, requireInteger(input, 'priority')));
  const dueDate = optionalString(input, 'dueDate', 32) ?? null;
  const note = optionalString(input, 'note', 2000) ?? null;

  if (action === 'create_task') {
    title = requireString(input, 'title', 200, 1);
  } else {
    taskId = requireString(input, 'taskId', 120, 1);
    const snap = await taskApi.snapshot();
    const existing = snap.tasks.find((t) => t.id === taskId);
    if (!existing) throw new Error(`未找到任务 ID：${taskId}`);
    if (!title) title = existing.title;
    if (planId === null) planId = existing.planId;
    if (priority === undefined) priority = existing.priority;
  }

  const proposal: TaskUpdateProposal = {
    action,
    taskId,
    planId,
    title,
    status,
    priority,
    dueDate,
    note,
    rationale,
  };

  return {
    version: 1,
    permission: 'user_approval',
    name: 'tasks_propose_update',
    label:
      action === 'create_task'
        ? `新建任务「${title}」`
        : `更新任务「${title}」→ ${status}`,
    summary: `已生成任务变更预览，等待用户确认。`,
    result: {
      status: 'awaiting_user_approval',
      action,
      taskId: taskId ?? null,
      title,
      nextStatus: status,
    },
    taskUpdateProposal: proposal,
  };
}

async function literature_get_paper(
  input: Record<string, unknown>,
): Promise<AgentToolResult> {
  assertOnlyKeys(input, ['paperId']);
  const paperId = requireString(input, 'paperId', 160, 1);
  const paper = await literatureApi.get(paperId);
  if (!paper) {
    throw new Error(`未找到 ID 为「${paperId}」的论文。`);
  }
  const annotations = await literatureApi
    .listAnnotations(paperId)
    .catch(() => []);
  return {
    version: 1,
    permission: 'read',
    name: 'literature_get_paper',
    label: `论文详情「${paper.title}」`,
    summary: `${paper.year ?? '未知年份'} · ${paper.readStatus} · ${annotations.length} 条批注`,
    result: {
      id: paper.id,
      title: paper.title,
      authors: paper.authors,
      year: paper.year,
      venue: paper.venue,
      doi: paper.doi,
      arxivId: paper.arxivId,
      abstractText: paper.abstractText,
      readStatus: paper.readStatus,
      rating: paper.rating,
      keywords: paper.keywords,
      notes: paper.notes,
      hasPdf: Boolean(paper.pdfPath),
      annotations: annotations.slice(0, 40).map((a) => ({
        id: a.id,
        pageNumber: a.pageNumber,
        selectedText: a.selectedText,
        comment: a.comment,
      })),
    },
  };
}

export const workspaceToolHandlers: Record<string, ToolHandler> = {
  seamind_get_workspace_state,
  library_list_categories,
  library_list_documents,
  knowledge_get_document_outline,
  knowledge_propose_section_patch,
  knowledge_propose_create_document,
  logic_chain_list,
  logic_chain_get,
  logic_chain_propose_update,
  publish_list_projects,
  publish_get_project,
  publish_propose_manifest_update,
  ide_read_current_file,
  ide_get_workspace_state,
  ide_get_test_records,
  tasks_list,
  tasks_propose_update,
  literature_get_paper,
};
