import type {
  OpenDocumentVideo,
  PlayerVideoRequest,
} from '../knowledge/document-video';
import {
  lazy,
  memo,
  useLayoutEffect,
  useCallback,
  useRef,
  Suspense,
  useEffect,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MutableRefObject,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { SEAMIND_MATH_STUDIO_OPEN_EVENT } from '../math/domain/math-studio-types';
import type { AgentCapabilities } from '../agent/capabilities';
import type { ExamBook } from '../exams/exam-library';
import ExamCenterWorkspace from '../exams/ExamCenterWorkspace';
import type { FeedArticle } from '../feed/types';
import KnowledgeWorkspace from '../knowledge/KnowledgeWorkspace';
import {
  useVaultGraphStore,
  VaultGraphContext,
} from '../knowledge/vault-graph-store';
import type { KnowledgeNoteTemplate } from '../knowledge/knowledge-markdown';
import type {
  OpenKnowledgeNoteOptions,
  useKnowledgeSplitWorkspace,
} from '../knowledge/use-knowledge-split';
import type {
  EpubBookDocument,
  LibrarySnapshot,
  MapDocument,
} from '../library/library';
import { libraryApi } from '../library/library-api';
import { normalizeDisplayPath } from '../terminal/terminal-alacritty';
import type { PlayerExportedDocument } from '../player/PlayerNotePanel';
import type {
  TranscriptKnowledgeExportPayload,
  TranscriptKnowledgeExportResult,
} from '../player/transcript/export';
import { usePreferencesStore } from '../stores/use-preferences-store';
import { useTerminalDockStore } from '../stores/use-terminal-dock-store';
import { useWorkspaceStore } from '../stores/use-workspace-store';
import type { TaskCreateRequest } from '../tasks/TaskWorkspace';
import type { TaskResource } from '../tasks/types';
import type { CodeLabSourceOrigin } from '../terminal/terminal-codelab-model';
import type {
  TerminalCodeLabLanguage,
  TerminalWorkspaceBridge,
} from '../terminal/terminal-types';
import {
  dispatchCrossPushToLab,
  dispatchCrossSendToAgent,
} from '../terminal/workspace-cross-bus';
import type {
  WhiteboardEntityRef,
  WhiteboardFocusRequest,
} from '../whiteboard/whiteboard-types';
import type { useActiveDocument } from '../workbench/use-active-document';
import type { InlineDocumentProposalControl } from '../workbench/mcp-inline-proposal';
import type { ActiveWorkspace } from './app-storage';

type KnowledgeSplitHook = ReturnType<typeof useKnowledgeSplitWorkspace>;
type ActiveDocHook = ReturnType<typeof useActiveDocument>;

// Preserve callback identity across unrelated shell renders while using
// the current document and workspace for actions performed later.
function useAction<A extends unknown[], R>(callback: (...args: A) => R) {
  const current = useRef(callback);
  useLayoutEffect(() => {
    current.current = callback;
  }, [callback]);
  return useCallback((...args: A) => current.current(...args), []);
}
const noEntries: never[] = [];
const PlayerWorkspace = lazy(() => import('../player/PlayerWorkspace'));
const TaskWorkspace = memo(lazy(() => import('../tasks/TaskWorkspace')));
const LiteratureWorkspace = lazy(
  () => import('../literature/LiteratureWorkspace'),
);
const FeedWorkspace = memo(lazy(() => import('../feed/FeedWorkspace')));
const BrowserWorkspace = lazy(() => import('../browser/BrowserWorkspace'));
const DevelopmentWorkspace = memo(
  lazy(() => import('../development/DevelopmentWorkspace')),
);
const WhiteboardWorkspace = memo(
  lazy(() => import('../whiteboard/WhiteboardWorkspace')),
);
const MathStudioWorkspace = memo(
  lazy(() => import('../math/presentation/MathStudioWorkspace')),
);
const ProjectIdeWorkspace = lazy(() =>
  import('../terminal/ide/ProjectIdeWorkspace').then((m) => ({
    default: m.ProjectIdeWorkspace,
  })),
);
const LabWorkspace = lazy(() =>
  import('../terminal/FocusedWorkspaces').then((m) => ({
    default: m.LabWorkspace,
  })),
);
const AgentWorkspace = lazy(() =>
  import('../terminal/FocusedWorkspaces').then((m) => ({
    default: m.AgentWorkspace,
  })),
);
const ShellWorkspace = lazy(() =>
  import('../terminal/FocusedWorkspaces').then((m) => ({
    default: m.ShellWorkspace,
  })),
);

export interface OpenGeneratedMindmapInput {
  title: string;
  markdown: string;
  categoryFallback: string;
  mapType: string;
  tags: string;
  statusMessage: string;
}

export interface WorkspaceStagesSectionProps {
  isVisible: (workspace: ActiveWorkspace) => boolean;
  effectiveSecondary: ActiveWorkspace | null;
  librarySnapshot: LibrarySnapshot | null;
  catalogDocuments: MapDocument[];
  libraryError: string;
  libraryBusy: boolean;
  saveMessage: string;
  pendingHabitCount: number;
  isVideoStageOffscreen: boolean;
  browserOccluded: boolean;
  isSplitDragging: boolean;
  agentCapabilities: AgentCapabilities;
  knowledgeSplit: KnowledgeSplitHook;
  knowledgeSplitRef: MutableRefObject<KnowledgeSplitHook>;
  workbenchController: ActiveDocHook['controller'];
  sharedTerminalBridge: TerminalWorkspaceBridge;
  externalCodeLabPush: {
    id: number;
    language: TerminalCodeLabLanguage;
    source: string;
    autoRun?: boolean;
    origin?: CodeLabSourceOrigin;
  } | null;
  feedExternalRevision: number;
  feedFocusArticleRequest: { id: number; article: FeedArticle } | null;
  feedSelectedArticleIdRef: MutableRefObject<string | null>;
  whiteboardFocusRequest: WhiteboardFocusRequest | null;
  playerOpenLearningPathRequest: { id: number; pathId: string } | null;
  playerOpenTaskVideoRequest: PlayerVideoRequest | null;
  playerOpenFavoritesRequestId: number | null;
  taskCreateRequest: TaskCreateRequest | null;
  taskOpenId: string | null;
  onClearExternalCodeLabPush: (id: number) => void;
  onClearFeedFocusArticle: (id: number) => void;
  onClearWhiteboardFocus: (id: number) => void;
  onClearPlayerLearningPath: (id: number) => void;
  onClearPlayerTaskVideo: (id: number) => void;
  onClearPlayerFavorites: (id: number) => void;
  onClearTaskCreateRequest: (id: number) => void;
  onClearTaskOpenId: () => void;
  onOpenLibraryEpub: (book: EpubBookDocument) => void;
  onImportExamBook: () => Promise<ExamBook | null>;
  onOpenExamBook: (book: ExamBook, href?: string) => void;
  onCreateResourceTask: (resource: TaskResource, title?: string) => void;
  onOpenLinkedTask: (taskId: string) => void;
  onOpenTaskResource: (resource: TaskResource) => Promise<boolean>;
  onOpenGeneratedMindmap: (input: OpenGeneratedMindmapInput) => void;
  onExportTranscriptToKnowledge: (
    payload: TranscriptKnowledgeExportPayload,
  ) => Promise<TranscriptKnowledgeExportResult>;
  onSaveVideoNoteToKnowledge: (payload: {
    videoId: string;
    videoTitle: string;
    channelName?: string;
    markdown: string;
  }) => Promise<TranscriptKnowledgeExportResult | void>;
  onFindVideoKnowledgeDocument: (
    videoId: string,
    videoTitle?: string,
  ) => Promise<PlayerExportedDocument | null>;
  onChooseRoot: () => void;
  onRefreshLibrary: () => Promise<void> | void;
  onCreateKnowledgeCategory: (category: string) => Promise<boolean>;
  onRenameKnowledgeFolder: (path: string, newName: string) => Promise<boolean>;
  onMoveKnowledgeNote: (
    note: MapDocument,
    targetFolder: string,
  ) => Promise<boolean>;
  onOpenKnowledgeWorkspaceNote: (
    note: MapDocument,
    options?: OpenKnowledgeNoteOptions,
  ) => void;
  onCreateKnowledgeNote: (
    folder: string,
    template?: KnowledgeNoteTemplate,
    targetPaneIndex?: 0 | 1,
  ) => void;
  onDeleteKnowledgeNote: (note: MapDocument) => void;
  onKnowledgeSidebarLayoutChange: (width: number, collapsed: boolean) => void;
  renderDocumentPreview: (markdown: string) => { html: string; source: string };
  onOpenWikilink: (target: string, options?: OpenKnowledgeNoteOptions) => void;
  onOpenWhiteboardBacklink: (boardId: string, nodeId: string) => void;
  onOpenWhiteboardEntityRef: (
    ref: WhiteboardEntityRef,
    options?: { split?: boolean },
  ) => void;
  onOpenDocumentVideo: OpenDocumentVideo;
  onOpenYouTubeLink: (
    videoId: string,
    startSeconds: number,
    fallbackTitle?: string,
  ) => void;
  onRunCodeInTerminal: (
    language: string,
    source: string,
    title?: string,
  ) => Promise<void>;
  onOpenKnowledgeNoteAsMindmap: (path?: string) => void;
  onConvertActiveDocumentToMindmap: (path?: string) => void;
  onSetSaveMessage: (msg: string) => void;
  onUniversalSplitPointerDown: (e: ReactPointerEvent<HTMLDivElement>) => void;
  onUniversalSplitPointerMove: (e: ReactPointerEvent<HTMLDivElement>) => void;
  onUniversalSplitPointerUp: (e: ReactPointerEvent<HTMLDivElement>) => void;
  onUniversalSplitKeyDown: (e: ReactKeyboardEvent<HTMLDivElement>) => void;
  onResetUniversalSplitRatio: () => void;
  inlineKnowledgeProposal?: {
    targetPath: string;
    control: InlineDocumentProposalControl;
  } | null;
}

export function WorkspaceStagesSection({
  isVisible,
  effectiveSecondary,
  librarySnapshot,
  catalogDocuments,
  libraryError,
  libraryBusy,
  saveMessage,
  pendingHabitCount,
  isVideoStageOffscreen,
  browserOccluded,
  isSplitDragging,
  agentCapabilities,
  knowledgeSplit,
  knowledgeSplitRef,
  workbenchController,
  sharedTerminalBridge,
  externalCodeLabPush,
  feedExternalRevision,
  feedFocusArticleRequest,
  feedSelectedArticleIdRef,
  whiteboardFocusRequest,
  playerOpenLearningPathRequest,
  playerOpenTaskVideoRequest,
  playerOpenFavoritesRequestId,
  taskCreateRequest,
  taskOpenId,
  onClearExternalCodeLabPush,
  onClearFeedFocusArticle,
  onClearWhiteboardFocus,
  onClearPlayerLearningPath,
  onClearPlayerTaskVideo,
  onClearPlayerFavorites,
  onClearTaskCreateRequest,
  onClearTaskOpenId,
  onOpenLibraryEpub,
  onImportExamBook,
  onOpenExamBook,
  onCreateResourceTask,
  onOpenLinkedTask,
  onOpenTaskResource,
  onOpenGeneratedMindmap,
  onExportTranscriptToKnowledge,
  onSaveVideoNoteToKnowledge,
  onFindVideoKnowledgeDocument,
  onChooseRoot,
  onRefreshLibrary,
  onCreateKnowledgeCategory,
  onRenameKnowledgeFolder,
  onMoveKnowledgeNote,
  onOpenKnowledgeWorkspaceNote,
  onCreateKnowledgeNote,
  onDeleteKnowledgeNote,
  onKnowledgeSidebarLayoutChange,
  renderDocumentPreview,
  onOpenWikilink,
  onOpenWhiteboardBacklink,
  onOpenWhiteboardEntityRef,
  onOpenDocumentVideo,
  onOpenYouTubeLink,
  onRunCodeInTerminal,
  onOpenKnowledgeNoteAsMindmap,
  onConvertActiveDocumentToMindmap,
  onSetSaveMessage,
  onUniversalSplitPointerDown,
  onUniversalSplitPointerMove,
  onUniversalSplitPointerUp,
  onUniversalSplitKeyDown,
  onResetUniversalSplitRatio,
  inlineKnowledgeProposal,
}: WorkspaceStagesSectionProps) {
  const vaultGraph = useVaultGraphStore(
    librarySnapshot,
    knowledgeSplit.documentsByPath,
  );
  const activeWorkspace = useWorkspaceStore((s) => s.activeWorkspace);
  const setActiveWorkspace = useWorkspaceStore((s) => s.setActiveWorkspace);
  useEffect(() => {
    const onOpenMath = () => setActiveWorkspace('math');
    window.addEventListener(SEAMIND_MATH_STUDIO_OPEN_EVENT, onOpenMath);
    return () =>
      window.removeEventListener(SEAMIND_MATH_STUDIO_OPEN_EVENT, onOpenMath);
  }, [setActiveWorkspace]);
  const [studyRequest, setStudyRequest] = useState<{
    id: number;
    pathId: string;
    title: string;
  } | null>(null);
  const opened = useWorkspaceStore((s) => s.opened);
  const universalSplitRatio = useWorkspaceStore((s) => s.universalSplitRatio);
  const focusedSplitSlot = useWorkspaceStore((s) => s.focusedSplitSlot);
  const setFocusedSplitSlot = useWorkspaceStore((s) => s.setFocusedSplitSlot);
  const setSecondaryWorkspace = useWorkspaceStore(
    (s) => s.setSecondaryWorkspace,
  );
  const swapUniversalSplitPanes = useWorkspaceStore(
    (s) => s.swapUniversalSplitPanes,
  );
  const examBookFilter = useWorkspaceStore((s) => s.examBookFilter);
  const setExamBookFilter = useWorkspaceStore((s) => s.setExamBookFilter);
  const setDueExamCount = useWorkspaceStore((s) => s.setDueExamCount);

  const theme = usePreferencesStore((s) => s.theme);
  const providerSettings = usePreferencesStore((s) => s.providerSettings);

  const setTerminalOpen = useTerminalDockStore((s) => s.setTerminalOpen);
  const setTerminalDock = useTerminalDockStore((s) => s.setTerminalDock);
  const setPendingTerminalRawInput = useTerminalDockStore(
    (s) => s.setPendingTerminalRawInput,
  );
  const setTerminalFeedArticleTitle = useTerminalDockStore(
    (s) => s.setTerminalFeedArticleTitle,
  );

  const clearWhiteboardFocusAction = useAction(onClearWhiteboardFocus);
  const openWhiteboardEntityRefAction = useAction(onOpenWhiteboardEntityRef);
  const clearFeedFocusArticleAction = useAction(onClearFeedFocusArticle);
  const openTaskResourceAction = useAction(onOpenTaskResource);
  const clearTaskCreateRequestAction = useAction(onClearTaskCreateRequest);
  const clearTaskOpenIdAction = useAction(onClearTaskOpenId);
  const setSaveMessageAction = useAction(onSetSaveMessage);
  const exportWhiteboard = useAction((md: string, title: string) =>
    onOpenGeneratedMindmap({
      title: title.trim() || '白板思维导图',
      markdown: md,
      categoryFallback: '白板导图',
      mapType: '白板导图',
      tags: '白板, 导图',
      statusMessage: '已从白板生成思维导图草稿',
    }),
  );
  const exportFeed = useAction((md: string, title: string) =>
    onOpenGeneratedMindmap({
      title: title.trim() || '博客导图',
      markdown: md,
      categoryFallback: '未分类',
      mapType: '博客导图',
      tags: 'RSS, 博客, 导图',
      statusMessage: '已从博客文章生成思维导图草稿',
    }),
  );
  const selectArticle = useAction((id: string | null, title: string) => {
    feedSelectedArticleIdRef.current = id;
    setTerminalFeedArticleTitle(title);
  });
  const analyzeArticle = useAction((id: string) => {
    feedSelectedArticleIdRef.current = id;
    setTerminalDock('right', true);
    setTerminalOpen(true);
  });
  const universalSplitActive = Boolean(effectiveSecondary);
  const slotClass = (ws: ActiveWorkspace) => {
    if (!universalSplitActive) return '';
    if (activeWorkspace === ws) {
      return ` is-split-pane-primary${focusedSplitSlot === 'primary' ? ' is-split-pane-focused' : ''}`;
    }
    if (effectiveSecondary === ws) {
      return ` is-split-pane-secondary${focusedSplitSlot === 'secondary' ? ' is-split-pane-focused' : ''}`;
    }
    return '';
  };
  const focusSlot = (ws: ActiveWorkspace) => {
    if (!universalSplitActive) return;
    if (activeWorkspace === ws && focusedSplitSlot !== 'primary') {
      setFocusedSplitSlot('primary');
    } else if (effectiveSecondary === ws && focusedSplitSlot !== 'secondary') {
      setFocusedSplitSlot('secondary');
    }
  };

  const labUniversalSplitRight =
    universalSplitActive && activeWorkspace === 'lab';

  const commonTerminalProps = {
    cwd: librarySnapshot?.rootPath ?? '',
    theme,
    books: librarySnapshot?.books ?? [],
    onOpenBook: onOpenLibraryEpub,
    bridge: sharedTerminalBridge,
  };

  return (
    <VaultGraphContext.Provider value={vaultGraph}>
      <section
        className={`exam-workspace-stage${slotClass('exams')}${!isVisible('exams') ? ' is-workspace-hidden' : ''}`}
        aria-label="试卷工作区"
        aria-hidden={!isVisible('exams')}
        onPointerDownCapture={() => focusSlot('exams')}
      >
        <ExamCenterWorkspace
          active={isVisible('exams')}
          provider={providerSettings}
          books={librarySnapshot?.books ?? noEntries}
          libraryRoot={librarySnapshot?.rootPath ?? ''}
          bookFilter={examBookFilter}
          onBookFilterChange={setExamBookFilter}
          onOpenShelf={() => setActiveWorkspace('reader')}
          pdfBooks={librarySnapshot?.pdfBooks ?? noEntries}
          onImportBook={onImportExamBook}
          onOpenBook={onOpenExamBook}
          onOpenInCodeLab={(lang, source, title) => {
            dispatchCrossPushToLab(lang, source, false);
            setActiveWorkspace('lab');
            onSetSaveMessage(`已将「${title}」推送至编辑器调试`);
          }}
          key={librarySnapshot?.rootPath ?? ''}
          onDueCountChange={setDueExamCount}
        />
      </section>

      <section
        className={`player-workspace-stage${slotClass('player')}${
          !isVisible('player')
            ? isVideoStageOffscreen
              ? ' is-workspace-hidden-offscreen'
              : ' is-workspace-hidden'
            : ''
        }`}
        aria-label="播放器工作区"
        aria-hidden={!isVisible('player')}
        inert={!isVisible('player')}
        onPointerDownCapture={() => focusSlot('player')}
      >
        {opened.player && (
          <Suspense
            fallback={<div className="player-loading">正在载入播放器…</div>}
          >
            <PlayerWorkspace
              active={isVisible('player')}
              provider={providerSettings}
              capabilities={agentCapabilities}
              openLearningPathRequest={playerOpenLearningPathRequest}
              openTaskVideoRequest={playerOpenTaskVideoRequest}
              onOpenTaskVideoRequestHandled={onClearPlayerTaskVideo}
              onCreateVideoTask={(item, startSeconds) =>
                onCreateResourceTask({
                  kind: 'youtube',
                  resourceId: item.videoId,
                  title: item.title,
                  startSeconds: Math.floor(startSeconds),
                })
              }
              onOpenTask={onOpenLinkedTask}
              onOpenLearningPathRequestHandled={onClearPlayerLearningPath}
              openFavoritesRequestId={playerOpenFavoritesRequestId}
              onOpenFavoritesRequestHandled={onClearPlayerFavorites}
              onSendTerminalCommand={(text, execute = false) => {
                setTerminalOpen(true);
                if (text) {
                  setPendingTerminalRawInput({
                    id: `raw-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                    text,
                    execute,
                  });
                }
              }}
              onExportMarkdownToMindmap={(title, md) =>
                onOpenGeneratedMindmap({
                  title: title.trim() || '学习路径',
                  markdown: md,
                  categoryFallback: '未分类',
                  mapType: '学习路径',
                  tags: '学习路径, 视频',
                  statusMessage: '已从学习路径导出为思维导图草稿',
                })
              }
              onExportTranscriptToKnowledge={onExportTranscriptToKnowledge}
              onSaveVideoNoteToKnowledge={onSaveVideoNoteToKnowledge}
              onFindVideoKnowledgeDocument={onFindVideoKnowledgeDocument}
            />
          </Suspense>
        )}
      </section>

      <section
        className={`knowledge-workspace-stage${slotClass('knowledge')}${!isVisible('knowledge') ? ' is-workspace-hidden' : ''}`}
        aria-label="知识库工作区"
        aria-hidden={!isVisible('knowledge')}
        onPointerDownCapture={() => focusSlot('knowledge')}
      >
        {opened.knowledge && (
          <KnowledgeWorkspace
            active={isVisible('knowledge')}
            rootPath={librarySnapshot?.rootPath ?? null}
            documents={catalogDocuments}
            onSwitchToMindmap={() => {
              if (
                universalSplitActive &&
                effectiveSecondary === 'knowledge' &&
                activeWorkspace !== 'knowledge'
              ) {
                if (activeWorkspace === 'mindmap') swapUniversalSplitPanes();
                else setSecondaryWorkspace('mindmap');
              } else if (
                universalSplitActive &&
                effectiveSecondary === 'mindmap'
              ) {
                swapUniversalSplitPanes();
              } else {
                setActiveWorkspace('mindmap');
              }
            }}
            categories={librarySnapshot?.documentCategories ?? []}
            activeDocument={
              knowledgeSplit.focusedDocument?.kind === 'doc'
                ? knowledgeSplit.focusedDocument
                : null
            }
            split={knowledgeSplit}
            errorMessage={libraryError}
            busy={libraryBusy}
            onChooseRoot={onChooseRoot}
            onRefresh={() => void onRefreshLibrary()}
            onCreateCategory={onCreateKnowledgeCategory}
            onRenameFolder={onRenameKnowledgeFolder}
            onMoveNoteToFolder={onMoveKnowledgeNote}
            onOpenNote={onOpenKnowledgeWorkspaceNote}
            onCreateNote={onCreateKnowledgeNote}
            onDeleteNote={onDeleteKnowledgeNote}
            onSidebarLayoutChange={onKnowledgeSidebarLayoutChange}
            inlineDocumentProposal={inlineKnowledgeProposal}
            workbench={{
              statusText: saveMessage,
              theme,
              renderMarkdownPreview: renderDocumentPreview,
              onOpenWikilink,
              onOpenWhiteboardBacklink,
              onOpenYouTubeLink,
              onOpenDocumentVideo,
              studyWorkspace: normalizeDisplayPath(librarySnapshot?.rootPath),
              onOpenStudyPath: (pathId, title) => {
                setStudyRequest({ id: Date.now(), pathId, title });
                setActiveWorkspace('agent');
              },
              onRunInTerminal: onRunCodeInTerminal,
              onOpenAsMindmap: onOpenKnowledgeNoteAsMindmap,
              onConvertToMindmap: onConvertActiveDocumentToMindmap,
            }}
          />
        )}
      </section>

      <section
        className={`editor-workspace-stage${slotClass('editor')}${!isVisible('editor') ? ' is-workspace-hidden' : ''}`}
        aria-label="代码编辑器工作区"
        aria-hidden={!isVisible('editor')}
        onPointerDownCapture={() => focusSlot('editor')}
      >
        {opened.editor && (
          <Suspense
            fallback={
              <div className="terminal-workspace-loading">正在载入编辑器…</div>
            }
          >
            <ProjectIdeWorkspace
              saveNote={
                commonTerminalProps.bridge?.onSaveMarkdownNote &&
                ((title, source) =>
                  commonTerminalProps.bridge!.onSaveMarkdownNote!({
                    title,
                    source,
                    category: '数据分析',
                  }))
              }
              active={isVisible('editor')}
              theme={theme}
              initialRoot={commonTerminalProps.cwd}
              librarySnapshot={librarySnapshot}
              provider={commonTerminalProps.bridge?.provider}
              renderDocumentPreview={renderDocumentPreview}
            />
          </Suspense>
        )}
      </section>

      <section
        className={`lab-workspace-stage${slotClass('lab')}${!isVisible('lab') ? ' is-workspace-hidden' : ''}`}
        aria-label="Jupyter 实验本工作区"
        aria-hidden={!isVisible('lab')}
        onPointerDownCapture={() => focusSlot('lab')}
      >
        {opened.lab && (
          <Suspense
            fallback={
              <div className="terminal-workspace-loading">
                正在载入 Jupyter…
              </div>
            }
          >
            <LabWorkspace
              {...commonTerminalProps}
              active={isVisible('lab')}
              hideSidebar={universalSplitActive && effectiveSecondary === 'lab'}
              universalSplitWithLabPrimary={labUniversalSplitRight}
              externalCodeLabPush={externalCodeLabPush}
              onExternalCodeLabPushConsumed={onClearExternalCodeLabPush}
            />
          </Suspense>
        )}
      </section>

      <section
        className={`development-workspace-stage${slotClass('development')}${!isVisible('development') ? ' is-workspace-hidden' : ''}`}
        aria-label="开发工作区"
        aria-hidden={!isVisible('development')}
        onPointerDownCapture={() => focusSlot('development')}
      >
        {opened.development && (
          <Suspense
            fallback={
              <div className="terminal-workspace-loading">
                正在载入开发工作区…
              </div>
            }
          >
            <DevelopmentWorkspace active={isVisible('development')} />
          </Suspense>
        )}
      </section>

      <section
        className={`agent-workspace-stage${slotClass('agent')}${!isVisible('agent') ? ' is-workspace-hidden' : ''}`}
        aria-label="Agent 协同中枢工作区"
        aria-hidden={!isVisible('agent')}
        onPointerDownCapture={() => focusSlot('agent')}
      >
        {opened.agent && (
          <Suspense
            fallback={
              <div className="terminal-workspace-loading">
                正在载入 Seamind Agent…
              </div>
            }
          >
            <AgentWorkspace
              {...commonTerminalProps}
              studyRequest={studyRequest}
              onStudyRequestHandled={(id) =>
                setStudyRequest((current) =>
                  current?.id === id ? null : current,
                )
              }
              active={isVisible('agent')}
              hideSidebar={
                universalSplitActive && effectiveSecondary === 'agent'
              }
            />
          </Suspense>
        )}
      </section>

      <section
        className={`terminal-workspace-stage${slotClass('terminal')}${!isVisible('terminal') ? ' is-workspace-hidden' : ''}`}
        aria-label="系统终端工作区"
        aria-hidden={!isVisible('terminal')}
        onPointerDownCapture={() => focusSlot('terminal')}
      >
        {opened.terminal && (
          <Suspense
            fallback={
              <div className="terminal-workspace-loading">
                正在载入系统终端…
              </div>
            }
          >
            <ShellWorkspace
              {...commonTerminalProps}
              active={isVisible('terminal')}
              hideSidebar={
                universalSplitActive && effectiveSecondary === 'terminal'
              }
            />
          </Suspense>
        )}
      </section>

      <section
        className={`task-workspace-stage${slotClass('tasks')}${!isVisible('tasks') ? ' is-workspace-hidden' : ''}`}
        aria-label="任务工作区"
        aria-hidden={!isVisible('tasks')}
        onPointerDownCapture={() => focusSlot('tasks')}
      >
        {opened.tasks && (
          <Suspense
            fallback={<div className="player-loading">正在载入任务工作台…</div>}
          >
            <TaskWorkspace
              library={librarySnapshot}
              active={isVisible('tasks')}
              pendingHabitCount={pendingHabitCount}
              createRequest={taskCreateRequest}
              openTaskId={taskOpenId}
              onOpenTaskHandled={clearTaskOpenIdAction}
              onCreateRequestHandled={clearTaskCreateRequestAction}
              onOpenResource={openTaskResourceAction}
            />
          </Suspense>
        )}
      </section>

      <section
        className={`literature-workspace-stage${slotClass('literature')}${!isVisible('literature') ? ' is-workspace-hidden' : ''}`}
        aria-label="论文工作区"
        aria-hidden={!isVisible('literature')}
        onPointerDownCapture={() => focusSlot('literature')}
      >
        {opened.literature && (
          <Suspense
            fallback={<div className="player-loading">正在载入论文工作台…</div>}
          >
            <LiteratureWorkspace
              active={isVisible('literature')}
              onOpenMindmap={(md, title) =>
                onOpenGeneratedMindmap({
                  title: title.trim() || '文献思维导图',
                  markdown: md,
                  categoryFallback: '未分类',
                  mapType: '文献导图',
                  tags: '论文, 导图',
                  statusMessage: '已从文献解构为思维导图草稿',
                })
              }
              onOpenKnowledgeDoc={async (relativePath, title) => {
                await onRefreshLibrary();
                const openedDoc = await libraryApi.openDocument({
                  relativePath,
                });
                onOpenKnowledgeWorkspaceNote(openedDoc.document);
                onSetSaveMessage(`已导入并在知识库打开「${title}」`);
              }}
              onImportEpubToShelf={async (epubPath, title) => {
                const imported = await libraryApi.importEpubBook({
                  sourcePath: epubPath,
                });
                await onRefreshLibrary();
                onOpenLibraryEpub(imported);
                onSetSaveMessage(`已将论文 EPUB「${title}」导入书架并打开阅读`);
              }}
              onPushCodeToLab={(code, title) => {
                dispatchCrossPushToLab('python', code, false);
                onSetSaveMessage(
                  `已将表格「${title}」转为 Pandas 代码并推送至代码实验室`,
                );
              }}
            />
          </Suspense>
        )}
      </section>

      <section
        className={`feed-workspace-stage${slotClass('feed')}${!isVisible('feed') ? ' is-workspace-hidden' : ''}`}
        aria-label="博客与 RSS 订阅工作区"
        aria-hidden={!isVisible('feed')}
        onPointerDownCapture={() => focusSlot('feed')}
      >
        {opened.feed && (
          <Suspense
            fallback={<div className="player-loading">正在载入订阅工作区…</div>}
          >
            <FeedWorkspace
              active={isVisible('feed')}
              provider={providerSettings}
              externalRevision={feedExternalRevision}
              focusArticleRequest={feedFocusArticleRequest}
              onFocusArticleRequestHandled={clearFeedFocusArticleAction}
              onSelectedArticleChange={selectArticle}
              onAnalyzeArticle={analyzeArticle}
              onOpenMindmap={exportFeed}
            />
          </Suspense>
        )}
      </section>

      <section
        className={`browser-workspace-stage${slotClass('browser')}${!isVisible('browser') ? ' is-workspace-hidden' : ''}`}
        aria-label="内置研究浏览器工作区"
      >
        {opened.browser && (
          <Suspense
            fallback={
              <div className="player-loading">正在载入内置浏览器工作区…</div>
            }
          >
            <BrowserWorkspace
              active={isVisible('browser')}
              occluded={browserOccluded}
              theme={theme}
              onSaveToKnowledge={async (title, markdown, category) => {
                try {
                  await libraryApi.createTextDocument({
                    kind: 'doc',
                    category: category || '网页剪藏',
                    title: title.trim() || '网页剪藏',
                    source: markdown,
                  });
                  await onRefreshLibrary();
                  onSetSaveMessage(`已将网页剪藏「${title}」保存到知识库`);
                  return true;
                } catch {
                  return false;
                }
              }}
              onAppendToCurrentNote={async (markdown) => {
                try {
                  const ks = knowledgeSplitRef.current;
                  const targetPath = ks.focusedPath;
                  if (targetPath && ks.documentsByPath[targetPath]) {
                    const existing = ks.documentsByPath[targetPath];
                    const nextSource = `${existing.source.trimEnd()}\n\n${markdown.trimStart()}`;
                    ks.editDoc(targetPath, nextSource);
                    await ks.saveDoc(targetPath, true);
                    await onRefreshLibrary();
                    onSetSaveMessage(`已追加网页内容到「${existing.title}」`);
                    return true;
                  }
                  const wb = workbenchController.getState();
                  if (wb && wb.kind === 'doc') {
                    const nextSource = `${wb.source.trimEnd()}\n\n${markdown.trimStart()}`;
                    workbenchController.edit(nextSource);
                    await workbenchController.save({ manual: true });
                    await onRefreshLibrary();
                    onSetSaveMessage(`已追加网页内容到「${wb.title}」`);
                    return true;
                  }
                  return false;
                } catch {
                  return false;
                }
              }}
              onOpenMindmap={(md, title) =>
                onOpenGeneratedMindmap({
                  title: title.trim() || '网页导图',
                  markdown: md,
                  categoryFallback: '网页剪藏',
                  mapType: '网页剪藏',
                  tags: '网页剪藏, 导图',
                  statusMessage: '已从抓取网页生成思维导图草稿',
                })
              }
              onPushToCodeLab={(code, language, title) => {
                const norm = language.trim().toLowerCase();
                const labLang: TerminalCodeLabLanguage =
                  norm === 'sql' ||
                  norm === 'postgresql' ||
                  norm === 'mysql' ||
                  norm === 'sqlite'
                    ? 'sql'
                    : norm === 'r' || norm === 'rlang'
                      ? 'r'
                      : norm === 'c'
                        ? 'c'
                        : norm === 'cpp' || norm === 'c++' || norm === 'cxx'
                          ? 'cpp'
                          : 'python';
                dispatchCrossPushToLab(labLang, code, false);
                onSetSaveMessage(`已将「${title}」推送至代码实验室`);
              }}
              onSendToAgent={(prompt, title) => {
                dispatchCrossSendToAgent(prompt);
                onSetSaveMessage(`已将「${title}」发送给 Agent 分析`);
              }}
            />
          </Suspense>
        )}
      </section>

      <section
        className={`whiteboard-workspace-stage${slotClass('whiteboard')}${!isVisible('whiteboard') ? ' is-workspace-hidden' : ''}`}
        aria-label="无限白板工作区"
        onPointerDownCapture={() => focusSlot('whiteboard')}
      >
        {opened.whiteboard && (
          <Suspense
            fallback={<div className="player-loading">正在载入白板工作区…</div>}
          >
            <WhiteboardWorkspace
              active={isVisible('whiteboard')}
              theme={theme}
              documents={librarySnapshot?.documents ?? noEntries}
              books={librarySnapshot?.books ?? noEntries}
              pdfBooks={librarySnapshot?.pdfBooks ?? noEntries}
              focusRequest={whiteboardFocusRequest}
              onFocusRequestHandled={clearWhiteboardFocusAction}
              onOpenEntityRef={openWhiteboardEntityRefAction}
              onExportMindmap={exportWhiteboard}
            />
          </Suspense>
        )}
      </section>

      <section
        className={`math-workspace-stage${slotClass('math')}${!isVisible('math') ? ' is-workspace-hidden' : ''}`}
        aria-label="Math 工坊工作区"
        onPointerDownCapture={() => focusSlot('math')}
      >
        {opened.math && (
          <Suspense
            fallback={<div className="player-loading">正在载入 Math 工坊…</div>}
          >
            <MathStudioWorkspace
              active={isVisible('math')}
              theme={theme}
              onNotify={setSaveMessageAction}
            />
          </Suspense>
        )}
      </section>

      {universalSplitActive && (
        <div
          className={`reader-split-divider universal-split-divider${isSplitDragging ? ' is-dragging' : ''}`}
          role="separator"
          aria-label="拖动调整左右双栏分屏工作区宽度比例"
          aria-orientation="vertical"
          aria-valuemin={20}
          aria-valuemax={80}
          aria-valuenow={Math.round(universalSplitRatio * 100)}
          tabIndex={0}
          title="左右拖动调整分屏宽度比例；双击恢复 50:50；左右方向键微调"
          onPointerDown={onUniversalSplitPointerDown}
          onPointerMove={onUniversalSplitPointerMove}
          onPointerUp={onUniversalSplitPointerUp}
          onPointerCancel={onUniversalSplitPointerUp}
          onLostPointerCapture={onUniversalSplitPointerUp}
          onKeyDown={onUniversalSplitKeyDown}
          onDoubleClick={onResetUniversalSplitRatio}
        />
      )}
    </VaultGraphContext.Provider>
  );
}
