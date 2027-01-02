import { memo, useCallback, useEffect, useMemo, useState } from 'react';
import type { ProviderSettings, Theme } from '../../../app/app-storage';
import type { CodeLogicAnchorCellInput } from '../../logic-graph/domain/types';
import {
  analyzeFlow,
  buildFlowSteps,
  scopeAtLine,
  type FlowScope,
} from './flow-overview';
import { FlowOverview, type FlowView } from './FlowOverview';
import {
  StepThroughPanel,
  type EditorReplay,
} from '../../step-through/presentation/StepThroughPanel';
import { buildIdeFlowGraph, type FlowDirection } from './fast-flow-engine';
import {
  IdeLogicFlowCanvas,
  type IdeLogicCodeHighlight,
} from './IdeLogicFlowCanvas';
import './ide-logic-flow.css';
import './flow-overview.css';

const DIRECTION_STORAGE_KEY = 'seamind:ide-logic-flow-dir:v1';
const CURSOR_FOLLOW_STORAGE_KEY = 'seamind:ide-logic-flow-follow:v1';
const TUTOR_OPEN_STORAGE_KEY = 'seamind:step-tutor:open:v1';

function readSavedDirection(): FlowDirection {
  if (typeof localStorage === 'undefined') return 'TB';
  try {
    const raw = localStorage.getItem(DIRECTION_STORAGE_KEY);
    if (raw === 'LR' || raw === 'TB') return raw;
  } catch {
    // ignore storage errors
  }
  return 'TB';
}

function readSavedFollow(): boolean {
  if (typeof localStorage === 'undefined') return true;
  try {
    const raw = localStorage.getItem(CURSOR_FOLLOW_STORAGE_KEY);
    if (raw === '0') return false;
  } catch {
    // ignore storage errors
  }
  return true;
}

function readSavedTutorOpen(): boolean {
  if (typeof localStorage === 'undefined') return false;
  try {
    const raw = localStorage.getItem(TUTOR_OPEN_STORAGE_KEY);
    return raw === '1' || raw === 'true';
  } catch {
    return false;
  }
}

export interface IdeLogicFlowStepThroughProps {
  tabId: string;
  ownerKey: string | null;
  ownerPrefix: string | null;
  cells: readonly CodeLogicAnchorCellInput[];
  activeCursorCellId: string | null;
  scopeCellId: string | null;
  maximized: boolean;
}

export interface IdeLogicFlowDockProps {
  theme: Theme;
  provider?: ProviderSettings;
  fileKey: string;
  fileName: string;
  language: string;
  source: string;
  cursorLine: number | null;
  panelMode: 'logic-graph' | 'step-through';
  onPanelModeChange: (mode: 'logic-graph' | 'step-through') => void;
  onHighlightCode: (
    payload: Omit<IdeLogicCodeHighlight, 'nonce'> | null,
    scroll: boolean,
    focusEditor: boolean,
  ) => void;
  onClose: () => void;
  stepThrough: IdeLogicFlowStepThroughProps;
}

export const IdeLogicFlowDock = memo(function IdeLogicFlowDock(
  props: IdeLogicFlowDockProps,
) {
  return <FileLogicDock key={props.fileKey} {...props} />;
});

function FileLogicDock({
  theme,
  provider,
  fileName,
  language,
  source,
  cursorLine,
  panelMode,
  onPanelModeChange,
  onHighlightCode,
  onClose,
  stepThrough,
}: IdeLogicFlowDockProps) {
  const [cursorFollow, setCursorFollow] = useState(readSavedFollow);
  const [pinnedId, setPinnedId] = useState<string | null>(null);
  const [view, setView] = useState<FlowView>('思路');
  const [tutorOpen, setTutorOpen] = useState(readSavedTutorOpen);
  const [debounced, setDebounced] = useState(source);
  const [replay, setReplay] = useState<EditorReplay>();
  const [playingPath, setPlayingPath] = useState(false);
  const supported = /^(python|py|c|cpp|c\+\+|cc|cxx)$/i.test(language);
  const validReplay =
    supported && replay?.trace.source === source ? replay : undefined;

  useEffect(() => {
    setReplay(undefined);
    setPlayingPath(false);
    const timer = window.setTimeout(() => setDebounced(source), 180);
    return () => window.clearTimeout(timer);
  }, [source, language]);

  const model = useMemo(
    () =>
      panelMode === 'logic-graph'
        ? analyzeFlow(debounced, language, fileName)
        : null,
    [debounced, language, fileName, panelMode],
  );
  const activeReplay = playingPath ? validReplay : undefined;
  const current = activeReplay?.trace.steps[activeReplay.index];
  const trackedLine =
    current && activeReplay
      ? current.line > 0 && current.line <= activeReplay.trace.userLineCount
        ? current.line
        : null
      : cursorLine;
  const following = cursorFollow && !pinnedId;
  const scope = useMemo(
    () =>
      model &&
      (activeReplay || following
        ? scopeAtLine(model.scopes, trackedLine)
        : (model.scopes.find((s) => s.id === pinnedId) ?? model.root)),
    [model, trackedLine, following, pinnedId, activeReplay],
  );
  const steps = useMemo(() => (scope ? buildFlowSteps(scope) : []), [scope]);
  const headerStatLabel = useMemo(() => {
    if (!model || !scope) return '';
    const defCount = Math.max(0, model.scopes.length - 1);
    const coreSteps =
      steps.length > 1 && steps.at(-1)?.terminal
        ? steps.length - 1
        : steps.length;
    if (scope.kind === 'class') {
      const methodCount = model.scopes.filter(
        (s) => s.parentId === scope.id,
      ).length;
      return `${methodCount} 方法 · ${defCount} 定义`;
    }
    if (scope.kind === 'function') {
      const lineCount = Math.max(1, scope.endLine - scope.startLine + 1);
      return `${coreSteps} 步 · ${lineCount} 行`;
    }
    return `${coreSteps} 步 · ${defCount} 定义`;
  }, [model, scope, steps]);
  function selectScope(next: FlowScope) {
    setPlayingPath(false);
    setPinnedId(next.id);
    setView('思路');
    if (next.kind === 'file') onHighlightCode(null, false, false);
    else
      onHighlightCode(
        {
          startLine: next.startLine,
          endLine: next.startLine,
          label: next.name,
          mode: 'selected',
        },
        true,
        false,
      );
  }
  function handleToggleCursorFollow() {
    setPlayingPath(false);
    setPinnedId(following ? (scope?.id ?? null) : null);
    setCursorFollow(!following);
    try {
      localStorage.setItem(CURSOR_FOLLOW_STORAGE_KEY, following ? '0' : '1');
    } catch {
      /* storage unavailable */
    }
  }
  function seekReplay(index: number | null) {
    if (!validReplay) return;
    if (index === null) {
      setPlayingPath(false);
      onHighlightCode(null, false, false);
      return;
    }
    const item = validReplay.trace.steps[index];
    if (!item) return;
    setReplay({ ...validReplay, index });
    setPlayingPath(true);
    setView('思路');
    onHighlightCode(
      item.line > 0 && item.line <= validReplay.trace.userLineCount
        ? {
            startLine: item.line,
            endLine: item.line,
            mode: 'selected',
            label: '追踪 · ' + (index + 1),
          }
        : null,
      true,
      false,
    );
  }

  const handleSwitchMode = useCallback(
    (nextMode: 'logic-graph' | 'step-through') => {
      if (nextMode === panelMode) return;
      onHighlightCode(null, false, false);
      setPlayingPath(false);
      onPanelModeChange(nextMode);
    },
    [onHighlightCode, onPanelModeChange, panelMode],
  );

  const handleChangeTutor = useCallback((open: boolean) => {
    setTutorOpen(open);
    try {
      localStorage.setItem(TUTOR_OPEN_STORAGE_KEY, open ? '1' : '0');
    } catch {
      // ignore storage errors
    }
  }, []);

  return (
    <section
      className="ilf-dock"
      data-theme={theme}
      aria-label="IDE 代码逻辑图"
    >
      <header className="ilf-header">
        <div className="ilf-header-left">
          <div className="ilf-mode-tabs" role="tablist" aria-label="视图模式">
            <button
              type="button"
              role="tab"
              aria-selected={panelMode === 'logic-graph'}
              className={panelMode === 'logic-graph' ? 'is-active' : ''}
              onClick={() => handleSwitchMode('logic-graph')}
            >
              <svg
                width="12"
                height="12"
                viewBox="0 0 16 16"
                fill="none"
                aria-hidden="true"
              >
                <rect
                  x="2"
                  y="2.2"
                  width="5"
                  height="3.4"
                  rx="1"
                  stroke="currentColor"
                  strokeWidth="1.35"
                />
                <rect
                  x="9"
                  y="10.4"
                  width="5"
                  height="3.4"
                  rx="1"
                  stroke="currentColor"
                  strokeWidth="1.35"
                />
                <path
                  d="M4.5 5.6V8.2C4.5 9.1 5.2 9.8 6.1 9.8H9.9C10.8 9.8 11.5 10.1 11.5 10.4"
                  stroke="currentColor"
                  strokeWidth="1.35"
                  strokeLinecap="round"
                />
              </svg>
              <span>逻辑图</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={panelMode === 'step-through'}
              className={panelMode === 'step-through' ? 'is-active' : ''}
              onClick={() => handleSwitchMode('step-through')}
            >
              <svg
                width="12"
                height="12"
                viewBox="0 0 16 16"
                fill="none"
                aria-hidden="true"
              >
                <path
                  d="M4.5 3.2L12.2 8L4.5 12.8V3.2Z"
                  stroke="currentColor"
                  strokeWidth="1.35"
                  strokeLinejoin="round"
                />
              </svg>
              <span>分步执行</span>
            </button>
          </div>
          {panelMode === 'step-through' && (
            <span className="ilf-file-chip" title={fileName}>
              {fileName}
            </span>
          )}
        </div>

        <div className="ilf-header-right">
          {model && scope && (
            <>
              <span className="ilf-stat-badge" title="当前作用域的静态结构统计">
                {headerStatLabel}
              </span>
              <button
                type="button"
                className={`ilf-icon-btn${following ? ' is-on' : ''}`}
                title={
                  following
                    ? '光标联动已开启（移动光标自动聚焦对应节点）'
                    : '光标联动已关闭（点击开启自动跟随）'
                }
                aria-pressed={following}
                onClick={handleToggleCursorFollow}
              >
                <svg
                  width="13"
                  height="13"
                  viewBox="0 0 16 16"
                  fill="none"
                  aria-hidden="true"
                >
                  <circle
                    cx="8"
                    cy="8"
                    r="4.4"
                    stroke="currentColor"
                    strokeWidth="1.4"
                  />
                  <circle cx="8" cy="8" r="1.4" fill="currentColor" />
                  <path
                    d="M8 1.5V3.6M8 12.4V14.5M1.5 8H3.6M12.4 8H14.5"
                    stroke="currentColor"
                    strokeWidth="1.35"
                    strokeLinecap="round"
                  />
                </svg>
              </button>
            </>
          )}

          <button
            type="button"
            className="ilf-icon-btn"
            aria-label="收起逻辑图面板"
            title="收起逻辑图面板"
            onClick={onClose}
          >
            <svg
              width="12"
              height="12"
              viewBox="0 0 14 14"
              fill="none"
              aria-hidden="true"
            >
              <path
                d="M3.2 3.2L10.8 10.8M10.8 3.2L3.2 10.8"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
              />
            </svg>
          </button>
        </div>
      </header>

      {panelMode === 'step-through' ? (
        <StepThroughPanel
          key={`${stepThrough.tabId}:${stepThrough.ownerKey ?? ''}`}
          initialEditorReplay={validReplay}
          onEditorReplay={supported ? setReplay : undefined}
          provider={provider}
          tutorOpen={tutorOpen}
          onTutorOpen={handleChangeTutor}
          maximized={stepThrough.maximized}
          tabId={stepThrough.tabId}
          ownerPrefix={stepThrough.ownerPrefix}
          cells={stepThrough.cells}
          activeCursorCellId={stepThrough.activeCursorCellId}
          scopeCellId={stepThrough.scopeCellId}
        />
      ) : !model || !scope || !model.root.body.length ? (
        <div className="ilf-empty">
          <div className="ilf-empty-mark" aria-hidden="true">
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none">
              <rect
                x="3.5"
                y="3.5"
                width="7.5"
                height="5"
                rx="1.5"
                stroke="currentColor"
                strokeWidth="1.4"
              />
              <rect
                x="13"
                y="15.5"
                width="7.5"
                height="5"
                rx="1.5"
                stroke="currentColor"
                strokeWidth="1.4"
              />
              <path
                d="M7.25 8.5V12.2C7.25 13.4 8.2 14.3 9.4 14.3H14.6C15.8 14.3 16.75 14.8 16.75 15.5"
                stroke="currentColor"
                strokeWidth="1.4"
                strokeLinecap="round"
              />
            </svg>
          </div>
          <strong>暂无可展示的逻辑步骤</strong>
          <span>
            编写类、函数或可执行语句后，这里将实时呈现结构化编程思路图
          </span>
        </div>
      ) : (
        <FlowOverview
          model={model}
          scope={scope}
          steps={steps}
          view={view}
          cursorLine={trackedLine}
          follow={following || !!activeReplay}
          onView={setView}
          onScope={selectScope}
          onHighlightCode={onHighlightCode}
          replay={validReplay}
          replayActive={!!activeReplay}
          onSeek={seekReplay}
          source={debounced}
          language={language}
          provider={provider}
        >
          {view === '细节' && (
            <DetailGraph
              key={scope.id}
              scope={scope}
              language={language}
              cursorLine={trackedLine}
              cursorFollow={following}
              onHighlightCode={onHighlightCode}
            />
          )}
        </FlowOverview>
      )}
    </section>
  );
}

function DetailGraph({
  scope,
  language,
  onHighlightCode,
  cursorLine,
  cursorFollow,
}: Pick<
  IdeLogicFlowDockProps,
  'language' | 'onHighlightCode' | 'cursorLine'
> & { scope: FlowScope; cursorFollow: boolean }) {
  const [direction, setDirection] = useState<FlowDirection>(readSavedDirection);
  const [collapsedIds, setCollapsedIds] = useState<Set<string>>(
    () => new Set(),
  );
  const graph = useMemo(
    () =>
      buildIdeFlowGraph({
        statements: scope.body.filter((st) => st.type !== 'func'),
        source: '',
        language,
        title: scope.name,
        direction,
        collapsedContainerIds: collapsedIds,
      }),
    [scope, language, direction, collapsedIds],
  );
  const handleToggleDirection = useCallback(() => {
    setDirection((prev) => {
      const next: FlowDirection = prev === 'TB' ? 'LR' : 'TB';
      try {
        localStorage.setItem(DIRECTION_STORAGE_KEY, next);
      } catch {
        // ignore
      }
      return next;
    });
  }, []);

  const handleToggleContainerCollapse = useCallback((containerId: string) => {
    setCollapsedIds((prev) => {
      const next = new Set(prev);
      if (next.has(containerId)) next.delete(containerId);
      else next.add(containerId);
      return next;
    });
  }, []);

  const handleToggleAllContainers = useCallback(
    (collapse: boolean) => {
      if (!graph) return;
      if (!collapse) {
        setCollapsedIds(new Set());
        return;
      }
      setCollapsedIds(new Set(graph.containers.map((c) => c.id)));
    },
    [graph],
  );

  const handleResetLayout = useCallback(() => {
    setCollapsedIds(new Set());
  }, []);

  if (!graph.nodes.length)
    return (
      <div className="ilf-empty">该范围没有独立的控制流，请选择具体函数</div>
    );
  return (
    <IdeLogicFlowCanvas
      graph={graph}
      cursorLine={cursorLine}
      cursorFollow={cursorFollow}
      onHighlightCode={onHighlightCode}
      onToggleContainerCollapse={handleToggleContainerCollapse}
      onToggleAllContainers={handleToggleAllContainers}
      onToggleDirection={handleToggleDirection}
      onResetLayout={handleResetLayout}
    />
  );
}
