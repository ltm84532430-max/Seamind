import { beforeEach, describe, expect, it } from 'vitest';
import {
  applyRuntimeTelemetryToGraph,
  applySmartDefaultGroupFolding,
  auditGraphDrift,
  buildDocumentFromRustCpg,
  buildStaticCodeLogicGraph,
  buildValidatedAgentLogicGraph,
  cascadeDeleteLogicGraphForCell,
  cascadeDeleteLogicGraphForGroup,
  clearStaticAnalyzerCache,
  coalesceParallelEdges,
  computeBlastRadius,
  computeLineageSubgraph,
  deleteLogicGraph,
  estimateRenderedNodeHeight,
  findCycleBackEdgeIds,
  foldCollapsedGroups,
  getAvailableViewStats,
  getLogicGraph,
  getStaticAnalyzerCacheSize,
  hasLogicGraphForScope,
  layoutLogicGraph,
  layoutLogicGraphWithElk,
  makeLogicGraphOwnerKey,
  makeLogicGraphStorageKey,
  openLogicGraphDock,
  projectLogicGraphView,
  promoteDraftLogicGraphToFile,
  reconcileOrphanLogicGraphs,
  resolveLogicGraphHostSlot,
  routeAllLogicEdges,
  saveLogicGraph,
  serializeLogicGraphToMermaid,
  serializeLogicGraphToSvg,
  type CodeLogicAnchorCellInput,
  type CodeLogicGraphDocument,
  type RustCpgAnalyzeResponse,
} from '../src/terminal/logic-graph';
import {
  analyzeArchitectureHealth,
  buildLayeredArchitectureDocument,
} from '../src/development/architecture/architecture-health';
import type {
  ArchitectureLink,
  ArchitectureNode,
  ArchitectureSlice,
} from '../src/development/architecture/architecture-api';
import {
  CODELAB_COLLECTION_STORAGE_KEY,
  buildNotebookRenderItems,
  deleteCodeLabFile,
  loadCodeLabCollection,
  parseIpynbJson,
  serializeIpynbJson,
  upsertCodeLabFile,
  type CodeLabCell,
} from '../src/terminal/terminal-codelab-model';

const memoryStore = new Map<string, string>();
const mockLocalStorage: Storage = {
  get length() {
    return memoryStore.size;
  },
  clear() {
    memoryStore.clear();
  },
  getItem(key: string) {
    return memoryStore.get(key) ?? null;
  },
  key(index: number) {
    return Array.from(memoryStore.keys())[index] ?? null;
  },
  removeItem(key: string) {
    memoryStore.delete(key);
  },
  setItem(key: string, value: string) {
    memoryStore.set(key, value);
  },
};

beforeEach(() => {
  Object.defineProperty(globalThis, 'localStorage', {
    value: mockLocalStorage,
    configurable: true,
    writable: true,
  });
  memoryStore.clear();
});

describe('Code Logic Graph — Adaptive Right Dock Host Priority', () => {
  it('resolves exact right-sidebar vs lower-right split slots deterministically', () => {
    // 1. No right sidebar -> dedicated right sidebar
    expect(
      resolveLogicGraphHostSlot({
        universalSplitWithLabPrimary: false,
        workspaceDrawerOpen: false,
        codelabPinnedOpen: false,
      }),
    ).toBe('codelab-right-sidebar');

    // 2. Right pinned panel exists -> lower split below pinned output
    expect(
      resolveLogicGraphHostSlot({
        universalSplitWithLabPrimary: false,
        workspaceDrawerOpen: false,
        codelabPinnedOpen: true,
      }),
    ).toBe('codelab-pinned-bottom');

    // 3. Right workspace drawer exists -> lower split below drawer
    expect(
      resolveLogicGraphHostSlot({
        universalSplitWithLabPrimary: false,
        workspaceDrawerOpen: true,
        codelabPinnedOpen: true,
      }),
    ).toBe('workspace-drawer-bottom');

    // 4. Composite block focus mode ('全屏分析') splits lower-right pane without adding a 3rd column
    expect(
      resolveLogicGraphHostSlot({
        universalSplitWithLabPrimary: false,
        workspaceDrawerOpen: false,
        codelabPinnedOpen: true,
        codelabFocusModeOpen: true,
      }),
    ).toBe('codelab-focus-bottom');

    // 5. Workspace right drawer beats focus-mode split when open on the far right
    expect(
      resolveLogicGraphHostSlot({
        universalSplitWithLabPrimary: false,
        workspaceDrawerOpen: true,
        codelabPinnedOpen: true,
        codelabFocusModeOpen: true,
      }),
    ).toBe('workspace-drawer-bottom');

    // 6. Universal split with Lab left + Agent/Knowledge right -> lower split of right pane
    expect(
      resolveLogicGraphHostSlot({
        universalSplitWithLabPrimary: true,
        workspaceDrawerOpen: true,
        codelabPinnedOpen: true,
        codelabFocusModeOpen: true,
      }),
    ).toBe('app-secondary-bottom');
  });
});

describe('Code Logic Graph — L0 Multi-Language Static Analyzer & Cross-Cell Bus', () => {
  it('round-trips a composite notebook and maps result reads to the preceding SQL cell', () => {
    const cells: CodeLabCell[] = [
      {
        id: 'steps',
        kind: 'markdown',
        language: 'python',
        source: '## 数据准备',
      },
      {
        id: 'query',
        kind: 'code',
        language: 'sql',
        source: 'SELECT * FROM sales;',
        sqlResultVar: 'result',
        sqlConnectionId: 'warehouse',
        sqlAttachDbIds: ['local'],
        sqlPageSize: 100,
      },
      {
        id: 'chart',
        kind: 'code',
        language: 'python',
        source: 'data = sm_load("result")\nprint(len(data))',
      },
      {
        id: 'future',
        kind: 'code',
        language: 'sql',
        source: 'SELECT * FROM archive;',
        sqlResultVar: 'result',
      },
    ].map((cell): CodeLabCell => ({
      ...cell,
      kind: cell.kind as CodeLabCell['kind'],
      language: cell.language as CodeLabCell['language'],
      status: 'idle',
      stdinInput: '',
      executionCount: null,
      outputs: [],
      groupId: 'analysis',
      groupTitle: 'SQL 到 Python',
    }));
    const copy = serializeIpynbJson(cells, 'python', '数据库分析', {
      sourceOnly: true,
    });
    const restored = parseIpynbJson(copy, { sourceOnly: true });
    expect(restored.cells.map((cell) => cell.source)).toEqual(
      cells.map((cell) => cell.source),
    );
    expect(restored.cells[1]).toMatchObject({
      sqlConnectionId: 'warehouse',
      sqlAttachDbIds: ['local'],
      sqlPageSize: 100,
      sqlResultVar: 'result',
    });
    expect(buildNotebookRenderItems(restored.cells)).toMatchObject([
      {
        kind: 'group',
        groupId: 'analysis',
        title: 'SQL 到 Python',
        cells: Array.from({ length: 4 }, (_, index) => ({ index })),
      },
    ]);

    const graph = buildStaticCodeLogicGraph({
      ownerKind: 'file',
      ownerId: 'notebook',
      title: restored.title,
      cells: restored.cells,
      scope: 'group',
      scopeGroupId: 'analysis',
    });
    const transfers = graph.edges.filter(
      (edge) =>
        edge.kind === 'bus_transfer' &&
        edge.label === 'result' &&
        graph.nodes.find((node) => node.id === edge.targetNodeId)?.language ===
          'python',
    );
    expect(transfers).toHaveLength(1);
    expect(
      graph.nodes.find((node) => node.id === transfers[0].sourceNodeId)?.anchor
        .cellIndex,
    ).toBe(2);
    expect(
      graph.nodes.find((node) => node.id === transfers[0].targetNodeId)?.anchor
        .cellIndex,
    ).toBe(3);
  });

  it('parses SQL CTE + Window + JOIN query with exact line spans and shared bus export', () => {
    const cells: CodeLogicAnchorCellInput[] = [
      {
        id: 'cell-sql-1',
        kind: 'code',
        language: 'sql',
        sqlResultVar: 'us_returns',
        source: `-- 区间涨跌幅计算
WITH r AS (
  SELECT b.security_id, b.trading_date, b.adjusted_close,
         row_number() OVER (PARTITION BY b.security_id ORDER BY b.trading_date) AS rn
  FROM market.daily_bars AS b
  WHERE b.trading_date >= DATE '2025-01-01'
)
SELECT s.symbol,
       max(r.adjusted_close) FILTER (WHERE r.rn = 1) AS p_start
FROM r
JOIN reference.securities AS s ON s.security_id = r.security_id
GROUP BY s.symbol;`,
      },
    ];

    const graph = buildStaticCodeLogicGraph({
      ownerKind: 'file',
      ownerId: 'file-sql-1',
      title: 'SQL 笔记.sql',
      cells,
    });

    expect(graph.generator).toBe('static-ast');
    const sourceNames = graph.nodes
      .filter((n) => n.kind === 'source')
      .map((n) => n.title);
    expect(sourceNames).toContain('market.daily_bars');
    expect(sourceNames).toContain('reference.securities');

    const cteNode = graph.nodes.find((n) => n.kind === 'cte');
    expect(cteNode).toBeDefined();
    expect(cteNode?.title).toContain('r');
    expect(cteNode?.anchor.startLine).toBe(2);
    expect(cteNode?.anchor.endLine).toBe(7);

    const busNode = graph.nodes.find((n) => n.kind === 'bus');
    expect(busNode?.title).toContain('us_returns');
    expect(graph.edges.some((e) => e.kind === 'bus_transfer')).toBe(true);
  });

  it('stitches polyglot SQL -> Python -> R shared bus lineage and Lezer Python/C++ AST calls', () => {
    const cells: CodeLogicAnchorCellInput[] = [
      {
        id: 'c1',
        kind: 'code',
        language: 'sql',
        sqlResultVar: 'analysis_base',
        source: `SELECT region, revenue, profit FROM sales.quarterly;`,
      },
      {
        id: 'c2',
        kind: 'code',
        language: 'python',
        source: `def compute_margin(df):
    df['margin'] = df['profit'] / df['revenue']
    return df

raw = sm_load("analysis_base")
if len(raw) > 0:
    clean = compute_margin(raw)
sm_save("analysis_clean", clean)`,
      },
      {
        id: 'c3',
        kind: 'code',
        language: 'r',
        source: `df <- sm_load("analysis_clean")
fit <- lm(profit ~ revenue, data = df)
plot(df$revenue, df$profit)`,
      },
      {
        id: 'c4',
        kind: 'code',
        language: 'cpp',
        source: `int square(int x) {
  return x * x;
}
int main() {
  return square(4);
}`,
      },
    ];

    const graph = buildStaticCodeLogicGraph({
      ownerKind: 'file',
      ownerId: 'polyglot-1',
      title: '多语言分析.ipynb',
      cells,
    });

    // Cross-cell shared bus links SQL -> Python and Python -> R
    const busEdges = graph.edges.filter((e) => e.kind === 'bus_transfer');
    expect(busEdges.some((e) => e.label === 'analysis_base')).toBe(true);
    expect(busEdges.some((e) => e.label === 'analysis_clean')).toBe(true);

    // Python Lezer AST detects function + call edge
    expect(graph.nodes.some((n) => n.title.includes('compute_margin'))).toBe(
      true,
    );
    expect(
      graph.edges.some(
        (e) => e.kind === 'call' && e.label === 'compute_margin()',
      ),
    ).toBe(true);

    // C++ Lezer AST detects main() calling square()
    expect(
      graph.edges.some((e) => e.kind === 'call' && e.label === 'square()'),
    ).toBe(true);
  });

  it('builds a holistic composite-block graph across SQL + Python + Markdown conclusion and ignores SQL comment mentions', () => {
    const cells: CodeLogicAnchorCellInput[] = [
      {
        id: 'unrelated-cell',
        kind: 'code',
        language: 'python',
        source: 'x = 123',
      },
      {
        id: 'blk-sql',
        kind: 'code',
        language: 'sql',
        groupId: 'grp-apple',
        groupTitle: 'APPLE分析',
        sqlResultVar: 'aapl_daily',
        source: `-- =====================================================
-- 分区 1 · SQL 抽数: 苹果全量日线 -> 共享总线 aapl_daily
-- 【表结构 · 星型模型】
-- market.daily_bars 事实表
-- security_id -> reference.securities 维表
-- 执行顺序: FROM/JOIN -> WHERE -> SELECT -> ORDER BY
-- =====================================================

SELECT b.trading_date, b.close, s.symbol
FROM market.daily_bars AS b
JOIN reference.securities AS s ON s.security_id = b.security_id
WHERE s.symbol = 'AAPL'
ORDER BY b.trading_date;`,
      },
      {
        id: 'blk-py',
        kind: 'code',
        language: 'python',
        groupId: 'grp-apple',
        groupTitle: 'APPLE分析',
        source: `df = sm_load("aapl_daily")
def calc_sharpe(frame):
    return frame["close"].pct_change().mean()

score = calc_sharpe(df)
print(score)`,
      },
      {
        id: 'blk-md',
        kind: 'markdown',
        language: 'markdown',
        groupId: 'grp-apple',
        groupTitle: 'APPLE分析',
        source: `### 苹果复盘结论\n长期年化表现稳健，回撤可控。`,
      },
    ];

    const graph = buildStaticCodeLogicGraph({
      ownerKind: 'file',
      ownerId: 'nb-apple',
      title: 'APPLE分析',
      cells,
      scope: 'group',
      scopeGroupId: 'grp-apple',
    });

    expect(graph.scope).toBe('group');
    expect(graph.scopeGroupId).toBe('grp-apple');
    expect(
      makeLogicGraphStorageKey(
        graph.ownerKind,
        graph.ownerId,
        graph.scope,
        graph.scopeGroupId,
      ),
    ).toBe('file:nb-apple::group:grp-apple');

    // Only composite block's 3 partitions should be included (unrelated-cell excluded)
    expect(graph.nodes.some((n) => n.anchor.cellId === 'unrelated-cell')).toBe(
      false,
    );
    expect(graph.groups.length).toBe(3);
    expect(graph.groups[0].title).toContain('分区 1');
    expect(graph.groups[1].title).toContain('分区 2');
    expect(graph.groups[2].title).toContain('分区 3');

    // SQL comment-line avoidance: market.daily_bars & reference.securities MUST anchor to FROM/JOIN (lines 10 & 11), NOT lines 4 & 5!
    const barsNode = graph.nodes.find((n) => n.title === 'market.daily_bars')!;
    const secNode = graph.nodes.find(
      (n) => n.title === 'reference.securities',
    )!;
    const mainSqlNode = graph.nodes.find(
      (n) => n.anchor.cellId === 'blk-sql' && n.kind === 'transform',
    )!;
    expect(barsNode.anchor.startLine).toBe(10);
    expect(secNode.anchor.startLine).toBe(11);
    expect(mainSqlNode.anchor.startLine).toBe(9);

    // Cross-partition shared bus SQL -> Python
    expect(
      graph.edges.some(
        (e) => e.kind === 'bus_transfer' && e.label === 'aapl_daily',
      ),
    ).toBe(true);

    // Markdown conclusion sink node wired from preceding Python partition
    const mdNode = graph.nodes.find((n) => n.anchor.cellId === 'blk-md')!;
    expect(mdNode.kind).toBe('sink');
    expect(mdNode.title).toContain('苹果复盘结论');
    expect(graph.edges.some((e) => e.targetNodeId === mdNode.id)).toBe(true);
  });
});

describe('Code Logic Graph — Sugiyama Layout, Routing, Lineage BFS & SVG Export', () => {
  it('breaks cycles cleanly, lays out TB/LR non-overlapping, routes multi-ports, and computes lineage BFS', () => {
    const cells: CodeLogicAnchorCellInput[] = [
      {
        id: 'c1',
        kind: 'code',
        language: 'python',
        source: `a = 1\nb = 2\nc = 3\nd = 4`,
      },
    ];
    const doc = buildValidatedAgentLogicGraph(
      {
        title: '循环校验图',
        groups: [{ id: 'g1', title: '核心管道' }],
        nodes: [
          {
            id: 'n1',
            kind: 'source',
            groupId: 'g1',
            title: '输入',
            cellId: 'c1',
            startLine: 1,
            endLine: 1,
          },
          {
            id: 'n2',
            kind: 'transform',
            groupId: 'g1',
            title: '处理 A',
            cellId: 'c1',
            startLine: 2,
            endLine: 2,
          },
          {
            id: 'n3',
            kind: 'branch',
            groupId: 'g1',
            title: '分支 B',
            cellId: 'c1',
            startLine: 3,
            endLine: 3,
          },
          {
            id: 'n4',
            kind: 'sink',
            groupId: 'g1',
            title: '输出',
            cellId: 'c1',
            startLine: 4,
            endLine: 4,
          },
        ],
        edges: [
          {
            sourceNodeId: 'n1',
            targetNodeId: 'n2',
            kind: 'data_flow',
            label: 'raw',
          },
          { sourceNodeId: 'n2', targetNodeId: 'n3', kind: 'control_flow' },
          {
            sourceNodeId: 'n3',
            targetNodeId: 'n4',
            kind: 'branch_true',
            label: 'ok',
          },
          {
            sourceNodeId: 'n3',
            targetNodeId: 'n2',
            kind: 'branch_false',
            label: 'retry',
          },
          { sourceNodeId: 'n1', targetNodeId: 'missing', kind: 'data_flow' }, // invalid edge must be dropped
        ],
      },
      {
        ownerKind: 'file',
        ownerId: 'f-cyc',
        title: '循环校验图',
        cells,
        scope: 'file',
      },
    );

    expect(doc.edges.length).toBe(4);
    const backEdges = findCycleBackEdgeIds(doc.nodes, doc.edges);
    expect(backEdges.size).toBe(1);

    // LR layout places downstream nodes further right
    const lr = layoutLogicGraph(doc, { direction: 'LR' });
    const n1 = lr.nodes.find((n) => n.id === 'n1')!;
    const n4 = lr.nodes.find((n) => n.id === 'n4')!;
    expect(n4.x).toBeGreaterThan(n1.x);
    expect(lr.groups[0].bounds).toBeDefined();

    // Multi-port router handles forward & back edges cleanly
    const routed = routeAllLogicEdges(lr.nodes, lr.edges, 'LR');
    expect(routed.length).toBe(4);
    expect(routed.some((r) => r.isBackEdge)).toBe(true);

    // Lineage BFS from n2 reaches n1 upstream and n3, n4 downstream
    const lineage = computeLineageSubgraph('n2', lr.edges);
    expect(lineage.upstreamNodeIds.has('n1')).toBe(true);
    expect(lineage.downstreamNodeIds.has('n4')).toBe(true);

    // Standalone SVG serializer produces crisp XML
    const exported = serializeLogicGraphToSvg(lr, 'dark');
    expect(exported.svg).toContain('<svg');
    expect(exported.svg).toContain('核心管道');
    expect(exported.svg).toContain('处理 A');
  });

  it('caches per-cell AST analysis incrementally, preserves real notebook cellIndex, and separates colliding edge labels', () => {
    clearStaticAnalyzerCache();
    expect(getStaticAnalyzerCacheSize()).toBe(0);

    const cells: CodeLogicAnchorCellInput[] = [
      { id: 'c-pad-1', kind: 'code', language: 'python', source: 'a = 1' },
      { id: 'c-pad-2', kind: 'code', language: 'python', source: 'b = 2' },
      {
        id: 'c-sql-1',
        kind: 'code',
        language: 'sql',
        groupId: 'grp-perf',
        groupTitle: '性能区块',
        sqlResultVar: 'base_df',
        source: `SELECT security_id, close FROM market.daily_bars;`,
      },
      {
        id: 'c-sql-2',
        kind: 'code',
        language: 'sql',
        groupId: 'grp-perf',
        groupTitle: '性能区块',
        source: `WITH mkt AS (SELECT * FROM market.daily_bars),
aapl AS (SELECT * FROM market.daily_bars WHERE security_id = 'AAPL')
SELECT * FROM mkt JOIN aapl ON mkt.security_id = aapl.security_id;`,
      },
    ];

    const g1 = buildStaticCodeLogicGraph({
      ownerKind: 'file',
      ownerId: 'perf-nb',
      title: '性能区块',
      cells,
      scope: 'group',
      scopeGroupId: 'grp-perf',
    });

    // Two cells parsed and cached
    expect(getStaticAnalyzerCacheSize()).toBe(2);

    // Real notebook 1-based cellIndex (3 and 4, NOT renumbered to 1 and 2!)
    const sql2Nodes = g1.nodes.filter((n) => n.anchor.cellId === 'c-sql-2');
    expect(sql2Nodes.every((n) => n.anchor.cellIndex === 4)).toBe(true);

    // Auditing against full notebook cells MUST preserve cellIndex === 4 and report isStale === false (no false drift!)
    const audited = auditGraphDrift(g1, cells);
    expect(audited.isStale).toBe(false);
    expect(
      audited.healedGraph.nodes
        .filter((n) => n.anchor.cellId === 'c-sql-2')
        .every((n) => n.anchor.cellIndex === 4),
    ).toBe(true);

    // AI semantic synthesis in composite-block scope must map relative partition cellIndex (1..2)
    // to the authentic block cells (real notebook indices 3 & 4), never hidden cells outside the block!
    const aiGraph = buildValidatedAgentLogicGraph(
      {
        title: 'AI 性能精绘',
        groups: [{ id: 'g1', title: 'SQL 阶段' }],
        nodes: [
          {
            id: 'ai-1',
            kind: 'transform',
            groupId: 'g1',
            title: '分区 2 关联查询',
            cellIndex: 2, // LLM returned relative partition #2 instead of notebook index 4
            startLine: 1,
            endLine: 3,
          },
        ],
        edges: [],
      },
      {
        ownerKind: 'file',
        ownerId: 'perf-nb',
        title: '性能区块',
        cells,
        scope: 'group',
        scopeGroupId: 'grp-perf',
      },
    );
    expect(aiGraph.nodes[0].anchor.cellId).toBe('c-sql-2');
    expect(aiGraph.nodes[0].anchor.cellIndex).toBe(4);
    expect(auditGraphDrift(aiGraph, cells).isStale).toBe(false);

    // Sequential stitching must NOT point bus node `base_df` straight into external physical DB table `market.daily_bars`
    const busNode = g1.nodes.find((n) => n.kind === 'bus');
    const c2SourceNode = sql2Nodes.find((n) => n.kind === 'source');
    expect(
      g1.edges.some(
        (e) =>
          e.sourceNodeId === busNode?.id && e.targetNodeId === c2SourceNode?.id,
      ),
    ).toBe(false);

    // Parallel edges from market.daily_bars -> CTE mkt & CTE aapl must get non-identical label coordinates
    const routed = routeAllLogicEdges(g1.nodes, g1.edges, 'TB');
    const labeledFromSource = routed.filter(
      (r) => r.edge.sourceNodeId === c2SourceNode?.id && r.edge.label,
    );
    expect(labeledFromSource.length).toBeGreaterThanOrEqual(2);
    const [r0, r1] = labeledFromSource;
    const dist = Math.hypot(
      r0.labelPoint.x - r1.labelPoint.x,
      r0.labelPoint.y - r1.labelPoint.y,
    );
    expect(dist).toBeGreaterThan(8);

    // Rebuilding with 1 unchanged cell + 1 edited cell reuses cache & only adds 1 entry
    const edited = cells.map((c) =>
      c.id === 'c-sql-1'
        ? { ...c, source: 'SELECT security_id, open FROM market.daily_bars;' }
        : c,
    );
    buildStaticCodeLogicGraph({
      ownerKind: 'file',
      ownerId: 'perf-nb',
      title: '性能区块',
      cells: edited,
      scope: 'group',
      scopeGroupId: 'grp-perf',
    });
    expect(getStaticAnalyzerCacheSize()).toBe(3);
  });
});

describe('Code Logic Graph — Drift Re-anchoring & Strict Cascade Lifecycle', () => {
  it('auto-reanchors shifted lines and flags materially modified nodes as drifted', () => {
    const originalCells: CodeLogicAnchorCellInput[] = [
      {
        id: 'c1',
        kind: 'code',
        language: 'python',
        source: `def alpha():\n    return 42\n\ndef beta():\n    return alpha() + 1`,
      },
    ];
    const graph = buildStaticCodeLogicGraph({
      ownerKind: 'file',
      ownerId: 'f-drift',
      title: 'drift.py',
      cells: originalCells,
    });

    // Shift alpha() down by 3 lines, materially rewrite beta()
    const editedCells: CodeLogicAnchorCellInput[] = [
      {
        id: 'c1',
        kind: 'code',
        language: 'python',
        source: `# header 1\n# header 2\n# header 3\ndef alpha():\n    return 42\n\ndef gamma_rewritten():\n    return 999`,
      },
    ];

    const audit = auditGraphDrift(graph, editedCells);
    const alphaNode = audit.healedGraph.nodes.find((n) =>
      n.title.includes('alpha'),
    )!;
    const betaNode = audit.healedGraph.nodes.find((n) =>
      n.title.includes('beta'),
    )!;

    expect(audit.nodeDriftById[alphaNode.id]).toBe('reanchored');
    expect(alphaNode.anchor.startLine).toBe(4);
    expect(audit.nodeDriftById[betaNode.id]).toBe('drifted');
    expect(audit.isStale).toBe(true);
  });

  it('enforces FK cascade on source deletion while keeping graph deletion non-destructive to source', () => {
    // Seed a real saved CodeLab file
    upsertCodeLabFile({
      id: 'codelab-src-1',
      title: 'alpha_strategy.py',
      folder: '量化研究',
      language: 'python',
      cells: [
        {
          id: 'c1',
          kind: 'code',
          language: 'python',
          source: 'def run():\n    return 1',
          stdinInput: '',
          executionCount: null,
          status: 'idle',
          outputs: [],
        },
      ],
      tags: ['Python'],
      starred: false,
    });

    const graph = buildStaticCodeLogicGraph({
      ownerKind: 'file',
      ownerId: 'codelab-src-1',
      title: 'alpha_strategy.py',
      cells: [
        {
          id: 'c1',
          kind: 'code',
          language: 'python',
          source: 'def run():\n    return 1',
        },
      ],
    });
    saveLogicGraph(graph);
    expect(getLogicGraph('file', 'codelab-src-1')).not.toBeNull();

    // 1. Deleting the visualization does NOT affect the source CodeLabSavedFile!
    expect(
      deleteLogicGraph(makeLogicGraphOwnerKey('file', 'codelab-src-1')),
    ).toBe(true);
    expect(getLogicGraph('file', 'codelab-src-1')).toBeNull();
    const stillExists = loadCodeLabCollection().find(
      (f) => f.id === 'codelab-src-1',
    );
    expect(stillExists).toBeDefined();
    expect(stillExists?.cells[0].source).toBe('def run():\n    return 1');

    // 2. Re-bind a draft graph -> promote to file -> then delete source file -> graph MUST cascade disappear!
    const draftGraph = buildStaticCodeLogicGraph({
      ownerKind: 'draft',
      ownerId: 'tab-99',
      title: '未命名',
      cells: [
        {
          id: 'c1',
          kind: 'code',
          language: 'python',
          source: 'def run():\n    return 1',
        },
      ],
    });
    saveLogicGraph(draftGraph);
    const promoted = promoteDraftLogicGraphToFile(
      'tab-99',
      'codelab-src-1',
      'alpha_strategy.py',
    );
    expect(promoted?.ownerKind).toBe('file');
    expect(getLogicGraph('draft', 'tab-99')).toBeNull();
    expect(getLogicGraph('file', 'codelab-src-1')).not.toBeNull();

    // Deleting source file triggers atomic cascade purge!
    deleteCodeLabFile('codelab-src-1');
    expect(getLogicGraph('file', 'codelab-src-1')).toBeNull();
    expect(
      JSON.parse(memoryStore.get(CODELAB_COLLECTION_STORAGE_KEY) || '[]').some(
        (f: { id: string }) => f.id === 'codelab-src-1',
      ),
    ).toBe(false);

    // 3. Startup orphan reconciler sweeps stale file graphs (including scoped group/cell keys)
    saveLogicGraph({ ...graph, ownerKind: 'file', ownerId: 'ghost-file' });
    saveLogicGraph({
      ...graph,
      ownerKind: 'file',
      ownerId: 'ghost-file',
      scope: 'group',
      scopeGroupId: 'grp-ghost',
    });
    const swept = reconcileOrphanLogicGraphs(new Set(['alive-file']));
    expect(swept).toContain('file:ghost-file');
    expect(swept).toContain('file:ghost-file::group:grp-ghost');
    expect(getLogicGraph('file', 'ghost-file')).toBeNull();
    expect(
      getLogicGraph('file', 'ghost-file', 'group', 'grp-ghost'),
    ).toBeNull();
  });

  it('isolates file, composite-block, and cell graph scopes with granular cascade deletes and multi-scope draft promotion', () => {
    const sampleCells: CodeLogicAnchorCellInput[] = [
      {
        id: 'cell-a',
        kind: 'code',
        language: 'sql',
        groupId: 'grp-1',
        groupTitle: 'APPLE分析',
        sqlResultVar: 'aapl',
        source: 'SELECT * FROM market.daily_bars;',
      },
      {
        id: 'cell-b',
        kind: 'code',
        language: 'python',
        groupId: 'grp-1',
        groupTitle: 'APPLE分析',
        source: 'df = sm_load("aapl")\nprint(len(df))',
      },
      {
        id: 'cell-c',
        kind: 'code',
        language: 'python',
        groupId: 'grp-2',
        groupTitle: 'MSFT分析',
        source: 'x = 42',
      },
    ];

    // Save draft file + group-1 + cell-a + cell-b + group-2 graphs simultaneously
    saveLogicGraph(
      buildStaticCodeLogicGraph({
        ownerKind: 'draft',
        ownerId: 'tab-multi',
        title: '草稿',
        cells: sampleCells,
        scope: 'file',
      }),
    );
    saveLogicGraph(
      buildStaticCodeLogicGraph({
        ownerKind: 'draft',
        ownerId: 'tab-multi',
        title: 'APPLE分析',
        cells: sampleCells,
        scope: 'group',
        scopeGroupId: 'grp-1',
      }),
    );
    saveLogicGraph(
      buildStaticCodeLogicGraph({
        ownerKind: 'draft',
        ownerId: 'tab-multi',
        title: '单格 A',
        cells: sampleCells,
        scope: 'cell',
        scopeCellId: 'cell-a',
      }),
    );
    saveLogicGraph(
      buildStaticCodeLogicGraph({
        ownerKind: 'draft',
        ownerId: 'tab-multi',
        title: '单格 B',
        cells: sampleCells,
        scope: 'cell',
        scopeCellId: 'cell-b',
      }),
    );
    saveLogicGraph(
      buildStaticCodeLogicGraph({
        ownerKind: 'draft',
        ownerId: 'tab-multi',
        title: 'MSFT分析',
        cells: sampleCells,
        scope: 'group',
        scopeGroupId: 'grp-2',
      }),
    );

    // Promote draft -> saved file: ALL 5 scopes migrate atomically!
    promoteDraftLogicGraphToFile('tab-multi', 'file-multi', '多区块.ipynb');
    expect(hasLogicGraphForScope('file', 'file-multi', 'file')).toBe(true);
    expect(hasLogicGraphForScope('file', 'file-multi', 'group', 'grp-1')).toBe(
      true,
    );
    expect(hasLogicGraphForScope('file', 'file-multi', 'cell', 'cell-a')).toBe(
      true,
    );
    expect(hasLogicGraphForScope('file', 'file-multi', 'cell', 'cell-b')).toBe(
      true,
    );
    expect(hasLogicGraphForScope('file', 'file-multi', 'group', 'grp-2')).toBe(
      true,
    );
    expect(hasLogicGraphForScope('draft', 'tab-multi', 'group', 'grp-1')).toBe(
      false,
    );

    // Deleting a single cell purges ONLY that cell's graph
    expect(cascadeDeleteLogicGraphForCell('file', 'file-multi', 'cell-a')).toBe(
      true,
    );
    expect(hasLogicGraphForScope('file', 'file-multi', 'cell', 'cell-a')).toBe(
      false,
    );
    expect(hasLogicGraphForScope('file', 'file-multi', 'group', 'grp-1')).toBe(
      true,
    );

    // Deleting composite block grp-1 purges grp-1 + remaining child cell-b, preserving file & grp-2
    const purgedGroupKeys = cascadeDeleteLogicGraphForGroup(
      'file',
      'file-multi',
      'grp-1',
      ['cell-a', 'cell-b'],
    );
    expect(purgedGroupKeys).toContain('file:file-multi::group:grp-1');
    expect(purgedGroupKeys).toContain('file:file-multi::cell:cell-b');
    expect(hasLogicGraphForScope('file', 'file-multi', 'group', 'grp-1')).toBe(
      false,
    );
    expect(hasLogicGraphForScope('file', 'file-multi', 'cell', 'cell-b')).toBe(
      false,
    );
    expect(hasLogicGraphForScope('file', 'file-multi', 'file')).toBe(true);
    expect(hasLogicGraphForScope('file', 'file-multi', 'group', 'grp-2')).toBe(
      true,
    );

    // Deleting saved file cascades EVERY remaining scoped key (file + grp-2)
    upsertCodeLabFile({
      id: 'file-multi',
      title: '多区块.ipynb',
      folder: '研究',
      language: 'python',
      cells: [],
      tags: [],
      starred: false,
    });
    deleteCodeLabFile('file-multi');
    expect(hasLogicGraphForScope('file', 'file-multi', 'file')).toBe(false);
    expect(hasLogicGraphForScope('file', 'file-multi', 'group', 'grp-2')).toBe(
      false,
    );
  });

  it('decomposes realistic pandas/matplotlib scripts into a rigorous variable-lineage DAG, avoids stub boxes on boilerplate or undrawn scopes, and encloses every node within swimlane bounds', () => {
    const populationScript = `import pandas as pd
import matplotlib.pyplot as plt

plt.rcParams["font.sans-serif"] = ["Microsoft YaHei", "SimHei"]
plt.rcParams["axes.unicode_minus"] = False

if "df_population_with_un_projections" not in dir():
    df_population_with_un_projections = pd.read_csv(
        r"C:\\Users\\l8453\\Desktop\\population-with-un-projections\\population-with-un-projections.csv")

world = (df_population_with_un_projections
    .query("Entity == 'World'")
    .sort_values("Year")
    .copy())

world["历史人口"] = world["Population"]
world["预测人口"] = world["Population (Projected)"]
world["总人口"] = world["历史人口"].fillna(world["预测人口"])
world["十亿"] = world["总人口"] / 1e9

hist = world.dropna(subset=["历史人口"])
proj = world.dropna(subset=["预测人口"])
proj_line = pd.concat([hist.tail(1), proj])

peak = world.loc[world["十亿"].idxmax()]
v1950, v2023, v2100 = hist["十亿"].iloc[0], hist["十亿"].iloc[-1], proj["十亿"].iloc[-1]
cagr = (v2023 / v1950) ** (1 / (hist["Year"].iloc[-1] - hist["Year"].iloc[0])) - 1

fig, ax = plt.subplots(figsize=(12, 6.3))
ax.fill_between(world["Year"], world["十亿"], color="#1f6feb", alpha=0.07)
ax.plot(hist["Year"], hist["十亿"], color="#1f6feb", lw=2.8)
ax.plot(proj_line["Year"], proj_line["十亿"], color="#e8590c", lw=2.4)
ax.scatter([peak["Year"]], [peak["十亿"]], s=60)

for yr, val, txt, dx, dy in [(1950, v1950, "1950", 4, 0.35)]:
    ax.annotate(txt, (yr, val))`;

    const cells: CodeLogicAnchorCellInput[] = [
      {
        id: 'pop-cell',
        kind: 'code',
        language: 'python',
        groupId: 'grp-pop',
        groupTitle: '复合分析区块 #1',
        status: 'success',
        durationMs: 917,
        source: populationScript,
      },
    ];

    // 1. Opening dock for an undrawn scope must NOT fabricate & persist a stub graph by default
    openLogicGraphDock({
      ownerKind: 'file',
      ownerId: 'nb-undrawn',
      tabId: 'tab-undrawn',
      title: '复合分析区块 #1',
      cells,
      scope: 'group',
      scopeGroupId: 'grp-pop',
    });
    expect(
      hasLogicGraphForScope('file', 'nb-undrawn', 'group', 'grp-pop'),
    ).toBe(false);

    // 2. Boilerplate/import-only cell produces 0 nodes (never manufactures a lonely stub box)
    const boilerplateGraph = buildStaticCodeLogicGraph({
      ownerKind: 'file',
      ownerId: 'nb-empty',
      title: '仅导入配置',
      cells: [
        {
          id: 'bp-1',
          kind: 'code',
          language: 'python',
          source: `import pandas as pd\nimport matplotlib.pyplot as plt\nplt.rcParams["axes.unicode_minus"] = False`,
        },
      ],
    });
    expect(boilerplateGraph.nodes).toHaveLength(0);

    // 3. Explicit AST analysis decomposes the full pandas+matplotlib pipeline with real variable lineage
    const graph = buildStaticCodeLogicGraph({
      ownerKind: 'file',
      ownerId: 'nb-pop',
      title: '复合分析区块 #1',
      cells,
      scope: 'group',
      scopeGroupId: 'grp-pop',
    });

    expect(graph.nodes.length).toBeGreaterThanOrEqual(5);
    expect(graph.nodes.some((n) => n.kind === 'source')).toBe(true);
    expect(
      graph.nodes.filter((n) => n.kind === 'transform').length,
    ).toBeGreaterThanOrEqual(3);
    expect(graph.nodes.some((n) => n.kind === 'sink')).toBe(true);
    // Annotation loop coalesced into chart sink instead of spawning a stray loop
    expect(graph.nodes.some((n) => n.kind === 'loop')).toBe(false);
    // Real variable-named dataflow edges link the stages
    const dfLabels = graph.edges
      .filter((e) => e.kind === 'data_flow')
      .map((e) => e.label ?? '');
    expect(
      dfLabels.some((l) => l.includes('df_population_with_un_projections')),
    ).toBe(true);
    expect(dfLabels.some((l) => l.includes('world'))).toBe(true);

    // 4. Every node's rendered height fits strictly inside its swimlane group bounds (zero overflow)
    const groupById = new Map(graph.groups.map((g) => [g.id, g]));
    for (const node of graph.nodes) {
      if (!node.groupId) continue;
      const bounds = groupById.get(node.groupId)?.bounds;
      expect(bounds).toBeDefined();
      if (bounds) {
        const renderedH = estimateRenderedNodeHeight(node);
        expect(node.y).toBeGreaterThanOrEqual(bounds.y + 28);
        expect(node.y + renderedH).toBeLessThanOrEqual(
          bounds.y + bounds.height,
        );
      }
    }
  });
});

describe('Code Logic Intelligence 2.0 — P0 ELK Layout, Phase Folding, Obstacle Routing & P1 CPG v2', () => {
  it('eliminates 15-node vertical collapse with ELK LR layout, coalesces parallel edges, and auto-folds dense plot phases', async () => {
    const cells: CodeLogicAnchorCellInput[] = [
      {
        id: 'pop-15',
        kind: 'code',
        language: 'python',
        source: Array.from(
          { length: 65 },
          (_, i) => `line_${i + 1} = ${i}`,
        ).join('\n'),
      },
    ];

    const payload = {
      title: '复合分析区块 #1',
      groups: [
        { id: 'g1', title: '环境与数据源', subtitle: '加载与缓存守卫' },
        {
          id: 'g2',
          title: '数据清洗与指标计算',
          subtitle: '世界筛选与峰值计算',
        },
        { id: 'g3', title: '主图绘制', subtitle: '7步Matplotlib可视化修饰' },
      ],
      nodes: [
        {
          id: 'n1',
          kind: 'guard',
          groupId: 'g1',
          title: '缓存检查与CSV加载',
          cellId: 'pop-15',
          startLine: 1,
          endLine: 6,
          outputs: ['df'],
        },
        {
          id: 'n2',
          kind: 'transform',
          groupId: 'g2',
          title: '筛选世界实体并排序',
          cellId: 'pop-15',
          startLine: 8,
          endLine: 12,
          inputs: ['df'],
          outputs: ['world'],
        },
        {
          id: 'n3',
          kind: 'transform',
          groupId: 'g2',
          title: '列衍生与十亿换算',
          cellId: 'pop-15',
          startLine: 14,
          endLine: 18,
          inputs: ['world'],
          outputs: ['world'],
          mutates: ['world'],
        },
        {
          id: 'n4',
          kind: 'transform',
          groupId: 'g2',
          title: '拆分历史与预测序列',
          cellId: 'pop-15',
          startLine: 20,
          endLine: 23,
          inputs: ['world'],
          outputs: ['hist', 'proj'],
        },
        {
          id: 'n5',
          kind: 'transform',
          groupId: 'g2',
          title: '计算峰值与CAGR',
          cellId: 'pop-15',
          startLine: 25,
          endLine: 28,
          inputs: ['world', 'hist', 'proj'],
          outputs: ['peak', 'cagr'],
        },
        {
          id: 'n6',
          kind: 'sink',
          groupId: 'g3',
          title: '初始化画布',
          cellId: 'pop-15',
          startLine: 30,
          endLine: 32,
          inputs: ['world'],
          outputs: ['fig', 'ax'],
        },
        {
          id: 'n7',
          kind: 'sink',
          groupId: 'g3',
          title: '绘制历史与预测曲线',
          cellId: 'pop-15',
          startLine: 33,
          endLine: 36,
          inputs: ['ax', 'hist', 'proj'],
          outputs: ['ax'],
        },
        {
          id: 'n8',
          kind: 'sink',
          groupId: 'g3',
          title: '标记2023分界线',
          cellId: 'pop-15',
          startLine: 37,
          endLine: 39,
          inputs: ['ax'],
          outputs: ['ax'],
        },
        {
          id: 'n9',
          kind: 'sink',
          groupId: 'g3',
          title: '绘制峰值散点',
          cellId: 'pop-15',
          startLine: 40,
          endLine: 42,
          inputs: ['ax', 'peak'],
          outputs: ['ax'],
        },
        {
          id: 'n10',
          kind: 'sink',
          groupId: 'g3',
          title: '添加关键年份注释',
          cellId: 'pop-15',
          startLine: 43,
          endLine: 48,
          inputs: ['ax', 'peak'],
          outputs: ['ax'],
        },
        {
          id: 'n11',
          kind: 'sink',
          groupId: 'g3',
          title: '配置坐标轴与图例',
          cellId: 'pop-15',
          startLine: 50,
          endLine: 56,
          inputs: ['ax'],
          outputs: ['ax'],
        },
        {
          id: 'n12',
          kind: 'sink',
          groupId: 'g3',
          title: '导出高清图表',
          cellId: 'pop-15',
          startLine: 58,
          endLine: 62,
          inputs: ['fig'],
          outputs: ['png'],
        },
      ],
      edges: [
        {
          sourceNodeId: 'n1',
          targetNodeId: 'n2',
          kind: 'data_flow',
          label: 'df',
        },
        {
          sourceNodeId: 'n2',
          targetNodeId: 'n3',
          kind: 'mutates',
          label: 'world',
        },
        {
          sourceNodeId: 'n3',
          targetNodeId: 'n4',
          kind: 'data_flow',
          label: 'world',
        },
        {
          sourceNodeId: 'n3',
          targetNodeId: 'n5',
          kind: 'data_flow',
          label: 'world',
        },
        {
          sourceNodeId: 'n4',
          targetNodeId: 'n5',
          kind: 'data_flow',
          label: 'hist',
        },
        {
          sourceNodeId: 'n4',
          targetNodeId: 'n5',
          kind: 'data_flow',
          label: 'proj',
        },
        {
          sourceNodeId: 'n3',
          targetNodeId: 'n6',
          kind: 'data_flow',
          label: 'world',
        },
        {
          sourceNodeId: 'n6',
          targetNodeId: 'n7',
          kind: 'data_flow',
          label: 'ax',
        },
        {
          sourceNodeId: 'n4',
          targetNodeId: 'n7',
          kind: 'data_flow',
          label: 'hist',
        },
        { sourceNodeId: 'n7', targetNodeId: 'n8', kind: 'control_flow' },
        {
          sourceNodeId: 'n5',
          targetNodeId: 'n9',
          kind: 'data_flow',
          label: 'peak',
        },
        { sourceNodeId: 'n8', targetNodeId: 'n9', kind: 'control_flow' },
        { sourceNodeId: 'n9', targetNodeId: 'n10', kind: 'control_flow' },
        { sourceNodeId: 'n10', targetNodeId: 'n11', kind: 'control_flow' },
        {
          sourceNodeId: 'n11',
          targetNodeId: 'n12',
          kind: 'data_flow',
          label: 'fig',
        },
      ],
    };

    const doc = buildValidatedAgentLogicGraph(payload, {
      ownerKind: 'file',
      ownerId: 'pop-15-file',
      title: '复合分析区块 #1',
      cells,
      scope: 'group',
      scopeGroupId: 'g-all',
    });

    // 1. Default direction is LR and dense 7-step plot group auto-collapsed
    expect(doc.version).toBe(2);
    expect(doc.direction).toBe('LR');
    expect(doc.groups.find((g) => g.id === 'g3')?.collapsed).toBe(true);

    // 2. Parallel edges (n4 -> n5 carrying hist + proj) coalesced cleanly into 1 trunk edge
    const n4ToN5 = doc.edges.filter(
      (e) => e.sourceNodeId === 'n4' && e.targetNodeId === 'n5',
    );
    expect(n4ToN5).toHaveLength(1);
    expect(n4ToN5[0].bundledCarriers).toEqual(['hist', 'proj']);
    expect(n4ToN5[0].label).toBe('hist (+1)');

    // 3. Folding replaces 7 sink cards with 1 crisp super-node & rewires incoming edges
    const folded = foldCollapsedGroups(doc);
    expect(folded.nodes.length).toBe(6);
    const superNode = folded.nodes.find((n) => n.isCollapsedPhase);
    expect(superNode?.collapsedGroupId).toBe('g3');
    expect(superNode?.collapsedNodeCount).toBe(7);

    // 4. ELK compound layout computes LR coordinates + obstacle-free routedPoints
    const elkDoc = await layoutLogicGraphWithElk(folded, { direction: 'LR' });
    expect(elkDoc.layoutEngine).toBe('elk-layered');
    expect(elkDoc.edges.every((e) => (e.routedPoints?.length ?? 0) >= 2)).toBe(
      true,
    );
    // Mathematically verify ZERO routed edge segments penetrate any non-endpoint node box!
    for (const edge of elkDoc.edges) {
      const pts = edge.routedPoints ?? [];
      for (let i = 0; i < pts.length - 1; i += 1) {
        const a = pts[i];
        const b = pts[i + 1];
        const minX = Math.min(a.x, b.x);
        const maxX = Math.max(a.x, b.x);
        const minY = Math.min(a.y, b.y);
        const maxY = Math.max(a.y, b.y);
        for (const n of elkDoc.nodes) {
          if (n.id === edge.sourceNodeId || n.id === edge.targetNodeId)
            continue;
          const penetrates =
            maxX > n.x + 2 &&
            minX < n.x + n.width - 2 &&
            maxY > n.y + 2 &&
            minY < n.y + n.height - 2;
          expect(penetrates, `Edge ${edge.id} penetrated node ${n.id}`).toBe(
            false,
          );
        }
      }
    }
    const maxX = Math.max(...elkDoc.nodes.map((n) => n.x + n.width));
    const maxY = Math.max(...elkDoc.nodes.map((n) => n.y + n.height));
    // LR layout expands horizontally rather than collapsing into a narrow vertical column
    expect(maxX).toBeGreaterThan(maxY);

    // 5. Blast Radius & Shared-State Mutator audit answer downstream impact & shared mutations
    const blast = computeBlastRadius('n2', doc.nodes, doc.edges);
    expect(blast.directDownstream.map((n) => n.id)).toContain('n3');
    expect(blast.indirectDownstream.length).toBeGreaterThanOrEqual(4);
    expect(
      blast.sharedDataAudit.some(
        (item) => item.variable === 'world' && item.mutatorNodes.length >= 2,
      ),
    ).toBe(true);
  });

  it('routes synchronous skip-edges around intermediate obstacle cards with zero card penetration', () => {
    const mkNode = (
      id: string,
      x: number,
      y: number,
    ): CodeLogicGraphDocument['nodes'][number] => ({
      id,
      kind: 'transform',
      title: id,
      summary: id,
      language: 'python',
      anchor: {
        cellId: 'c1',
        cellIndex: 1,
        startLine: 1,
        endLine: 2,
        snippetHash: id,
        anchorTextPreview: id,
      },
      x,
      y,
      width: 240,
      height: 100,
    });

    const nodes = [
      mkNode('A', 100, 50),
      mkNode('B', 100, 220),
      mkNode('C', 100, 390),
    ];
    const edges: CodeLogicGraphDocument['edges'] = [
      {
        id: 'e-skip',
        sourceNodeId: 'A',
        targetNodeId: 'C',
        kind: 'data_flow',
        label: 'world',
      },
    ];

    const routed = routeAllLogicEdges(nodes, edges, 'TB');
    expect(routed).toHaveLength(1);
    // Detour produces a multi-segment path around B instead of cutting through x=220
    expect(routed[0].pathD).toContain('Q ');
    // Label point must NOT sit inside card B [100..340, 220..320]
    const lp = routed[0].labelPoint;
    const insideB = lp.x > 100 && lp.x < 340 && lp.y > 220 && lp.y < 320;
    expect(insideB).toBe(false);
  });

  it('projects CPG v2 multi-views, hydrates Rust CPG SQL column lineage, and exports Mermaid', () => {
    const cells: CodeLogicAnchorCellInput[] = [
      {
        id: 'sql-1',
        kind: 'code',
        language: 'sql',
        sqlResultVar: 'us_returns',
        source: `WITH r AS (SELECT b.adjusted_close FROM market.daily_bars AS b)\nSELECT r.adjusted_close FROM r;`,
      },
      {
        id: 'py-2',
        kind: 'code',
        language: 'python',
        source: `def calc(df):\n  return df\nif True:\n  out = calc(sm_load("us_returns"))`,
      },
    ];

    const rustMock: RustCpgAnalyzeResponse = {
      engine: 'rust-tree-sitter-cpg-v2',
      durationMs: 3.4,
      groups: [
        {
          id: 'g-sql',
          title: 'SQL 查询',
          color: '#256f5b',
          suggestedCollapsed: false,
        },
        {
          id: 'g-py',
          title: 'Python 处理',
          color: '#3f579a',
          suggestedCollapsed: false,
        },
      ],
      nodes: [
        {
          id: 'src1',
          kind: 'source',
          groupId: 'g-sql',
          title: 'market.daily_bars',
          summary: '基表',
          language: 'sql',
          cellId: 'sql-1',
          cellIndex: 1,
          startLine: 1,
          endLine: 1,
          evidence: 'static_ast',
          inputs: [],
          outputs: ['market.daily_bars'],
          mutates: [],
          dataContract: {
            reads: [],
            writes: ['market.daily_bars'],
            mutates: [],
          },
        },
        {
          id: 'cte1',
          kind: 'cte',
          groupId: 'g-sql',
          title: 'CTE · r',
          summary: '输出 1 列',
          language: 'sql',
          cellId: 'sql-1',
          cellIndex: 1,
          startLine: 1,
          endLine: 2,
          evidence: 'static_ast',
          inputs: ['market.daily_bars'],
          outputs: ['adjusted_close'],
          mutates: [],
          dataContract: {
            reads: ['market.daily_bars'],
            writes: ['r'],
            mutates: [],
            columns: ['adjusted_close'],
          },
          columnLineage: [
            {
              source: 'market.daily_bars.adjusted_close',
              target: 'r.adjusted_close',
            },
          ],
        },
        {
          id: 'fn1',
          kind: 'function',
          groupId: 'g-py',
          title: '函数 calc()',
          summary: 'def calc(df)',
          language: 'python',
          cellId: 'py-2',
          cellIndex: 2,
          startLine: 1,
          endLine: 2,
          symbolName: 'calc',
          evidence: 'static_ast',
          inputs: ['df'],
          outputs: ['calc'],
          mutates: [],
          dataContract: { reads: ['df'], writes: ['calc'], mutates: [] },
        },
        {
          id: 'br1',
          kind: 'branch',
          groupId: 'g-py',
          title: '条件分支: True',
          summary: 'if True',
          language: 'python',
          cellId: 'py-2',
          cellIndex: 2,
          startLine: 3,
          endLine: 4,
          evidence: 'static_ast',
          inputs: ['us_returns'],
          outputs: ['out'],
          mutates: [],
          dataContract: { reads: ['us_returns'], writes: ['out'], mutates: [] },
        },
      ],
      edges: [
        {
          id: 'e1',
          sourceNodeId: 'src1',
          targetNodeId: 'cte1',
          kind: 'data_flow',
          label: 'market.daily_bars (1 列)',
          evidence: 'static_ast',
          columnLinks: [
            {
              source: 'market.daily_bars.adjusted_close',
              target: 'r.adjusted_close',
            },
          ],
        },
        {
          id: 'e2',
          sourceNodeId: 'br1',
          targetNodeId: 'fn1',
          kind: 'call',
          label: 'calc()',
          evidence: 'static_ast',
        },
      ],
    };

    const doc = buildDocumentFromRustCpg(rustMock, {
      ownerKind: 'file',
      ownerId: 'rust-cpg-1',
      title: 'SQL + Python',
      cells,
      scope: 'file',
      direction: 'LR',
    });

    expect(doc.version).toBe(2);
    expect(doc.nodes.find((n) => n.id === 'cte1')?.columnLineage).toHaveLength(
      1,
    );

    const stats = getAvailableViewStats(doc);
    expect(stats.all).toBe(4);
    expect(stats.dataflow).toBeGreaterThanOrEqual(2);
    expect(stats.control_flow).toBeGreaterThanOrEqual(1);
    expect(stats.call_graph).toBeGreaterThanOrEqual(2);

    const callOnly = projectLogicGraphView(doc, 'call_graph');
    expect(
      callOnly.edges.every(
        (e) => e.kind === 'call' || e.kind === 'bus_transfer',
      ),
    ).toBe(true);

    const mmd = serializeLogicGraphToMermaid(doc);
    expect(mmd).toContain('flowchart LR');
    expect(mmd).toContain('subgraph g_sql["SQL 查询"]');
    expect(mmd).toContain('calc()');

    // Parallel edge helper smoke check
    const merged = coalesceParallelEdges([
      {
        id: 'p1',
        sourceNodeId: 'a',
        targetNodeId: 'b',
        kind: 'data_flow',
        label: 'x',
      },
      {
        id: 'p2',
        sourceNodeId: 'a',
        targetNodeId: 'b',
        kind: 'mutates',
        label: 'y',
      },
    ]);
    expect(merged).toHaveLength(1);
    expect(merged[0].kind).toBe('mutates');
    expect(merged[0].bundledCarriers).toEqual(['y', 'x']);

    // Smart folding leaves compact 4-node graphs untouched
    expect(
      applySmartDefaultGroupFolding(doc).groups.every((g) => !g.collapsed),
    ).toBe(true);
  });

  it('overlays P2 statement timings, error lines, DataFrame snapshots, and row-drop funnel labels', () => {
    const cells: CodeLogicAnchorCellInput[] = [
      {
        id: 'rt-cell',
        kind: 'code',
        language: 'python',
        status: 'error',
        durationMs: 245,
        source: `df = pd.read_csv("pop.csv")\nworld = df.query("Entity == 'World'")\nboom = 1 / 0\nnever_ran = world.head()`,
        runtimeTelemetry: {
          statementTimings: [
            { startLine: 1, endLine: 1, durationMs: 200, status: 'ok' },
            { startLine: 2, endLine: 2, durationMs: 40, status: 'ok' },
            { startLine: 3, endLine: 3, durationMs: 5, status: 'error' },
          ],
          varSnapshots: [
            {
              name: 'df',
              typeName: 'DataFrame',
              shape: '(18944, 6)',
              rows: 18944,
              cols: 6,
              columns: ['Entity', 'Year', 'Population'],
              nullCount: 12,
              memoryKb: 920.5,
            },
            {
              name: 'world',
              typeName: 'DataFrame',
              shape: '(152, 6)',
              rows: 152,
              cols: 6,
              columns: ['Entity', 'Year', 'Population'],
              nullCount: 0,
              memoryKb: 14.2,
            },
          ],
          errorLine: 3,
        },
      },
    ];

    const baseDoc: CodeLogicGraphDocument = {
      version: 2,
      ownerKind: 'file',
      ownerId: 'rt-file',
      scope: 'file',
      title: '运行态测试',
      generator: 'static-ast',
      direction: 'LR',
      sourceDigest: 'rt',
      groups: [],
      nodes: [
        {
          id: 'n-load',
          kind: 'source',
          title: '读取 CSV',
          summary: 'read_csv',
          language: 'python',
          anchor: {
            cellId: 'rt-cell',
            cellIndex: 1,
            startLine: 1,
            endLine: 1,
            snippetHash: '1',
            anchorTextPreview: '',
          },
          outputs: ['df'],
          x: 0,
          y: 0,
          width: 264,
          height: 110,
        },
        {
          id: 'n-filter',
          kind: 'transform',
          title: '筛选 World',
          summary: 'query',
          language: 'python',
          anchor: {
            cellId: 'rt-cell',
            cellIndex: 1,
            startLine: 2,
            endLine: 2,
            snippetHash: '2',
            anchorTextPreview: '',
          },
          inputs: ['df'],
          outputs: ['world'],
          x: 0,
          y: 0,
          width: 264,
          height: 110,
        },
        {
          id: 'n-err',
          kind: 'transform',
          title: '除零异常',
          summary: '1/0',
          language: 'python',
          anchor: {
            cellId: 'rt-cell',
            cellIndex: 1,
            startLine: 3,
            endLine: 3,
            snippetHash: '3',
            anchorTextPreview: '',
          },
          outputs: ['boom'],
          x: 0,
          y: 0,
          width: 264,
          height: 110,
        },
        {
          id: 'n-skip',
          kind: 'sink',
          title: '未执行尾步',
          summary: 'head',
          language: 'python',
          anchor: {
            cellId: 'rt-cell',
            cellIndex: 1,
            startLine: 4,
            endLine: 4,
            snippetHash: '4',
            anchorTextPreview: '',
          },
          inputs: ['world'],
          outputs: ['never_ran'],
          x: 0,
          y: 0,
          width: 264,
          height: 110,
        },
      ],
      edges: [
        {
          id: 'e-1',
          sourceNodeId: 'n-load',
          targetNodeId: 'n-filter',
          kind: 'data_flow',
          label: 'df',
        },
        {
          id: 'e-2',
          sourceNodeId: 'n-filter',
          targetNodeId: 'n-skip',
          kind: 'data_flow',
          label: 'world',
        },
      ],
      viewport: { x: 0, y: 0, zoom: 1 },
      createdAt: 1,
      updatedAt: 1,
    };

    const enriched = applyRuntimeTelemetryToGraph(baseDoc, cells);
    const loadNode = enriched.nodes.find((n) => n.id === 'n-load');
    const filterNode = enriched.nodes.find((n) => n.id === 'n-filter');
    const errNode = enriched.nodes.find((n) => n.id === 'n-err');
    const skipNode = enriched.nodes.find((n) => n.id === 'n-skip');

    expect(loadNode?.runtime?.selfMs).toBe(200);
    expect(loadNode?.runtime?.hotRatio).toBe(1);
    expect(loadNode?.runtime?.varSnapshots?.[0]?.rows).toBe(18944);
    expect(filterNode?.runtime?.selfMs).toBe(40);
    expect(filterNode?.runtime?.hotRatio).toBeCloseTo(0.2, 2);
    expect(errNode?.runtime?.errorLine).toBe(3);
    expect(skipNode?.runtime?.executed).toBe(false);

    // Dataflow edge between df (18,944 rows) and world (152 rows) gets exact funnel label
    const e1 = enriched.edges.find((e) => e.id === 'e-1');
    expect(e1?.rowTransition).toBe('18,944 → 152 行');
    expect(getAvailableViewStats(enriched).runtime_trace).toBe(4);
  });

  it('detects P3 circular dependencies via Tarjan SCC, flags God modules, and converts slice to layered CPG v2 doc', () => {
    const mkArch = (id: string, name: string): ArchitectureNode => ({
      id,
      parentId: 'project',
      kind: 'file',
      name,
      path: `src/${name}`,
      language: 'TypeScript',
      qualifiedName: name,
      symbolKind: null,
      line: 1,
      endLine: 120,
      lines: 120,
      children: 4,
      sourceHash: id,
    });

    const nodes = [
      mkArch('a', 'alpha.ts'),
      mkArch('b', 'beta.ts'),
      mkArch('c', 'gamma.ts'),
      mkArch('god', 'orchestrator.ts'),
      mkArch('u1', 'u1.ts'),
      mkArch('u2', 'u2.ts'),
      mkArch('u3', 'u3.ts'),
      mkArch('u4', 'u4.ts'),
    ];
    const links: ArchitectureLink[] = [
      { source: 'a', target: 'b', kind: 'import', quality: 'direct', count: 2 },
      { source: 'b', target: 'c', kind: 'import', quality: 'direct', count: 1 },
      { source: 'c', target: 'a', kind: 'import', quality: 'direct', count: 1 },
      {
        source: 'god',
        target: 'a',
        kind: 'import',
        quality: 'direct',
        count: 1,
      },
      {
        source: 'god',
        target: 'b',
        kind: 'import',
        quality: 'direct',
        count: 1,
      },
      {
        source: 'god',
        target: 'u1',
        kind: 'import',
        quality: 'direct',
        count: 1,
      },
      {
        source: 'god',
        target: 'u2',
        kind: 'import',
        quality: 'direct',
        count: 1,
      },
      {
        source: 'god',
        target: 'u3',
        kind: 'import',
        quality: 'direct',
        count: 1,
      },
      {
        source: 'god',
        target: 'u4',
        kind: 'import',
        quality: 'direct',
        count: 1,
      },
    ];

    const health = analyzeArchitectureHealth(nodes, links);
    expect(health.cycles).toHaveLength(1);
    expect(Array.from(health.cycleNodeIds).sort()).toEqual(['a', 'b', 'c']);
    expect(health.cycleEdgeKeys.size).toBe(3);
    expect(health.godModuleIds.has('god')).toBe(true);

    const slice: ArchitectureSlice = {
      focus: mkArch('project', 'root'),
      breadcrumbs: [],
      nodes,
      links,
    };
    const layeredDoc = buildLayeredArchitectureDocument(
      slice,
      links,
      {
        counts: { a: 42 },
        metrics: { a: { durationMs: 88, timed: 42, errors: 0 } },
        links: [],
        matchedSymbols: 42,
        matchedFiles: 1,
        unmatched: 0,
        staleSource: null,
      },
      health,
    );

    expect(layeredDoc.direction).toBe('LR');
    expect(
      layeredDoc.edges.filter((e) => e.kind === 'exception_flow'),
    ).toHaveLength(3);
    expect(
      layeredDoc.nodes.find((n) => n.id === 'god')?.metrics?.riskNote,
    ).toContain('高扇出');
    expect(layeredDoc.nodes.find((n) => n.id === 'a')?.runtime?.selfMs).toBe(
      88,
    );
  });
});
