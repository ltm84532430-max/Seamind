import {
  lazy,
  Suspense,
  type KeyboardEvent as ReactKeyboardEvent,
  type MutableRefObject,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import type { ActiveWorkspace, Theme } from '../app/app-storage';
import type { TerminalCommandRequest } from '../stores/use-terminal-dock-store';
import type { PendingTerminalRawInput } from './TerminalPanel';

const TerminalPanel = lazy(() => import('./TerminalPanel'));

export interface TerminalDockHostProps {
  terminalOpen: boolean;
  runnerTerminalOpen: boolean;
  terminalRightActive: boolean;
  canDockTerminalRight: boolean;
  terminalWidth: number;
  terminalHeight: number;
  terminalSplitRatio: number;
  activeWorkspace: ActiveWorkspace;
  terminalFeedArticleTitle: string;
  libraryRootPath: string;
  theme: Theme;
  pendingTerminalCommand: TerminalCommandRequest | null;
  pendingTerminalRawInput: PendingTerminalRawInput | null;
  pendingRunnerCommand: TerminalCommandRequest | null;
  pendingRunnerRawInput: PendingTerminalRawInput | null;
  terminalCommandResultsRef: MutableRefObject<
    Map<string, (output: string) => void>
  >;
  onToggleDock: (nextDock: 'bottom' | 'right') => void;
  onTerminalWidthPointerDown: (e: ReactPointerEvent<HTMLDivElement>) => void;
  onTerminalWidthPointerMove: (e: ReactPointerEvent<HTMLDivElement>) => void;
  onTerminalWidthPointerUp: (e: ReactPointerEvent<HTMLDivElement>) => void;
  onTerminalWidthKeyDown: (e: ReactKeyboardEvent<HTMLDivElement>) => void;
  onTerminalResizePointerDown: (e: ReactPointerEvent<HTMLDivElement>) => void;
  onTerminalResizePointerMove: (e: ReactPointerEvent<HTMLDivElement>) => void;
  onTerminalResizePointerUp: (e: ReactPointerEvent<HTMLDivElement>) => void;
  onTerminalResizeKeyDown: (e: ReactKeyboardEvent<HTMLDivElement>) => void;
  onSplitDividerPointerDown: (e: ReactPointerEvent<HTMLDivElement>) => void;
  onCommandSubmitted: (id: string) => void;
  onRawInputSent: (id: string) => void;
  onCloseTerminal: () => void;
  onRunnerCommandSubmitted: (id: string) => void;
  onRunnerRawInputSent: (id: string) => void;
  onCloseRunner: () => void;
}

export function TerminalDockHost({
  terminalOpen,
  runnerTerminalOpen,
  terminalRightActive,
  canDockTerminalRight,
  terminalWidth,
  terminalHeight,
  terminalSplitRatio,
  activeWorkspace,
  terminalFeedArticleTitle,
  libraryRootPath,
  theme,
  pendingTerminalCommand,
  pendingTerminalRawInput,
  pendingRunnerCommand,
  pendingRunnerRawInput,
  terminalCommandResultsRef,
  onToggleDock,
  onTerminalWidthPointerDown,
  onTerminalWidthPointerMove,
  onTerminalWidthPointerUp,
  onTerminalWidthKeyDown,
  onTerminalResizePointerDown,
  onTerminalResizePointerMove,
  onTerminalResizePointerUp,
  onTerminalResizeKeyDown,
  onSplitDividerPointerDown,
  onCommandSubmitted,
  onRawInputSent,
  onCloseTerminal,
  onRunnerCommandSubmitted,
  onRunnerRawInputSent,
  onCloseRunner,
}: TerminalDockHostProps) {
  if (!terminalOpen && !runnerTerminalOpen) return null;

  const feedNoteText =
    activeWorkspace === 'feed'
      ? `当前文章：${terminalFeedArticleTitle || '请在左侧选择文章'}。启动 AI CLI 后，可调用 rss_get_current_article 读取订阅源正文并分析，也可调用 rss_add_subscription 添加订阅。`
      : undefined;

  const handleCommandOutput = (id: string, output: string) => {
    const callback = terminalCommandResultsRef.current.get(id);
    if (!callback) return;
    terminalCommandResultsRef.current.delete(id);
    callback(output);
  };

  return (
    <section
      className={`seamind-terminal-drawer${terminalRightActive ? ' is-right' : ''}`}
      aria-label="全局终端抽屉"
    >
      <div
        className="terminal-drawer-resize-handle"
        role="separator"
        aria-label={terminalRightActive ? '调整终端宽度' : '调整终端高度'}
        aria-orientation={terminalRightActive ? 'vertical' : 'horizontal'}
        aria-valuemin={terminalRightActive ? 320 : 160}
        aria-valuemax={
          terminalRightActive
            ? Math.round(window.innerWidth * 0.62)
            : Math.round(window.innerHeight * 0.72)
        }
        aria-valuenow={terminalRightActive ? terminalWidth : terminalHeight}
        aria-controls="seamind-terminal-panel"
        tabIndex={0}
        onPointerDown={
          terminalRightActive
            ? onTerminalWidthPointerDown
            : onTerminalResizePointerDown
        }
        onPointerMove={
          terminalRightActive
            ? onTerminalWidthPointerMove
            : onTerminalResizePointerMove
        }
        onPointerUp={
          terminalRightActive
            ? onTerminalWidthPointerUp
            : onTerminalResizePointerUp
        }
        onPointerCancel={
          terminalRightActive
            ? onTerminalWidthPointerUp
            : onTerminalResizePointerUp
        }
        onKeyDown={
          terminalRightActive ? onTerminalWidthKeyDown : onTerminalResizeKeyDown
        }
        title={
          terminalRightActive
            ? '拖动调整宽度；方向键微调；Home 恢复默认宽度'
            : '拖动调整高度；方向键微调；Home 恢复默认高度'
        }
      />
      <div id="seamind-terminal-panel" className="terminal-global-panel">
        <Suspense
          fallback={
            <div className="seamind-terminal-loading">正在加载终端…</div>
          }
        >
          {terminalOpen && runnerTerminalOpen ? (
            <div className="terminal-split-container">
              <div
                className="terminal-split-pane terminal-split-pane-top"
                style={{ height: `${terminalSplitRatio * 100}%` }}
              >
                <TerminalPanel
                  key={`ai-terminal-${libraryRootPath || 'default'}`}
                  title="AI · 终端"
                  noteText={feedNoteText}
                  cwd={libraryRootPath}
                  theme={theme}
                  dock={terminalRightActive ? 'right' : 'bottom'}
                  canDockRight={canDockTerminalRight}
                  onToggleDock={() =>
                    onToggleDock(terminalRightActive ? 'bottom' : 'right')
                  }
                  pendingCommand={pendingTerminalCommand}
                  pendingRawInput={pendingTerminalRawInput}
                  onCommandSubmitted={onCommandSubmitted}
                  onRawInputSent={onRawInputSent}
                  onCommandOutput={handleCommandOutput}
                  onClose={onCloseTerminal}
                />
              </div>
              <div
                className="terminal-split-horizontal-divider"
                role="separator"
                aria-orientation="horizontal"
                onPointerDown={onSplitDividerPointerDown}
                title="上下拖动调整 AI 终端与代码运行终端的高度比例"
              >
                <div className="terminal-split-divider-handle" />
              </div>
              <div
                className="terminal-split-pane terminal-split-pane-bottom"
                style={{ height: `${(1 - terminalSplitRatio) * 100}%` }}
              >
                <TerminalPanel
                  key={`runner-terminal-${libraryRootPath || 'default'}`}
                  title="代码运行 · C/C++"
                  badge="C RUNNER"
                  hideCliButtons
                  hideDockButton
                  noteText="已就绪 C/C++ 运行环境。支持实时交互、scanf 输入与单步执行。"
                  cwd={libraryRootPath}
                  theme={theme}
                  dock={terminalRightActive ? 'right' : 'bottom'}
                  canDockRight={canDockTerminalRight}
                  onToggleDock={() => {}}
                  pendingCommand={pendingRunnerCommand}
                  pendingRawInput={pendingRunnerRawInput}
                  onCommandSubmitted={onRunnerCommandSubmitted}
                  onRawInputSent={onRunnerRawInputSent}
                  onCommandOutput={() => {}}
                  onClose={onCloseRunner}
                />
              </div>
            </div>
          ) : terminalOpen ? (
            <TerminalPanel
              key={libraryRootPath || 'default-terminal-directory'}
              noteText={feedNoteText}
              cwd={libraryRootPath}
              theme={theme}
              dock={terminalRightActive ? 'right' : 'bottom'}
              canDockRight={canDockTerminalRight}
              onToggleDock={() =>
                onToggleDock(terminalRightActive ? 'bottom' : 'right')
              }
              pendingCommand={pendingTerminalCommand}
              pendingRawInput={pendingTerminalRawInput}
              onCommandSubmitted={onCommandSubmitted}
              onRawInputSent={onRawInputSent}
              onCommandOutput={handleCommandOutput}
              onClose={onCloseTerminal}
            />
          ) : (
            <TerminalPanel
              key={`runner-terminal-${libraryRootPath || 'default'}`}
              title="代码运行 · C/C++"
              badge="C RUNNER"
              hideCliButtons
              hideDockButton
              noteText="已就绪 C/C++ 运行环境。支持实时交互、scanf 输入与单步执行。"
              cwd={libraryRootPath}
              theme={theme}
              dock={terminalRightActive ? 'right' : 'bottom'}
              canDockRight={canDockTerminalRight}
              onToggleDock={() =>
                onToggleDock(terminalRightActive ? 'bottom' : 'right')
              }
              pendingCommand={pendingRunnerCommand}
              pendingRawInput={pendingRunnerRawInput}
              onCommandSubmitted={onRunnerCommandSubmitted}
              onRawInputSent={onRunnerRawInputSent}
              onCommandOutput={() => {}}
              onClose={onCloseRunner}
            />
          )}
        </Suspense>
      </div>
    </section>
  );
}
