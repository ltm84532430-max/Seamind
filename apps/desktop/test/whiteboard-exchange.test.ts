import { describe, expect, it } from 'vitest';
import fixture from './fixtures/whiteboard-exchange.smboard.json';
import { parseWhiteboardBackup } from '../src/whiteboard/whiteboard-api';
import {
  arrangeWhiteboardNodes,
  connectorTarget,
  placeWhiteboardInsert,
  whiteboardSelection,
} from '../src/whiteboard/whiteboard-editing';
import {
  readExcalidraw,
  writeExcalidraw,
} from '../src/whiteboard/whiteboard-excalidraw';
import { whiteboardToSvg } from '../src/whiteboard/whiteboard-export';
import { WHITEBOARD_EXAMPLES } from '../src/whiteboard/whiteboard-examples';
import {
  computeContentBounds,
  rectIntersects,
} from '../src/whiteboard/whiteboard-geometry';

const scene = () => parseWhiteboardBackup(JSON.stringify(fixture));

describe('whiteboard scene editing and exchange', () => {
  it('ships editable examples with valid geometry and attached connectors', () => {
    for (const { title, scene: example } of WHITEBOARD_EXAMPLES) {
      const restored = parseWhiteboardBackup(JSON.stringify(example));
      expect(restored.title).toBe(title);
      expect(restored.nodes.some((node) => node.type === 'shape')).toBe(true);
      expect(restored.edges.length).toBeGreaterThan(0);
      expect(whiteboardToSvg(restored)).toContain('<svg');
    }
  });

  it('finds room for examples without covering existing content', () => {
    const board = scene();
    const sample = { width: 350, height: 130 };
    const openView = placeWhiteboardInsert(
      board,
      { x: 0, y: 0, width: 900, height: 550 },
      sample,
    );
    expect(openView.needsFocus).toBe(false);
    expect(
      board.nodes.some((node) =>
        rectIntersects(node, { ...openView, ...sample }),
      ),
    ).toBe(false);
    const narrowView = placeWhiteboardInsert(
      board,
      { x: 0, y: 0, width: 200, height: 160 },
      sample,
    );
    const existing = computeContentBounds(board.nodes, board.strokes)!;
    expect(narrowView.needsFocus).toBe(true);
    expect(narrowView.x).toBeGreaterThan(existing.x + existing.width);
  });

  it('validates native backups without dropping empty memo titles or frame members', () => {
    expect(scene().nodes.find((node) => node.id === 'memo')).toMatchObject({
      title: '',
      markdown: '无标题备注',
    });
    expect(scene().nodes[0].memberIds).toEqual(['chart', 'text', 'image']);
    expect(() =>
      parseWhiteboardBackup(
        JSON.stringify({
          ...fixture,
          nodes: [{ ...fixture.nodes[0], memberIds: ['missing'] }],
          edges: [],
        }),
      ),
    ).toThrow('格式');
  });

  it('aligns unlocked items and keeps the original connector bindings', () => {
    const board = scene();
    const patched = arrangeWhiteboardNodes(
      board.nodes,
      ['chart', 'text', 'image'],
      'left',
    );
    expect(patched.find((node) => node.id === 'chart')?.x).toBe(12);
    expect(patched.find((node) => node.id === 'text')?.x).toBe(12);
    expect(patched.find((node) => node.id === 'image')?.x).toBe(24);
    expect(
      connectorTarget(
        { ...board, nodes: patched },
        'chart',
        { x: 24, y: 42 },
        new Set(),
      )?.node.id,
    ).toBe('text');
    expect(board.edges[0]).toMatchObject({ fromNode: 'chart', toNode: 'text' });
  });

  it('copies frame members and only the edges internal to the selection', () => {
    const board = scene();
    expect(whiteboardSelection(board, ['chart']).edges).toEqual([]);
    const selection = whiteboardSelection(board, ['frame']);
    expect(selection.nodes.map((node) => node.id)).toEqual([
      'frame',
      'chart',
      'text',
      'image',
    ]);
    expect(selection.edges.map((edge) => edge.id)).toEqual(['connection']);
  });

  it('round-trips drawing elements, images, frames and arrows with editable bindings', () => {
    const board = scene();
    const exported = writeExcalidraw(board);
    expect(exported.notices).toEqual(
      expect.arrayContaining([
        expect.stringContaining('字段卡'),
        expect.stringContaining('折线路由'),
      ]),
    );
    const restored = readExcalidraw(
      JSON.parse(exported.json),
      '导入的场景',
    ).scene;
    expect(restored.nodes.find((node) => node.id === 'chart')).toMatchObject({
      type: 'shape',
      shape: 'diamond',
      title: '分支判断',
    });
    expect(restored.nodes.find((node) => node.id === 'image')?.imageData).toBe(
      board.nodes[3].imageData,
    );
    expect(
      restored.nodes.find((node) => node.id === 'frame')?.memberIds,
    ).toEqual(['chart', 'text', 'image']);
    expect(restored.edges).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          fromNode: 'chart',
          fromSide: 'right',
          toNode: 'text',
          toSide: 'left',
          arrow: true,
          label: '通过',
          bends: [{ x: 180, y: 100 }],
        }),
      ]),
    );
    expect(restored.strokes[0].points.map(({ x, y }) => ({ x, y }))).toEqual(
      board.strokes[0].points,
    );
    const svg = whiteboardToSvg(board);
    expect(svg).toContain('<image ');
    expect(svg).toContain('L 180.0 100.0');
    expect(svg).toContain('无标题备注');
  });
});
