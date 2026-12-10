import type { WhiteboardNode } from './whiteboard-types';

export interface NodeTextMetrics {
  title: number;
  keys: readonly number[];
  values: readonly number[];
  body?: number;
  refExtra?: number;
}

/**
 * Integer CSS pixels shared with whiteboard-workspace.css and the SVG export.
 * Root pad 16+16, topic pad 14+14, field pad 12+12, memo pad 14+12 (3px accent + 11px + 12px).
 * Field row chrome is that 24 plus two 4px gaps, an 8px colon, and a 16px delete gutter.
 */
export const NODE_LAYOUT = {
  rootPadX: 32,
  notePadX: 28,
  fieldPadX: 24,
  memoPadX: 26,
  fieldRowChrome: 56,
  valueMin: 56,
} as const;

/** All widths are logical CSS pixels, before node scale and canvas zoom. */
export function resolveNodeSizing(
  node: WhiteboardNode,
  metrics: NodeTextMetrics,
) {
  const scale =
    node.type === 'group' || node.type === 'web'
      ? 1
      : Math.max(0.45, Math.min(3, node.scale ?? 1));
  const visual =
    node.visual ??
    (node.type === 'field' || node.type === 'memo' || node.type === 'web'
      ? 'box'
      : 'branch');
  const framed =
    node.type !== 'group' && (visual === 'box' || visual === 'branch');
  const borderX = framed ? 2 : 0;
  const borderY = framed ? 2 : 0;
  const keyWidth = Math.min(180, Math.max(12, ...metrics.keys));
  const hasRows = node.type === 'field' && metrics.keys.length > 0;
  const padding =
    visual === 'root'
      ? NODE_LAYOUT.rootPadX
      : node.type === 'field'
        ? NODE_LAYOUT.fieldPadX
        : node.type === 'memo'
          ? NODE_LAYOUT.memoPadX
          : node.type === 'ref'
            ? (metrics.refExtra ?? 46)
            : NODE_LAYOUT.notePadX;
  const isVideoRef = node.type === 'ref' && node.entityRef?.kind === 'video';
  const minimum = hasRows
    ? keyWidth + NODE_LAYOUT.valueMin + NODE_LAYOUT.fieldRowChrome
    : isVideoRef
      ? 148
      : node.type === 'ref'
        ? padding + 16
        : node.type === 'memo'
          ? 120
          : 32;
  const natural = isVideoRef
    ? 248
    : node.type === 'memo'
      ? Math.max(176, Math.max(metrics.title, metrics.body ?? 0) + padding + 2)
      : Math.max(
          metrics.title + padding + 2,
          hasRows
            ? keyWidth +
                Math.max(NODE_LAYOUT.valueMin, ...metrics.values) +
                NODE_LAYOUT.fieldRowChrome
            : 0,
        );
  const maximum = isVideoRef
    ? 560
    : node.type === 'field'
      ? 440
      : node.type === 'memo'
        ? 320
        : 360;
  const logicalWidth =
    node.autoSize === false
      ? Math.max(minimum, (node.width - borderX) / scale)
      : Math.max(minimum, Math.min(maximum, natural));
  return {
    scale,
    logicalWidth,
    keyWidth,
    minimumWidth: Math.ceil(minimum * scale) + borderX,
    width: Math.ceil(logicalWidth * scale) + borderX,
    borderY,
  };
}
