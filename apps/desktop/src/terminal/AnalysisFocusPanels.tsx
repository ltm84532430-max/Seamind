import { useRef, useState, type CSSProperties, type ReactNode } from 'react';
import {
  ANALYSIS_FOCUS_SNAP_THRESHOLD,
  clampFocusRatio,
  resizeAnalysisFocusSplit,
  toggleAnalysisFocusPane,
  type AnalysisFocusPane,
  type AnalysisFocusSplitState,
} from './analysis-focus-model';
import { LabExpandIcon, LabResetIcon } from './CodeLabIcons';

interface AnalysisFocusPanelsProps {
  active: boolean;
  topTabs: ReactNode;
  topContent: ReactNode;
  bottomTabs: ReactNode;
  bottomContent: ReactNode;
}

export function AnalysisFocusPanels({
  active,
  topTabs,
  topContent,
  bottomTabs,
  bottomContent,
}: AnalysisFocusPanelsProps) {
  const [split, setSplit] = useState<AnalysisFocusSplitState>({
    mode: 'split',
    topRatio: 46,
  });
  const [dragRatio, setDragRatio] = useState<number | null>(null);
  const rootRef = useRef<HTMLElement>(null);
  const pointerRef = useRef<number | null>(null);
  const snapPane =
    dragRatio === null
      ? null
      : dragRatio <= ANALYSIS_FOCUS_SNAP_THRESHOLD
        ? 'bottom'
        : dragRatio >= 100 - ANALYSIS_FOCUS_SNAP_THRESHOLD
          ? 'top'
          : null;

  const ratioAt = (clientY: number) => {
    const rect = rootRef.current?.getBoundingClientRect();
    return rect && rect.height > 0
      ? ((clientY - rect.top) / rect.height) * 100
      : split.topRatio;
  };

  const settle = (ratio: number) => {
    const next = resizeAnalysisFocusSplit(split, ratio);
    setSplit(next);
    setDragRatio(null);
    if (next.mode !== 'split') {
      requestAnimationFrame(() => {
        rootRef.current
          ?.querySelector<HTMLButtonElement>(
            `[data-focus-pane="${next.mode}"] .codelab-focus-expand-btn`,
          )
          ?.focus({ preventScroll: true });
      });
    }
  };

  const renderToggle = (pane: AnalysisFocusPane) => {
    const expanded = split.mode === pane;
    const label = expanded
      ? '退出全栏，恢复上下分屏（Esc）'
      : `${pane === 'top' ? '上方' : '下方'}窗口全栏显示`;
    return (
      <button
        type="button"
        className="codelab-focus-expand-btn"
        title={label}
        aria-label={label}
        aria-pressed={expanded}
        onClick={() =>
          setSplit((current) => toggleAnalysisFocusPane(current, pane))
        }
      >
        {expanded ? <LabResetIcon size={12} /> : <LabExpandIcon size={12} />}
        <span>{expanded ? '恢复分屏' : '全栏'}</span>
      </button>
    );
  };

  return (
    <aside
      ref={rootRef}
      className={`codelab-focus-right${dragRatio !== null ? ' is-resizing' : ''}`}
      data-layout={split.mode}
      aria-label="分析辅助面板"
      style={
        {
          '--analysis-top': `${clampFocusRatio(dragRatio ?? split.topRatio, 8, 92)}%`,
        } as CSSProperties
      }
      onKeyDown={(event) => {
        if (
          event.key === 'Escape' &&
          !event.defaultPrevented &&
          split.mode !== 'split'
        ) {
          event.preventDefault();
          event.stopPropagation();
          setSplit((current) => ({ ...current, mode: 'split' }));
        }
      }}
    >
      <div className="codelab-focus-top" data-focus-pane="top">
        <div className="codelab-focus-pane-header">
          <div
            className="codelab-focus-tabs"
            role="tablist"
            aria-label="分析辅助窗口"
          >
            {topTabs}
          </div>
          {renderToggle('top')}
        </div>
        <div className="codelab-focus-top-content">{topContent}</div>
      </div>
      <div
        className="codelab-focus-row-resizer"
        role="separator"
        aria-label="调整辅助窗口和图表区域高度"
        aria-description="向上或向下拖至边缘可全栏显示；方向键调整，Home 和 End 全栏显示，双击均分"
        aria-orientation="horizontal"
        tabIndex={active && split.mode === 'split' ? 0 : -1}
        aria-valuenow={Math.round(dragRatio ?? split.topRatio)}
        aria-valuemin={0}
        aria-valuemax={100}
        title="拖动调整上下分屏，拖至边缘全栏显示；双击均分"
        onPointerDown={(event) => {
          if (event.button !== 0) return;
          pointerRef.current = event.pointerId;
          event.currentTarget.setPointerCapture(event.pointerId);
          setDragRatio(split.topRatio);
          event.preventDefault();
        }}
        onPointerMove={(event) => {
          if (pointerRef.current !== event.pointerId) return;
          setDragRatio(clampFocusRatio(ratioAt(event.clientY), 0, 100));
        }}
        onPointerUp={(event) => {
          if (pointerRef.current !== event.pointerId) return;
          pointerRef.current = null;
          settle(ratioAt(event.clientY));
          if (event.currentTarget.hasPointerCapture(event.pointerId)) {
            event.currentTarget.releasePointerCapture(event.pointerId);
          }
        }}
        onPointerCancel={() => {
          pointerRef.current = null;
          setDragRatio(null);
        }}
        onLostPointerCapture={() => {
          pointerRef.current = null;
          setDragRatio(null);
        }}
        onDoubleClick={() => setSplit({ mode: 'split', topRatio: 50 })}
        onKeyDown={(event) => {
          if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
            event.preventDefault();
            settle(split.topRatio + (event.key === 'ArrowDown' ? 4 : -4));
          } else if (event.key === 'Home' || event.key === 'End') {
            event.preventDefault();
            settle(event.key === 'Home' ? 0 : 100);
          } else if (event.key === 'Enter') {
            event.preventDefault();
            setSplit({ mode: 'split', topRatio: 50 });
          }
        }}
      />
      <div className="lg-focus-bottom-wrap" data-focus-pane="bottom">
        <div className="codelab-focus-pane-header">
          <div
            className="lg-focus-bottom-tabs"
            role="tablist"
            aria-label="全屏分析可视化图谱切换"
          >
            {bottomTabs}
          </div>
          {renderToggle('bottom')}
        </div>
        <div className="lg-focus-bottom-body">{bottomContent}</div>
      </div>
      {snapPane && (
        <div className="codelab-focus-snap-hint" role="status">
          松开以全栏显示{snapPane === 'top' ? '上方窗口' : '下方窗口'}
        </div>
      )}
    </aside>
  );
}
