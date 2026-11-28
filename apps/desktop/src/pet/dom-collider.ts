import type {
  ColliderLedge,
  ColliderScene,
  ColliderWall,
} from './cat-pet-types';

interface WallRule {
  selector: string;
  edge: 'left' | 'right';
  label: string;
  kind: ColliderWall['kind'];
}

interface LedgeRule {
  selector: string;
  edge: 'top' | 'bottom';
  label: string;
  kind: ColliderLedge['kind'];
  minWidth: number;
  maxCount: number;
}

const WALL_RULES: readonly WallRule[] = [
  {
    selector: '.knowledge-sidebar',
    edge: 'right',
    label: '知识库边栏',
    kind: 'sidebar',
  },
  {
    selector: '.library-sidebar',
    edge: 'right',
    label: '导图边栏',
    kind: 'sidebar',
  },
  {
    selector: '.workbench-outline-pane',
    edge: 'left',
    label: '目录边界',
    kind: 'outline',
  },
  {
    selector: ".workbench-split[data-doc-mode='split'] .workbench-source-pane",
    edge: 'right',
    label: '分栏边界',
    kind: 'split',
  },
  {
    selector: '.app-shell.is-universal-split > .is-split-pane-primary',
    edge: 'right',
    label: '左右分屏线',
    kind: 'split',
  },
  {
    selector: '.ag-inspector',
    edge: 'left',
    label: '检查器边界',
    kind: 'panel',
  },
  {
    selector: '.db-er-sidebar',
    edge: 'right',
    label: 'ER 侧栏',
    kind: 'sidebar',
  },
  {
    selector: '.epub-reader-sidebar',
    edge: 'right',
    label: '书籍目录栏',
    kind: 'sidebar',
  },
  {
    selector: '.feed-sidebar',
    edge: 'right',
    label: '订阅侧栏',
    kind: 'sidebar',
  },
  {
    selector: '.player-sidebar',
    edge: 'right',
    label: '播放列表栏',
    kind: 'sidebar',
  },
  {
    selector: '.literature-sidebar',
    edge: 'right',
    label: '论文边栏',
    kind: 'sidebar',
  },
  {
    selector: '.exam-center-sidebar',
    edge: 'right',
    label: '试卷边栏',
    kind: 'sidebar',
  },
  {
    selector: '.task-sidebar',
    edge: 'right',
    label: '任务边栏',
    kind: 'sidebar',
  },
  {
    selector: '.terminal-left-rail',
    edge: 'right',
    label: '工作区边栏',
    kind: 'sidebar',
  },
];

const LEDGE_RULES: readonly LedgeRule[] = [
  {
    selector: '.workbench-status',
    edge: 'top',
    label: '状态栏',
    kind: 'statusbar',
    minWidth: 180,
    maxCount: 2,
  },
  {
    selector: '.ag-composer-shell',
    edge: 'top',
    label: '输入台面',
    kind: 'card',
    minWidth: 160,
    maxCount: 2,
  },
  {
    selector: '.db-er-table-card',
    edge: 'top',
    label: 'ER 数据表',
    kind: 'card',
    minWidth: 110,
    maxCount: 8,
  },
  {
    selector: '.knowledge-home-panel, .knowledge-heatmap-panel',
    edge: 'top',
    label: '知识库卡片',
    kind: 'card',
    minWidth: 140,
    maxCount: 4,
  },
  {
    selector: '.kb-split-topbar, .workbench-header',
    edge: 'bottom',
    label: '工具栏边缘',
    kind: 'header',
    minWidth: 200,
    maxCount: 2,
  },
];

function isElementVisiblyActive(el: HTMLElement): boolean {
  if (
    el.closest(
      '.is-workspace-hidden, .is-hidden-pane, [aria-hidden="true"], .cat-pet-root',
    )
  ) {
    return false;
  }
  const style = window.getComputedStyle(el);
  if (
    style.display === 'none' ||
    style.visibility === 'hidden' ||
    Number(style.opacity) === 0
  ) {
    return false;
  }
  return true;
}

/**
 * Deduplicates vertical walls that sit within 14px of each other on overlapping
 * vertical bands, keeping the higher-priority semantic label.
 */
export function normalizeColliderWalls(
  rawWalls: readonly ColliderWall[],
  viewportWidth: number,
): ColliderWall[] {
  const result: ColliderWall[] = [];
  for (const wall of rawWalls) {
    if (wall.x < 48 || wall.x > viewportWidth - 48) continue;
    if (wall.bottom - wall.top < 80) continue;
    const duplicate = result.find(
      (existing) =>
        Math.abs(existing.x - wall.x) <= 14 &&
        Math.min(existing.bottom, wall.bottom) -
          Math.max(existing.top, wall.top) >
          60,
    );
    if (!duplicate) {
      result.push(wall);
    }
  }
  return result.sort((a, b) => a.x - b.x);
}

/**
 * Deduplicates horizontal ledges that nearly overlap vertically and horizontally,
 * always preserving the main viewport floor.
 */
export function normalizeColliderLedges(
  rawLedges: readonly ColliderLedge[],
  viewportWidth: number,
  viewportHeight: number,
  topInset: number,
): ColliderLedge[] {
  const floor: ColliderLedge = {
    id: 'viewport-floor',
    left: 0,
    right: viewportWidth,
    y: Math.max(topInset + 80, viewportHeight - 3),
    label: '窗口底边',
    kind: 'floor',
  };
  const extras: ColliderLedge[] = [];
  for (const ledge of rawLedges) {
    const left = Math.max(8, Math.round(ledge.left));
    const right = Math.min(viewportWidth - 8, Math.round(ledge.right));
    const y = Math.round(ledge.y);
    if (right - left < 84) continue;
    // Leave headroom below topbar and avoid duplicating the bottom floor
    if (y < topInset + 64 || y > floor.y - 20) continue;
    const dup = extras.find(
      (other) =>
        Math.abs(other.y - y) <= 14 &&
        Math.min(other.right, right) - Math.max(other.left, left) > 48,
    );
    if (!dup) {
      extras.push({ ...ledge, left, right, y });
    }
  }
  return [floor, ...extras.sort((a, b) => b.y - a.y)];
}

/**
 * Samples visible CSS layout walls and walkable ledges inside `.app-shell`.
 * Designed to be called ONLY on workspace switches, debounced resize events,
 * or drag-release (never inside the 60fps animation loop).
 */
export function scanDomColliderScene(
  rootElement: HTMLElement | null,
): ColliderScene {
  const width = Math.max(320, Math.round(window.innerWidth));
  const height = Math.max(240, Math.round(window.innerHeight));
  const root = rootElement ?? document.body;

  const topbar = root.querySelector<HTMLElement>('.topbar');
  const topInset = topbar
    ? Math.max(36, Math.round(topbar.getBoundingClientRect().bottom))
    : 40;

  const rawWalls: ColliderWall[] = [];
  let wallIdx = 0;
  for (const rule of WALL_RULES) {
    const nodes = root.querySelectorAll<HTMLElement>(rule.selector);
    for (const el of nodes) {
      if (!isElementVisiblyActive(el)) continue;
      const rect = el.getBoundingClientRect();
      if (rect.width < 28 || rect.height < 100) continue;
      const x = Math.round(rule.edge === 'right' ? rect.right : rect.left);
      const top = Math.max(topInset, Math.round(rect.top));
      const bottom = Math.min(height, Math.round(rect.bottom));
      rawWalls.push({
        id: `wall-${rule.kind}-${wallIdx++}`,
        x,
        top,
        bottom,
        label: rule.label,
        kind: rule.kind,
      });
    }
  }

  const rawLedges: ColliderLedge[] = [];
  let ledgeIdx = 0;
  for (const rule of LEDGE_RULES) {
    const nodes = root.querySelectorAll<HTMLElement>(rule.selector);
    let added = 0;
    for (const el of nodes) {
      if (added >= rule.maxCount) break;
      if (!isElementVisiblyActive(el)) continue;
      const rect = el.getBoundingClientRect();
      if (rect.width < rule.minWidth || rect.height < 16) continue;
      if (rect.right < 40 || rect.left > width - 40) continue;
      const y = Math.round(rule.edge === 'top' ? rect.top : rect.bottom);
      rawLedges.push({
        id: `ledge-${rule.kind}-${ledgeIdx++}`,
        left: rect.left,
        right: rect.right,
        y,
        label: rule.label,
        kind: rule.kind,
      });
      added += 1;
    }
  }

  return {
    width,
    height,
    topInset,
    walls: normalizeColliderWalls(rawWalls, width),
    ledges: normalizeColliderLedges(rawLedges, width, height, topInset),
  };
}
