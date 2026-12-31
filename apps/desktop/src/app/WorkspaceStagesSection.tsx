import type {
  OpenDocumentVideo,
  PlayerVideoRequest,
} from '../knowledge/document-video';
import {
  memo,
  useLayoutEffect,
  useCallback,
  useMemo,
  useRef,
  useEffect,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MutableRefObject,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react';
import { useWorkspacePhase } from '../performance/lifecycle/use-workspace-runtime';
import { shouldMountWorkspaceStage } from './workspace-stage-policy';
import { SEAMIND_MATH_STUDIO_OPEN_EVENT } from '../math/domain/math-studio-types';
import type { AgentCapabilities } from '../agent/capabilities';
import type { ExamBook } from '../exams/exam-library';
import type { FeedArticle } from '../feed/types';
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
import { WorkspaceModuleHost } from './WorkspaceLoadingStage';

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

/**
 * Isolated per-stage lifecycle wrapper: subscribes to `useWorkspacePhase`
 * strictly for its own workspace, exposes `data-ws-phase` for CSS suspension,
 * and unmounts heavy stateless-view workspaces when evicted to reclaim
 * WebView2 DOM/Canvas/WebGL memory.
 */
const WorkspaceLifecycleStage = memo(function WorkspaceLifecycleStage({
  workspace,
  opened,
  visible,
  className,
  ariaLabel,
  inertWhenHidden = false,
  onFocusSlot,
  children,
}: {
  workspace: ActiveWorkspace;
  opened: boolean;
  visible: boolean;
  className: string;
  ariaLabel: string;
  inertWhenHidden?: boolean;
  onFocusSlot: (ws: ActiveWorkspace) => void;
  children: ReactNode;
}) {
  const phase = useWorkspacePhase(workspace);
  const mounted = shouldMountWorkspaceStage({
    workspace,
    opened,
    visible,
    phase,
  });

  return (
    <section
      className={className}
      aria-label={ariaLabel}
      aria-hidden={!visible}
      inert={inertWhenHidden ? !visible : undefined}
      data-ws-phase={phase}
      onPointerDownCapture={() => onFocusSlot(workspace)}
      onFocusCapture={() => onFocusSlot(workspace)}
    >
      {mounted ? children : null}
    </section>
  );
});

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

export const WorkspaceStagesSection = memo(function WorkspaceStagesSection({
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

  // Keep the nav rail due-exam badge accurate without eagerly mounting ExamCenterWorkspace at startup.
  const examLibraryRoot = librarySnapshot?.rootPath ?? '';
  useEffect(() => {
    if (opened.exams || !examLibraryRoot) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void Promise.all([
        import('../exams/epub-exams'),
        import('../exams/exam-library'),
        import('../exams/review-schedule'),
      ])
        .then(
          async ([
            { listEpubExams },
            { examBelongsHere },
            { scheduleExamReview },
          ]) => {
            if (cancelled) return;
            const items = await listEpubExams();
            if (cancelled) return;
            const now = Date.now();
            const count = items
              .filter((item) => examBelongsHere(examLibraryRoot, item))
              .filter((item) => {
                const urgency = scheduleExamReview(item, now).urgency;
                return urgency === 'overdue' || urgency === 'today';
              }).length;
            setDueExamCount(count);
          },
        )
        .catch(() => undefined);
    }, 1200);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [opened.exams, examLibraryRoot, setDueExamCount]);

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
  const focusSlot = useAction((ws: ActiveWorkspace) => {
    if (!universalSplitActive) return;
    if (activeWorkspace === ws && focusedSplitSlot !== 'primary') {
      setFocusedSplitSlot('primary');
    } else if (effectiveSecondary === ws && focusedSplitSlot !== 'secondary') {
      setFocusedSplitSlot('secondary');
    }
  });

  const labUniversalSplitRight =
    universalSplitActive && activeWorkspace === 'lab';

  const openLibraryEpubAction = useAction(onOpenLibraryEpub);
  const importExamBookAction = useAction(onImportExamBook);
  const openExamBookAction = useAction(onOpenExamBook);
  const createResourceTaskAction = useAction(onCreateResourceTask);
  const openLinkedTaskAction = useAction(onOpenLinkedTask);
  const openGeneratedMindmapAction = useAction(onOpenGeneratedMindmap);
  const exportTranscriptAction = useAction(onExportTranscriptToKnowledge);
  const saveVideoNoteAction = useAction(onSaveVideoNoteToKnowledge);
  const findVideoDocAction = useAction(onFindVideoKnowledgeDocument);
  const chooseRootAction = useAction(onChooseRoot);
  const refreshLibraryAction = useAction(() => void onRefreshLibrary());
  const createKnowledgeCategoryAction = useAction(onCreateKnowledgeCategory);
  const renameKnowledgeFolderAction = useAction(onRenameKnowledgeFolder);
  const moveKnowledgeNoteAction = useAction(onMoveKnowledgeNote);
  const openKnowledgeWorkspaceNoteAction = useAction(
    onOpenKnowledgeWorkspaceNote,
  );
  const createKnowledgeNoteAction = useAction(onCreateKnowledgeNote);
  const deleteKnowledgeNoteAction = useAction(onDeleteKnowledgeNote);
  const knowledgeSidebarLayoutAction = useAction(
    onKnowledgeSidebarLayoutChange,
  );
  const renderDocPreviewAction = useAction(renderDocumentPreview);
  const openWikilinkAction = useAction(onOpenWikilink);
  const openWhiteboardBacklinkAction = useAction(onOpenWhiteboardBacklink);
  const openDocumentVideoAction = useAction(onOpenDocumentVideo);
  const openYouTubeLinkAction = useAction(onOpenYouTubeLink);
  const runCodeInTerminalAction = useAction(onRunCodeInTerminal);
  const openKnowledgeNoteAsMindmapAction = useAction(
    onOpenKnowledgeNoteAsMindmap,
  );
  const convertActiveDocToMindmapAction = useAction(
    onConvertActiveDocumentToMindmap,
  );
  const clearExternalCodeLabPushAction = useAction(onClearExternalCodeLabPush);
  const clearPlayerLearningPathAction = useAction(onClearPlayerLearningPath);
  const clearPlayerTaskVideoAction = useAction(onClearPlayerTaskVideo);
  const clearPlayerFavoritesAction = useAction(onClearPlayerFavorites);
  const openShelfAction = useAction(() => setActiveWorkspace('reader'));
  const openExamCodeLabAction = useAction(
    (
      lang: 'python' | 'c' | 'cpp' | 'r' | 'sql',
      source: string,
      title: string,
    ) => {
      dispatchCrossPushToLab(lang, source, false);
      setActiveWorkspace('lab');
      onSetSaveMessage(`已将「${title}」推送至编辑器调试`);
    },
  );
  const switchKnowledgeToMindmapAction = useAction(() => {
    if (
      universalSplitActive &&
      effectiveSecondary === 'knowledge' &&
      activeWorkspace !== 'knowledge'
    ) {
      if (activeWorkspace === 'mindmap') swapUniversalSplitPanes();
      else setSecondaryWorkspace('mindmap');
    } else if (universalSplitActive && effectiveSecondary === 'mindmap') {
      swapUniversalSplitPanes();
    } else {
      setActiveWorkspace('mindmap');
    }
  });
  const openStudyPathAction = useAction((pathId: string, title: string) => {
    setStudyRequest({ id: Date.now(), pathId, title });
    setActiveWorkspace('agent');
  });
  const clearStudyRequestAction = useAction((id: number) =>
    setStudyRequest((current) => (current?.id === id ? null : current)),
  );
  const createVideoTaskAction = useAction(
    (item: { videoId: string; title: string }, startSeconds: number) =>
      createResourceTaskAction({
        kind: 'youtube',
        resourceId: item.videoId,
        title: item.title,
        startSeconds: Math.floor(startSeconds),
      }),
  );
  const sendPlayerTerminalCmdAction = useAction(
    (text: string, execute: boolean = false) => {
      setTerminalOpen(true);
      if (text) {
        setPendingTerminalRawInput({
          id: `raw-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          text,
          execute,
        });
      }
    },
  );
  const exportPlayerPathMindmapAction = useAction((title: string, md: string) =>
    openGeneratedMindmapAction({
      title: title.trim() || '学习路径',
      markdown: md,
      categoryFallback: '未分类',
      mapType: '学习路径',
      tags: '学习路径, 视频',
      statusMessage: '已从学习路径导出为思维导图草稿',
    }),
  );
  const exportLiteratureMindmapAction = useAction((md: string, title: string) =>
    openGeneratedMindmapAction({
      title: title.trim() || '文献思维导图',
      markdown: md,
      categoryFallback: '未分类',
      mapType: '文献导图',
      tags: '论文, 导图',
      statusMessage: '已从文献解构为思维导图草稿',
    }),
  );
  const openLiteratureKnowledgeDocAction = useAction(
    async (relativePath: string, title: string) => {
      await onRefreshLibrary();
      const openedDoc = await libraryApi.openDocument({
        relativePath,
      });
      onOpenKnowledgeWorkspaceNote(openedDoc.document);
      onSetSaveMessage(`已导入并在知识库打开「${title}」`);
    },
  );
  const importLiteratureEpubAction = useAction(
    async (epubPath: string, title: string) => {
      const imported = await libraryApi.importEpubBook({
        sourcePath: epubPath,
      });
      await onRefreshLibrary();
      onOpenLibraryEpub(imported);
      onSetSaveMessage(`已将论文 EPUB「${title}」导入书架并打开阅读`);
    },
  );
  const pushLiteratureCodeAction = useAction((code: string, title: string) => {
    dispatchCrossPushToLab('python', code, false);
    onSetSaveMessage(`已将表格「${title}」转为 Pandas 代码并推送至代码实验室`);
  });
  const saveBrowserToKnowledgeAction = useAction(
    async (title: string, markdown: string, category?: string) => {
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
    },
  );
  const appendBrowserToCurrentNoteAction = useAction(
    async (markdown: string) => {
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
    },
  );
  const openBrowserMindmapAction = useAction((md: string, title: string) =>
    openGeneratedMindmapAction({
      title: title.trim() || '网页导图',
      markdown: md,
      categoryFallback: '网页剪藏',
      mapType: '网页剪藏',
      tags: '网页剪藏, 导图',
      statusMessage: '已从抓取网页生成思维导图草稿',
    }),
  );
  const pushBrowserCodeAction = useAction(
    (code: string, language: string, title: string) => {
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
    },
  );
  const sendBrowserToAgentAction = useAction(
    (prompt: string, title: string) => {
      dispatchCrossSendToAgent(prompt);
      onSetSaveMessage(`已将「${title}」发送给 Agent 分析`);
    },
  );
  const saveEditorNoteAction = useAction((title: string, source: string) =>
    sharedTerminalBridge?.onSaveMarkdownNote?.({
      title,
      source,
      category: '数据分析',
    }),
  );

  const rootPath = librarySnapshot?.rootPath ?? '';
  const books = librarySnapshot?.books ?? noEntries;
  const pdfBooks = librarySnapshot?.pdfBooks ?? noEntries;
  const documents = librarySnapshot?.documents ?? noEntries;
  const documentCategories = librarySnapshot?.documentCategories ?? noEntries;

  const commonTerminalProps = useMemo(
    () => ({
      cwd: rootPath,
      theme,
      books,
      onOpenBook: openLibraryEpubAction,
      bridge: sharedTerminalBridge,
    }),
    [rootPath, theme, books, openLibraryEpubAction, sharedTerminalBridge],
  );

  const examsVisible = isVisible('exams');
  const examsProps = useMemo(
    () => ({
      active: examsVisible,
      provider: providerSettings,
      books,
      libraryRoot: rootPath,
      bookFilter: examBookFilter,
      onBookFilterChange: setExamBookFilter,
      onOpenShelf: openShelfAction,
      pdfBooks,
      onImportBook: importExamBookAction,
      onOpenBook: openExamBookAction,
      onOpenInCodeLab: openExamCodeLabAction,
      onDueCountChange: setDueExamCount,
    }),
    [
      examsVisible,
      providerSettings,
      books,
      rootPath,
      examBookFilter,
      setExamBookFilter,
      openShelfAction,
      pdfBooks,
      importExamBookAction,
      openExamBookAction,
      openExamCodeLabAction,
      setDueExamCount,
    ],
  );

  const playerVisible = isVisible('player');
  const playerProps = useMemo(
    () => ({
      active: playerVisible,
      provider: providerSettings,
      capabilities: agentCapabilities,
      openLearningPathRequest: playerOpenLearningPathRequest,
      openTaskVideoRequest: playerOpenTaskVideoRequest,
      onOpenTaskVideoRequestHandled: clearPlayerTaskVideoAction,
      onCreateVideoTask: createVideoTaskAction,
      onOpenTask: openLinkedTaskAction,
      onOpenLearningPathRequestHandled: clearPlayerLearningPathAction,
      openFavoritesRequestId: playerOpenFavoritesRequestId,
      onOpenFavoritesRequestHandled: clearPlayerFavoritesAction,
      onSendTerminalCommand: sendPlayerTerminalCmdAction,
      onExportMarkdownToMindmap: exportPlayerPathMindmapAction,
      onExportTranscriptToKnowledge: exportTranscriptAction,
      onSaveVideoNoteToKnowledge: saveVideoNoteAction,
      onFindVideoKnowledgeDocument: findVideoDocAction,
    }),
    [
      playerVisible,
      providerSettings,
      agentCapabilities,
      playerOpenLearningPathRequest,
      playerOpenTaskVideoRequest,
      clearPlayerTaskVideoAction,
      createVideoTaskAction,
      openLinkedTaskAction,
      clearPlayerLearningPathAction,
      playerOpenFavoritesRequestId,
      clearPlayerFavoritesAction,
      sendPlayerTerminalCmdAction,
      exportPlayerPathMindmapAction,
      exportTranscriptAction,
      saveVideoNoteAction,
      findVideoDocAction,
    ],
  );

  const knowledgeVisible = isVisible('knowledge');
  const studyWorkspacePath = useMemo(
    () => normalizeDisplayPath(librarySnapshot?.rootPath),
    [librarySnapshot?.rootPath],
  );
  const knowledgeWorkbenchProps = useMemo(
    () => ({
      statusText: saveMessage,
      theme,
      renderMarkdownPreview: renderDocPreviewAction,
      onOpenWikilink: openWikilinkAction,
      onOpenWhiteboardBacklink: openWhiteboardBacklinkAction,
      onOpenYouTubeLink: openYouTubeLinkAction,
      onOpenDocumentVideo: openDocumentVideoAction,
      studyWorkspace: studyWorkspacePath,
      onOpenStudyPath: openStudyPathAction,
      onRunInTerminal: runCodeInTerminalAction,
      onOpenAsMindmap: openKnowledgeNoteAsMindmapAction,
      onConvertToMindmap: convertActiveDocToMindmapAction,
    }),
    [
      saveMessage,
      theme,
      renderDocPreviewAction,
      openWikilinkAction,
      openWhiteboardBacklinkAction,
      openYouTubeLinkAction,
      openDocumentVideoAction,
      studyWorkspacePath,
      openStudyPathAction,
      runCodeInTerminalAction,
      openKnowledgeNoteAsMindmapAction,
      convertActiveDocToMindmapAction,
    ],
  );
  const knowledgeProps = useMemo(
    () => ({
      active: knowledgeVisible,
      rootPath: librarySnapshot?.rootPath ?? null,
      documents: catalogDocuments,
      onSwitchToMindmap: switchKnowledgeToMindmapAction,
      categories: documentCategories,
      activeDocument:
        knowledgeSplit.focusedDocument?.kind === 'doc'
          ? knowledgeSplit.focusedDocument
          : null,
      split: knowledgeSplit,
      errorMessage: libraryError,
      busy: libraryBusy,
      onChooseRoot: chooseRootAction,
      onRefresh: refreshLibraryAction,
      onCreateCategory: createKnowledgeCategoryAction,
      onRenameFolder: renameKnowledgeFolderAction,
      onMoveNoteToFolder: moveKnowledgeNoteAction,
      onOpenNote: openKnowledgeWorkspaceNoteAction,
      onCreateNote: createKnowledgeNoteAction,
      onDeleteNote: deleteKnowledgeNoteAction,
      onSidebarLayoutChange: knowledgeSidebarLayoutAction,
      inlineDocumentProposal: inlineKnowledgeProposal,
      workbench: knowledgeWorkbenchProps,
    }),
    [
      knowledgeVisible,
      librarySnapshot?.rootPath,
      catalogDocuments,
      switchKnowledgeToMindmapAction,
      documentCategories,
      knowledgeSplit,
      libraryError,
      libraryBusy,
      chooseRootAction,
      refreshLibraryAction,
      createKnowledgeCategoryAction,
      renameKnowledgeFolderAction,
      moveKnowledgeNoteAction,
      openKnowledgeWorkspaceNoteAction,
      createKnowledgeNoteAction,
      deleteKnowledgeNoteAction,
      knowledgeSidebarLayoutAction,
      inlineKnowledgeProposal,
      knowledgeWorkbenchProps,
    ],
  );

  const editorVisible = isVisible('editor');
  const hasSaveMarkdownNote = Boolean(sharedTerminalBridge?.onSaveMarkdownNote);
  const editorProps = useMemo(
    () => ({
      saveNote: hasSaveMarkdownNote ? saveEditorNoteAction : undefined,
      active: editorVisible,
      theme,
      initialRoot: rootPath,
      librarySnapshot,
      provider: sharedTerminalBridge?.provider,
      renderDocumentPreview: renderDocPreviewAction,
    }),
    [
      hasSaveMarkdownNote,
      saveEditorNoteAction,
      editorVisible,
      theme,
      rootPath,
      librarySnapshot,
      sharedTerminalBridge?.provider,
      renderDocPreviewAction,
    ],
  );

  const labVisible = isVisible('lab');
  const labHideSidebar = universalSplitActive && effectiveSecondary === 'lab';
  const labProps = useMemo(
    () => ({
      ...commonTerminalProps,
      active: labVisible,
      hideSidebar: labHideSidebar,
      universalSplitWithLabPrimary: labUniversalSplitRight,
      externalCodeLabPush,
      onExternalCodeLabPushConsumed: clearExternalCodeLabPushAction,
    }),
    [
      commonTerminalProps,
      labVisible,
      labHideSidebar,
      labUniversalSplitRight,
      externalCodeLabPush,
      clearExternalCodeLabPushAction,
    ],
  );

  const developmentVisible = isVisible('development');
  const developmentProps = useMemo(
    () => ({ active: developmentVisible }),
    [developmentVisible],
  );

  const agentVisible = isVisible('agent');
  const agentHideSidebar =
    universalSplitActive && effectiveSecondary === 'agent';
  const agentProps = useMemo(
    () => ({
      ...commonTerminalProps,
      studyRequest,
      onStudyRequestHandled: clearStudyRequestAction,
      active: agentVisible,
      hideSidebar: agentHideSidebar,
    }),
    [
      commonTerminalProps,
      studyRequest,
      clearStudyRequestAction,
      agentVisible,
      agentHideSidebar,
    ],
  );

  const terminalVisible = isVisible('terminal');
  const terminalHideSidebar =
    universalSplitActive && effectiveSecondary === 'terminal';
  const terminalProps = useMemo(
    () => ({
      ...commonTerminalProps,
      active: terminalVisible,
      hideSidebar: terminalHideSidebar,
    }),
    [commonTerminalProps, terminalVisible, terminalHideSidebar],
  );

  const tasksVisible = isVisible('tasks');
  const tasksProps = useMemo(
    () => ({
      library: librarySnapshot,
      active: tasksVisible,
      pendingHabitCount,
      createRequest: taskCreateRequest,
      openTaskId: taskOpenId,
      onOpenTaskHandled: clearTaskOpenIdAction,
      onCreateRequestHandled: clearTaskCreateRequestAction,
      onOpenResource: openTaskResourceAction,
    }),
    [
      librarySnapshot,
      tasksVisible,
      pendingHabitCount,
      taskCreateRequest,
      taskOpenId,
      clearTaskOpenIdAction,
      clearTaskCreateRequestAction,
      openTaskResourceAction,
    ],
  );

  const literatureVisible = isVisible('literature');
  const literatureProps = useMemo(
    () => ({
      active: literatureVisible,
      onOpenMindmap: exportLiteratureMindmapAction,
      onOpenKnowledgeDoc: openLiteratureKnowledgeDocAction,
      onImportEpubToShelf: importLiteratureEpubAction,
      onPushCodeToLab: pushLiteratureCodeAction,
    }),
    [
      literatureVisible,
      exportLiteratureMindmapAction,
      openLiteratureKnowledgeDocAction,
      importLiteratureEpubAction,
      pushLiteratureCodeAction,
    ],
  );

  const feedVisible = isVisible('feed');
  const feedProps = useMemo(
    () => ({
      active: feedVisible,
      provider: providerSettings,
      externalRevision: feedExternalRevision,
      focusArticleRequest: feedFocusArticleRequest,
      onFocusArticleRequestHandled: clearFeedFocusArticleAction,
      onSelectedArticleChange: selectArticle,
      onAnalyzeArticle: analyzeArticle,
      onOpenMindmap: exportFeed,
    }),
    [
      feedVisible,
      providerSettings,
      feedExternalRevision,
      feedFocusArticleRequest,
      clearFeedFocusArticleAction,
      selectArticle,
      analyzeArticle,
      exportFeed,
    ],
  );

  const browserVisible = isVisible('browser');
  const browserProps = useMemo(
    () => ({
      active: browserVisible,
      occluded: browserOccluded,
      theme,
      onSaveToKnowledge: saveBrowserToKnowledgeAction,
      onAppendToCurrentNote: appendBrowserToCurrentNoteAction,
      onOpenMindmap: openBrowserMindmapAction,
      onPushToCodeLab: pushBrowserCodeAction,
      onSendToAgent: sendBrowserToAgentAction,
    }),
    [
      browserVisible,
      browserOccluded,
      theme,
      saveBrowserToKnowledgeAction,
      appendBrowserToCurrentNoteAction,
      openBrowserMindmapAction,
      pushBrowserCodeAction,
      sendBrowserToAgentAction,
    ],
  );

  const whiteboardVisible = isVisible('whiteboard');
  const whiteboardProps = useMemo(
    () => ({
      active: whiteboardVisible,
      theme,
      documents,
      books,
      pdfBooks,
      focusRequest: whiteboardFocusRequest,
      onFocusRequestHandled: clearWhiteboardFocusAction,
      onOpenEntityRef: openWhiteboardEntityRefAction,
      onExportMindmap: exportWhiteboard,
    }),
    [
      whiteboardVisible,
      theme,
      documents,
      books,
      pdfBooks,
      whiteboardFocusRequest,
      clearWhiteboardFocusAction,
      openWhiteboardEntityRefAction,
      exportWhiteboard,
    ],
  );

  const mathVisible = isVisible('math');
  const mathProps = useMemo(
    () => ({
      active: mathVisible,
      theme,
      onNotify: setSaveMessageAction,
    }),
    [mathVisible, theme, setSaveMessageAction],
  );

  return (
    <VaultGraphContext.Provider value={vaultGraph}>
      <WorkspaceLifecycleStage
        workspace="exams"
        opened={Boolean(opened.exams)}
        visible={examsVisible}
        className={`exam-workspace-stage${slotClass('exams')}${!examsVisible ? ' is-workspace-hidden' : ''}`}
        ariaLabel="试卷工作区"
        onFocusSlot={focusSlot}
      >
        <WorkspaceModuleHost
          key={rootPath}
          workspace="exams"
          componentProps={examsProps}
        />
      </WorkspaceLifecycleStage>

      <WorkspaceLifecycleStage
        workspace="player"
        opened={Boolean(opened.player)}
        visible={playerVisible}
        className={`player-workspace-stage${slotClass('player')}${
          !playerVisible
            ? isVideoStageOffscreen
              ? ' is-workspace-hidden-offscreen'
              : ' is-workspace-hidden'
            : ''
        }`}
        ariaLabel="播放器工作区"
        inertWhenHidden
        onFocusSlot={focusSlot}
      >
        <WorkspaceModuleHost workspace="player" componentProps={playerProps} />
      </WorkspaceLifecycleStage>

      <WorkspaceLifecycleStage
        workspace="knowledge"
        opened={Boolean(opened.knowledge)}
        visible={knowledgeVisible}
        className={`knowledge-workspace-stage${slotClass('knowledge')}${!knowledgeVisible ? ' is-workspace-hidden' : ''}`}
        ariaLabel="知识库工作区"
        onFocusSlot={focusSlot}
      >
        <WorkspaceModuleHost
          workspace="knowledge"
          componentProps={knowledgeProps}
        />
      </WorkspaceLifecycleStage>

      <WorkspaceLifecycleStage
        workspace="editor"
        opened={Boolean(opened.editor)}
        visible={editorVisible}
        className={`editor-workspace-stage${slotClass('editor')}${!editorVisible ? ' is-workspace-hidden' : ''}`}
        ariaLabel="代码编辑器工作区"
        onFocusSlot={focusSlot}
      >
        <WorkspaceModuleHost workspace="editor" componentProps={editorProps} />
      </WorkspaceLifecycleStage>

      <WorkspaceLifecycleStage
        workspace="lab"
        opened={Boolean(opened.lab)}
        visible={labVisible}
        className={`lab-workspace-stage${slotClass('lab')}${!labVisible ? ' is-workspace-hidden' : ''}`}
        ariaLabel="Jupyter 实验本工作区"
        onFocusSlot={focusSlot}
      >
        <WorkspaceModuleHost workspace="lab" componentProps={labProps} />
      </WorkspaceLifecycleStage>

      <WorkspaceLifecycleStage
        workspace="development"
        opened={Boolean(opened.development)}
        visible={developmentVisible}
        className={`development-workspace-stage${slotClass('development')}${!developmentVisible ? ' is-workspace-hidden' : ''}`}
        ariaLabel="开发工作区"
        onFocusSlot={focusSlot}
      >
        <WorkspaceModuleHost
          workspace="development"
          componentProps={developmentProps}
        />
      </WorkspaceLifecycleStage>

      <WorkspaceLifecycleStage
        workspace="agent"
        opened={Boolean(opened.agent)}
        visible={agentVisible}
        className={`agent-workspace-stage${slotClass('agent')}${!agentVisible ? ' is-workspace-hidden' : ''}`}
        ariaLabel="Agent 协同中枢工作区"
        onFocusSlot={focusSlot}
      >
        <WorkspaceModuleHost workspace="agent" componentProps={agentProps} />
      </WorkspaceLifecycleStage>

      <WorkspaceLifecycleStage
        workspace="terminal"
        opened={Boolean(opened.terminal)}
        visible={terminalVisible}
        className={`terminal-workspace-stage${slotClass('terminal')}${!terminalVisible ? ' is-workspace-hidden' : ''}`}
        ariaLabel="系统终端工作区"
        onFocusSlot={focusSlot}
      >
        <WorkspaceModuleHost
          workspace="terminal"
          componentProps={terminalProps}
        />
      </WorkspaceLifecycleStage>

      <WorkspaceLifecycleStage
        workspace="tasks"
        opened={Boolean(opened.tasks)}
        visible={tasksVisible}
        className={`task-workspace-stage${slotClass('tasks')}${!tasksVisible ? ' is-workspace-hidden' : ''}`}
        ariaLabel="任务工作区"
        onFocusSlot={focusSlot}
      >
        <WorkspaceModuleHost workspace="tasks" componentProps={tasksProps} />
      </WorkspaceLifecycleStage>

      <WorkspaceLifecycleStage
        workspace="literature"
        opened={Boolean(opened.literature)}
        visible={literatureVisible}
        className={`literature-workspace-stage${slotClass('literature')}${!literatureVisible ? ' is-workspace-hidden' : ''}`}
        ariaLabel="论文工作区"
        onFocusSlot={focusSlot}
      >
        <WorkspaceModuleHost
          workspace="literature"
          componentProps={literatureProps}
        />
      </WorkspaceLifecycleStage>

      <WorkspaceLifecycleStage
        workspace="feed"
        opened={Boolean(opened.feed)}
        visible={feedVisible}
        className={`feed-workspace-stage${slotClass('feed')}${!feedVisible ? ' is-workspace-hidden' : ''}`}
        ariaLabel="博客与 RSS 订阅工作区"
        onFocusSlot={focusSlot}
      >
        <WorkspaceModuleHost workspace="feed" componentProps={feedProps} />
      </WorkspaceLifecycleStage>

      <WorkspaceLifecycleStage
        workspace="browser"
        opened={Boolean(opened.browser)}
        visible={browserVisible}
        className={`browser-workspace-stage${slotClass('browser')}${!browserVisible ? ' is-workspace-hidden' : ''}`}
        ariaLabel="内置研究浏览器工作区"
        onFocusSlot={focusSlot}
      >
        <WorkspaceModuleHost
          workspace="browser"
          componentProps={browserProps}
        />
      </WorkspaceLifecycleStage>

      <WorkspaceLifecycleStage
        workspace="whiteboard"
        opened={Boolean(opened.whiteboard)}
        visible={whiteboardVisible}
        className={`whiteboard-workspace-stage${slotClass('whiteboard')}${!whiteboardVisible ? ' is-workspace-hidden' : ''}`}
        ariaLabel="无限白板工作区"
        onFocusSlot={focusSlot}
      >
        <WorkspaceModuleHost
          workspace="whiteboard"
          componentProps={whiteboardProps}
        />
      </WorkspaceLifecycleStage>

      <WorkspaceLifecycleStage
        workspace="math"
        opened={Boolean(opened.math)}
        visible={mathVisible}
        className={`math-workspace-stage${slotClass('math')}${!mathVisible ? ' is-workspace-hidden' : ''}`}
        ariaLabel="Math 工坊工作区"
        onFocusSlot={focusSlot}
      >
        <WorkspaceModuleHost workspace="math" componentProps={mathProps} />
      </WorkspaceLifecycleStage>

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
});
