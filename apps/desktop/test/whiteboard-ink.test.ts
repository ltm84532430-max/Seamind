import { describe, expect, it } from 'vitest';
import {
  buildSnappedLinePoints,
  computeStrokesBounds,
  eraseStrokePartially,
  recognizeSnappedShape,
  scaleStrokes,
  stabilizeStrokePoint,
  strokeIntersectsPolygon,
  strokeIntersectsRect,
  strokeToOutlinePath,
  translateStrokes,
} from '../src/whiteboard/whiteboard-ink';
import { parseWhiteboardDocument } from '../src/whiteboard/whiteboard-api';
import type { WhiteboardStroke } from '../src/whiteboard/whiteboard-types';

describe('whiteboard ink engine', () => {
  it('smooths hand jitter with adaptive stabilizer and simulates velocity pressure', () => {
    const p0 = stabilizeStrokePoint(null, 0, 0, 0.5, false, 0, true);
    expect(p0.x).toBe(0);
    expect(p0.y).toBe(0);

    // Slow movement -> smoothed position, thicker pressure
    const slow = stabilizeStrokePoint(p0, 6, 2, 0.5, false, 40, true);
    expect(slow.x).toBeGreaterThan(0);
    expect(slow.x).toBeLessThan(6);
    expect(slow.pressure).toBeGreaterThan(0.65);

    // Fast sweep -> thinner pressure
    const fast = stabilizeStrokePoint(slow, 90, 2, 0.5, false, 56, true);
    expect(fast.pressure).toBeLessThan(slow.pressure);

    // Real stylus pressure is honored directly
    const stylus = stabilizeStrokePoint(p0, 12, 4, 0.92, true, 20, false);
    expect(stylus.x).toBe(12);
    expect(stylus.pressure).toBeGreaterThan(0.7);
  });

  it('builds a closed variable-width outline polygon path for fountain strokes', () => {
    const path = strokeToOutlinePath(
      [
        { x: 0, y: 0, pressure: 0.4 },
        { x: 20, y: 5, pressure: 0.85 },
        { x: 45, y: 12, pressure: 0.7 },
        { x: 70, y: 14, pressure: 0.3 },
      ],
      3.2,
    );
    expect(path.startsWith('M ')).toBe(true);
    expect(path.endsWith(' Z')).toBe(true);
    expect(path).toContain('Q ');

    // Single-dot tap produces a valid closed circle path
    const dot = strokeToOutlinePath([{ x: 10, y: 20, pressure: 0.6 }], 3);
    expect(dot).toContain('A ');
    expect(dot.endsWith(' Z')).toBe(true);
  });

  it('locks near-axis lines cleanly with buildSnappedLinePoints', () => {
    const snapped = buildSnappedLinePoints(
      { x: 10, y: 10, pressure: 0.5 },
      { x: 110, y: 15, pressure: 0.5 },
      true,
    );
    expect(snapped).toHaveLength(2);
    expect(snapped[0].x).toBe(10);
    expect(snapped[1].y).toBeCloseTo(10, 3);
  });

  it('recognizes straight line, rectangle, and ellipse on hold-to-snap', () => {
    // 1) Slightly wobbly horizontal line
    const linePts = Array.from({ length: 12 }, (_, i) => ({
      x: i * 14,
      y: Math.sin(i) * 2.2,
      pressure: 0.6,
    }));
    const lineSnap = recognizeSnappedShape(linePts);
    expect(lineSnap?.kind).toBe('line');
    expect(lineSnap?.points).toHaveLength(2);

    // 2) Closed rectangle
    const rectPts: { x: number; y: number; pressure: number }[] = [];
    for (let i = 0; i <= 10; i += 1)
      rectPts.push({ x: i * 10, y: 0, pressure: 0.6 });
    for (let i = 1; i <= 8; i += 1)
      rectPts.push({ x: 100, y: i * 10, pressure: 0.6 });
    for (let i = 9; i >= 0; i -= 1)
      rectPts.push({ x: i * 10, y: 80, pressure: 0.6 });
    for (let i = 7; i >= 0; i -= 1)
      rectPts.push({ x: 0, y: i * 10, pressure: 0.6 });
    const rectSnap = recognizeSnappedShape(rectPts);
    expect(rectSnap?.kind).toBe('rectangle');
    expect(rectSnap?.points).toHaveLength(5);

    // 3) Closed ellipse
    const circlePts = Array.from({ length: 36 }, (_, i) => {
      const t = (i / 35) * Math.PI * 2;
      return {
        x: 50 + Math.cos(t) * 40,
        y: 50 + Math.sin(t) * 32,
        pressure: 0.6,
      };
    });
    const ellipseSnap = recognizeSnappedShape(circlePts);
    expect(ellipseSnap?.kind).toBe('ellipse');
    expect(ellipseSnap?.points.length).toBeGreaterThan(20);
  });

  it('splits a stroke into two segments with partial eraser', () => {
    const stroke: WhiteboardStroke = {
      id: 's1',
      tool: 'pen',
      nib: 'fountain',
      color: '#1e293b',
      width: 3,
      opacity: 1,
      points: Array.from({ length: 21 }, (_, i) => ({
        x: i * 10,
        y: 0,
        pressure: 0.6,
      })),
    };
    let nextId = 1;
    const res = eraseStrokePartially(stroke, { x: 100, y: 0 }, 16, () => {
      nextId += 1;
      return `s${nextId}`;
    });
    expect(res.changed).toBe(true);
    expect(res.replacements).toHaveLength(2);
    expect(res.replacements[0].id).toBe('s1');
    expect(res.replacements[1].id).toBe('s2');
    expect(res.replacements[0].points.every((p) => p.x < 85)).toBe(true);
    expect(res.replacements[1].points.every((p) => p.x > 115)).toBe(true);
  });

  it('supports lasso/marquee stroke hit-testing, bounds, translation, and scaling', () => {
    const strokes: WhiteboardStroke[] = [
      {
        id: 'a',
        tool: 'pen',
        color: '#1e293b',
        width: 3,
        opacity: 1,
        points: [
          { x: 10, y: 10, pressure: 0.6 },
          { x: 50, y: 30, pressure: 0.6 },
        ],
      },
      {
        id: 'b',
        tool: 'pen',
        color: '#2563eb',
        width: 3,
        opacity: 1,
        points: [
          { x: 200, y: 200, pressure: 0.6 },
          { x: 240, y: 220, pressure: 0.6 },
        ],
      },
    ];

    const poly = [
      { x: 0, y: 0 },
      { x: 80, y: 0 },
      { x: 80, y: 60 },
      { x: 0, y: 60 },
    ];
    expect(strokeIntersectsPolygon(strokes[0], poly)).toBe(true);
    expect(strokeIntersectsPolygon(strokes[1], poly)).toBe(false);
    expect(
      strokeIntersectsRect(strokes[0], { x: 0, y: 0, width: 60, height: 40 }),
    ).toBe(true);

    const bounds = computeStrokesBounds([strokes[0]]);
    expect(bounds).not.toBeNull();
    expect(bounds!.width).toBeGreaterThanOrEqual(40);

    const moved = translateStrokes(strokes, new Set(['a']), 25, -10);
    expect(moved[0].points[0]).toMatchObject({ x: 35, y: 0 });
    expect(moved[1].points[0]).toMatchObject({ x: 200, y: 200 });

    const scaled = scaleStrokes(
      strokes,
      new Set(['a']),
      { x: 10, y: 10 },
      2,
      2,
    );
    expect(scaled[0].points[1]).toMatchObject({ x: 90, y: 50 });
    expect(scaled[0].width).toBeCloseTo(6, 3);
    expect(scaled[1].width).toBe(3);
  });

  it('persists paperPattern and stroke nib through document parsing', () => {
    const parsed = parseWhiteboardDocument({
      summary: {
        id: 'board-1',
        title: '手稿测试',
        category: '默认白板',
        updatedAt: 1000,
        nodeCount: 0,
        edgeCount: 0,
      },
      contentJson: JSON.stringify({
        version: 2,
        paperPattern: 'ruled',
        viewport: { x: 0, y: 0, zoom: 1 },
        nodes: [],
        edges: [],
        strokes: [
          {
            id: 'st-1',
            tool: 'pen',
            nib: 'fountain',
            color: '#1e293b',
            width: 3,
            opacity: 1,
            points: [
              { x: 0, y: 0, pressure: 0.6 },
              { x: 20, y: 10, pressure: 0.8 },
            ],
          },
        ],
      }),
    });
    expect(parsed.paperPattern).toBe('ruled');
    expect(parsed.strokes[0].nib).toBe('fountain');

    const legacy = parseWhiteboardDocument({
      summary: {
        id: 'board-legacy',
        title: '旧白板',
        category: '默认白板',
        updatedAt: 1000,
        nodeCount: 0,
        edgeCount: 0,
      },
      contentJson: JSON.stringify({
        version: 1,
        viewport: { x: 0, y: 0, zoom: 1 },
        nodes: [],
        edges: [],
        strokes: [],
      }),
    });
    expect(legacy.paperPattern).toBeUndefined();
  });
});
