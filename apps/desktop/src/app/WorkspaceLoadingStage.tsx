import {
  memo,
  Suspense,
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
  type ComponentType,
} from 'react';
import { WorkspaceNavIcon } from './PrimaryNavIcons';
import {
  WORKSPACE_LOADING_DESCRIPTORS,
  computeAsymptoticProgress,
  getLoadedWorkspaceComponent,
  getWorkspaceProgressSnapshot,
  loadWorkspaceComponent,
  registerWorkspaceSuspenseFallback,
  resolveWorkspaceStageText,
  subscribeWorkspaceProgress,
  type WorkspaceChunkId,
  type WorkspaceSkeletonKind,
} from './workspace-preloader';

function WorkspaceSkeletonBackdrop({ kind }: { kind: WorkspaceSkeletonKind }) {
  if (kind === 'shelf') {
    return (
      <div className="ws-skel-layer ws-skel-shelf" aria-hidden="true">
        <div className="ws-skel-toolbar">
          <div className="ws-skel-toolbar-group">
            <span className="ws-skel-block ws-skel-pill-lg" />
            <span className="ws-skel-block ws-skel-pill-sm" />
            <span className="ws-skel-block ws-skel-pill-sm" />
          </div>
          <div className="ws-skel-toolbar-group">
            <span className="ws-skel-block ws-skel-search" />
            <span className="ws-skel-block ws-skel-btn" />
          </div>
        </div>
        <div className="ws-skel-card-grid">
          {Array.from({ length: 10 }, (_, idx) => (
            <div key={idx} className="ws-skel-card">
              <div className="ws-skel-block ws-skel-cover" />
              <div className="ws-skel-block ws-skel-line-title" />
              <div className="ws-skel-block ws-skel-line-meta" />
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (kind === 'split-ide') {
    return (
      <div className="ws-skel-layer ws-skel-split" aria-hidden="true">
        <div className="ws-skel-sidebar">
          <div className="ws-skel-sidebar-head">
            <span className="ws-skel-block ws-skel-pill-md" />
            <span className="ws-skel-block ws-skel-dot-btn" />
          </div>
          <div className="ws-skel-tree">
            <span className="ws-skel-block ws-skel-tree-row is-w-70" />
            <span className="ws-skel-block ws-skel-tree-row is-indent is-w-85" />
            <span className="ws-skel-block ws-skel-tree-row is-indent is-w-60" />
            <span className="ws-skel-block ws-skel-tree-row is-indent is-w-75" />
            <span className="ws-skel-block ws-skel-tree-row is-w-65" />
            <span className="ws-skel-block ws-skel-tree-row is-indent is-w-80" />
            <span className="ws-skel-block ws-skel-tree-row is-indent is-w-50" />
            <span className="ws-skel-block ws-skel-tree-row is-w-70" />
          </div>
        </div>
        <div className="ws-skel-main">
          <div className="ws-skel-toolbar">
            <div className="ws-skel-toolbar-group">
              <span className="ws-skel-block ws-skel-tab" />
              <span className="ws-skel-block ws-skel-tab is-muted" />
            </div>
            <div className="ws-skel-toolbar-group">
              <span className="ws-skel-block ws-skel-btn" />
            </div>
          </div>
          <div className="ws-skel-editor-body">
            <div className="ws-skel-block ws-skel-code-card">
              <span className="ws-skel-inner-line is-w-45" />
              <span className="ws-skel-inner-line is-w-80" />
              <span className="ws-skel-inner-line is-w-65" />
              <span className="ws-skel-inner-line is-w-70" />
            </div>
            <div className="ws-skel-block ws-skel-code-card is-tall">
              <span className="ws-skel-inner-line is-w-35" />
              <span className="ws-skel-inner-line is-w-90" />
              <span className="ws-skel-inner-line is-w-75" />
              <span className="ws-skel-inner-line is-w-55" />
              <span className="ws-skel-inner-line is-w-85" />
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="ws-skel-layer ws-skel-canvas" aria-hidden="true">
      <div className="ws-skel-toolbar">
        <div className="ws-skel-toolbar-group">
          <span className="ws-skel-block ws-skel-pill-md" />
          <span className="ws-skel-block ws-skel-pill-sm" />
        </div>
        <div className="ws-skel-toolbar-group">
          <span className="ws-skel-block ws-skel-pill-sm" />
          <span className="ws-skel-block ws-skel-btn" />
        </div>
      </div>
      <div className="ws-skel-canvas-body">
        <div className="ws-skel-paper">
          <span className="ws-skel-block ws-skel-heading" />
          <span className="ws-skel-block ws-skel-para is-w-90" />
          <span className="ws-skel-block ws-skel-para is-w-80" />
          <span className="ws-skel-block ws-skel-para is-w-65" />
          <div className="ws-skel-block ws-skel-figure" />
          <span className="ws-skel-block ws-skel-para is-w-85" />
          <span className="ws-skel-block ws-skel-para is-w-70" />
        </div>
      </div>
    </div>
  );
}

export interface WorkspaceLoadingStageProps {
  workspace: WorkspaceChunkId;
}

/**
 * Unified desktop loading surface for all lazy workspaces.
 * Progress animation is driven purely via DOM refs + requestAnimationFrame
 * (ZERO React setState calls while loading) so it never triggers DefaultLane
 * re-renders or preempts React 19 concurrent work.
 */
export function WorkspaceLoadingStage({
  workspace,
}: WorkspaceLoadingStageProps) {
  const token = useId();
  const descriptor = WORKSPACE_LOADING_DESCRIPTORS[workspace];

  const paneFillRef = useRef<HTMLDivElement>(null);
  const capsuleFillRef = useRef<HTMLDivElement>(null);
  const pctRef = useRef<HTMLSpanElement>(null);
  const stageRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const unregister = registerWorkspaceSuspenseFallback(
      token,
      descriptor.title,
    );
    const started = performance.now();
    let rafId = 0;
    let lastPct = -1;
    let lastStage = '';

    const frame = (now: number) => {
      const elapsed = Math.max(0, now - started);
      const pct = computeAsymptoticProgress(elapsed, false);
      if (pct !== lastPct) {
        lastPct = pct;
        const scale = `scaleX(${pct / 100})`;
        if (paneFillRef.current) paneFillRef.current.style.transform = scale;
        if (capsuleFillRef.current)
          capsuleFillRef.current.style.transform = scale;
        if (pctRef.current) pctRef.current.textContent = `${pct}%`;
      }
      const nextStage = resolveWorkspaceStageText(descriptor, elapsed);
      if (nextStage !== lastStage) {
        lastStage = nextStage;
        if (stageRef.current) stageRef.current.textContent = nextStage;
      }
      rafId = window.requestAnimationFrame(frame);
    };

    rafId = window.requestAnimationFrame(frame);
    return () => {
      window.cancelAnimationFrame(rafId);
      unregister();
    };
  }, [token, descriptor]);

  return (
    <div
      className="ws-loading-stage"
      role="status"
      aria-live="polite"
      aria-busy="true"
      aria-label={`正在载入${descriptor.title}`}
    >
      <div className="ws-loading-pane-rail" aria-hidden="true">
        <div
          ref={paneFillRef}
          className="ws-loading-pane-fill"
          style={{ transform: 'scaleX(0.14)' }}
        />
      </div>

      <WorkspaceSkeletonBackdrop kind={descriptor.skeleton} />

      <div className="ws-loading-capsule">
        <div className="ws-loading-capsule-top">
          <span className="ws-loading-icon-wrap" aria-hidden="true">
            <WorkspaceNavIcon name={descriptor.icon} size={16} />
          </span>
          <div className="ws-loading-meta">
            <strong className="ws-loading-title">
              正在载入{descriptor.title}
            </strong>
            <span ref={stageRef} className="ws-loading-stage-text">
              {descriptor.stages[0]}
            </span>
          </div>
          <span ref={pctRef} className="ws-loading-pct">
            14%
          </span>
        </div>

        <div className="ws-loading-track" aria-hidden="true">
          <div
            ref={capsuleFillRef}
            className="ws-loading-fill"
            style={{ transform: 'scaleX(0.14)' }}
          />
        </div>
      </div>
    </div>
  );
}

/**
 * Direct module loader host that mounts the resolved workspace component at
 * normal React priority immediately when the ES import resolves — completely
 * bypassing React 19 Suspense RetryLane starvation while keeping an inner
 * Suspense safety boundary for nested lazy subviews.
 */
function WorkspaceModuleHostInner<P extends object>({
  workspace,
  componentProps,
}: {
  workspace: WorkspaceChunkId;
  componentProps: P;
}) {
  const [state, setState] = useState<{
    id: WorkspaceChunkId;
    Component: ComponentType<P> | null;
    error: string | null;
  }>(() => ({
    id: workspace,
    Component: getLoadedWorkspaceComponent<P>(workspace),
    error: null,
  }));
  const [retryNonce, setRetryNonce] = useState(0);

  // Sync synchronously if `workspace` prop changed (e.g. reader -> epub -> pdf)
  const syncCached = getLoadedWorkspaceComponent<P>(workspace);
  const effectiveComponent =
    state.id === workspace && state.Component ? state.Component : syncCached;
  const effectiveError = state.id === workspace ? state.error : null;

  useEffect(() => {
    const cached = getLoadedWorkspaceComponent<P>(workspace);
    if (cached) {
      setState((prev) =>
        prev.id === workspace && prev.Component === cached && !prev.error
          ? prev
          : { id: workspace, Component: cached, error: null },
      );
      return;
    }

    let alive = true;
    setState((prev) =>
      prev.id === workspace && prev.Component === null && prev.error === null
        ? prev
        : { id: workspace, Component: null, error: null },
    );

    void loadWorkspaceComponent<P>(workspace)
      .then((Loaded) => {
        if (!alive) return;
        setState({ id: workspace, Component: Loaded, error: null });
      })
      .catch((err) => {
        if (!alive) return;
        setState({
          id: workspace,
          Component: null,
          error: err instanceof Error ? err.message : '模块载入失败',
        });
      });

    return () => {
      alive = false;
    };
  }, [workspace, retryNonce]);

  if (effectiveError) {
    const descriptor = WORKSPACE_LOADING_DESCRIPTORS[workspace];
    return (
      <div className="ws-loading-stage" role="alert">
        <div className="ws-loading-capsule is-error">
          <div className="ws-loading-capsule-top">
            <span className="ws-loading-icon-wrap" aria-hidden="true">
              <WorkspaceNavIcon name={descriptor.icon} size={16} />
            </span>
            <div className="ws-loading-meta">
              <strong className="ws-loading-title">
                {descriptor.title}载入失败
              </strong>
              <span className="ws-loading-stage-text" title={effectiveError}>
                {effectiveError}
              </span>
            </div>
            <button
              type="button"
              className="ws-loading-retry-btn"
              onClick={() => setRetryNonce((n) => n + 1)}
            >
              重试
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (!effectiveComponent) {
    return <WorkspaceLoadingStage workspace={workspace} />;
  }

  const Resolved = effectiveComponent;
  return (
    <Suspense fallback={<WorkspaceLoadingStage workspace={workspace} />}>
      <Resolved {...componentProps} />
    </Suspense>
  );
}

export const WorkspaceModuleHost = memo(
  WorkspaceModuleHostInner,
) as typeof WorkspaceModuleHostInner;

/**
 * Global 2px hairline progress bar mounted at the top edge of `.app-shell`.
 * Driven via direct DOM ref + requestAnimationFrame (zero React re-renders
 * during loading) and performs a crisp 100% completion snap + gentle fade-out
 * the instant the workspace finishes mounting.
 */
export function WorkspaceTransitionTopBar() {
  const snapshot = useSyncExternalStore(
    subscribeWorkspaceProgress,
    getWorkspaceProgressSnapshot,
    getWorkspaceProgressSnapshot,
  );
  const [phase, setPhase] = useState<'idle' | 'active' | 'finishing'>('idle');
  const barRef = useRef<HTMLDivElement>(null);
  const wasActiveRef = useRef(false);

  useEffect(() => {
    if (snapshot.activeSuspenses > 0) {
      wasActiveRef.current = true;
      setPhase('active');
      const started = snapshot.startedAt || Date.now();
      let rafId = 0;

      const tick = () => {
        const pct = computeAsymptoticProgress(Date.now() - started, false);
        if (barRef.current) {
          barRef.current.style.transform = `scaleX(${pct / 100})`;
        }
        rafId = window.requestAnimationFrame(tick);
      };
      rafId = window.requestAnimationFrame(tick);
      return () => window.cancelAnimationFrame(rafId);
    }

    if (wasActiveRef.current) {
      wasActiveRef.current = false;
      setPhase('finishing');
      if (barRef.current) {
        barRef.current.style.transform = 'scaleX(1)';
      }
      const hideTimer = window.setTimeout(() => {
        setPhase('idle');
      }, 340);
      return () => window.clearTimeout(hideTimer);
    }
    return undefined;
  }, [snapshot.activeSuspenses, snapshot.startedAt, snapshot.burstId]);

  if (phase === 'idle') return null;

  return (
    <div
      className={`ws-global-progress${phase === 'finishing' ? ' is-finishing' : ''}`}
      aria-hidden="true"
    >
      <div
        ref={barRef}
        className="ws-global-progress-bar"
        style={{
          transform: phase === 'finishing' ? 'scaleX(1)' : 'scaleX(0.14)',
        }}
      />
    </div>
  );
}
