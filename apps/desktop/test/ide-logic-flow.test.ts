import { spawnSync } from 'node:child_process';
import {
  buildPythonTracerScript,
  parsePythonTraceOutput,
} from '../src/terminal/step-through/tracers/python-tracer';
import { describe, expect, it } from 'vitest';
import {
  buildIdeFlowGraph,
  computeFlowLineage,
  findFlowNodeAtLine,
  recomputeFlowContainerBounds,
  resolveNextFlowNode,
  routeAllFlowEdges,
  routeSingleFlowEdge,
  sortFlowNodesForTraversal,
} from '../src/terminal/ide/logic-flow/fast-flow-engine';
import {
  analyzeFlow,
  buildClassBlueprint,
  buildFlowSteps,
  buildLocalStepInsight,
  buildScopeDataFlow,
  buildStepReplayMap,
  buildStepSubItems,
  canExpandFlowStep,
  classifyFlowStepRole,
  detectFlowSyntaxWarnings,
  extractScopeParameters,
  scopeAtLine,
} from '../src/terminal/ide/logic-flow/flow-overview';

const USER_WHILE_PY = [
  'i = 1',
  '',
  'while i <= 5:',
  '    print(i)',
  '    i += 1',
  '',
  'print("循环结束")',
  '',
  'k = 0',
  '',
  'while i < 10:',
  '    k += 1',
  '',
  '    if k == 5:',
  '        break',
  '',
  'print(k)',
].join('\n');

describe('IDE Fast Static Logic Flow Engine', () => {
  it('parses the 17-line Python while/if/break script cleanly and fast', () => {
    const graph = buildIdeFlowGraph({
      source: USER_WHILE_PY,
      language: 'python',
      title: 'while.py',
      direction: 'TB',
    });

    expect(graph.direction).toBe('TB');
    expect(graph.parseDurationMs).toBeLessThan(200);
    expect(graph.containers.length).toBe(2);

    const loop1 = graph.containers.find((c) => c.title.includes('i <= 5'));
    const loop2 = graph.containers.find((c) => c.title.includes('i < 10'));
    expect(loop1).toBeDefined();
    expect(loop2).toBeDefined();
    expect(loop1!.kind).toBe('loop');
    expect(loop1!.startLine).toBe(3);
    expect(loop1!.endLine).toBe(5);
    expect(loop2!.startLine).toBe(11);
    expect(loop2!.endLine).toBe(15);

    // Decision hexagon for `if k == 5:` must have generous width for label + line tag
    const branchNode = graph.nodes.find((n) => n.shape === 'hexagon');
    expect(branchNode).toBeDefined();
    expect(branchNode!.label).toContain('k == 5');
    expect(branchNode!.startLine).toBe(14);
    expect(branchNode!.width).toBeGreaterThanOrEqual(152);

    // Loop containers must keep single-line header clearance above their first child
    for (const c of graph.containers) {
      expect(c.width).toBeGreaterThanOrEqual(180);
      const firstChild = graph.nodes.find((n) => n.id === c.entryNodeId);
      expect(firstChild).toBeDefined();
      expect(firstChild!.y - c.y).toBeGreaterThanOrEqual(42);
    }

    // `break` jump capsule + outgoing break edge to `print(k)` on line 17
    const breakNode = graph.nodes.find(
      (n) => n.kind === 'jump' && n.label.includes('break'),
    );
    expect(breakNode).toBeDefined();
    expect(breakNode!.startLine).toBe(15);

    const printK = graph.nodes.find((n) => n.label.includes('print(k)'));
    expect(printK).toBeDefined();
    expect(printK!.startLine).toBe(17);

    const breakEdge = graph.edges.find(
      (e) => e.sourceId === breakNode!.id && e.targetId === printK!.id,
    );
    expect(breakEdge).toBeDefined();
    expect(breakEdge!.kind).toBe('break');

    // Both loops emit loop_back edges and mark an entry node
    const loopBacks = graph.edges.filter((e) => e.kind === 'loop_back');
    expect(loopBacks.length).toBeGreaterThanOrEqual(2);
    expect(graph.nodes.filter((n) => n.isContainerEntry).length).toBe(2);

    // Every node carries valid 1-based line anchors and finite geometry
    for (const n of graph.nodes) {
      expect(n.startLine).toBeGreaterThanOrEqual(1);
      expect(n.endLine).toBeGreaterThanOrEqual(n.startLine);
      expect(Number.isFinite(n.x)).toBe(true);
      expect(Number.isFinite(n.y)).toBe(true);
      expect(n.width).toBeGreaterThan(0);
      expect(n.height).toBeGreaterThan(0);
    }
  });

  it('supports collapsing compound containers without losing downstream connectivity', () => {
    const expanded = buildIdeFlowGraph({
      source: USER_WHILE_PY,
      language: 'python',
      title: 'while.py',
      direction: 'TB',
    });
    const firstLoopId = expanded.containers[0].id;

    const collapsed = buildIdeFlowGraph({
      source: USER_WHILE_PY,
      language: 'python',
      title: 'while.py',
      direction: 'TB',
      collapsedContainerIds: new Set([firstLoopId]),
    });

    const c0 = collapsed.containers.find((c) => c.id === firstLoopId);
    expect(c0?.collapsed).toBe(true);
    expect(collapsed.nodes.length).toBeLessThan(expanded.nodes.length);
    // Downstream print("循环结束") must still be reachable via an edge
    const afterLoop = collapsed.nodes.find((n) => n.label.includes('循环结束'));
    expect(afterLoop).toBeDefined();
    expect(collapsed.edges.some((e) => e.targetId === afterLoop!.id)).toBe(
      true,
    );
  });

  it('parses brace languages (TypeScript, Rust, R) with cylinders, hexagons, and functions', () => {
    const tsCode = [
      'function checkout(order) {',
      '  if (cardAccepted) {',
      '    saveOrder(order);',
      '    return ship(order);',
      '  } else {',
      '    askNewCard();',
      '  }',
      '}',
    ].join('\n');

    const tsGraph = buildIdeFlowGraph({
      source: tsCode,
      language: 'typescript',
      title: 'checkout.ts',
      direction: 'TB',
    });

    expect(tsGraph.containers.some((c) => c.kind === 'function')).toBe(true);
    expect(tsGraph.nodes.some((n) => n.shape === 'hexagon')).toBe(true);
    expect(tsGraph.nodes.some((n) => n.shape === 'cylinder')).toBe(true);
    expect(tsGraph.edges.some((e) => e.kind === 'true')).toBe(true);
    expect(tsGraph.edges.some((e) => e.kind === 'false')).toBe(true);

    const rustCode = [
      'fn sum_to(n: i32) -> i32 {',
      '  let mut acc = 0;',
      '  for i in 0..n {',
      '    acc += i;',
      '  }',
      '  return acc;',
      '}',
    ].join('\n');
    const rsGraph = buildIdeFlowGraph({
      source: rustCode,
      language: 'rust',
      title: 'main.rs',
      direction: 'LR',
    });
    expect(rsGraph.direction).toBe('LR');
    expect(rsGraph.nodes.length).toBe(3);
    expect(rsGraph.containers.length).toBe(2);
    expect(rsGraph.bounds.width).toBeGreaterThan(200);

    const rCode = [
      'fit_model <- function(df) {',
      '  raw <- read_csv("data.csv")',
      '  if (nrow(raw) > 0) {',
      '    return(raw)',
      '  } else {',
      '    cat("empty")',
      '  }',
      '}',
    ].join('\n');
    const rGraph = buildIdeFlowGraph({
      source: rCode,
      language: 'r',
      title: 'fit.R',
      direction: 'TB',
    });
    expect(rGraph.containers.some((c) => c.kind === 'function')).toBe(true);
    expect(rGraph.nodes.some((n) => n.shape === 'cylinder')).toBe(true);
    expect(rGraph.nodes.some((n) => n.shape === 'hexagon')).toBe(true);
    expect(rGraph.edges.some((e) => e.kind === 'true')).toBe(true);
    expect(rGraph.edges.some((e) => e.kind === 'false')).toBe(true);
  });

  it('routes rounded-elbow orthogonal edges, computes lineage, locates cursor nodes, and recomputes container bounds on drag', () => {
    const graph = buildIdeFlowGraph({
      source: USER_WHILE_PY,
      language: 'python',
      title: 'while.py',
      direction: 'TB',
    });

    const routed = routeAllFlowEdges(graph.nodes, graph.edges, 'TB');
    expect(routed.length).toBe(graph.edges.length);
    for (const r of routed) {
      expect(r.pathD.startsWith('M ')).toBe(true);
      expect(Number.isFinite(r.labelX)).toBe(true);
      expect(Number.isFinite(r.labelY)).toBe(true);
    }

    // Drag a child node inside loop1 and verify recomputeFlowContainerBounds expands smoothly
    const loop1 = graph.containers[0];
    const childId = loop1.childNodeIds[0];
    const movedNodes = graph.nodes.map((n) =>
      n.id === childId ? { ...n, x: n.x + 120, y: n.y + 40 } : n,
    );
    const updatedContainers = graph.containers.map((c) => ({ ...c }));
    recomputeFlowContainerBounds(updatedContainers, movedNodes);
    expect(updatedContainers[0].width).toBeGreaterThan(loop1.width);

    // Single-edge incremental re-route (hot path used by 60fps canvas node dragging)
    const sampleEdge = graph.edges[0];
    const src = movedNodes.find((n) => n.id === sampleEdge.sourceId)!;
    const dst = movedNodes.find((n) => n.id === sampleEdge.targetId)!;
    const reRouted = routeSingleFlowEdge(sampleEdge, src, dst, 'TB');
    expect(reRouted.pathD.startsWith('M ')).toBe(true);

    // Lineage illumination & tightest cursor line lookup
    const nodeAtLine15 = findFlowNodeAtLine(graph.nodes, 15);
    expect(nodeAtLine15).not.toBeNull();
    expect(nodeAtLine15!.label).toContain('break');

    const lineage = computeFlowLineage(nodeAtLine15!.id, graph.edges);
    expect(lineage.nodeIds.has(nodeAtLine15!.id)).toBe(true);
    expect(lineage.edgeIds.size).toBeGreaterThanOrEqual(2);
  });

  it('steps smoothly through annotated blocks via Enter / ArrowDown / ArrowUp (including containers & edges)', () => {
    const graph = buildIdeFlowGraph({
      source: USER_WHILE_PY,
      language: 'python',
      title: 'while.py',
      direction: 'TB',
    });

    const ordered = sortFlowNodesForTraversal(graph.nodes, graph.direction);
    expect(ordered.length).toBeGreaterThanOrEqual(8);
    // First block is `i = 1` (L1), last block is `print(k)` (L17)
    expect(ordered[0].startLine).toBe(1);
    expect(ordered[ordered.length - 1].startLine).toBe(17);

    // Pressing Enter / ArrowDown from nothing selects first block
    const first = resolveNextFlowNode({
      orderedNodes: ordered,
      containers: graph.containers,
      edges: graph.edges,
      selectedNodeId: null,
      selectedContainerId: null,
      selectedEdgeId: null,
      cursorNodeId: null,
      delta: 1,
    });
    expect(first?.id).toBe(ordered[0].id);

    // Stepping down (`Enter` / `↓`) advances sequentially and wraps cleanly at end
    const second = resolveNextFlowNode({
      orderedNodes: ordered,
      containers: graph.containers,
      edges: graph.edges,
      selectedNodeId: ordered[0].id,
      selectedContainerId: null,
      selectedEdgeId: null,
      cursorNodeId: null,
      delta: 1,
    });
    expect(second?.id).toBe(ordered[1].id);

    const wrappedNext = resolveNextFlowNode({
      orderedNodes: ordered,
      containers: graph.containers,
      edges: graph.edges,
      selectedNodeId: ordered[ordered.length - 1].id,
      selectedContainerId: null,
      selectedEdgeId: null,
      cursorNodeId: null,
      delta: 1,
    });
    expect(wrappedNext?.id).toBe(ordered[0].id);

    // Stepping up (`↑` / `Shift+Enter`) moves backward and wraps cleanly from top to bottom
    const prevFromSecond = resolveNextFlowNode({
      orderedNodes: ordered,
      containers: graph.containers,
      edges: graph.edges,
      selectedNodeId: ordered[1].id,
      selectedContainerId: null,
      selectedEdgeId: null,
      cursorNodeId: null,
      delta: -1,
    });
    expect(prevFromSecond?.id).toBe(ordered[0].id);

    const wrappedPrev = resolveNextFlowNode({
      orderedNodes: ordered,
      containers: graph.containers,
      edges: graph.edges,
      selectedNodeId: ordered[0].id,
      selectedContainerId: null,
      selectedEdgeId: null,
      cursorNodeId: null,
      delta: -1,
    });
    expect(wrappedPrev?.id).toBe(ordered[ordered.length - 1].id);

    // From a selected compound container: Enter/↓ enters its entry child, ↑ steps to preceding node
    const loop1 = graph.containers[0];
    const intoLoop = resolveNextFlowNode({
      orderedNodes: ordered,
      containers: graph.containers,
      edges: graph.edges,
      selectedNodeId: null,
      selectedContainerId: loop1.id,
      selectedEdgeId: null,
      cursorNodeId: null,
      delta: 1,
    });
    expect(intoLoop?.id).toBe(loop1.entryNodeId);

    const beforeLoop = resolveNextFlowNode({
      orderedNodes: ordered,
      containers: graph.containers,
      edges: graph.edges,
      selectedNodeId: null,
      selectedContainerId: loop1.id,
      selectedEdgeId: null,
      cursorNodeId: null,
      delta: -1,
    });
    expect(beforeLoop?.startLine).toBe(1);

    // From a selected edge: ↓ jumps to targetId, ↑ jumps to sourceId
    const sampleEdge = graph.edges[0];
    expect(
      resolveNextFlowNode({
        orderedNodes: ordered,
        containers: graph.containers,
        edges: graph.edges,
        selectedNodeId: null,
        selectedContainerId: null,
        selectedEdgeId: sampleEdge.id,
        cursorNodeId: null,
        delta: 1,
      })?.id,
    ).toBe(sampleEdge.targetId);
    expect(
      resolveNextFlowNode({
        orderedNodes: ordered,
        containers: graph.containers,
        edges: graph.edges,
        selectedNodeId: null,
        selectedContainerId: null,
        selectedEdgeId: sampleEdge.id,
        cursorNodeId: null,
        delta: -1,
      })?.id,
    ).toBe(sampleEdge.sourceId);
  });
});

const TRADING_V1_PY = `"""股票模拟交易系统 v1"""

# 初始化行情数据
stocks = {
    "AAPL": 180.5,
    "MSFT": 420.0,
    "NVDA": 950.0,
}

# 初始化交易账户
account = {
    "cash": 100000.0,
    "positions": {},
}
trades = []


def show_stocks():
    """展示当前行情"""
    for sym, px in stocks.items():
        print(sym, px)


def buy(symbol, quantity):
    """买入股票"""
    # 1. 校验股票代码是否存在
    if symbol not in stocks:
        print(f"买入失败，未找到股票代码 {symbol}")
        return False

    # 2. 校验买入数量是否合法
    if quantity <= 0:
        print("买入数量必须大于 0")
        return False

    # 3. 计算所需资金并校验余额
    price = stocks[symbol]
    cost = price * quantity
    if cost > account["cash"]:
        print("买入失败，资金不足")
        return False

    # 4. 更新账户状态（扣钱 + 加仓）
    account["cash"] -= cost
    account["positions"][symbol] = account["positions"].get(symbol, 0) + quantity

    # 5. 记录交易流水
    trades.append({
        "side": "BUY",
        "symbol": symbol,
        "quantity": quantity,
        "price": price,
    })

    print("买入成功")
    return True


def sell(symbol, quantity):
    """卖出股票"""
    if account["positions"].get(symbol, 0) < quantity:
        return False
    account["positions"][symbol] -= quantity
    account["cash"] += stocks[symbol] * quantity
    return True


def main():
    """主菜单循环"""
    while True:
        choice = input("请选择操作: ")
        if choice == "1":
            show_stocks()
        elif choice == "2":
            buy("AAPL", 10)
        elif choice == "3":
            sell("AAPL", 5)
        else:
            break


if __name__ == "__main__":
    main()
`;

describe('Programming Thinking Graph (P0–P3: L1–L4, Data Flow, Call Graph & Replay)', () => {
  it('reduces trading_v1.py into a clean L1 overview and exact 5 core steps inside buy()', () => {
    const model = analyzeFlow(TRADING_V1_PY, 'python', 'trading_v1.py');

    // L1 overview stays concise (<= 6 top-level steps, 4 cleanly separated functions)
    const rootSteps = buildFlowSteps(model.root);
    expect(rootSteps.length).toBeGreaterThanOrEqual(2);
    expect(rootSteps.length).toBeLessThanOrEqual(6);
    expect(model.scopes.map((s) => s.name)).toEqual([
      'trading_v1.py',
      'show_stocks',
      'buy',
      'sell',
      'main',
    ]);

    // Cursor inside buy() focuses buy() scope directly
    const buyLine =
      TRADING_V1_PY.split('\n').findIndex((l) =>
        l.includes('account["cash"] -= cost'),
      ) + 1;
    const focused = scopeAtLine(model.scopes, buyLine);
    expect(focused.name).toBe('buy');
    expect(focused.description).toBe('买入股票');

    // L2: buy() produces exact 5 numbered thinking steps + 1 terminal return cap
    const buySteps = buildFlowSteps(focused);
    const nonTerminal = buySteps.filter((s) => !s.terminal);
    const terminal = buySteps.at(-1);
    expect(nonTerminal).toHaveLength(5);
    expect(nonTerminal.map((s) => s.title)).toEqual([
      '校验股票代码是否存在',
      '校验买入数量是否合法',
      '计算所需资金并校验余额',
      '更新账户状态（扣钱 + 加仓）',
      '记录交易流水',
    ]);
    expect(terminal?.terminal).toBe(true);
    expect(terminal?.title).toBe('return True');

    // Multi-line trades.append({...}) is merged into Step 5 (not fragmented per field!)
    expect(nonTerminal[4].statements).toHaveLength(1);
    expect(nonTerminal[4].changes[0]?.target).toBe('trades');
    expect(nonTerminal[4].changes[0]?.operation).toBe('append');
    const [log] = buildStepSubItems(nonTerminal[4]);
    expect(log.title).toBe('trades.append()');
    expect(log.detail).toContain('"price": price');

    // Early-exit guards extracted cleanly on Steps 1, 2, 3
    expect(nonTerminal[0].exits).toHaveLength(1);
    expect(nonTerminal[0].exits[0].condition).toBe('symbol not in stocks');
    expect(nonTerminal[1].exits).toHaveLength(1);
    expect(nonTerminal[2].exits).toHaveLength(1);
    expect(nonTerminal[2].exits[0].result).toContain('资金不足');

    // L3: expanding Step 3 yields price assignment, cost calculation, and cash check with branches
    expect(canExpandFlowStep(nonTerminal[2])).toBe(true);
    const subItems = buildStepSubItems(nonTerminal[2]);
    expect(subItems).toHaveLength(3);
    expect(subItems[0].title).toContain('price');
    expect(subItems[1].title).toContain('cost');
    expect(subItems[2].kind).toBe('decision');
    expect(subItems[2].branches?.length).toBe(2);

    // Local structural insight stays grounded in real code facts
    const insight = buildLocalStepInsight(nonTerminal[3], 4);
    expect(insight).toContain('第 4 步');
    expect(insight).toContain('account["cash"]');
  });

  it('builds accurate direct call graph, cross-step data flow, state mutations, and replay metrics', () => {
    const model = analyzeFlow(TRADING_V1_PY, 'python', 'trading_v1.py');
    const mainScope = model.scopes.find((s) => s.name === 'main')!;
    const buyScope = model.scopes.find((s) => s.name === 'buy')!;

    // Call graph: main calls show_stocks, buy, sell; top-level calls main
    const mainCallees = model.calls
      .filter((c) => c.from.id === mainScope.id)
      .map((c) => c.to.name);
    expect(mainCallees).toEqual(['show_stocks', 'buy', 'sell']);
    const buyCallers = model.calls
      .filter((c) => c.to.id === buyScope.id)
      .map((c) => c.from.name);
    expect(buyCallers).toEqual(['main']);

    // Parameter extraction & Data Flow inside buy()
    expect(extractScopeParameters(buyScope.signature)).toEqual([
      'symbol',
      'quantity',
    ]);
    const buySteps = buildFlowSteps(buyScope);
    const dataFlow = buildScopeDataFlow(buyScope, buySteps);
    expect(dataFlow.params).toEqual(['symbol', 'quantity']);
    expect(dataFlow.externalReads).toEqual(
      expect.arrayContaining(['stocks', 'account', 'trades']),
    );
    expect(dataFlow.localVars).toEqual(
      expect.arrayContaining(['price', 'cost']),
    );

    // Cross-step derived links: cost (step 2 -> step 3) and price (step 2 -> step 4)
    expect(
      dataFlow.links.some(
        (l) =>
          l.variable === 'cost' &&
          l.kind === 'derived' &&
          l.fromStepIndex === 2 &&
          l.toStepIndex === 3,
      ),
    ).toBe(true);
    expect(
      dataFlow.links.some(
        (l) =>
          l.variable === 'price' &&
          l.kind === 'derived' &&
          l.fromStepIndex === 2 &&
          l.toStepIndex === 4,
      ),
    ).toBe(true);

    // State mutations captured accurately
    expect(dataFlow.mutatedTargets.map((m) => m.target)).toEqual([
      'account["cash"]',
      'account["positions"][symbol]',
      'trades',
    ]);

    // Execution replay mapping links trace lines cleanly onto L2 steps
    const step1Line = buySteps[0].startLine + 1;
    const step3Line = buySteps[2].startLine + 1;
    const replayMap = buildStepReplayMap(
      buySteps,
      [{ line: step1Line }, { line: step3Line }, { line: step3Line + 1 }],
      2,
      200,
    );
    expect(replayMap.get(0)?.hitCount).toBe(1);
    expect(replayMap.get(2)?.hitCount).toBe(2);
    expect(replayMap.get(2)?.isCurrent).toBe(true);
    expect(replayMap.has(4)).toBe(false);
  });
});

describe('Logic scope and path boundaries', () => {
  it('never connects neighboring declarations or runs their bodies in file order', () => {
    const source =
      'def first():\n    print(1)\ndef second():\n    print(2)\nfirst()\nsecond()';
    const graph = buildIdeFlowGraph({
      source,
      language: 'python',
      title: 'two.py',
      direction: 'TB',
    });
    const lines = new Map(graph.nodes.map((n) => [n.id, n.startLine]));
    expect(
      graph.edges.map((e) => [lines.get(e.sourceId), lines.get(e.targetId)]),
    ).toEqual([[5, 6]]);
    const model = analyzeFlow(source, 'python', 'two.py');
    expect(model.calls.map((c) => [c.from.name, c.to.name])).toEqual([
      ['two.py', 'first'],
      ['two.py', 'second'],
    ]);
  });

  it('keeps multi-line TS objects and arrow-function calls in their own scopes', () => {
    const model = analyzeFlow(
      [
        'const double = item => item * 2;',
        'export function calculate(value: number) {',
        '  const record = {',
        '    cost: double(value),',
        '    label: "double(notACall)",',
        '  };',
        '  return record;',
        '}',
        'calculate(2);',
      ].join('\n'),
      'typescript',
      'cost.ts',
    );
    const scope = scopeAtLine(model.scopes, 4);
    expect(scope.name).toBe('calculate');
    expect(extractScopeParameters(model.scopes[1].signature)).toEqual(['item']);
    expect(model.calls.map((c) => [c.from.name, c.to.name])).toEqual([
      ['calculate', 'double'],
      ['cost.ts', 'calculate'],
    ]);
    const [step, ret] = buildFlowSteps(scope);
    expect(step).toMatchObject({ startLine: 3, endLine: 6 });
    expect(step.statements).toHaveLength(1);
    expect(canExpandFlowStep(step)).toBe(true);
    expect(buildStepSubItems(step)[0].detail).toContain('cost: double(value)');
    expect(ret.terminal).toBe(true);
  });

  it('keeps nested definitions local and reports loop bindings as locals', () => {
    const model = analyzeFlow(
      [
        'def total(rows):',
        '    def normalize(x):',
        '        return x + 1',
        '    result = 0',
        '    for i, row in enumerate(rows):',
        '        result += normalize(row) * i',
        '    return result',
        'normalize(1)',
      ].join('\n'),
      'python',
      'total.py',
    );
    const outer = scopeAtLine(model.scopes, 5);
    expect(scopeAtLine(model.scopes, 3).parentId).toBe(outer.id);
    expect(model.calls.map((c) => c.from.name)).toEqual(['total']);
    const data = buildScopeDataFlow(outer, buildFlowSteps(outer));
    expect(data.localVars).toEqual(
      expect.arrayContaining(['i', 'row', 'result']),
    );
    expect(data.externalReads).toEqual([]);
  });

  it('keeps each early return within a single phase and ignores harness and future trace lines', () => {
    const model = analyzeFlow(
      [
        'def process(x):',
        '    # 1. 校验输入',
        '    if x < 0:',
        '        return -1',
        '    if x == 0:',
        '        return 0',
        '    # 2. 计算结果',
        '    result = x * 2',
        '    return result',
      ].join('\n'),
      'python',
      'guard.py',
    );
    const steps = buildFlowSteps(model.scopes[1]);
    expect(steps[0].exits.map((ex) => ex.line)).toEqual([4, 6]);
    const path = buildStepReplayMap(
      steps,
      [12, 0, 3, 5, 8, 9].map((line) => ({ line })),
      3,
      9,
    );
    expect([...path.entries()]).toEqual([
      [
        0,
        { firstTraceIndex: 2, lastTraceIndex: 3, hitCount: 2, isCurrent: true },
      ],
    ]);
  });

  it('retains a source anchor for deeply nested branches', () => {
    const model = analyzeFlow(
      'if a:\n    if b:\n        if c:\n            print(1)\n            print(2)',
      'python',
      'deep.py',
    );
    let item = buildStepSubItems(buildFlowSteps(model.root)[0])[0];
    for (let depth = 0; depth < 3; depth++) item = item.branches![0].items[0];
    expect(item).toMatchObject({ startLine: 4, endLine: 5 });
  });

  it('builds OOP class blueprint (attributes, method roles, instance calls) and detects Python indent anomalies', () => {
    const cleanAccountPy = [
      'class Account:',
      '    # 初始化账户余额',
      '    def __init__(self, balance):',
      '        self.balance = balance',
      '',
      '    # 存钱',
      '    def deposit(self, money):',
      '        self.balance += money',
      '',
      '    # 取钱',
      '    def withdraw(self, money):',
      '        self.balance -= money',
      '',
      '    # 查询余额',
      '    def show(self):',
      '        print("账户余额:", self.balance)',
      '',
      'account1 = Account(1000)',
      'account1.deposit(500)',
      'account1.withdraw(300)',
      'account1.show()',
    ].join('\n');

    expect(detectFlowSyntaxWarnings(cleanAccountPy, 'python')).toEqual([]);

    const model = analyzeFlow(cleanAccountPy, 'python', 'account.py');
    const accountClass = model.scopes.find(
      (s) => s.kind === 'class' && s.name === 'Account',
    )!;
    expect(accountClass).toBeDefined();

    const bp = buildClassBlueprint(accountClass, model);
    expect(bp.methods.map((m) => [m.scope.name, m.role])).toEqual([
      ['__init__', 'ctor'],
      ['deposit', 'mutator'],
      ['withdraw', 'mutator'],
      ['show', 'reader'],
    ]);
    expect(
      bp.methods.every((m) => m.calledFromMain || m.scope.name === '__init__'),
    ).toBe(true);
    expect(bp.attributes).toHaveLength(1);
    expect(bp.attributes[0]).toMatchObject({
      name: 'self.balance',
      initializedIn: ['__init__'],
      mutatedIn: ['deposit', 'withdraw'],
      readIn: ['show'],
    });
    expect(bp.usageCalls.map((c) => c.to.name)).toEqual([
      'Account',
      'deposit',
      'withdraw',
      'show',
    ]);

    // Indentation anomaly (5 spaces on `def show` vs 4 spaces on sibling methods)
    const brokenIndentPy = cleanAccountPy.replace(
      '    def show(self):',
      '     def show(self):',
    );
    const warnings = detectFlowSyntaxWarnings(brokenIndentPy, 'python');
    expect(warnings).toHaveLength(1);
    expect(warnings[0]?.line).toBe(15);
    expect(warnings[0]?.message).toContain('show');

    // Step role classification on trading_v1 buy()
    const tradingModel = analyzeFlow(TRADING_V1_PY, 'python', 'trading_v1.py');
    const buySteps = buildFlowSteps(
      tradingModel.scopes.find((s) => s.name === 'buy')!,
    );
    expect(classifyFlowStepRole(buySteps[0]!)).toBe('guard');
    expect(classifyFlowStepRole(buySteps[3]!)).toBe('mutation');
    expect(classifyFlowStepRole(buySteps[buySteps.length - 1]!)).toBe('return');
  });
});

it('maps an actual Python early return without marking the balance update or trade log', (ctx) => {
  const source =
    TRADING_V1_PY.split('if __name__')[0] + '\nbuy("AAPL", 100000)\n';
  const res = spawnSync('python', ['-'], {
    input: buildPythonTracerScript({ combinedSource: source }),
    encoding: 'utf8',
    env: { ...process.env, PYTHONUTF8: '1' },
    timeout: 4000,
  });
  if ((res.error as NodeJS.ErrnoException | undefined)?.code === 'ENOENT')
    return ctx.skip();
  expect(res.status, res.stderr).toBe(0);
  const trace = parsePythonTraceOutput(res.stdout, {
    source,
    harness: '',
    combinedSource: source,
    userLineCount: source.split('\n').length,
    maxSteps: 3000,
    durationMs: 10,
  });
  expect(trace.error).toBeUndefined();
  const steps = buildFlowSteps(
    analyzeFlow(source, 'python', 'trading.py').scopes.find(
      (s) => s.name === 'buy',
    )!,
  );
  const path = buildStepReplayMap(
    steps,
    trace.steps,
    trace.steps.length - 1,
    trace.userLineCount,
  );
  expect([...path.keys()]).toEqual([0, 1, 2]);
  expect(trace.steps[trace.steps.length - 1].stdoutAll).toContain('资金不足');
});
