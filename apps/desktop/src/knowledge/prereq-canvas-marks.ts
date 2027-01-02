import type {
  PrereqGalaxyNode,
  PrereqNodeKind,
} from './prerequisite-galaxy-types';

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}
export interface GalaxyMark {
  node: PrereqGalaxyNode;
  x: number;
  y: number;
  r: number;
  color: string;
  focused: boolean;
  related: boolean;
  muted: boolean;
}

export interface LabelTarget extends Rect {
  id: string;
}

const glyphs: Record<PrereqNodeKind, string> = {
  root: 'M0 -6.5a6.5 6.5 0 1 0 6.5 6.5 M0 -2.6a2.6 2.6 0 1 0 .01 5.2 A2.6 2.6 0 0 0 0 -2.6 M5 -7a2 2 0 1 0 .01 4 A2 2 0 0 0 5 -7',
  theory: 'M0 -4Q-3 -6 -7 -5v10Q-3 4 0 6Q3 4 7 5V-5Q3 -6 0 -4v10',
  application: 'M-6 -6h5v5h-5z M2 -6h4v5H2z M-6 2h5v4h-5z M2 2h4v4H2z',
  foundation: 'M0 -5 6 -2 0 1 -6 -2z M-6 2 0 5 6 2',
};
const paths = new Map<PrereqNodeKind, Path2D>();

function drawMark(
  ctx: CanvasRenderingContext2D,
  mark: GalaxyMark,
  paper: string,
  onAccent: string,
) {
  const { x, y, r, node, color, focused, muted } = mark;
  const root = node.kind === 'root';
  ctx.save();
  ctx.translate(x, y);
  ctx.globalAlpha = muted ? 0.37 : 1;
  ctx.strokeStyle = color;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  if (root || focused) {
    ctx.beginPath();
    ctx.arc(0, 0, r + 4, 0, Math.PI * 2);
    ctx.lineWidth = focused ? 2 : 1;
    ctx.stroke();
  }
  ctx.beginPath();
  if (node.kind === 'application' || node.kind === 'foundation') {
    const count = node.kind === 'application' ? 6 : 4;
    const radius = r * (count === 6 ? 1.08 : 1.14);
    for (let i = 0; i < count; i++) {
      const angle = (Math.PI * 2 * i) / count - Math.PI / 2;
      ctx.lineTo(Math.cos(angle) * radius, Math.sin(angle) * radius);
    }
    ctx.closePath();
  } else ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.fillStyle = root ? color : paper;
  ctx.fill();
  if (!root) {
    ctx.save();
    ctx.globalAlpha *= focused ? 0.19 : 0.085;
    ctx.fillStyle = color;
    ctx.fill();
    ctx.restore();
  }
  ctx.lineWidth = focused ? 1.8 : 1.35;
  ctx.stroke();
  if (r >= 9) {
    const scale = Math.min(1.85, r / 14);
    ctx.scale(scale, scale);
    let icon = paths.get(node.kind);
    if (!icon) {
      icon = new Path2D(glyphs[node.kind]);
      paths.set(node.kind, icon);
    }
    ctx.strokeStyle = root ? onAccent : color;
    ctx.lineWidth = Math.max(1.4, 1.35 / scale);
    ctx.stroke(icon);
  } else {
    ctx.fillStyle = root ? onAccent : color;
    ctx.beginPath();
    ctx.arc(0, 0, Math.max(1.4, r * 0.27), 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

// Screen-space labels stay readable while zooming. Only test nearby marks and
// higher priority labels when choosing a free side of each node.
function occupiedAreas() {
  const cells = new Map<string, Rect[]>();
  function visit(rect: Rect, fn: (key: string) => boolean) {
    for (
      let i = Math.floor(rect.x / 96);
      i <= Math.floor((rect.x + rect.w) / 96);
      i++
    )
      for (
        let j = Math.floor(rect.y / 48);
        j <= Math.floor((rect.y + rect.h) / 48);
        j++
      )
        if (fn(i + ',' + j)) return true;
    return false;
  }
  return {
    add(rect: Rect) {
      visit(rect, (key) => {
        const bucket = cells.get(key);
        if (bucket) bucket.push(rect);
        else cells.set(key, [rect]);
        return false;
      });
    },
    intersects(rect: Rect) {
      return visit(
        rect,
        (key) =>
          !!cells
            .get(key)
            ?.some(
              (a) =>
                a.x < rect.x + rect.w &&
                a.y < rect.y + rect.h &&
                a.x + a.w > rect.x &&
                a.y + a.h > rect.y,
            ),
      );
    },
  };
}

const labelWidthCache = new Map<string, number>();

function measureTextCached(
  ctx: CanvasRenderingContext2D,
  text: string,
): number {
  const key = `${ctx.font}\0${text}`;
  const cached = labelWidthCache.get(key);
  if (cached !== undefined) return cached;
  const width = ctx.measureText(text).width;
  if (labelWidthCache.size >= 1536) labelWidthCache.clear();
  labelWidthCache.set(key, width);
  return width;
}

function measureLabel(
  ctx: CanvasRenderingContext2D,
  original: string,
  limit: number,
) {
  const textWidth = measureTextCached(ctx, original);
  if (textWidth <= limit) return { title: original, textWidth };
  const chars = Array.from(original);
  let lo = 0,
    hi = chars.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (measureTextCached(ctx, chars.slice(0, mid).join('') + '…') > limit)
      hi = mid - 1;
    else lo = mid;
  }
  const title = chars.slice(0, lo).join('') + '…';
  return { title, textWidth: measureTextCached(ctx, title) };
}

export function paintGalaxyMarks(
  ctx: CanvasRenderingContext2D,
  marks: GalaxyMark[],
  width: number,
  height: number,
  theme: {
    paper: string;
    ink: string;
    onAccent: string;
    font: string;
    muted: string;
  },
) {
  const taken = occupiedAreas();
  const labels: LabelTarget[] = [];
  const priority = (m: GalaxyMark) =>
    m.focused
      ? 0
      : m.node.kind === 'root'
        ? 1
        : m.related
          ? 2
          : m.muted
            ? 4
            : 3;
  marks.sort((a, b) => priority(a) - priority(b) || b.r - a.r);
  for (let i = marks.length - 1; i >= 0; i--) {
    const m = marks[i]!;
    drawMark(ctx, m, theme.paper, theme.onAccent);
    const d = m.r + 5;
    taken.add({ x: m.x - d, y: m.y - d, w: 2 * d, h: 2 * d });
  }
  ctx.save();
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  for (const m of marks) {
    const { node, r, x, y, focused } = m;
    const root = node.kind === 'root';
    const size = root ? 14 : focused || r >= 12 ? 12 : 11;
    const weight = root || focused ? 650 : 500;
    const font = weight + ' ' + size + 'px ' + theme.font;
    ctx.font = font;
    const suffix = node.boundDocPaths.length
      ? String(node.boundDocPaths.length)
      : '';
    const extra = suffix ? 19 + suffix.length * 6 : 0;
    const limit = Math.max(38, Math.min(155, width - 28 - extra));
    const { title, textWidth } = measureLabel(ctx, node.title, limit);
    const w = Math.ceil(textWidth) + extra + 12;
    const h = size + 9;
    const d = Math.ceil(r * 1.1) + 6;
    const candidates = [
      [x - w / 2, y + d],
      [x - w / 2, y - d - h],
      [x + d, y - h / 2],
      [x - d - w, y - h / 2],
    ] as const;
    const rects = candidates.map(([left, top]) => ({
      x: Math.round(left),
      y: Math.round(top),
      w,
      h,
    }));
    const rect =
      rects.find(
        (t) =>
          t.x >= 0 &&
          t.x + w <= width &&
          t.y >= 0 &&
          t.y + h <= height &&
          !taken.intersects(t),
      ) ??
      (focused
        ? {
            x: Math.max(0, Math.min(width - w, Math.round(x - w / 2))),
            y: Math.max(
              0,
              Math.min(
                height - h,
                Math.round(y + d + h <= height ? y + d : y - d - h),
              ),
            ),
            w,
            h,
          }
        : undefined);
    if (!rect) continue;
    labels.push({ ...rect, id: node.id });
    taken.add(rect);
    const top = rect.y,
      left = rect.x,
      cy = top + h / 2;
    ctx.globalAlpha = m.muted ? 0.62 : 0.95;
    ctx.fillStyle = theme.paper;
    ctx.beginPath();
    ctx.roundRect(left, top, w, h, 4);
    ctx.fill();
    ctx.globalAlpha = m.muted ? 0.52 : 1;
    ctx.fillStyle = theme.ink;
    ctx.fillText(title, left + 6, cy + 0.5);
    if (suffix) {
      const dx = left + textWidth + 13;
      ctx.strokeStyle = theme.muted;
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.roundRect(dx, cy - 5, 7.5, 10, 1.2);
      ctx.moveTo(dx + 2, cy - 1);
      ctx.lineTo(dx + 5.5, cy - 1);
      ctx.moveTo(dx + 2, cy + 1.5);
      ctx.lineTo(dx + 4.5, cy + 1.5);
      ctx.stroke();
      ctx.fillStyle = theme.muted;
      ctx.font = '550 10px ' + theme.font;
      ctx.fillText(suffix, dx + 10, cy + 0.5);
    }
  }
  ctx.restore();
  return labels;
}
