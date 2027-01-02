import { describe, expect, it } from 'vitest';
import {
  decodeFloat64Binary,
  decodeSurfaceMeshBinary,
} from '../src/math/engines/NativeMathEngine';
import { decodeGraphLayoutFrame } from '../src/performance/gpu/NativeGraphLayoutClient';
import { NativeSearchClient } from '../src/performance/search/NativeSearchClient';
import { NativeMarkdownEngine } from '../src/workbench/NativeMarkdownEngine';
import { PdfTileScheduler } from '../src/pdf/PdfTileScheduler';
import {
  WhiteboardCommandHistory,
  WhiteboardSceneModel,
  WhiteboardSpatialIndex,
} from '../src/whiteboard/engine';
import { PdfAnnotationController } from '../src/literature/pdf-reader';
import { EpubSessionController } from '../src/ebook/reader';
import { WorkspaceCoordinator } from '../src/app/controllers/WorkspaceCoordinator';
import { IdeSessionRegistry } from '../src/terminal/ide/services/IdeSessionRegistry';
import type { PaperAnnotation } from '../src/literature/types';
import type {
  WhiteboardEdge,
  WhiteboardNode,
  WhiteboardStroke,
} from '../src/whiteboard/whiteboard-types';

describe('Native Rust Binary Decoders (seamind-math & seamind-graph)', () => {
  it('decodes zero-copy surface mesh binary buffer into Float32/Uint32 TypedArrays', () => {
    // Header: posLen=6 (2 vertices), idxLen=3, uvLen=4, skipped=1
    const totalBytes = 16 + 6 * 4 + 3 * 4 + 4 * 4;
    const buf = new ArrayBuffer(totalBytes);
    const header = new Uint32Array(buf, 0, 4);
    header.set([6, 3, 4, 1]);
    new Float32Array(buf, 16, 6).set([0, 0, 1, 2, 3, 4]);
    new Uint32Array(buf, 16 + 24, 3).set([0, 1, 0]);
    new Float32Array(buf, 16 + 24 + 12, 4).set([0, 0, 1, 1]);

    const mesh = decodeSurfaceMeshBinary(buf);
    expect(Array.from(mesh.positions)).toEqual([0, 0, 1, 2, 3, 4]);
    expect(Array.from(mesh.indices)).toEqual([0, 1, 0]);
    expect(Array.from(mesh.uv ?? [])).toEqual([0, 0, 1, 1]);
    expect(mesh.skipped).toBe(1);
  });

  it('decodes Float64 binary grid responses', () => {
    const src = new Float64Array([1.25, -3.5, 42.0]);
    const decoded = decodeFloat64Binary(src.buffer);
    expect(Array.from(decoded)).toEqual([1.25, -3.5, 42.0]);
  });

  it('decodes zero-copy Barnes-Hut graph layout binary frame', () => {
    const buf = new ArrayBuffer(12 + 2 * 8);
    new Uint32Array(buf, 0, 3).set([7, 1, 2]);
    new Float32Array(buf, 12, 4).set([10.5, -20.25, 30.0, 40.5]);

    const frame = decodeGraphLayoutFrame(buf);
    expect(frame.generation).toBe(7);
    expect(frame.settled).toBe(true);
    expect(frame.nodeCount).toBe(2);
    expect(Array.from(frame.positions)).toEqual([10.5, -20.25, 30.0, 40.5]);
  });
});

describe('NativeSearchClient (Fallback Index & Filtering)', () => {
  it('indexes heterogeneous sources, filters by kind/sourceId, and removes sources', async () => {
    const client = new NativeSearchClient(true);
    const count = await client.upsertBatch([
      {
        docKey: 'md:notes/quantum.md',
        sourceKind: 'markdown',
        sourceId: 'notes/quantum.md',
        title: '量子力学导论',
        locator: 'L1',
        body: '薛定谔方程与波函数演化描述量子态动力学',
      },
      {
        docKey: 'pdf:paper-1:p2',
        sourceKind: 'pdf_page',
        sourceId: 'paper-1',
        title: 'Attention Is All You Need',
        locator: 'p.2',
        body: 'Scaled dot-product attention computes softmax weights over keys and values.',
      },
      {
        docKey: 'epub:book-1:c1',
        sourceKind: 'epub_chapter',
        sourceId: 'book-1',
        title: 'Rust 编程实践',
        locator: 'ch.1',
        body: 'Ownership and borrowing eliminate data races at compile time.',
      },
    ]);
    expect(count).toBe(3);

    const cjkHits = await client.query({ query: '薛定谔方程' });
    expect(cjkHits).toHaveLength(1);
    expect(cjkHits[0]?.sourceKind).toBe('markdown');

    const pdfHits = await client.query({
      query: 'softmax attention',
      kinds: ['pdf_page'],
    });
    expect(pdfHits).toHaveLength(1);
    expect(pdfHits[0]?.sourceId).toBe('paper-1');

    const statsBefore = await client.stats();
    expect(statsBefore.totalDocuments).toBe(3);
    expect(statsBefore.pdfPages).toBe(1);

    const removed = await client.removeSource('pdf_page', 'paper-1');
    expect(removed).toBe(1);
    const statsAfter = await client.stats();
    expect(statsAfter.totalDocuments).toBe(2);
    expect(statsAfter.pdfPages).toBe(0);
  });
});

describe('NativeMarkdownEngine (Semantic Section & Math Chunking)', () => {
  it('splits large markdown at headings without breaking fences or $$ math blocks', async () => {
    const engine = new NativeMarkdownEngine();
    const lines: string[] = [
      '# Section One',
      'Intro paragraph.',
      '$$',
      '\\int_0^1 x^2 dx = \\frac{1}{3}',
      '$$',
      ...Array.from({ length: 30 }, (_, i) => `Line ${i}`),
      '## Section Two',
      '```python',
      'def solve():',
      '    return 42',
      '```',
      '$$a^2 + b^2 = c^2$$',
    ];
    const doc = await engine.chunkDocument(lines.join('\n'), 28);
    expect(doc.totalLines).toBe(lines.length);
    expect(doc.totalMathBlocks).toBe(2);
    expect(doc.chunks.length).toBeGreaterThanOrEqual(2);
    expect(doc.chunks[0]?.heading).toBe('Section One');
    const sec2 = doc.chunks.find((c) => c.heading === 'Section Two');
    expect(sec2).toBeDefined();
    expect(sec2?.markdown).toContain('def solve():');
  });
});

describe('PdfTileScheduler (High-Zoom Sub-Page Hardware Tiling)', () => {
  it('activates above 2048px and produces exact [0..1] partition coverage', () => {
    expect(PdfTileScheduler.shouldUseTiling(1800)).toBe(false);
    expect(PdfTileScheduler.shouldUseTiling(2048)).toBe(false);
    expect(PdfTileScheduler.shouldUseTiling(2049)).toBe(true);

    const grid2 = PdfTileScheduler.computeGrid(2400, 3000);
    expect(grid2.cols).toBe(2);
    expect(grid2.rows).toBe(2);
    expect(grid2.tiles).toHaveLength(4);
    const totalArea2 = grid2.tiles.reduce(
      (acc, t) => acc + t.rect.width * t.rect.height,
      0,
    );
    expect(totalArea2).toBeCloseTo(1.0, 6);

    const grid3 = PdfTileScheduler.computeGrid(3800, 4200);
    expect(grid3.cols).toBe(3);
    expect(grid3.rows).toBe(3);
    expect(grid3.tiles).toHaveLength(9);
    const totalPixels3 = grid3.tiles.reduce(
      (acc, t) => acc + t.destWidth * t.destHeight,
      0,
    );
    expect(totalPixels3).toBe(3800 * 4200);
  });
});

describe('Whiteboard OOP Engine (SpatialIndex, CommandHistory, SceneModel)', () => {
  const sampleNodes: WhiteboardNode[] = [
    {
      id: 'n1',
      type: 'note',
      x: 0,
      y: 0,
      width: 120,
      height: 60,
      title: 'Origin',
      tone: 'neutral',
      zIndex: 1,
    },
    {
      id: 'n2',
      type: 'note',
      x: 2000,
      y: 1800,
      width: 140,
      height: 80,
      title: 'Far Node',
      tone: 'sapphire',
      zIndex: 2,
    },
  ];
  const sampleEdges: WhiteboardEdge[] = [
    {
      id: 'e1',
      fromNode: 'n1',
      fromSide: 'right',
      toNode: 'n2',
      toSide: 'left',
      label: 'link',
      style: 'curved',
      tone: 'neutral',
    },
  ];
  const sampleStrokes: WhiteboardStroke[] = [
    {
      id: 's1',
      tool: 'pen',
      color: '#111111',
      width: 3,
      opacity: 1,
      points: [
        { x: 10, y: 10, pressure: 0.6 },
        { x: 80, y: 40, pressure: 0.7 },
      ],
    },
    {
      id: 's2',
      tool: 'highlighter',
      color: '#facc15',
      width: 12,
      opacity: 0.4,
      points: [
        { x: 3000, y: 3000 },
        { x: 3200, y: 3050 },
      ],
    },
  ];

  it('culls out-of-viewport nodes and strokes via spatial grid buckets', () => {
    const idx = new WhiteboardSpatialIndex<WhiteboardNode>(256);
    idx.rebuild(sampleNodes);
    expect(idx.size()).toBe(2);
    expect(idx.queryPoint({ x: 50, y: 30 }).map((n) => n.id)).toEqual(['n1']);

    const scene = new WhiteboardSceneModel();
    scene.sync(sampleNodes, sampleEdges, sampleStrokes);
    const visNodes = scene.queryVisibleNodes(
      { x: -50, y: -50, width: 400, height: 300 },
      50,
    );
    expect(visNodes.map((n) => n.id)).toEqual(['n1']);

    const visStrokes = scene.queryVisibleStrokes(
      { x: -50, y: -50, width: 400, height: 300 },
      50,
    );
    expect(visStrokes.map((s) => s.id)).toEqual(['s1']);

    const visEdges = scene.queryVisibleEdges(new Set(['n1']));
    expect(visEdges.map((e) => e.id)).toEqual(['e1']);
  });

  it('manages bounded undo/redo snapshots cleanly without aliasing', () => {
    const history = new WhiteboardCommandHistory(10);
    const s0 = { nodes: [sampleNodes[0]!], edges: [], strokes: [] };
    const s1 = {
      nodes: sampleNodes,
      edges: sampleEdges,
      strokes: sampleStrokes,
    };
    history.push(s0);
    expect(history.canUndo()).toBe(true);
    expect(history.canRedo()).toBe(false);

    const undone = history.undo(s1);
    expect(undone?.nodes).toHaveLength(1);
    expect(history.canRedo()).toBe(true);

    const redone = history.redo(s0);
    expect(redone?.nodes).toHaveLength(2);
    expect(redone?.strokes).toHaveLength(2);
  });
});

describe('OOP Monolith Domain Controllers', () => {
  it('PdfAnnotationController indexes annotations per page and supports upsert/remove', () => {
    const mkAnn = (id: string, pageNumber: number): PaperAnnotation => ({
      id,
      paperId: 'p1',
      pageNumber,
      selectedText: `quote-${id}`,
      comment: null,
      color: 'amber',
      rects: [{ x: 0.1, y: 0.2, width: 0.3, height: 0.04 }],
      contextBefore: null,
      contextAfter: null,
      pdfSha256: null,
      createdAt: 1,
      updatedAt: 1,
    });
    const ctrl = new PdfAnnotationController([mkAnn('a1', 1), mkAnn('a2', 2)]);
    expect(ctrl.forPage(1)).toHaveLength(1);
    expect(ctrl.countsByPage().get(2)).toBe(1);

    ctrl.upsertLocal(mkAnn('a3', 1));
    expect(ctrl.forPage(1)).toHaveLength(2);

    ctrl.removeLocal('a1');
    expect(ctrl.forPage(1).map((a) => a.id)).toEqual(['a3']);
  });

  it('EpubSessionController tracks chapter bounds, progress percent, and back/forward stacks', () => {
    const session = new EpubSessionController(10, 0);
    expect(session.getProgressPercent()).toBe(0);
    session.updateScrollFraction(0.5);
    expect(session.getProgressPercent()).toBe(5);
    session.navigateTo(4);
    expect(session.getChapter()).toBe(4);
    expect(session.goBack()?.chapterIndex).toBe(0);
    expect(session.goForward()?.chapterIndex).toBe(4);
    session.navigateTo(999);
    expect(session.getChapter()).toBe(9);
  });

  it('WorkspaceCoordinator manages route history and clamped split-pane state', () => {
    const coord = new WorkspaceCoordinator('ebook', 'b1');
    coord.navigate('literature', 'p9');
    expect(coord.getCurrent().workspace).toBe('literature');
    expect(coord.back()?.workspace).toBe('ebook');
    expect(coord.forward()?.resourceId).toBe('p9');

    expect(coord.setSplit(true, 0.95)).toEqual({ enabled: true, ratio: 0.8 });
    expect(coord.setSplit(true, 0.05)).toEqual({ enabled: true, ratio: 0.2 });
  });

  it('IdeSessionRegistry tracks open tabs, dirty flags, diagnostics, and LRU fallback on close', () => {
    const reg = new IdeSessionRegistry();
    reg.openTab('a.py');
    reg.openTab('b.py');
    reg.markDirty('b.py', true);
    reg.setDiagnosticCount('a.py', 2);
    reg.setDiagnosticCount('b.py', 3);
    expect(reg.totalDiagnostics()).toBe(5);
    expect(reg.getActivePath()).toBe('b.py');
    expect(reg.closeTab('b.py')).toBe('a.py');
    expect(reg.listTabs()).toHaveLength(1);
  });
});
