export type DeskDirection = 'prev' | 'next';

type PageView = HTMLElement & {
  prev(): Promise<void>;
  next(): Promise<void>;
  // Element-scoped transitions are newer than the WebView2/TS baseline.
  startViewTransition?: (update: () => Promise<void>) => ViewTransition;
};

// Move the outgoing print and the crease on the same animation clock. The
// binding stays still, and the underlying iframe remains the real reader.
function sweep(view: PageView, dir: DeskDirection, withPrint: boolean) {
  const stage = view.parentElement;
  if (!stage?.animate || !stage.clientWidth || !view.clientHeight) return;
  const sign = dir === 'next' ? 1 : -1;
  const aspect = view.clientHeight / stage.clientWidth;
  const timing = {
    duration: withPrint ? 370 : 260,
    easing: 'cubic-bezier(.28,.09,.24,1)',
  };
  const poses = [
    { x: 50, angle: 0, width: 0.3, opacity: 0 },
    { x: 35, angle: 5, width: 0.85, opacity: 0.95 },
    { x: 0, angle: 2, width: 1, opacity: 1 },
    { x: -35, angle: -2, width: 0.65, opacity: 0.86 },
    { x: -50, angle: 0, width: 0.22, opacity: 0 },
  ];
  if (withPrint) {
    view.animate(
      poses.map(({ x, angle }) => {
        const tilt = Math.tan((angle * Math.PI) / 180) * aspect * 50;
        const top = 50 + sign * (x + tilt);
        const bottom = 50 + sign * (x - tilt);
        const edge = sign === 1 ? 0 : 100;
        return {
          clipPath: `polygon(${edge}% 0, ${top}% 0, ${bottom}% 100%, ${edge}% 100%)`,
        };
      }),
      {
        ...timing,
        pseudoElement: '::view-transition-old(root)',
        fill: 'forwards',
      },
    );
  }
  return stage.animate(
    poses.map(({ x, angle, width, opacity }) => ({
      transform: `translateX(${x * sign}%) skewX(${-angle * sign}deg) scaleX(${width * sign})`,
      opacity,
    })),
    { ...timing, pseudoElement: '::after' },
  );
}

type PendingTurn = {
  view: PageView;
  dir: DeskDirection;
  queued?: DeskDirection;
  changed: boolean;
  reveal?: () => void;
};

/** Keep one trailing input during Foliate's lock. Never queue an entire key
 * repeat, nor wait for the visual effect before accepting the next page. */
export class DeskPageTurns {
  private pending?: PendingTurn;
  private transition?: ViewTransition;
  private shadow?: Animation;

  reset() {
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
    return turn.dir;
  }

  request(view: PageView, dir: DeskDirection) {
    if (this.pending?.view === view) {
      this.pending.queued = dir;
      return;
    }
    const rapid = Boolean(
      this.transition || this.shadow?.playState === 'running',
    );
    this.reset();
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
          this.pending = undefined;
          if (turn.queued) this.request(view, turn.queued);
        }
      }
    };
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
