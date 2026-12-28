import { WorkspaceVisual } from '../performance/lifecycle/WorkspaceVisual';
import type { OpenDocumentVideo } from '../knowledge/document-video';
import {
  type KeyboardEvent as ReactKeyboardEvent,
  type MutableRefObject,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import {
  DEFAULT_READER_SPLIT_LAYOUT,
  normalizeLibraryPath,
  type ReaderSplitLayout,
  type Theme,
} from '../app/app-storage';
import type {
  EpubBookDocument,
  LibrarySnapshot,
  MapDocument,
  PdfBookDocument,
} from '../library/library';
import type { CodeLabSourceOrigin } from '../terminal/terminal-codelab-model';
import type { TerminalCodeLabLanguage } from '../terminal/terminal-types';
import DocumentWorkbench from '../workbench/DocumentWorkbench';
import type { PreviewFootnoteJumpRequest } from '../workbench/MarkdownPreview';
import type { useActiveDocument } from '../workbench/use-active-document';
import { BookGalaxyGraphView } from './BookGalaxyGraphView';
import type { BookGalaxyGraph, GalaxyNode } from './book-galaxy-model';
import type { EpubAnnotation } from './ebook-storage';
import type {
  EpubChapterChangeInfo,
  EpubChapterNavigationRequest,
  EpubReaderAgentBridge,
  EpubReaderSelection,
} from './EpubReader';
import { usePreferencesStore } from '../stores/use-preferences-store';
import { useTerminalDockStore } from '../stores/use-terminal-dock-store';
import { useWorkspaceStore } from '../stores/use-workspace-store';
import { WorkspaceModuleHost } from '../app/WorkspaceLoadingStage';

type ActiveDocHook = ReturnType<typeof useActiveDocument>;

export interface BookReaderSectionProps {
  visible: boolean;
  splitSlotClass: string;
  readerOpened: boolean;
  epubReader: EpubReaderSelection | null;
  pdfBookReader:
    (PdfBookDocument & { examPage?: number; requestId?: number }) | null;
  librarySnapshot: LibrarySnapshot | null;
  catalogDocuments: MapDocument[];
  libraryBusy: boolean;
  bookImportResetPending: boolean;
  readerSplitActive: boolean;
  readerKnowledgeActive: boolean;
  readerSplitLayout: ReaderSplitLayout;
  readerKnowledgeRatio: number;
  readerGalaxyRatio: number;
  isSplitDragging: boolean;
  galaxyViewActive: boolean;
  bookGalaxyGraph: BookGalaxyGraph | null;
  currentEpubChapter: EpubChapterChangeInfo | null;
  epubChapterNavigation: EpubChapterNavigationRequest | null;
  activeBookKnowledgeExists: boolean;
  bookKnowledgeBusy: boolean;
  activeBookMindmapExists: boolean;
  bookMindmapBusy: boolean;
  activeDocument: ActiveDocHook['active'];
  workbenchDirty: boolean;
  workbenchController: ActiveDocHook['controller'];
  saveMessage: string;
  docFootnoteJump:
    (PreviewFootnoteJumpRequest & { relativePath: string }) | null;
  readerAgentBridgeRef: MutableRefObject<EpubReaderAgentBridge | null>;
  onFocusSlot: () => void;
  onFocusNote?: () => void;
  onBookImportShown: () => void;
  onImportBook: () => void;
  onRefreshLibrary: () => void;
  onChooseRoot: () => void;
  onOpenEpub: (book: EpubBookDocument) => void;
  onOpenPdfBook: (book: PdfBookDocument) => void;
  onCreateBookTask: (
    book: EpubBookDocument,
    chapter?: { href: string; label: string },
  ) => void;
  onDeleteEpubBook: (book: EpubBookDocument) => Promise<void>;
  onDeletePdfBook: (book: PdfBookDocument) => Promise<void>;
  onOpenLinkedTask: (taskId: string) => void;
  onToggleBookKnowledge: () => void;
  onToggleBookMindmap: () => void;
  onChapterChange: (info: EpubChapterChangeInfo | null) => void;
  onAnnotationsChange: (annotations: EpubAnnotation[]) => void;
  onWriteFootnoteToNote: (payload: {
    annotation: EpubAnnotation;
    chapterLabel: string;
    chapterHref: string;
    chapterHierarchy: string[];
  }) => void;
  onSendSelectionToCodeLab: (
    language: TerminalCodeLabLanguage,
    source: string,
    origin?: CodeLabSourceOrigin,
  ) => void;
  onCloseEpub: () => void;
  onClosePdf: () => void;
  onSetLibraryError: (msg: string) => void;
  onToggleGalaxyView: () => void;
  onSelectGalaxyNode: (node: GalaxyNode) => void;
  onCloseGalaxyView: () => void;
  renderDocumentPreview: (markdown: string) => { html: string; source: string };
  onOpenWikilink: (target: string) => void;
  onOpenDocumentVideo: OpenDocumentVideo;
  onOpenYouTubeLink: (
    videoId: string,
    startSeconds: number,
    fallbackTitle?: string,
  ) => void;
  onRunInTerminal: (
    language: string,
    source: string,
    title?: string,
  ) => Promise<void>;
  onOpenActiveDocAsMindmap: () => void;
  onConvertActiveDocToMindmap: () => void;
  onReaderKnowledgePointerDown: (e: ReactPointerEvent<HTMLDivElement>) => void;
  onReaderKnowledgePointerMove: (e: ReactPointerEvent<HTMLDivElement>) => void;
  onReaderKnowledgePointerUp: (e: ReactPointerEvent<HTMLDivElement>) => void;
  onReaderKnowledgeKeyDown: (e: ReactKeyboardEvent<HTMLDivElement>) => void;
  onResetReaderKnowledgeSplit: () => void;
  onReaderSplitPointerDown: (e: ReactPointerEvent<HTMLDivElement>) => void;
  onReaderSplitPointerMove: (e: ReactPointerEvent<HTMLDivElement>) => void;
  onReaderSplitPointerUp: (e: ReactPointerEvent<HTMLDivElement>) => void;
  onReaderSplitKeyDown: (e: ReactKeyboardEvent<HTMLDivElement>) => void;
  onResetReaderSplit: (layout: ReaderSplitLayout) => void;
}

export function BookReaderStage({
  visible,
  splitSlotClass,
  readerOpened,
  epubReader,
  pdfBookReader,
  librarySnapshot,
  libraryBusy,
  bookImportResetPending,
  readerSplitActive,
  readerKnowledgeActive,
  epubChapterNavigation,
  activeBookKnowledgeExists,
  bookKnowledgeBusy,
  activeBookMindmapExists,
  bookMindmapBusy,
  readerAgentBridgeRef,
  onFocusSlot,
  onBookImportShown,
  onImportBook,
  onRefreshLibrary,
  onChooseRoot,
  onOpenEpub,
  onOpenPdfBook,
  onCreateBookTask,
  onDeleteEpubBook,
  onDeletePdfBook,
  onOpenLinkedTask,
  onToggleBookKnowledge,
  onToggleBookMindmap,
  onChapterChange,
  onAnnotationsChange,
  onWriteFootnoteToNote,
  onSendSelectionToCodeLab,
  onCloseEpub,
  onClosePdf,
  onSetLibraryError,
}: BookReaderSectionProps) {
  const theme: Theme = usePreferencesStore((s) => s.theme);
  const providerSettings = usePreferencesStore((s) => s.providerSettings);
  const setActiveWorkspace = useWorkspaceStore((s) => s.setActiveWorkspace);
  const setExamBookFilter = useWorkspaceStore((s) => s.setExamBookFilter);
  const setTerminalDock = useTerminalDockStore((s) => s.setTerminalDock);
  const setTerminalOpen = useTerminalDockStore((s) => s.setTerminalOpen);

  return (
    <section
      className={`ebook-workspace-stage${splitSlotClass}${!visible ? ' is-workspace-hidden' : ''}`}
      aria-label="电子书工作区"
      aria-hidden={!visible}
      onPointerDownCapture={onFocusSlot}
      onFocusCapture={onFocusSlot}
    >
      {readerOpened &&
        (epubReader ? (
          <WorkspaceModuleHost
            key={`epub:${epubReader.progressKey}`}
            workspace="epub"
            componentProps={{
              libraryRoot: librarySnapshot?.rootPath ?? '',
              selection: epubReader,
              theme,
              provider: providerSettings,
              embedded: true,
              knowledgeOpen: readerKnowledgeActive,
              knowledgeExists: activeBookKnowledgeExists,
              knowledgeBusy: bookKnowledgeBusy,
              mindmapOpen: readerSplitActive,
              mindmapExists: activeBookMindmapExists,
              mindmapBusy: bookMindmapBusy,
              chapterNavigationRequest: epubChapterNavigation,
              onOpenTask: onOpenLinkedTask,
              onCreateTask: (chapter: { href: string; label: string }) => {
                const book = librarySnapshot?.books.find(
                  (item) => item.relativePath === epubReader.relativePath,
                );
                if (book) onCreateBookTask(book, chapter);
                else onSetLibraryError('找不到当前电子书，请刷新文件库。');
              },
              onToggleKnowledge: onToggleBookKnowledge,
              onToggleMindmap: onToggleBookMindmap,
              onWakeAi: () => {
                setTerminalDock('right', true);
                setTerminalOpen(true);
              },
              onAgentBridgeChange: (bridge: EpubReaderAgentBridge | null) => {
                readerAgentBridgeRef.current = bridge;
              },
              onChapterChange,
              onAnnotationsChange,
              onWriteFootnoteToNote,
              onSendSelectionToCodeLab,
              onClose: onCloseEpub,
            }}
          />
        ) : pdfBookReader && librarySnapshot?.rootPath ? (
          <WorkspaceModuleHost
            key={`pdf:${librarySnapshot.rootPath}:${pdfBookReader.relativePath}:${pdfBookReader.requestId ?? ''}`}
            workspace="pdf"
            componentProps={{
              initialBookPage: pdfBookReader.examPage,
              bookVisible: visible,
              book: pdfBookReader,
              rootPath: librarySnapshot.rootPath,
              onSendSelectionToCodeLab,
              onClose: onClosePdf,
            }}
          />
        ) : (
          <WorkspaceModuleHost
            key="reader"
            workspace="reader"
            componentProps={{
              active: visible,
              snapshot: librarySnapshot,
              busy: libraryBusy,
              onImport: onImportBook,
              bookImportResetPending,
              onBookImportShown,
              onRefresh: onRefreshLibrary,
              onChooseRoot,
              onOpenBook: onOpenEpub,
              onOpenPdfBook,
              onCreateTask: (book: EpubBookDocument) => onCreateBookTask(book),
              onDeleteBook: onDeleteEpubBook,
              onDeletePdfBook,
              onOpenExams: (bookKey: string) => {
                setExamBookFilter(bookKey);
                setActiveWorkspace('exams');
              },
            }}
          />
        ))}
    </section>
  );
}

export function BookReaderSplitDocks({
  onFocusNote,
  epubReader,
  librarySnapshot,
  catalogDocuments,
  readerSplitActive,
  readerKnowledgeActive,
  readerSplitLayout,
  readerKnowledgeRatio,
  readerGalaxyRatio,
  isSplitDragging,
  galaxyViewActive,
  bookGalaxyGraph,
  currentEpubChapter,
  activeDocument,
  workbenchDirty,
  workbenchController,
  saveMessage,
  docFootnoteJump,
  onToggleGalaxyView,
  onSelectGalaxyNode,
  onCloseGalaxyView,
  renderDocumentPreview,
  onOpenWikilink,
  onOpenDocumentVideo,
  onOpenYouTubeLink,
  onRunInTerminal,
  onOpenActiveDocAsMindmap,
  onConvertActiveDocToMindmap,
  onReaderKnowledgePointerDown,
  onReaderKnowledgePointerMove,
  onReaderKnowledgePointerUp,
  onReaderKnowledgeKeyDown,
  onResetReaderKnowledgeSplit,
  onReaderSplitPointerDown,
  onReaderSplitPointerMove,
  onReaderSplitPointerUp,
  onReaderSplitKeyDown,
  onResetReaderSplit,
}: BookReaderSectionProps) {
  const theme = usePreferencesStore((s) => s.theme);

  return (
    <>
      {readerKnowledgeActive && (
        <div
          className={`reader-split-divider reader-knowledge-divider${isSplitDragging ? ' is-dragging' : ''}`}
          role="separator"
          aria-label="调整电子书与知识星系图或笔记的分栏比例"
          aria-orientation="vertical"
          aria-valuemin={galaxyViewActive ? 20 : 22}
          aria-valuemax={readerSplitActive ? 56 : 74}
          aria-valuenow={Math.round(
            (galaxyViewActive ? readerGalaxyRatio : readerKnowledgeRatio) * 100,
          )}
          tabIndex={0}
          title="拖动调整电子书与右侧星系图/笔记的分栏比例；双击恢复默认比例；左右方向键微调，Home 恢复默认"
          onPointerDown={onReaderKnowledgePointerDown}
          onPointerMove={onReaderKnowledgePointerMove}
          onPointerUp={onReaderKnowledgePointerUp}
          onPointerCancel={onReaderKnowledgePointerUp}
          onKeyDown={onReaderKnowledgeKeyDown}
          onDoubleClick={onResetReaderKnowledgeSplit}
        />
      )}

      {readerKnowledgeActive && (
        <section
          className="reader-knowledge-dock"
          onPointerDownCapture={onFocusNote}
          onFocusCapture={onFocusNote}
          aria-label="电子书知识库笔记"
        >
          {epubReader && (
            <div className="reader-chapter-dock-bar">
              <div className="reader-chapter-breadcrumbs">
                <button
                  type="button"
                  className="reader-chapter-crumb-book"
                  onClick={onToggleGalaxyView}
                  title="点击切换全书拓扑星系图"
                >
                  《{epubReader.title}》
                </button>
                {currentEpubChapter?.chapterHierarchy &&
                  currentEpubChapter.chapterHierarchy.length > 0 &&
                  currentEpubChapter.chapterHierarchy.map((crumb, idx) => (
                    <span key={idx} className="reader-chapter-crumb-item">
                      <span className="reader-chapter-crumb-sep">/</span>
                      <span className="reader-chapter-crumb-label">
                        {crumb}
                      </span>
                    </span>
                  ))}
              </div>
              <div className="reader-chapter-actions">
                <button
                  type="button"
                  className={`reader-chapter-btn ${galaxyViewActive ? 'is-active' : ''}`}
                  onClick={onToggleGalaxyView}
                  title="切换拓扑星系图与章节笔记"
                >
                  {galaxyViewActive ? '返回笔记' : '拓扑星系图'}
                </button>
              </div>
            </div>
          )}

          {galaxyViewActive &&
          epubReader &&
          librarySnapshot &&
          bookGalaxyGraph ? (
            <WorkspaceVisual id="reader">
              <BookGalaxyGraphView
                graph={bookGalaxyGraph}
                currentChapterHref={currentEpubChapter?.chapterHref}
                theme={theme}
                onSelectNode={onSelectGalaxyNode}
                onSwitchToEditor={onCloseGalaxyView}
              />
            </WorkspaceVisual>
          ) : activeDocument ? (
            <DocumentWorkbench
              document={activeDocument}
              dirty={workbenchDirty}
              statusText={saveMessage}
              theme={theme}
              documents={catalogDocuments}
              categories={librarySnapshot?.documentCategories ?? []}
              scrollToFootnoteRequest={
                docFootnoteJump &&
                activeDocument.relativePath &&
                normalizeLibraryPath(docFootnoteJump.relativePath) ===
                  normalizeLibraryPath(activeDocument.relativePath)
                  ? { id: docFootnoteJump.id, nonce: docFootnoteJump.nonce }
                  : null
              }
              renderMarkdownPreview={renderDocumentPreview}
              onSourceChange={(source) => workbenchController.edit(source)}
              onSave={() => void workbenchController.save({ manual: true })}
              onRename={(title) => workbenchController.rename(title)}
              onChangeCategory={(category) =>
                workbenchController.setCategory(category)
              }
              onChangeTags={(tags) => workbenchController.setTags(tags)}
              onOpenWikilink={onOpenWikilink}
              onOpenYouTubeLink={onOpenYouTubeLink}
              onOpenDocumentVideo={onOpenDocumentVideo}
              onRunInTerminal={onRunInTerminal}
              onOpenAsMindmap={onOpenActiveDocAsMindmap}
              onConvertToMindmap={onConvertActiveDocToMindmap}
            />
          ) : (
            <div className="reader-knowledge-empty">正在打开知识库笔记…</div>
          )}
        </section>
      )}

      {readerSplitActive && (
        <div
          className="reader-split-divider reader-mindmap-divider"
          role="separator"
          aria-label="调整电子书与思维导图的分栏比例"
          aria-orientation={
            window.innerWidth > 1100 ? 'vertical' : 'horizontal'
          }
          aria-valuemin={Math.round(
            (window.innerWidth > 1100 ? 0.32 : 0.25) * 100,
          )}
          aria-valuemax={65}
          aria-valuenow={Math.round(
            (window.innerWidth > 1100
              ? readerSplitLayout.wideRatio
              : readerSplitLayout.narrowRatio) * 100,
          )}
          tabIndex={0}
          title="拖动调整分栏；双击恢复默认比例；方向键微调，Home 恢复默认"
          onPointerDown={onReaderSplitPointerDown}
          onPointerMove={onReaderSplitPointerMove}
          onPointerUp={onReaderSplitPointerUp}
          onPointerCancel={onReaderSplitPointerUp}
          onKeyDown={onReaderSplitKeyDown}
          onDoubleClick={() => onResetReaderSplit(DEFAULT_READER_SPLIT_LAYOUT)}
        />
      )}
    </>
  );
}
