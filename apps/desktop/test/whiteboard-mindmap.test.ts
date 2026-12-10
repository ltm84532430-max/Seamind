import { describe, expect, it } from 'vitest';
import {
  hiddenMindmapNodes,
  managedBranchIds,
  layoutMindmap,
  layoutMindmapComponents,
  mindmapForest,
  mindmapNeighbor,
  mindmapSiblingGap,
  MINDMAP_HORIZONTAL_GAP,
  placeNewMindmapChild,
} from '../src/whiteboard/whiteboard-mindmap';
import {
  pointInPolygon,
  rectIntersectsPolygon,
} from '../src/whiteboard/whiteboard-geometry';
import {
  whiteboardToSvg,
  whiteboardToMindmapMarkdown,
} from '../src/whiteboard/whiteboard-export';
import { parseWhiteboardDocument } from '../src/whiteboard/whiteboard-api';
import { wrapWhiteboardText } from '../src/whiteboard/whiteboard-text';
import { resolveNodeSizing } from '../src/whiteboard/whiteboard-node-sizing';
import type {
  WhiteboardDocument,
  WhiteboardEdge,
  WhiteboardNode,
} from '../src/whiteboard/whiteboard-types';

const node = (id: string, width = 60, height = 32): WhiteboardNode => ({
  id,
  type: 'note',
  visual: 'branch',
  title: id,
  x: 100,
  y: 200,
  width,
  height,
  zIndex: 1,
  tone: 'neutral',
});
const edge = (fromNode: string, toNode: string): WhiteboardEdge => ({
  id: `${fromNode}-${toNode}`,
  fromNode,
  toNode,
  fromSide: 'right',
  toSide: 'left',
  label: '',
  style: 'curved',
  tone: 'neutral',
  mindmap: true,
});
const doc = (
  nodes: WhiteboardNode[],
  edges: WhiteboardEdge[],
): WhiteboardDocument => ({
  version: 1,
  id: 'map',
  title: '研究结构',
  category: '',
  nodes,
  edges,
  strokes: [],
  viewport: { x: 0, y: 0, zoom: 1 },
  updatedAt: 1,
});

describe('content-sized mindmap trees', () => {
  it('protects legacy scaled field columns when a saved manual width is too narrow', () => {
    const result = resolveNodeSizing(
      {
        ...node('legacy-field', 130, 40),
        type: 'field',
        visual: 'box',
        autoSize: false,
        scale: 2.51,
      },
      { title: 40, keys: [24, 500, 80], values: [0, 0, 0] },
    );
    expect(result.keyWidth).toBe(180);
    expect(result.logicalWidth).toBeGreaterThanOrEqual(290);
    expect(result.logicalWidth - result.keyWidth - 56).toBeGreaterThanOrEqual(
      56,
    );
    expect(result.width).toBeGreaterThan(700);
  });
  it('keeps title-only topics compact but gives empty template values usable space', () => {
    const titleOnly = resolveNodeSizing(
      { ...node('field'), type: 'field', visual: 'box' },
      { title: 42, keys: [], values: [] },
    );
    const template = resolveNodeSizing(
      { ...node('field'), type: 'field', visual: 'box' },
      { title: 42, keys: [24, 108, 48, 48], values: [0, 0, 0, 0] },
    );
    expect(titleOnly.width).toBeLessThan(100);
    expect(template.logicalWidth).toBeGreaterThanOrEqual(218);
    expect(
      template.logicalWidth - template.keyWidth - 56,
    ).toBeGreaterThanOrEqual(56);
    const long = resolveNodeSizing(node('long'), {
      title: 2000,
      keys: [],
      values: [],
    });
    expect(long.logicalWidth).toBeLessThanOrEqual(360);
  });
  it('reserves reference icon and timestamp space even after manual narrowing', () => {
    const result = resolveNodeSizing(
      { ...node('ref', 32), type: 'ref', autoSize: false },
      { title: 30, keys: [], values: [], refExtra: 102 },
    );
    expect(result.logicalWidth).toBeGreaterThanOrEqual(118);
  });
  it('sizes memo cards with comfortable default width, auto-wrap cap, and manual width override', () => {
    const emptyMemo = resolveNodeSizing(
      { ...node('memo-1', 178, 44), type: 'memo', visual: 'box' },
      { title: 0, keys: [], values: [], body: 28 },
    );
    expect(emptyMemo.logicalWidth).toBe(176);

    const longMemo = resolveNodeSizing(
      { ...node('memo-2', 178, 44), type: 'memo', visual: 'box' },
      { title: 80, keys: [], values: [], body: 960 },
    );
    expect(longMemo.logicalWidth).toBe(320);

    const narrowMemo = resolveNodeSizing(
      {
        ...node('memo-3', 90, 44),
        type: 'memo',
        visual: 'box',
        autoSize: false,
      },
      { title: 0, keys: [], values: [], body: 220 },
    );
    expect(narrowMemo.logicalWidth).toBe(120);
  });
  it('exports every row of a narrow scaled legacy card inside the SVG bounds', () => {
    const rows = Array.from({ length: 4 }, (_, index) => ({
      id: `legacy-row-${index}`,
      key: `研究字段${index + 1}`,
      value: `第${index + 1}项原始研究证据与推导依据`.repeat(5),
    }));
    const source = doc(
      [
        {
          ...node('legacy-export', 130, 40),
          type: 'field',
          visual: 'box',
          autoSize: false,
          scale: 2.51,
          fields: rows,
        },
      ],
      [],
    );
    const svg = whiteboardToSvg(source);
    const text = svg.replace(/<[^>]*>/g, '').replace(/\s+/g, '');
    for (const row of rows) {
      expect(text).toContain(row.key);
      expect(text).toContain(row.value);
    }
    const viewBox = /viewBox="([^"]+)"/.exec(svg)![1].split(/\s+/).map(Number);
    const baselines = Array.from(
      svg.matchAll(/<(?:text|tspan)\b[^>]*\by="([\d.-]+)"/g),
      (match) => Number(match[1]),
    );
    expect(baselines.length).toBeGreaterThan(4);
    expect(Math.max(...baselines)).toBeLessThan(viewBox[1] + viewBox[3]);
  });
  it('reflows only the resized tree and preserves connector presentation', () => {
    const connector: WhiteboardEdge = {
      ...edge('root-a', 'child-a'),
      style: 'orthogonal',
      arrow: true,
      fromSide: 'bottom',
      toSide: 'top',
      dashed: true,
      label: '计算依赖',
    };
    const source = doc(
      [
        node('root-a', 240),
        node('child-a'),
        { ...node('root-b'), x: 1000, y: 800 },
        { ...node('child-b'), x: 1400, y: 1230 },
        { ...node('free-reference'), x: 800, y: 120 },
      ],
      [
        connector,
        edge('root-b', 'child-b'),
        { ...edge('root-a', 'free-reference'), mindmap: false },
      ],
    );
    const result = layoutMindmapComponents(source, ['root-a', 'child-a']);
    expect(result.nodes[1].x).toBe(100 + 240 + MINDMAP_HORIZONTAL_GAP);
    expect(result.nodes[2]).toBe(source.nodes[2]);
    expect(result.nodes[3]).toBe(source.nodes[3]);
    expect(result.nodes[4]).toBe(source.nodes[4]);
    expect(result.edges).toBe(source.edges);
    expect(result.edges[0]).toEqual(connector);
  });
  it('does not promote or reposition explicit free relations during component reflow', () => {
    const source = doc(
      [node('free-a'), { ...node('free-b'), x: 840, y: 350 }],
      [{ ...edge('free-a', 'free-b'), mindmap: false }],
    );
    expect(layoutMindmapComponents(source, ['free-a', 'free-b'])).toBe(source);
    expect(source.edges[0].mindmap).toBe(false);
  });
  it('promotes the full legacy hierarchy through collapsed descendants while retaining ports', () => {
    const source = doc(
      [node('root'), { ...node('branch'), collapsed: true }, node('leaf')],
      [
        {
          ...edge('root', 'branch'),
          mindmap: undefined,
          fromSide: 'bottom',
          toSide: 'top',
          style: 'orthogonal',
        },
        { ...edge('branch', 'leaf'), mindmap: undefined },
      ],
    );
    const result = layoutMindmap(source, 'root');
    expect([...managedBranchIds(result, ['root'])]).toEqual([
      'root',
      'branch',
      'leaf',
    ]);
    expect(result.edges[0]).toMatchObject({
      fromSide: 'bottom',
      toSide: 'top',
      style: 'orthogonal',
      mindmap: true,
    });
    expect(result.nodes[2]).toBe(source.nodes[2]);
  });
  it('exports complete field and reference labels without character-count truncation', () => {
    const key = '研究前提与适用条件';
    const value = '原始资料中的定义、计算方法和适用范围需要完整保留。'.repeat(
      7,
    );
    const label = '跨学科研究资料与证据追溯路径'.repeat(7);
    const source = doc(
      [
        {
          ...node('field', 420, 600),
          type: 'field',
          visual: 'box',
          title: '结构化证据',
          fields: [{ id: 'field-row', key, value }],
        },
        {
          ...node('ref', 320, 240),
          type: 'ref',
          visual: 'box',
          title: '',
          entityRef: {
            kind: 'doc',
            targetRef: 'notes/research.md',
            label,
          },
        },
      ],
      [],
    );
    const text = whiteboardToSvg(source)
      .replace(/<[^>]*>/g, '')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&amp;/g, '&');
    expect(text).toContain(key);
    expect(text.replace(/\s+/g, '')).toContain(value.replace(/\s+/g, ''));
    expect(text.replace(/\s+/g, '')).toContain(label.replace(/\s+/g, ''));
  });
  it('moves or removes a managed subtree without following free relations', () => {
    const source = doc(
      [
        node('root'),
        { ...node('a'), collapsed: true },
        node('leaf'),
        node('reference'),
      ],
      [
        edge('root', 'a'),
        edge('a', 'leaf'),
        { ...edge('a', 'reference'), mindmap: false },
      ],
    );
    expect([...managedBranchIds(source, ['a'])]).toEqual(['a', 'leaf']);
    expect([...managedBranchIds(source, ['root'])]).toEqual([
      'root',
      'a',
      'leaf',
    ]);
  });
  it('lays out variable-size subtrees without overlap and follows a widened parent', () => {
    const source = doc(
      [
        node('root', 180, 40),
        node('a', 230, 140),
        node('b', 70, 32),
        node('c', 100, 110),
        node('d', 80, 55),
      ],
      [edge('root', 'a'), edge('root', 'b'), edge('a', 'c'), edge('a', 'd')],
    );
    const result = layoutMindmap(source);
    const byId = new Map(result.nodes.map((n) => [n.id, n]));
    expect(byId.get('root')).toMatchObject({ x: 100, y: 200 });
    expect(byId.get('a')!.x).toBe(100 + 180 + MINDMAP_HORIZONTAL_GAP);
    expect(byId.get('c')!.x).toBe(
      100 + 180 + MINDMAP_HORIZONTAL_GAP + 230 + MINDMAP_HORIZONTAL_GAP,
    );
    expect(byId.get('d')!.y - (byId.get('c')!.y + 110)).toBeGreaterThanOrEqual(
      36,
    );
    const bottomA = Math.max(byId.get('a')!.y + 140, byId.get('d')!.y + 55);
    expect(byId.get('b')!.y - bottomA).toBeGreaterThanOrEqual(36);
    expect(layoutMindmap(result)).toEqual(result);
    expect(source.nodes[1].x).toBe(100);
  });
  it('keeps labelled relations and cyclic cross-links out of the parent hierarchy', () => {
    const relation = {
      ...edge('a', 'b'),
      mindmap: undefined,
      label: '参考依据',
      arrow: true,
    };
    const source = doc(
      [node('root'), node('a'), node('b')],
      [edge('root', 'a'), edge('root', 'b'), edge('a', 'root'), relation],
    );
    const forest = mindmapForest(source.nodes, source.edges);
    expect(forest.parent.size).toBe(2);
    expect(forest.treeEdges.has(relation.id)).toBe(false);
    const result = layoutMindmap(source);
    expect(result.edges.at(-1)).toEqual(relation);
    expect(result.nodes.every((n) => Number.isFinite(n.y))).toBe(true);
  });
  it('does not rearrange free whiteboard relations during automatic sizing', () => {
    const source = doc(
      [node('free'), node('map'), node('child')],
      [{ ...edge('free', 'map'), mindmap: undefined }, edge('map', 'child')],
    );
    const result = layoutMindmap(source, undefined, true);
    expect(result.nodes[0]).toEqual(source.nodes[0]);
    expect(result.nodes[1]).toEqual(source.nodes[1]);
    expect(result.nodes[2].x).toBe(100 + 60 + MINDMAP_HORIZONTAL_GAP);
    expect(result.edges[0].mindmap).toBeUndefined();
  });
  it('collapses descendants without losing them, and restores their layout', () => {
    const source = doc(
      [
        node('root'),
        { ...node('a'), collapsed: true },
        node('b'),
        node('leaf'),
      ],
      [edge('root', 'a'), edge('root', 'b'), edge('a', 'leaf')],
    );
    expect([...hiddenMindmapNodes(source.nodes, source.edges)]).toEqual([
      'leaf',
    ]);
    expect(mindmapNeighbor(source, 'a', 'ArrowRight')).toBeUndefined();
    expect(mindmapNeighbor(source, 'a', 'ArrowDown')).toBe('b');
    expect(mindmapNeighbor(source, 'b', 'ArrowLeft')).toBe('root');
    expect(whiteboardToSvg(source)).not.toContain('>leaf</tspan>');
    expect(whiteboardToMindmapMarkdown(source)).toContain('leaf');
    const expanded = layoutMindmap({
      ...source,
      nodes: source.nodes.map((n) => ({ ...n, collapsed: false })),
    });
    expect(hiddenMindmapNodes(expanded.nodes, expanded.edges).size).toBe(0);
    expect(expanded.nodes[3].x).toBeGreaterThan(expanded.nodes[1].x);
  });
  it('handles a deep map without recursive stack overflow', () => {
    const nodes = Array.from({ length: 6000 }, (_, i) => node(String(i)));
    const edges = nodes.slice(1).map((n, i) => edge(String(i), n.id));
    const result = layoutMindmap(doc(nodes, edges));
    expect(result.nodes.at(-1)!.x).toBe(
      100 + 5999 * (60 + MINDMAP_HORIZONTAL_GAP),
    );
  });
  it('persists sizing, fold state and branch semantics in the existing document format', () => {
    const source = doc(
      [{ ...node('root'), autoSize: false, collapsed: true }, node('child')],
      [edge('root', 'child')],
    );
    const parsed = parseWhiteboardDocument({
      summary: {
        id: 'map',
        title: '研究结构',
        category: '',
        filePath: '',
        nodeCount: 2,
        edgeCount: 1,
        strokeCount: 0,
        createdAt: 1,
        updatedAt: 1,
      },
      contentJson: JSON.stringify(source),
    });
    expect(parsed.nodes[0]).toMatchObject({ autoSize: false, collapsed: true });
    expect(parsed.edges[0].mindmap).toBe(true);
  });
  it('wraps CJK and explicit lines without dropping symbols and exports multiline SVG', () => {
    expect(
      wrapWhiteboardText(
        '中文内容\nABCDEF',
        20,
        (text) => Array.from(text).length * 10,
      ),
    ).toEqual(['中文', '内容', 'AB', 'CD', 'EF']);
    const source = doc(
      [{ ...node('root', 200, 80), visual: 'root', title: '研究<&>\n第二行' }],
      [],
    );
    const svg = whiteboardToSvg(source);
    expect(svg).toContain('研究&lt;&amp;&gt;');
    expect(svg).toContain('>第二行</tspan>');
    expect(svg).toContain('rx="5"');
  });
  it('places new child nodes cleanly without disturbing manually-spaced siblings and widens multi-node gaps', () => {
    expect(mindmapSiblingGap(2)).toBe(36);
    expect(mindmapSiblingGap(6)).toBe(42);
    expect(mindmapSiblingGap(12)).toBe(48);

    const root = { ...node('panda', 100, 36), x: 50, y: 300 };
    const child1 = { ...node('c1', 140, 34), x: 300, y: 120 };
    const child2 = { ...node('c2', 140, 34), x: 300, y: 260 };
    const source = doc(
      [root, child1, child2],
      [edge('panda', 'c1'), edge('panda', 'c2')],
    );

    const firstSub = placeNewMindmapChild(source, child1, {
      width: 148,
      height: 34,
    });
    expect(firstSub.x).toBe(300 + 140 + MINDMAP_HORIZONTAL_GAP);
    expect(firstSub.y).toBe(120);
    // Existing manually-spaced nodes remain untouched
    expect(source.nodes[1].y).toBe(120);
    expect(source.nodes[2].y).toBe(260);
  });
  it('selects nodes intersecting a freehand lasso polygon accurately', () => {
    const polygon = [
      { x: 0, y: 0 },
      { x: 200, y: 0 },
      { x: 200, y: 200 },
      { x: 0, y: 200 },
    ];
    expect(pointInPolygon({ x: 100, y: 100 }, polygon)).toBe(true);
    expect(pointInPolygon({ x: 250, y: 100 }, polygon)).toBe(false);
    expect(
      rectIntersectsPolygon({ x: 50, y: 50, width: 60, height: 30 }, polygon),
    ).toBe(true);
    expect(
      rectIntersectsPolygon({ x: 180, y: 180, width: 60, height: 30 }, polygon),
    ).toBe(true);
    expect(
      rectIntersectsPolygon({ x: 240, y: 240, width: 60, height: 30 }, polygon),
    ).toBe(false);
  });
});
