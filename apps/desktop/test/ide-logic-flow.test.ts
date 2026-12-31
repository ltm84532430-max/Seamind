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
