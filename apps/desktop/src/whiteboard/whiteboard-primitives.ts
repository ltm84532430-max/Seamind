import type { WhiteboardShape } from './whiteboard-types';

export const WHITEBOARD_SHAPES: Record<WhiteboardShape, string> = {
  rectangle: '矩形',
  diamond: '菱形',
  ellipse: '椭圆',
  line: '线段',
};

export function isWhiteboardShape(value: unknown): value is WhiteboardShape {
  return typeof value === 'string' && Object.hasOwn(WHITEBOARD_SHAPES, value);
}

export function shapeOutline(
  shape: WhiteboardShape,
  width: number,
  height: number,
  reverseLine = false,
): string {
  const halfWidth = width / 2;
  const halfHeight = height / 2;
  switch (shape) {
    case 'ellipse':
      return `M 0 ${halfHeight} A ${halfWidth} ${halfHeight} 0 1 1 ${width} ${halfHeight} A ${halfWidth} ${halfHeight} 0 1 1 0 ${halfHeight} Z`;
    case 'diamond':
      return `M ${halfWidth} 0 L ${width} ${halfHeight} L ${halfWidth} ${height} L 0 ${halfHeight} Z`;
    case 'line':
      return reverseLine
        ? `M 0 ${height} L ${width} 0`
        : `M 0 0 L ${width} ${height}`;
    case 'rectangle':
      return `M 0 0 H ${width} V ${height} H 0 Z`;
  }
}

export const WHITEBOARD_IMAGE_LIMIT = 8 * 1024 * 1024;
const IMAGE_DATA_PREFIX = /^data:image\/(?:png|jpeg|webp);base64,/;

export function validWhiteboardImage(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length <= 4 * Math.ceil(WHITEBOARD_IMAGE_LIMIT / 3) + 32 &&
    IMAGE_DATA_PREFIX.test(value) &&
    /^[a-z\d+/]+=*$/i.test(value.slice(value.indexOf(',') + 1))
  );
}
