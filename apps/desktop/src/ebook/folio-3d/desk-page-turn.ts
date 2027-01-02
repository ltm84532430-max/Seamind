import { papers, releasePose, unit, type DeskPaper } from './desk-motion';
import type { DeskSheet } from './desk-sheet';
import { DeskSnapshots } from './desk-snapshots';
import { DeskSound } from './desk-sound';
import type { PageTurnStyle } from './turn-gesture';

export type DeskDirection = 'prev' | 'next';

type PageView = HTMLElement & {
  prev(): Promise<void>;
  next(): Promise<void>;
};

// Keep exported helper for any downstream geometry / tests referencing sweepClip.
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

// Only explicit slide mode and the original flat reader translate the view.
function playStageGlide(
  view: PageView,
  dir: DeskDirection,
  mode: 'slide' | 'fade' | 'curl',
  rapid: boolean,
): Animation | undefined {
  if (typeof view.animate !== 'function') return undefined;
  const sign = dir === 'next' ? 1 : -1;
  try {
    if (mode !== 'slide') {
      // On a completely cold opening there isn't even an old print yet.
      // Ease in the ink gently, keeping the underlying paper opaque.
      const cold = mode === 'curl';
      return view.animate([{ opacity: cold ? 0.85 : 0.58 }, { opacity: 1 }], {
        duration: cold ? 95 : rapid ? 115 : 180,
        easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
      });
    }
    const width = view.clientWidth || 720;
    const travelPx = Math.round(
      Math.max(26, Math.min(rapid ? 58 : 118, width * (rapid ? 0.065 : 0.125))),
    );
    return view.animate(
      [
        {
          opacity: 0.72,
          transform: `translate3d(${sign * travelPx}px, 0, 0)`,
        },
        { opacity: 1, transform: 'translate3d(0, 0, 0)' },
      ],
      {
        duration: rapid ? 140 : 235,
        easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
      },
    );
  } catch {
    return undefined;
  }
}

type Leaf = {
  dir: DeskDirection;
  origin: string;
  expected: string;
  progress: number;
  grip: number;
  grabY: number;
  dragging: boolean;
  frame: number;
  slowFrames: number;
};

type PendingTurn = {
  view: PageView;
  dir: DeskDirection;
  queued?: DeskDirection;
  changed: boolean;
  rapid: boolean;
  mode: PageTurnStyle;
  cover?: HTMLCanvasElement;
  frame?: number;
  fade?: Animation;
  navigated?: boolean;
  landed?: boolean;
  retracting?: boolean;
};

// Foliate releases its navigation lock before the sheet has landed. Own the
// visual handoff until both have finished and keep only the latest input.
export class DeskPageTurns {
  private pending?: PendingTurn;
  private glide?: Animation;
  private attached?: PageView;
  private spread = true;
  private snapshots?: DeskSnapshots;
  private sheet?: DeskSheet;
  private leaf?: Leaf;
  private slideDrag?: { view: PageView; dir: DeskDirection; original: string };
  readonly sound = new DeskSound();
  paper: DeskPaper = 'book';
  style: PageTurnStyle = 'curl';

  private prefersReducedMotion(view: PageView) {
    return !!view.ownerDocument?.defaultView?.matchMedia?.(
      '(prefers-reduced-motion: reduce)',
    ).matches;
  }

  attach(view: PageView, spread: boolean) {
    this.attached = view;
    this.spread = spread;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
    const clear = () => {
      this.reset();
      this.snapshots?.dispose();
      this.snapshots = undefined;
      this.sheet?.dispose();
      this.sheet = undefined;
    };
    let revision = 0;
    const sync = () => {
      clear();
      const version = ++revision;
      if (reduced.matches || this.style !== 'curl') return;
      this.snapshots = new DeskSnapshots(view, spread, (removed) => {
        // A chapter load can invalidate its old DOM while we're still
        // turning. The uploaded textures belong to the turn, not the cache.
        const leaf = this.leaf;
        if (
          leaf?.dragging &&
          (!removed || removed.has(leaf.origin) || removed.has(leaf.expected))
        ) {
          this.cancelLeaf();
        }
      });
      if (!window.WebGL2RenderingContext) return;
      void import('./desk-sheet')
        .then(({ DeskSheet }) => {
          if (version === revision && view.parentElement)
            this.sheet = new DeskSheet(view.parentElement);
        })
        .catch(() => {
          // The current spread can still cover a chapter change without WebGL.
        });
    };
    const checkLocation = () => {
      if (this.leaf?.dragging) this.cancelLeaf();
    };
    sync();
    reduced.addEventListener('change', sync);
    view.addEventListener('relocate', checkLocation);
    return () => {
      ++revision;
      reduced.removeEventListener('change', sync);
      view.removeEventListener('relocate', checkLocation);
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

  private clearSlideDrag() {
    if (!this.slideDrag) return;
    const { view, original } = this.slideDrag;
    this.slideDrag = undefined;
    view.style.transform = original;
  }

  private begin(dir: DeskDirection, dragging: boolean) {
    if (this.style !== 'curl' || !this.sheet || !this.snapshots) return;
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
        grabY: 0.91,
        frame: 0,
        dragging,
        slowFrames: 0,
      };
      this.sound.start(this.paper, dir);
      return this.leaf;
    } catch {
      this.sheet.hide();
      this.cancelLeaf();
    }
  }

  drag(
    dir: DeskDirection,
    distance: number,
    rise: number,
    speed: number,
    grabY = 1,
  ) {
    const view = this.attached;
    if (this.pending?.retracting && this.leaf && !this.leaf.dragging) {
      this.pending = undefined;
      this.cancelLeaf();
    }
    if (this.pending || !view || this.prefersReducedMotion(view)) return false;
    if (this.glide) {
      this.glide.cancel();
      this.glide = undefined;
    }
    if (this.style === 'curl') {
      const leaf =
        this.leaf ?? (distance > 0.003 ? this.begin(dir, true) : undefined);
      // A cold page uses just the CSS corner. Never move the whole book.
      if (!leaf?.dragging || leaf.dir !== dir) return false;
      leaf.progress = unit(distance / 2);
      leaf.grabY = unit(grabY);
      leaf.grip = Math.min(
        1.55,
        0.24 + (Math.abs(rise) / Math.max(0.3, distance)) * 2,
      );
      if (distance > 0.045) this.sound.friction(Math.abs(speed));
      if (!leaf.frame) {
        leaf.frame = requestAnimationFrame(() => {
          leaf.frame = 0;
          if (this.leaf === leaf) this.draw(leaf);
        });
      }
      return true;
    }

    if (this.style !== 'slide') return false;
    const sign = dir === 'next' ? -1 : 1;
    const offset = sign * view.clientWidth * Math.min(0.28, distance * 0.42);
    if (!this.slideDrag) {
      this.slideDrag = { view, dir, original: view.style.transform };
      this.sound.start(this.paper, dir);
    }
    view.style.transform = `translate3d(${offset.toFixed(1)}px, 0, 0)`;
    if (distance > 0.05) this.sound.friction(Math.abs(speed));
    return true;
  }

  release(commit: boolean, speed: number) {
    const leaf = this.leaf;
    if (leaf?.dragging && this.attached) {
      const turn = this.createTurn(this.attached, leaf.dir, false);
      turn.retracting = !commit;
      this.settle(turn, leaf, commit, speed);
      if (commit) void this.navigate(turn);
      return;
    }
    if (!this.slideDrag) return;
    const { view, dir } = this.slideDrag;
    const transform = view.style.transform;
    this.clearSlideDrag();
    if (commit) this.request(view, dir);
    else {
      this.sound.stop();
      this.glide = view.animate?.(
        [{ transform }, { transform: view.style.transform || 'none' }],
        {
          duration: 210,
          easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
        },
      );
    }
  }

  private draw(leaf: Leaf) {
    try {
      this.sheet?.draw(
        leaf.progress,
        leaf.grip,
        leaf.slowFrames >= 2,
        leaf.grabY,
      );
    } catch {
      this.sheet?.hide();
      if (leaf.dragging) this.cancelLeaf();
    }
  }

  private settle(
    turn: PendingTurn,
    leaf: Leaf,
    commit: boolean,
    speed: number,
  ) {
    leaf.dragging = false;
    cancelAnimationFrame(leaf.frame);
    const pose = releasePose(
      leaf.progress,
      commit,
      speed / 2,
      papers[this.paper].duration,
    );
    let last = performance.now();
    let elapsed = 0;
    let rate = turn.rapid ? 1.55 : 1;
    let rubbed = !commit || leaf.progress > 0.1;
    const tick = (now: number) => {
      if (this.pending !== turn || this.leaf !== leaf) return;
      const dt = Math.max(0, now - last);
      last = now;
      if (dt > 22) leaf.slowFrames++;
      // Integrate velocity, never restart or jump ahead in the pose on repeat.
      if (turn.queued) rate += (2.35 - rate) * (1 - Math.exp(-dt / 70));
      elapsed += Math.min(dt, 36) * rate;
      leaf.progress = pose.at(elapsed);
      if (!rubbed && leaf.progress > 0.1) {
        this.sound.friction(1.6 + Math.abs(speed));
        rubbed = true;
      }
      this.draw(leaf);
      if (elapsed < pose.ms) {
        leaf.frame = requestAnimationFrame(tick);
        return;
      }
      if (!commit) {
        this.sound.stop();
        this.finish(turn);
        return;
      }
      turn.landed = true;
      if (turn.changed) this.sound.land();
      this.handoff(turn);
    };
    leaf.frame = requestAnimationFrame(tick);
  }

  reset() {
    const turn = this.pending;
    this.pending = undefined;
    if (turn?.frame) cancelAnimationFrame(turn.frame);
    turn?.fade?.cancel();
    turn?.cover?.remove();
    this.cancelLeaf();
    if (this.slideDrag) this.sound.stop();
    this.clearSlideDrag();
    this.glide?.cancel();
    this.glide = undefined;
  }

  relocated(view: PageView) {
    const turn = this.pending;
    if (!turn || turn.view !== view || turn.changed) return;
    turn.changed = true;
    if (this.leaf) {
      if (turn.landed) this.sound.land();
      return;
    }
    if (turn.mode !== 'none' && !turn.cover) {
      this.glide = playStageGlide(view, turn.dir, turn.mode, turn.rapid);
    }
    return turn.dir;
  }

  request(view: PageView, dir: DeskDirection) {
    if (this.pending?.view === view) {
      this.pending.queued = dir;
      return;
    }
    if (this.leaf?.dragging && this.attached === view) return;
    const rapid = this.glide?.playState === 'running';
    this.reset();
    this.start(view, dir, rapid);
  }

  private createTurn(view: PageView, dir: DeskDirection, rapid: boolean) {
    const mode = this.prefersReducedMotion(view) ? 'none' : this.style;
    const turn: PendingTurn = { view, dir, changed: false, rapid, mode };
    this.pending = turn;
    return turn;
  }

  private start(view: PageView, dir: DeskDirection, rapid: boolean) {
    const turn = this.createTurn(view, dir, rapid);
    if (turn.mode === 'curl' && this.attached === view) {
      const leaf = this.begin(dir, false);
      if (leaf) this.settle(turn, leaf, true, 0);
      else {
        const cover = this.snapshots?.currentCanvas();
        if (cover && view.parentElement) {
          cover.className = 'folio-turn-hold';
          cover.setAttribute('aria-hidden', 'true');
          view.parentElement.append(cover);
          turn.cover = cover;
        }
      }
    } else if (turn.mode === 'curl') {
      // Flat paginated reading retains the original default.
      turn.mode = 'slide';
    }
    void this.navigate(turn);
  }

  private async navigate(turn: PendingTurn) {
    this.snapshots?.prioritize(turn.dir);
    let failed = false;
    try {
      await turn.view[turn.dir]();
    } catch {
      failed = true;
    }
    if (this.pending !== turn) return;
    const leaf = this.leaf;
    if (!leaf && (!turn.cover || failed || !turn.changed)) {
      this.finish(turn);
      return;
    }
    turn.navigated = true;
    if (
      leaf &&
      !turn.changed &&
      (failed || this.snapshots?.current() === leaf.origin)
    ) {
      this.settle(turn, leaf, false, 0);
      return;
    }
    this.handoff(turn);
  }

  private handoff(turn: PendingTurn) {
    if (!turn.navigated || (this.leaf && !turn.landed)) return;
    const canvas = turn.cover ?? this.sheet?.canvas;
    if (!canvas?.parentElement) {
      this.finish(turn);
      return;
    }
    const origin = this.leaf?.origin;
    const deadline = performance.now() + 480;
    let previous: string | undefined;
    const check = (now: number) => {
      if (this.pending !== turn) return;
      const key = this.snapshots?.stableKey();
      // Two identical layout samples, with a paint between them. A broken
      // image, unsupported layout or redirected chapter cannot lock input.
      if (now < deadline && (!key || key === origin || previous !== key)) {
        previous = key;
        turn.frame = requestAnimationFrame(check);
        return;
      }
      const duration = turn.cover || key !== this.leaf?.expected ? 105 : 58;
      try {
        turn.fade = canvas.animate([{ opacity: 1 }, { opacity: 0 }], {
          duration: turn.queued ? 40 : duration,
          easing: 'ease-out',
          fill: 'forwards',
        });
        const done = () => this.finish(turn);
        void turn.fade.finished.then(done, done);
      } catch {
        this.finish(turn);
      }
    };
    turn.frame = requestAnimationFrame(check);
  }

  private finish(turn: PendingTurn) {
    if (this.pending !== turn) return;
    this.pending = undefined;
    turn.cover?.remove();
    if (this.leaf) {
      this.sheet?.hide();
      this.leaf = undefined;
    }
    turn.fade?.cancel();
    if (turn.queued) {
      this.glide?.cancel();
      this.glide = undefined;
      this.start(turn.view, turn.queued, true);
    }
  }
}
