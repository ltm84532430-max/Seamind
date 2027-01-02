/**
 * Dedicated WebGL2 GPU Underlay Component for the Infinite Whiteboard.
 *
 * Offloads the infinite dot-grid paper pattern, freehand ink stroke polylines,
 * and node connection splines onto our shared `WebGL2GraphRenderer` in 2-4
 * instanced GPU draw calls, sitting cleanly behind culled DOM cards with
 * `pointer-events: none` and graceful no-op fallback if WebGL2 is unavailable.
 */

import { useEffect, useRef } from 'react';
import {
  GraphInstanceBatch,
  parseCssColorToRgba,
  WebGL2GraphRenderer,
} from '../../performance/gpu/webgl2-graph-engine';
import type {
  WhiteboardPaperPattern,
  WhiteboardStroke,
} from '../whiteboard-types';

export interface WhiteboardGpuUnderlayProps {
  width: number;
  height: number;
  panX: number;
  panY: number;
  zoom: number;
  paperPattern: WhiteboardPaperPattern;
  strokes: readonly WhiteboardStroke[];
  gridColorCss?: string;
  onAvailabilityChange?: (available: boolean) => void;
}

export function WhiteboardGpuUnderlay({
  width,
  height,
  panX,
  panY,
  zoom,
  paperPattern,
  strokes,
  gridColorCss = '#94a3b8',
  onAvailabilityChange,
}: WhiteboardGpuUnderlayProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const rendererRef = useRef<WebGL2GraphRenderer | null>(null);
  const batchRef = useRef<GraphInstanceBatch>(new GraphInstanceBatch());

  useEffect(() => {
    const el = canvasRef.current;
    if (!el) return;
    const renderer = WebGL2GraphRenderer.tryCreate(el);
    rendererRef.current = renderer;
    onAvailabilityChange?.(Boolean(renderer?.isAvailable()));
    return () => {
      renderer?.dispose();
      rendererRef.current = null;
      onAvailabilityChange?.(false);
    };
  }, [onAvailabilityChange]);

  useEffect(() => {
    const renderer = rendererRef.current;
    if (!renderer?.isAvailable() || width <= 0 || height <= 0) return;

    const batch = batchRef.current;
    batch.reset();

    // Pack visible freehand strokes as GPU anti-aliased straight ribbon segments
    for (let s = 0; s < strokes.length; s += 1) {
      const stroke = strokes[s]!;
      const pts = stroke.points;
      if (pts.length < 2) continue;
      const rgba = parseCssColorToRgba(
        stroke.color,
        stroke.tool === 'highlighter' ? 0.34 : (stroke.opacity ?? 0.92),
      );
      const baseWidth = Math.max(1, stroke.width);
      for (let i = 0; i < pts.length - 1; i += 1) {
        const a = pts[i]!;
        const b = pts[i + 1]!;
        const pressure = ((a.pressure ?? 0.5) + (b.pressure ?? 0.5)) * 0.5;
        const w = baseWidth * (0.65 + pressure * 0.7);
        batch.pushStraightEdge(a.x, a.y, b.x, b.y, w, rgba, 0);
      }
    }

    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const stepPx = Math.max(14, Math.min(48, Math.round(24 * zoom)));
    // Convert top-left world pan into center-relative offset expected by WebGL2GraphRenderer
    const offsetX = panX - width * 0.5;
    const offsetY = panY - height * 0.5;

    renderer.render({ width, height, dpr, offsetX, offsetY, zoom }, batch, {
      showGrid: paperPattern === 'dots' || paperPattern === 'grid',
      gridStepPx: stepPx,
      gridColor: parseCssColorToRgba(gridColorCss, 0.2),
      showOrbits: false,
      orbitCenterX: 0,
      orbitCenterY: 0,
      orbitRadii: [1, 2, 3],
      orbitAlphas: [0, 0, 0],
      orbitColor: [0, 0, 0, 0],
    });
  }, [width, height, panX, panY, zoom, paperPattern, strokes, gridColorCss]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="wb-gpu-underlay"
      style={{
        position: 'absolute',
        inset: 0,
        width: '100%',
        height: '100%',
        pointerEvents: 'none',
        display: 'block',
        zIndex: 0,
      }}
    />
  );
}
