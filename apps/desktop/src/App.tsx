import { useMemo, type CSSProperties } from 'react';
import 'katex/dist/katex.min.css';
import './ebook/ebook-workspace.css';
import './player/player-workspace.css';
import './player/learning-path.css';

import { readActiveWorkspace } from './app/app-storage';
import { AppStatusBar } from './app/AppStatusBar';
import { CategoryDialog } from './app/modals/CategoryDialog';
import { DocumentHistoryModal } from './app/modals/DocumentHistoryModal';
import { GlobalProposalModals } from './app/modals/GlobalProposalModals';
import { SettingsModal } from './app/modals/SettingsModal';
import { TerminalCommandConfirmModal } from './app/modals/TerminalCommandConfirmModal';
import { PrimaryNavRail } from './app/PrimaryNavRail';
import { SlimUtilityBar } from './app/SlimUtilityBar';
import { useAppController } from './app/useAppController';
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
import YouTubePlayerDialog from './player/YouTubePlayerDialog';
import { usePreferencesStore } from './stores/use-preferences-store';
import InstallerComponentSetup from './system/InstallerComponentSetup';
import { TerminalDockHost } from './system/TerminalDockHost';
import {
  CodeLogicDockPanel,
  setLogicGraphSplitBottomPct,
} from './terminal/logic-graph';
import { resolveThemeTokens } from './ui/theme-engine';

export default function App() {
  return (
    <GlobalMediaProvider initialWorkspace={readActiveWorkspace()}>
      <FeedAudioProvider>
        <AppShell />
      </FeedAudioProvider>
    </GlobalMediaProvider>
  );
}

function AppShell() {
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
  } = useAppController();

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
      className="app-frame"
      data-theme={shell.theme}
      data-theme-preset={themePalette.presetId}
      data-theme-base={themePalette.baseId}
      data-theme-accent={themePalette.accentId}
      data-theme-pairing={themePalette.surfacePairing ?? 'balanced'}
      data-theme-border={themePalette.borderContrast ?? 'standard'}
      style={themeVars}
    >
      <PrimaryNavRail {...navRail} />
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
        <InstallerComponentSetup />
        {shell.agentBridgeError ? (
          <p className="agent-bridge-error" role="alert">
            {shell.agentBridgeError}
          </p>
        ) : null}

        <SlimUtilityBar {...slimBar} />

        <MindmapWorkspaceSection {...mindmap} />
        <BookReaderStage {...bookReader} />
        <WorkspaceStagesSection {...workspaceStages} />
        <TerminalDockHost {...terminalDock} />
        <BookReaderSplitDocks {...bookReader} />
        <AppStatusBar {...statusBar} />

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
          <YouTubePlayerDialog
            selection={overlays.youtubePreview}
            onClose={overlays.closeYouTubePreview}
          />
        )}

        <AiCreateMapDialog {...overlays.aiCreateMap} />
        <CategoryDialog {...overlays.categoryDialog} />
        <SettingsModal {...overlays.settingsModal} />
        <VideoEmbedDialog {...overlays.videoEmbed} />
        <NodeNoteDialog {...overlays.nodeNote} />
        <GlobalProposalModals {...overlays.cliProposal} />
        <TerminalCommandConfirmModal {...overlays.terminalCommandConfirm} />
        <MindmapOverlaysSection {...mindmapOverlays} />

        {logicDock.visible && (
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
            <CodeLogicDockPanel
              theme={logicDock.theme}
              hostSlot="app-secondary-bottom"
              provider={logicDock.provider}
            />
          </div>
        )}

        {petOverlay.visible && (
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
