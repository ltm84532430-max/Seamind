import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { Transaction } from '@codemirror/state';
import {
  preparePastedSvg,
  updateMarkdownCodeFence,
  updateMarkdownCodeFenceAtRange,
} from './code-blocks';
import type { CodeBlockHandlers } from './code-blocks';
import MarkdownEditor from './MarkdownEditor';
import type { MarkdownEditorHandle, MarkdownSelection } from './MarkdownEditor';
import {
  moveDocumentVideo,
  prependDocumentVideo,
  type OpenDocumentVideo,
} from '../knowledge/document-video';
import MarkdownPreview from './MarkdownPreview';
import {
  linkSelectionWithSourceAnchor,
  type MarkdownPreviewSelection,
} from './markdown-selection';
import {
  resolveKnowledgeDocumentLocation,
  type KnowledgeLocationRequest,
} from '../knowledge/knowledge-document-location';
import type { OpenKnowledgeNoteOptions } from '../knowledge/use-knowledge-split';
import {
  useDocumentBacklinks,
  type OpenKnowledgeDocuments,
} from '../knowledge/document-backlinks';
import DocumentStudyProperty from './DocumentStudyProperty';
import DocumentVideoDialog from './DocumentVideoDialog';
import { MarkdownReadingSettings } from './MarkdownReadingSettings';
import { WorkspaceMenu } from '../components/WorkspaceMenu';
import { exportMarkdownPdf } from './markdown-pdf';
import type {
  MarkdownPreviewHandle,
  PreviewFootnoteJumpRequest,
} from './MarkdownPreview';
import {
  clampBookFontSize,
  readDocReadingPrefs,
  writeDocReadingPrefs,
  type DocReadingPrefs,
} from './markdown-book-pagination';
import type { ActiveDocument } from './active-document';
import {
  extractFootnoteAnchorContext,
  footnoteDisplayLabel,
  formatFootnoteDefinitionBlock,
  formatTextForFootnotePaste,
  nextAvailableFootnoteId,
  parseMarkdownFootnotes,
  removeFootnoteFromMarkdown,
  upsertFootnoteInMarkdown,
  type MarkdownFootnote,
} from './markdown-footnotes';
import {
  extractMarkdownHeadings,
  pickActiveOutlineLineByLine,
} from './markdown-outline';
import type { MarkdownHeading } from './markdown-outline';
import DocumentOutlineList, {
  type DocumentOutlineListHandle,
  type OutlineFrameworkItem,
} from './DocumentOutlineList';
import { useDebouncedValue } from './use-debounced-value';
import WorkbenchShell from './WorkbenchShell';
import type {
  DocumentVersion,
  DocumentVersionSnapshot,
  MapDocument,
} from '../library/library';
import { libraryApi } from '../library/library-api';
import { defaultInlineGraphMarkdown } from '../knowledge/inline-graph-config';
import { buildMarkdownDiffHunks } from '../agent/session';
import { createKnowledgeEditorExtensions } from '../knowledge/knowledge-completions';
import { createPasteTransaction } from './markdown-editor-paste';
import {
  codeFenceAtSelection,
  codeFenceForPreview,
  fencedCodeMarkdown,
  findMarkdownCodeFences,
  separateMarkdownBlock,
  wouldCloseCodeFence,
} from './markdown-code-block';
import {
  computeDocumentKnowledgeLinks,
  enhanceKnowledgePreviewHtml,
  type UnlinkedKnowledgeMention,
} from '../knowledge/knowledge-markdown';
import {
  analyzeKnowledgePaste,
  finalizeSkippedPasteMedia,
  needsKnowledgePasteReview,
  pasteTextWithMedia,
} from '../knowledge/knowledge-paste';
import type {
  ImportedPasteVisual,
  KnowledgePasteDraft,
} from '../knowledge/knowledge-paste';
import { importDocumentMedia } from '../knowledge/document-media';
import { UNFILED_FOLDER } from '../knowledge/knowledge-notes';
import { DOCUMENT_STUDY_TAG } from '../knowledge/document-study';
import type { Theme } from '../app/app-storage';
import { whiteboardApi } from '../whiteboard/whiteboard-api';
import type { WhiteboardBacklink } from '../whiteboard/whiteboard-types';
import { renderCodeLinesInto } from './code-syntax-utils';
import {
  newCodeBlockId,
  readCodeBlockMeta,
  writeCodeBlockInfo,
} from '../knowledge/code-block-meta';
import {
  clampDocSplitRatio,
  clampOutlineWidth,
  DEFAULT_DOC_SPLIT_RATIO,
  DEFAULT_OUTLINE_WIDTH,
  readStoredDocSplitRatio,
  readStoredOutlineWidth,
  writeStoredDocSplitRatio,
  writeStoredOutlineWidth,
} from './workbench-pane-resize';

export type DocViewMode = 'edit' | 'split' | 'read';

const VIEW_MODE_STORAGE_KEY = 'seamind.docWorkbench.viewMode';

function readStoredViewMode(): DocViewMode {
  try {
    const raw = localStorage.getItem(VIEW_MODE_STORAGE_KEY);
    if (raw === 'edit' || raw === 'split' || raw === 'read') return raw;
    return 'split';
  } catch {
    return 'split';
  }
}

function writeStoredViewMode(mode: DocViewMode): void {
  try {
    localStorage.setItem(VIEW_MODE_STORAGE_KEY, mode);
  } catch {
    // Ignore storage quota errors
  }
}

type LinkedNoteFile = Pick<MapDocument, 'relativePath' | 'title'>;

export interface MarkdownDocWorkbenchProps {
  document: ActiveDocument;
  dirty: boolean;
  statusText: string;
  theme: Theme;
  documents?: readonly MapDocument[];
  openDocuments?: OpenKnowledgeDocuments;
  categories?: readonly string[];
  scrollToFootnoteRequest?: PreviewFootnoteJumpRequest | null;
  chapterRequest?: { headingIndex: number; nonce: number };
  locationRequest?: KnowledgeLocationRequest;
  onReadingHeadingChange?(headingIndex: number): void;
  paneKey?: string;
  compactSplit?: boolean;
  controlledViewMode?: DocViewMode;
  onViewModeChange?(mode: DocViewMode): void;
  /** Turns Markdown into the sanitized HTML the preview shows. */
  renderPreview(markdown: string): { html: string; source: string };
  onSourceChange(source: string): void;
  onSave(): void;
  onRename(title: string): Promise<boolean>;
  onChangeCategory?(category: string): Promise<boolean>;
  onChangeTags?(tags: string[]): Promise<boolean>;
  studyWorkspace?: string;
  onOpenStudyPath?(pathId: string, title: string): void;
  onOpenWikilink?(target: string, options?: OpenKnowledgeNoteOptions): void;
  createLinkedNote?(input: {
    category: string;
    title: string;
    source: string;
  }): Promise<LinkedNoteFile | null>;
  onOpenLinkedNote?(
    note: LinkedNoteFile,
    sourcePath: string,
    blockId: string,
  ): Promise<void>;
  onOpenWhiteboardBacklink?(boardId: string, nodeId: string): void;
  onOpenDocumentVideo?: OpenDocumentVideo;
  onOpenYouTubeLink?(
    videoId: string,
    startSeconds: number,
    fallbackTitle?: string,
  ): void;
  onRunInTerminal?: CodeBlockHandlers['onRunInTerminal'];
  /** Opens the file on the mind map canvas without changing what kind of file it is. */
  onOpenAsMindmap(): void;
  /** Turns the file into a mind map for good. */
  onConvertToMindmap(): void;
}

interface PendingKnowledgePaste extends KnowledgePasteDraft {
  session: number;
  baseSource: string;
  from: number;
  to: number;
  importedByKey?: Record<string, ImportedPasteVisual>;
  failedByKey?: Record<string, string>;
}

const PASTE_IMPORT_CONCURRENCY = 4;

async function importCandidatesWithPartialTolerance(
  candidates: readonly KnowledgePasteDraft['media'][number][],
  documentRelativePath: string,
  cached: Record<string, ImportedPasteVisual>,
): Promise<{
  importedByKey: Record<string, ImportedPasteVisual>;
  failedByKey: Record<string, string>;
}> {
  const importedByKey: Record<string, ImportedPasteVisual> = { ...cached };
  const failedByKey: Record<string, string> = {};
  const pending = candidates.filter(
    (candidate) => !importedByKey[candidate.key],
  );
  let cursor = 0;

  const worker = async () => {
    while (cursor < pending.length) {
      const candidate = pending[cursor];
      cursor += 1;
      try {
        if (candidate.kind === 'svg') {
          importedByKey[candidate.key] = {
            candidate,
            svgSource: preparePastedSvg(String(candidate.value)),
          };
        } else {
          const result = await importDocumentMedia(
            documentRelativePath,
            candidate,
          );
          importedByKey[candidate.key] = {
            candidate,
            mediaId: result.mediaId,
          };
        }
      } catch (error) {
        failedByKey[candidate.key] =
          error instanceof Error ? error.message : String(error);
      }
    }
  };

  const workerCount = Math.min(PASTE_IMPORT_CONCURRENCY, pending.length);
  await Promise.all(Array.from({ length: workerCount }, () => worker()));
  return { importedByKey, failedByKey };
}

interface FootnoteComposerState {
  session: number;
  mode: 'create' | 'edit' | 'code';
  footnoteId: string;
  indexLabel: string;
  selectionFrom: number;
  selectionTo: number;
  anchorContext: string;
  draft: string;
  codeRange?: { from: number; to: number };
  codeLine?: number;
  baseSource?: string;
}

interface CodeBlockComposerState {
  session: number;
  mode: 'insert' | 'edit';
  baseSource: string;
  from: number;
  to: number;
  language: string;
  draft: string;
  previousInfo?: string;
  blockId: string;
  sourceFile: string;
  linkedDocs: string;
}

function CodeBlockDraftPreview({
  code,
  language,
}: {
  code: string;
  language: string;
}) {
  const codeRef = useRef<HTMLElement>(null);
  const gutterRef = useRef<HTMLDivElement>(null);
  const delayedCode = useDebouncedValue(code, 120);
  useEffect(() => {
    if (codeRef.current && gutterRef.current)
      renderCodeLinesInto(
        codeRef.current,
        gutterRef.current,
        delayedCode,
        language,
      );
  }, [delayedCode, language]);
  return (
    <div className="workbench-code-draft-preview seamind-text-code-body">
      <div ref={gutterRef} className="seamind-text-code-gutter" />
      <pre className="seamind-text-code-pre">
        <code ref={codeRef} />
      </pre>
    </div>
  );
}

/**
 * Clean, distraction-free Markdown document workbench supporting single-pane Edit (default),
 * side-by-side Split, and focused Read modes, with ref-stabilized CodeMirror completions.
 */
export default function MarkdownDocWorkbench({
  document,
  dirty,
  statusText,
  theme,
  documents,
  openDocuments,
  categories,
  scrollToFootnoteRequest,
  chapterRequest,
  locationRequest,
  onReadingHeadingChange,
  paneKey,
  compactSplit,
  controlledViewMode,
  onViewModeChange,
  renderPreview,
  onSourceChange,
  onSave,
  onRename,
  onChangeCategory,
  onChangeTags,
  studyWorkspace,
  onOpenStudyPath,
  onOpenWikilink,
  createLinkedNote,
  onOpenLinkedNote,
  onOpenWhiteboardBacklink,
  onOpenDocumentVideo,
  onOpenYouTubeLink,
  onRunInTerminal,
  onOpenAsMindmap,
  onConvertToMindmap,
}: MarkdownDocWorkbenchProps) {
  const editorRef = useRef<MarkdownEditorHandle | null>(null);
  const previewRef = useRef<MarkdownPreviewHandle | null>(null);
  const revealVideoAtSourceRef = useRef<string | null>(null);
  const panesRef = useRef<HTMLDivElement>(null);
  const navigationId = useId();
  const sourceRef = useRef(document.source);
  const documentsRef = useRef<readonly MapDocument[]>(documents ?? []);
  sourceRef.current = document.source;
  documentsRef.current = documents ?? [];

  // Stable extension list created once per mount so background autosave never destroys EditorView.
  const knowledgeExtensions = useMemo(
    () => createKnowledgeEditorExtensions(() => documentsRef.current),
    [],
  );

  const [internalViewMode, setInternalViewMode] = useState<DocViewMode>(() =>
    readStoredViewMode(),
  );
  const viewMode = controlledViewMode ?? internalViewMode;
  const [readingPrefs, setReadingPrefs] = useState<DocReadingPrefs>(() =>
    readDocReadingPrefs(),
  );
  const [readingFullscreen, setReadingFullscreen] = useState(false);

  const updateReadingPrefs = useCallback((patch: Partial<DocReadingPrefs>) => {
    setReadingPrefs((prev) => {
      const next: DocReadingPrefs = {
        ...prev,
        ...patch,
        fontSize: clampBookFontSize(patch.fontSize ?? prev.fontSize),
      };
      writeDocReadingPrefs(next);
      return next;
    });
  }, []);

  useEffect(() => {
    if (viewMode !== 'read') {
      setReadingFullscreen(false);
    }
  }, [viewMode]);

  useEffect(() => {
    if (!readingFullscreen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      if (
        event.defaultPrevented ||
        window.document.querySelector('.seamind-image-lightbox') ||
        window.document.querySelector('.seamind-fn-hover-card.is-pinned')
      ) {
        return;
      }
      event.preventDefault();
      setReadingFullscreen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [readingFullscreen]);
  const [outlineOpen, setOutlineOpen] = useState(false);
  const [outlineWidth, setOutlineWidth] = useState<number>(() =>
    readStoredOutlineWidth(),
  );
  const [splitRatio, setSplitRatio] = useState<number>(() =>
    readStoredDocSplitRatio(),
  );
  const [panesWidth, setPanesWidth] = useState<number>(0);
  const [resizingKind, setResizingKind] = useState<'outline' | 'split' | null>(
    null,
  );
  const outlineDragRef = useRef<{
    pointerId: number;
    startX: number;
    startWidth: number;
    latestWidth: number;
  } | null>(null);
  const splitDragRef = useRef<{
    pointerId: number;
    startX: number;
    startSourceWidth: number;
    availableWidth: number;
    latestRatio: number;
  } | null>(null);
  const [railTab, setRailTab] = useState<'outline' | 'footnotes' | 'links'>(
    'outline',
  );
  const latestOutlineLineRef = useRef<number>(-1);
  const completedChapterRequest = useRef<number | null>(null);
  const outlineListHandleRef = useRef<DocumentOutlineListHandle>(null);
  const outlineListRef = useRef<HTMLDivElement>(null);
  const isHoveringOutlineRef = useRef(false);
  const outlineJumpLockUntilRef = useRef(0);
  const [localFootnoteJump, setLocalFootnoteJump] =
    useState<PreviewFootnoteJumpRequest | null>(null);
  const [addingTag, setAddingTag] = useState(false);
  const [tagDraft, setTagDraft] = useState('');
  const [videoDialogOpen, setVideoDialogOpen] = useState(false);
  const [editorSelection, setEditorSelection] =
    useState<MarkdownSelection | null>(null);
  const [extractingSubnote, setExtractingSubnote] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyVersions, setHistoryVersions] = useState<DocumentVersion[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState('');
  const [selectedVersionId, setSelectedVersionId] = useState<string | null>(
    null,
  );
  const [versionSnapshot, setVersionSnapshot] =
    useState<DocumentVersionSnapshot | null>(null);
  const [pendingPaste, setPendingPaste] =
    useState<PendingKnowledgePaste | null>(null);
  const [pasteBusy, setPasteBusy] = useState(false);
  const [pasteError, setPasteError] = useState('');
  const [footnoteComposer, setFootnoteComposer] =
    useState<FootnoteComposerState | null>(null);
  const [footnoteComposerError, setFootnoteComposerError] = useState('');
  const [codeComposer, setCodeComposer] =
    useState<CodeBlockComposerState | null>(null);
  const [codeComposerError, setCodeComposerError] = useState('');

  useEffect(() => {
    setFootnoteComposer(null);
    setFootnoteComposerError('');
    setCodeComposer(null);
    setCodeComposerError('');
    setEditorSelection(null);
    setHistoryOpen(false);
  }, [document.session]);

  useEffect(() => {
    const el = panesRef.current;
    if (!el) return;
    const syncWidth = () => {
      const next = Math.round(el.getBoundingClientRect().width);
      if (next > 0) setPanesWidth((prev) => (prev === next ? prev : next));
    };
    syncWidth();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(syncWidth);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const effectiveOutlineWidth = useMemo(
    () =>
      clampOutlineWidth(
        outlineWidth,
        panesWidth > 0 ? panesWidth : undefined,
        viewMode,
        Boolean(compactSplit),
      ),
    [outlineWidth, panesWidth, viewMode, compactSplit],
  );

  const handleOutlineResizerPointerDown = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      if (event.button !== 0) return;
      event.preventDefault();
      event.stopPropagation();
      event.currentTarget.setPointerCapture(event.pointerId);
      outlineDragRef.current = {
        pointerId: event.pointerId,
        startX: event.clientX,
        startWidth: effectiveOutlineWidth,
        latestWidth: effectiveOutlineWidth,
      };
      setResizingKind('outline');
    },
    [effectiveOutlineWidth],
  );

  const handleOutlineResizerPointerMove = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      const drag = outlineDragRef.current;
      if (!drag || drag.pointerId !== event.pointerId) return;
      const hostWidth =
        panesRef.current?.getBoundingClientRect().width ?? panesWidth;
      const nextWidth = clampOutlineWidth(
        drag.startWidth + (drag.startX - event.clientX),
        hostWidth > 0 ? hostWidth : undefined,
        viewMode,
        Boolean(compactSplit),
      );
      drag.latestWidth = nextWidth;
      setOutlineWidth(nextWidth);
    },
    [compactSplit, panesWidth, viewMode],
  );

  const finishOutlineResize = useCallback((pointerId: number) => {
    const drag = outlineDragRef.current;
    if (!drag || drag.pointerId !== pointerId) return;
    outlineDragRef.current = null;
    setResizingKind((current) => (current === 'outline' ? null : current));
    writeStoredOutlineWidth(drag.latestWidth);
  }, []);

  const resetOutlineWidth = useCallback(() => {
    setOutlineWidth(DEFAULT_OUTLINE_WIDTH);
    writeStoredOutlineWidth(DEFAULT_OUTLINE_WIDTH);
  }, []);

  const handleOutlineResizerKeyDown = useCallback(
    (event: ReactKeyboardEvent<HTMLDivElement>) => {
      if (
        event.key !== 'ArrowLeft' &&
        event.key !== 'ArrowRight' &&
        event.key !== 'Home'
      ) {
        return;
      }
      event.preventDefault();
      if (event.key === 'Home') {
        resetOutlineWidth();
        return;
      }
      const delta = event.key === 'ArrowLeft' ? 20 : -20;
      const hostWidth =
        panesRef.current?.getBoundingClientRect().width ?? panesWidth;
      const next = clampOutlineWidth(
        effectiveOutlineWidth + delta,
        hostWidth > 0 ? hostWidth : undefined,
        viewMode,
        Boolean(compactSplit),
      );
      setOutlineWidth(next);
      writeStoredOutlineWidth(next);
    },
    [
      compactSplit,
      effectiveOutlineWidth,
      panesWidth,
      resetOutlineWidth,
      viewMode,
    ],
  );

  const handleSplitResizerPointerDown = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      if (event.button !== 0 || viewMode !== 'split') return;
      const hostWidth = panesRef.current?.getBoundingClientRect().width ?? 0;
      const availableWidth = Math.max(
        240,
        hostWidth - (outlineOpen ? effectiveOutlineWidth : 0),
      );
      event.preventDefault();
      event.stopPropagation();
      event.currentTarget.setPointerCapture(event.pointerId);
      splitDragRef.current = {
        pointerId: event.pointerId,
        startX: event.clientX,
        startSourceWidth: availableWidth * splitRatio,
        availableWidth,
        latestRatio: splitRatio,
      };
      setResizingKind('split');
    },
    [effectiveOutlineWidth, outlineOpen, splitRatio, viewMode],
  );

  const handleSplitResizerPointerMove = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      const drag = splitDragRef.current;
      if (!drag || drag.pointerId !== event.pointerId) return;
      const nextRatio = clampDocSplitRatio(
        (drag.startSourceWidth + (event.clientX - drag.startX)) /
          drag.availableWidth,
      );
      drag.latestRatio = nextRatio;
      setSplitRatio(nextRatio);
    },
    [],
  );

  const finishSplitResize = useCallback((pointerId: number) => {
    const drag = splitDragRef.current;
    if (!drag || drag.pointerId !== pointerId) return;
    splitDragRef.current = null;
    setResizingKind((current) => (current === 'split' ? null : current));
    writeStoredDocSplitRatio(drag.latestRatio);
  }, []);

  const resetSplitRatio = useCallback(() => {
    setSplitRatio(DEFAULT_DOC_SPLIT_RATIO);
    writeStoredDocSplitRatio(DEFAULT_DOC_SPLIT_RATIO);
  }, []);

  const handleSplitResizerKeyDown = useCallback(
    (event: ReactKeyboardEvent<HTMLDivElement>) => {
      if (
        event.key !== 'ArrowLeft' &&
        event.key !== 'ArrowRight' &&
        event.key !== 'Home'
      ) {
        return;
      }
      event.preventDefault();
      if (event.key === 'Home') {
        resetSplitRatio();
        return;
      }
      const next = clampDocSplitRatio(
        splitRatio + (event.key === 'ArrowRight' ? 0.04 : -0.04),
      );
      setSplitRatio(next);
      writeStoredDocSplitRatio(next);
    },
    [resetSplitRatio, splitRatio],
  );

  const handleKnowledgePaste = useCallback(
    (event: ClipboardEvent, editor: import('codemirror').EditorView) => {
      const clipboard = event.clipboardData;
      if (!clipboard) return false;
      const selection = editor.state.selection.main;
      const existingFence = codeFenceAtSelection(
        editor.state.doc.toString(),
        selection.from,
        selection.to,
      );
      if (existingFence) {
        event.preventDefault();
        const plain = clipboard.getData('text/plain');
        const html = clipboard.getData('text/html');
        const code =
          plain ||
          (html
            ? (new DOMParser()
                .parseFromString(html, 'text/html')
                .querySelector('pre code, pre')?.textContent ?? '')
            : '');
        if (code) {
          const normalized = code.replace(/\r\n?/g, '\n');
          const localFrom = Math.min(
            existingFence.code.length,
            selection.from - existingFence.bodyFrom,
          );
          const localTo = Math.min(
            existingFence.code.length,
            selection.to - existingFence.bodyFrom,
          );
          const nextCode =
            existingFence.code.slice(0, localFrom) +
            normalized +
            existingFence.code.slice(localTo);
          if (
            selection.from === existingFence.bodyTo ||
            selection.to === existingFence.bodyTo ||
            wouldCloseCodeFence(existingFence, nextCode)
          ) {
            const replacement = fencedCodeMarkdown(
              existingFence.language || 'text',
              nextCode,
              existingFence.info,
            );
            const cursor =
              existingFence.from +
              replacement.indexOf('\n') +
              1 +
              localFrom +
              normalized.length;
            editor.dispatch({
              changes: {
                from: existingFence.from,
                to: existingFence.to,
                insert: replacement,
              },
              selection: { anchor: cursor },
              annotations: Transaction.userEvent.of('input.paste'),
            });
          } else {
            editor.dispatch(
              createPasteTransaction(
                editor.state,
                selection.from,
                selection.to,
                normalized,
              ),
            );
          }
        }
        return true;
      }
      const analyzed = analyzeKnowledgePaste(clipboard);
      const shouldPreview = needsKnowledgePasteReview(
        analyzed,
        !!clipboard.getData('text/plain'),
      );
      if (!shouldPreview) return false;
      event.preventDefault();
      setPasteError('');
      setPendingPaste({
        ...analyzed,
        session: document.session,
        baseSource: sourceRef.current,
        from: editor.state.selection.main.from,
        to: editor.state.selection.main.to,
      });
      return true;
    },
    [document.session],
  );

  const applyPendingPaste = useCallback(
    (paste: PendingKnowledgePaste, text: string): boolean => {
      if (
        paste.session !== document.session ||
        paste.baseSource !== sourceRef.current
      ) {
        setPasteError('文档已变化。请取消后重新粘贴，以免覆盖刚才的编辑。');
        return false;
      }
      if (!editorRef.current) {
        setPasteError('编辑器已关闭。请取消后重新进入编辑视图粘贴。');
        return false;
      }
      try {
        const formatted = formatTextForFootnotePaste(
          sourceRef.current,
          paste.from,
          paste.to,
          text,
        );
        editorRef.current.replaceRange(paste.from, paste.to, formatted.text);
      } catch {
        setPasteError('粘贴位置已失效。请取消后重新粘贴。');
        return false;
      }
      setPendingPaste(null);
      setPasteError('');
      return true;
    },
    [document.session],
  );

  const applyWithPartialImported = useCallback(
    (
      paste: PendingKnowledgePaste,
      importedByKey: Record<string, ImportedPasteVisual>,
    ) => {
      const ordered = paste.media
        .filter((candidate) => candidate.selected)
        .map((candidate) => importedByKey[candidate.key])
        .filter((item): item is ImportedPasteVisual => Boolean(item));
      applyPendingPaste(paste, pasteTextWithMedia(paste.text, ordered));
    },
    [applyPendingPaste],
  );

  const confirmKnowledgePaste = useCallback(async () => {
    const paste = pendingPaste;
    if (!paste || pasteBusy) return;
    if (
      paste.baseSource !== sourceRef.current ||
      paste.session !== document.session
    ) {
      setPasteError('文档已变化。请取消后重新粘贴。');
      return;
    }
    const selected = paste.media.filter((candidate) => candidate.selected);
    if (
      selected.some((candidate) => candidate.kind !== 'svg') &&
      !document.relativePath
    ) {
      setPasteError('请先保存笔记，再导入图片。也可以仅粘贴文本。');
      return;
    }
    setPasteBusy(true);
    setPasteError('');
    try {
      const { importedByKey, failedByKey } =
        await importCandidatesWithPartialTolerance(
          selected,
          document.relativePath,
          paste.importedByKey ?? {},
        );
      const failedCount = Object.keys(failedByKey).length;
      if (failedCount === 0) {
        applyWithPartialImported(paste, importedByKey);
        return;
      }
      const importedCount = selected.filter((c) => importedByKey[c.key]).length;
      setPendingPaste((current) =>
        current && current.session === paste.session
          ? { ...current, importedByKey, failedByKey }
          : current,
      );
      setPasteError(
        `${failedCount} 项导入失败${importedCount > 0 ? `，已缓存 ${importedCount} 项成功结果` : ''}。可点击“重试失败项”，或选择“跳过失败项并粘贴”。`,
      );
    } catch (error) {
      setPasteError(error instanceof Error ? error.message : String(error));
    } finally {
      setPasteBusy(false);
    }
  }, [
    pendingPaste,
    pasteBusy,
    document.relativePath,
    document.session,
    applyWithPartialImported,
  ]);

  const switchViewMode = useCallback(
    (mode: DocViewMode) => {
      if (onViewModeChange) {
        onViewModeChange(mode);
        return;
      }
      setInternalViewMode(mode);
      writeStoredViewMode(mode);
    },
    [onViewModeChange],
  );

  const showEditor = viewMode === 'edit' || viewMode === 'split';
  const showPreview = viewMode === 'split' || viewMode === 'read';

  const previewMarkdown = useDebouncedValue(document.source, 260);
  const resolvedLocation = useMemo(
    () =>
      locationRequest
        ? resolveKnowledgeDocumentLocation(
            document.source,
            locationRequest.location,
            documents,
          )
        : null,
    [document.source, documents, locationRequest],
  );
  const handledEditorLocation = useRef<number | null>(null);
  const [missedLocation, setMissedLocation] = useState<number | null>(null);
  const previewLocationRequest = useMemo(
    () =>
      locationRequest && previewMarkdown === document.source && resolvedLocation
        ? { nonce: locationRequest.nonce, location: resolvedLocation }
        : undefined,
    [locationRequest, previewMarkdown, document.source, resolvedLocation],
  );
  const handleMissingPreviewLocation = useCallback((nonce: number) => {
    setMissedLocation(nonce);
  }, []);
  const locationMissing = Boolean(
    locationRequest &&
    (!resolvedLocation || missedLocation === locationRequest.nonce),
  );
  useEffect(() => {
    if (
      !showEditor ||
      !locationRequest ||
      !resolvedLocation ||
      handledEditorLocation.current === locationRequest.nonce
    )
      return;
    const frame = requestAnimationFrame(() => {
      if (!editorRef.current) return;
      editorRef.current.selectLine(
        resolvedLocation.lineIndex,
        viewMode === 'edit',
      );
      handledEditorLocation.current = locationRequest.nonce;
    });
    return () => cancelAnimationFrame(frame);
  }, [locationRequest, resolvedLocation, showEditor, viewMode]);
  useLayoutEffect(() => {
    if (!showPreview || revealVideoAtSourceRef.current !== previewMarkdown)
      return;
    const frame = requestAnimationFrame(() => {
      revealVideoAtSourceRef.current = null;
      previewRef.current?.jumpToFraction(0);
    });
    return () => cancelAnimationFrame(frame);
  }, [previewMarkdown, showPreview]);
  const basePreview = useMemo(() => {
    if (!showPreview) return { html: '', source: '' };
    return renderPreview(previewMarkdown);
  }, [renderPreview, previewMarkdown, showPreview]);

  const wikilinkDocsCacheRef = useRef<{
    signature: string;
    docs: readonly MapDocument[];
  }>({ signature: '', docs: [] });

  const stableWikilinkDocs = useMemo(() => {
    if (!basePreview.html.includes('[[')) {
      return wikilinkDocsCacheRef.current.docs;
    }
    const list = documents ?? [];
    const signature = list
      .map((doc) => `${doc.kind}:${doc.relativePath}:${doc.title}`)
      .join('\n');
    if (signature !== wikilinkDocsCacheRef.current.signature) {
      wikilinkDocsCacheRef.current = { signature, docs: list };
    }
    return wikilinkDocsCacheRef.current.docs;
  }, [basePreview.html, documents]);

  const preview = useMemo(() => {
    if (!basePreview.html) return basePreview;
    return {
      html: enhanceKnowledgePreviewHtml(basePreview.html, stableWikilinkDocs),
      source: basePreview.source,
    };
  }, [basePreview, stableWikilinkDocs]);

  const handleOpenYouTubeFromPreview = useMemo(() => {
    if (!onOpenYouTubeLink) return undefined;
    return (videoId: string, startSeconds: number) =>
      onOpenYouTubeLink(videoId, startSeconds, document.title);
  }, [onOpenYouTubeLink, document.title]);

  const headings = useMemo(
    () => extractMarkdownHeadings(document.source),
    [document.source],
  );

  const outlineFrameworkItems = useMemo(() => {
    if (headings.length > 0) {
      return headings.map((h, headingIndex) => ({
        ...h,
        isHeading: true,
        headingIndex,
      }));
    }
    // Fallback when a document has no # ATX headings: extract top-level/nested list items
    // or bold section lines so the document's structural framework is always displayed.
    const lines = document.source.split(/\r?\n/);
    const fallback: Array<
      MarkdownHeading & { isHeading: boolean; headingIndex: number }
    > = [];
    let index = 0;
    if (lines[0]?.trim() === '---') {
      const end = lines.findIndex(
        (l, pos) => pos > 0 && (l.trim() === '---' || l.trim() === '...'),
      );
      if (end > 0) index = end + 1;
    }
    let inFence = false;
    for (; index < lines.length; index += 1) {
      const raw = lines[index];
      const trimmed = raw.trim();
      if (/^(`{3,}|~{3,})/.test(trimmed)) {
        inFence = !inFence;
        continue;
      }
      if (inFence || !trimmed) continue;
      const listMatch = raw.match(/^(\s*)([-*+]|\d+[.)])\s+(.*)$/);
      if (listMatch) {
        const indent = listMatch[1].length;
        const depth = Math.min(6, Math.floor(indent / 2) + 1);
        const text = listMatch[3]
          .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
          .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
          .replace(/`+([^`]*)`+/g, '$1')
          .replace(/[*_~]/g, '')
          .trim();
        if (text && !text.startsWith('<!--') && text.length <= 72) {
          fallback.push({
            depth,
            text,
            inlineSource: listMatch[3],
            lineIndex: index,
            isHeading: false,
            headingIndex: -1,
          });
        }
        continue;
      }
      const boldLineMatch = trimmed.match(/^\*\*(.+?)\*\*[:：]?$/);
      if (boldLineMatch) {
        const text = boldLineMatch[1].trim();
        if (text && text.length <= 72) {
          fallback.push({
            depth: 2,
            text,
            inlineSource: text,
            lineIndex: index,
            isHeading: false,
            headingIndex: -1,
          });
        }
      }
    }
    return fallback;
  }, [document.source, headings]);

  const updatePassiveOutlineLine = useCallback((nextLine: number) => {
    latestOutlineLineRef.current = nextLine;
    outlineListHandleRef.current?.setActiveLine(nextLine);
  }, []);

  const handleUserScrollStart = useCallback(() => {
    outlineJumpLockUntilRef.current = 0;
  }, []);

  useEffect(() => {
    outlineJumpLockUntilRef.current = 0;
    updatePassiveOutlineLine(-1);
  }, [document.session, document.relativePath, updatePassiveOutlineLine]);

  const handlePreviewActiveHeadingChange = useCallback(
    (headingIndex: number) => {
      if (Date.now() < outlineJumpLockUntilRef.current) return;
      if (headingIndex < 0 || headingIndex >= headings.length) return;
      onReadingHeadingChange?.(headingIndex);
      const nextLine = headings[headingIndex].lineIndex;
      if (latestOutlineLineRef.current !== nextLine) {
        updatePassiveOutlineLine(nextLine);
      }
    },
    [headings, onReadingHeadingChange, updatePassiveOutlineLine],
  );

  const handlePreviewScrollFractionChange = useCallback(
    (fraction: number) => {
      if (Date.now() < outlineJumpLockUntilRef.current) return;
      if (headings.length > 0 || outlineFrameworkItems.length === 0) return;
      const totalLines = Math.max(1, document.source.split(/\r?\n/).length - 1);
      const approxLine = Math.round(
        Math.max(0, Math.min(1, fraction)) * totalLines,
      );
      const nextLine = pickActiveOutlineLineByLine(
        outlineFrameworkItems,
        approxLine,
      );
      if (nextLine >= 0 && latestOutlineLineRef.current !== nextLine) {
        updatePassiveOutlineLine(nextLine);
      }
    },
    [
      document.source,
      headings.length,
      outlineFrameworkItems,
      updatePassiveOutlineLine,
    ],
  );

  const handleEditorTopVisibleLineChange = useCallback(
    (topLineIndex: number) => {
      if (Date.now() < outlineJumpLockUntilRef.current) return;
      if (outlineFrameworkItems.length === 0) return;
      const nextLine = pickActiveOutlineLineByLine(
        outlineFrameworkItems,
        topLineIndex,
      );
      if (nextLine >= 0 && latestOutlineLineRef.current !== nextLine) {
        updatePassiveOutlineLine(nextLine);
      }
    },
    [outlineFrameworkItems, updatePassiveOutlineLine],
  );

  const handleEditorSelectionChange = useCallback(
    (selection: MarkdownSelection) => {
      setEditorSelection(selection);
      if (Date.now() < outlineJumpLockUntilRef.current) return;
      if (outlineFrameworkItems.length === 0) return;
      const nextLine = pickActiveOutlineLineByLine(
        outlineFrameworkItems,
        selection.lineIndex,
      );
      if (nextLine >= 0 && latestOutlineLineRef.current !== nextLine) {
        updatePassiveOutlineLine(nextLine);
      }
    },
    [outlineFrameworkItems, updatePassiveOutlineLine],
  );

  const handleToggleReadingFullscreen = useCallback(() => {
    setReadingFullscreen((prev) => !prev);
  }, []);

  const footnotes = useMemo(
    () => parseMarkdownFootnotes(document.source).footnotes,
    [document.source],
  );

  const knowledgeLinks = useMemo(
    () =>
      computeDocumentKnowledgeLinks({
        currentPath: document.relativePath,
        currentTitle: document.title,
        source: document.source,
        tags: document.tags,
        category: document.category,
        documents: documents ?? [],
      }),
    [
      document.relativePath,
      document.title,
      document.source,
      document.tags,
      document.category,
      documents,
    ],
  );

  const documentBacklinks = useDocumentBacklinks(
    outlineOpen && railTab === 'links',
    document.relativePath,
    documents,
    openDocuments,
  );

  const [whiteboardBacklinks, setWhiteboardBacklinks] = useState<
    WhiteboardBacklink[]
  >([]);

  useEffect(() => {
    const refs = [document.relativePath, document.title]
      .map((s) => s.trim())
      .filter(Boolean);
    if (refs.length === 0) {
      setWhiteboardBacklinks([]);
      return;
    }
    let cancelled = false;
    void whiteboardApi
      .queryBacklinks('doc', refs)
      .then((rows) => {
        if (!cancelled) setWhiteboardBacklinks(Array.isArray(rows) ? rows : []);
      })
      .catch(() => {
        if (!cancelled) setWhiteboardBacklinks([]);
      });
    return () => {
      cancelled = true;
    };
  }, [document.relativePath, document.title, railTab]);

  const totalKnowledgeLinksCount =
    documentBacklinks.backlinks.length +
    knowledgeLinks.outgoingLinks.length +
    knowledgeLinks.unlinkedMentions.length +
    knowledgeLinks.relatedNotes.length +
    whiteboardBacklinks.length;

  const openHistoryModal = useCallback(async () => {
    if (!document.id) return;
    setHistoryOpen(true);
    setHistoryLoading(true);
    setHistoryError('');
    setVersionSnapshot(null);
    try {
      const list = await libraryApi.listVersions({ documentId: document.id });
      setHistoryVersions(list);
      if (list.length > 0) {
        const firstId = list[0].versionId;
        setSelectedVersionId(firstId);
        const snap = await libraryApi.loadVersion({
          documentId: document.id,
          versionId: firstId,
        });
        setVersionSnapshot(snap);
      } else {
        setSelectedVersionId(null);
      }
    } catch (err) {
      setHistoryError(err instanceof Error ? err.message : String(err));
    } finally {
      setHistoryLoading(false);
    }
  }, [document.id]);

  const selectHistoryVersion = useCallback(
    async (versionId: string) => {
      if (!document.id) return;
      setSelectedVersionId(versionId);
      setHistoryLoading(true);
      setHistoryError('');
      try {
        const snap = await libraryApi.loadVersion({
          documentId: document.id,
          versionId,
        });
        setVersionSnapshot(snap);
      } catch (err) {
        setHistoryError(err instanceof Error ? err.message : String(err));
      } finally {
        setHistoryLoading(false);
      }
    },
    [document.id],
  );

  const restoreSelectedVersion = useCallback(() => {
    if (!versionSnapshot) return;
    if (showEditor && editorRef.current) {
      editorRef.current.applyDocument(versionSnapshot.markdown, {
        focus: true,
      });
    } else {
      onSourceChange(versionSnapshot.markdown);
    }
    setHistoryOpen(false);
  }, [onSourceChange, showEditor, versionSnapshot]);

  const handleWrapSelection = useCallback(
    (kind: 'wikilink' | 'embed' | 'callout') => {
      const sel = editorRef.current?.getSelection() ?? editorSelection;
      if (!sel || sel.to <= sel.from || !editorRef.current) return;
      const raw = sourceRef.current.slice(sel.from, sel.to).trim();
      if (!raw) return;
      if (kind === 'wikilink') {
        editorRef.current.replaceRange(
          sel.from,
          sel.to,
          `[[${raw.replace(/\r?\n/g, ' ')}]]`,
        );
      } else if (kind === 'embed') {
        editorRef.current.replaceRange(
          sel.from,
          sel.to,
          `![[${raw.replace(/\r?\n/g, ' ')}]]`,
        );
      } else {
        const quoted = raw
          .split(/\r?\n/)
          .map((line) => `> ${line}`)
          .join('\n');
        editorRef.current.replaceRange(
          sel.from,
          sel.to,
          `> [!NOTE]\n${quoted}\n`,
        );
      }
      setEditorSelection(null);
    },
    [editorSelection],
  );

  const insertVideo = (markdown: string) => {
    const editor = showEditor ? editorRef.current : null;
    const current = editor?.getValue() ?? sourceRef.current;
    const next = prependDocumentVideo(current, markdown);
    revealVideoAtSourceRef.current = next;
    if (editor) editor.applyDocument(next);
    else onSourceChange(next);
    if (!showPreview) switchViewMode('read');
  };

  const editPreviewSelection = (base: string, next: string) => {
    if (sourceRef.current !== base) return false;
    const editor = showEditor ? editorRef.current : null;
    if (editor) {
      if (editor.getValue() !== base.replace(/\r\n/g, '\n')) return false;
      editor.applyDocument(next);
    } else {
      onSourceChange(next);
    }
    return true;
  };

  const noteLinkMounted = useRef(false);
  const noteLinkPath = useRef(document.relativePath);
  noteLinkPath.current = document.relativePath;
  useEffect(() => {
    noteLinkMounted.current = true;
    return () => {
      noteLinkMounted.current = false;
    };
  }, []);
  const [linkedNoteNotice, setLinkedNoteNotice] = useState('');
  const createdLinkNotes = useRef(new Map<string, LinkedNoteFile>());
  const createNoteFromSelection = async (
    selection: MarkdownPreviewSelection,
    proposedTitle: string,
  ): Promise<string | null> => {
    const title = proposedTitle.trim().replace(/\.md$/i, '').trim();
    const parentPath = document.relativePath;
    const category = document.category || UNFILED_FOLDER;
    if (!createLinkedNote || !onOpenLinkedNote)
      return '当前文档无法新建关联笔记。';
    if (
      !title ||
      // eslint-disable-next-line no-control-regex -- reject control chars in file names
      /[<>:"/\\|?*#[\]\u0000-\u001F]/.test(title) ||
      /[. ]$/.test(title)
    )
      return '请输入可用的笔记名称。';
    if (/[|#[\]\r\n]/.test(parentPath))
      return '当前文件路径包含双链保留字符，请调整文件名后重试。';
    if (sourceRef.current !== selection.source)
      return '正文已变化，请重新选择要链接的文字。';
    const blockId = 'seamind-' + crypto.randomUUID().slice(0, 12);
    const filename = title + '.md';
    if (!linkSelectionWithSourceAnchor(selection, filename, blockId))
      return '无法定位选中文字，请重新选择正文。';
    const retryKey = JSON.stringify([parentPath, title.toLowerCase()]);
    setLinkedNoteNotice('');
    let created = createdLinkNotes.current.get(retryKey);
    if (!created) {
      if (
        documents?.some(
          (item) =>
            item.kind === 'doc' &&
            (item.category || UNFILED_FOLDER) === category &&
            item.title.trim().toLowerCase() === title.toLowerCase(),
        )
      ) {
        return '同目录已存在同名笔记，请从已有文件中选择。';
      }
      const result = await createLinkedNote({
        category,
        title,
        source: `# ${title}\n\n[[${parentPath}|返回原文]]\n`,
      });
      if (!result) return '创建笔记失败，请重试。';
      created = result;
      createdLinkNotes.current.set(retryKey, result);
    }
    const linked = linkSelectionWithSourceAnchor(
      selection,
      created.relativePath,
      blockId,
    );
    if (
      !noteLinkMounted.current ||
      noteLinkPath.current !== parentPath ||
      !linked ||
      !editPreviewSelection(selection.source, linked.source)
    ) {
      const message = `已创建「${created.title}」。请重新选择原文位置，再沿用该笔记。`;
      if (noteLinkMounted.current) setLinkedNoteNotice(message);
      return message;
    }
    try {
      await onOpenLinkedNote(created, parentPath, linked.blockId);
      createdLinkNotes.current.delete(retryKey);
      return null;
    } catch {
      const message = `「${created.title}」已创建，请保存关联并从文档标签打开。`;
      if (noteLinkMounted.current) setLinkedNoteNotice(message);
      return message;
    }
  };

  const relocateVideo = (
    from: number,
    to: number,
    url: string,
    title: string,
  ) => {
    const editor = showEditor ? editorRef.current : null;
    const current = sourceRef.current;
    if (current !== previewMarkdown) return;
    if (editor && editor.getValue() !== current.replace(/\r\n/g, '\n')) return;
    const next = moveDocumentVideo(current, from, to, url, title);
    if (next === current) return;
    if (editor) editor.applyDocument(next);
    else onSourceChange(next);
  };

  const openCodeComposer = useCallback(() => {
    const current = showEditor
      ? (editorRef.current?.getValue() ?? sourceRef.current)
      : sourceRef.current;
    const selection = showEditor
      ? (editorRef.current?.getSelection() ?? editorSelection)
      : null;
    const from = selection?.from ?? current.length;
    const to = selection?.to ?? from;
    const existing = selection ? codeFenceAtSelection(current, from, to) : null;
    setCodeComposerError('');
    setCodeComposer(
      existing
        ? {
            session: document.session,
            mode: 'edit',
            baseSource: current,
            from: existing.from,
            to: existing.to,
            language: existing.language || 'text',
            draft: existing.code,
            previousInfo: existing.info,
            blockId: readCodeBlockMeta(existing.info).id || newCodeBlockId(),
            sourceFile: readCodeBlockMeta(existing.info).sourceFile,
            linkedDocs: readCodeBlockMeta(existing.info).links.join(', '),
          }
        : {
            session: document.session,
            mode: 'insert',
            baseSource: current,
            from,
            to,
            language: 'text',
            draft: current.slice(from, to),
            blockId: newCodeBlockId(),
            sourceFile: '',
            linkedDocs: '',
          },
    );
  }, [document.session, editorSelection, showEditor]);

  const openCodeComposerFromPreview = useCallback<
    NonNullable<CodeBlockHandlers['onOpenCodeBlockEditor']>
  >(
    (_language, renderedCode, sourceRange) => {
      const current = showEditor
        ? (editorRef.current?.getValue() ?? sourceRef.current)
        : sourceRef.current;
      const existing = codeFenceForPreview(current, sourceRange, renderedCode);
      if (!existing) return;
      setCodeComposerError('');
      setCodeComposer({
        session: document.session,
        mode: 'edit',
        baseSource: current,
        from: existing.from,
        to: existing.to,
        language: existing.language || 'text',
        draft: existing.code,
        previousInfo: existing.info,
        blockId: readCodeBlockMeta(existing.info).id || newCodeBlockId(),
        sourceFile: readCodeBlockMeta(existing.info).sourceFile,
        linkedDocs: readCodeBlockMeta(existing.info).links.join(', '),
      });
    },
    [document.session, showEditor],
  );

  const submitCodeComposer = useCallback(() => {
    const composer = codeComposer;
    if (!composer) return;
    const current = showEditor
      ? (editorRef.current?.getValue() ?? sourceRef.current)
      : sourceRef.current;
    if (
      composer.session !== document.session ||
      composer.baseSource !== current
    ) {
      setCodeComposerError('文档已变化，请关闭后重新打开代码块。');
      return;
    }
    const language = composer.language.trim();
    if (!/^[a-z][a-z0-9_+.-]{0,31}$/i.test(language)) {
      setCodeComposerError('请输入有效语言名称，例如 python、sql 或 text。');
      return;
    }
    const normalizedBlock = fencedCodeMarkdown(
      language,
      composer.draft,
      writeCodeBlockInfo(language, composer.previousInfo ?? '', {
        id: composer.blockId,
        sourceFile: composer.sourceFile.trim(),
        links: Array.from(
          new Set(
            composer.linkedDocs
              .split(/[,，\n]/)
              .map((link) => link.trim())
              .filter(Boolean),
          ),
        ),
      }),
    );
    const block = composer.baseSource.includes('\r\n')
      ? normalizedBlock.replace(/\n/g, '\r\n')
      : normalizedBlock;
    const replacement =
      composer.mode === 'insert'
        ? separateMarkdownBlock(
            composer.baseSource,
            composer.from,
            composer.to,
            block,
          )
        : block;
    if (showEditor && editorRef.current) {
      editorRef.current.replaceRange(composer.from, composer.to, replacement);
    } else {
      onSourceChange(
        `${composer.baseSource.slice(0, composer.from)}${replacement}${composer.baseSource.slice(composer.to)}`,
      );
    }
    setCodeComposer(null);
    setCodeComposerError('');
  }, [codeComposer, document.session, onSourceChange, showEditor]);

  const handleExtractSelectionToSubnote = useCallback(async () => {
    const sel = editorRef.current?.getSelection() ?? editorSelection;
    if (!sel || sel.to <= sel.from || !editorRef.current || extractingSubnote) {
      return;
    }
    const raw = sourceRef.current.slice(sel.from, sel.to).trim();
    if (!raw) return;
    const firstLine = raw
      .split(/\r?\n/)[0]
      .replace(/^#+\s*/, '')
      .replace(/[*_`~[\]]/g, '')
      .trim();
    const noteTitle = firstLine.slice(0, 36) || `${document.title} · 子卡`;
    const bodySource = raw.startsWith('#')
      ? raw
      : `# ${noteTitle}\n\n${raw}\n\n## 来源\n\n- 拆自：[[${document.title}]]\n`;
    setExtractingSubnote(true);
    try {
      const created = await libraryApi.createTextDocument({
        kind: 'doc',
        category: document.category || UNFILED_FOLDER,
        title: noteTitle,
        source: bodySource,
      });
      editorRef.current.replaceRange(
        sel.from,
        sel.to,
        `![[${created.document.title}]]`,
      );
      setEditorSelection(null);
      onOpenWikilink?.(created.document.title, { split: true });
    } catch {
      // Fallback: wrap as wikilink if creation fails
      editorRef.current.replaceRange(sel.from, sel.to, `[[${noteTitle}]]`);
      setEditorSelection(null);
    } finally {
      setExtractingSubnote(false);
    }
  }, [
    document.category,
    document.title,
    editorSelection,
    extractingSubnote,
    onOpenWikilink,
  ]);

  const convertUnlinkedMention = useCallback(
    (mention: UnlinkedKnowledgeMention) => {
      const lines = sourceRef.current.split(/\r?\n/);
      const line = lines[mention.lineIndex];
      if (!line) return;
      const title = mention.document.title.trim();
      const idx = line.toLowerCase().indexOf(title.toLowerCase());
      if (idx < 0) return;
      lines[mention.lineIndex] =
        `${line.slice(0, idx)}[[${title}]]${line.slice(idx + title.length)}`;
      const next = lines.join('\n');
      if (showEditor && editorRef.current) {
        editorRef.current.applyDocument(next, {
          lineIndex: mention.lineIndex,
          focus: true,
        });
      } else {
        onSourceChange(next);
      }
    },
    [onSourceChange, showEditor],
  );

  const insertWikilinkReference = useCallback(
    (targetTitle: string) => {
      const sel = showEditor ? editorRef.current?.getSelection() : null;
      if (showEditor && editorRef.current && sel) {
        editorRef.current.replaceRange(sel.from, sel.to, `[[${targetTitle}]]`);
      } else {
        const suffix = sourceRef.current.endsWith('\n') ? '' : '\n';
        onSourceChange(`${sourceRef.current}${suffix}- [[${targetTitle}]]\n`);
      }
    },
    [onSourceChange, showEditor],
  );

  const activeFootnoteJump = useMemo(() => {
    if (!localFootnoteJump) return scrollToFootnoteRequest ?? null;
    if (!scrollToFootnoteRequest) return localFootnoteJump;
    return localFootnoteJump.nonce >= scrollToFootnoteRequest.nonce
      ? localFootnoteJump
      : scrollToFootnoteRequest;
  }, [localFootnoteJump, scrollToFootnoteRequest]);

  useEffect(() => {
    if (!scrollToFootnoteRequest?.id) return;
    const target = footnotes.find((fn) => fn.id === scrollToFootnoteRequest.id);
    if (!target) return;
    if (showEditor) {
      editorRef.current?.selectLine(target.lineIndex, viewMode === 'edit');
    }
  }, [scrollToFootnoteRequest, footnotes, showEditor, viewMode]);

  const openSelectionFootnoteComposer = useCallback(
    (current: string, offset: number, quote?: string) => {
      if (current !== sourceRef.current) return;
      const nextId = nextAvailableFootnoteId(current);
      setFootnoteComposerError('');
      setFootnoteComposer({
        session: document.session,
        mode: 'create',
        footnoteId: nextId,
        indexLabel: nextId,
        baseSource: current,
        selectionFrom: offset,
        selectionTo: offset,
        anchorContext:
          quote?.trim().slice(0, 200) ||
          extractFootnoteAnchorContext(current, offset),
        draft: '',
      });
    },
    [document.session],
  );

  const handleInsertFootnote = useCallback(() => {
    const current = sourceRef.current;
    const selection = showEditor ? editorRef.current?.getSelection() : null;
    openSelectionFootnoteComposer(current, selection?.to ?? current.length);
  }, [openSelectionFootnoteComposer, showEditor]);

  const openEditFootnoteComposer = useCallback(
    (footnoteId: string) => {
      const target = parseMarkdownFootnotes(sourceRef.current).footnotes.find(
        (fn) => fn.id === footnoteId,
      );
      if (!target) return;
      const sourceLines = sourceRef.current.split(/\r?\n/);
      const refLine = target.refLineIndices[0];
      const codeLine = /^code-[a-z0-9-]+-l(\d+)-\d+$/i.exec(target.id)?.[1];
      const anchorContext = codeLine
        ? `代码第 ${codeLine} 行`
        : refLine !== undefined && sourceLines[refLine] !== undefined
          ? sourceLines[refLine].trim().slice(0, 48)
          : `第 ${target.lineIndex + 1} 行`;
      setFootnoteComposerError('');
      setFootnoteComposer({
        session: document.session,
        mode: 'edit',
        footnoteId: target.id,
        indexLabel: String(target.index),
        selectionFrom: 0,
        selectionTo: 0,
        anchorContext,
        draft: target.content,
      });
    },
    [document.session],
  );

  const openCodeFootnoteComposer = useCallback<
    NonNullable<CodeBlockHandlers['onAddCodeFootnote']>
  >(
    (sourceRange, lineNumber) => {
      const current = showEditor
        ? (editorRef.current?.getValue() ?? sourceRef.current)
        : sourceRef.current;
      const fence = codeFenceForPreview(current, sourceRange, '');
      if (!fence) return;
      const blockId = readCodeBlockMeta(fence.info).id || newCodeBlockId();
      const line = Math.max(
        1,
        Math.min(lineNumber, fence.code.split(/\r?\n/).length),
      );
      const footnoteId = nextAvailableFootnoteId(
        current,
        `code-${blockId}-l${line}-`,
      );
      setFootnoteComposerError('');
      setFootnoteComposer({
        session: document.session,
        mode: 'code',
        footnoteId,
        indexLabel: footnoteId,
        selectionFrom: 0,
        selectionTo: 0,
        anchorContext: `${fence.language || 'text'} · 第 ${line} 行`,
        draft: '',
        codeRange: { from: fence.from, to: fence.to },
        codeLine: line,
        baseSource: current,
      });
    },
    [document.session, showEditor],
  );

  const submitFootnoteComposer = useCallback(() => {
    const composer = footnoteComposer;
    if (!composer) return;
    if (composer.session !== document.session) {
      setFootnoteComposer(null);
      return;
    }
    if (!composer.draft.trim()) {
      setFootnoteComposerError('请输入或粘贴脚注内容');
      return;
    }
    if (composer.mode === 'code') {
      const current = showEditor
        ? (editorRef.current?.getValue() ?? sourceRef.current)
        : sourceRef.current;
      if (current !== composer.baseSource || !composer.codeRange) {
        setFootnoteComposerError('文档已变化，请重新定位代码行后添加脚注');
        return;
      }
      const fence = findMarkdownCodeFences(current).find(
        (candidate) =>
          candidate.from === composer.codeRange?.from &&
          candidate.to === composer.codeRange?.to,
      );
      if (!fence) {
        setFootnoteComposerError('代码块已变化，请重新打开');
        return;
      }
      const blockId = composer.footnoteId.match(
        /^code-([a-z0-9-]+)-l\d+-\d+$/i,
      )?.[1];
      if (!blockId) return;
      const meta = readCodeBlockMeta(fence.info);
      const info = writeCodeBlockInfo(fence.language || 'text', fence.info, {
        ...meta,
        id: blockId,
      });
      const updatedFence = fencedCodeMarkdown(
        fence.language || 'text',
        fence.code,
        info,
      );
      const lineEnding = current.includes('\r\n') ? '\r\n' : '\n';
      const withId = `${current.slice(0, fence.from)}${updatedFence.replace(/\n/g, lineEnding)}${current.slice(fence.to)}`;
      const def = formatFootnoteDefinitionBlock(
        composer.footnoteId,
        composer.draft,
      ).replace(/\n/g, lineEnding);
      const nextSource = `${withId.replace(/[\r\n]*$/, '')}${lineEnding}${lineEnding}${def}${lineEnding}`;
      if (showEditor && editorRef.current)
        editorRef.current.applyDocument(nextSource);
      else onSourceChange(nextSource);
      setRailTab('footnotes');
      setFootnoteComposerError('');
      setFootnoteComposer(null);
      return;
    }
    if (
      composer.mode === 'create' &&
      composer.baseSource !== sourceRef.current
    ) {
      setFootnoteComposerError('文档已变化，请重新选择脚注位置');
      return;
    }
    const result = upsertFootnoteInMarkdown(sourceRef.current, {
      mode: composer.mode,
      id: composer.footnoteId,
      selection: {
        from: composer.selectionFrom,
        to: composer.selectionTo,
      },
      content: composer.draft,
    });
    if (showEditor && editorRef.current) {
      editorRef.current.applyDocument(
        result.nextSource,
        composer.mode === 'create' && result.cursorOffsetAfterRef !== undefined
          ? { cursorOffset: result.cursorOffsetAfterRef, focus: true }
          : undefined,
      );
    } else {
      onSourceChange(result.nextSource);
    }
    if (composer.mode === 'create') {
      setRailTab('footnotes');
    }
    setFootnoteComposerError('');
    setFootnoteComposer(null);
  }, [document.session, footnoteComposer, onSourceChange, showEditor]);

  const goToFootnote = (footnote: MarkdownFootnote) => {
    if (showEditor) {
      editorRef.current?.selectLine(footnote.lineIndex, viewMode === 'edit');
    }
    if (showPreview) {
      setLocalFootnoteJump({ id: footnote.id, nonce: Date.now() });
    }
  };

  const handleDeleteFootnote = useCallback(
    (footnote: MarkdownFootnote) => {
      const result = removeFootnoteFromMarkdown(sourceRef.current, footnote.id);
      if (!result.removed) return;
      if (showEditor && editorRef.current) {
        editorRef.current.applyDocument(result.nextSource);
      } else {
        onSourceChange(result.nextSource);
      }
      setLocalFootnoteJump((prev) => (prev?.id === footnote.id ? null : prev));
    },
    [showEditor, onSourceChange],
  );

  const availableCategories = useMemo(() => {
    const set = new Set<string>([UNFILED_FOLDER]);
    if (document.category) set.add(document.category);
    for (const cat of categories ?? []) {
      if (cat.trim()) set.add(cat.trim());
    }
    for (const doc of documents ?? []) {
      if (doc.category?.trim()) set.add(doc.category.trim());
    }
    return [...set].sort((a, b) => a.localeCompare(b, 'zh-CN'));
  }, [categories, documents, document.category]);

  const handleCodeChange = useCallback<
    NonNullable<CodeBlockHandlers['onCodeChange']>
  >(
    (language, previous, next, sourceRange) => {
      const current = sourceRef.current;
      const updated = sourceRange
        ? updateMarkdownCodeFenceAtRange(
            current,
            language,
            sourceRange.lineIndex,
            sourceRange.endLineIndex,
            previous,
            next,
          )
        : updateMarkdownCodeFence(current, language, previous, next);
      if (updated === current) return false;
      onSourceChange(updated);
      return true;
    },
    [onSourceChange],
  );

  const goToOutlineItem = useCallback(
    (item: OutlineFrameworkItem) => {
      outlineJumpLockUntilRef.current = Date.now() + 650;
      updatePassiveOutlineLine(item.lineIndex);
      if (item.headingIndex >= 0) onReadingHeadingChange?.(item.headingIndex);
      if (showEditor) {
        editorRef.current?.selectLine(item.lineIndex, viewMode === 'edit');
      }
      if (showPreview) {
        if (
          item.isHeading &&
          item.headingIndex >= 0 &&
          previewRef.current?.jumpToHeadingIndex(item.headingIndex)
        ) {
          return;
        }
        const totalLines = Math.max(
          1,
          sourceRef.current.split(/\r?\n/).length - 1,
        );
        if (previewRef.current) {
          previewRef.current.jumpToFraction(item.lineIndex / totalLines);
          return;
        }
        const previewEl = panesRef.current?.querySelector<HTMLElement>(
          '.markdown-rendered-preview',
        );
        if (!previewEl) return;
        const scrollRange = Math.max(
          0,
          previewEl.scrollHeight - previewEl.clientHeight,
        );
        previewEl.scrollTo({
          top: Math.round((item.lineIndex / totalLines) * scrollRange),
          behavior: 'smooth',
        });
      }
    },
    [
      onReadingHeadingChange,
      showEditor,
      showPreview,
      updatePassiveOutlineLine,
      viewMode,
    ],
  );

  useEffect(() => {
    if (
      !chapterRequest ||
      chapterRequest.nonce === completedChapterRequest.current
    )
      return;
    const heading = outlineFrameworkItems.find(
      (item) => item.headingIndex === chapterRequest.headingIndex,
    );
    if (!heading) return;
    const frame = requestAnimationFrame(() => {
      completedChapterRequest.current = chapterRequest.nonce;
      goToOutlineItem(heading);
    });
    return () => cancelAnimationFrame(frame);
  }, [chapterRequest, goToOutlineItem, outlineFrameworkItems]);

  const commitNewTag = () => {
    const clean = tagDraft.trim().replace(/^#+/, '').slice(0, 32);
    setTagDraft('');
    setAddingTag(false);
    if (!clean || !onChangeTags) return;
    if (document.tags.includes(clean)) return;
    void onChangeTags([...document.tags, clean]);
  };

  const removeTag = (tagToRemove: string) => {
    if (!onChangeTags) return;
    void onChangeTags(document.tags.filter((tag) => tag !== tagToRemove));
  };

  const STATUS_TAGS = ['状态:待整理', '状态:精读中', '状态:已内化'] as const;
  const activeStatusTag =
    document.tags.find((t) => (STATUS_TAGS as readonly string[]).includes(t)) ??
    '';

  const handleStatusTagChange = (nextStatus: string) => {
    if (!onChangeTags) return;
    const withoutStatus = document.tags.filter(
      (t) => !(STATUS_TAGS as readonly string[]).includes(t),
    );
    void onChangeTags(
      nextStatus ? [nextStatus, ...withoutStatus] : withoutStatus,
    );
  };

  const lineCount = document.source.split('\n').length;
  const [pdfExporting, setPdfExporting] = useState(false);
  const [pdfResult, setPdfResult] = useState<{
    session: number;
    message: string;
  } | null>(null);

  const handleExportPdf = async () => {
    const { title, relativePath, session, source } = document;
    setPdfExporting(true);
    setPdfResult(null);
    try {
      const result = await exportMarkdownPdf({
        title,
        documentPath: relativePath,
        renderHtml: () => renderPreview(source).html,
      });
      if (result === 'saved') {
        setPdfResult({ session, message: '已导出 PDF' });
      }
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      setPdfResult({ session, message: `PDF 导出失败 · ${detail}` });
    } finally {
      setPdfExporting(false);
    }
  };

  const activeCategory = document.category || UNFILED_FOLDER;
  const studyProperty =
    onChangeTags && studyWorkspace && onOpenStudyPath && document.id ? (
      <DocumentStudyProperty
        key={document.id}
        workspace={studyWorkspace}
        documentId={document.id}
        title={document.title}
        tags={document.tags}
        documents={documents ?? []}
        onChangeTags={onChangeTags}
        onOpenStudy={onOpenStudyPath}
      />
    ) : null;

  const documentProperties = (
    <div className="workbench-document-properties">
      <div className="workbench-property-field">
        <span className="workbench-property-label">所属分类</span>
        {onChangeCategory ? (
          <label
            className="workbench-property-picker workbench-folder-chip"
            title={activeCategory}
          >
            <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
              <path
                d="M2 4.5A1.5 1.5 0 0 1 3.5 3h2.88a1.5 1.5 0 0 1 1.06.44l1.12 1.12A1.5 1.5 0 0 0 9.62 5H12.5A1.5 1.5 0 0 1 14 6.5v6a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 2 12.5v-8Z"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.35"
              />
            </svg>
            <span aria-hidden="true">{activeCategory}</span>
            <select
              value={activeCategory}
              aria-label="所属分类目录"
              onChange={(e) => void onChangeCategory(e.target.value)}
            >
              {availableCategories.map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <span className="workbench-folder-static">{activeCategory}</span>
        )}
      </div>

      {onChangeTags && (
        <div className="workbench-property-field">
          <span className="workbench-property-label">研读状态</span>
          <label
            className={`workbench-property-picker workbench-status-prop${activeStatusTag ? ' is-set' : ''}`}
          >
            <span className="workbench-status-dot" aria-hidden="true" />
            <span aria-hidden="true">
              {activeStatusTag.split(':')[1] || '未标记'}
            </span>
            <select
              value={activeStatusTag}
              aria-label="文档状态属性"
              onChange={(e) => handleStatusTagChange(e.target.value)}
            >
              <option value="">未标记</option>
              {STATUS_TAGS.map((tag) => (
                <option key={tag} value={tag}>
                  {tag.split(':')[1]}
                </option>
              ))}
            </select>
          </label>
        </div>
      )}

      {onChangeTags && (
        <div className="workbench-property-field">
          <span className="workbench-property-label">标签</span>
          <div className="workbench-tags-inline" aria-label="文档标签">
            {document.tags
              .filter(
                (tag) => !(STATUS_TAGS as readonly string[]).includes(tag),
              )
              .filter((tag) => !studyProperty || tag !== DOCUMENT_STUDY_TAG)
              .map((tag) => (
                <span key={tag} className="workbench-tag-chip">
                  <span>#{tag}</span>
                  <button
                    type="button"
                    aria-label={`移除标签 ${tag}`}
                    title={`移除 #${tag}`}
                    onClick={() => removeTag(tag)}
                  >
                    ×
                  </button>
                </span>
              ))}
            {addingTag ? (
              <input
                type="text"
                className="workbench-tag-input"
                value={tagDraft}
                placeholder="标签名…"
                maxLength={32}
                autoFocus
                onChange={(e) => setTagDraft(e.target.value)}
                onBlur={commitNewTag}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    commitNewTag();
                  } else if (e.key === 'Escape') {
                    setTagDraft('');
                    setAddingTag(false);
                  }
                }}
              />
            ) : (
              <button
                type="button"
                className="workbench-tag-add"
                title="添加文档标签"
                onClick={() => setAddingTag(true)}
              >
                + 标签
              </button>
            )}
          </div>
        </div>
      )}
      {studyProperty}
    </div>
  );

  return (
    <WorkbenchShell
      badge="DOC"
      label="Markdown 文档工作台"
      title={document.title}
      path={document.relativePath}
      dirty={dirty}
      statusText={
        linkedNoteNotice ||
        (locationMissing
          ? '已打开文件，原定位已变动或不存在'
          : pdfExporting
            ? '正在准备 PDF…'
            : pdfResult?.session === document.session
              ? pdfResult.message
              : statusText)
      }
      summary={`${lineCount} 行 · ${document.source.length} 字`}
      layout="source-preview-outline"
      compact={compactSplit}
      fullscreen={viewMode === 'read' && readingFullscreen}
      onSave={onSave}
      onRename={onRename}
      meta={null}
      actions={
        <>
          <span className="sr-only" role="status">
            {linkedNoteNotice ||
              (locationMissing ? '已打开文件，原定位已变动或不存在' : '')}
          </span>
          {!readingFullscreen && (
            <div
              className="workbench-view-segmented"
              role="group"
              aria-label="文档视图模式"
            >
              <button
                type="button"
                className={viewMode === 'edit' ? 'is-active' : ''}
                aria-pressed={viewMode === 'edit'}
                onClick={() => switchViewMode('edit')}
                title="清爽单栏写作视图"
              >
                编辑
              </button>
              <button
                type="button"
                className={viewMode === 'split' ? 'is-active' : ''}
                aria-pressed={viewMode === 'split'}
                onClick={() => switchViewMode('split')}
                title="源码与预览并排对照"
              >
                分栏
              </button>
              <button
                type="button"
                className={viewMode === 'read' ? 'is-active' : ''}
                aria-pressed={viewMode === 'read'}
                onClick={() => switchViewMode('read')}
                title="纯净阅读视图（支持滚动与书籍翻页两种方式）"
              >
                阅读
              </button>
            </div>
          )}
          <button
            type="button"
            className={outlineOpen ? 'is-active' : ''}
            aria-expanded={outlineOpen}
            aria-controls={outlineOpen ? navigationId : undefined}
            title="显示或隐藏导航侧栏（目录、脚注和双链）"
            onClick={() => setOutlineOpen((open) => !open)}
          >
            导航
          </button>
          <WorkspaceMenu
            label="更多操作"
            panelClassName="workbench-doc-menu"
            details={[
              ...(viewMode === 'read'
                ? [
                    {
                      label: '阅读设置',
                      content: (
                        <MarkdownReadingSettings
                          settings={readingPrefs}
                          onChange={updateReadingPrefs}
                        />
                      ),
                    },
                  ]
                : []),
              ...(!readingFullscreen
                ? [{ label: '文档属性', content: documentProperties }]
                : []),
            ]}
          >
            {!readingFullscreen && <hr role="separator" />}
            {viewMode === 'read' && !readingFullscreen && (
              <>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => setReadingFullscreen(true)}
                >
                  全屏阅读
                </button>
                <hr role="separator" />
              </>
            )}
            {!readingFullscreen && (
              <>
                <button
                  type="button"
                  role="menuitem"
                  disabled={pdfExporting || !document.source.trim()}
                  onClick={() => void handleExportPdf()}
                >
                  {pdfExporting ? '正在导出 PDF…' : '导出 PDF'}
                </button>
                {document.id && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => void openHistoryModal()}
                  >
                    版本历史
                  </button>
                )}
                <hr role="separator" />
                <button
                  type="button"
                  role="menuitem"
                  onClick={openCodeComposer}
                >
                  插入代码块
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => setVideoDialogOpen(true)}
                >
                  插入视频
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    const editor = showEditor ? editorRef.current : null;
                    const next =
                      (editor?.getValue() ?? sourceRef.current) +
                      defaultInlineGraphMarkdown;
                    if (editor) editor.applyDocument(next);
                    else onSourceChange(next);
                    if (!showPreview) switchViewMode('read');
                  }}
                >
                  在文末插入关系图
                </button>
                <button
                  type="button"
                  role="menuitem"
                  title="Ctrl+Alt+F"
                  onClick={handleInsertFootnote}
                >
                  插入脚注
                </button>
                <hr role="separator" />
                <button type="button" role="menuitem" onClick={onOpenAsMindmap}>
                  导图预览
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={onConvertToMindmap}
                >
                  转为导图
                </button>
              </>
            )}
          </WorkspaceMenu>
          {videoDialogOpen && (
            <DocumentVideoDialog
              onInsert={insertVideo}
              onClose={() => setVideoDialogOpen(false)}
            />
          )}
          {readingFullscreen && (
            <button
              type="button"
              title="退出全屏阅读 (Esc)"
              onClick={() => setReadingFullscreen(false)}
            >
              退出全屏
            </button>
          )}
        </>
      }
    >
      <div
        ref={panesRef}
        data-doc-mode={viewMode}
        className={`workbench-split${outlineOpen ? ' has-outline' : ' is-outline-hidden'}${resizingKind ? ' is-resizing' : ''}`}
        style={
          {
            '--workbench-outline-width': `${effectiveOutlineWidth}px`,
            '--workbench-split-left-fr': `${Math.round(splitRatio * 1000)}fr`,
            '--workbench-split-right-fr': `${Math.round((1 - splitRatio) * 1000)}fr`,
          } as CSSProperties
        }
        onKeyDown={(event) => {
          if (
            (event.ctrlKey || event.metaKey) &&
            event.altKey &&
            event.key.toLowerCase() === 'f'
          ) {
            event.preventDefault();
            handleInsertFootnote();
          }
        }}
      >
        {showEditor && (
          <section
            className={`workbench-pane workbench-source-pane${viewMode === 'edit' ? ' is-centered-paper' : ''}`}
            aria-label="Markdown 源码"
          >
            {viewMode === 'split' && (
              <div className="workbench-pane-heading">
                <span className="pane-kicker">SOURCE</span>
                <strong>Markdown</strong>
                <span className="workbench-format">.md</span>
              </div>
            )}
            {editorSelection &&
              editorSelection.to - editorSelection.from >= 2 && (
                <div
                  className="workbench-selection-bar"
                  role="toolbar"
                  aria-label="选中文本快捷加工"
                >
                  <span className="workbench-selection-count">
                    已选 {editorSelection.to - editorSelection.from} 字
                  </span>
                  <button
                    type="button"
                    onClick={() => handleWrapSelection('wikilink')}
                    title="将选中文本转为 [[双链引用]]"
                  >
                    [[双链]]
                  </button>
                  <button
                    type="button"
                    onClick={() => handleWrapSelection('embed')}
                    title="将选中文本转为 ![[块级嵌入]]"
                  >
                    ![[嵌入]]
                  </button>
                  <button
                    type="button"
                    onClick={() => handleWrapSelection('callout')}
                    title="将选中段落包装为 > [!NOTE] 提示框"
                  >
                    &gt; 提示框
                  </button>
                  <button
                    type="button"
                    onClick={openCodeComposer}
                    title="将选中的文本转换为独立代码块"
                  >
                    转代码块
                  </button>
                  <button
                    type="button"
                    onClick={handleInsertFootnote}
                    title="在选中位置附加独立脚注 [^n]"
                  >
                    + 脚注
                  </button>
                  <button
                    type="button"
                    className="is-accent"
                    disabled={extractingSubnote}
                    onClick={() => void handleExtractSelectionToSubnote()}
                    title="将选中段落拆分为同分类下的独立原子笔记，并原地替换为 ![[子笔记]] 嵌入"
                  >
                    {extractingSubnote ? '拆分中…' : '拆为子笔记'}
                  </button>
                </div>
              )}
            <div className="markdown-editor-frame">
              <MarkdownEditor
                ref={editorRef}
                id={`doc-source-${paneKey ? `${paneKey}-` : ''}${document.session}`}
                value={document.source}
                onChange={onSourceChange}
                onSelectionChange={handleEditorSelectionChange}
                onTopVisibleLineChange={handleEditorTopVisibleLineChange}
                onUserScrollStart={handleUserScrollStart}
                extraExtensions={knowledgeExtensions}
                onPaste={handleKnowledgePaste}
                hideMinimap
              />
            </div>
            {viewMode === 'split' && (
              <div
                className={`workbench-split-resizer${resizingKind === 'split' ? ' is-dragging' : ''}`}
                role="separator"
                tabIndex={0}
                aria-orientation="vertical"
                aria-label="拖拽调整源码与预览分栏宽度"
                title="拖拽调整源码与预览比例，双击恢复默认"
                onPointerDown={handleSplitResizerPointerDown}
                onPointerMove={handleSplitResizerPointerMove}
                onPointerUp={(event) => finishSplitResize(event.pointerId)}
                onPointerCancel={(event) => finishSplitResize(event.pointerId)}
                onLostPointerCapture={(event) =>
                  finishSplitResize(event.pointerId)
                }
                onDoubleClick={resetSplitRatio}
                onKeyDown={handleSplitResizerKeyDown}
              />
            )}
          </section>
        )}

        {showPreview && (
          <section
            className={`workbench-pane workbench-preview-pane${viewMode === 'read' ? ' is-centered-paper' : ''}`}
            aria-label="渲染预览"
          >
            {viewMode === 'split' && (
              <div className="workbench-pane-heading">
                <span className="pane-kicker">PREVIEW</span>
                <strong>实时预览</strong>
              </div>
            )}
            <MarkdownPreview
              ref={previewRef}
              html={preview.html}
              source={preview.source}
              selectionSource={previewMarkdown}
              onEditSelection={editPreviewSelection}
              onAddSelectionFootnote={openSelectionFootnoteComposer}
              onCreateNoteFromSelection={
                createLinkedNote && onOpenLinkedNote
                  ? createNoteFromSelection
                  : undefined
              }
              theme={theme}
              documentTitle={document.title}
              readingPrefs={viewMode === 'read' ? readingPrefs : undefined}
              onToggleFullscreen={
                viewMode === 'read' ? handleToggleReadingFullscreen : undefined
              }
              mediaDocumentPath={document.relativePath}
              hideMinimap
              scrollToFootnoteRequest={activeFootnoteJump}
              locationRequest={previewLocationRequest}
              onMissingLocation={handleMissingPreviewLocation}
              onCodeChange={handleCodeChange}
              onOpenCodeBlockEditor={openCodeComposerFromPreview}
              onAddCodeFootnote={openCodeFootnoteComposer}
              documents={documents}
              onOpenWikilink={onOpenWikilink}
              onOpenYouTubeLink={handleOpenYouTubeFromPreview}
              onOpenDocumentVideo={onOpenDocumentVideo}
              onRelocateDocumentVideo={relocateVideo}
              onRunInTerminal={onRunInTerminal}
              onEditFootnote={openEditFootnoteComposer}
              onActiveHeadingChange={handlePreviewActiveHeadingChange}
              onScrollFractionChange={handlePreviewScrollFractionChange}
              onUserScrollStart={handleUserScrollStart}
            />
          </section>
        )}

        {outlineOpen && (
          <nav
            id={navigationId}
            className="workbench-pane workbench-outline-pane"
            aria-label={
              railTab === 'footnotes'
                ? '脚注列表'
                : railTab === 'links'
                  ? '双向链接与关联网络'
                  : '文档目录'
            }
          >
            <div
              className={`workbench-outline-resizer${resizingKind === 'outline' ? ' is-dragging' : ''}`}
              role="separator"
              tabIndex={0}
              aria-orientation="vertical"
              aria-label="拖拽调整目录与正文边界宽度"
              aria-valuemin={180}
              aria-valuemax={560}
              aria-valuenow={effectiveOutlineWidth}
              title="拖拽调整目录/脚注/双链面板宽度，双击恢复默认宽度"
              onPointerDown={handleOutlineResizerPointerDown}
              onPointerMove={handleOutlineResizerPointerMove}
              onPointerUp={(event) => finishOutlineResize(event.pointerId)}
              onPointerCancel={(event) => finishOutlineResize(event.pointerId)}
              onLostPointerCapture={(event) =>
                finishOutlineResize(event.pointerId)
              }
              onDoubleClick={resetOutlineWidth}
              onKeyDown={handleOutlineResizerKeyDown}
            />
            <div className="workbench-pane-heading workbench-rail-tabs">
              <button
                type="button"
                aria-pressed={railTab === 'outline'}
                className={`workbench-rail-tab${railTab === 'outline' ? ' is-active' : ''}`}
                onClick={() => setRailTab('outline')}
              >
                目录 <span>{outlineFrameworkItems.length}</span>
              </button>
              <button
                type="button"
                aria-pressed={railTab === 'footnotes'}
                className={`workbench-rail-tab${railTab === 'footnotes' ? ' is-active' : ''}`}
                onClick={() => setRailTab('footnotes')}
              >
                脚注 <span>{footnotes.length}</span>
              </button>
              <button
                type="button"
                aria-pressed={railTab === 'links'}
                className={`workbench-rail-tab${railTab === 'links' ? ' is-active' : ''}`}
                onClick={() => setRailTab('links')}
              >
                双链 <span>{totalKnowledgeLinksCount}</span>
              </button>
            </div>
            <div
              ref={outlineListRef}
              className="workbench-outline-list"
              onPointerEnter={() => {
                isHoveringOutlineRef.current = true;
              }}
              onPointerLeave={() => {
                isHoveringOutlineRef.current = false;
              }}
            >
              {railTab === 'links' ? (
                <div className="workbench-links-panel">
                  <section className="workbench-links-section">
                    <header className="workbench-links-head">
                      <span>文档反向链接</span>
                      <small>{documentBacklinks.backlinks.length}</small>
                    </header>
                    {documentBacklinks.loading && (
                      <p className="workbench-outline-empty" role="status">
                        正在查找反向链接…
                      </p>
                    )}
                    {!documentBacklinks.loading &&
                      documentBacklinks.failed === 0 &&
                      !documentBacklinks.backlinks.length && (
                        <p className="workbench-outline-empty">
                          暂无其他文档引用当前文件。
                        </p>
                      )}
                    {documentBacklinks.failed > 0 && (
                      <button
                        type="button"
                        className="workbench-link-split-btn"
                        onClick={documentBacklinks.onRetry}
                      >
                        {documentBacklinks.failed} 个文件读取失败 · 重试
                      </button>
                    )}
                    {documentBacklinks.backlinks.map(
                      ({ document: linkedDoc, count, occurrences }) => (
                        <div
                          className="workbench-backlink-file"
                          key={linkedDoc.relativePath}
                        >
                          <button
                            type="button"
                            className="workbench-link-main"
                            title={linkedDoc.relativePath}
                            onClick={(event) =>
                              onOpenWikilink?.(linkedDoc.relativePath, {
                                location: occurrences[0],
                                split:
                                  event.altKey ||
                                  event.ctrlKey ||
                                  event.metaKey,
                              })
                            }
                          >
                            <span className="workbench-link-title">
                              {linkedDoc.title}
                            </span>
                            <span className="workbench-link-line">
                              {count} 处
                            </span>
                          </button>
                          <div
                            className="workbench-backlink-path"
                            title={linkedDoc.relativePath}
                          >
                            {linkedDoc.relativePath}
                          </div>
                          <details>
                            <summary>查看引用</summary>
                            {occurrences.map((reference, ordinal) => (
                              <button
                                key={JSON.stringify([
                                  reference.lineIndex,
                                  ordinal,
                                ])}
                                type="button"
                                title={reference.context}
                                onClick={(event) =>
                                  onOpenWikilink?.(linkedDoc.relativePath, {
                                    split:
                                      event.altKey ||
                                      event.ctrlKey ||
                                      event.metaKey,
                                    location: reference,
                                  })
                                }
                              >
                                <small>第 {reference.lineIndex + 1} 行</small>
                                <span>
                                  {reference.context ||
                                    (reference.kind === 'reference'
                                      ? reference.rawTarget
                                      : '打开引用')}
                                </span>
                              </button>
                            ))}
                          </details>
                        </div>
                      ),
                    )}
                  </section>
                  <section className="workbench-links-section">
                    <header className="workbench-links-head">
                      <span>出链与嵌入</span>
                      <small>{knowledgeLinks.outgoingLinks.length}</small>
                    </header>
                    {knowledgeLinks.outgoingLinks.length === 0 ? (
                      <p className="workbench-outline-empty">
                        使用 [[笔记名]]、[[笔记名#章节]] 或 ![[嵌入笔记]]
                        建立知识连接。
                      </p>
                    ) : (
                      knowledgeLinks.outgoingLinks.map((link, idx) => (
                        <div
                          key={`${link.rawTarget}-${link.lineIndex}-${idx}`}
                          className="workbench-link-row"
                        >
                          <button
                            type="button"
                            className="workbench-link-main"
                            title={`第 ${link.lineIndex + 1} 行 · ${link.resolved ? '打开' : '新建'}「${link.rawTarget}」`}
                            onClick={(event) =>
                              onOpenWikilink?.(link.rawTarget, {
                                split:
                                  event.altKey ||
                                  event.ctrlKey ||
                                  event.metaKey,
                                allowCreate: !link.resolved,
                              })
                            }
                          >
                            <span
                              className={`workbench-link-badge${link.isEmbed ? ' is-embed' : ''}${link.resolved ? '' : ' is-missing'}`}
                            >
                              {link.isEmbed
                                ? 'EMBED'
                                : link.resolved
                                  ? 'LINK'
                                  : '新建'}
                            </span>
                            <span className="workbench-link-title">
                              {link.displayLabel}
                            </span>
                            <span className="workbench-link-line">
                              L{link.lineIndex + 1}
                            </span>
                          </button>
                          <button
                            type="button"
                            className="workbench-link-split-btn"
                            title="在右侧分屏窗格中并排打开"
                            disabled={!link.resolved}
                            onClick={() =>
                              onOpenWikilink?.(link.rawTarget, {
                                split: true,
                                allowCreate: false,
                              })
                            }
                          >
                            分栏
                          </button>
                        </div>
                      ))
                    )}
                  </section>

                  {knowledgeLinks.unlinkedMentions.length > 0 && (
                    <section className="workbench-links-section">
                      <header className="workbench-links-head">
                        <span>未链接提及（可一键转双链）</span>
                        <small>{knowledgeLinks.unlinkedMentions.length}</small>
                      </header>
                      {knowledgeLinks.unlinkedMentions.map((mention) => (
                        <div
                          key={`unlinked-${mention.document.relativePath}`}
                          className="workbench-link-row is-unlinked"
                        >
                          <button
                            type="button"
                            className="workbench-link-main"
                            title={mention.lineText}
                            onClick={() => {
                              if (showEditor && editorRef.current) {
                                editorRef.current.selectLine(
                                  mention.lineIndex,
                                  true,
                                );
                              }
                            }}
                          >
                            <span className="workbench-link-badge">提及</span>
                            <span className="workbench-link-title">
                              {mention.document.title}
                            </span>
                            <span className="workbench-link-line">
                              L{mention.lineIndex + 1}
                            </span>
                          </button>
                          <button
                            type="button"
                            className="workbench-link-split-btn is-convert"
                            title={`将第 ${mention.lineIndex + 1} 行的「${mention.document.title}」转为 [[双链]]`}
                            onClick={() => convertUnlinkedMention(mention)}
                          >
                            + 双链
                          </button>
                        </div>
                      ))}
                    </section>
                  )}

                  <section className="workbench-links-section">
                    <header className="workbench-links-head">
                      <span>白板反向链接</span>
                      <small>{whiteboardBacklinks.length}</small>
                    </header>
                    {whiteboardBacklinks.length === 0 ? (
                      <p className="workbench-outline-empty">
                        在白板中拖入该笔记或在字段中输入 [[{document.title}]]
                        即可自动建立双向反链。
                      </p>
                    ) : (
                      whiteboardBacklinks.map((item) => (
                        <div
                          key={`wb-bl-${item.id}`}
                          className="workbench-link-row"
                        >
                          <button
                            type="button"
                            className="workbench-link-main"
                            title={`白板「${item.boardTitle}」· 卡片「${item.nodeTitle}」(${item.fieldKey})\n点击分屏跳转定位`}
                            onClick={() =>
                              onOpenWhiteboardBacklink?.(
                                item.boardId,
                                item.nodeId,
                              )
                            }
                          >
                            <span className="workbench-link-badge">白板</span>
                            <span className="workbench-link-title">
                              {item.boardTitle} · {item.nodeTitle}
                            </span>
                            <span className="workbench-link-line">
                              {item.fieldKey}
                            </span>
                          </button>
                        </div>
                      ))
                    )}
                  </section>

                  <section className="workbench-links-section">
                    <header className="workbench-links-head">
                      <span>同源与标签关联笔记</span>
                      <small>{knowledgeLinks.relatedNotes.length}</small>
                    </header>
                    {knowledgeLinks.relatedNotes.length === 0 ? (
                      <p className="workbench-outline-empty">
                        添加相同 #标签 或同分类下的相关笔记会自动聚合在此。
                      </p>
                    ) : (
                      knowledgeLinks.relatedNotes.map(
                        ({ document: rel, reason }) => (
                          <div
                            key={`rel-${rel.relativePath}`}
                            className="workbench-link-row"
                          >
                            <button
                              type="button"
                              className="workbench-link-main"
                              title={`${rel.title}\n${reason}`}
                              onClick={() => onOpenWikilink?.(rel.title)}
                            >
                              <span className="workbench-link-title">
                                {rel.title}
                              </span>
                              <span className="workbench-link-line">
                                {reason}
                              </span>
                            </button>
                            <button
                              type="button"
                              className="workbench-link-split-btn"
                              title="在当前文档中插入 [[双链]] 引用"
                              onClick={() => insertWikilinkReference(rel.title)}
                            >
                              + 引用
                            </button>
                            <button
                              type="button"
                              className="workbench-link-split-btn"
                              title="在分屏副窗格中打开对照"
                              onClick={() =>
                                onOpenWikilink?.(rel.title, { split: true })
                              }
                            >
                              分栏
                            </button>
                          </div>
                        ),
                      )
                    )}
                  </section>
                </div>
              ) : railTab === 'footnotes' ? (
                footnotes.length === 0 ? (
                  <p className="workbench-outline-empty">
                    点击工具栏「+ 脚注」或使用 [^1]
                    语法添加脚注后，会汇集在此处方便定位。
                  </p>
                ) : (
                  footnotes.map((footnote) => (
                    <div
                      key={footnote.id}
                      className="workbench-outline-footnote-row"
                    >
                      <button
                        type="button"
                        className="workbench-outline-footnote-item"
                        title={`第 ${footnote.lineIndex + 1} 行 · [^${footnote.id}]`}
                        onClick={() => goToFootnote(footnote)}
                      >
                        <span className="workbench-outline-fn-badge">
                          [{footnoteDisplayLabel(footnote)}]
                          {/^\d+$/.test(footnote.id) ? '' : ' ' + footnote.id}
                        </span>
                        <span className="workbench-outline-fn-text">
                          {footnote.plainText || '（空白脚注，点击补全内容）'}
                        </span>
                      </button>
                      <div className="workbench-outline-footnote-actions">
                        <button
                          type="button"
                          className="workbench-outline-footnote-edit"
                          aria-label={`编辑脚注 [^${footnote.id}]`}
                          title={`在独立编辑框中修改脚注 [^${footnote.id}]`}
                          onClick={() => openEditFootnoteComposer(footnote.id)}
                        >
                          编辑
                        </button>
                        <button
                          type="button"
                          className="workbench-outline-footnote-delete"
                          aria-label={`删除脚注 [^${footnote.id}]`}
                          title={`删除脚注 [^${footnote.id}] 及其正文引用`}
                          onClick={() => handleDeleteFootnote(footnote)}
                        >
                          删除
                        </button>
                      </div>
                    </div>
                  ))
                )
              ) : (
                <DocumentOutlineList
                  ref={outlineListHandleRef}
                  items={outlineFrameworkItems}
                  path={document.relativePath}
                  initialActiveLine={latestOutlineLineRef.current}
                  scrollContainerRef={outlineListRef}
                  isHoveringRef={isHoveringOutlineRef}
                  onSelectItem={goToOutlineItem}
                />
              )}
            </div>
          </nav>
        )}
      </div>
      {pendingPaste && (
        <div className="workbench-paste-overlay">
          <section
            className="workbench-paste-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="knowledge-paste-title"
            onKeyDown={(event) => {
              if (event.key === 'Escape' && !pasteBusy) setPendingPaste(null);
            }}
          >
            <div className="workbench-paste-heading">
              <div>
                <small>CLIPBOARD / 导入检查</small>
                <h2 id="knowledge-paste-title">粘贴到知识库</h2>
              </div>
              <button
                type="button"
                disabled={pasteBusy}
                onClick={() => setPendingPaste(null)}
                aria-label="关闭粘贴检查"
              >
                ×
              </button>
            </div>
            <p className="workbench-paste-summary">
              文本 {pendingPaste.text.length.toLocaleString()} 字 · 链接{' '}
              {pendingPaste.linkCount} 条 · 图片{' '}
              {
                pendingPaste.media.filter(
                  (candidate) => candidate.kind !== 'svg',
                ).length
              }{' '}
              张 · SVG{' '}
              {
                pendingPaste.media.filter(
                  (candidate) => candidate.kind === 'svg',
                ).length
              }{' '}
              个
            </p>
            {pendingPaste.possibleMissingDiagram && (
              <p className="workbench-paste-warning">
                文本提到了图示，但剪贴板没有附带图形本体；图片链接可尝试导入，缺失的图示需单独复制或截图。
              </p>
            )}
            {pendingPaste.richHtml && (
              <p className="workbench-paste-warning">
                检测到网页富文本。本次保存为可编辑
                Markdown；原网页的复杂排版、表格和代码样式可能无法完整保留。
              </p>
            )}
            {pendingPaste.svgCount > 0 && (
              <p className="workbench-paste-footnote">
                SVG
                图形将经安全检查后作为可编辑源码写入笔记，并在阅读视图中渲染。
              </p>
            )}
            {pendingPaste.canvasCount > 0 && (
              <p className="workbench-paste-warning">
                检测到 {pendingPaste.canvasCount} 个
                Canvas。网页剪贴板通常不包含其像素；如列表中没有对应图片，请单独粘贴截图。
              </p>
            )}
            {pendingPaste.unsupportedCount > 0 && (
              <p className="workbench-paste-warning">
                另有 {pendingPaste.unsupportedCount} 个图片来源不支持或超过 10
                MB，未列入导入。
              </p>
            )}
            {pendingPaste.media.length > 0 && (
              <div className="workbench-paste-media" aria-label="待导入图形">
                {pendingPaste.media.map((candidate) => {
                  const rowError = pendingPaste.failedByKey?.[candidate.key];
                  const isImported = Boolean(
                    pendingPaste.importedByKey?.[candidate.key],
                  );
                  return (
                    <label
                      key={candidate.key}
                      className={`workbench-paste-media-row${rowError ? ' is-failed' : isImported ? ' is-imported' : ''}`}
                    >
                      <input
                        type="checkbox"
                        checked={candidate.selected}
                        disabled={pasteBusy}
                        onChange={(event) =>
                          setPendingPaste((current) => {
                            if (!current) return null;
                            const nextFailed = { ...current.failedByKey };
                            delete nextFailed[candidate.key];
                            return {
                              ...current,
                              failedByKey: nextFailed,
                              media: current.media.map((item) =>
                                item.key === candidate.key
                                  ? {
                                      ...item,
                                      selected: event.target.checked,
                                    }
                                  : item,
                              ),
                            };
                          })
                        }
                      />
                      <span title={candidate.label}>{candidate.label}</span>
                      <small>
                        {rowError
                          ? '导入失败'
                          : isImported
                            ? '已就绪'
                            : candidate.kind === 'svg'
                              ? '可编辑 SVG'
                              : candidate.kind === 'remote'
                                ? '网络图片'
                                : '剪贴板图片'}
                      </small>
                      {rowError && (
                        <p className="workbench-paste-row-error">{rowError}</p>
                      )}
                    </label>
                  );
                })}
              </div>
            )}
            <p className="workbench-paste-footnote">
              文本中的图片链接和 SVG
              源码会原位替换；剪贴板单独附带的图形会追加在末尾。普通链接保持为链接。
            </p>
            {pasteError && (
              <p className="workbench-paste-error" role="alert">
                {pasteError}
              </p>
            )}
            <div className="workbench-paste-actions">
              <button
                type="button"
                disabled={pasteBusy}
                onClick={() => setPendingPaste(null)}
              >
                取消
              </button>
              <button
                type="button"
                disabled={pasteBusy}
                onClick={() =>
                  applyPendingPaste(
                    pendingPaste,
                    finalizeSkippedPasteMedia(pendingPaste.text),
                  )
                }
              >
                仅粘贴文本
              </button>
              {Object.keys(pendingPaste.failedByKey ?? {}).length > 0 && (
                <button
                  type="button"
                  disabled={pasteBusy}
                  onClick={() =>
                    applyWithPartialImported(
                      pendingPaste,
                      pendingPaste.importedByKey ?? {},
                    )
                  }
                >
                  跳过失败项并粘贴
                </button>
              )}
              <button
                type="button"
                className="is-primary"
                disabled={pasteBusy}
                autoFocus
                onClick={() => void confirmKnowledgePaste()}
              >
                {pasteBusy
                  ? '正在导入…'
                  : pendingPaste.media.some(
                        (candidate) =>
                          candidate.selected &&
                          Boolean(pendingPaste.failedByKey?.[candidate.key]),
                      )
                    ? '重试失败项'
                    : '确认粘贴'}
              </button>
            </div>
          </section>
        </div>
      )}
      {codeComposer && (
        <div
          className="workbench-paste-overlay"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) {
              setCodeComposer(null);
              setCodeComposerError('');
            }
          }}
        >
          <section
            className="workbench-paste-dialog workbench-code-composer-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="workbench-code-composer-title"
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                event.stopPropagation();
                setCodeComposer(null);
                setCodeComposerError('');
              }
            }}
          >
            <div className="workbench-paste-heading">
              <div>
                <small>
                  CODE / {codeComposer.mode === 'insert' ? '新建' : '编辑'}
                </small>
                <h2 id="workbench-code-composer-title">
                  {codeComposer.mode === 'insert' ? '新建代码块' : '编辑代码块'}
                </h2>
              </div>
              <button
                type="button"
                aria-label="关闭代码块编辑"
                onClick={() => {
                  setCodeComposer(null);
                  setCodeComposerError('');
                }}
              >
                ×
              </button>
            </div>
            <form
              className="workbench-code-composer-form"
              onSubmit={(event) => {
                event.preventDefault();
                submitCodeComposer();
              }}
            >
              <label className="workbench-code-composer-language">
                <span>语言</span>
                <input
                  value={codeComposer.language}
                  list={`workbench-code-languages-${paneKey ?? 'main'}-${document.session}`}
                  onChange={(event) => {
                    setCodeComposer((current) =>
                      current
                        ? { ...current, language: event.target.value }
                        : null,
                    );
                    setCodeComposerError('');
                  }}
                  aria-label="代码语言"
                  spellCheck={false}
                />
                <datalist
                  id={`workbench-code-languages-${paneKey ?? 'main'}-${document.session}`}
                >
                  {[
                    'text',
                    'python',
                    'javascript',
                    'typescript',
                    'sql',
                    'json',
                    'bash',
                    'powershell',
                    'r',
                    'c',
                    'cpp',
                    'rust',
                    'html',
                    'css',
                    'markdown',
                  ].map((language) => (
                    <option value={language} key={language} />
                  ))}
                </datalist>
              </label>
              <div className="workbench-code-composer-meta">
                <label>
                  <span>源文件位置</span>
                  <input
                    value={codeComposer.sourceFile}
                    placeholder="例如 src/analysis/tick.py"
                    onChange={(event) =>
                      setCodeComposer((current) =>
                        current
                          ? { ...current, sourceFile: event.target.value }
                          : null,
                      )
                    }
                    spellCheck={false}
                  />
                </label>
                <label>
                  <span>关联技术笔记</span>
                  <input
                    value={codeComposer.linkedDocs}
                    placeholder="笔记标题或相对路径，多个用逗号分隔"
                    onChange={(event) =>
                      setCodeComposer((current) =>
                        current
                          ? { ...current, linkedDocs: event.target.value }
                          : null,
                      )
                    }
                    spellCheck={false}
                  />
                  <select
                    aria-label="从知识库选择关联笔记"
                    value=""
                    onChange={(event) => {
                      const target = event.target.value;
                      if (!target) return;
                      setCodeComposer((current) =>
                        current
                          ? {
                              ...current,
                              linkedDocs: [current.linkedDocs.trim(), target]
                                .filter(Boolean)
                                .join(', '),
                            }
                          : null,
                      );
                    }}
                  >
                    <option value="">+ 从知识库选择…</option>
                    {(documents ?? [])
                      .filter((item) => item.kind === 'doc')
                      .map((item) => (
                        <option
                          key={item.relativePath}
                          value={item.relativePath}
                        >
                          {item.title} · {item.relativePath}
                        </option>
                      ))}
                  </select>
                </label>
              </div>
              <textarea
                autoFocus
                className="workbench-code-composer-textarea seamind-fn-hover-scroll"
                value={codeComposer.draft}
                aria-label="代码块内容"
                placeholder="在这里粘贴或输入代码…"
                spellCheck={false}
                wrap="off"
                onChange={(event) =>
                  setCodeComposer((current) =>
                    current ? { ...current, draft: event.target.value } : null,
                  )
                }
                onPaste={(event) => {
                  const plain = event.clipboardData.getData('text/plain');
                  const html = event.clipboardData.getData('text/html');
                  const raw =
                    plain ||
                    (html
                      ? (new DOMParser()
                          .parseFromString(html, 'text/html')
                          .querySelector('pre code, pre')?.textContent ?? '')
                      : '');
                  if (!raw) return;
                  event.preventDefault();
                  const area = event.currentTarget;
                  area.setRangeText(
                    raw.replace(/\r\n?/g, '\n'),
                    area.selectionStart,
                    area.selectionEnd,
                    'end',
                  );
                  setCodeComposer((current) =>
                    current ? { ...current, draft: area.value } : null,
                  );
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Tab' && !event.shiftKey) {
                    event.preventDefault();
                    const area = event.currentTarget;
                    area.setRangeText(
                      '\t',
                      area.selectionStart,
                      area.selectionEnd,
                      'end',
                    );
                    setCodeComposer((current) =>
                      current ? { ...current, draft: area.value } : null,
                    );
                  } else if (
                    (event.ctrlKey || event.metaKey) &&
                    event.key === 'Enter'
                  ) {
                    event.preventDefault();
                    submitCodeComposer();
                  }
                }}
              />
              <details className="workbench-code-preview-details" open>
                <summary>语法预览 · {codeComposer.language || 'text'}</summary>
                <CodeBlockDraftPreview
                  code={codeComposer.draft}
                  language={codeComposer.language}
                />
              </details>
              {codeComposerError && (
                <p className="workbench-paste-error" role="alert">
                  {codeComposerError}
                </p>
              )}
              <p className="workbench-code-composer-hint">
                纯文本粘贴保留缩进、Tab 与空行 · Ctrl+Enter 保存
              </p>
              <div className="workbench-paste-actions">
                <button
                  type="button"
                  onClick={() => {
                    setCodeComposer(null);
                    setCodeComposerError('');
                  }}
                >
                  取消
                </button>
                <button type="submit" className="is-primary">
                  {codeComposer.mode === 'insert' ? '插入代码块' : '保存代码块'}
                </button>
              </div>
            </form>
          </section>
        </div>
      )}
      {footnoteComposer && (
        <div
          className="workbench-paste-overlay"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) {
              setFootnoteComposer(null);
              setFootnoteComposerError('');
            }
          }}
        >
          <section
            className="workbench-paste-dialog workbench-fn-composer-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="workbench-fn-composer-title"
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                setFootnoteComposer(null);
                setFootnoteComposerError('');
              }
            }}
          >
            <div className="workbench-paste-heading">
              <div>
                <small>
                  {footnoteComposer.mode === 'code'
                    ? `CODE FOOTNOTE / 第 ${footnoteComposer.codeLine} 行`
                    : footnoteComposer.mode === 'create'
                      ? `FOOTNOTE / 插入 [^${footnoteComposer.footnoteId}]`
                      : `FOOTNOTE / 编辑 [${footnoteComposer.indexLabel}] [^${footnoteComposer.footnoteId}]`}
                </small>
                <h2 id="workbench-fn-composer-title">
                  {footnoteComposer.mode === 'code'
                    ? '为代码行添加脚注'
                    : footnoteComposer.mode === 'create'
                      ? '新建独立脚注'
                      : '编辑脚注内容'}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => {
                  setFootnoteComposer(null);
                  setFootnoteComposerError('');
                }}
                aria-label="关闭脚注编辑"
              >
                ×
              </button>
            </div>
            {footnoteComposer.anchorContext && (
              <p className="workbench-fn-composer-context">
                <span>定位上下文：</span>
                <code>{footnoteComposer.anchorContext}</code>
              </p>
            )}
            <form
              className="workbench-fn-composer-form"
              onSubmit={(event) => {
                event.preventDefault();
                submitFootnoteComposer();
              }}
            >
              <textarea
                autoFocus
                className="workbench-fn-composer-textarea seamind-fn-hover-scroll"
                aria-label="脚注内容"
                value={footnoteComposer.draft}
                placeholder="输入或直接粘贴多段解释、原文摘录、列表或代码块；空行后续段落会自动保持在脚注区块内…"
                onChange={(event) => {
                  const value = event.target.value;
                  setFootnoteComposer((prev) =>
                    prev ? { ...prev, draft: value } : null,
                  );
                  if (footnoteComposerError && value.trim()) {
                    setFootnoteComposerError('');
                  }
                }}
                onKeyDown={(event) => {
                  if (
                    (event.ctrlKey || event.metaKey) &&
                    event.key === 'Enter'
                  ) {
                    event.preventDefault();
                    submitFootnoteComposer();
                  }
                }}
              />
              {footnoteComposerError && (
                <p className="workbench-paste-error" role="alert">
                  {footnoteComposerError}
                </p>
              )}
              <p className="workbench-fn-composer-hint">
                与正文完全隔离编辑 · 自动生成规范缩进区块（兼容星系图与导览） ·
                Ctrl+Enter 保存
              </p>
              <div className="workbench-paste-actions workbench-fn-composer-actions">
                <button
                  type="button"
                  onClick={() => {
                    setFootnoteComposer(null);
                    setFootnoteComposerError('');
                  }}
                >
                  取消
                </button>
                <button type="submit" className="is-primary">
                  保存脚注
                </button>
              </div>
            </form>
          </section>
        </div>
      )}

      {historyOpen && (
        <div
          className="workbench-paste-overlay"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setHistoryOpen(false);
          }}
        >
          <section
            className="workbench-paste-dialog workbench-history-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="workbench-history-title"
          >
            <div className="workbench-paste-heading">
              <div>
                <small>VERSION HISTORY / 历史快照与行级 Hunk Diff</small>
                <h2 id="workbench-history-title">{document.title}</h2>
              </div>
              <button
                type="button"
                onClick={() => setHistoryOpen(false)}
                aria-label="关闭历史版本"
              >
                ×
              </button>
            </div>
            {historyError && (
              <p className="workbench-paste-error" role="alert">
                {historyError}
              </p>
            )}
            <div className="workbench-history-body">
              <aside className="workbench-history-list">
                {historyLoading && historyVersions.length === 0 ? (
                  <p className="workbench-outline-empty">正在读取版本历史…</p>
                ) : historyVersions.length === 0 ? (
                  <p className="workbench-outline-empty">
                    当前文档暂无历史快照，修改保存后会自动生成版本记录。
                  </p>
                ) : (
                  historyVersions.map((ver) => (
                    <button
                      key={ver.versionId}
                      type="button"
                      className={`workbench-history-item${selectedVersionId === ver.versionId ? ' is-active' : ''}`}
                      onClick={() => void selectHistoryVersion(ver.versionId)}
                    >
                      <strong>
                        {new Intl.DateTimeFormat('zh-CN', {
                          month: '2-digit',
                          day: '2-digit',
                          hour: '2-digit',
                          minute: '2-digit',
                          second: '2-digit',
                        }).format(
                          ver.createdAt < 1e11
                            ? ver.createdAt * 1000
                            : ver.createdAt,
                        )}
                      </strong>
                      <span>
                        {ver.source} · {ver.markdownBytes.toLocaleString()} B
                      </span>
                    </button>
                  ))
                )}
              </aside>
              <div className="workbench-history-diff">
                {versionSnapshot ? (
                  (() => {
                    const diff = buildMarkdownDiffHunks(
                      versionSnapshot.markdown,
                      document.source,
                    );
                    return (
                      <>
                        <div className="workbench-history-diff-head">
                          <span>
                            历史版本 vs 当前草稿（+{diff.totalAdded} / −
                            {diff.totalRemoved} 行）
                          </span>
                          <span>
                            快照共 {versionSnapshot.markdown.split('\n').length}{' '}
                            行
                          </span>
                        </div>
                        <pre className="workbench-history-diff-pre">
                          {diff.hunks.length > 0
                            ? diff.hunks
                                .map((hunk) =>
                                  [
                                    hunk.header,
                                    ...hunk.lines.map((line) => {
                                      const prefix =
                                        line.kind === 'add'
                                          ? '+'
                                          : line.kind === 'del'
                                            ? '−'
                                            : ' ';
                                      const no = String(
                                        line.newLineNo ?? line.oldLineNo ?? '',
                                      ).padStart(3, ' ');
                                      return `${no} ${prefix} ${line.text}`;
                                    }),
                                  ].join('\n'),
                                )
                                .join('\n\n')
                            : '当前内容与该历史快照完全一致，无差异。'}
                        </pre>
                      </>
                    );
                  })()
                ) : (
                  <p className="workbench-outline-empty">
                    选择左侧快照以对比与当前文档的差异。
                  </p>
                )}
              </div>
            </div>
            <div className="workbench-paste-actions">
              <button type="button" onClick={() => setHistoryOpen(false)}>
                关闭
              </button>
              <button
                type="button"
                className="is-primary"
                disabled={!versionSnapshot}
                onClick={restoreSelectedVersion}
              >
                恢复此历史版本到编辑器
              </button>
            </div>
          </section>
        </div>
      )}
    </WorkbenchShell>
  );
}
