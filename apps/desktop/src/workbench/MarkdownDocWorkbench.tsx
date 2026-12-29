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
import { useNotebookLmStore } from '../notebooklm/notebooklm-store';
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
  linkIncomingMentionInMarkdown,
  useDocumentBacklinks,
  type IncomingUnlinkedOccurrence,
  type OpenKnowledgeDocuments,
} from '../knowledge/document-backlinks';
import { KnowledgeBacklinksPanel } from '../knowledge/KnowledgeBacklinksPanel';
import {
  EditorFilePicker,
  openEditorFile,
  useLinkedEditorFiles,
} from '../knowledge/EditorFileLinks';
import { editorFileMarkdown } from '../knowledge/editor-file-link';
import { KnowledgeRelationshipGraph } from '../knowledge/KnowledgeRelationshipGraph';
import { DocumentMemoCard } from '../knowledge/DocumentMemoCard';
import {
  deleteDocVisualSafe,
  loadDocVisualSafe,
  renameDocVisualSafe,
  saveDocVisualSafe,
} from './doc-visual/doc-visual-api';
import {
  computeCorpusHash,
  extractSelectedDocumentCorpus,
} from './doc-visual/doc-visual-prompts';
import {
  startDocVisualGeneration,
  type DocVisualGenerationHandle,
} from './doc-visual/doc-visual-runner';
import {
  DEFAULT_VISUAL_RATIO,
  loadDocVisualPrefs,
  loadDocVisualSplitRatio,
  saveDocVisualPrefs,
  saveDocVisualSplitRatio,
  type DocVisualRecord,
  type DocVisualUserPrefs,
  type DocVisualVersion,
} from './doc-visual/doc-visual-types';
import {
  DocVisualConfigPopover,
  type DocVisualSubmitParams,
} from './doc-visual/DocVisualConfigPopover';
import { DocVisualPane } from './doc-visual/DocVisualPane';
import {
  isPythonForDocument,
  localForLab,
  parseDocLab,
  type LabScene,
} from './doc-visual/doc-lab-model';
import './doc-visual/doc-visual.css';
import {
  normalizeMemoDocPath,
  SEAMIND_OPEN_DOC_MEMO_EVENT,
  useDocumentMemo,
} from '../knowledge/document-memo-store';
import DocumentStudyProperty from './DocumentStudyProperty';
import DocumentVideoDialog from './DocumentVideoDialog';
import DocumentHtmlImportDialog from './DocumentHtmlImportDialog';
import {
  insertHtmlEmbedIntoMarkdown,
  moveDocumentHtmlEmbed,
} from '../knowledge/document-html-embed';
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
  clampOutlineWidth,
  DEFAULT_OUTLINE_WIDTH,
  readStoredOutlineWidth,
  writeStoredOutlineWidth,
} from './workbench-pane-resize';

import {
  readStoredViewMode,
  writeStoredViewMode,
  type DocViewMode,
} from './doc-view-mode';
import { useReadingBlockEdit } from './use-reading-block-edit';
import {
  computeProposedDocumentMarkdown,
  describeDocumentProposalMode,
  type InlineDocumentProposalControl,
} from './mcp-inline-proposal';

export type { DocViewMode } from './doc-view-mode';

type LinkedNoteFile = Pick<MapDocument, 'relativePath' | 'title'>;

export interface MarkdownDocWorkbenchProps {
  document: ActiveDocument;
  dirty: boolean;
  statusText: string;
  theme: Theme;
  pendingProposal?: InlineDocumentProposalControl | null;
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

export default function MarkdownDocWorkbench({
  document,
  dirty,
  statusText,
  theme,
  pendingProposal,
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
  const [memoOpen, setMemoOpen] = useState(false);
  const activeMemo = useDocumentMemo(document.relativePath);
  const activeMemoChars = activeMemo?.charCount ?? 0;

  // Per-document interactive visual canvas state (persisted on disk per doc path)
  const [docVisualRecord, setDocVisualRecord] =
    useState<DocVisualRecord | null>(null);
  const [visualPopoverOpen, setVisualPopoverOpen] = useState(false);
  const [upgradeLab, setUpgradeLab] = useState(false);
  const [visualScene, setVisualScene] = useState<number>();
  const [visualPreview, setVisualPreview] = useState<LabScene[]>([]);
  useEffect(() => {
    if (!visualPopoverOpen) {
      setUpgradeLab(false);
      setVisualScene(undefined);
    }
  }, [visualPopoverOpen]);
  const [visualSplitOpen, setVisualSplitOpen] = useState(false);
  const [visualFullscreen, setVisualFullscreen] = useState(false);
  const [visualPrefs, setVisualPrefs] = useState<DocVisualUserPrefs>(() =>
    loadDocVisualPrefs(),
  );
  const [visualSplitRatio, setVisualSplitRatio] = useState<number>(() =>
    loadDocVisualSplitRatio(),
  );
  const [resizingVisual, setResizingVisual] = useState(false);
  const [visualGenerating, setVisualGenerating] = useState(false);
  const [visualProgressText, setVisualProgressText] = useState('');
  const [visualError, setVisualError] = useState<string | null>(null);
  const visualGenHandleRef = useRef<DocVisualGenerationHandle | null>(null);

  const activeDocVisualVersion = useMemo<DocVisualVersion | null>(() => {
    if (!docVisualRecord || docVisualRecord.versions.length === 0) return null;
    return (
      docVisualRecord.versions.find(
        (v) => v.id === docVisualRecord.activeVersionId,
      ) ?? docVisualRecord.versions[0]
    );
  }, [docVisualRecord]);

  const currentCorpusHash = useMemo(
    () => computeCorpusHash(document.source),
    [document.source],
  );
  const activeLab = useMemo(() => {
    if (activeDocVisualVersion?.engine !== 'lab-v1') return null;
    try {
      return parseDocLab(activeDocVisualVersion.html);
    } catch {
      return null;
    }
  }, [activeDocVisualVersion]);
  const versionHash = activeLab?.sourceHash || docVisualRecord?.sourceHash;
  const docVisualStale = Boolean(
    versionHash && versionHash !== currentCorpusHash,
  );
  const offerForExample = useMemo(
    () => isPythonForDocument(document.title, document.source),
    [document.title, document.source],
  );

  // Hydrate persisted doc visual whenever the active document path changes
  useEffect(() => {
    visualGenHandleRef.current?.cancel();
    visualGenHandleRef.current = null;
    setVisualGenerating(false);
    setVisualProgressText('');
    setVisualPreview([]);
    setVisualError(null);
    setVisualPopoverOpen(false);
    setVisualSplitOpen(false);
    setVisualFullscreen(false);

    const path = document.relativePath?.trim();
    setDocVisualRecord(null);
    if (!path) {
      return;
    }
    let alive = true;
    void loadDocVisualSafe(path).then((loaded) => {
      if (alive) setDocVisualRecord(loaded);
    });
    return () => {
      alive = false;
    };
  }, [document.relativePath]);

  // Abort in-flight visual generation on unmount
  useEffect(() => {
    return () => {
      visualGenHandleRef.current?.cancel();
      visualGenHandleRef.current = null;
    };
  }, []);

  const handleUpdateVisualPrefs = useCallback(
    (patch: Partial<DocVisualUserPrefs>) => {
      setVisualPrefs((prev) => saveDocVisualPrefs({ ...prev, ...patch }));
    },
    [],
  );

  const handleCancelVisualGeneration = useCallback(() => {
    visualGenHandleRef.current?.cancel();
    visualGenHandleRef.current = null;
    setVisualGenerating(false);
    setVisualProgressText('');
    setVisualPreview([]);
  }, []);

  const handleDeleteDocVisual = useCallback(() => {
    const path = document.relativePath?.trim();
    if (path) {
      void deleteDocVisualSafe(path);
    }
    setDocVisualRecord(null);
    setVisualPopoverOpen(false);
    setVisualSplitOpen(false);
    setVisualFullscreen(false);
    setVisualError(null);
  }, [document.relativePath]);

  const handleSelectVisualVersion = useCallback((versionId: string) => {
    setDocVisualRecord((prev) => {
      if (!prev || prev.activeVersionId === versionId) return prev;
      const next: DocVisualRecord = {
        ...prev,
        activeVersionId: versionId,
        updatedAt: Date.now(),
      };
      void saveDocVisualSafe(next);
      return next;
    });
  }, []);

  const handleStartVisualResize = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      const container = panesRef.current;
      if (!container) return;
      event.preventDefault();
      const rect = container.getBoundingClientRect();
      if (rect.width <= 0) return;
      const rightEdge =
        event.currentTarget.parentElement?.getBoundingClientRect().right ??
        rect.right;
      const target = event.currentTarget;
      const pointerId = event.pointerId;
      try {
        target.setPointerCapture(pointerId);
      } catch {
        // Ignore if pointer capture unavailable
      }
      setResizingVisual(true);
      const onMove = (moveEv: PointerEvent) => {
        const rightWidth = rightEdge - moveEv.clientX;
        const ratio = Math.max(0.3, Math.min(0.72, rightWidth / rect.width));
        setVisualSplitRatio(ratio);
      };
      const onEnd = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onEnd);
        window.removeEventListener('pointercancel', onEnd);
        try {
          target.releasePointerCapture(pointerId);
        } catch {
          // Ignore
        }
        setResizingVisual(false);
        setVisualSplitRatio((latest) => {
          saveDocVisualSplitRatio(latest);
          return latest;
        });
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onEnd);
      window.addEventListener('pointercancel', onEnd);
    },
    [],
  );

  const handleResetVisualResize = useCallback(() => {
    setVisualSplitRatio(DEFAULT_VISUAL_RATIO);
    saveDocVisualSplitRatio(DEFAULT_VISUAL_RATIO);
  }, []);

  const handleRenameWithVisual = useCallback(
    async (nextTitle: string): Promise<boolean> => {
      const oldPath = document.relativePath?.trim();
      const ok = await onRename(nextTitle);
      if (ok && oldPath) {
        const dir = oldPath.includes('/')
          ? oldPath.slice(0, oldPath.lastIndexOf('/'))
          : '';
        const cleanTitle = nextTitle
          .trim()
          .replace(/[<>:"/\\|?*]+/g, ' ')
          .trim();
        if (cleanTitle) {
          const nextPath = dir ? `${dir}/${cleanTitle}.md` : `${cleanTitle}.md`;
          if (nextPath !== oldPath) {
            void renameDocVisualSafe(oldPath, nextPath);
          }
        }
      }
      return ok;
    },
    [document.relativePath, onRename],
  );

  useEffect(() => {
    const normalizedCurrent = normalizeMemoDocPath(document.relativePath);
    if (!normalizedCurrent) return;
    const onOpenMemo = (event: Event) => {
      const detail = (event as CustomEvent<{ docPath?: string }>).detail;
      if (normalizeMemoDocPath(detail?.docPath) === normalizedCurrent) {
        setMemoOpen(true);
      }
    };
    window.addEventListener(SEAMIND_OPEN_DOC_MEMO_EVENT, onOpenMemo);
    return () => {
      window.removeEventListener(SEAMIND_OPEN_DOC_MEMO_EVENT, onOpenMemo);
    };
  }, [document.relativePath]);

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
  const [panesWidth, setPanesWidth] = useState<number>(0);
  const [resizingOutline, setResizingOutline] = useState(false);
  const outlineDragRef = useRef<{
    pointerId: number;
    startX: number;
    startWidth: number;
    latestWidth: number;
  } | null>(null);
  const [railTab, setRailTab] = useState<
    'outline' | 'footnotes' | 'links' | 'graph'
  >('outline');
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
  const [editorPickerOpen, setEditorPickerOpen] = useState(false);
  const [htmlDialogOpen, setHtmlDialogOpen] = useState(false);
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
        Boolean(compactSplit),
      ),
    [outlineWidth, panesWidth, compactSplit],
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
      setResizingOutline(true);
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
        Boolean(compactSplit),
      );
      drag.latestWidth = nextWidth;
      setOutlineWidth(nextWidth);
    },
    [compactSplit, panesWidth],
  );

  const finishOutlineResize = useCallback((pointerId: number) => {
    const drag = outlineDragRef.current;
    if (!drag || drag.pointerId !== pointerId) return;
    outlineDragRef.current = null;
    setResizingOutline(false);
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
        Boolean(compactSplit),
      );
      setOutlineWidth(next);
      writeStoredOutlineWidth(next);
    },
    [compactSplit, effectiveOutlineWidth, panesWidth, resetOutlineWidth],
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

  const showEditor = viewMode === 'edit';
  const showPreview = viewMode === 'read';
  const blockEdit = useReadingBlockEdit(showPreview, document, onSourceChange);
  const delayedSource = useDebouncedValue(blockEdit.previewSource, 260);
  const previewMarkdown = showPreview ? blockEdit.previewSource : delayedSource;
  const editorFiles = useLinkedEditorFiles(previewMarkdown);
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

  const [proposalViewMode, setProposalViewMode] = useState<'preview' | 'diff'>(
    'preview',
  );
  const activeProposal = pendingProposal?.proposal ?? null;
  useEffect(() => {
    if (activeProposal) {
      setProposalViewMode('preview');
    }
  }, [activeProposal]);

  const proposedMarkdown = useMemo(() => {
    if (!activeProposal) return null;
    return computeProposedDocumentMarkdown(document.source, activeProposal);
  }, [activeProposal, document.source]);

  const proposedPreview = useMemo(() => {
    if (proposedMarkdown === null) return null;
    const raw = renderPreview(proposedMarkdown);
    const docs = raw.html.includes('[[') ? (documents ?? []) : [];
    return {
      html: raw.html ? enhanceKnowledgePreviewHtml(raw.html, docs) : '',
      source: raw.source,
    };
  }, [proposedMarkdown, renderPreview, documents]);

  const proposedDiff = useMemo(() => {
    if (proposedMarkdown === null) return null;
    return buildMarkdownDiffHunks(document.source, proposedMarkdown);
  }, [document.source, proposedMarkdown]);

  const proposedModeMeta = useMemo(
    () =>
      activeProposal ? describeDocumentProposalMode(activeProposal) : null,
    [activeProposal],
  );

  const handleOpenYouTubeFromPreview = useMemo(() => {
    if (!onOpenYouTubeLink) return undefined;
    return (videoId: string, startSeconds: number) =>
      onOpenYouTubeLink(videoId, startSeconds, document.title);
  }, [onOpenYouTubeLink, document.title]);

  const headings = useMemo(
    () => extractMarkdownHeadings(previewMarkdown),
    [previewMarkdown],
  );

  const executeVisualGeneration = useCallback(
    (params: DocVisualSubmitParams, runtimeError?: string) => {
      const docPath = document.relativePath?.trim();
      if (!docPath) {
        setVisualError('请先保存文档后再生成交互视图');
        return;
      }
      const { corpus, headingLabels } = extractSelectedDocumentCorpus(
        sourceRef.current,
        headings,
        params.selectedHeadingLines,
      );
      if (!corpus.trim()) {
        setVisualError('当前文档正文为空，无法提取语料');
        return;
      }

      visualGenHandleRef.current?.cancel();
      setVisualError(null);
      setVisualGenerating(true);
      setVisualPreview([]);
      setVisualProgressText('正在整理文档语料…');

      const sourceHashSnapshot = computeCorpusHash(sourceRef.current);
      const handle = startDocVisualGeneration({
        sourceHash: sourceHashSnapshot,
        sceneIndex: params.sceneIndex,
        onPreview: setVisualPreview,
        localLab: params.useLocalExample ? localForLab() : undefined,
        previousEngine: params.refineFromCurrent
          ? activeDocVisualVersion?.engine
          : undefined,
        docTitle: document.title,
        corpus,
        preset: params.preset,
        instruction: params.instruction,
        providerKind: params.providerKind,
        cliEngine: params.cliEngine,
        cliModel: params.cliModel,
        apiPresetId: params.apiPresetId,
        apiBaseUrl: params.apiBaseUrl,
        apiModel: params.apiModel,
        previousHtml:
          params.refineFromCurrent && activeDocVisualVersion
            ? activeDocVisualVersion.html
            : null,
        runtimeError: runtimeError ?? null,
        onProgress: (status) => setVisualProgressText(status),
      });
      visualGenHandleRef.current = handle;

      void handle.promise
        .then(async (result) => {
          if (visualGenHandleRef.current !== handle) return;
          const now = Date.now();
          const newVersion: DocVisualVersion = {
            id: `dv-${now.toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
            createdAt: now,
            engine: result.engine,
            preset: params.preset,
            providerKind: params.providerKind,
            providerId: result.providerId,
            modelId: result.modelId,
            title: result.title,
            summary: params.instruction.trim().slice(0, 120),
            instruction: params.instruction.trim(),
            selectedHeadings: headingLabels,
            html: result.html,
          };
          const prevVersions = docVisualRecord?.versions ?? [];
          const existing = params.useLocalExample
            ? prevVersions.find(
                (v) => v.providerId === '本地示例' && v.html === result.html,
              )
            : undefined;
          const versions = existing
            ? prevVersions
            : [newVersion, ...prevVersions].slice(0, 12);
          // An upgrade should always leave a way back to the version being viewed.
          if (
            !existing &&
            activeDocVisualVersion &&
            !versions.includes(activeDocVisualVersion)
          ) {
            versions[versions.length - 1] = activeDocVisualVersion;
          }
          const nextRecord: DocVisualRecord = {
            schemaVersion: 1,
            docPath,
            docTitle: document.title,
            sourceHash:
              result.engine === 'lab-v1' && docVisualRecord
                ? docVisualRecord.sourceHash
                : sourceHashSnapshot,
            updatedAt: now,
            activeVersionId: existing?.id ?? newVersion.id,
            versions,
          };
          const persisted = await saveDocVisualSafe(nextRecord);
          if (visualGenHandleRef.current !== handle) return;
          setDocVisualRecord(persisted);
          setVisualPopoverOpen(false);
          setVisualSplitOpen(true);
          if (outlineOpen && panesWidth < 1180) {
            setOutlineOpen(false);
          }
        })
        .catch((err: unknown) => {
          if (visualGenHandleRef.current !== handle) return;
          const msg = err instanceof Error ? err.message : String(err);
          if (msg !== '已取消生成') {
            setVisualError(msg);
          }
        })
        .finally(() => {
          if (visualGenHandleRef.current === handle) {
            visualGenHandleRef.current = null;
            setVisualGenerating(false);
            setVisualProgressText('');
            setVisualPreview([]);
          }
        });
    },
    [
      activeDocVisualVersion,
      docVisualRecord,
      document.relativePath,
      document.title,
      headings,
      outlineOpen,
      panesWidth,
    ],
  );

  const openLocalExample = offerForExample
    ? () =>
        executeVisualGeneration({
          ...visualPrefs,
          preset: 'stepper',
          instruction: '本地查找与过滤示例',
          selectedHeadingLines: [],
          refineFromCurrent: false,
          useLocalExample: true,
        })
    : undefined;

  const handleClickVisualButton = useCallback(() => {
    if (docVisualRecord && activeDocVisualVersion) {
      setVisualPopoverOpen(false);
      setVisualSplitOpen((prev) => {
        const next = !prev;
        if (!next) {
          setVisualFullscreen(false);
        } else if (outlineOpen && panesWidth < 1180) {
          setOutlineOpen(false);
        }
        return next;
      });
      return;
    }
    setVisualPopoverOpen((open) => !open);
  }, [activeDocVisualVersion, docVisualRecord, outlineOpen, panesWidth]);

  const handleRepairVisualError = useCallback(
    (errorMessage: string) => {
      if (!activeDocVisualVersion) return;
      executeVisualGeneration(
        {
          providerKind: visualPrefs.providerKind,
          cliEngine: visualPrefs.cliEngine,
          cliModel: visualPrefs.cliModel,
          apiPresetId: visualPrefs.apiPresetId,
          apiBaseUrl: visualPrefs.apiBaseUrl,
          apiModel: visualPrefs.apiModel,
          preset: activeDocVisualVersion.preset,
          instruction: activeDocVisualVersion.instruction,
          selectedHeadingLines: [],
          refineFromCurrent: true,
        },
        errorMessage,
      );
    },
    [activeDocVisualVersion, executeVisualGeneration, visualPrefs],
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
    const lines = previewMarkdown.split(/\r?\n/);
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
  }, [previewMarkdown, headings]);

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
    () => parseMarkdownFootnotes(previewMarkdown).footnotes,
    [previewMarkdown],
  );

  const knowledgeLinks = useMemo(
    () =>
      computeDocumentKnowledgeLinks({
        currentPath: document.relativePath,
        currentTitle: document.title,
        source: previewMarkdown,
        tags: document.tags,
        category: document.category,
        documents: documents ?? [],
      }),
    [
      document.relativePath,
      document.title,
      previewMarkdown,
      document.tags,
      document.category,
      documents,
    ],
  );

  const documentBacklinks = useDocumentBacklinks(
    true,
    document.relativePath,
    documents,
    openDocuments,
  );

  const handleLinkIncomingMention = useCallback(
    async (sourceDoc: MapDocument, occurrence: IncomingUnlinkedOccurrence) => {
      const opened = await libraryApi.openDocument({
        relativePath: sourceDoc.relativePath,
      });
      const updated = linkIncomingMentionInMarkdown(
        opened.markdown,
        occurrence,
        document.title,
        document.relativePath,
        !documents?.some(
          (item) =>
            item.relativePath !== document.relativePath &&
            item.title.trim().toLowerCase() ===
              document.title.trim().toLowerCase(),
        ),
      );
      if (!updated || updated === opened.markdown) return;
      await libraryApi.saveDocument({
        input: {
          id: sourceDoc.id || null,
          relativePath: sourceDoc.relativePath,
          title: sourceDoc.title,
          category: sourceDoc.category,
          mapType: sourceDoc.mapType,
          tags: sourceDoc.tags,
          markdown: updated,
          kind: sourceDoc.kind,
          historySource: 'manual',
        },
      });
      documentBacklinks.onRetry();
    },
    [document.relativePath, document.title, documentBacklinks, documents],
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
    editorFiles.length +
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

  const insertHtmlEmbed = (blockMarkdown: string) => {
    const editor = showEditor ? editorRef.current : null;
    const current = editor?.getValue() ?? sourceRef.current;
    const cursorOffset =
      showEditor && editorSelection ? editorSelection.to : null;
    const next = insertHtmlEmbedIntoMarkdown(
      current,
      blockMarkdown,
      cursorOffset,
    );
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
  const handleOpenEditorFile = useCallback((id: string) => {
    if (!openEditorFile(id)) {
      setLinkedNoteNotice(
        '找不到这个编辑器文件，可能已被删除。请重新插入链接。',
      );
      return;
    }
    setReadingFullscreen(false);
    setLinkedNoteNotice('');
  }, []);

  const insertEditorFile = (file: { id: string; title: string }) => {
    const editor = showEditor ? editorRef.current : null;
    const selection = editor?.getSelection();
    const link = editorFileMarkdown(file.id, file.title);
    if (editor && selection) {
      editor.replaceRange(selection.to, selection.to, link);
      editor.focus();
    } else {
      const source = sourceRef.current;
      const gap =
        !source || source.endsWith('\n\n')
          ? ''
          : source.endsWith('\n')
            ? '\n'
            : '\n\n';
      onSourceChange(source + gap + link + '\n');
    }
    setEditorPickerOpen(false);
    setLinkedNoteNotice('');
  };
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
        source: `# ${title}\n\n`,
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

  const relocateHtmlEmbed = (
    fromStart: number,
    fromEnd: number,
    toLine: number,
    assetId: string,
  ) => {
    const editor = showEditor ? editorRef.current : null;
    const current = sourceRef.current;
    if (current !== previewMarkdown) return;
    if (editor && editor.getValue() !== current.replace(/\r\n/g, '\n')) return;
    const next = moveDocumentHtmlEmbed(
      current,
      fromStart,
      fromEnd,
      toLine,
      assetId,
    );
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
      summary={
        blockEdit.active
          ? '正在编辑段落 · Ctrl+Enter 完成 · Esc 取消'
          : `${lineCount} 行 · ${document.source.length} 字`
      }
      layout="source-preview-outline"
      compact={compactSplit}
      fullscreen={viewMode === 'read' && readingFullscreen}
      onSave={onSave}
      onRename={handleRenameWithVisual}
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
                title="编辑 Markdown 源码"
              >
                源码
              </button>
              <button
                type="button"
                className={viewMode === 'read' ? 'is-active' : ''}
                aria-pressed={viewMode === 'read'}
                onClick={() => switchViewMode('read')}
                title="双击正文就地编辑，点击别处或按 Ctrl+Enter 完成，Esc 取消"
              >
                阅读
              </button>
            </div>
          )}
          {!readingFullscreen && (
            <div className="workbench-visual-anchor">
              <button
                type="button"
                data-doc-visual-trigger="true"
                className={`workbench-visual-btn${visualSplitOpen || visualPopoverOpen ? ' is-active' : ''}${docVisualRecord ? ' has-visual' : ''}${visualGenerating ? ' is-generating' : ''}`}
                aria-expanded={visualPopoverOpen || visualSplitOpen}
                title={
                  docVisualRecord
                    ? visualSplitOpen
                      ? '收起交互分屏'
                      : '展开该文档的专属交互分屏视图'
                    : '基于当前文档语料选择模型并生成交互可视化视图'
                }
                onClick={handleClickVisualButton}
              >
                <svg
                  width="13"
                  height="13"
                  viewBox="0 0 16 16"
                  fill="none"
                  aria-hidden="true"
                >
                  <rect
                    x="1.75"
                    y="2.25"
                    width="5.25"
                    height="5.25"
                    rx="1"
                    stroke="currentColor"
                    strokeWidth="1.35"
                  />
                  <rect
                    x="9"
                    y="2.25"
                    width="5.25"
                    height="5.25"
                    rx="1"
                    stroke="currentColor"
                    strokeWidth="1.35"
                  />
                  <rect
                    x="1.75"
                    y="9"
                    width="5.25"
                    height="4.75"
                    rx="1"
                    stroke="currentColor"
                    strokeWidth="1.35"
                  />
                  <path
                    d="M9.2 11.4h5M11.7 8.9v5"
                    stroke="currentColor"
                    strokeWidth="1.35"
                    strokeLinecap="round"
                  />
                </svg>
                <span>{visualGenerating ? '生成中…' : '交互'}</span>
                {docVisualRecord && !visualGenerating && (
                  <span
                    className={`workbench-visual-dot${docVisualStale ? ' is-stale' : ''}`}
                    aria-hidden="true"
                  />
                )}
              </button>
              <DocVisualConfigPopover
                open={visualPopoverOpen}
                docTitle={document.title}
                docCharCount={document.source.length}
                headings={headings}
                existingVersion={activeDocVisualVersion}
                upgradeLab={upgradeLab}
                preview={visualPreview}
                sceneTarget={
                  visualScene !== undefined &&
                  activeLab?.kind === 'trace' &&
                  activeLab.scenes[visualScene]
                    ? {
                        name: activeLab.scenes[visualScene].name,
                        index: visualScene,
                      }
                    : undefined
                }
                onLocalExample={openLocalExample}
                sourceStale={docVisualStale}
                prefs={visualPrefs}
                generating={visualGenerating}
                progressText={visualProgressText}
                errorText={visualError}
                fullscreenAnchor={visualFullscreen}
                onUpdatePrefs={handleUpdateVisualPrefs}
                onSubmit={(params) => executeVisualGeneration(params)}
                onCancelGenerate={handleCancelVisualGeneration}
                onDeleteVisual={
                  docVisualRecord ? handleDeleteDocVisual : undefined
                }
                onClose={() => setVisualPopoverOpen(false)}
              />
            </div>
          )}
          <button
            type="button"
            className={`workbench-memo-btn${memoOpen ? ' is-active' : ''}${activeMemoChars > 0 ? ' has-memo' : ''}`}
            aria-expanded={memoOpen}
            title={
              activeMemoChars > 0
                ? `文档小记（已记录 ${activeMemoChars} 字 · 已在关系星图展示）`
                : '记录阅读心得小记（有字数后自动在星图展示）'
            }
            onClick={() => setMemoOpen((open) => !open)}
          >
            <span>小记</span>
            {activeMemoChars > 0 && (
              <>
                <span className="workbench-memo-dot" aria-hidden="true" />
                <span className="workbench-memo-count">{activeMemoChars}</span>
              </>
            )}
          </button>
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
                  onClick={() => setEditorPickerOpen(true)}
                >
                  插入代码文件链接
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
                  disabled={!document.relativePath}
                  onClick={() => setHtmlDialogOpen(true)}
                >
                  嵌入本地 HTML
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
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    useNotebookLmStore.getState().openSendDialog({
                      kind: 'markdown',
                      title: document.title,
                      markdown: document.source,
                      sourceOrigin: 'knowledge',
                    });
                  }}
                >
                  发送到 NotebookLM…
                </button>
              </>
            )}
          </WorkspaceMenu>
          {editorPickerOpen && (
            <EditorFilePicker
              atCursor={showEditor}
              onInsert={insertEditorFile}
              onClose={() => setEditorPickerOpen(false)}
            />
          )}
          {videoDialogOpen && (
            <DocumentVideoDialog
              onInsert={insertVideo}
              onClose={() => setVideoDialogOpen(false)}
            />
          )}
          {htmlDialogOpen && document.relativePath && (
            <DocumentHtmlImportDialog
              documentRelativePath={document.relativePath}
              onEnsureSaved={async () => {
                if (dirty) onSave();
                return Boolean(document.relativePath);
              }}
              onInsert={insertHtmlEmbed}
              onClose={() => setHtmlDialogOpen(false)}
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
      {pendingProposal && proposedMarkdown !== null && proposedModeMeta && (
        <>
          <div
            className="workbench-mcp-review-bar"
            role="region"
            aria-label="MCP 文档改写确认"
          >
            <div className="workbench-mcp-review-meta">
              <span className="workbench-mcp-review-badge">
                {proposedModeMeta.badge}
              </span>
              <span
                className="workbench-mcp-review-title"
                title={
                  pendingProposal.proposal.rationale || proposedModeMeta.verb
                }
              >
                {pendingProposal.proposal.patchSummary ||
                  pendingProposal.proposal.rationale ||
                  proposedModeMeta.verb}
              </span>
              <span className="workbench-mcp-review-stats">
                {proposedDiff
                  ? `+${proposedDiff.totalAdded} / −${proposedDiff.totalRemoved} 行 · `
                  : ''}
                {proposedMarkdown.length.toLocaleString()} 字
              </span>
            </div>
            <div className="workbench-mcp-review-controls">
              <div
                className="workbench-mcp-review-switch"
                role="tablist"
                aria-label="预览模式"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={proposalViewMode === 'preview'}
                  className={proposalViewMode === 'preview' ? 'is-active' : ''}
                  onClick={() => setProposalViewMode('preview')}
                >
                  正文预览
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={proposalViewMode === 'diff'}
                  className={proposalViewMode === 'diff' ? 'is-active' : ''}
                  onClick={() => setProposalViewMode('diff')}
                >
                  源码差异
                </button>
              </div>
              <button
                type="button"
                className="workbench-mcp-review-btn"
                disabled={pendingProposal.busy}
                onClick={() => void pendingProposal.onResolve(false)}
              >
                放弃
              </button>
              <button
                type="button"
                className="workbench-mcp-review-btn is-primary"
                disabled={pendingProposal.busy}
                onClick={() => void pendingProposal.onResolve(true)}
              >
                {pendingProposal.busy ? '写入中…' : '确认写入'}
              </button>
            </div>
          </div>
          {pendingProposal.error && (
            <div className="workbench-mcp-review-error" role="alert">
              {pendingProposal.error}
            </div>
          )}
        </>
      )}
      <div
        ref={panesRef}
        data-doc-mode={pendingProposal ? 'read' : viewMode}
        data-visual-stacked={
          (visualSplitOpen &&
            panesWidth > 0 &&
            panesWidth - (outlineOpen ? effectiveOutlineWidth : 0) < 620) ||
          undefined
        }
        className={`workbench-split${outlineOpen ? ' has-outline' : ' is-outline-hidden'}${visualSplitOpen && activeDocVisualVersion && !visualFullscreen ? ' has-doc-visual' : ''}${resizingOutline || resizingVisual ? ' is-resizing' : ''}`}
        style={
          {
            '--workbench-outline-width': `${effectiveOutlineWidth}px`,
            '--workbench-visual-width': `${Math.round(visualSplitRatio * 1000) / 10}%`,
          } as CSSProperties
        }
        onKeyDown={(event) => {
          if (pendingProposal && !pendingProposal.busy) {
            if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
              event.preventDefault();
              void pendingProposal.onResolve(true);
              return;
            }
          }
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
        <DocumentMemoCard
          open={memoOpen}
          docPath={document.relativePath}
          docTitle={document.title}
          documents={documents}
          renderPreview={renderPreview}
          onOpenWikilink={(target) =>
            onOpenWikilink?.(target, {
              sourcePath: document.relativePath,
              allowCreate: true,
            })
          }
          onClose={() => setMemoOpen(false)}
        />
        {pendingProposal && proposedPreview && proposedMarkdown !== null ? (
          proposalViewMode === 'diff' && proposedDiff ? (
            <section
              className="workbench-pane workbench-mcp-diff-pane is-centered-paper"
              aria-label="MCP 文档变更差异"
            >
              <div className="workbench-mcp-diff-sheet">
                {proposedDiff.hunks.length > 0 ? (
                  proposedDiff.hunks.map((hunk, hunkIdx) => (
                    <div key={`hunk-${hunkIdx}`}>
                      <div className="workbench-mcp-diff-hunk">
                        {hunk.header}
                      </div>
                      {hunk.lines.map((line, lineIdx) => (
                        <div
                          key={`line-${hunkIdx}-${lineIdx}`}
                          className={`workbench-mcp-diff-line${line.kind === 'add' ? ' is-add' : line.kind === 'del' ? ' is-del' : ''}`}
                        >
                          <span className="workbench-mcp-diff-no">
                            {line.newLineNo ?? line.oldLineNo ?? ''}
                          </span>
                          <span className="workbench-mcp-diff-sign">
                            {line.kind === 'add'
                              ? '+'
                              : line.kind === 'del'
                                ? '−'
                                : ' '}
                          </span>
                          <span>{line.text || ' '}</span>
                        </div>
                      ))}
                    </div>
                  ))
                ) : (
                  <div className="workbench-mcp-diff-hunk">
                    提案内容与当前文档完全一致，无差异。
                  </div>
                )}
              </div>
            </section>
          ) : (
            <section
              className="workbench-pane workbench-preview-pane is-centered-paper"
              aria-label="MCP 文档写入预览"
            >
              <MarkdownPreview
                articleCode
                html={proposedPreview.html}
                source={proposedPreview.source}
                selectionSource={proposedMarkdown}
                theme={theme}
                documentTitle={document.title}
                readingPrefs={readingPrefs}
                mediaDocumentPath={document.relativePath}
                hideMinimap
                documents={documents}
                onOpenWikilink={onOpenWikilink}
                onOpenEditorFile={handleOpenEditorFile}
                onOpenYouTubeLink={handleOpenYouTubeFromPreview}
                onOpenDocumentVideo={onOpenDocumentVideo}
                onRunInTerminal={onRunInTerminal}
              />
            </section>
          )
        ) : null}
        {!pendingProposal && showEditor && (
          <section
            className="workbench-pane workbench-source-pane is-centered-paper"
            aria-label="Markdown 源码"
          >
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
          </section>
        )}

        {!pendingProposal && showPreview && (
          <section
            className="workbench-pane workbench-preview-pane is-centered-paper"
            aria-label="渲染预览"
            onDoubleClick={blockEdit.start}
          >
            <MarkdownPreview
              articleCode
              ref={previewRef}
              html={preview.html}
              source={preview.source}
              selectionSource={previewMarkdown}
              onEditSelection={
                blockEdit.active ? undefined : editPreviewSelection
              }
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
              onOpenEditorFile={handleOpenEditorFile}
              onOpenYouTubeLink={handleOpenYouTubeFromPreview}
              onOpenDocumentVideo={onOpenDocumentVideo}
              onRelocateDocumentVideo={relocateVideo}
              onRelocateDocumentHtml={relocateHtmlEmbed}
              onRunInTerminal={onRunInTerminal}
              onEditFootnote={openEditFootnoteComposer}
              onActiveHeadingChange={handlePreviewActiveHeadingChange}
              onScrollFractionChange={handlePreviewScrollFractionChange}
              onUserScrollStart={handleUserScrollStart}
              footerSlot={
                outlineOpen && railTab === 'links' ? undefined : (
                  <KnowledgeBacklinksPanel
                    variant="document"
                    editorFiles={editorFiles}
                    onOpenEditorFile={handleOpenEditorFile}
                    documentTitle={document.title}
                    backlinks={documentBacklinks.backlinks}
                    incomingUnlinkedMentions={
                      documentBacklinks.incomingUnlinkedMentions
                    }
                    whiteboardBacklinks={whiteboardBacklinks}
                    loading={documentBacklinks.loading}
                    failed={documentBacklinks.failed}
                    onRetry={documentBacklinks.onRetry}
                    onOpenWikilink={onOpenWikilink}
                    onOpenWhiteboardBacklink={onOpenWhiteboardBacklink}
                    onLinkIncomingMention={handleLinkIncomingMention}
                  />
                )
              }
            />
            {blockEdit.editor}
          </section>
        )}

        {visualSplitOpen && docVisualRecord && activeDocVisualVersion && (
          <DocVisualPane
            record={docVisualRecord}
            activeVersion={activeDocVisualVersion}
            lab={activeLab}
            prefs={visualPrefs}
            canLink={showPreview && !pendingProposal && !blockEdit.active}
            onRevealAnchor={(node) => previewRef.current?.revealLabAnchor(node)}
            onLocalExample={openLocalExample}
            onRebuild={(index) => {
              setVisualFullscreen(false);
              setVisualScene(index);
              setUpgradeLab(false);
              setVisualError(null);
              setVisualPopoverOpen(true);
            }}
            onUpgrade={() => {
              setVisualScene(undefined);
              setVisualFullscreen(false);
              setUpgradeLab(true);
              handleUpdateVisualPrefs({ preset: 'stepper' });
              setVisualPopoverOpen(true);
            }}
            theme={theme}
            fullscreen={visualFullscreen}
            sourceStale={docVisualStale}
            generating={visualGenerating}
            progressText={visualProgressText}
            onSelectVersion={handleSelectVisualVersion}
            onOpenTune={() => {
              setVisualScene(undefined);
              setVisualFullscreen(false);
              setVisualPopoverOpen(true);
            }}
            onRepairError={handleRepairVisualError}
            onCancelGenerate={handleCancelVisualGeneration}
            onToggleFullscreen={() => setVisualFullscreen((f) => !f)}
            onClose={() => {
              setVisualFullscreen(false);
              setVisualSplitOpen(false);
            }}
            onStartResize={handleStartVisualResize}
            onResetResize={handleResetVisualResize}
          />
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
                  : railTab === 'graph'
                    ? '局部关系图谱'
                    : '文档目录'
            }
          >
            <div
              className={`workbench-outline-resizer${resizingOutline ? ' is-dragging' : ''}`}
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
              <button
                type="button"
                aria-pressed={railTab === 'graph'}
                className={`workbench-rail-tab${railTab === 'graph' ? ' is-active' : ''}`}
                onClick={() => setRailTab('graph')}
              >
                图谱
              </button>
            </div>
            <div
              ref={outlineListRef}
              className={`workbench-outline-list${railTab === 'graph' ? ' is-graph-pane' : ''}`}
              onPointerEnter={() => {
                isHoveringOutlineRef.current = true;
              }}
              onPointerLeave={() => {
                isHoveringOutlineRef.current = false;
              }}
            >
              {railTab === 'graph' ? (
                <KnowledgeRelationshipGraph
                  variant="sidebar"
                  active={outlineOpen && railTab === 'graph'}
                  focusedPath={document.relativePath}
                  renderMarkdownPreview={renderPreview}
                  onOpen={({ path, location }) =>
                    onOpenWikilink?.(path, {
                      sourcePath: document.relativePath,
                      location,
                      allowCreate: true,
                    })
                  }
                />
              ) : railTab === 'links' ? (
                <KnowledgeBacklinksPanel
                  variant="sidebar"
                  editorFiles={editorFiles}
                  onOpenEditorFile={handleOpenEditorFile}
                  documentTitle={document.title}
                  backlinks={documentBacklinks.backlinks}
                  incomingUnlinkedMentions={
                    documentBacklinks.incomingUnlinkedMentions
                  }
                  outgoingLinks={knowledgeLinks.outgoingLinks}
                  outgoingUnlinkedMentions={knowledgeLinks.unlinkedMentions}
                  whiteboardBacklinks={whiteboardBacklinks}
                  loading={documentBacklinks.loading}
                  failed={documentBacklinks.failed}
                  onRetry={documentBacklinks.onRetry}
                  onOpenWikilink={onOpenWikilink}
                  onOpenWhiteboardBacklink={onOpenWhiteboardBacklink}
                  onLinkIncomingMention={handleLinkIncomingMention}
                  onConvertOutgoingMention={convertUnlinkedMention}
                  onJumpOutgoingLine={(lineIndex) => {
                    if (showEditor && editorRef.current) {
                      editorRef.current.selectLine(lineIndex, true);
                    }
                  }}
                />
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
