import { describe, expect, it } from 'vitest';
import type { MapDocument } from '../src/library/library';
import {
  extractWhiteboardLinks,
  parseWhiteboardDocument,
} from '../src/whiteboard/whiteboard-api';
import {
  whiteboardToMindmapMarkdown,
  whiteboardToSvg,
} from '../src/whiteboard/whiteboard-export';
import {
  computeContentBounds,
  computeEdgePath,
  findGroupChildIds,
  formatVideoTimestamp,
  getNodeAnchorPoint,
  parseVideoLinkInput,
  pickNearestSide,
  pointsToSmoothSvgPath,
  simplifyPoints,
  strokeHitTest,
} from '../src/whiteboard/whiteboard-geometry';
import type {
  WhiteboardDocument,
  WhiteboardNode,
} from '../src/whiteboard/whiteboard-types';

const sampleDocs: MapDocument[] = [
  {
    id: 'doc-1',
    relativePath: 'notes/Transformer架构.md',
    title: 'Transformer架构',
    category: 'AI',
    mapType: 'note',
    tags: ['llm'],
    createdAt: 1,
    updatedAt: 2,
    kind: 'doc',
  },
  {
    id: 'map-1',
    relativePath: 'maps/深度学习导图.md',
    title: '深度学习导图',
    category: 'AI',
    mapType: 'mindmap',
    tags: [],
    createdAt: 1,
    updatedAt: 2,
    kind: 'mindmap',
  },
];

describe('whiteboard geometry helpers', () => {
  it('computes anchor points and nearest side accurately', () => {
    const node = { x: 100, y: 200, width: 200, height: 100 };
    expect(getNodeAnchorPoint(node, 'top')).toEqual({ x: 200, y: 200 });
    expect(getNodeAnchorPoint(node, 'right')).toEqual({ x: 300, y: 250 });
    expect(getNodeAnchorPoint(node, 'bottom')).toEqual({ x: 200, y: 300 });
    expect(getNodeAnchorPoint(node, 'left')).toEqual({ x: 100, y: 250 });

    expect(pickNearestSide(node, { x: 340, y: 255 })).toBe('right');
    expect(pickNearestSide(node, { x: 40, y: 245 })).toBe('left');
    expect(pickNearestSide(node, { x: 205, y: 150 })).toBe('top');
    expect(pickNearestSide(node, { x: 195, y: 360 })).toBe('bottom');

    const branchNode = {
      x: 100,
      y: 200,
      width: 140,
      height: 32,
      visual: 'branch' as const,
      type: 'note' as const,
    };
    expect(getNodeAnchorPoint(branchNode, 'left')).toEqual({ x: 100, y: 216 });
    expect(getNodeAnchorPoint(branchNode, 'right')).toEqual({ x: 240, y: 216 });
  });

  it('computes curved, orthogonal, and straight edge paths', () => {
    const curved = computeEdgePath(
      { x: 0, y: 0 },
      'right',
      { x: 200, y: 100 },
      'left',
      'curved',
    );
    expect(curved.d).toContain('C ');
    expect(curved.mid.x).toBeCloseTo(100, 1);
    expect(curved.mid.y).toBeCloseTo(50, 1);

    const ortho = computeEdgePath(
      { x: 0, y: 0 },
      'right',
      { x: 200, y: 100 },
      'left',
      'orthogonal',
    );
    expect(ortho.d).toBe('M 0.0 0.0 L 100.0 0.0 L 100.0 100.0 L 200.0 100.0');

    const straight = computeEdgePath(
      { x: 0, y: 0 },
      'right',
      { x: 100, y: 0 },
      'left',
      'straight',
    );
    expect(straight.d).toBe('M 0.0 0.0 L 100.0 0.0');
    expect(straight.endAngleDeg).toBe(0);
  });

  it('simplifies collinear freehand points and generates smooth SVG paths', () => {
    const raw = [
      { x: 0, y: 0 },
      { x: 10, y: 0.2 },
      { x: 20, y: 0.1 },
      { x: 30, y: 0 },
      { x: 40, y: 20 },
    ];
    const simplified = simplifyPoints(raw, 1.5);
    expect(simplified.length).toBeLessThan(raw.length);
    expect(simplified[0]).toEqual(raw[0]);
    expect(simplified[simplified.length - 1]).toEqual(raw[raw.length - 1]);

    const svgPath = pointsToSmoothSvgPath(simplified);
    expect(svgPath.startsWith('M 0.0 0.0')).toBe(true);
    expect(svgPath).toContain('Q ');

    expect(
      strokeHitTest(
        {
          id: 's1',
          tool: 'pen',
          color: '#2563eb',
          width: 3,
          opacity: 1,
          points: simplified,
        },
        { x: 31, y: 1 },
        10,
      ),
    ).toBe(true);
  });

  it('finds enclosed group children and calculates content bounds', () => {
    const group: WhiteboardNode = {
      id: 'g1',
      type: 'group',
      x: 0,
      y: 0,
      width: 500,
      height: 400,
      title: 'G',
      tone: 'neutral',
      zIndex: 0,
    };
    const inside: WhiteboardNode = {
      id: 'n1',
      type: 'field',
      x: 50,
      y: 60,
      width: 200,
      height: 120,
      title: 'In',
      tone: 'sapphire',
      zIndex: 1,
    };
    const outside: WhiteboardNode = {
      id: 'n2',
      type: 'note',
      x: 650,
      y: 60,
      width: 200,
      height: 120,
      title: 'Out',
      tone: 'neutral',
      zIndex: 2,
    };
    expect(findGroupChildIds(group, [group, inside, outside])).toEqual(['n1']);
    expect(computeContentBounds([group, inside, outside], [])).toEqual({
      x: 0,
      y: 0,
      width: 850,
      height: 400,
    });
  });

  it('parses YouTube video links with timestamps and formats MM:SS', () => {
    expect(
      parseVideoLinkInput(
        'https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=1m35s',
      ),
    ).toEqual({ videoId: 'dQw4w9WgXcQ', startSeconds: 95 });
    expect(parseVideoLinkInput('https://youtu.be/dQw4w9WgXcQ?t=125')).toEqual({
      videoId: 'dQw4w9WgXcQ',
      startSeconds: 125,
    });
    expect(parseVideoLinkInput('dQw4w9WgXcQ#42')).toEqual({
      videoId: 'dQw4w9WgXcQ',
      startSeconds: 42,
    });
    expect(parseVideoLinkInput('not-a-valid-url')).toBeNull();

    expect(formatVideoTimestamp(0)).toBe('');
    expect(formatVideoTimestamp(125)).toBe('2:05');
    expect(formatVideoTimestamp(3665)).toBe('1:01:05');
  });
});

describe('whiteboard backlink extraction & export', () => {
  const sampleBoard: WhiteboardDocument = {
    version: 1,
    id: 'wb-1',
    title: '注意力机制拆解',
    category: '默认白板',
    viewport: { x: 0, y: 0, zoom: 1 },
    nodes: [
      {
        id: 'n-root',
        type: 'field',
        x: 40,
        y: 40,
        width: 290,
        height: 220,
        title: 'Self-Attention',
        tone: 'sapphire',
        zIndex: 1,
        fields: [
          { id: 'f1', key: '核心笔记', value: '详见 [[Transformer架构]]' },
          {
            id: 'f2',
            key: '精讲视频',
            value: '[[video:dQw4w9WgXcQ#125|3Blue1Brown 精讲]]',
          },
          {
            id: 'f3',
            key: '参考书籍',
            value: '[[ebook:books/dl.epub|深度学习]]',
          },
          { id: 'f4', key: '关联导图', value: '[[深度学习导图]]' },
        ],
      },
      {
        id: 'n-video',
        type: 'ref',
        x: 420,
        y: 80,
        width: 276,
        height: 170,
        title: '注意力机制推导',
        tone: 'rose',
        zIndex: 2,
        entityRef: {
          kind: 'video',
          targetRef: 'abc12345678',
          label: '注意力机制推导',
          startSeconds: 310,
        },
      },
    ],
    edges: [
      {
        id: 'e1',
        fromNode: 'n-root',
        fromSide: 'right',
        toNode: 'n-video',
        toSide: 'left',
        label: '视频精讲',
        style: 'curved',
        tone: 'sapphire',
      },
    ],
    strokes: [
      {
        id: 'st1',
        tool: 'pen',
        color: '#2563eb',
        width: 2.5,
        opacity: 1,
        points: [
          { x: 10, y: 10 },
          { x: 50, y: 30 },
          { x: 90, y: 20 },
        ],
      },
    ],
    updatedAt: 1000,
  };

  it('extracts structured field wikilinks, video links, ebook links, and ref cards', () => {
    const links = extractWhiteboardLinks(sampleBoard, sampleDocs);
    expect(
      links.some(
        (l) =>
          l.targetKind === 'doc' &&
          l.targetRef === 'notes/Transformer架构.md' &&
          l.fieldKey === '核心笔记',
      ),
    ).toBe(true);
    expect(
      links.some(
        (l) => l.targetKind === 'doc' && l.targetRef === 'Transformer架构',
      ),
    ).toBe(true);
    expect(
      links.some(
        (l) => l.targetKind === 'video' && l.targetRef === 'dQw4w9WgXcQ',
      ),
    ).toBe(true);
    expect(
      links.some(
        (l) => l.targetKind === 'ebook' && l.targetRef === 'books/dl.epub',
      ),
    ).toBe(true);
    expect(
      links.some(
        (l) =>
          l.targetKind === 'mindmap' && l.targetRef === 'maps/深度学习导图.md',
      ),
    ).toBe(true);
    expect(
      links.some(
        (l) =>
          l.nodeId === 'n-video' &&
          l.targetKind === 'video' &&
          l.targetRef === 'abc12345678',
      ),
    ).toBe(true);
  });

  it('exports a clean hierarchical Markdown mindmap preserving fields and timestamps', () => {
    const md = whiteboardToMindmapMarkdown(sampleBoard);
    expect(md).toContain('# 注意力机制拆解');
    expect(md).toContain('## Self-Attention');
    expect(md).toContain('**核心笔记**：详见 [[Transformer架构]]');
    expect(md).toContain('### [视频精讲] 注意力机制推导');
    expect(md).toContain('[视频] 注意力机制推导 (5:10)');
  });

  it('exports valid standalone SVG with nodes, edges, proportional scale, and freehand strokes', () => {
    const scaledBoard: WhiteboardDocument = {
      ...sampleBoard,
      nodes: sampleBoard.nodes.map((n, idx) =>
        idx === 0 ? { ...n, scale: 1.5 } : n,
      ),
    };
    const svg = whiteboardToSvg(scaledBoard);
    expect(svg.startsWith('<svg ')).toBe(true);
    expect(svg.endsWith('</svg>')).toBe(true);
    expect(svg).toContain('Self-Attention');
    expect(svg).toContain('font-size="19.5"');
    expect(svg).toContain('视频精讲');
    expect(svg).toContain('<circle ');
    expect(svg).toContain('stroke="#2563eb"');
  });

  it('validates, indexes backlinks, and exports memo cards cleanly', () => {
    const memoBoard: WhiteboardDocument = {
      ...sampleBoard,
      nodes: [
        ...sampleBoard.nodes,
        {
          id: 'n-memo',
          type: 'memo',
          visual: 'box',
          x: 420,
          y: 280,
          width: 210,
          height: 84,
          title: '',
          markdown: '期权合约代码需大写\n参考 [[Transformer架构]]',
          tone: 'amber',
          zIndex: 3,
        },
      ],
      edges: [
        ...sampleBoard.edges,
        {
          id: 'e-memo',
          fromNode: 'n-root',
          fromSide: 'bottom',
          toNode: 'n-memo',
          toSide: 'top',
          label: '',
          style: 'curved',
          dashed: true,
          arrow: false,
          mindmap: false,
          tone: 'amber',
        },
      ],
    };

    const parsed = parseWhiteboardDocument({
      summary: {
        id: 'wb-1',
        title: '注意力机制拆解',
        category: '默认白板',
        filePath: 'wb-1.smboard.json',
        nodeCount: 3,
        edgeCount: 2,
        strokeCount: 1,
        createdAt: 1,
        updatedAt: 2,
      },
      contentJson: JSON.stringify(memoBoard),
    });
    expect(parsed.nodes.find((n) => n.id === 'n-memo')?.type).toBe('memo');

    const links = extractWhiteboardLinks(memoBoard, sampleDocs);
    expect(
      links.some(
        (l) =>
          l.nodeId === 'n-memo' &&
          l.nodeTitle === '备注卡片' &&
          l.fieldKey === '备注' &&
          l.targetRef === 'notes/Transformer架构.md',
      ),
    ).toBe(true);

    const md = whiteboardToMindmapMarkdown(memoBoard);
    expect(md).toContain('### 备注');
    expect(md).toContain('- 期权合约代码需大写');

    const svg = whiteboardToSvg(memoBoard);
    expect(svg).toContain('期权合约代码需大写');
    expect(svg).toContain('#fffbeb');
  });
});
