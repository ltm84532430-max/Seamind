import {
  lazy,
  Suspense,
  useEffect,
  useMemo,
  useRef,
  type CSSProperties,
} from 'react';
import {
  getCurrentWebviewWindow,
  WebviewWindow,
} from '@tauri-apps/api/webviewWindow';
import 'katex/dist/katex.min.css';
import './ebook/ebook-workspace.css';
import './player/player-workspace.css';

import { readActiveWorkspace } from './app/app-storage';
import {
  closeDetachedWorkspaceWindow,
  focusDetachedWorkspaceWindow,
  publishWorkspaceDetachEvent,
  type StandaloneWorkspaceTarget,
} from './app/workspace-window';
import { useWorkspaceStore } from './stores/use-workspace-store';
import { AppStatusBar } from './app/AppStatusBar';
import { CategoryDialog } from './app/modals/CategoryDialog';
import { DocumentHistoryModal } from './app/modals/DocumentHistoryModal';
import { GlobalProposalModals } from './app/modals/GlobalProposalModals';
import { SettingsModal } from './app/modals/SettingsModal';
import { NotebookLmHost } from './notebooklm/NotebookLmHost';
import { TerminalCommandConfirmModal } from './app/modals/TerminalCommandConfirmModal';
import { PrimaryNavRail } from './app/PrimaryNavRail';
import { SlimUtilityBar } from './app/SlimUtilityBar';
import { useAppController } from './app/useAppController';
import { WorkspaceTransitionTopBar } from './app/WorkspaceLoadingStage';
import { startIdleWorkspaceWarmup } from './app/workspace-preloader';
import { WorkspaceStagesSection } from './app/WorkspaceStagesSection';
import {
  BookReaderSplitDocks,
  BookReaderStage,
} from './ebook/BookReaderSection';
import { FeedAudioProvider } from './feed/FeedAudioEngine';
import { GlobalMediaProvider } from './media/global-media-store';
import { AiCreateMapDialog } from './mindmap/dialogs/AiCreateMapDialog';
import { HtmlPreviewDrawer } from './mindmap/dialogs/HtmlPreviewDrawer';
import { NodeNoteDialog } from './mindmap/dialogs/NodeNoteDialog';
import { VideoEmbedDialog } from './mindmap/dialogs/VideoEmbedDialog';
import {
  MindmapOverlaysSection,
  MindmapWorkspaceSection,
} from './mindmap/MindmapWorkspaceSection';
import PetStageOverlay from './pet/PetStageOverlay';
import { usePreferencesStore } from './stores/use-preferences-store';
import InstallerComponentSetup from './system/InstallerComponentSetup';
import { TerminalDockHost } from './system/TerminalDockHost';
import { setLogicGraphSplitBottomPct } from './terminal/logic-graph/application/logic-graph-bus';
import { resolveThemeTokens } from './ui/theme-engine';

const YouTubePlayerDialog = lazy(() => import('./player/YouTubePlayerDialog'));
const CodeLogicDockPanel = lazy(() =>
  import('./terminal/logic-graph/presentation/CodeLogicDockPanel').then(
    (m) => ({ default: m.CodeLogicDockPanel }),
  ),
);

export default function App({
  standaloneWorkspace = null,
}: {
  standaloneWorkspace?: StandaloneWorkspaceTarget | null;
}) {
  return (
    <GlobalMediaProvider
      initialWorkspace={standaloneWorkspace?.workspace ?? readActiveWorkspace()}
    >
      <FeedAudioProvider>
        <AppShell standaloneWorkspace={standaloneWorkspace} />
      </FeedAudioProvider>
    </GlobalMediaProvider>
  );
}

function AppShell({
  standaloneWorkspace,
}: {
  standaloneWorkspace: StandaloneWorkspaceTarget | null;
}) {
  const {
    shell,
    navRail,
    slimBar,
    mindmap,
    bookReader,
    workspaceStages,
    terminalDock,
    statusBar,
    mindmapOverlays,
    overlays,
    logicDock,
    petOverlay,
  } = useAppController({ standaloneWorkspace });

  const reattachEmittedRef = useRef(false);
  const clearWorkspaceDetached = useWorkspaceStore(
    (s) => s.clearWorkspaceDetached,
  );

  useEffect(() => {
    if (standaloneWorkspace) return undefined;
    return startIdleWorkspaceWarmup();
  }, [standaloneWorkspace]);

  useEffect(() => {
    if (!standaloneWorkspace) return;
    reattachEmittedRef.current = false;
    const emitReattach = () => {
      if (reattachEmittedRef.current) return;
      reattachEmittedRef.current = true;
      publishWorkspaceDetachEvent({
        type: 'reattach',
        key: standaloneWorkspace.key,
        workspace: standaloneWorkspace.workspace,
        knowledgeGraph: standaloneWorkspace.knowledgeGraph,
        ts: Date.now(),
      });
    };

    window.addEventListener('beforeunload', emitReattach);
    window.addEventListener('pagehide', emitReattach);
    return () => {
      window.removeEventListener('beforeunload', emitReattach);
      window.removeEventListener('pagehide', emitReattach);
    };
  }, [standaloneWorkspace]);

  const handleReturnStandaloneToMain = async () => {
    if (!standaloneWorkspace) return;
    reattachEmittedRef.current = true;
    publishWorkspaceDetachEvent({
      type: 'reattach',
      key: standaloneWorkspace.key,
      workspace: standaloneWorkspace.workspace,
      knowledgeGraph: standaloneWorkspace.knowledgeGraph,
      ts: Date.now(),
    });
    void WebviewWindow.getByLabel('main')
      .then((mainWin) => mainWin?.setFocus())
      .catch(() => undefined);
    try {
      const currentWin = getCurrentWebviewWindow();
      try {
        await currentWin.destroy();
        return;
      } catch {
        await currentWin.close();
        return;
      }
    } catch {
      try {
        window.close();
      } catch {
        // ignore
      }
    }
  };

  const themePalette = usePreferencesStore((s) => s.themePalette);
  const themeVars = useMemo(
    () => resolveThemeTokens(themePalette).cssVars as CSSProperties,
    [themePalette],
  );
  const mergedShellStyle = useMemo(
    () => ({ ...themeVars, ...shell.shellStyle }) as CSSProperties,
    [themeVars, shell.shellStyle],
  );

  return (
    <div
      className={`app-frame${standaloneWorkspace ? ' is-standalone-workspace' : ''}`}
      data-theme={shell.theme}
      data-theme-preset={themePalette.presetId}
      data-theme-base={themePalette.baseId}
      data-theme-accent={themePalette.accentId}
      data-theme-pairing={themePalette.surfacePairing ?? 'balanced'}
      data-theme-border={themePalette.borderContrast ?? 'standard'}
      style={themeVars}
    >
      {!standaloneWorkspace && <PrimaryNavRail {...navRail} />}
      <main
        ref={shell.appShellRef}
        className={shell.shellClassName}
        data-theme={shell.theme}
        data-theme-preset={themePalette.presetId}
        data-theme-base={themePalette.baseId}
        data-theme-accent={themePalette.accentId}
        data-theme-pairing={themePalette.surfacePairing ?? 'balanced'}
        data-theme-border={themePalette.borderContrast ?? 'standard'}
        data-map-style={shell.mindmapStyle}
        data-sync-preview-media={shell.syncPreviewMedia ? 'true' : undefined}
        style={mergedShellStyle}
      >
        <WorkspaceTransitionTopBar />
        {standaloneWorkspace ? (
          <header className="standalone-ws-bar">
            <div className="standalone-ws-bar-left">
              <span className="standalone-ws-badge">独立窗口</span>
              <strong className="standalone-ws-title">
                {standaloneWorkspace.label}
              </strong>
              <span className="standalone-ws-hint">
                关闭窗口或点击右侧按钮即可自动归位并保留状态
              </span>
            </div>
            <button
              type="button"
              className="standalone-ws-return-btn"
              onClick={() => void handleReturnStandaloneToMain()}
            >
              ← 归位主窗口
            </button>
          </header>
        ) : (
          <InstallerComponentSetup />
        )}
        {shell.agentBridgeError ? (
          <p className="agent-bridge-error" role="alert">
            {shell.agentBridgeError}
          </p>
        ) : null}

        {!standaloneWorkspace && <SlimUtilityBar {...slimBar} />}

        <MindmapWorkspaceSection {...mindmap} />
        <BookReaderStage {...bookReader} />
        <WorkspaceStagesSection {...workspaceStages} />
        {!standaloneWorkspace && shell.activeDetachedOverlay && (
          <div
            className="detached-ws-placeholder"
            role="region"
            aria-label="已拆分为独立窗口"
          >
            <div className="detached-ws-card">
              <span className="detached-ws-pill">独立窗口分屏中</span>
              <h3>「{shell.activeDetachedOverlay.label}」已在独立窗口运行</h3>
              <p>
                可在左侧点击其他标签页同时对照浏览；关闭独立窗口或点击下方按钮即可自动归位并保留当前状态。
              </p>
              <div className="detached-ws-actions">
                <button
                  type="button"
                  className="detached-ws-btn is-primary"
                  onClick={() => {
                    if (shell.activeDetachedOverlay) {
                      void focusDetachedWorkspaceWindow(
                        shell.activeDetachedOverlay.key,
                      );
                    }
                  }}
                >
                  聚焦独立窗口
                </button>
                <button
                  type="button"
                  className="detached-ws-btn"
                  onClick={() => {
                    const entry = shell.activeDetachedOverlay;
                    if (!entry) return;
                    void closeDetachedWorkspaceWindow(entry.key).finally(() => {
                      clearWorkspaceDetached(entry.key, {
                        restoreActive: true,
                      });
                      shell.onRefreshLibraryForDockReturn();
                    });
                  }}
                >
                  收回主窗口
                </button>
              </div>
            </div>
          </div>
        )}
        {!standaloneWorkspace && <TerminalDockHost {...terminalDock} />}
        {!standaloneWorkspace && <BookReaderSplitDocks {...bookReader} />}
        {!standaloneWorkspace && <AppStatusBar {...statusBar} />}

        {overlays.bookDropKind && (
          <div className="epub-drop-overlay" role="status" aria-live="polite">
            <div>
              <strong>
                {overlays.bookDropKind === 'books'
                  ? '添加电子书到书架'
                  : '导入 EPUB 目录'}
              </strong>
              <span>
                {overlays.bookDropKind === 'books'
                  ? '松开鼠标，将 EPUB 或 PDF 保存到当前书架'
                  : '松开鼠标，解析目录并生成 Markdown 草稿'}
              </span>
            </div>
          </div>
        )}

        {overlays.libraryError && (
          <div className="library-error" role="alert">
            <span>{overlays.libraryError}</span>
            <button
              type="button"
              onClick={overlays.clearLibraryError}
              aria-label="关闭提示"
            >
              ×
            </button>
          </div>
        )}

        <DocumentHistoryModal {...overlays.history} />
        <HtmlPreviewDrawer {...overlays.htmlPreview} />

        {overlays.youtubePreview && (
          <Suspense fallback={null}>
            <YouTubePlayerDialog
              selection={overlays.youtubePreview}
              onClose={overlays.closeYouTubePreview}
            />
          </Suspense>
        )}

        <AiCreateMapDialog {...overlays.aiCreateMap} />
        <CategoryDialog {...overlays.categoryDialog} />
        <SettingsModal {...overlays.settingsModal} />
        <VideoEmbedDialog {...overlays.videoEmbed} />
        <NodeNoteDialog {...overlays.nodeNote} />
        <GlobalProposalModals {...overlays.cliProposal} />
        <NotebookLmHost {...overlays.notebookLm} />
        <TerminalCommandConfirmModal {...overlays.terminalCommandConfirm} />
        <MindmapOverlaysSection {...mindmapOverlays} />

        {!standaloneWorkspace && logicDock.visible && (
          <div
            className="lg-app-secondary-dock"
            aria-label="右侧下窗口 · 代码逻辑交互图"
          >
            <div
              className="lg-split-resizer-h"
              role="separator"
              aria-orientation="horizontal"
              aria-label="拖动调整右侧上下窗口高度"
              onPointerDown={(event) => {
                event.currentTarget.setPointerCapture(event.pointerId);
                event.preventDefault();
              }}
              onPointerMove={(event) => {
                if (!event.currentTarget.hasPointerCapture(event.pointerId))
                  return;
                const rect = shell.appShellRef.current?.getBoundingClientRect();
                if (rect && rect.height > 80) {
                  const bodyBottom = rect.bottom - 29;
                  const bodyHeight = Math.max(
                    200,
                    bodyBottom - (rect.top + 36),
                  );
                  setLogicGraphSplitBottomPct(
                    ((bodyBottom - event.clientY) / bodyHeight) * 100,
                  );
                }
              }}
            />
            <Suspense fallback={null}>
              <CodeLogicDockPanel
                theme={logicDock.theme}
                hostSlot="app-secondary-bottom"
                provider={logicDock.provider}
              />
            </Suspense>
          </div>
        )}

        {!standaloneWorkspace && petOverlay.visible && (
          <PetStageOverlay
            rootRef={petOverlay.rootRef}
            catPrefs={petOverlay.catPrefs}
            dogPrefs={petOverlay.dogPrefs}
            onUpdateCatPrefs={petOverlay.onUpdateCatPrefs}
            onUpdateDogPrefs={petOverlay.onUpdateDogPrefs}
            workspaceContext={petOverlay.workspaceContext}
            bridge={petOverlay.bridge}
            sceneSignature={petOverlay.sceneSignature}
            chaseSignal={petOverlay.chaseSignal}
            onOpenTask={petOverlay.onOpenTask}
            onOpenTaskResource={petOverlay.onOpenTaskResource}
            onDogAlertPresenceChange={petOverlay.onDogAlertPresenceChange}
          />
        )}
      </main>
    </div>
  );
}
