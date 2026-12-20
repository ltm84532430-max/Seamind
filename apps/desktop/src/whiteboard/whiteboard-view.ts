import { computeContentBounds, rectIntersects } from './whiteboard-geometry';
import { hiddenMindmapNodes } from './whiteboard-mindmap';
import type {
  WhiteboardDocument,
  WhiteboardViewport,
} from './whiteboard-types';

type Size = { width: number; height: number };
interface View extends Size {
  viewport: WhiteboardViewport;
  fitted: boolean;
}

const keyFor = (id: string) => 'seamind.whiteboard.views:v1:' + id;
export function clampZoom(z: number) {
  return Math.max(0.25, Math.min(2.5, z));
}

function visibleNodes(scene: WhiteboardDocument) {
  const hidden = hiddenMindmapNodes(scene.nodes, scene.edges);
  return scene.nodes.filter((node) => !hidden.has(node.id));
}

export function fitWhiteboard(
  scene: WhiteboardDocument,
  size: Size,
  ids?: readonly string[],
) {
  const nodes = visibleNodes(scene);
  const selected = ids ? new Set(ids) : null;
  const bounds = computeContentBounds(
    selected ? nodes.filter((node) => selected.has(node.id)) : nodes,
    selected ? [] : scene.strokes,
  );
  if (!bounds) return { x: 0, y: 0, zoom: 1 };
  const pad = Math.min(72, Math.min(size.width, size.height) * 0.15);
  const zoom = clampZoom(
    Math.min(
      1.15,
      (size.width - pad * 2) / Math.max(1, bounds.width),
      (size.height - pad * 2) / Math.max(1, bounds.height),
    ),
  );
  return {
    zoom,
    x: size.width / 2 - (bounds.x + bounds.width / 2) * zoom,
    y: size.height / 2 - (bounds.y + bounds.height / 2) * zoom,
  };
}

function usable(scene: WhiteboardDocument, vp: WhiteboardViewport, size: Size) {
  if (
    !Number.isFinite(vp.x) ||
    !Number.isFinite(vp.y) ||
    !Number.isFinite(vp.zoom) ||
    vp.zoom !== clampZoom(vp.zoom)
  )
    return false;
  if (!scene.nodes.length && !scene.strokes.length) return true;
  const view = {
    x: -vp.x / vp.zoom,
    y: -vp.y / vp.zoom,
    width: size.width / vp.zoom,
    height: size.height / vp.zoom,
  };
  return (
    visibleNodes(scene).some((node) => rectIntersects(node, view)) ||
    scene.strokes.some((stroke) => {
      const bounds = computeContentBounds([], [stroke]);
      return !!bounds && rectIntersects(bounds, view);
    })
  );
}

// Only small view records are persisted. Panning does not serialize the scene.
export class WhiteboardViews {
  private board = '';
  private path: string[] = [];
  private views = new Map<string, View>();
  private timer?: number;
  private size?: Size;
  private current?: WhiteboardViewport;
  private fitted = false;

  begin(board: string, reset = false) {
    this.flush();
    this.board = board;
    this.views.clear();
    this.size = undefined;
    this.current = undefined;
    this.path = [];
    try {
      if (reset) localStorage.removeItem(keyFor(board));
      const saved = JSON.parse(localStorage.getItem(keyFor(board)) ?? 'null');
      if (Array.isArray(saved?.views))
        this.views = new Map<string, View>(saved.views);
      if (
        Array.isArray(saved?.path) &&
        saved.path.every((id: unknown) => typeof id === 'string')
      ) {
        this.path = saved.path;
      }
    } catch {
      this.views.clear();
    }
    return this.path;
  }

  open(scene: WhiteboardDocument, path: string[], element: HTMLElement | null) {
    this.path = path;
    this.size = undefined;
    this.current = undefined;
    if (!element?.clientWidth || !element.clientHeight) return scene;
    const size = { width: element.clientWidth, height: element.clientHeight };
    const stored = this.views.get(JSON.stringify(path));
    return this.restore(scene, size, stored);
  }

  private restore(scene: WhiteboardDocument, size: Size, stored?: View) {
    const vp = stored?.viewport;
    const centered =
      stored && vp && !stored.fitted
        ? {
            x: vp.x + (size.width - stored.width) / 2,
            y: vp.y + (size.height - stored.height) / 2,
            zoom: vp.zoom,
          }
        : null;
    const viewport =
      centered && usable(scene, centered, size)
        ? centered
        : fitWhiteboard(scene, size);
    this.size = size;
    this.remember(
      viewport,
      viewport !== centered && !!(scene.nodes.length || scene.strokes.length),
    );
    return { ...scene, viewport };
  }

  resize(scene: WhiteboardDocument, size: Size, reopening = false) {
    if (
      this.size?.width === size.width &&
      this.size.height === size.height &&
      (!reopening || usable(scene, scene.viewport, size))
    )
      return scene;
    const previous = this.size
      ? { ...this.size, viewport: scene.viewport, fitted: this.fitted }
      : this.views.get(JSON.stringify(this.path));
    return this.restore(scene, size, previous);
  }

  remember(viewport: WhiteboardViewport, fitted = false) {
    if (!this.size || !this.board || this.current === viewport) return;
    this.current = viewport;
    this.fitted = fitted;
    const key = JSON.stringify(this.path);
    this.views.delete(key);
    this.views.set(key, { ...this.size, viewport, fitted });
    if (this.views.size > 128)
      this.views.delete(this.views.keys().next().value!);
    if (this.timer !== undefined) window.clearTimeout(this.timer);
    this.timer = window.setTimeout(() => this.flush(), 220);
  }

  flush() {
    if (this.timer === undefined) return;
    window.clearTimeout(this.timer);
    this.timer = undefined;
    try {
      localStorage.setItem(
        keyFor(this.board),
        JSON.stringify({
          path: this.path,
          views: [...this.views],
        }),
      );
    } catch {
      /* View storage is optional and must not affect document saves. */
    }
  }

  forget(board: string) {
    if (this.board === board) {
      this.flush();
      this.board = '';
      this.views.clear();
    }
    try {
      localStorage.removeItem(keyFor(board));
    } catch {
      /* Optional view storage. */
    }
  }
}
