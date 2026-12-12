import type { Markmap } from 'markmap-view';
import type { NodeSpacing } from '../app/app-storage';

/** Frame a new document after the rendered labels have been measured. */
export function openMindmapViewport(
  map: Markmap,
  svg: SVGSVGElement,
  topInset = 0,
) {
  const root = map.state?.data;
  if (!root || !map.state?.rect) return;
  const { x1, y1, x2, y2 } = map.state.rect;
  const { fitRatio = 0.9, maxInitialScale = 2 } = map.options;
  const width = svg.clientWidth;
  const height = svg.clientHeight - topInset;
  if (width <= 0 || height <= 0 || x2 <= x1 || y2 <= y1) return;
  const fit = Math.min(
    maxInitialScale,
    (width * fitRatio) / (x2 - x1),
    (height * fitRatio) / (y2 - y1),
  );
  const label =
    svg.querySelector(
      ".markmap-node[data-depth='3'] foreignObject > div > div",
    ) ?? svg.querySelector('.markmap-node foreignObject > div > div');
  const font = label ? parseFloat(getComputedStyle(label).fontSize) : 14;
  const minimum = 13 / (font || 14);
  if (fit >= minimum) {
    map.setTransform(
      fit,
      width / 2 - (fit * (x1 + x2)) / 2,
      topInset + height / 2 - (fit * (y1 + y2)) / 2,
    );
    return;
  }
  const { x, y, width: rw, height: rh } = root.state.rect;
  const rootY =
    map.options.direction === 'down' ? Math.min(54, height / 4) : height / 2;
  map.setTransform(
    minimum,
    width / 2 - minimum * (x + rw / 2),
    topInset + rootY - minimum * (y + rh / 2),
  );
}

/** Keep the same map coordinate in the center when resizing a split pane. */
export function observeMindmapViewport(map: Markmap, svg: SVGSVGElement) {
  let width = svg.clientWidth;
  let height = svg.clientHeight;
  const observer = new ResizeObserver(() => {
    const w = svg.clientWidth;
    const h = svg.clientHeight;
    if (!w || !h || (width === w && height === h)) return;
    if (width && height && map.state?.data) {
      const { k, x, y } = map.getTransform();
      // Downward layouts are pinned to the top edge.
      const dy = map.options.direction === 'down' ? 0 : (h - height) / 2;
      map.setTransform(k, x + (w - width) / 2, y + dy);
    }
    width = w;
    height = h;
  });
  observer.observe(svg);
  return () => observer.disconnect();
}

// Keep at most one pending layout while the pointer is moving. Markmap's
// view anchor pins the selected node across each reflow.
const pending = new WeakMap<Markmap, NodeSpacing>();
export async function previewMindmapSpacing(
  map: Markmap,
  spacing: NodeSpacing,
) {
  const running = pending.has(map);
  pending.set(map, spacing);
  if (running) return;
  const duration = map.options.duration;
  try {
    let target: NodeSpacing;
    do {
      target = pending.get(map)!;
      if (
        target.horizontal !== map.options.spacingHorizontal ||
        target.vertical !== map.options.spacingVertical
      ) {
        await map.setData(undefined, {
          duration: 0,
          spacingHorizontal: target.horizontal,
          spacingVertical: target.vertical,
        });
      }
    } while (pending.get(map) !== target && map.svg.node()?.isConnected);
  } finally {
    pending.delete(map);
    map.setOptions({ duration });
  }
}
