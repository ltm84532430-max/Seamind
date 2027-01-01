import { papers, releasePose, unit, type DeskPaper } from './desk-motion';
import type { DeskSheet } from './desk-sheet';
import { DeskSnapshots } from './desk-snapshots';
import { DeskSound } from './desk-sound';

export type DeskDirection = 'prev' | 'next';

type PageView = HTMLElement & {
  prev(): Promise<void>;
  next(): Promise<void>;
  // Element-scoped transitions are newer than the WebView2/TS baseline.
  startViewTransition?: (update: () => Promise<void>) => ViewTransition;
};

// Follow the 50% contour of the fold's radial gradient. The print covers
// only the body of the book, so sample it in the full stage's coordinates.
export function sweepClip(
  sign: number,
  x: number,
  angle: number,
  width: number,
  aspect: number,
  inset: number,
  body: number,
) {
  const edge = sign === 1 ? 0 : 100;
  const tilt = Math.tan((angle * Math.PI) / 180) * aspect * 100;
  const arc = Array.from({ length: 33 }, (_, i) => {
    const y = i / 32;
    const dy = inset + body * y - 0.5;
    const bow = 50 * width * (Math.sqrt(Math.max(0, 1 - (dy / 0.8) ** 2)) - 1);
    const u = 50 + sign * (x + bow - tilt * dy);
    return `${u.toFixed(4)}% ${100 * y}%`;
  });
  return `polygon(${edge}% 0%, ${arc.join(', ')}, ${edge}% 100%)`;
}

// Move the outgoing print and the crease on the same animation clock. The
// binding stays still, and the underlying iframe remains the real reader.
function sweep(view: PageView, dir: DeskDirection, withPrint: boolean) {
  const stage = view.parentElement;
  if (
    !stage?.animate ||
    !stage.clientWidth ||
    !stage.clientHeight ||
    !view.clientHeight
  )
    return;
  const sign = dir === 'next' ? 1 : -1;
  const timing = {
    duration: withPrint ? 370 : 260,
    easing: 'cubic-bezier(.28,.09,.24,1)',
  };
  const poses = [
    { x: 54, angle: 0, width: 0.3, opacity: 0 },
    { x: 35, angle: 5, width: 0.85, opacity: 0.95 },
    { x: 0, angle: 2, width: 1, opacity: 1 },
    { x: -35, angle: -2, width: 0.65, opacity: 0.86 },
    { x: -52, angle: 0, width: 0.22, opacity: 0 },
  ];
  if (withPrint) {
    const outer = stage.getBoundingClientRect();
    const inner = view.getBoundingClientRect();
    view.animate(
      poses.map(({ x, angle, width }) => ({
        clipPath: sweepClip(
          sign,
          x,
          angle,
          width,
          outer.height / outer.width,
          (inner.top - outer.top) / outer.height,
          inner.height / outer.height,
        ),
      })),
      {
        ...timing,
        pseudoElement: '::view-transition-old(root)',
        fill: 'forwards',
      },
    );
  }
  // The header and footer are painted over the stage. Put the crease on
  // their shared, trim-clipped paper layer so it reaches both page edges.
  const paper = stage.parentElement?.querySelector(
    ':scope > .epub-folio-desk-overlay .folio-page-light',
  );
  return paper?.animate(
    poses.map(({ x, angle, width, opacity }) => ({
      transform: `translateX(${x * sign}%) skewX(${-angle * sign}deg) scaleX(${width * sign})`,
      opacity,
    })),
    { ...timing, pseudoElement: '::before' },
  );
}

type PendingTurn = {
  view: PageView;
  dir: DeskDirection;
  queued?: DeskDirection;
  changed: boolean;
  reveal?: () => void;
  animated?: boolean;
};

type Leaf = {
  dir: DeskDirection;
  origin: string;
  expected: string;
  progress: number;
  grip: number;
  frame: number;
  dragging: boolean;
  changed: boolean;
};

/** Keep one trailing input during Foliate's lock. Never queue an entire key
 * repeat, nor wait for the visual effect before accepting the next page. */
export class DeskPageTurns {
  private pending?: PendingTurn;
  private transition?: ViewTransition;
  private shadow?: Animation;
  private attached?: PageView;
  private spread = true;
  private snapshots?: DeskSnapshots;
  private sheet?: DeskSheet;
  private leaf?: Leaf;
  readonly sound = new DeskSound();
  paper: DeskPaper = 'book';

  attach(view: PageView, spread: boolean) {
    this.attached = view;
    this.spread = spread;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
    const clear = () => {
      this.cancelLeaf();
      this.snapshots?.dispose();
      this.snapshots = undefined;
      this.sheet?.dispose();
      this.sheet = undefined;
    };
    let revision = 0;
    const sync = () => {
      clear();
      const version = ++revision;
      if (reduced.matches || !window.WebGL2RenderingContext) return;
      void import('./desk-sheet')
        .then(({ DeskSheet }) => {
          if (version !== revision || !view.parentElement) return;
          this.sheet = new DeskSheet(view.parentElement);
          this.snapshots = new DeskSnapshots(view, spread, (removed) => {
            const leaf = this.leaf;
            if (
              leaf &&
              (!removed ||
                removed.has(leaf.origin) ||
                removed.has(leaf.expected))
            )
              this.cancelLeaf();
          });
        })
        .catch(() => {
          if (version === revision) clear();
        });
    };
    const checkLocation = () => {
      const leaf = this.leaf;
      if (
        leaf &&
        (leaf.dragging || this.snapshots?.current() !== leaf.expected)
      )
        this.cancelLeaf();
    };
    sync();
    reduced.addEventListener('change', sync);
    view.addEventListener('relocate', checkLocation);
    return () => {
      ++revision;
      reduced.removeEventListener('change', sync);
      view.removeEventListener('relocate', checkLocation);
      this.reset();
      this.attached = undefined;
      clear();
    };
  }

  private cancelLeaf() {
    if (!this.leaf) return;
    cancelAnimationFrame(this.leaf.frame);
    this.leaf = undefined;
    this.sheet?.hide();
    this.sound.stop();
  }

  private begin(dir: DeskDirection, dragging: boolean) {
    if (!this.sheet || !this.snapshots) return;
    try {
      const print = this.snapshots.pair(dir);
      if (!print || !this.sheet.begin(print, dir, this.spread, this.paper))
        return;
      this.leaf = {
        dir,
        origin: print.origin,
        expected: print.expected,
        progress: 0,
        grip: 0.72,
        frame: 0,
        dragging,
        changed: false,
      };
      this.sound.start(this.paper, dir);
      return this.leaf;
    } catch {
      this.sheet.hide();
      this.cancelLeaf();
    }
  }

  drag(dir: DeskDirection, distance: number, rise: number, speed: number) {
    if (this.pending || this.transition || this.shadow?.playState === 'running')
      return false;
    // A new gesture can take over immediately after a release. Foliate has
    // already settled on the real spread when its navigation lock clears.
    if (this.leaf && !this.leaf.dragging) this.cancelLeaf();
    const leaf =
      this.leaf ?? (distance > 0.003 ? this.begin(dir, true) : undefined);
    if (!leaf?.dragging || leaf.dir !== dir) return false;
    // A completed turn travels two page widths, including in single-page mode.
    leaf.progress = unit(distance / 2);
    leaf.grip = Math.max(
      0.12,
      Math.min(1.55, rise / Math.max(0.2, distance) / 0.23),
    );
    if (distance > 0.045) this.sound.friction(Math.abs(speed));
    if (!leaf.frame)
      leaf.frame = requestAnimationFrame(() => {
        leaf.frame = 0;
        this.draw(leaf);
      });
    return true;
  }

  release(commit: boolean, speed: number) {
    const leaf = this.leaf;
    const view = this.attached;
    if (!leaf?.dragging || !view) return;
    if (commit) this.advance(view, leaf.dir, false, leaf, speed);
    else this.settle(leaf, false, speed);
  }

  private draw(leaf: Leaf) {
    try {
      this.sheet?.draw(leaf.progress, leaf.grip);
    } catch {
      this.cancelLeaf();
    }
  }

  private settle(leaf: Leaf, commit: boolean, speed: number) {
    leaf.dragging = false;
    cancelAnimationFrame(leaf.frame);
    const pose = releasePose(
      leaf.progress,
      commit,
      speed / 2,
      papers[this.paper].duration,
    );
    const start = performance.now();
    let rubbed = !commit;
    const tick = (now: number) => {
      if (this.leaf !== leaf) return;
      const elapsed = now - start;
      leaf.progress = pose.at(elapsed);
      if (!rubbed && leaf.progress > 0.1) {
        this.sound.friction(1.6 + Math.abs(speed));
        rubbed = true;
      }
      if (elapsed < pose.ms) {
        leaf.frame = requestAnimationFrame(tick);
        this.draw(leaf);
      } else {
        this.leaf = undefined;
        this.sheet?.hide();
        if (leaf.changed) this.sound.land();
        else this.sound.stop();
      }
    };
    leaf.frame = requestAnimationFrame(tick);
  }

  reset() {
    this.cancelLeaf();
    this.pending?.reveal?.();
    this.pending = undefined;
    this.transition?.skipTransition();
    this.transition = undefined;
    this.shadow?.cancel();
    this.shadow = undefined;
  }

  relocated(view: PageView) {
    const turn = this.pending;
    if (!turn || turn.view !== view || turn.changed) return;
    turn.changed = true;
    turn.reveal?.();
    if (turn.animated && this.leaf) {
      this.leaf.changed = true;
      return;
    }
    return turn.dir;
  }

  request(view: PageView, dir: DeskDirection) {
    if (this.pending?.view === view) {
      this.pending.queued = dir;
      return;
    }
    const rapid = Boolean(
      this.leaf || this.transition || this.shadow?.playState === 'running',
    );
    this.reset();
    const leaf =
      !rapid && this.attached === view ? this.begin(dir, false) : undefined;
    this.advance(view, dir, rapid, leaf, 0);
  }

  private advance(
    view: PageView,
    dir: DeskDirection,
    rapid: boolean,
    leaf: Leaf | undefined,
    speed: number,
  ) {
    const turn: PendingTurn = { view, dir, changed: false };
    this.pending = turn;
    const motion =
      typeof KeyframeEffect !== 'undefined' &&
      'pseudoElement' in KeyframeEffect.prototype &&
      !view.ownerDocument.defaultView?.matchMedia(
        '(prefers-reduced-motion: reduce)',
      ).matches;
    const capture = motion && !rapid && view.startViewTransition;
    const advance = async () => {
      if (this.pending !== turn) return;
      try {
        await view[dir]();
      } catch {
        // A failed section load must release the input lock too.
      } finally {
        turn.reveal?.();
        if (this.pending === turn) {
          if (leaf && !turn.changed) this.cancelLeaf();
          this.pending = undefined;
          if (turn.queued) this.request(view, turn.queued);
        }
      }
    };
    if (leaf) {
      turn.animated = true;
      this.settle(leaf, true, speed);
      void advance();
      return;
    }
    if (!capture) {
      if (motion && !rapid) {
        turn.reveal = () => {
          turn.reveal = undefined;
          try {
            if (turn.changed) this.shadow = sweep(view, dir, false);
          } catch {
            // Some older WebViews reject pseudo-element animation targets.
          }
        };
      }
      void advance();
      return;
    }

    // Reveal on relocation, before the paginator's post-turn delay. Never
    // snapshot the whole desktop or freeze the book on a slow chapter load.
    let transition: ViewTransition;
    try {
      transition = capture.call(
        view,
        () =>
          new Promise<void>((resolve) => {
            if (this.pending !== turn) return resolve();
            turn.reveal = resolve;
            void advance();
          }),
      );
    } catch {
      void advance();
      return;
    }
    this.transition = transition;
    const timeout = window.setTimeout(() => transition.skipTransition(), 240);
    void transition.ready
      .then(() => {
        window.clearTimeout(timeout);
        if (transition !== this.transition || !turn.changed) {
          transition.skipTransition();
          return;
        }
        this.shadow = sweep(view, dir, true);
      })
      .catch(() => transition.skipTransition());
    const finish = () => {
      window.clearTimeout(timeout);
      if (transition === this.transition) this.transition = undefined;
    };
    void transition.finished.then(finish, finish);
  }
}
