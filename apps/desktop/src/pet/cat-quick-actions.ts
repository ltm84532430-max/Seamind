import { agentToolDefinitionsNamed } from '../agent/tools/registry';
import { selectTerminalAgentToolNames } from '../agent/tools/terminal-bridge';
import type { AgentToolDefinition } from '../agent/types';
import { epubApi } from '../ebook/epub-api';
import { literatureApi } from '../literature/literature-api';
import { MATH_DOMAIN_BY_KIND } from '../math/domain/math-studio-types';
import { loadMathStudioVault } from '../math/persistence/math-studio-store';
import { playerApi } from '../player/player-api';
import { getCodeLabLiveBridge } from '../terminal/codelab-live-bridge';
import {
  loadDataLabConnections,
  loadDataLabFiles,
  readCodeLabNotebookSnapshot,
} from '../terminal/terminal-codelab-model';
import type {
  AgentToolScopeMode,
  AgentWorkspaceContextSnapshot,
  TerminalWorkspaceBridge,
} from '../terminal/terminal-types';
import {
  readCrossWorkspaceLastError,
  readCrossWorkspacePaneText,
} from '../terminal/workspace-cross-bus';

export interface CatQuickAction {
  id: string;
  label: string;
  prompt: string;
  description: string;
}

export interface CatContextChip {
  token: string;
  label: string;
  hint: string;
}

/**
 * Returns tailored 1-click Agent prompts & context pills matching the exact visible
 * primary page and sub-view (`knowledge:doc`, `lab:er`, `lab:notebook`, `reader`, etc.).
 */
export function getCatQuickActionsForWorkspace(
  ctx?: AgentWorkspaceContextSnapshot | null,
): {
  actions: CatQuickAction[];
  contextChips: CatContextChip[];
  placeholder: string;
} {
  const ws = ctx?.targetWorkspace ?? null;
  const sub = ctx?.targetSubView ?? 'default';

  if (ws === 'development') {
    const view = ctx?.activeDevelopment;
    return {
      actions: [
        {
          id: 'dev-inspect',
          label: '分析当前节点',
          description: '读取节点、源码和调用关系',
          prompt: '/dev 用源码证据解释当前选中节点及调用关系。',
        },
        {
          id: 'dev-runtime',
          label: '定位运行瓶颈',
          description: '区分数据库、计算和图表耗时',
          prompt:
            '/dev 用当前运行记录分析耗时与异常。如果没有选择录制，请列出可供选择的记录。',
        },
        {
          id: 'dev-git',
          label: '查看近期改动',
          description: '读取当前路径的 Git 历史',
          prompt:
            '/dev 根据当前节点路径查看 Git 提交，并说明哪些变更值得核对。',
        },
      ],
      contextChips: [
        {
          token: '#dev',
          label: '开发现场',
          hint: '附带当前项目、节点、记录 ID 和筛选',
        },
      ],
      placeholder: view?.graph?.node?.name
        ? `询问 ${view.graph.node.name} 的代码与运行…`
        : '询问开发工作台的调用、耗时或 Git 记录…',
    };
  }

  if (ws === 'knowledge' && sub === 'doc') {
    const docTitle = ctx?.activeKnowledgeDoc?.title;
    return {
      actions: [
        {
          id: 'kb-summary',
          label: '结构速览',
          description: '读取当前知识库文档并提炼核心脉络与关键术语',
          prompt:
            '请先调用工具读取当前打开的知识库文档，用清晰的层级结构总结核心论点、关键概念与逻辑脉络。',
        },
        {
          id: 'kb-translate',
          label: '翻译存副本',
          description: '完整翻译当前文档并通过新建副本保留原文',
          prompt:
            '请读取当前知识库文档正文，将其翻译为流畅、准确的中文，并通过新建副本（保留原文）提交写入提案让我确认。',
        },
        {
          id: 'kb-concepts',
          label: '提炼概念卡',
          description: '抽取文档中的核心公式、定义与直观例子',
          prompt:
            '请阅读当前知识库文档，提炼其中最重要的 5–8 个核心概念，逐条给出清晰定义、关键公式（如有）与直觉理解。',
        },
        {
          id: 'kb-critique',
          label: '深度审校',
          description: '检查推导细节、模糊表述与可补充之处',
          prompt:
            '请通读当前知识库文档，指出关键推导或表述中容易混淆的点，并补充直观解释或延伸思考。',
        },
      ],
      contextChips: [
        {
          token: '#doc',
          label: '当前文档',
          hint: '直接附带当前知识库文档正文前段',
        },
        { token: '#kb', label: '知识库', hint: '附带知识库文档目录清单' },
      ],
      placeholder: docTitle
        ? `向灵猫提问关于《${docTitle.slice(0, 18)}》的问题…`
        : '让灵猫总结、翻译或分析当前知识库文档…',
    };
  }

  if (ws === 'knowledge') {
    return {
      actions: [
        {
          id: 'kb-overview-search',
          label: '检索知识库',
          description: '按主题快速搜索并汇总相关文档',
          prompt:
            '请帮我检索知识库里最近或最相关的学习文档，梳理成一张主题清单。',
        },
        {
          id: 'kb-overview-review',
          label: '梳理知识体系',
          description: '查看知识库文档结构并提出整理建议',
          prompt:
            '请检索我的知识库文档分布，找出可以合并串联或补充笔记的主题方向。',
        },
      ],
      contextChips: [{ token: '#kb', label: '知识库', hint: '附带知识库目录' }],
      placeholder: '检索知识库、汇总多篇笔记或发起提问…',
    };
  }

  if (ws === 'lab' && sub === 'er') {
    const title = ctx?.activeLab?.title;
    return {
      actions: [
        {
          id: 'er-audit',
          label: '体检 ER 图谱',
          description: '检查外键完整性、孤立表与潜在关系',
          prompt:
            '请读取当前数据库 ER 图谱，全面体检表之间的主外键关系、孤立表、命名一致性与索引设计，并给出改进建议。',
        },
        {
          id: 'er-annotate',
          label: '补全中文注释',
          description: '为 ER 图谱核心表与关键字段生成业务注释',
          prompt:
            '请先读取当前 ER 图谱与表结构，为核心业务表和关键列补充清晰的中文业务注释。',
        },
        {
          id: 'er-sql',
          label: '生成分析 SQL',
          description: '基于当前库表关系设计高价值分析查询',
          prompt:
            '请结合当前 ER 图谱中的核心表结构与关联关系，设计 3 条有研究价值的 SQL 探索查询，并说明每条查询想验证的指标。',
        },
      ],
      contextChips: [
        {
          token: '#data',
          label: '数据源',
          hint: '附带已挂载数据库与文件 Schema',
        },
        { token: '#lab', label: '实验本', hint: '附带当前实验本代码格' },
      ],
      placeholder: title
        ? `向灵猫提问关于 ${title} 的表结构、关系或 SQL…`
        : '让灵猫体检 ER 图谱、生成注释或写分析 SQL…',
    };
  }

  if (ws === 'lab') {
    return {
      actions: [
        {
          id: 'lab-logic-graph',
          label: '生成逻辑图',
          description: '分析代码文件并在右侧展开可定位交互逻辑图',
          prompt:
            '请先调用 datalab_read_notebook 读取当前代码文件的全部单元格与真实行号，再调用 codelab_upsert_logic_graph 生成结构清晰、带精确行号锚定的交互式代码逻辑图谱（含泳道分组、数据流/调用关系与风险注记）。',
        },
        {
          id: 'lab-explain',
          label: '解读实验本',
          description: '读取实时代码格与输出并汇总结论',
          prompt:
            '请先读取当前 Code Lab 实验本的所有单元格与运行输出，梳理实验思路并总结已有结果。',
        },
        {
          id: 'lab-fix',
          label: '排查报错/优化',
          description: '定位异常原因并原地优化代码格',
          prompt:
            '请读取当前实验本的代码与输出，排查潜在报错或性能问题，并在必要时调用工具原地更新代码格后验证运行。',
        },
        {
          id: 'lab-next',
          label: '补全分析格',
          description: '新增统计分析或可视化代码格并执行',
          prompt:
            '请基于当前实验本已有的数据与步骤，新增一个高价值的统计分析或可视化代码格并运行查看结果。',
        },
      ],
      contextChips: [
        { token: '#lab', label: '实验本', hint: '附带实时实验本单元格' },
        { token: '#data', label: '数据源', hint: '附带文件与数据库 Schema' },
        { token: '#env', label: '环境', hint: '附带 Python / R 基座环境' },
      ],
      placeholder: '让灵猫写 SQL/Python/R、修报错或推演实验结果…',
    };
  }

  if (ws === 'math') {
    const vault = loadMathStudioVault();
    const activeExp = vault.experiments.find(
      (e) => e.id === vault.activeExperimentId,
    );
    return {
      actions: [
        {
          id: 'math-step-process-demo',
          label: '矩阵乘法/积分分步推演',
          description:
            '按步骤拆解 I → B → A·B 或微元累积，含残影、点积与预测模式',
          prompt:
            '请调用 math_create_step_process 为我创建一个 2×2 矩阵乘法 A·B 的元认知分步推演（例如 A=[[1,2],[3,4]], B=[[2,0],[1,3]]），在「推演步进」页签逐步演示 I → B → A·B、逐格点积和 B·A 不可交换对比，并用工具返回的精确数值讲解行列式与几何意义。',
        },
        {
          id: 'math-explain-current',
          label: '解读当前实验',
          description: '读取参数、公式与求解结果，讲清几何直觉与推导',
          prompt:
            '请调用 math_studio_get_experiment 读取当前 Math 工坊实验的配置、公式栈与求解结果，结合几何意义与数学定理为我深入解读。',
        },
        {
          id: 'math-compose-deriv',
          label: '符号求导并叠加画板',
          description: 'AST 符号微分并在公式工坊同屏叠加原函数、导数与逼近',
          prompt:
            '请先读取当前实验公式，使用 math_symbolic_diff 计算精确符号导数，再用 math_compose_formula_scene 在公式工坊同屏叠加原函数、导函数与局部逼近曲线。',
        },
        {
          id: 'math-workflow-demo',
          label: '组合实验与 Python 验证',
          description: '一步串联推导、求解、3D/2D 渲染与 Python 科学计算脚本',
          prompt:
            '请使用 math_run_workflow 为我设计一个带自由参数与几何直觉的数学实验（如 SVD 奇异值椭圆、非凸曲面梯度下降对比或隐函数极坐标叠加），并同步调用 math_generate_python_script 生成等价 Python 验证脚本。',
        },
      ],
      contextChips: [
        {
          token: '#math',
          label: '当前数学实验',
          hint: '附带当前实验标题、学科、公式栈与自由参数',
        },
        { token: '#kb', label: '知识库', hint: '结合知识库笔记关联推导' },
      ],
      placeholder: activeExp
        ? `围绕「${activeExp.title.slice(0, 16)}」提问、推导或编排新可视化…`
        : '让灵猫推导符号公式、求解 SVD/梯度下降或组合构建数学实验…',
    };
  }

  if (ws === 'mindmap') {
    const title = ctx?.activeMindmap?.title;
    return {
      actions: [
        {
          id: 'mm-overview',
          label: '梳理全图结构',
          description: '读取当前导图并分析核心框架与薄弱枝节',
          prompt:
            '请读取当前思维导图全文，梳理核心知识主干，并指出哪些分支还可以进一步深化或补充案例。',
        },
        {
          id: 'mm-drill',
          label: '建议下探分支',
          description: '挑出关键概念给出深度扩展子树预览',
          prompt:
            '请读取当前思维导图，找出最核心的一个概念节点，为它提出一段结构清晰、含定义与工程意义的扩展子分支预览。',
        },
        {
          id: 'mm-code',
          label: '校验导图代码',
          description: '检查并试跑当前导图中的代码块',
          prompt:
            '请读取当前思维导图中的代码块，检查逻辑是否正确，必要时直接试跑验证并解释输出。',
        },
      ],
      contextChips: [
        { token: '#map', label: '当前导图', hint: '附带当前思维导图结构' },
        { token: '#kb', label: '知识库', hint: '附带知识库目录' },
      ],
      placeholder: title
        ? `围绕导图《${title.slice(0, 18)}》下探、润色或校验…`
        : '让灵猫读取、扩展或优化当前思维导图…',
    };
  }

  if (ws === 'reader' && sub === 'epub') {
    const title = ctx?.activeBook?.title;
    return {
      actions: [
        {
          id: 'book-chapter',
          label: '精读当前章',
          description: '读取阅读器当前章节并提炼核心要点',
          prompt:
            '请读取电子书阅读器当前所在章节正文，提炼核心论点、关键概念与推导逻辑。',
        },
        {
          id: 'book-note',
          label: '整理伴读笔记',
          description: '将本章精华整理为伴读笔记预览',
          prompt:
            '请读取当前电子书章节与本书已有笔记，整理一段结构清晰的伴读笔记并提交更新预览。',
        },
        {
          id: 'book-galaxy',
          label: '串联全书脉络',
          description: '结合知识星图关联前后章节',
          prompt:
            '请查询本书的知识星图与相关笔记，帮我串联当前章节与全书核心脉络的关系。',
        },
      ],
      contextChips: [
        {
          token: '#chapter',
          label: '当前章',
          hint: '附带阅读器当前章节与摘录',
        },
        { token: '#book', label: '书库', hint: '附带书架匹配书籍' },
      ],
      placeholder: title
        ? `向灵猫提问关于《${title.slice(0, 18)}》当前章节…`
        : '让灵猫伴读当前章节、提炼公式或整理读书笔记…',
    };
  }

  if (ws === 'player') {
    return {
      actions: [
        {
          id: 'player-path',
          label: '规划学习路径',
          description: '围绕主题检索公开课并规划学习星图',
          prompt:
            '请先查看我已有的视频学习路径，结合当前方向帮我规划下一阶段兼具理论与工程实践的视频课程。',
        },
        {
          id: 'player-favs',
          label: '整理收藏视频',
          description: '读取收藏看板并对未分类视频智能归类',
          prompt:
            '请读取我的视频收藏看板，把尚未分类的视频整理到清晰合理的主题分类中并提交预览。',
        },
      ],
      contextChips: [
        { token: '#video', label: '学习路径', hint: '附带视频学习路径清单' },
      ],
      placeholder: '让灵猫搜索优质课程、规划学习路径或整理收藏…',
    };
  }

  if (ws === 'exams') {
    return {
      actions: [
        {
          id: 'exam-review',
          label: '错题归因分析',
          description: '读取近期试卷记录并归纳薄弱知识点',
          prompt:
            '请读取我的试卷清单与最近一份试卷详情，分析错题原因与最需要巩固的知识盲区。',
        },
        {
          id: 'exam-plan',
          label: '生成复习清单',
          description: '结合错题与薄弱项制定针对性复习计划',
          prompt:
            '请汇总试卷中心的整体掌握情况，帮我排出一份高优先级的复习清单。',
        },
      ],
      contextChips: [
        { token: '#exam', label: '试卷中心', hint: '附带已保存试卷清单' },
      ],
      placeholder: '让灵猫剖析错题、推导解析或安排复习…',
    };
  }

  if (ws === 'literature') {
    return {
      actions: [
        {
          id: 'lit-overview',
          label: '论文库速览',
          description: '检索并按主题整理已收藏论文',
          prompt:
            '请检索我的本地论文库，按研究主题与阅读状态梳理成结构化阅读清单。',
        },
        {
          id: 'lit-connect',
          label: '关联知识笔记',
          description: '查找与论文库相关的知识库笔记',
          prompt:
            '请结合论文库和知识库，帮我找出哪些已收藏论文还没有对应的深入阅读笔记。',
        },
      ],
      contextChips: [
        { token: '#paper', label: '论文库', hint: '附带已收藏论文清单' },
        { token: '#kb', label: '知识库', hint: '附带知识库目录' },
      ],
      placeholder: '让灵猫检索论文库、提炼方法论或对比文献…',
    };
  }

  if (ws === 'feed') {
    return {
      actions: [
        {
          id: 'feed-current',
          label: '精读当前订阅',
          description: '读取当前打开的 RSS 文章并提炼要点',
          prompt:
            '请读取当前选中的 RSS 订阅文章，用简明中文提炼核心观点、论据与值得记录的洞见。',
        },
        {
          id: 'feed-list',
          label: '盘点订阅源',
          description: '查看当前订阅列表并梳理信息源结构',
          prompt: '请列出我当前的 RSS 订阅源并按领域分类总结。',
        },
      ],
      contextChips: [],
      placeholder: '让灵猫总结当前订阅文章或管理 RSS 源…',
    };
  }

  if (ws === 'terminal') {
    const pane = ctx?.activePage?.paneIndex ?? 1;
    return {
      actions: [
        {
          id: 'term-diag',
          label: '诊断终端报错',
          description: '读取终端窗格近期输出并定位根因',
          prompt:
            '请读取当前终端窗格的近期输出，分析报错根因并给出安全可确认的修复命令提案。',
        },
      ],
      contextChips: [
        {
          token: '#last-error',
          label: '报错现场',
          hint: '附带终端尾部报错文本',
        },
        {
          token: '#pane:' + pane,
          label: '窗格 ' + pane,
          hint: '附带当前终端窗格输出',
        },
      ],
      placeholder: '让灵猫排查命令报错或拟定安全终端命令…',
    };
  }

  if (ws) {
    const label =
      ctx?.activePage?.label ?? (sub === 'pdf' ? 'PDF' : '当前页面');
    return {
      actions: [
        {
          id: 'page-context',
          label: '梳理当前页面',
          description: '根据当前选择和可用信息给出下一步建议',
          prompt:
            '请先读取当前页面状态，结合当前选择建议下一步操作。缺少正文时请说明需要我补充什么。',
        },
      ],
      contextChips:
        ws === 'editor' && sub === 'data'
          ? [{ token: '#data', label: '数据源', hint: '附带数据与数据库连接' }]
          : [],
      placeholder: '围绕' + label + '提问…',
    };
  }

  return {
    actions: [
      {
        id: 'gen-kb',
        label: '检索知识库',
        description: '跨模块搜索笔记与思维导图',
        prompt: '请帮我检索知识库里最近更新的笔记，快速回顾核心主题。',
      },
      {
        id: 'gen-data',
        label: '查看数据源',
        description: '列出已挂载的数据文件与数据库连接',
        prompt: '请查看当前数据实验室已挂载的数据文件与数据库连接概况。',
      },
    ],
    contextChips: [
      { token: '#doc', label: '当前文档', hint: '附带当前知识库文档' },
      { token: '#data', label: '数据源', hint: '附带数据与数据库连接' },
      { token: '#lab', label: '实验本', hint: '附带实验本代码格' },
    ],
    placeholder: '随时向灵猫提问，支持 /命令 与 #资源 引用…',
  };
}

/**
 * Selects ordered OpenAI-style tool definitions for the current page or an explicit all-tools request.
 */
export function selectCatAgentToolDefinitions(
  slashCommand: string | null,
  promptText: string,
  options: {
    workspaceContext?: AgentWorkspaceContextSnapshot | null;
    scopeMode: AgentToolScopeMode;
    mentions?: ReadonlyArray<{ tag: string }>;
  },
): AgentToolDefinition[] {
  const orderedNames = selectTerminalAgentToolNames(slashCommand, promptText, {
    workspaceContext: options.workspaceContext,
    scopeMode: options.scopeMode,
    mentions: options.mentions,
    includeCliDelegate: options.scopeMode === 'all',
  });
  return agentToolDefinitionsNamed(orderedNames);
}

/**
 * Resolves explicit `#mentions` inside the Cat Agent Bubble into read-only context envelopes.
 */
export async function resolveCatMentionEnvelopes(
  mentions: ReadonlyArray<{ raw: string; tag: string; arg?: string }>,
  bridge?: TerminalWorkspaceBridge,
): Promise<{ contextLines: string[]; summaryLabels: string[] }> {
  const contextLines: string[] = [];
  const summaryLabels: string[] = [];

  for (const m of mentions) {
    if (m.tag === '#dev') {
      const evidence = await bridge?.capabilities?.readDevelopment?.(
        'context',
        {},
      );
      if (evidence) {
        contextLines.push(
          `【开发工作台】\n${JSON.stringify(evidence).slice(0, 4000)}`,
        );
        summaryLabels.push('开发现场');
      }
    } else if (m.tag === '#doc') {
      const liveDoc =
        bridge?.capabilities?.readCurrentKnowledgeDocument?.() ?? null;
      if (liveDoc) {
        const limit = 8_000;
        const totalChars = liveDoc.markdown.length;
        const totalLines = liveDoc.markdown
          ? liveDoc.markdown.split(/\r?\n/).length
          : 0;
        const snippet = liveDoc.markdown.slice(0, limit);
        const more =
          totalChars > limit
            ? `\n\n[正文尚余 ${(totalChars - limit).toLocaleString()} 字，可调用 knowledge_get_current_document(offset=${limit}) 继续读取]`
            : '';
        contextLines.push(
          `[#doc 当前知识库文档: 《${liveDoc.title}》 (${liveDoc.relativePath ?? '草稿'} · ${totalLines} 行 · ${totalChars.toLocaleString()} 字)]\n${snippet}${more}`,
        );
        summaryLabels.push(`#doc ${liveDoc.title.slice(0, 12)}`);
      }
    } else if (m.tag === '#kb') {
      const q = (m.arg ?? '').replace(/_/g, ' ').toLowerCase();
      const docs = (bridge?.documents ?? [])
        .filter((d) => !q || d.title.toLowerCase().includes(q))
        .slice(0, 10);
      const openDoc = bridge?.workspaceContext?.activeKnowledgeDoc;
      const openInfo = openDoc
        ? `当前打开知识库文档：《${openDoc.title}》（${openDoc.relativePath ?? '草稿'}）`
        : '';
      contextLines.push(
        `[#kb 知识库]\n${openInfo}\n${docs.map((d) => `- [${d.category}] ${d.title} (${d.relativePath})`).join('\n')}`,
      );
      summaryLabels.push(m.raw);
    } else if (m.tag === '#map' && bridge?.capabilities?.getCurrentMindmap) {
      try {
        const mm = bridge.capabilities.getCurrentMindmap();
        contextLines.push(
          `[#map 当前导图: ${mm.title} (revision=${mm.revision})]\n${mm.markdown.slice(0, 3200)}`,
        );
        summaryLabels.push('#map');
      } catch {
        // ignore
      }
    } else if (m.tag === '#data') {
      const files = loadDataLabFiles();
      const conns = loadDataLabConnections();
      const fileLines = files.map(
        (f) =>
          `- 文件 \`${f.alias}\` (${f.format.toUpperCase()}): \`${f.path}\``,
      );
      const connLines = conns.map(
        (c) =>
          `- 数据库 \`${c.name}\` (id=${c.id}, ${c.dbType.toUpperCase()}): ${(c.tables ?? []).map((t) => t.name).join(', ') || '未加载'}`,
      );
      contextLines.push(
        `[#data 数据源]\n${[...fileLines, ...connLines].join('\n') || '暂未挂载数据源'}`,
      );
      summaryLabels.push('#data');
    } else if (m.tag === '#math') {
      const vault = loadMathStudioVault();
      const exp =
        vault.experiments.find((e) => e.id === vault.activeExperimentId) ??
        vault.experiments[0];
      if (exp) {
        const exprLines = (exp.formulaExpressions ?? [])
          .filter((item) => item.raw.trim())
          .map(
            (item, i) =>
              `  ${i + 1}. ${item.raw} (${item.visible ? '显' : '隐'})`,
          )
          .join('\n');
        const paramStr = (exp.formulaParams ?? [])
          .map((p) => `${p.name}=${p.value}`)
          .join(', ');
        contextLines.push(
          `[#math 当前数学实验: 《${exp.title}》 (id=${exp.id}, 领域=${MATH_DOMAIN_BY_KIND[exp.domain].label}, 视图=${exp.middleTab ?? 'lab'})]\n公式栈:\n${exprLines || '  (空)'}\n参数: ${paramStr || '无'}\n笔记: ${exp.notes || '无'}`,
        );
        summaryLabels.push(`#math ${exp.title.slice(0, 12)}`);
      }
    } else if (m.tag === '#lab') {
      const liveBridge = getCodeLabLiveBridge();
      const snap =
        (liveBridge ? await liveBridge.readNotebook() : null) ??
        readCodeLabNotebookSnapshot();
      if (snap) {
        const summary = snap.cells
          .map(
            (c) =>
              `### Cell #${c.index} (${c.kind === 'markdown' ? 'MD' : c.language.toUpperCase()})\n${c.source.slice(0, 800)}`,
          )
          .join('\n\n');
        contextLines.push(
          `[#lab 实验本: ${snap.title} (${snap.cells.length} 格)]\n${summary.slice(0, 5000)}`,
        );
        summaryLabels.push('#lab');
      }
    } else if (
      m.tag === '#chapter' &&
      bridge?.capabilities?.readCurrentEpubChapter
    ) {
      try {
        const ch = await bridge.capabilities.readCurrentEpubChapter();
        contextLines.push(
          `[#chapter 《${ch.bookTitle}》 · ${ch.sectionLabel}]\n${ch.text.slice(0, 3500)}`,
        );
        summaryLabels.push('#chapter');
      } catch {
        // ignore
      }
    } else if (m.tag === '#book') {
      const q = (m.arg ?? '').replace(/_/g, ' ').toLowerCase();
      const matched = (bridge?.books ?? []).filter(
        (b) => !q || b.title.toLowerCase().includes(q),
      );
      if (matched.length > 0) {
        contextLines.push(
          `[#book 书架]\n${matched
            .slice(0, 8)
            .map((b) => `- 《${b.title}》 (${b.relativePath})`)
            .join('\n')}`,
        );
        summaryLabels.push(m.raw);
      }
    } else if (m.tag === '#exam') {
      try {
        const exams = await epubApi.listExams({ bookKey: null });
        contextLines.push(
          `[#exam 试卷 (${exams.length} 份)]\n${exams
            .slice(0, 6)
            .map((e) => `- ${e.id}: 《${e.bookTitle}》${e.sourceSectionLabel}`)
            .join('\n')}`,
        );
        summaryLabels.push('#exam');
      } catch {
        // ignore
      }
    } else if (m.tag === '#video') {
      try {
        const overview = await playerApi.overview();
        contextLines.push(
          `[#video 学习路径 (${overview.learningPaths.length} 条)]\n${overview.learningPaths
            .slice(0, 6)
            .map((lp) => `- ${lp.title} (${lp.nodeCount} 节点)`)
            .join('\n')}`,
        );
        summaryLabels.push('#video');
      } catch {
        // ignore
      }
    } else if (m.tag === '#paper') {
      try {
        const papers = await literatureApi.list({});
        contextLines.push(
          `[#paper 论文库 (${papers.length} 篇)]\n${papers
            .slice(0, 6)
            .map((p) => `- ${p.title} (${p.year ?? '-'})`)
            .join('\n')}`,
        );
        summaryLabels.push('#paper');
      } catch {
        // ignore
      }
    } else if (m.tag === '#last-error') {
      const errText = readCrossWorkspaceLastError(
        bridge?.workspaceContext?.targetWorkspace,
      );
      if (errText) {
        contextLines.push(`[#last-error 最近报错]\n${errText.slice(0, 3000)}`);
        summaryLabels.push('#last-error');
      }
    } else if (m.tag === '#pane') {
      const num = Number(
        m.arg || bridge?.workspaceContext?.activePage?.paneIndex || 1,
      );
      if (num >= 1 && num <= 4) {
        const snap = readCrossWorkspacePaneText(
          num,
          60,
          bridge?.workspaceContext?.targetWorkspace,
        );
        if (snap) {
          contextLines.push(
            `[#pane:${num} · ${snap.title}]\n${snap.text.slice(0, 3000)}`,
          );
          summaryLabels.push(`#pane:${num}`);
        }
      }
    }
  }

  return { contextLines, summaryLabels };
}
