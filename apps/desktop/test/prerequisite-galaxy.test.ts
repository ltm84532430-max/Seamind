import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Transformer } from 'markmap-lib';
import markdownItKatex from '@vscode/markdown-it-katex';
import katex from 'katex';
import {
  addFreePrereqNode,
  addPrereqChildNode,
  addPrereqEdge,
  addUpperTheoryForFoundation,
  applyAutoLayoutToGalaxy,
  bindDocToPrereqNode,
  canNodeExpandPrerequisite,
  changePrereqNodeKind,
  collectPrereqLineage,
  computePrereqNodeDepths,
  computeRadialGalaxyLayout,
  createPrereqFolder,
  createPrereqGalaxy,
  deletePrereqFolder,
  deletePrereqGalaxy,
  deletePrereqNode,
  duplicatePrereqGalaxy,
  exportPrereqGalaxyVaultJson,
  getPrereqNodeVisualRadius,
  importPrereqGalaxyVaultJson,
  linkFoundationSupportsNode,
  loadPrereqGalaxyVault,
  migratePrereqBoundDocPath,
  movePrereqGalaxy,
  removePrereqEdge,
  renamePrereqFolder,
  renamePrereqGalaxy,
  resetPrereqGalaxyVaultForTest,
  unbindDocFromPrereqNode,
  updatePrereqNode,
  validatePrereqEdge,
  wouldCreatePrereqCycle,
} from '../src/knowledge/prerequisite-galaxy-store';
import { renderMappedMarkdown } from '../src/workbench/markdown-preview-source';

beforeEach(() => {
  resetPrereqGalaxyVaultForTest();
});

afterEach(() => {
  resetPrereqGalaxyVaultForTest();
});

describe('prerequisite galaxy vault & CRUD', () => {
  it('seeds a default Linear Algebra prerequisite galaxy with all 3 semantic node kinds', () => {
    const vault = loadPrereqGalaxyVault();
    expect(vault.version).toBe(1);
    expect(vault.folders.length).toBeGreaterThanOrEqual(2);
    expect(vault.galaxies).toHaveLength(1);

    const la = vault.galaxies[0]!;
    expect(la.title).toBe('线性代数');
    expect(vault.activeGalaxyId).toBe(la.id);
    expect(
      la.nodes.some((n) => n.kind === 'root' && n.id === la.rootNodeId),
    ).toBe(true);
    expect(la.nodes.some((n) => n.kind === 'theory')).toBe(true);
    expect(la.nodes.some((n) => n.kind === 'foundation')).toBe(true);
    expect(la.nodes.some((n) => n.kind === 'application')).toBe(true);
  });

  it('supports folder & galaxy create, rename, duplicate, move, and guarded delete', () => {
    const initial = loadPrereqGalaxyVault();
    const firstGalaxy = initial.galaxies[0]!;

    // Cannot delete the sole remaining galaxy
    expect(deletePrereqGalaxy(firstGalaxy.id)).toBe(false);

    const physFolder = createPrereqFolder('物理与力学');
    expect(renamePrereqFolder(physFolder.id, '分析力学')).toBe(true);

    const calc = createPrereqGalaxy({
      title: '多元微积分',
      folderId: physFolder.id,
    });
    expect(calc.nodes).toHaveLength(1);
    expect(calc.nodes[0]!.kind).toBe('root');
    expect(calc.nodes[0]!.title).toBe('多元微积分');

    // Renaming a galaxy also keeps its root node title synced
    expect(renamePrereqGalaxy(calc.id, '微积分与向量分析')).toBe(true);
    const renamed = loadPrereqGalaxyVault().galaxies.find(
      (g) => g.id === calc.id,
    )!;
    expect(renamed.title).toBe('微积分与向量分析');
    expect(renamed.nodes.find((n) => n.id === renamed.rootNodeId)?.title).toBe(
      '微积分与向量分析',
    );

    // Duplicating remaps all node and edge IDs cleanly
    const copy = duplicatePrereqGalaxy(firstGalaxy.id)!;
    expect(copy).not.toBeNull();
    expect(copy.id).not.toBe(firstGalaxy.id);
    expect(copy.rootNodeId).not.toBe(firstGalaxy.rootNodeId);
    expect(copy.nodes).toHaveLength(firstGalaxy.nodes.length);
    expect(copy.edges).toHaveLength(firstGalaxy.edges.length);
    const copyNodeIds = new Set(copy.nodes.map((n) => n.id));
    for (const edge of copy.edges) {
      expect(copyNodeIds.has(edge.sourceId)).toBe(true);
      expect(copyNodeIds.has(edge.targetId)).toBe(true);
    }

    // Move galaxy across folders and delete folder (re-homes galaxies to fallback)
    expect(movePrereqGalaxy(copy.id, physFolder.id)).toBe(true);
    expect(deletePrereqFolder(physFolder.id)).toBe(true);
    const afterFolderDelete = loadPrereqGalaxyVault();
    expect(afterFolderDelete.folders.some((f) => f.id === physFolder.id)).toBe(
      false,
    );
    expect(
      afterFolderDelete.galaxies.find((g) => g.id === copy.id)?.folderId,
    ).toBe(afterFolderDelete.folders[0]!.id);

    // Delete duplicated galaxy
    expect(deletePrereqGalaxy(copy.id)).toBe(true);
    expect(loadPrereqGalaxyVault().galaxies.some((g) => g.id === copy.id)).toBe(
      false,
    );
  });
});

describe('foundation terminal atomic constraint & DAG cycle guard', () => {
  it('forbids expanding prerequisite children from foundation nodes while allowing applications & incoming edges', () => {
    const galaxy = createPrereqGalaxy({ title: '概率论' });
    const theoryRes = addPrereqChildNode(
      galaxy.id,
      galaxy.rootNodeId,
      'theory',
      '贝叶斯公式',
    );
    expect(theoryRes.ok).toBe(true);
    expect(theoryRes.edge?.relation).toBe('branch');

    const foundationRes = addPrereqChildNode(
      galaxy.id,
      theoryRes.node!.id,
      'foundation',
      '集合并交补运算',
    );
    expect(foundationRes.ok).toBe(true);
    expect(foundationRes.edge?.relation).toBe('prerequisite');
    expect(canNodeExpandPrerequisite(theoryRes.node!)).toBe(true);
    expect(canNodeExpandPrerequisite(foundationRes.node!)).toBe(false);

    // Terminal lock: foundation cannot expand theory or foundation prerequisites
    const blockedTheory = addPrereqChildNode(
      galaxy.id,
      foundationRes.node!.id,
      'theory',
      '非法前置理论',
    );
    expect(blockedTheory.ok).toBe(false);
    expect(blockedTheory.reason).toContain('终结前置');

    const blockedFoundation = addPrereqChildNode(
      galaxy.id,
      foundationRes.node!.id,
      'foundation',
      '非法更底层常识',
    );
    expect(blockedFoundation.ok).toBe(false);

    // Direct prerequisite edge originating from foundation is also blocked
    const otherTheory = addFreePrereqNode(galaxy.id, {
      kind: 'theory',
      title: '条件概率',
      x: 120,
      y: 80,
    })!;
    const blockedEdge = addPrereqEdge(
      galaxy.id,
      foundationRes.node!.id,
      otherTheory.id,
      'prerequisite',
    );
    expect(blockedEdge.ok).toBe(false);

    // Incoming prerequisite edge targeting foundation is allowed (multi-prerequisite DAG)
    const allowedIncoming = addPrereqEdge(
      galaxy.id,
      otherTheory.id,
      foundationRes.node!.id,
      'prerequisite',
    );
    expect(allowedIncoming.ok).toBe(true);

    // Expanding an application upward from a foundation node is still allowed
    const appFromFoundation = addPrereqChildNode(
      galaxy.id,
      foundationRes.node!.id,
      'application',
      '文氏图直觉建模',
    );
    expect(appFromFoundation.ok).toBe(true);
    expect(appFromFoundation.edge?.relation).toBe('application');
  });

  it('clears outgoing prerequisite edges automatically when converting a node to foundation', () => {
    const galaxy = createPrereqGalaxy({ title: '拓扑学' });
    const a = addPrereqChildNode(
      galaxy.id,
      galaxy.rootNodeId,
      'theory',
      '开集',
    ).node!;
    const b = addPrereqChildNode(galaxy.id, a.id, 'theory', '度量空间').node!;
    const c = addPrereqChildNode(
      galaxy.id,
      b.id,
      'foundation',
      '距离公理',
    ).node!;
    const app = addPrereqChildNode(
      galaxy.id,
      b.id,
      'application',
      '聚类距离',
    ).node!;

    // Root cannot change kind
    expect(
      changePrereqNodeKind(galaxy.id, galaxy.rootNodeId, 'theory').ok,
    ).toBe(false);

    // Converting `b` to foundation clears b -> c (prerequisite) but keeps a -> b and b -> app
    const result = changePrereqNodeKind(galaxy.id, b.id, 'foundation');
    expect(result.ok).toBe(true);
    expect(result.clearedPrereqEdges).toBe(1);

    const updated = loadPrereqGalaxyVault().galaxies.find(
      (g) => g.id === galaxy.id,
    )!;
    expect(updated.nodes.find((n) => n.id === b.id)?.kind).toBe('foundation');
    expect(
      updated.edges.some((e) => e.sourceId === b.id && e.targetId === c.id),
    ).toBe(false);
    expect(
      updated.edges.some((e) => e.sourceId === a.id && e.targetId === b.id),
    ).toBe(true);
    expect(
      updated.edges.some((e) => e.sourceId === b.id && e.targetId === app.id),
    ).toBe(true);
  });

  it('prevents self-loops, duplicates, and transitive cycles in the DAG', () => {
    const galaxy = createPrereqGalaxy({ title: '实分析' });
    const n1 = addFreePrereqNode(galaxy.id, {
      kind: 'theory',
      title: '黎曼积分',
      x: -100,
      y: 0,
    })!;
    const n2 = addFreePrereqNode(galaxy.id, {
      kind: 'theory',
      title: '一致连续',
      x: 0,
      y: 120,
    })!;
    const n3 = addFreePrereqNode(galaxy.id, {
      kind: 'theory',
      title: '极限定义',
      x: 120,
      y: 120,
    })!;

    expect(addPrereqEdge(galaxy.id, n1.id, n2.id, 'prerequisite').ok).toBe(
      true,
    );
    expect(addPrereqEdge(galaxy.id, n2.id, n3.id, 'prerequisite').ok).toBe(
      true,
    );

    const current = loadPrereqGalaxyVault().galaxies.find(
      (g) => g.id === galaxy.id,
    )!;
    // Self-loop rejected
    expect(validatePrereqEdge(current, n1.id, n1.id, 'prerequisite').ok).toBe(
      false,
    );
    // Duplicate same direction rejected
    expect(validatePrereqEdge(current, n1.id, n2.id, 'prerequisite').ok).toBe(
      false,
    );
    // Reverse 2-cycle rejected
    expect(wouldCreatePrereqCycle(current, n2.id, n1.id)).toBe(true);
    // Transitive 3-cycle n3 -> n1 rejected
    expect(wouldCreatePrereqCycle(current, n3.id, n1.id)).toBe(true);
    const cycleAttempt = addPrereqEdge(galaxy.id, n3.id, n1.id, 'prerequisite');
    expect(cycleAttempt.ok).toBe(false);
    expect(cycleAttempt.reason).toContain('循环依赖');

    // Diamond shortcut n1 -> n3 is acyclic and allowed
    const shortcut = addPrereqEdge(galaxy.id, n1.id, n3.id, 'prerequisite');
    expect(shortcut.ok).toBe(true);
    expect(removePrereqEdge(galaxy.id, shortcut.edge!.id)).toBe(true);

    // Root cannot be deleted; regular node deletion removes incident edges
    expect(deletePrereqNode(galaxy.id, galaxy.rootNodeId)).toBe(false);
    expect(deletePrereqNode(galaxy.id, n2.id)).toBe(true);
    const afterDelete = loadPrereqGalaxyVault().galaxies.find(
      (g) => g.id === galaxy.id,
    )!;
    expect(
      afterDelete.edges.some(
        (e) => e.sourceId === n2.id || e.targetId === n2.id,
      ),
    ).toBe(false);
  });
});

describe('lineage tracing, radial layout, reverse doc bindings & KaTeX', () => {
  it('collects transitive upstream prerequisites and downstream applications', () => {
    const la = loadPrereqGalaxyVault().galaxies[0]!;
    const lineage = collectPrereqLineage(la, 'pgn-la-eigen');

    // Upstream prerequisites of Eigenvalues: Det, Matmul, Arith, Coord
    expect(lineage.prerequisiteNodeIds.has('pgn-la-det')).toBe(true);
    expect(lineage.prerequisiteNodeIds.has('pgn-la-matmul')).toBe(true);
    expect(lineage.prerequisiteNodeIds.has('pgn-la-arith')).toBe(true);
    expect(lineage.prerequisiteNodeIds.has('pgn-la-coord')).toBe(true);

    // Downstream application: PCA
    expect(lineage.dependentNodeIds.has('pgn-la-pca')).toBe(true);
    expect(lineage.highlightedEdgeIds.size).toBeGreaterThanOrEqual(6);
  });

  it('computes finite non-overlapping radial galaxy coordinates centered on root', () => {
    const la = loadPrereqGalaxyVault().galaxies[0]!;
    const positions = computeRadialGalaxyLayout(la);
    expect(positions.size).toBe(la.nodes.length);
    expect(positions.get(la.rootNodeId)).toEqual({ x: 0, y: 0 });

    const coords = [...positions.values()];
    for (let i = 0; i < coords.length; i += 1) {
      expect(Number.isFinite(coords[i]!.x)).toBe(true);
      expect(Number.isFinite(coords[i]!.y)).toBe(true);
      for (let j = i + 1; j < coords.length; j += 1) {
        const dist = Math.hypot(
          coords[i]!.x - coords[j]!.x,
          coords[i]!.y - coords[j]!.y,
        );
        expect(dist).toBeGreaterThan(20);
      }
    }

    expect(applyAutoLayoutToGalaxy(la.id)).toBe(true);
  });

  it('supports 1-to-many reverse knowledge document bindings and path migration', () => {
    const la = loadPrereqGalaxyVault().galaxies[0]!;
    const nodeCountBefore = la.nodes.length;

    expect(
      bindDocToPrereqNode(la.id, 'pgn-la-det', '数学MATH\\线性代数\\行列式.md'),
    ).toBe(true);
    // Duplicate normalized path ignored
    expect(
      bindDocToPrereqNode(la.id, 'pgn-la-det', '数学MATH/线性代数/行列式.md'),
    ).toBe(false);
    expect(
      bindDocToPrereqNode(
        la.id,
        'pgn-la-det',
        '数学MATH/线性代数/克莱姆法则.md',
      ),
    ).toBe(true);

    let updated = loadPrereqGalaxyVault().galaxies[0]!;
    // Bound documents never become graph nodes
    expect(updated.nodes).toHaveLength(nodeCountBefore);
    expect(
      updated.nodes.find((n) => n.id === 'pgn-la-det')?.boundDocPaths,
    ).toEqual([
      '数学MATH/线性代数/行列式.md',
      '数学MATH/线性代数/克莱姆法则.md',
    ]);

    // Rename/move path migration keeps reverse binding intact
    expect(
      migratePrereqBoundDocPath(
        '数学MATH/线性代数/行列式.md',
        '数学MATH/线代精讲/第二章-行列式.md',
      ),
    ).toBe(true);
    updated = loadPrereqGalaxyVault().galaxies[0]!;
    expect(
      updated.nodes.find((n) => n.id === 'pgn-la-det')?.boundDocPaths,
    ).toEqual([
      '数学MATH/线代精讲/第二章-行列式.md',
      '数学MATH/线性代数/克莱姆法则.md',
    ]);

    expect(
      unbindDocFromPrereqNode(
        la.id,
        'pgn-la-det',
        '数学MATH/线性代数/克莱姆法则.md',
      ),
    ).toBe(true);
    updated = loadPrereqGalaxyVault().galaxies[0]!;
    expect(
      updated.nodes.find((n) => n.id === 'pgn-la-det')?.boundDocPaths,
    ).toEqual(['数学MATH/线代精讲/第二章-行列式.md']);
  });

  it('round-trips JSON export/import and rejects malformed backups', () => {
    const la = loadPrereqGalaxyVault().galaxies[0]!;
    updatePrereqNode(la.id, 'pgn-la-eigen', {
      summaryMarkdown: '$$A\\mathbf{v} = \\lambda\\mathbf{v}$$',
    });
    const backup = exportPrereqGalaxyVaultJson();

    resetPrereqGalaxyVaultForTest();
    expect(importPrereqGalaxyVaultJson('not-json').ok).toBe(false);
    expect(importPrereqGalaxyVaultJson('{"folders":[],"galaxies":[]}').ok).toBe(
      false,
    );

    const restored = importPrereqGalaxyVaultJson(backup);
    expect(restored).toEqual({ ok: true, count: 1 });
    const restoredNode = loadPrereqGalaxyVault().galaxies[0]!.nodes.find(
      (n) => n.id === 'pgn-la-eigen',
    );
    expect(restoredNode?.summaryMarkdown).toBe(
      '$$A\\mathbf{v} = \\lambda\\mathbf{v}$$',
    );
  });

  it('renders node inline summaryMarkdown with KaTeX math expressions', () => {
    const transformer = new Transformer();
    transformer.md.use(markdownItKatex, { katex, throwOnError: false });

    const la = loadPrereqGalaxyVault().galaxies[0]!;
    const eigen = la.nodes.find((n) => n.id === 'pgn-la-eigen')!;
    const html = renderMappedMarkdown(transformer.md, eigen.summaryMarkdown);
    expect(html).toContain('katex');
    expect(html).toContain('katex-display');
  });

  it('shrinks same-kind node visual radius progressively as hop depth from root increases', () => {
    const galaxy = createPrereqGalaxy({ title: '泛函分析' });
    const l1 = addPrereqChildNode(
      galaxy.id,
      galaxy.rootNodeId,
      'theory',
      '赋范空间',
    ).node!;
    const l2 = addPrereqChildNode(galaxy.id, l1.id, 'theory', '度量空间').node!;
    const l3 = addPrereqChildNode(
      galaxy.id,
      l2.id,
      'theory',
      '三角不等式',
    ).node!;

    const updated = loadPrereqGalaxyVault().galaxies.find(
      (g) => g.id === galaxy.id,
    )!;
    const depths = computePrereqNodeDepths(updated);
    expect(depths.get(updated.rootNodeId)).toBe(0);
    expect(depths.get(l1.id)).toBe(1);
    expect(depths.get(l2.id)).toBe(2);
    expect(depths.get(l3.id)).toBe(3);

    const rRoot = getPrereqNodeVisualRadius('root', 0);
    const r1 = getPrereqNodeVisualRadius('theory', depths.get(l1.id)!);
    const r2 = getPrereqNodeVisualRadius('theory', depths.get(l2.id)!);
    const r3 = getPrereqNodeVisualRadius('theory', depths.get(l3.id)!);
    const r4 = getPrereqNodeVisualRadius('theory', 4);
    expect(rRoot).toBeGreaterThan(r1);
    expect(r1).toBeGreaterThan(r2);
    expect(r2).toBeGreaterThan(r3);
    expect(r3).toBeGreaterThan(r4);
    expect(r4).toBeGreaterThanOrEqual(7);
  });

  it('allows one bottom foundation node to reverse-link upward to multiple upper theory nodes', () => {
    const galaxy = createPrereqGalaxy({ title: '微积分' });
    const t1 = addPrereqChildNode(
      galaxy.id,
      galaxy.rootNodeId,
      'theory',
      '导数定义',
    ).node!;
    const f1 = addPrereqChildNode(
      galaxy.id,
      t1.id,
      'foundation',
      '斜率与平均变化率',
    ).node!;
    const t2 = addPrereqChildNode(
      galaxy.id,
      galaxy.rootNodeId,
      'theory',
      '微分中值定理',
    ).node!;

    // Reverse-link existing upper theory t2 to foundation f1 (creates edge t2 -> f1)
    const linkRes = linkFoundationSupportsNode(galaxy.id, f1.id, t2.id);
    expect(linkRes.ok).toBe(true);
    expect(linkRes.edge?.sourceId).toBe(t2.id);
    expect(linkRes.edge?.targetId).toBe(f1.id);
    expect(linkRes.edge?.relation).toBe('prerequisite');

    // Create a new upper theory directly from the foundation node
    const upperRes = addUpperTheoryForFoundation(galaxy.id, f1.id, '泰勒展开');
    expect(upperRes.ok).toBe(true);
    expect(upperRes.node?.kind).toBe('theory');
    expect(upperRes.edge?.sourceId).toBe(upperRes.node!.id);
    expect(upperRes.edge?.targetId).toBe(f1.id);

    // Reject reverse-linking another foundation as the upper dependent
    const f2 = addFreePrereqNode(galaxy.id, {
      kind: 'foundation',
      title: '实数轴',
      x: 100,
      y: 220,
    })!;
    expect(linkFoundationSupportsNode(galaxy.id, f1.id, f2.id).ok).toBe(false);
  });
});
