import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ProviderSettings, Theme } from '../../../app/app-storage';
import type { CodeLogicAnchorCellInput } from '../../logic-graph/domain/types';
import { StepThroughPanel } from '../../step-through/presentation/StepThroughPanel';
import { buildIdeFlowGraph, type FlowDirection } from './fast-flow-engine';
import {
  IdeLogicFlowCanvas,
  type IdeLogicCodeHighlight,
} from './IdeLogicFlowCanvas';
import './ide-logic-flow.css';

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

export const IdeLogicFlowDock = memo(function IdeLogicFlowDock({
  theme,
  provider,
  fileKey,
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
  const [direction, setDirection] = useState<FlowDirection>(readSavedDirection);
  const [cursorFollow, setCursorFollow] = useState<boolean>(readSavedFollow);
  const [collapsedIds, setCollapsedIds] = useState<Set<string>>(
    () => new Set(),
  );
  const [tutorOpen, setTutorOpen] = useState<boolean>(readSavedTutorOpen);

  // Instant parse on file switch; smooth 180ms debounce while typing in the same file
  const [debounced, setDebounced] = useState(() => ({
    fileKey,
    source,
    language,
    fileName,
  }));
  const lastKeyRef = useRef(fileKey);

  useEffect(() => {
    if (fileKey !== lastKeyRef.current) {
      lastKeyRef.current = fileKey;
      setCollapsedIds(new Set());
      setDebounced({ fileKey, source, language, fileName });
      return;
    }
    const timer = window.setTimeout(() => {
      setDebounced({ fileKey, source, language, fileName });
    }, 180);
    return () => window.clearTimeout(timer);
  }, [fileKey, source, language, fileName]);

  const graph = useMemo(() => {
    if (panelMode !== 'logic-graph') return null;
    return buildIdeFlowGraph({
      source: debounced.source,
      language: debounced.language,
      title: debounced.fileName,
      direction,
      collapsedContainerIds: collapsedIds,
    });
  }, [panelMode, debounced, direction, collapsedIds]);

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

  const handleToggleCursorFollow = useCallback(() => {
    setCursorFollow((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(CURSOR_FOLLOW_STORAGE_KEY, next ? '1' : '0');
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

  const handleSwitchMode = useCallback(
    (nextMode: 'logic-graph' | 'step-through') => {
      if (nextMode === panelMode) return;
      onHighlightCode(null, false, false);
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

  const isEmpty = debounced.source.trim().length === 0;
  const parseLabel =
    graph && graph.parseDurationMs < 1
      ? '<1ms'
      : graph
        ? `${graph.parseDurationMs.toFixed(1)}ms`
        : '';

  return (
    <section
      className="ilf-dock"
      data-theme={theme}
      aria-label="IDE 静态代码逻辑流面板"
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
              逻辑图
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={panelMode === 'step-through'}
              className={panelMode === 'step-through' ? 'is-active' : ''}
              onClick={() => handleSwitchMode('step-through')}
            >
              分步执行
            </button>
          </div>
          <span className="ilf-file-chip" title={fileName}>
            {fileName}
          </span>
        </div>

        <div className="ilf-header-right">
          {panelMode === 'logic-graph' && graph && (
            <>
              <span
                className="ilf-stat-badge"
                title={`静态控制流：${graph.nodes.length} 节点 · ${graph.edges.length} 连线 · 解析 ${parseLabel}`}
              >
                {graph.nodes.length} 节点 · {parseLabel}
              </span>
              <button
                type="button"
                className={`ilf-icon-btn${cursorFollow ? ' is-on' : ''}`}
                title={
                  cursorFollow
                    ? '光标联动已开启（编辑代码时自动指示当前节点）'
                    : '光标联动已关闭（点击开启）'
                }
                aria-pressed={cursorFollow}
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
                    r="4.6"
                    stroke="currentColor"
                    strokeWidth="1.4"
                  />
                  <path
                    d="M8 1.5V4M8 12V14.5M1.5 8H4M12 8H14.5"
                    stroke="currentColor"
                    strokeWidth="1.4"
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
      ) : isEmpty || !graph || graph.nodes.length === 0 ? (
        <div className="ilf-empty">
          <strong>暂无可解析的控制流节点</strong>
          <span>
            编写或打开 Python / JS / TS / C / C++ / Rust / Go / R
            代码后将自动生成静态逻辑图
          </span>
        </div>
      ) : (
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
      )}
    </section>
  );
});
