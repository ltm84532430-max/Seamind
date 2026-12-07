import { describe, expect, it } from 'vitest';
import {
  parseWhiteboardBackup,
  extractWhiteboardLinks,
} from '../src/whiteboard/whiteboard-api';
import {
  cloneWhiteboardChildCanvas,
  describeWhiteboardHierarchy,
  readWhiteboardCanvas,
  restoreWhiteboardCanvasNodes,
  whiteboardCanvasTrail,
  writeWhiteboardCanvas,
} from '../src/whiteboard/whiteboard-hierarchy';
import type {
  WhiteboardChildCanvas,
  WhiteboardDocument,
  WhiteboardNode,
} from '../src/whiteboard/whiteboard-types';

const node = (id: string): WhiteboardNode => ({
  id,
  title: id,
  type: 'note',
  x: 0,
  y: 0,
  width: 100,
  height: 40,
  tone: 'sapphire',
  zIndex: 1,
});
const canvas = (
  entry: string,
  ...nodes: WhiteboardNode[]
): WhiteboardChildCanvas => ({
  entryNodeId: entry,
  nodes: [node(entry), ...nodes],
  edges: [],
  strokes: [],
  viewport: { x: 30, y: 40, zoom: 1 },
});
const board = (): WhiteboardDocument => ({
  id: 'board',
  title: '流程',
  category: '白板',
  version: 2,
  updatedAt: 10,
  nodes: [
    {
      ...node('探索'),
      childCanvas: canvas(
        '入口',
        {
          ...node('检查字段'),
          childCanvas: canvas('字段入口', {
            ...node('记录字段'),
            links: [{ kind: 'doc', targetRef: 'schema.md', label: '字段说明' }],
          }),
        },
        node('检查缺失'),
      ),
    },
    node('汇总'),
  ],
  edges: [],
  strokes: [],
  viewport: { x: 150, y: 60, zoom: 1.2 },
});

describe('whiteboard drill-down', () => {
  it('counts every descendant canvas and exposes step nodes in the file tree', () => {
    const description = describeWhiteboardHierarchy(board());
    expect(description).toMatchObject({
      canvasCount: 2,
      nestedNodes: 3,
      maxDepth: 2,
    });
    expect([...description.byOwner]).toEqual([
      ['检查字段', 1],
      ['探索', 2],
    ]);
    expect(description.entries[0].children.map(({ node }) => node.id)).toEqual([
      '检查字段',
      '检查缺失',
    ]);
    expect(description.entries[0].children[0].children[0]).toMatchObject({
      node: { id: '记录字段' },
      path: ['探索', '检查字段'],
      isCanvas: false,
    });
  });

  it('saves the active canvas back at its path and round-trips with the parent viewport', () => {
    const root = board();
    const path = ['探索', '检查字段'];
    const active = readWhiteboardCanvas(root, path);
    active.nodes = [...active.nodes, node('补充说明')];
    active.viewport = { x: 77, y: 42, zoom: 1.5 };
    const restored = parseWhiteboardBackup(
      JSON.stringify(writeWhiteboardCanvas(root, path, active)),
    );
    expect(restored.viewport).toEqual(root.viewport);
    expect(readWhiteboardCanvas(restored, path).viewport).toEqual(
      active.viewport,
    );
    expect(
      readWhiteboardCanvas(restored, path).nodes.map(({ id }) => id),
    ).toContain('补充说明');
    expect(extractWhiteboardLinks(restored)).toContainEqual(
      expect.objectContaining({
        nodeId: '记录字段',
        targetRef: 'schema.md',
      }),
    );
  });

  it('preserves deeper edits when undoing a parent move and clones identities on copy', () => {
    const root = board();
    const path = ['探索'];
    const active = readWhiteboardCanvas(root, path);
    const updated = writeWhiteboardCanvas(root, path, {
      ...active,
      nodes: [...active.nodes, node('新增步骤')],
    });
    const nodes = restoreWhiteboardCanvasNodes(updated.nodes, root.nodes);
    expect(
      whiteboardCanvasTrail({ ...updated, nodes }, path)[0].childCanvas?.nodes
        .length,
    ).toBe(4);
    const copied = cloneWhiteboardChildCanvas(nodes[0].childCanvas!);
    expect(copied.entryNodeId).not.toBe('入口');
    expect(copied.nodes[1].id).not.toBe('检查字段');
    expect(copied.nodes[1].childCanvas?.nodes[1].id).not.toBe('记录字段');
  });

  it('accepts a legacy flat board and rejects cross-canvas endpoints and duplicate identities', () => {
    const root = board();
    expect(
      parseWhiteboardBackup(
        JSON.stringify({ ...root, version: 1, nodes: [node('旧卡片')] }),
      ).version,
    ).toBe(1);
    const child = root.nodes[0].childCanvas!;
    child.edges.push({
      id: 'cross',
      fromNode: '入口',
      fromSide: 'right',
      toNode: '汇总',
      toSide: 'left',
      label: '',
      style: 'straight',
      tone: 'neutral',
    });
    expect(() => parseWhiteboardBackup(JSON.stringify(root))).toThrow();
    child.edges = [];
    child.nodes.push(node('汇总'));
    expect(() => parseWhiteboardBackup(JSON.stringify(root))).toThrow();
  });
});
