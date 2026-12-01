import { describe, expect, it } from 'vitest';
import { WhiteboardSaveQueue } from '../src/whiteboard/whiteboard-save-queue';
import { parseWhiteboardDocument } from '../src/whiteboard/whiteboard-api';
import {
  computeEdgePath,
  simplifyPoints,
  strokeHitTest,
  minimapPointToWorld,
} from '../src/whiteboard/whiteboard-geometry';
import type { WhiteboardRecord } from '../src/whiteboard/whiteboard-types';

describe('whiteboard persistence and geometry reliability', () => {
  it('keeps every orthogonal connector tangent aligned with its source and target ports', () => {
    const normals = {
      top: { x: 0, y: -1 },
      right: { x: 1, y: 0 },
      bottom: { x: 0, y: 1 },
      left: { x: -1, y: 0 },
    };
    const sides = ['top', 'right', 'bottom', 'left'] as const;
    for (const fromSide of sides)
      for (const toSide of sides) {
        const result = computeEdgePath(
          { x: 100, y: 100 },
          fromSide,
          { x: 250, y: 180 },
          toSide,
          'orthogonal',
        );
        const points = Array.from(
          result.d.matchAll(/[ML] (-?[\d.]+) (-?[\d.]+)/g),
          (match) => ({ x: Number(match[1]), y: Number(match[2]) }),
        );
        const first = points[0],
          next = points[1],
          last = points.at(-1)!,
          previous = points.at(-2)!;
        expect(
          (next.x - first.x) * normals[fromSide].x +
            (next.y - first.y) * normals[fromSide].y,
        ).toBeGreaterThan(0);
        expect(
          (last.x - previous.x) * normals[toSide].x +
            (last.y - previous.y) * normals[toSide].y,
        ).toBeLessThan(0);
      }
  });
  it('maps minimap clicks through SVG letterboxing instead of stretching coordinates', () => {
    const bounds = { x: -100, y: 20, width: 1000, height: 100 };
    expect(
      minimapPointToWorld(
        { x: 100, y: 50 },
        { width: 200, height: 100 },
        bounds,
      ),
    ).toEqual({ x: 400, y: 70 });
    expect(
      minimapPointToWorld(
        { x: 100, y: 0 },
        { width: 200, height: 100 },
        bounds,
      ),
    ).toEqual({ x: 400, y: 20 });
  });
  it('serializes a queued save behind an in-flight write', async () => {
    const queue = new WhiteboardSaveQueue();
    const order: string[] = [];
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const first = queue.run(async () => {
      order.push('first');
      await gate;
      order.push('ack');
    });
    const second = queue.run(async () => {
      order.push('latest');
    });
    await Promise.resolve();
    expect(order).toEqual(['first']);
    release();
    await Promise.all([first, second]);
    expect(order).toEqual(['first', 'ack', 'latest']);
  });

  it('allows retry after a failed write', async () => {
    const queue = new WhiteboardSaveQueue();
    await expect(
      queue.run(async () => {
        throw new Error('disk full');
      }),
    ).rejects.toThrow('disk full');
    await expect(queue.run(async () => 'saved')).resolves.toBe('saved');
  });

  const summary = {
    id: 'board',
    title: 'Research',
    category: 'Notes',
    filePath: 'board.json',
    nodeCount: 0,
    edgeCount: 0,
    strokeCount: 0,
    createdAt: 1,
    updatedAt: 2,
  };
  const record = (content: unknown): WhiteboardRecord => ({
    summary,
    contentJson: JSON.stringify(content),
  });
  const scene = {
    version: 1,
    nodes: [],
    edges: [],
    strokes: [],
    viewport: { x: 0, y: 0, zoom: 1 },
  };

  it('refuses corrupt documents instead of replacing them with an empty board', () => {
    expect(() =>
      parseWhiteboardDocument({ ...record(scene), contentJson: '{broken' }),
    ).toThrow();
    expect(() => parseWhiteboardDocument(record(null))).toThrow();
    expect(() => parseWhiteboardDocument(record({}))).toThrow();
    expect(() =>
      parseWhiteboardDocument(
        record({ ...scene, nodes: [{ id: 'bad', width: -10 }] }),
      ),
    ).toThrow();
    expect(() =>
      parseWhiteboardDocument(
        record({
          ...scene,
          edges: [{ id: 'edge', fromNode: 'gone', toNode: 'gone' }],
        }),
      ),
    ).toThrow();
  });

  it('clamps the camera to the same limits used by interactive zoom', () => {
    expect(
      parseWhiteboardDocument(
        record({ ...scene, viewport: { x: 10, y: 20, zoom: 100 } }),
      ).viewport.zoom,
    ).toBe(2.5);
    expect(
      parseWhiteboardDocument(
        record({ ...scene, viewport: { x: 10, y: 20, zoom: 0.01 } }),
      ).viewport.zoom,
    ).toBe(0.25);
  });

  it('erases the middle of sparse stroke segments, with a bounded radius', () => {
    const stroke = {
      id: 's',
      tool: 'pen' as const,
      color: '#000',
      width: 2,
      opacity: 1,
      points: [
        { x: 0, y: 0 },
        { x: 1000, y: 0 },
      ],
    };
    expect(strokeHitTest(stroke, { x: 500, y: 4 }, 5)).toBe(true);
    expect(strokeHitTest(stroke, { x: 500, y: 9 }, 5)).toBe(false);
  });

  it('retains turnbacks and handles long freehand input without recursive slicing', () => {
    expect(
      simplifyPoints(
        [
          { x: 0, y: 0 },
          { x: 100, y: 0 },
          { x: 10, y: 0 },
        ],
        1,
      ),
    ).toHaveLength(3);
    const points = Array.from({ length: 20000 }, (_, i) => ({
      x: i,
      y: Math.sin(i / 500),
    }));
    const result = simplifyPoints(points, 2);
    expect(result[0]).toBe(points[0]);
    expect(result.at(-1)).toBe(points.at(-1));
    expect(result.length).toBeLessThan(points.length);
  });

  it('routes mixed-side orthogonal edges with the correct final tangent', () => {
    const edge = computeEdgePath(
      { x: 0, y: 0 },
      'right',
      { x: 100, y: 100 },
      'top',
      'orthogonal',
    );
    expect(edge.d).toBe('M 0.0 0.0 L 100.0 0.0 L 100.0 100.0');
    expect(edge.endAngleDeg).toBe(90);
  });
});
