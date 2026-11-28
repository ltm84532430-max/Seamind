import { getCodeLabLiveBridge } from '../../terminal/codelab-live-bridge';
import { exportErToMermaid } from '../../terminal/db-er-codec';
import { mergeLiveSchemaIntoEr } from '../../terminal/db-er-infer';
import {
  ER_CARD_WIDTH,
  ER_NOTE_COLORS,
  ER_SCHEMA_PALETTE,
  estimateTableCardHeight,
  loadErOverlay,
  makeErEntityId,
  OFFLINE_ER_CONNECTION_ID,
  saveErOverlay,
  type ErCardinality,
  type ErRelation,
} from '../../terminal/db-er-model';
import {
  terminalApi,
  type DataDbConnectionInput,
} from '../../terminal/terminal-api';
import {
  CODELAB_AGENT_PUSH_EVENT,
  formatTableToMarkdown,
  loadCodeLabCollection,
  loadCustomEnvPaths,
  loadDataLabBaseProfile,
  loadDataLabConnections,
  loadDataLabFiles,
  readCodeLabNotebookSnapshot,
  type CodeLabAgentPushPayload,
} from '../../terminal/terminal-codelab-model';
import {
  auditGraphDrift,
  buildValidatedAgentLogicGraph,
  dispatchLocateCodeAnchor,
  getLogicGraph,
  makeLogicGraphOwnerKey,
  openLogicGraphDock,
  saveLogicGraph,
  setLogicGraphFocusedNode,
  type AgentLogicGraphPayload,
  type CodeLogicAnchorCellInput,
  type CodeLogicGraphScope,
} from '../../terminal/logic-graph';
import type { TerminalCodeLabLanguage } from '../../terminal/terminal-types';
import type { AgentToolResult, ToolHandler } from '../tool-api';
import type { AgentToolDescriptor } from '../types';
import { assertOnlyKeys, requireString, schema } from './parse';

const ALLOWED_CELL_LANGUAGES = [
  'python',
  'sql',
  'r',
  'c',
  'cpp',
  'markdown',
] as const;

type CellLanguageArg = (typeof ALLOWED_CELL_LANGUAGES)[number];

function parseOptionalString(
  input: Record<string, unknown>,
  key: string,
  maxLength = 500,
): string | undefined {
  const raw = input[key];
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  return trimmed.slice(0, maxLength);
}

function parseOptionalPositiveInt(
  input: Record<string, unknown>,
  key: string,
  max = 10_000,
): number | undefined {
  const raw = input[key];
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return undefined;
  const n = Math.floor(raw);
  if (n < 1 || n > max) return undefined;
  return n;
}

function isCellLanguageArg(value: string): value is CellLanguageArg {
  return (ALLOWED_CELL_LANGUAGES as readonly string[]).includes(value);
}

export const datalabToolCatalog: AgentToolDescriptor[] = [
  {
    version: 1,
    name: 'code_run_python',
    description:
      '在用户固定的默认 Python/Anaconda 基座（持久会话，自动预注入 sm_load/sm_save/sm_sql/SEAMIND_FILES 与中文字体）中执行 Python 代码，返回 stdout/stderr、表达式结果、活跃变量及保存的图表文件路径。',
    permission: 'read',
    inputSchema: schema(
      {
        code: {
          type: 'string',
          minLength: 1,
          maxLength: 16_000,
          description: '待执行的 Python 源码',
        },
        condaEnv: {
          type: 'string',
          maxLength: 120,
          description: '可选：覆盖默认基座，指定 Anaconda 环境名（如 base）',
        },
        pythonPath: {
          type: 'string',
          maxLength: 500,
          description: '可选：覆盖默认基座，指定本地 python.exe 绝对路径',
        },
        resetSession: {
          type: 'boolean',
          description: '可选：设为 true 以清空持久 Python 会话变量',
        },
      },
      ['code'],
    ),
  },
  {
    version: 1,
    name: 'datalab_list_sources',
    description:
      '获取数据实验室的永久默认基座配置（指定 Python/R 路径、默认数据库与稳定库基线）、跨语言共享数据总线（Parquet 中间表与图表产物）、已挂载数据文件（CSV/Parquet/JSON/Excel）、数据库连接及实验本清单。',
    permission: 'read',
    inputSchema: schema({
      includeEnvs: {
        type: 'boolean',
        description: '是否同时扫描本地 Anaconda/Python 与 R 环境（默认 true）',
      },
    }),
  },
  {
    version: 1,
    name: 'datalab_inspect_file',
    description:
      '探查本地数据文件（CSV/TSV/Parquet/JSON/JSONL/Excel/SQLite）的完整字段 Schema、类型、总行数与前若干行数据预览。支持传文件绝对路径或已挂载别名。',
    permission: 'read',
    inputSchema: schema(
      {
        pathOrAlias: {
          type: 'string',
          minLength: 1,
          maxLength: 600,
          description: '文件绝对路径，或左侧「数据」面板中已挂载的文件别名',
        },
        maxRows: {
          type: 'integer',
          minimum: 1,
          maximum: 100,
        },
        pythonPath: {
          type: 'string',
          maxLength: 500,
        },
      },
      ['pathOrAlias'],
    ),
  },
  {
    version: 1,
    name: 'datalab_inspect_db',
    description:
      '实时探测已连接数据库（PostgreSQL/DuckDB/SQLite/MySQL）的全量多 Schema 表/视图/物化视图清单、估算行数、磁盘体积、主键、外键拓扑、表注释与字段定义（零全表扫描）。',
    permission: 'read',
    inputSchema: schema({
      connectionId: {
        type: 'string',
        maxLength: 160,
        description:
          '可选：数据库连接 ID、名称或库名（如 FED）；留空则使用默认研究库或首个已连接库',
      },
      schema: {
        type: 'string',
        maxLength: 120,
        description: '可选：仅筛选指定 Schema（如 fred）',
      },
    }),
  },
  {
    version: 1,
    name: 'datalab_profile_table',
    description:
      '对单张数据库表进行轻量只读科研剖析：返回精确列类型、主键、外键、索引、估算行数与体积、pg_stats 空值率/基数估计/高频值/值域分布及前若干行样本（零全表扫描，适合百万行大表）。',
    permission: 'read',
    inputSchema: schema(
      {
        tableName: {
          type: 'string',
          minLength: 1,
          maxLength: 200,
          description: '目标表名（支持 schema.table 或仅 table）',
        },
        schema: {
          type: 'string',
          maxLength: 120,
          description: '可选：Schema 名（如 fred）',
        },
        connectionId: {
          type: 'string',
          maxLength: 160,
          description: '可选：数据库连接 ID、名称或库名；留空使用默认连接',
        },
        sampleRows: {
          type: 'integer',
          minimum: 0,
          maximum: 20,
          description: '可选：抽样返回行数（默认 5）',
        },
      },
      ['tableName'],
    ),
  },
  {
    version: 1,
    name: 'datalab_er_get_diagram',
    description:
      '读取指定数据库连接（或离线建模草图）的完整 ER 图谱拓扑：包含多 Schema 表结构、估算行数、主键、物理外键、已采纳的逻辑关联、自动推断的隐式关联、自定义 Enum/复合类型、用户/Agent 本地中文批注、领域分区、画布便签、双维体检 Issues，以及可选 Mermaid erDiagram 源码。',
    permission: 'read',
    inputSchema: schema({
      connectionId: {
        type: 'string',
        maxLength: 160,
        description:
          '可选：数据库连接 ID、名称、库名（如 FED）或 "__offline__"；留空使用默认库或首个已连接库',
      },
      includeMermaid: {
        type: 'boolean',
        description: '可选：是否附带 Mermaid erDiagram 代码（默认 true）',
      },
    }),
  },
  {
    version: 1,
    name: 'datalab_er_annotate',
    description:
      '为数据库的本地 ER 图谱叠加层写入中文业务别名、表/字段研究释义、逻辑关联连线（虚线）、领域分区（Subject Areas）、研究便签或挂载本地 Parquet 文件到画布；所有修改仅保存在本地研究叠加层，绝不改动只读数据库，并实时同步到左侧 ER 图谱画布。',
    permission: 'read',
    inputSchema: schema({
      connectionId: {
        type: 'string',
        maxLength: 160,
        description:
          '可选：数据库连接 ID、名称、库名或 "__offline__"；留空使用默认库',
      },
      tableAnnotations: {
        type: 'array',
        maxItems: 40,
        items: {
          type: 'object',
          properties: {
            tableId: {
              type: 'string',
              minLength: 1,
              maxLength: 200,
              description: '表标识（如 fred.observations 或 table_name）',
            },
            alias: { type: 'string', maxLength: 120 },
            note: { type: 'string', maxLength: 1000 },
            color: { type: 'string', maxLength: 32 },
          },
          required: ['tableId'],
        },
      },
      columnAnnotations: {
        type: 'array',
        maxItems: 80,
        items: {
          type: 'object',
          properties: {
            tableId: { type: 'string', minLength: 1, maxLength: 200 },
            columnName: { type: 'string', minLength: 1, maxLength: 120 },
            note: { type: 'string', minLength: 1, maxLength: 400 },
          },
          required: ['tableId', 'columnName', 'note'],
        },
      },
      addLogicalRelations: {
        type: 'array',
        maxItems: 30,
        items: {
          type: 'object',
          properties: {
            sourceTableId: { type: 'string', minLength: 1, maxLength: 200 },
            sourceColumn: { type: 'string', minLength: 1, maxLength: 120 },
            targetTableId: { type: 'string', minLength: 1, maxLength: 200 },
            targetColumn: { type: 'string', minLength: 1, maxLength: 120 },
            cardinality: {
              type: 'string',
              enum: ['1:1', '1:N', 'N:1', 'N:M', '0:1', '0:N'],
            },
            note: { type: 'string', maxLength: 300 },
          },
          required: [
            'sourceTableId',
            'sourceColumn',
            'targetTableId',
            'targetColumn',
          ],
        },
      },
      addSubjectAreas: {
        type: 'array',
        maxItems: 12,
        items: {
          type: 'object',
          properties: {
            name: { type: 'string', minLength: 1, maxLength: 120 },
            tableIds: {
              type: 'array',
              items: { type: 'string', maxLength: 200 },
              maxItems: 50,
            },
            note: { type: 'string', maxLength: 300 },
            color: { type: 'string', maxLength: 32 },
          },
          required: ['name'],
        },
      },
      addNotes: {
        type: 'array',
        maxItems: 12,
        items: {
          type: 'object',
          properties: {
            title: { type: 'string', minLength: 1, maxLength: 120 },
            content: { type: 'string', minLength: 1, maxLength: 2000 },
            color: { type: 'string', maxLength: 32 },
          },
          required: ['title', 'content'],
        },
      },
      pinLocalFiles: {
        type: 'array',
        maxItems: 12,
        items: { type: 'string', minLength: 1, maxLength: 120 },
        description: '可选：将已挂载的本地 Parquet/CSV 文件别名钉到 ER 画布上',
      },
    }),
  },
  {
    version: 1,
    name: 'datalab_query_sql',
    description:
      '以强制只读模式执行 SQL 检索已挂载文件、会话共享总线表或已连接的 SQLite/DuckDB/PostgreSQL/MySQL 数据库；支持 DuckDB 联邦 ATTACH 跨库 JOIN 本地 Parquet；可选通过 saveAsTable 将完整结果以 Parquet 写入跨语言总线供 Python/R 调用 sm_load() 读取。',
    permission: 'read',
    inputSchema: schema(
      {
        sql: {
          type: 'string',
          minLength: 1,
          maxLength: 16_000,
          description: '待执行的只读 SQL 语句',
        },
        connectionId: {
          type: 'string',
          maxLength: 160,
          description:
            '可选：数据库连接 ID、名称或库名；留空则使用本地文件/DuckDB 联邦总线或默认基座数据库',
        },
        attachDbIds: {
          type: 'array',
          items: { type: 'string', maxLength: 160 },
          maxItems: 6,
          description:
            '可选（仅本地 DuckDB 模式）：指定要以只读模式 ATTACH 的数据库 ID/名称/库名列表，支持单条 SQL 直接 JOIN 本地 Parquet 与 PostgreSQL',
        },
        saveAsTable: {
          type: 'string',
          maxLength: 80,
          description:
            '可选：将查询结果以 Parquet 保存为共享总线表名（Python/R 可立即 sm_load）',
        },
        maxRows: {
          type: 'integer',
          minimum: 1,
          maximum: 500,
        },
        page: {
          type: 'integer',
          minimum: 1,
          maximum: 10000,
        },
        pythonPath: {
          type: 'string',
          maxLength: 500,
        },
      },
      ['sql'],
    ),
  },
  {
    version: 1,
    name: 'datalab_run_r',
    description:
      '在用户固定的默认 R 基座（持久会话，自动预注入 sm_load/sm_save/sm_tables 与中文字体）中执行 R 统计与绘图代码，返回 stdout、data.frame 表格、变量摘要及保存的图表路径。',
    permission: 'read',
    inputSchema: schema(
      {
        code: {
          type: 'string',
          minLength: 1,
          maxLength: 16_000,
          description: '待执行的 R 语言源码',
        },
        rscriptPath: {
          type: 'string',
          maxLength: 500,
          description: '可选：覆盖默认基座，指定 Rscript 可执行文件路径',
        },
        resetSession: {
          type: 'boolean',
          description: '可选：设为 true 以清空持久 R 会话变量',
        },
      },
      ['code'],
    ),
  },
  {
    version: 1,
    name: 'datalab_read_notebook',
    description:
      '实时读取当前可见（或指定标题/ID）的代码实验本中所有单元格与复合分析区块，返回每个格子的 cellId、index（从 1 开始）、groupId、groupTitle、语言、源码、运行状态与输出。修改或运行左侧代码块前先调用此工具获取 cellId/groupId。',
    permission: 'read',
    inputSchema: schema({
      fileId: { type: 'string', maxLength: 160 },
      title: { type: 'string', maxLength: 200 },
    }),
  },
  {
    version: 1,
    name: 'datalab_push_cell',
    description:
      '向当前可见的代码实验本窗口追加一个新单元格或嵌套语言分区（支持 sql / python / r / c / cpp / markdown），等待写入并返回真实的 cellId 与 cellIndex；传相同的 groupId 与 groupTitle 会归入同一个「复合分析区块」。若要原地修改已有代码格，请改用 datalab_update_cell。',
    permission: 'read',
    inputSchema: schema(
      {
        language: {
          type: 'string',
          enum: ['python', 'sql', 'r', 'c', 'cpp', 'markdown'],
        },
        source: {
          type: 'string',
          minLength: 1,
          maxLength: 20_000,
          description: '单元格源码或 Markdown 文本',
        },
        autoRun: {
          type: 'boolean',
          description: '插入后是否立即执行并等待返回输出（默认 false）',
        },
        sqlConnectionId: {
          type: 'string',
          maxLength: 160,
          description: '仅 sql 单元格：可选指定目标数据库连接 ID',
        },
        sqlResultVar: {
          type: 'string',
          maxLength: 80,
          description: '仅 sql 单元格：可选自动写入共享总线的表/变量名',
        },
        groupId: {
          type: 'string',
          maxLength: 80,
          description:
            '可选：复合分析区块 ID，相同 groupId 的 SQL/Python/R/Markdown 会嵌套在同一个分析区块内',
        },
        groupTitle: {
          type: 'string',
          maxLength: 120,
          description: '可选：复合分析区块标题',
        },
        afterCellId: {
          type: 'string',
          maxLength: 120,
          description: '可选：插入到指定 cellId 之后',
        },
        fileId: { type: 'string', maxLength: 160 },
        title: { type: 'string', maxLength: 200 },
      },
      ['language', 'source'],
    ),
  },
  {
    version: 1,
    name: 'datalab_update_cell',
    description:
      '原地修改/填充当前可见实验本中已有的代码块或复合分析区块内的指定分区。可通过 cellId、cellIndex（从 1 开始）或 groupId + matchLanguage 精准定位目标格，支持更新源码、语言、SQL 绑定与归属区块，并可设 autoRun=true 立即运行并拿回真实结果。',
    permission: 'read',
    inputSchema: schema({
      cellId: {
        type: 'string',
        maxLength: 120,
        description: '目标单元格 ID（来自 datalab_read_notebook）',
      },
      cellIndex: {
        type: 'integer',
        minimum: 1,
        maximum: 1000,
        description: '可选：按 1-based 序号定位目标单元格',
      },
      groupId: {
        type: 'string',
        maxLength: 80,
        description:
          '可选：按复合分析区块 ID 定位（可配合 matchLanguage 指定其中的 sql/python/r/markdown 分区）',
      },
      matchLanguage: {
        type: 'string',
        enum: ['python', 'sql', 'r', 'c', 'cpp', 'markdown'],
        description: '可选：与 groupId 搭配，锁定该区块内的指定语言分区',
      },
      source: {
        type: 'string',
        maxLength: 20_000,
        description: '新的单元格源码或 Markdown 注释内容',
      },
      language: {
        type: 'string',
        enum: ['python', 'sql', 'r', 'c', 'cpp', 'markdown'],
        description: '可选：切换目标单元格的语言或转为 markdown',
      },
      sqlConnectionId: { type: 'string', maxLength: 160 },
      sqlResultVar: { type: 'string', maxLength: 80 },
      newGroupId: { type: 'string', maxLength: 80 },
      newGroupTitle: { type: 'string', maxLength: 120 },
      autoRun: {
        type: 'boolean',
        description: '修改后是否立即运行该格并等待返回真实输出（默认 false）',
      },
      fileId: { type: 'string', maxLength: 160 },
      title: { type: 'string', maxLength: 200 },
    }),
  },
  {
    version: 1,
    name: 'datalab_run_cell',
    description:
      '直接运行当前可见实验本中的单个代码块（cellId / cellIndex）、整块复合分析区块（groupId，按分区顺序执行并自动激活虚拟环境）或全部单元格（runAll=true），等待执行完成并返回真实输出、表格、图表与报错信息。',
    permission: 'read',
    inputSchema: schema({
      cellId: { type: 'string', maxLength: 120 },
      cellIndex: { type: 'integer', minimum: 1, maximum: 1000 },
      groupId: {
        type: 'string',
        maxLength: 80,
        description: '按复合分析区块 ID 顺序运行该区块内全部代码分区',
      },
      runAll: {
        type: 'boolean',
        description: '设为 true 时从上到下运行整个实验本',
      },
      fileId: { type: 'string', maxLength: 160 },
      title: { type: 'string', maxLength: 200 },
    }),
  },
  {
    version: 1,
    name: 'datalab_delete_cell',
    description:
      '删除当前可见实验本中的指定单元格（cellId / cellIndex）或清理整个复合分析区块（groupId）。',
    permission: 'read',
    inputSchema: schema({
      cellId: { type: 'string', maxLength: 120 },
      cellIndex: { type: 'integer', minimum: 1, maximum: 1000 },
      groupId: { type: 'string', maxLength: 80 },
      fileId: { type: 'string', maxLength: 160 },
      title: { type: 'string', maxLength: 200 },
    }),
  },
  {
    version: 1,
    name: 'codelab_get_logic_graph',
    description:
      '读取当前打开的代码实验本/代码文件已绑定的交互式代码逻辑图谱（含节点、边、源码行锚点与漂移状态）。',
    permission: 'read',
    inputSchema: schema({
      fileId: { type: 'string', maxLength: 160 },
      title: { type: 'string', maxLength: 200 },
      scope: { type: 'string', enum: ['file', 'group', 'cell'] },
      scopeGroupId: { type: 'string', maxLength: 120 },
      scopeCellId: { type: 'string', maxLength: 120 },
    }),
  },
  {
    version: 1,
    name: 'codelab_upsert_logic_graph',
    description:
      '为当前代码实验本/代码文件或指定复合分析区块（scope="group", scopeGroupId）生成或更新带源码行号精准锚定的交互式代码逻辑图谱（强绑定到该源码对象），并自动在右侧栏或右侧下窗口展开。请先调用 datalab_read_notebook 获取真实 cellId、groupId 与行号后再调用本工具。',
    permission: 'read',
    inputSchema: schema(
      {
        fileId: { type: 'string', maxLength: 160 },
        title: { type: 'string', maxLength: 200 },
        direction: { type: 'string', enum: ['TB', 'LR'] },
        scope: { type: 'string', enum: ['file', 'group', 'cell'] },
        scopeGroupId: { type: 'string', maxLength: 120 },
        scopeCellId: { type: 'string', maxLength: 120 },
        groups: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              id: { type: 'string', maxLength: 80 },
              title: { type: 'string', maxLength: 80 },
              subtitle: { type: 'string', maxLength: 120 },
              color: { type: 'string', maxLength: 24 },
            },
            required: ['id', 'title'],
          },
        },
        nodes: {
          type: 'array',
          minItems: 1,
          maxItems: 60,
          items: {
            type: 'object',
            properties: {
              id: { type: 'string', maxLength: 80 },
              kind: {
                type: 'string',
                enum: [
                  'source',
                  'cte',
                  'function',
                  'transform',
                  'branch',
                  'loop',
                  'bus',
                  'sink',
                  'guard',
                ],
              },
              groupId: { type: 'string', maxLength: 80 },
              title: { type: 'string', maxLength: 60 },
              summary: { type: 'string', maxLength: 160 },
              cellId: { type: 'string', maxLength: 120 },
              cellIndex: { type: 'integer', minimum: 1, maximum: 1000 },
              startLine: { type: 'integer', minimum: 1, maximum: 50000 },
              endLine: { type: 'integer', minimum: 1, maximum: 50000 },
              symbolName: { type: 'string', maxLength: 120 },
              inputs: {
                type: 'array',
                items: { type: 'string', maxLength: 80 },
              },
              outputs: {
                type: 'array',
                items: { type: 'string', maxLength: 80 },
              },
              complexityHint: {
                type: 'string',
                enum: ['low', 'medium', 'high'],
              },
              riskNote: { type: 'string', maxLength: 160 },
            },
            required: ['id', 'title', 'startLine'],
          },
        },
        edges: {
          type: 'array',
          maxItems: 160,
          items: {
            type: 'object',
            properties: {
              sourceNodeId: { type: 'string', maxLength: 80 },
              targetNodeId: { type: 'string', maxLength: 80 },
              kind: {
                type: 'string',
                enum: [
                  'data_flow',
                  'control_flow',
                  'call',
                  'bus_transfer',
                  'branch_true',
                  'branch_false',
                ],
              },
              label: { type: 'string', maxLength: 40 },
              contractNote: { type: 'string', maxLength: 180 },
            },
            required: ['sourceNodeId', 'targetNodeId'],
          },
        },
      },
      ['nodes'],
    ),
  },
  {
    version: 1,
    name: 'codelab_focus_logic_node',
    description:
      '高亮交互式代码逻辑图中的指定节点，并同步将左侧代码编辑器精准滚动与高亮到该节点绑定的源码行区间。',
    permission: 'read',
    inputSchema: schema(
      {
        nodeId: { type: 'string', minLength: 1, maxLength: 80 },
        fileId: { type: 'string', maxLength: 160 },
        title: { type: 'string', maxLength: 200 },
        scope: { type: 'string', enum: ['file', 'group', 'cell'] },
        scopeGroupId: { type: 'string', maxLength: 120 },
        scopeCellId: { type: 'string', maxLength: 120 },
        focusEditor: { type: 'boolean' },
      },
      ['nodeId'],
    ),
  },
];

export const DATALAB_TOOL_NAMES = datalabToolCatalog.map((tool) => tool.name);

let sharedAgentPyKernel: {
  kernelId: string;
  pythonPath: string | null;
} | null = null;

let sharedAgentRKernel: {
  kernelId: string;
  rscriptPath: string | null;
} | null = null;

async function syncAgentDataBusContext() {
  const baseProfile = loadDataLabBaseProfile();
  const files = loadDataLabFiles();
  const conns = loadDataLabConnections();
  return terminalApi
    .syncDataBusContext({
      sessionId: 'default',
      mountedFiles: files.map((f) => ({
        alias: f.alias,
        path: f.path,
        format: f.format,
      })),
      dbConnections: conns.map((c) => ({
        id: c.id,
        name: c.name,
        dbType: c.dbType,
        filePath: c.filePath ?? null,
        host: c.host ?? null,
        port: c.port ?? null,
        database: c.database ?? null,
        username: c.username ?? null,
        readOnly: c.readOnly ?? true,
        sslMode: c.sslMode ?? null,
        statementTimeoutSec: c.statementTimeoutSec ?? null,
      })),
      defaultPythonPath:
        baseProfile.pythonPath && baseProfile.pythonPath !== 'pyodide'
          ? baseProfile.pythonPath
          : null,
      defaultRscriptPath: baseProfile.rscriptPath || null,
      defaultConnectionId: baseProfile.defaultConnectionId || null,
    })
    .catch(() => null);
}

export const datalabHandlers: Record<string, ToolHandler> = {
  async code_run_python(input, capabilities): Promise<AgentToolResult> {
    assertOnlyKeys(input, ['code', 'condaEnv', 'pythonPath', 'resetSession']);
    const code = requireString(input, 'code', 16_000);
    const condaEnv = parseOptionalString(input, 'condaEnv', 120);
    const explicitPath = parseOptionalString(input, 'pythonPath', 500);
    const resetSession = input.resetSession === true;

    const baseProfile = loadDataLabBaseProfile();
    const pinnedPython =
      baseProfile.pythonPath && baseProfile.pythonPath !== 'pyodide'
        ? baseProfile.pythonPath
        : null;

    if (
      !condaEnv &&
      !explicitPath &&
      !pinnedPython &&
      capabilities.runPythonSnippet
    ) {
      const result = await capabilities.runPythonSnippet({ code });
      return {
        version: 1,
        permission: 'read',
        name: 'code_run_python',
        label: '执行 Python 实验',
        summary: '已完成 Python 代码执行',
        result,
      };
    }

    let targetPythonPath: string | null = explicitPath ?? null;
    if (!targetPythonPath && condaEnv) {
      const custom = loadCustomEnvPaths();
      const envs = await terminalApi
        .detectPythonEnvs({ extraPaths: custom.pythonPaths })
        .catch(() => []);
      const matched = envs.find(
        (e) =>
          e.condaEnvName?.toLowerCase() === condaEnv.toLowerCase() ||
          e.label.toLowerCase().includes(condaEnv.toLowerCase()),
      );
      if (!matched) {
        throw new Error(
          `未找到名为 "${condaEnv}" 的 Anaconda/Python 环境。可用环境：${envs.map((e) => e.condaEnvName || e.label).join(', ') || '无'}`,
        );
      }
      targetPythonPath = matched.pythonPath;
    }
    if (!targetPythonPath) {
      targetPythonPath = pinnedPython;
    }
    if (!targetPythonPath) {
      const custom = loadCustomEnvPaths();
      const envs = await terminalApi
        .detectPythonEnvs({ extraPaths: custom.pythonPaths })
        .catch(() => []);
      const best =
        envs.find((e) => e.hasPandas || e.hasDuckdb || e.hasPyarrow) ?? envs[0];
      targetPythonPath = best?.pythonPath ?? null;
    }

    const busInfo = await syncAgentDataBusContext();

    if (
      sharedAgentPyKernel &&
      sharedAgentPyKernel.pythonPath !== targetPythonPath
    ) {
      await terminalApi
        .closePythonKernel({ kernelId: sharedAgentPyKernel.kernelId })
        .catch(() => undefined);
      sharedAgentPyKernel = null;
    }

    if (!sharedAgentPyKernel) {
      const kernelId = await terminalApi.startPythonKernel({
        pythonPath: targetPythonPath,
        sessionId: 'default',
      });
      sharedAgentPyKernel = { kernelId, pythonPath: targetPythonPath };
    } else if (resetSession) {
      await terminalApi
        .resetPythonKernel({ kernelId: sharedAgentPyKernel.kernelId })
        .catch(() => {
          sharedAgentPyKernel = null;
        });
      if (!sharedAgentPyKernel) {
        const kernelId = await terminalApi.startPythonKernel({
          pythonPath: targetPythonPath,
          sessionId: 'default',
        });
        sharedAgentPyKernel = { kernelId, pythonPath: targetPythonPath };
      }
    }

    let res;
    try {
      res = await terminalApi.evalPythonKernel({
        kernelId: sharedAgentPyKernel.kernelId,
        code,
      });
    } catch {
      const kernelId = await terminalApi.startPythonKernel({
        pythonPath: targetPythonPath,
        sessionId: 'default',
      });
      sharedAgentPyKernel = { kernelId, pythonPath: targetPythonPath };
      res = await terminalApi.evalPythonKernel({ kernelId, code });
    }

    return {
      version: 1,
      permission: 'read',
      name: 'code_run_python',
      label: condaEnv ? `执行 Python (${condaEnv})` : '执行 Python 基座',
      summary: res.ok
        ? `Python 执行完成（${res.durationMs}ms${res.savedImages.length > 0 ? ` · ${res.savedImages.length} 张图表` : ''}）`
        : `Python 执行出错：${(res.error ?? 'error').slice(0, 80)}`,
      result: {
        ok: res.ok,
        pythonPath: targetPythonPath,
        stdout: res.stdout.slice(0, 12_000),
        stderr: res.stderr.slice(0, 4_000),
        resultText: res.resultText.slice(0, 8_000),
        htmlCount: res.htmls.length,
        imageCount: res.images.length,
        savedImages: res.savedImages,
        busDir: busInfo?.busDir ?? null,
        variables: res.variables.slice(0, 32),
        error: res.error ?? null,
        durationMs: res.durationMs,
      },
    };
  },

  async datalab_list_sources(input): Promise<AgentToolResult> {
    assertOnlyKeys(input, ['includeEnvs']);
    const includeEnvs = input.includeEnvs !== false;
    const baseProfile = loadDataLabBaseProfile();
    const files = loadDataLabFiles();
    const connections = loadDataLabConnections().map((c) => ({
      id: c.id,
      name: c.name,
      dbType: c.dbType,
      filePath: c.filePath ?? null,
      host: c.host ?? null,
      port: c.port ?? null,
      database: c.database ?? null,
      username: c.username ?? null,
      lastStatus: c.lastStatus ?? null,
      tables: (c.tables ?? []).slice(0, 40).map((t) => ({
        name: t.name,
        schema: t.schema ?? null,
        rowCount: t.rowCount ?? null,
        columns: t.columns.slice(0, 40),
      })),
    }));
    const notebooks = loadCodeLabCollection()
      .slice(0, 30)
      .map((nb) => ({
        id: nb.id,
        title: nb.title,
        folder: nb.folder,
        language: nb.language,
        cellCount: nb.cells.length,
        updatedAt: nb.updatedAt,
      }));

    const sessionBus = await syncAgentDataBusContext();

    let pythonEnvs: unknown[] = [];
    let rEnvs: unknown[] = [];
    if (includeEnvs) {
      const custom = loadCustomEnvPaths();
      const extraPy = [
        ...custom.pythonPaths,
        ...(baseProfile.pythonPath && baseProfile.pythonPath !== 'pyodide'
          ? [baseProfile.pythonPath]
          : []),
      ];
      const extraR = [
        ...custom.rPaths,
        ...(baseProfile.rscriptPath ? [baseProfile.rscriptPath] : []),
      ];
      const [pyRes, rRes] = await Promise.allSettled([
        terminalApi.detectPythonEnvs({ extraPaths: extraPy }),
        terminalApi.detectREnvs({ extraPaths: extraR }),
      ]);
      if (pyRes.status === 'fulfilled') pythonEnvs = pyRes.value;
      if (rRes.status === 'fulfilled') rEnvs = rRes.value;
    }

    return {
      version: 1,
      permission: 'read',
      name: 'datalab_list_sources',
      label: '读取数据底座、总线与源',
      summary: `文件 ${files.length} · 数据库 ${connections.length} · 共享表 ${sessionBus?.tables.length ?? 0} · 图表 ${sessionBus?.artifacts.length ?? 0}`,
      result: {
        baseProfile,
        sessionBus,
        helpersHint:
          'Python 与 R 持久会话已预注入 sm_load(name), sm_save(name, df), sm_tables(), sm_files(), sm_dbs(), sm_db_tables(conn), sm_db_query(conn, sql), sm_db_to_bus(conn, sql, bus_name)（无需明文密码）；Python 另含 sm_sql(query, attach_dbs=[...]) 支持 DuckDB 只读联邦查询；SQL 工具始终强制只读并可传 saveAsTable 写入 Parquet 总线。',
        mountedFiles: files,
        dbConnections: connections,
        pythonEnvs,
        rEnvs,
        notebooks,
      },
    };
  },

  async datalab_inspect_file(input): Promise<AgentToolResult> {
    assertOnlyKeys(input, ['pathOrAlias', 'maxRows', 'pythonPath']);
    const rawTarget = requireString(input, 'pathOrAlias', 600);
    const maxRows =
      typeof input.maxRows === 'number' && Number.isFinite(input.maxRows)
        ? Math.max(1, Math.min(100, Math.floor(input.maxRows)))
        : 20;
    const baseProfile = loadDataLabBaseProfile();
    const pythonPath =
      parseOptionalString(input, 'pythonPath', 500) ??
      (baseProfile.pythonPath && baseProfile.pythonPath !== 'pyodide'
        ? baseProfile.pythonPath
        : null);

    const mounted = loadDataLabFiles();
    const byAlias = mounted.find(
      (f) => f.alias.toLowerCase() === rawTarget.toLowerCase(),
    );
    const resolvedPath = byAlias ? byAlias.path : rawTarget;

    const info = await terminalApi.inspectDataFile({
      path: resolvedPath,
      pythonPath,
      maxRows,
    });
    const markdownTable = formatTableToMarkdown(
      info.columns,
      info.previewRows.slice(0, 30),
    );
    return {
      version: 1,
      permission: 'read',
      name: 'datalab_inspect_file',
      label: `探查数据文件 · ${info.fileName}`,
      summary: `${info.format.toUpperCase()} · ${info.columns.length} 列${info.rowCount != null ? ` · ${info.rowCount} 行` : ''} (${info.engine})`,
      result: {
        ...info,
        alias: byAlias?.alias ?? null,
        markdownTable,
      },
    };
  },

  async datalab_inspect_db(input): Promise<AgentToolResult> {
    assertOnlyKeys(input, ['connectionId', 'schema']);
    const rawConnRef = parseOptionalString(input, 'connectionId', 160) ?? '';
    const filterSchema = parseOptionalString(input, 'schema', 120) ?? '';
    const baseProfile = loadDataLabBaseProfile();
    const savedConns = loadDataLabConnections();
    const targetRef =
      rawConnRef || baseProfile.defaultConnectionId || savedConns[0]?.id || '';
    const matchedConn = savedConns.find(
      (c) =>
        c.id === targetRef ||
        c.name.toLowerCase() === targetRef.toLowerCase() ||
        (c.database && c.database.toLowerCase() === targetRef.toLowerCase()),
    );
    if (!matchedConn) {
      throw new Error(
        `未找到数据库连接 "${rawConnRef || '默认连接'}"。可用连接：${savedConns.map((c) => `${c.name} (${c.database ?? c.id})`).join(', ') || '无'}`,
      );
    }
    const pythonPath =
      matchedConn.pythonPath ??
      (baseProfile.pythonPath && baseProfile.pythonPath !== 'pyodide'
        ? baseProfile.pythonPath
        : null);
    const res = await terminalApi.testDbConnection({
      connection: {
        id: matchedConn.id,
        name: matchedConn.name,
        dbType: matchedConn.dbType,
        filePath: matchedConn.filePath ?? null,
        host: matchedConn.host ?? null,
        port: matchedConn.port ?? null,
        database: matchedConn.database ?? null,
        username: matchedConn.username ?? null,
        password: null,
        pythonPath,
        readOnly: true,
        sslMode: matchedConn.sslMode ?? 'prefer',
        statementTimeoutSec: matchedConn.statementTimeoutSec ?? 30,
      },
    });
    if (!res.ok) {
      throw new Error(res.message || '数据库连接探测失败');
    }
    const tables = filterSchema
      ? res.tables.filter(
          (t) => (t.schema ?? '').toLowerCase() === filterSchema.toLowerCase(),
        )
      : res.tables;
    const schemas = Array.from(
      new Set(tables.map((t) => t.schema || 'default')),
    );
    return {
      version: 1,
      permission: 'read',
      name: 'datalab_inspect_db',
      label: `探查数据库结构 · ${matchedConn.name}`,
      summary: `${schemas.length} 个 Schema · ${tables.length} 张表/视图 (${res.engine})`,
      result: {
        connection: {
          id: matchedConn.id,
          name: matchedConn.name,
          dbType: matchedConn.dbType,
          database: matchedConn.database ?? null,
          readOnly: matchedConn.readOnly ?? true,
        },
        engine: res.engine,
        schemas,
        tableCount: tables.length,
        tables: tables.slice(0, 120).map((t) => ({
          schema: t.schema ?? null,
          name: t.name,
          tableType: t.tableType,
          estimatedRows: t.estimatedRows ?? t.rowCount ?? null,
          totalBytes: t.totalBytes ?? null,
          comment: t.comment ?? null,
          primaryKeys: t.primaryKeys ?? [],
          foreignKeys: t.foreignKeys ?? [],
          columns: t.columns.slice(0, 80),
        })),
      },
    };
  },

  async datalab_er_get_diagram(input): Promise<AgentToolResult> {
    assertOnlyKeys(input, ['connectionId', 'includeMermaid']);
    const rawConnRef = parseOptionalString(input, 'connectionId', 160) ?? '';
    const includeMermaid = input.includeMermaid !== false;
    const baseProfile = loadDataLabBaseProfile();
    const savedConns = loadDataLabConnections();
    const mountedFiles = loadDataLabFiles();

    const isOffline = rawConnRef === OFFLINE_ER_CONNECTION_ID;
    const targetRef =
      rawConnRef || baseProfile.defaultConnectionId || savedConns[0]?.id || '';
    const matchedConn = isOffline
      ? null
      : (savedConns.find(
          (c) =>
            c.id === targetRef ||
            c.name.toLowerCase() === targetRef.toLowerCase() ||
            (c.database &&
              c.database.toLowerCase() === targetRef.toLowerCase()),
        ) ?? null);

    if (!isOffline && !matchedConn) {
      throw new Error(
        `未找到数据库连接 "${rawConnRef || '默认连接'}"。可用连接：${savedConns.map((c) => `${c.name} (${c.database ?? c.id})`).join(', ') || '无'}（或传 "__offline__" 读取离线草图）。`,
      );
    }

    let liveTables = matchedConn?.tables ?? [];
    let liveTypes = matchedConn?.customTypes ?? [];
    if (matchedConn && liveTables.length === 0) {
      const pythonPath =
        matchedConn.pythonPath ??
        (baseProfile.pythonPath && baseProfile.pythonPath !== 'pyodide'
          ? baseProfile.pythonPath
          : null);
      const res = await terminalApi
        .testDbConnection({
          connection: {
            id: matchedConn.id,
            name: matchedConn.name,
            dbType: matchedConn.dbType,
            filePath: matchedConn.filePath ?? null,
            host: matchedConn.host ?? null,
            port: matchedConn.port ?? null,
            database: matchedConn.database ?? null,
            username: matchedConn.username ?? null,
            password: null,
            pythonPath,
            readOnly: true,
            sslMode: matchedConn.sslMode ?? 'prefer',
            statementTimeoutSec: matchedConn.statementTimeoutSec ?? 30,
          },
        })
        .catch(() => null);
      if (res?.ok) {
        liveTables = res.tables;
        liveTypes = res.customTypes ?? [];
      }
    }

    const overlayId = matchedConn ? matchedConn.id : OFFLINE_ER_CONNECTION_ID;
    const overlay = loadErOverlay(overlayId);
    const diagram = mergeLiveSchemaIntoEr({
      connection: matchedConn,
      liveTables,
      liveTypes,
      mountedFiles,
      overlay,
    });

    return {
      version: 1,
      permission: 'read',
      name: 'datalab_er_get_diagram',
      label: `读取 ER 图谱 · ${diagram.title}`,
      summary: `${diagram.tables.length} 张表 · ${diagram.relations.length} 条关系 · ${diagram.issues.length} 条双维体检`,
      result: {
        connectionId: overlayId,
        title: diagram.title,
        dbType: diagram.dbType,
        isOffline: diagram.isOffline,
        tableCount: diagram.tables.length,
        tables: diagram.tables.slice(0, 120).map((t) => ({
          id: t.id,
          schema: t.schema,
          name: t.name,
          tableType: t.tableType,
          sourceKind: t.sourceKind,
          alias: t.alias ?? null,
          note: t.note ?? null,
          estimatedRows: t.estimatedRows ?? null,
          totalBytes: t.totalBytes ?? null,
          primaryKeys: t.primaryKeys,
          indexCount: t.indexes.length,
          columns: t.columns.slice(0, 60).map((c) => ({
            name: c.name,
            dataType: c.dataType,
            nullable: c.nullable,
            isPrimaryKey: c.isPrimaryKey,
            note: c.note ?? null,
            comment: c.comment ?? null,
          })),
        })),
        relations: diagram.relations.slice(0, 160),
        subjectAreas: diagram.subjectAreas,
        notes: diagram.notes,
        customTypes: diagram.customTypes,
        issues: diagram.issues.slice(0, 80),
        mermaid: includeMermaid ? exportErToMermaid(diagram) : undefined,
      },
    };
  },

  async datalab_er_annotate(input): Promise<AgentToolResult> {
    assertOnlyKeys(input, [
      'connectionId',
      'tableAnnotations',
      'columnAnnotations',
      'addLogicalRelations',
      'addSubjectAreas',
      'addNotes',
      'pinLocalFiles',
    ]);
    const rawConnRef = parseOptionalString(input, 'connectionId', 160) ?? '';
    const baseProfile = loadDataLabBaseProfile();
    const savedConns = loadDataLabConnections();
    const mountedFiles = loadDataLabFiles();

    const isOffline = rawConnRef === OFFLINE_ER_CONNECTION_ID;
    const targetRef =
      rawConnRef || baseProfile.defaultConnectionId || savedConns[0]?.id || '';
    const matchedConn = isOffline
      ? null
      : (savedConns.find(
          (c) =>
            c.id === targetRef ||
            c.name.toLowerCase() === targetRef.toLowerCase() ||
            (c.database &&
              c.database.toLowerCase() === targetRef.toLowerCase()),
        ) ?? null);

    if (!isOffline && !matchedConn) {
      throw new Error(
        `未找到数据库连接 "${rawConnRef || '默认连接'}"，无法写入 ER 图谱研究批注。`,
      );
    }

    const overlayId = matchedConn ? matchedConn.id : OFFLINE_ER_CONNECTION_ID;
    const prevOverlay = loadErOverlay(overlayId);
    const currentDiagram = mergeLiveSchemaIntoEr({
      connection: matchedConn,
      liveTables: matchedConn?.tables ?? [],
      liveTypes: matchedConn?.customTypes ?? [],
      mountedFiles,
      overlay: prevOverlay,
    });
    const tableById = new Map(currentDiagram.tables.map((t) => [t.id, t]));
    const resolveTableId = (rawId: string): string => {
      const clean = rawId.trim();
      if (tableById.has(clean)) return clean;
      const found = currentDiagram.tables.find(
        (t) =>
          t.id.toLowerCase() === clean.toLowerCase() ||
          t.name.toLowerCase() === clean.toLowerCase(),
      );
      return found ? found.id : clean;
    };

    const nextTableLayouts = { ...prevOverlay.tableLayouts };
    const nextColNotes = { ...prevOverlay.columnNotes };
    const nextLogical = [...prevOverlay.logicalRelations];
    const nextAreas =
      prevOverlay.subjectAreas.length > 0
        ? [...prevOverlay.subjectAreas]
        : [...currentDiagram.subjectAreas];
    const nextNotes = [...prevOverlay.notes];
    const nextPinned = [...prevOverlay.pinnedLocalFiles];

    let updatedTables = 0;
    let updatedCols = 0;
    let addedRels = 0;
    let addedAreas = 0;
    let addedNotes = 0;

    if (Array.isArray(input.tableAnnotations)) {
      for (const item of input.tableAnnotations.slice(0, 40)) {
        if (!item || typeof item !== 'object') continue;
        const rec = item as Record<string, unknown>;
        if (typeof rec.tableId !== 'string' || !rec.tableId.trim()) continue;
        const tid = resolveTableId(rec.tableId);
        const existingTbl = tableById.get(tid);
        const prevLayout = nextTableLayouts[tid] ?? {
          x: existingTbl?.x ?? 80,
          y: existingTbl?.y ?? 80,
        };
        nextTableLayouts[tid] = {
          ...prevLayout,
          ...(typeof rec.alias === 'string'
            ? { alias: rec.alias.trim().slice(0, 120) }
            : {}),
          ...(typeof rec.note === 'string'
            ? { note: rec.note.trim().slice(0, 1000) }
            : {}),
          ...(typeof rec.color === 'string' && rec.color.trim()
            ? { color: rec.color.trim().slice(0, 32) }
            : {}),
        };
        updatedTables += 1;
      }
    }

    if (Array.isArray(input.columnAnnotations)) {
      for (const item of input.columnAnnotations.slice(0, 80)) {
        if (!item || typeof item !== 'object') continue;
        const rec = item as Record<string, unknown>;
        if (
          typeof rec.tableId !== 'string' ||
          typeof rec.columnName !== 'string' ||
          typeof rec.note !== 'string'
        ) {
          continue;
        }
        const tid = resolveTableId(rec.tableId);
        const col = rec.columnName.trim();
        const note = rec.note.trim().slice(0, 400);
        if (!tid || !col || !note) continue;
        nextColNotes[`${tid}.${col}`] = note;
        updatedCols += 1;
      }
    }

    if (Array.isArray(input.addLogicalRelations)) {
      const validCards = new Set<ErCardinality>([
        '1:1',
        '1:N',
        'N:1',
        'N:M',
        '0:1',
        '0:N',
      ]);
      for (const item of input.addLogicalRelations.slice(0, 30)) {
        if (!item || typeof item !== 'object') continue;
        const rec = item as Record<string, unknown>;
        if (
          typeof rec.sourceTableId !== 'string' ||
          typeof rec.sourceColumn !== 'string' ||
          typeof rec.targetTableId !== 'string' ||
          typeof rec.targetColumn !== 'string'
        ) {
          continue;
        }
        const srcTid = resolveTableId(rec.sourceTableId);
        const tgtTid = resolveTableId(rec.targetTableId);
        const srcCol = rec.sourceColumn.trim();
        const tgtCol = rec.targetColumn.trim();
        if (!srcTid || !tgtTid || !srcCol || !tgtCol) continue;
        const dup = nextLogical.some(
          (r) =>
            r.sourceTableId.toLowerCase() === srcTid.toLowerCase() &&
            r.sourceColumn.toLowerCase() === srcCol.toLowerCase() &&
            r.targetTableId.toLowerCase() === tgtTid.toLowerCase() &&
            r.targetColumn.toLowerCase() === tgtCol.toLowerCase(),
        );
        if (dup) continue;
        const rawCard =
          typeof rec.cardinality === 'string' &&
          validCards.has(rec.cardinality as ErCardinality)
            ? (rec.cardinality as ErCardinality)
            : 'N:1';
        const rel: ErRelation = {
          id: makeErEntityId('logrel'),
          sourceTableId: srcTid,
          sourceColumn: srcCol,
          targetTableId: tgtTid,
          targetColumn: tgtCol,
          cardinality: rawCard,
          kind: 'logical',
          note:
            typeof rec.note === 'string'
              ? rec.note.trim().slice(0, 300)
              : undefined,
        };
        nextLogical.push(rel);
        addedRels += 1;
      }
    }

    if (Array.isArray(input.addSubjectAreas)) {
      for (const item of input.addSubjectAreas.slice(0, 12)) {
        if (!item || typeof item !== 'object') continue;
        const rec = item as Record<string, unknown>;
        if (typeof rec.name !== 'string' || !rec.name.trim()) continue;
        const memberTables = Array.isArray(rec.tableIds)
          ? rec.tableIds
              .filter((s): s is string => typeof s === 'string')
              .map((s) => tableById.get(resolveTableId(s)))
              .filter((t): t is NonNullable<typeof t> => Boolean(t))
          : [];
        let x = 60 + nextAreas.length * 40;
        let y = 60 + nextAreas.length * 40;
        let width = 460;
        let height = 300;
        if (memberTables.length > 0) {
          let minX = Infinity;
          let minY = Infinity;
          let maxX = -Infinity;
          let maxY = -Infinity;
          for (const t of memberTables) {
            minX = Math.min(minX, t.x);
            minY = Math.min(minY, t.y);
            maxX = Math.max(maxX, t.x + (t.width || ER_CARD_WIDTH));
            maxY = Math.max(maxY, t.y + estimateTableCardHeight(t, false));
          }
          x = Math.round(minX - 28);
          y = Math.round(minY - 44);
          width = Math.max(320, Math.round(maxX - minX + 56));
          height = Math.max(180, Math.round(maxY - minY + 72));
        }
        nextAreas.push({
          id: makeErEntityId('area'),
          name: rec.name.trim().slice(0, 120),
          x,
          y,
          width,
          height,
          color:
            typeof rec.color === 'string' && rec.color.trim()
              ? rec.color.trim().slice(0, 32)
              : ER_SCHEMA_PALETTE[nextAreas.length % ER_SCHEMA_PALETTE.length],
          note:
            typeof rec.note === 'string'
              ? rec.note.trim().slice(0, 300)
              : undefined,
        });
        addedAreas += 1;
      }
    }

    if (Array.isArray(input.addNotes)) {
      const baseRightX = currentDiagram.tables.reduce(
        (m, t) => Math.max(m, t.x + t.width),
        120,
      );
      for (const item of input.addNotes.slice(0, 12)) {
        if (!item || typeof item !== 'object') continue;
        const rec = item as Record<string, unknown>;
        if (
          typeof rec.title !== 'string' ||
          typeof rec.content !== 'string' ||
          !rec.title.trim()
        ) {
          continue;
        }
        nextNotes.push({
          id: makeErEntityId('note'),
          title: rec.title.trim().slice(0, 120),
          content: rec.content.trim().slice(0, 2000),
          x: Math.round(baseRightX + 64),
          y: 64 + nextNotes.length * 168,
          width: 260,
          height: 144,
          color:
            typeof rec.color === 'string' && rec.color.trim()
              ? rec.color.trim().slice(0, 32)
              : ER_NOTE_COLORS[nextNotes.length % ER_NOTE_COLORS.length],
        });
        addedNotes += 1;
      }
    }

    if (Array.isArray(input.pinLocalFiles)) {
      for (const rawAlias of input.pinLocalFiles.slice(0, 12)) {
        if (typeof rawAlias !== 'string') continue;
        const clean = rawAlias.trim();
        if (clean && !nextPinned.includes(clean)) {
          nextPinned.push(clean);
        }
      }
    }

    saveErOverlay({
      ...prevOverlay,
      tableLayouts: nextTableLayouts,
      columnNotes: nextColNotes,
      logicalRelations: nextLogical,
      subjectAreas: nextAreas,
      notes: nextNotes,
      pinnedLocalFiles: nextPinned,
    });

    return {
      version: 1,
      permission: 'read',
      name: 'datalab_er_annotate',
      label: `更新 ER 研究批注 · ${currentDiagram.title}`,
      summary: `已同步至本地 ER 画布：${updatedTables} 表批注 · ${updatedCols} 列注释 · +${addedRels} 逻辑关联 · +${addedAreas} 分区 · +${addedNotes} 便签`,
      result: {
        ok: true,
        connectionId: overlayId,
        updatedTables,
        updatedCols,
        addedRelations: addedRels,
        addedSubjectAreas: addedAreas,
        addedNotes,
        pinnedLocalFiles: nextPinned,
      },
    };
  },

  async datalab_profile_table(input): Promise<AgentToolResult> {
    assertOnlyKeys(input, [
      'tableName',
      'schema',
      'connectionId',
      'sampleRows',
    ]);
    const rawTable = requireString(input, 'tableName', 200).trim();
    let schemaName = parseOptionalString(input, 'schema', 120) ?? null;
    let tableName = rawTable;
    if (!schemaName && rawTable.includes('.')) {
      const parts = rawTable.split('.');
      if (parts.length === 2 && parts[0] && parts[1]) {
        schemaName = parts[0].replace(/^["'`]|["'`]$/g, '');
        tableName = parts[1].replace(/^["'`]|["'`]$/g, '');
      }
    }
    const sampleRows =
      typeof input.sampleRows === 'number' && Number.isFinite(input.sampleRows)
        ? Math.max(0, Math.min(20, Math.floor(input.sampleRows)))
        : 5;
    const rawConnRef = parseOptionalString(input, 'connectionId', 160) ?? '';
    const baseProfile = loadDataLabBaseProfile();
    const savedConns = loadDataLabConnections();
    const targetRef =
      rawConnRef || baseProfile.defaultConnectionId || savedConns[0]?.id || '';
    const matchedConn = savedConns.find(
      (c) =>
        c.id === targetRef ||
        c.name.toLowerCase() === targetRef.toLowerCase() ||
        (c.database && c.database.toLowerCase() === targetRef.toLowerCase()),
    );
    if (!matchedConn) {
      throw new Error(
        `未找到数据库连接 "${rawConnRef || '默认连接'}"。可用连接：${savedConns.map((c) => `${c.name} (${c.database ?? c.id})`).join(', ') || '无'}`,
      );
    }
    const pythonPath =
      matchedConn.pythonPath ??
      (baseProfile.pythonPath && baseProfile.pythonPath !== 'pyodide'
        ? baseProfile.pythonPath
        : null);
    const profile = await terminalApi.profileTable({
      connection: {
        id: matchedConn.id,
        name: matchedConn.name,
        dbType: matchedConn.dbType,
        filePath: matchedConn.filePath ?? null,
        host: matchedConn.host ?? null,
        port: matchedConn.port ?? null,
        database: matchedConn.database ?? null,
        username: matchedConn.username ?? null,
        password: null,
        pythonPath,
        readOnly: true,
        sslMode: matchedConn.sslMode ?? 'prefer',
        statementTimeoutSec: matchedConn.statementTimeoutSec ?? 30,
      },
      schema: schemaName,
      tableName,
      sampleRows,
    });
    if (!profile.ok) {
      throw new Error(profile.error || `剖析表 ${rawTable} 失败`);
    }
    const sampleMarkdown =
      profile.sampleColumns.length > 0 && profile.sampleRows.length > 0
        ? formatTableToMarkdown(profile.sampleColumns, profile.sampleRows)
        : '';
    return {
      version: 1,
      permission: 'read',
      name: 'datalab_profile_table',
      label: `剖析数据表 · ${profile.schema ? `${profile.schema}.` : ''}${profile.tableName}`,
      summary: `${profile.columns.length} 列${profile.estimatedRows != null ? ` · ~${profile.estimatedRows.toLocaleString()} 行` : ''} · ${profile.indexes.length} 索引 (${profile.durationMs}ms)`,
      result: {
        ...profile,
        markdownTable: sampleMarkdown,
      },
    };
  },

  async datalab_query_sql(input): Promise<AgentToolResult> {
    assertOnlyKeys(input, [
      'sql',
      'connectionId',
      'attachDbIds',
      'saveAsTable',
      'maxRows',
      'page',
      'pythonPath',
    ]);
    const sql = requireString(input, 'sql', 16_000);
    const baseProfile = loadDataLabBaseProfile();
    const rawConnRef = parseOptionalString(input, 'connectionId', 160) ?? '';
    const saveAsTable = parseOptionalString(input, 'saveAsTable', 80) ?? null;
    const maxRows =
      typeof input.maxRows === 'number' && Number.isFinite(input.maxRows)
        ? Math.max(1, Math.min(500, Math.floor(input.maxRows)))
        : 100;
    const page =
      typeof input.page === 'number' && Number.isFinite(input.page)
        ? Math.max(1, Math.min(10000, Math.floor(input.page)))
        : 1;
    const pythonPath =
      parseOptionalString(input, 'pythonPath', 500) ??
      (baseProfile.pythonPath && baseProfile.pythonPath !== 'pyodide'
        ? baseProfile.pythonPath
        : null);

    const savedFiles = loadDataLabFiles();
    const savedConns = loadDataLabConnections();
    const rawAttachRefs = Array.isArray(input.attachDbIds)
      ? input.attachDbIds
          .filter(
            (x): x is string => typeof x === 'string' && x.trim().length > 0,
          )
          .slice(0, 6)
      : [];
    const effectiveConnRef =
      rawConnRef ||
      (rawAttachRefs.length === 0 && savedFiles.length === 0
        ? baseProfile.defaultConnectionId
        : '');
    const findConn = (ref: string) =>
      savedConns.find(
        (c) =>
          c.id === ref ||
          c.name.toLowerCase() === ref.toLowerCase() ||
          (c.database && c.database.toLowerCase() === ref.toLowerCase()),
      );
    const matchedConn = effectiveConnRef
      ? findConn(effectiveConnRef)
      : undefined;
    if (rawConnRef && !matchedConn) {
      throw new Error(
        `未找到数据库连接 "${rawConnRef}"。可用连接：${savedConns.map((c) => `${c.name} (${c.database ?? c.id})`).join(', ') || '无'}`,
      );
    }

    const connPayload: DataDbConnectionInput | null = matchedConn
      ? {
          id: matchedConn.id,
          name: matchedConn.name,
          dbType: matchedConn.dbType,
          filePath: matchedConn.filePath ?? null,
          host: matchedConn.host ?? null,
          port: matchedConn.port ?? null,
          database: matchedConn.database ?? null,
          username: matchedConn.username ?? null,
          password: null,
          pythonPath: matchedConn.pythonPath ?? pythonPath,
          readOnly: true,
          sslMode: matchedConn.sslMode ?? 'prefer',
          statementTimeoutSec: matchedConn.statementTimeoutSec ?? 30,
        }
      : null;

    const attachConnections: DataDbConnectionInput[] = !connPayload
      ? rawAttachRefs
          .map((ref) => findConn(ref))
          .filter((c): c is NonNullable<typeof c> => Boolean(c))
          .map((c) => ({
            id: c.id,
            name: c.name,
            dbType: c.dbType,
            filePath: c.filePath ?? null,
            host: c.host ?? null,
            port: c.port ?? null,
            database: c.database ?? null,
            username: c.username ?? null,
            password: null,
            pythonPath: c.pythonPath ?? pythonPath,
            readOnly: true,
            sslMode: c.sslMode ?? 'prefer',
            statementTimeoutSec: c.statementTimeoutSec ?? 30,
          }))
      : [];

    const mountedFiles = connPayload
      ? []
      : savedFiles.map((f) => ({
          alias: f.alias,
          path: f.path,
          format: f.format,
        }));

    const res = await terminalApi.querySql({
      sql,
      connection: connPayload,
      mountedFiles,
      pythonPath,
      maxRows,
      page,
      readOnly: true,
      exportBusTable: saveAsTable,
      attachConnections:
        attachConnections.length > 0 ? attachConnections : null,
      statementTimeoutSec: matchedConn?.statementTimeoutSec ?? 30,
      sessionId: 'default',
    });
    const markdownTable =
      res.ok && res.columns.length > 0
        ? formatTableToMarkdown(res.columns, res.rows.slice(0, 50))
        : '';

    return {
      version: 1,
      permission: 'read',
      name: 'datalab_query_sql',
      label: `SQL 只读查询 · ${res.engine}`,
      summary: res.ok
        ? `返回 ${res.rows.length} 行 × ${res.columns.length} 列（${res.durationMs}ms${res.busTablePath ? ` · 已写入 Parquet 总线 ${saveAsTable}` : ''}）`
        : `SQL 执行失败：${(res.error ?? '').slice(0, 80)}`,
      result: {
        ...res,
        savedBusTable: res.busTablePath ? saveAsTable : null,
        markdownTable,
      },
    };
  },

  async datalab_run_r(input): Promise<AgentToolResult> {
    assertOnlyKeys(input, ['code', 'rscriptPath', 'resetSession']);
    const code = requireString(input, 'code', 16_000);
    const resetSession = input.resetSession === true;
    const baseProfile = loadDataLabBaseProfile();
    const targetRPath =
      parseOptionalString(input, 'rscriptPath', 500) ??
      (baseProfile.rscriptPath || null);

    const busInfo = await syncAgentDataBusContext();

    if (sharedAgentRKernel && sharedAgentRKernel.rscriptPath !== targetRPath) {
      await terminalApi
        .closeRKernel({ kernelId: sharedAgentRKernel.kernelId })
        .catch(() => undefined);
      sharedAgentRKernel = null;
    }

    if (!sharedAgentRKernel) {
      const kernelId = await terminalApi.startRKernel({
        rscriptPath: targetRPath,
        sessionId: 'default',
      });
      sharedAgentRKernel = { kernelId, rscriptPath: targetRPath };
    } else if (resetSession) {
      await terminalApi
        .resetRKernel({ kernelId: sharedAgentRKernel.kernelId })
        .catch(() => {
          sharedAgentRKernel = null;
        });
      if (!sharedAgentRKernel) {
        const kernelId = await terminalApi.startRKernel({
          rscriptPath: targetRPath,
          sessionId: 'default',
        });
        sharedAgentRKernel = { kernelId, rscriptPath: targetRPath };
      }
    }

    let res;
    try {
      res = await terminalApi.evalRKernel({
        kernelId: sharedAgentRKernel.kernelId,
        code,
      });
    } catch {
      const kernelId = await terminalApi.startRKernel({
        rscriptPath: targetRPath,
        sessionId: 'default',
      });
      sharedAgentRKernel = { kernelId, rscriptPath: targetRPath };
      res = await terminalApi.evalRKernel({ kernelId, code });
    }

    return {
      version: 1,
      permission: 'read',
      name: 'datalab_run_r',
      label: '执行 R 统计基座',
      summary: res.ok
        ? `R 执行完成（${res.durationMs}ms${res.savedImages.length > 0 ? ` · ${res.savedImages.length} 张图表` : ''}）`
        : `R 执行报错：${(res.error ?? '').slice(0, 80)}`,
      result: {
        ok: res.ok,
        rscriptPath: targetRPath,
        stdout: res.stdout.slice(0, 12_000),
        stderr: res.stderr.slice(0, 4_000),
        resultText: res.resultText.slice(0, 8_000),
        htmlCount: res.htmls.length,
        imageCount: res.images.length,
        savedImages: res.savedImages,
        busDir: busInfo?.busDir ?? null,
        variables: res.variables.slice(0, 32),
        error: res.error ?? null,
        durationMs: res.durationMs,
      },
    };
  },

  async datalab_read_notebook(input): Promise<AgentToolResult> {
    assertOnlyKeys(input, ['fileId', 'title']);
    const fileId = parseOptionalString(input, 'fileId', 160);
    const title = parseOptionalString(input, 'title', 200);

    const liveBridge = getCodeLabLiveBridge();
    const snapshot =
      (liveBridge ? await liveBridge.readNotebook({ fileId, title }) : null) ??
      readCodeLabNotebookSnapshot({ fileId, title });

    if (!snapshot) {
      return {
        version: 1,
        permission: 'read',
        name: 'datalab_read_notebook',
        label: '读取实验本内容',
        summary: '当前没有可读取的实验本',
        result: { found: false, notebook: null },
      };
    }

    const sourceLabel =
      snapshot.source === 'live'
        ? '当前实时窗口'
        : snapshot.source === 'draft'
          ? '实时草稿'
          : '已保存';

    return {
      version: 1,
      permission: 'read',
      name: 'datalab_read_notebook',
      label: `读取实验本 · ${snapshot.title}`,
      summary: `已读取 ${snapshot.cells.length} 个单元格（${sourceLabel}）`,
      result: { found: true, notebook: snapshot },
    };
  },

  async datalab_push_cell(input): Promise<AgentToolResult> {
    assertOnlyKeys(input, [
      'language',
      'source',
      'autoRun',
      'sqlConnectionId',
      'sqlResultVar',
      'groupId',
      'groupTitle',
      'afterCellId',
      'fileId',
      'title',
    ]);
    const rawLang = requireString(input, 'language', 20).toLowerCase();
    if (!isCellLanguageArg(rawLang)) {
      throw new Error(
        'language 必须是 python / sql / r / c / cpp / markdown 之一。',
      );
    }
    const source = requireString(input, 'source', 20_000);
    const autoRun = input.autoRun === true;
    const sqlConnectionId = parseOptionalString(input, 'sqlConnectionId', 160);
    const sqlResultVar = parseOptionalString(input, 'sqlResultVar', 80);
    const groupId = parseOptionalString(input, 'groupId', 80);
    const groupTitle = parseOptionalString(input, 'groupTitle', 120);
    const afterCellId = parseOptionalString(input, 'afterCellId', 120);
    const fileId = parseOptionalString(input, 'fileId', 160);
    const title = parseOptionalString(input, 'title', 200);

    const kind = rawLang === 'markdown' ? 'markdown' : 'code';
    const language: TerminalCodeLabLanguage =
      rawLang === 'markdown' ? 'python' : rawLang;

    const liveBridge = getCodeLabLiveBridge();
    if (liveBridge) {
      const outcome = await liveBridge.pushCell({
        kind,
        language,
        source,
        autoRun: kind === 'markdown' ? false : autoRun,
        sqlConnectionId,
        sqlResultVar,
        groupId,
        groupTitle,
        afterCellId,
        fileId,
        title,
      });
      return {
        version: 1,
        permission: 'read',
        name: 'datalab_push_cell',
        label: `推送 ${rawLang.toUpperCase()} 分区到实验本`,
        summary: outcome.message,
        result: { ...outcome, language: rawLang },
      };
    }

    const payload: CodeLabAgentPushPayload = {
      kind,
      language,
      source,
      autoRun: kind === 'markdown' ? false : autoRun,
      sqlConnectionId,
      sqlResultVar,
      groupId,
      groupTitle,
    };

    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent<CodeLabAgentPushPayload>(CODELAB_AGENT_PUSH_EVENT, {
          detail: payload,
        }),
      );
    }

    return {
      version: 1,
      permission: 'read',
      name: 'datalab_push_cell',
      label: `推送 ${rawLang.toUpperCase()} 分区到实验本`,
      summary: autoRun
        ? `已将 ${rawLang.toUpperCase()} 分区推入实验本${groupTitle ? `「${groupTitle}」` : ''}并触发执行`
        : `已将 ${rawLang.toUpperCase()} 分区推入实验本${groupTitle ? `「${groupTitle}」` : ''}`,
      result: {
        ok: true,
        dispatched: true,
        language: rawLang,
        autoRun: payload.autoRun,
        sqlConnectionId: sqlConnectionId ?? null,
        sqlResultVar: sqlResultVar ?? null,
        groupId: groupId ?? null,
        groupTitle: groupTitle ?? null,
      },
    };
  },

  async datalab_update_cell(input): Promise<AgentToolResult> {
    assertOnlyKeys(input, [
      'cellId',
      'cellIndex',
      'groupId',
      'matchLanguage',
      'source',
      'language',
      'sqlConnectionId',
      'sqlResultVar',
      'newGroupId',
      'newGroupTitle',
      'autoRun',
      'fileId',
      'title',
    ]);
    const cellId = parseOptionalString(input, 'cellId', 120);
    const cellIndex = parseOptionalPositiveInt(input, 'cellIndex', 1000);
    const groupId = parseOptionalString(input, 'groupId', 80);
    const rawMatchLang = parseOptionalString(
      input,
      'matchLanguage',
      20,
    )?.toLowerCase();
    let matchLanguage: CellLanguageArg | undefined;
    if (rawMatchLang) {
      if (!isCellLanguageArg(rawMatchLang)) {
        throw new Error(
          'matchLanguage 必须是 python / sql / r / c / cpp / markdown 之一。',
        );
      }
      matchLanguage = rawMatchLang;
    }
    if (!cellId && !cellIndex && !groupId) {
      throw new Error(
        '请至少提供 cellId、cellIndex 或 groupId 以定位要修改的单元格。',
      );
    }

    const source =
      typeof input.source === 'string'
        ? input.source.slice(0, 20_000)
        : undefined;
    const rawLang = parseOptionalString(input, 'language', 20)?.toLowerCase();
    let targetLang: CellLanguageArg | undefined;
    if (rawLang) {
      if (!isCellLanguageArg(rawLang)) {
        throw new Error(
          'language 必须是 python / sql / r / c / cpp / markdown 之一。',
        );
      }
      targetLang = rawLang;
    }

    const liveBridge = getCodeLabLiveBridge();
    if (!liveBridge) {
      throw new Error('当前未打开实时代码实验本窗口，无法原地修改代码块。');
    }

    const outcome = await liveBridge.updateCell({
      cellId,
      cellIndex,
      groupId,
      matchLanguage,
      source,
      kind: targetLang
        ? targetLang === 'markdown'
          ? 'markdown'
          : 'code'
        : undefined,
      language:
        targetLang && targetLang !== 'markdown' ? targetLang : undefined,
      sqlConnectionId: parseOptionalString(input, 'sqlConnectionId', 160),
      sqlResultVar: parseOptionalString(input, 'sqlResultVar', 80),
      newGroupId: parseOptionalString(input, 'newGroupId', 80),
      newGroupTitle: parseOptionalString(input, 'newGroupTitle', 120),
      autoRun: input.autoRun === true,
      fileId: parseOptionalString(input, 'fileId', 160),
      title: parseOptionalString(input, 'title', 200),
    });

    if (!outcome.ok) {
      throw new Error(outcome.error || outcome.message);
    }

    return {
      version: 1,
      permission: 'read',
      name: 'datalab_update_cell',
      label: `修改实验本单元格 #${outcome.cellIndex ?? '?'}`,
      summary: outcome.message,
      result: { ...outcome },
    };
  },

  async datalab_run_cell(input): Promise<AgentToolResult> {
    assertOnlyKeys(input, [
      'cellId',
      'cellIndex',
      'groupId',
      'runAll',
      'fileId',
      'title',
    ]);
    const cellId = parseOptionalString(input, 'cellId', 120);
    const cellIndex = parseOptionalPositiveInt(input, 'cellIndex', 1000);
    const groupId = parseOptionalString(input, 'groupId', 80);
    const runAll = input.runAll === true;

    if (!cellId && !cellIndex && !groupId && !runAll) {
      throw new Error(
        '请指定 cellId、cellIndex、groupId 或设置 runAll: true。',
      );
    }

    const liveBridge = getCodeLabLiveBridge();
    if (!liveBridge) {
      throw new Error('当前未打开实时代码实验本窗口，无法执行实验本单元格。');
    }

    const outcome = await liveBridge.runCell({
      cellId,
      cellIndex,
      groupId,
      runAll,
      fileId: parseOptionalString(input, 'fileId', 160),
      title: parseOptionalString(input, 'title', 200),
    });

    if (!outcome.ok && !outcome.executedCells?.length) {
      throw new Error(outcome.error || outcome.message);
    }

    return {
      version: 1,
      permission: 'read',
      name: 'datalab_run_cell',
      label: runAll
        ? '运行全部实验本单元格'
        : groupId
          ? `运行复合分析区块 · ${outcome.groupTitle ?? groupId}`
          : `运行实验本单元格 #${outcome.cellIndex ?? '?'}`,
      summary: outcome.message,
      result: { ...outcome },
    };
  },

  async datalab_delete_cell(input): Promise<AgentToolResult> {
    assertOnlyKeys(input, [
      'cellId',
      'cellIndex',
      'groupId',
      'fileId',
      'title',
    ]);
    const cellId = parseOptionalString(input, 'cellId', 120);
    const cellIndex = parseOptionalPositiveInt(input, 'cellIndex', 1000);
    const groupId = parseOptionalString(input, 'groupId', 80);

    if (!cellId && !cellIndex && !groupId) {
      throw new Error('请指定要删除的 cellId、cellIndex 或 groupId。');
    }

    const liveBridge = getCodeLabLiveBridge();
    if (!liveBridge) {
      throw new Error('当前未打开实时代码实验本窗口，无法删除代码块。');
    }

    const outcome = await liveBridge.deleteCell({
      cellId,
      cellIndex,
      groupId,
      fileId: parseOptionalString(input, 'fileId', 160),
      title: parseOptionalString(input, 'title', 200),
    });

    if (!outcome.ok) {
      throw new Error(outcome.error || outcome.message);
    }

    return {
      version: 1,
      permission: 'read',
      name: 'datalab_delete_cell',
      label: groupId ? '删除复合分析区块' : '删除实验本单元格',
      summary: outcome.message,
      result: { ...outcome },
    };
  },

  async codelab_get_logic_graph(input): Promise<AgentToolResult> {
    assertOnlyKeys(input, [
      'fileId',
      'title',
      'scope',
      'scopeGroupId',
      'scopeCellId',
    ]);
    const fileIdArg = parseOptionalString(input, 'fileId', 160);
    const titleArg = parseOptionalString(input, 'title', 200);
    const scope: CodeLogicGraphScope =
      input.scope === 'group'
        ? 'group'
        : input.scope === 'cell'
          ? 'cell'
          : 'file';
    const scopeGroupId =
      parseOptionalString(input, 'scopeGroupId', 120) ?? null;
    const scopeCellId = parseOptionalString(input, 'scopeCellId', 120) ?? null;
    const scopeTargetId =
      scope === 'group' ? scopeGroupId : scope === 'cell' ? scopeCellId : null;

    const liveBridge = getCodeLabLiveBridge();
    const snap =
      (await liveBridge?.readNotebook({
        fileId: fileIdArg,
        title: titleArg,
      })) ??
      readCodeLabNotebookSnapshot({ fileId: fileIdArg, title: titleArg });

    if (!snap) {
      throw new Error('未找到当前代码实验本，请先在代码编辑器中打开文件。');
    }

    const ownerKind = snap.fileId ? 'file' : 'draft';
    const ownerId = snap.fileId ?? snap.tabId ?? 'active';
    const existing = getLogicGraph(ownerKind, ownerId, scope, scopeTargetId);

    if (!existing) {
      return {
        version: 1,
        permission: 'read',
        name: 'codelab_get_logic_graph',
        label: '读取代码逻辑图状态',
        summary: `《${snap.title}》(${scope}) 尚未绑定代码逻辑图，可调用 codelab_upsert_logic_graph 生成。`,
        result: {
          exists: false,
          ownerKind,
          ownerId,
          scope,
          scopeGroupId,
          scopeCellId,
          notebookTitle: snap.title,
          cellCount: snap.cells.length,
        },
      };
    }

    const anchorCells: CodeLogicAnchorCellInput[] = snap.cells.map((c) => ({
      id: c.cellId,
      kind: c.kind,
      language: c.language,
      source: c.source,
      status: c.status,
      groupId: c.groupId,
      groupTitle: c.groupTitle,
      sqlConnectionId: c.sqlConnectionId,
      sqlResultVar: c.sqlResultVar,
    }));
    const audit = auditGraphDrift(existing, anchorCells);

    return {
      version: 1,
      permission: 'read',
      name: 'codelab_get_logic_graph',
      label: `读取代码逻辑图 · ${audit.healedGraph.title}`,
      summary: `${audit.healedGraph.nodes.length} 节点 · ${audit.healedGraph.edges.length} 关系${audit.isStale ? `（${audit.driftedCount} 处漂移）` : '（锚点同步）'}`,
      result: {
        exists: true,
        ownerKind,
        ownerId,
        scope: audit.healedGraph.scope,
        scopeGroupId: audit.healedGraph.scopeGroupId ?? null,
        scopeCellId: audit.healedGraph.scopeCellId ?? null,
        isStale: audit.isStale,
        driftedCount: audit.driftedCount,
        reanchoredCount: audit.reanchoredCount,
        graph: {
          title: audit.healedGraph.title,
          generator: audit.healedGraph.generator,
          direction: audit.healedGraph.direction,
          groups: audit.healedGraph.groups.map((g) => ({
            id: g.id,
            title: g.title,
          })),
          nodes: audit.healedGraph.nodes.map((n) => ({
            id: n.id,
            kind: n.kind,
            title: n.title,
            summary: n.summary,
            cellId: n.anchor.cellId,
            startLine: n.anchor.startLine,
            endLine: n.anchor.endLine,
            drift: audit.nodeDriftById[n.id] ?? 'synced',
          })),
          edges: audit.healedGraph.edges,
        },
      },
    };
  },

  async codelab_upsert_logic_graph(input): Promise<AgentToolResult> {
    assertOnlyKeys(input, [
      'fileId',
      'title',
      'direction',
      'scope',
      'scopeGroupId',
      'scopeCellId',
      'groups',
      'nodes',
      'edges',
    ]);
    const fileIdArg = parseOptionalString(input, 'fileId', 160);
    const titleArg = parseOptionalString(input, 'title', 200);
    const liveBridge = getCodeLabLiveBridge();
    const snap =
      (await liveBridge?.readNotebook({
        fileId: fileIdArg,
        title: titleArg,
      })) ??
      readCodeLabNotebookSnapshot({ fileId: fileIdArg, title: titleArg });

    if (!snap) {
      throw new Error(
        '未找到当前代码实验本，请先打开目标代码文件后再生成逻辑图。',
      );
    }

    const ownerKind = snap.fileId ? 'file' : 'draft';
    const ownerId = snap.fileId ?? snap.tabId ?? 'active';
    const scope: CodeLogicGraphScope =
      input.scope === 'group'
        ? 'group'
        : input.scope === 'cell'
          ? 'cell'
          : 'file';
    const scopeGroupId =
      parseOptionalString(input, 'scopeGroupId', 120) ?? null;
    const scopeCellId = parseOptionalString(input, 'scopeCellId', 120) ?? null;
    const scopeTargetId =
      scope === 'group' ? scopeGroupId : scope === 'cell' ? scopeCellId : null;

    const anchorCells: CodeLogicAnchorCellInput[] = snap.cells.map((c) => ({
      id: c.cellId,
      kind: c.kind,
      language: c.language,
      source: c.source,
      status: c.status,
      groupId: c.groupId,
      groupTitle: c.groupTitle,
      sqlConnectionId: c.sqlConnectionId,
      sqlResultVar: c.sqlResultVar,
    }));

    const existing = getLogicGraph(ownerKind, ownerId, scope, scopeTargetId);
    const groupTitle =
      scope === 'group' && scopeGroupId
        ? snap.cells.find((c) => c.groupId === scopeGroupId)?.groupTitle
        : undefined;
    const resolvedTitle = titleArg || groupTitle || snap.title;
    const payload: AgentLogicGraphPayload = {
      title: resolvedTitle,
      direction: input.direction === 'LR' ? 'LR' : 'TB',
      groups: Array.isArray(input.groups)
        ? (input.groups as AgentLogicGraphPayload['groups'])
        : [],
      nodes: Array.isArray(input.nodes)
        ? (input.nodes as AgentLogicGraphPayload['nodes'])
        : [],
      edges: Array.isArray(input.edges)
        ? (input.edges as AgentLogicGraphPayload['edges'])
        : [],
    };

    const validated = buildValidatedAgentLogicGraph(payload, {
      ownerKind,
      ownerId,
      title: resolvedTitle,
      cells: anchorCells,
      scope,
      scopeGroupId,
      scopeCellId,
      existingGraph: existing,
    });
    saveLogicGraph(validated);

    // Auto-open adaptive right dock / lower right split pane immediately
    openLogicGraphDock({
      ownerKind,
      ownerId,
      tabId: snap.tabId ?? ownerId,
      title: resolvedTitle,
      cells: anchorCells,
      scope,
      scopeGroupId,
      scopeCellId,
    });

    return {
      version: 1,
      permission: 'read',
      name: 'codelab_upsert_logic_graph',
      label: `生成代码逻辑图 · ${validated.title}`,
      summary: `已生成 ${validated.nodes.length} 个带源码行锚定的逻辑模块、${validated.edges.length} 条关系链路并在右侧展开`,
      result: {
        ok: true,
        ownerKind,
        ownerId,
        scope: validated.scope,
        scopeGroupId: validated.scopeGroupId ?? null,
        scopeCellId: validated.scopeCellId ?? null,
        nodeCount: validated.nodes.length,
        edgeCount: validated.edges.length,
        groupCount: validated.groups.length,
        direction: validated.direction,
        nodes: validated.nodes.map((n) => ({
          id: n.id,
          title: n.title,
          cellId: n.anchor.cellId,
          startLine: n.anchor.startLine,
          endLine: n.anchor.endLine,
        })),
      },
    };
  },

  async codelab_focus_logic_node(input): Promise<AgentToolResult> {
    assertOnlyKeys(input, [
      'nodeId',
      'fileId',
      'title',
      'scope',
      'scopeGroupId',
      'scopeCellId',
      'focusEditor',
    ]);
    const nodeId = requireString(input, 'nodeId', 80);
    const fileIdArg = parseOptionalString(input, 'fileId', 160);
    const titleArg = parseOptionalString(input, 'title', 200);
    const scope: CodeLogicGraphScope =
      input.scope === 'group'
        ? 'group'
        : input.scope === 'cell'
          ? 'cell'
          : 'file';
    const scopeGroupId =
      parseOptionalString(input, 'scopeGroupId', 120) ?? null;
    const scopeCellId = parseOptionalString(input, 'scopeCellId', 120) ?? null;
    const scopeTargetId =
      scope === 'group' ? scopeGroupId : scope === 'cell' ? scopeCellId : null;

    const liveBridge = getCodeLabLiveBridge();
    const snap =
      (await liveBridge?.readNotebook({
        fileId: fileIdArg,
        title: titleArg,
      })) ??
      readCodeLabNotebookSnapshot({ fileId: fileIdArg, title: titleArg });

    if (!snap) {
      throw new Error('未找到当前打开的代码实验本。');
    }

    const ownerKind = snap.fileId ? 'file' : 'draft';
    const ownerId = snap.fileId ?? snap.tabId ?? 'active';
    const ownerPrefix = makeLogicGraphOwnerKey(ownerKind, ownerId);
    const existing = getLogicGraph(ownerKind, ownerId, scope, scopeTargetId);
    if (!existing) {
      throw new Error(
        '当前范围尚未生成逻辑图，请先调用 codelab_upsert_logic_graph。',
      );
    }

    const target = existing.nodes.find((n) => n.id === nodeId);
    if (!target) {
      throw new Error(`逻辑图中未找到节点 ${nodeId}。`);
    }

    setLogicGraphFocusedNode(target.id);
    dispatchLocateCodeAnchor({
      tabId: snap.tabId ?? ownerId,
      ownerPrefix,
      cellId: target.anchor.cellId,
      startLine: target.anchor.startLine,
      endLine: target.anchor.endLine,
      focusEditor: Boolean(input.focusEditor),
    });

    return {
      version: 1,
      permission: 'read',
      name: 'codelab_focus_logic_node',
      label: `定位逻辑节点 · ${target.title}`,
      summary: `已聚焦「${target.title}」并定位至格 #${target.anchor.cellIndex} L${target.anchor.startLine}-${target.anchor.endLine}`,
      result: {
        ok: true,
        nodeId: target.id,
        title: target.title,
        cellId: target.anchor.cellId,
        startLine: target.anchor.startLine,
        endLine: target.anchor.endLine,
      },
    };
  },
};
