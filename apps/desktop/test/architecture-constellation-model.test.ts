import { describe, expect, it } from 'vitest';
import type {
  ConstellationNode,
  ConstellationSnapshot,
  RuntimeOverlay,
} from '../src/development/architecture/architecture-api';
import {
  buildArchitectureForensics,
  buildConstellationAdjacency,
  buildSpatialPickGrid,
  computeMetricRadius,
  createSimBuffers,
  getConstellationNodeColor,
  mapRuntimeOverlayToNodes,
  pickNodeInSpatialGrid,
  placeConstellationLabels,
  stepConstellationMotion,
} from '../src/development/architecture/architecture-constellation-model';
import {
  buildArchitectureNodeLookup,
  parseArchitectureMarkdown,
  resolveFileHrefToTarget,
} from '../src/development/architecture/ArchitectureMarkdownView';

function makeNode(
  idx: number,
  overrides: Partial<ConstellationNode> = {},
): ConstellationNode {
  return {
    idx,
    id: `file:src/mod${idx % 3}/file${idx}.ts`,
    name: `file${idx}.ts`,
    path: `src/mod${idx % 3}/file${idx}.ts`,
    dir: `src/mod${idx % 3}`,
    familyKey: `src/mod${idx % 3}`,
    language: idx % 2 === 0 ? 'typescript' : 'rust',
    kind: 'file',
    lines: 120 + idx * 90,
    symbolCount: 4 + idx * 2,
    topSymbols: [[`fn_${idx}`, 10]],
    memberCount: 1,
    fanIn: idx,
    fanOut: 2,
    couplingHeat: Math.min(1, idx / 10),
    pagerank: Math.min(1, (idx + 1) / 10),
    churnCount: idx * 2,
    churnHeat: Math.min(1, idx / 8),
    inCycle: false,
    cycleId: null,
    isGodFile: false,
    isHub: false,
    colorIndex: idx % 8,
    radius: 8 + (idx % 6) * 3,
    x0: 100 + idx * 60,
    y0: 200 + (idx % 4) * 55,
    xc: 400 + (idx % 3) * 180,
    yc: 300 + (idx % 2) * 30,
    line: null,
    symbolKind: null,
    sourceHash: null,
    ...overrides,
  };
}

describe('architecture-constellation-model', () => {
  it('morphs smoothly between Rust 0% dependency equilibrium and 100% cluster equilibrium', () => {
    const nodes = [makeNode(0), makeNode(1), makeNode(2)];
    const buf = createSimBuffers(nodes, 'lines', 0);
    expect(buf.x[0]).toBeCloseTo(nodes[0].x0, 2);

    // Step toward 100% clustering
    let lastDelta = Infinity;
    for (let t = 0; t < 65; t += 1) {
      lastDelta = stepConstellationMotion(buf, 1.0, null);
    }
    expect(lastDelta).toBeLessThan(0.05);
    expect(buf.x[0]).toBeCloseTo(nodes[0].xc, 0);
    expect(buf.y[0]).toBeCloseTo(nodes[0].yc, 0);
  });

  it('picks nodes via spatial hash grid in O(1) and respects visibleMask', () => {
    const nodes = [
      makeNode(0, { x0: 120, y0: 180, radius: 14 }),
      makeNode(1, { x0: 360, y0: 240, radius: 10 }),
    ];
    const buf = createSimBuffers(nodes, 'lines', 0);
    const mask = new Uint8Array([0, 1]);
    const grid = buildSpatialPickGrid(buf, mask);

    // Masked-out node 0 must not be picked
    expect(pickNodeInSpatialGrid(grid, buf, 120, 180, 1, mask)).toBeNull();
    // Visible node 1 is picked accurately
    expect(pickNodeInSpatialGrid(grid, buf, 363, 242, 1, mask)).toBe(1);
  });

  it('places inside labels for large circles and non-overlapping external labels', () => {
    const nodes = [
      makeNode(0, { x0: 200, y0: 200, radius: 26, name: 'BigCore.ts' }),
      makeNode(1, { x0: 204, y0: 250, radius: 8, name: 'smallA.ts' }),
      makeNode(2, { x0: 206, y0: 252, radius: 8, name: 'smallB.ts' }),
    ];
    const buf = createSimBuffers(nodes, 'lines', 0);
    const labels = placeConstellationLabels(nodes, buf, {
      scale: 1,
      selectedIdx: null,
      hoveredIdx: null,
      activeEditorIdx: null,
    });
    const big = labels.find((l) => l.idx === 0);
    expect(big?.inside).toBe(true);
    // Overlapping smallA and smallB should collapse to at most 1 external label
    const externalCount = labels.filter((l) => !l.inside).length;
    expect(externalCount).toBe(1);
  });

  it('maps runtime overlay metrics and formats architecture forensics with cycle details', () => {
    const nodes = [
      makeNode(0, { inCycle: true, cycleId: 0, isGodFile: true, lines: 1200 }),
      makeNode(1, { inCycle: true, cycleId: 0, isHub: true, fanIn: 14 }),
    ];
    const overlay: RuntimeOverlay = {
      counts: { [nodes[0].id]: 42 },
      metrics: { [nodes[0].id]: { durationMs: 88.5, timed: 42, errors: 2 } },
      links: [],
      matchedSymbols: 1,
      matchedFiles: 1,
      unmatched: 0,
      staleSource: null,
    };
    const rtMap = mapRuntimeOverlayToNodes(nodes, overlay);
    expect(rtMap.get(0)?.errors).toBe(2);
    expect(rtMap.get(0)?.heat).toBeGreaterThan(0.9);

    const snap: ConstellationSnapshot = {
      indexedAt: 1,
      rootName: 'demo',
      mode: 'repo',
      worldWidth: 1600,
      worldHeight: 900,
      focusFamily: null,
      focusFileId: null,
      focusFilePath: null,
      nodes,
      edges: [
        {
          from: 0,
          to: 1,
          kind: 'import',
          inferred: false,
          count: 3,
          line: 1,
          label: 'file1',
          isCycle: true,
          isCrossFamily: true,
        },
        {
          from: 1,
          to: 0,
          kind: 'import',
          inferred: false,
          count: 1,
          line: 2,
          label: 'file0',
          isCycle: true,
          isCrossFamily: true,
        },
      ],
      families: [],
      allFamilies: [],
      languages: [['typescript', 1]],
      cycles: [
        { id: 0, nodeIndices: [0, 1], paths: [nodes[0].path, nodes[1].path] },
      ],
      stats: {
        totalFiles: 2,
        visibleNodes: 2,
        collapsedClusters: 0,
        totalLines: 1410,
        totalSymbols: 10,
        importEdges: 2,
        callEdges: 0,
        ipcEdges: 0,
        dirEdges: 0,
        cycleCount: 1,
        cycleNodeCount: 2,
        godFileCount: 1,
        hubCount: 1,
        crossFamilyEdges: 2,
        gitCommitsScanned: 12,
        computeMs: 5,
        engine: 'rust-barnes-hut-v1',
      },
    };
    const adj = buildConstellationAdjacency(snap.edges);
    const nodeBrief = buildArchitectureForensics(snap, nodes[0], adj, rtMap);
    expect(nodeBrief).toContain('处于循环依赖环内');
    expect(nodeBrief).toContain('88.50 ms');
    const repoBrief = buildArchitectureForensics(snap, null, adj, rtMap);
    expect(repoBrief).toContain('rust-barnes-hut-v1');
    expect(getConstellationNodeColor(nodes[0], 'language')).toBe('#3e6fb0');
    expect(computeMetricRadius(nodes[1], 'fanIn')).toBeGreaterThan(15);
  });

  it('parses nested architecture markdown lists, headings, tables, and resolves file:/// node links', () => {
    const sample = [
      '### 1) 架构职责与位置判断',
      '',
      '* **全仓体量与双端结构**: 仓库共 1,406 个文件 (`ipc=0`)。',
      '* **核心业务域划分**:',
      '  * **Terminal 子系统 (`desktop/terminal`)**: 180 文件',
      '  * **基础设施枢纽**: [app-storage.ts](file:///C:/Users/l8453/markmap/apps/desktop/src/app/app-storage.ts#L42)',
      '',
      '| 模块 | 风险 |',
      '| --- | --- |',
      '| app-storage | 低 |',
    ].join('\n');

    const blocks = parseArchitectureMarkdown(sample);
    expect(blocks[0]).toMatchObject({ type: 'heading', level: 3 });
    expect(blocks[1].type).toBe('list');
    if (blocks[1].type === 'list') {
      expect(blocks[1].items).toHaveLength(2);
      expect(blocks[1].items[1].children).toHaveLength(2);
    }
    expect(blocks[2]).toMatchObject({
      type: 'table',
      headers: ['模块', '风险'],
    });

    const nodes = [
      makeNode(0, {
        name: 'app-storage.ts',
        path: 'apps/desktop/src/app/app-storage.ts',
      }),
    ];
    const lookup = buildArchitectureNodeLookup(
      nodes,
      'C:\\Users\\l8453\\markmap',
    );
    const resolved = resolveFileHrefToTarget(
      'file:///C:/Users/l8453/markmap/apps/desktop/src/app/app-storage.ts#L42',
      lookup,
    );
    expect(resolved.nodeIdx).toBe(0);
    expect(resolved.line).toBe(42);
  });
});
