import { beforeEach, describe, expect, it } from 'vitest';
import {
  addConceptNodeToChain,
  addDocNodeToChain,
  addLogicEdge,
  autoLayoutLogicChain,
  collectLogicLineage,
  computeLogicChainDagLayout,
  computeLogicEdgeCurve,
  createLogicChain,
  deleteLogicChain,
  extractDocDigest,
  getLogicChainVaultSnapshot,
  importDocsIntoChain,
  remapLogicChainDocPath,
  removeLogicEdge,
  removeLogicNode,
  renameLogicChain,
  setLogicChainDirection,
  updateLogicEdge,
  updateLogicNode,
  validateLogicEdge,
  wouldCreateLogicCycle,
} from '../src/knowledge/logic-chain-store';

describe('logic chain derivation map', () => {
  const ROOT = '/tmp/test-kb-logic-chain';

  beforeEach(() => {
    if (typeof localStorage !== 'undefined') {
      localStorage.clear();
    }
  });

  it('prevents circular logic chains while allowing branching and converging DAGs', () => {
    const edges = [
      { fromId: 'a', toId: 'b' },
      { fromId: 'b', toId: 'd' },
      { fromId: 'a', toId: 'c' },
      { fromId: 'c', toId: 'd' },
    ];
    expect(wouldCreateLogicCycle(edges, 'd', 'a')).toBe(true);
    expect(wouldCreateLogicCycle(edges, 'd', 'b')).toBe(true);
    expect(wouldCreateLogicCycle(edges, 'b', 'b')).toBe(true);
    expect(wouldCreateLogicCycle(edges, 'b', 'c')).toBe(false);
    expect(wouldCreateLogicCycle(edges, 'd', 'e')).toBe(false);

    const validation = validateLogicEdge(
      {
        nodes: [
          {
            id: 'a',
            kind: 'doc',
            title: 'A',
            tone: 'teal',
            x: 0,
            y: 0,
            createdAt: 1,
            updatedAt: 1,
          },
          {
            id: 'b',
            kind: 'doc',
            title: 'B',
            tone: 'teal',
            x: 100,
            y: 0,
            createdAt: 2,
            updatedAt: 2,
          },
        ],
        edges: [{ id: 'e1', fromId: 'a', toId: 'b', relation: 'derives' }],
      },
      'b',
      'a',
    );
    expect(validation.ok).toBe(false);
  });

  it('traces full upstream prerequisites and downstream derivations around a node', () => {
    const chain = {
      nodes: [
        {
          id: 'axiom',
          kind: 'doc' as const,
          title: '标量与数域公理',
          tone: 'teal' as const,
          x: 0,
          y: 0,
          createdAt: 1,
          updatedAt: 1,
        },
        {
          id: 'eigen',
          kind: 'doc' as const,
          title: '特征值与特征向量',
          tone: 'teal' as const,
          x: 200,
          y: 0,
          createdAt: 2,
          updatedAt: 2,
        },
        {
          id: 'diag',
          kind: 'doc' as const,
          title: '矩阵对角化',
          tone: 'teal' as const,
          x: 400,
          y: 0,
          createdAt: 3,
          updatedAt: 3,
        },
        {
          id: 'svd',
          kind: 'doc' as const,
          title: 'SVD',
          tone: 'teal' as const,
          x: 600,
          y: 0,
          createdAt: 4,
          updatedAt: 4,
        },
        {
          id: 'unrelated',
          kind: 'doc' as const,
          title: '哈希表',
          tone: 'neutral' as const,
          x: 0,
          y: 300,
          createdAt: 5,
          updatedAt: 5,
        },
      ],
      edges: [
        {
          id: 'e1',
          fromId: 'axiom',
          toId: 'eigen',
          relation: 'derives' as const,
        },
        {
          id: 'e2',
          fromId: 'eigen',
          toId: 'diag',
          relation: 'derives' as const,
        },
        {
          id: 'e3',
          fromId: 'diag',
          toId: 'svd',
          relation: 'generalizes' as const,
        },
      ],
    };

    const lineage = collectLogicLineage(chain, 'diag');
    expect(Array.from(lineage.upstreamNodeIds).sort()).toEqual([
      'axiom',
      'eigen',
    ]);
    expect(Array.from(lineage.downstreamNodeIds)).toEqual(['svd']);
    expect(Array.from(lineage.highlightedEdgeIds).sort()).toEqual([
      'e1',
      'e2',
      'e3',
    ]);
    expect(lineage.upstreamNodeIds.has('unrelated')).toBe(false);
    expect(lineage.downstreamNodeIds.has('unrelated')).toBe(false);
  });

  it('computes clean topological layered DAG positions for LR and TB directions', () => {
    const sample = {
      direction: 'LR' as const,
      density: 'summary' as const,
      nodes: [
        {
          id: 'n1',
          kind: 'doc' as const,
          title: '1',
          tone: 'teal' as const,
          x: 0,
          y: 0,
          createdAt: 1,
          updatedAt: 1,
        },
        {
          id: 'n2',
          kind: 'doc' as const,
          title: '2',
          tone: 'teal' as const,
          x: 0,
          y: 0,
          createdAt: 2,
          updatedAt: 2,
        },
        {
          id: 'n3',
          kind: 'doc' as const,
          title: '3',
          tone: 'teal' as const,
          x: 0,
          y: 0,
          createdAt: 3,
          updatedAt: 3,
        },
      ],
      edges: [
        { id: 'e1', fromId: 'n1', toId: 'n2', relation: 'derives' as const },
        { id: 'e2', fromId: 'n2', toId: 'n3', relation: 'derives' as const },
      ],
    };

    const lr = computeLogicChainDagLayout(sample, 'LR');
    expect(lr.get('n1')!.x).toBeLessThan(lr.get('n2')!.x);
    expect(lr.get('n2')!.x).toBeLessThan(lr.get('n3')!.x);

    const tb = computeLogicChainDagLayout(sample, 'TB');
    expect(tb.get('n1')!.y).toBeLessThan(tb.get('n2')!.y);
    expect(tb.get('n2')!.y).toBeLessThan(tb.get('n3')!.y);

    const curve = computeLogicEdgeCurve(
      lr.get('n1')!,
      lr.get('n2')!,
      244,
      118,
      'LR',
    );
    expect(curve.d.startsWith('M ')).toBe(true);
    expect(curve.d).toContain(' C ');
    expect(curve.midX).toBeGreaterThan(lr.get('n1')!.x);
  });

  it('extracts clean opening lead and section headings from Markdown notes', () => {
    const md = `---
title: 矩阵对角化
tags: [线代]
---

# 矩阵对角化：从线性变换、坐标基到系统解耦

> 对角化不是改变研究对象本身，而是改变描述研究对象的方式。

## 01. 从矩阵的本质出发

在初等线性代数中，我们通常将矩阵理解为一个由数字排列而成的二维结构。

## 02. 特征基与解耦

## 03. 不可对角化情形与 Jordan 块
`;
    const digest = extractDocDigest(md);
    expect(digest.lead).toContain('对角化不是改变研究对象本身');
    expect(digest.headings).toEqual([
      '01. 从矩阵的本质出发',
      '02. 特征基与解耦',
      '03. 不可对角化情形与 Jordan 块',
    ]);
  });

  it('manages multi-chain CRUD, folder batch import, edges, and doc path remapping', () => {
    const created = createLogicChain(ROOT, '线性代数主线', 'LR');
    expect(created.title).toBe('线性代数主线');

    const addedCount = importDocsIntoChain(
      ROOT,
      created.id,
      [
        {
          docPath: '数学MATH/线性代数/标量与数域公理.md',
          title: '标量与数域公理',
        },
        { docPath: '数学MATH/线性代数/矩阵对角化.md', title: '矩阵对角化' },
        { docPath: '数学MATH/线性代数/SVD.md', title: 'SVD' },
      ],
      true,
    );
    expect(addedCount).toBe(3);

    // Duplicate docPath is deduplicated cleanly
    const dup = addDocNodeToChain(ROOT, created.id, {
      docPath: '数学MATH/线性代数/SVD.md',
      title: 'SVD',
    });
    expect(dup.alreadyExisted).toBe(true);

    // Add concept bridge node and connect it
    const bridge = addConceptNodeToChain(ROOT, created.id, {
      title: '谱定理结论',
      takeaway: '实对称矩阵必可正交对角化',
    });
    const edgeRes = addLogicEdge(
      ROOT,
      created.id,
      bridge.id,
      dup.node.id,
      'requires',
    );
    expect(edgeRes.ok).toBe(true);

    updateLogicNode(ROOT, created.id, dup.node.id, { stageTag: '04' });
    updateLogicEdge(ROOT, created.id, edgeRes.edge!.id, {
      label: '实对称前提',
      dashed: true,
    });
    setLogicChainDirection(ROOT, created.id, 'TB', true);
    autoLayoutLogicChain(ROOT, created.id);
    renameLogicChain(ROOT, created.id, '线代核心推导链');

    remapLogicChainDocPath(
      ROOT,
      '数学MATH/线性代数/SVD.md',
      '数学MATH/线性代数/奇异值分解SVD.md',
      '奇异值分解 SVD',
    );

    const snap = getLogicChainVaultSnapshot(ROOT);
    const chain = snap.chains.find((c) => c.id === created.id)!;
    expect(chain.title).toBe('线代核心推导链');
    expect(chain.direction).toBe('TB');
    expect(chain.nodes).toHaveLength(4);
    expect(chain.edges).toHaveLength(3);
    expect(chain.nodes.find((n) => n.id === dup.node.id)?.docPath).toBe(
      '数学MATH/线性代数/奇异值分解SVD.md',
    );

    removeLogicEdge(ROOT, created.id, edgeRes.edge!.id);
    removeLogicNode(ROOT, created.id, bridge.id);
    deleteLogicChain(ROOT, created.id);

    const afterDelete = getLogicChainVaultSnapshot(ROOT);
    expect(afterDelete.chains.some((c) => c.id === created.id)).toBe(false);
  });
});
