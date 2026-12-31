import { useState } from 'react';
import { useLibraryStore } from '../stores/use-library-store';
import { MindmapToolbar } from './MindmapToolbar';

function LiveSaveStatusText({
  override,
  className,
  role,
}: {
  override: string;
  className?: string;
  role?: string;
}) {
  const globalSaveMessage = useLibraryStore((s) => s.saveMessage);
  return (
    <span className={className} role={role}>
      {override || globalSaveMessage}
    </span>
  );
}

function LiveMindmapSaveButton({
  saveDisabled,
  isDocumentMapPreview,
  onSaveMindmap,
}: {
  saveDisabled: boolean;
  isDocumentMapPreview: boolean;
  onSaveMindmap: () => void;
}) {
  const isSaving = useLibraryStore((s) => s.saveMessage === '正在保存…');
  return (
    <button
      type="button"
      className="knowledge-file-save-btn"
      onClick={onSaveMindmap}
      disabled={saveDisabled || isSaving}
      title={
        isDocumentMapPreview
          ? '当前为文档导图预览'
          : '保存当前思维导图 (Ctrl+S)'
      }
    >
      保存
    </button>
  );
}
import type { OpenDocumentVideo } from '../knowledge/document-video';
import type { Dispatch, RefObject, SetStateAction } from 'react';
import type { PureNode } from 'markmap-lib';
import type { Markmap as MarkmapInstance } from 'markmap-view';
import AgentPanel from '../agent/AgentPanel';
import type { AgentCapabilities } from '../agent/capabilities';
import type { AgentAnalysisMode, NodeEditProposal } from '../agent/types';
import type { MindmapTurnBrief } from '../agent/mindmap-context';
import { Icon } from '../components/AppIcon';
import {
  type ActiveWorkspace,
  type EditorDraft,
  type MindmapMediaBounds,
  type MindmapStyle,
  type NodeSpacing,
  type ProviderSettings,
  type Theme,
} from '../app/app-storage';
import { importDocumentMedia } from '../knowledge/document-media';
import {
  htmlToKnowledgeMarkdown,
  imageMarkdown,
} from '../knowledge/knowledge-paste';
import type {
  EpubBookDocument,
  LibrarySnapshot,
  MapDocument,
  PlantUmlDocument,
  TextDocument,
} from '../library/library';
import { libraryApi } from '../library/library-api';
import { findPureNodeBySourcePath } from '../library/app-tree-utils';
import LibraryPanel from '../library/LibraryPanel';
import type { TerminalCommandRequest } from '../stores/use-terminal-dock-store';
import type { CodeLabSourceOrigin } from '../terminal/terminal-codelab-model';
import type { TerminalCodeLabLanguage } from '../terminal/terminal-types';
import type {
  CodeBlockSourceRange,
  MindmapCodeBlockAgentRequest,
  MindmapCodeBlockFullscreenRequest,
} from '../workbench/code-blocks';
import DocumentWorkbench from '../workbench/DocumentWorkbench';
import MarkdownEditor, {
  type MarkdownEditorHandle,
  type MarkdownSelection,
} from '../workbench/MarkdownEditor';
import { createPasteTransaction } from '../workbench/markdown-editor-paste';
import MarkdownPreview from '../workbench/MarkdownPreview';
import type { NewFileKind } from '../workbench/templates';
import type { useActiveDocument } from '../workbench/use-active-document';
import {
  errorMessage,
  markdownTitle,
  providerLabel,
} from './app-mindmap-utils';
import {
  applyReplaceCodeBlockCommand,
  type MarkdownNodeSource,
} from './commands';
import {
  MindmapCodeInsertDialog,
  MindmapCodeWorkbenchModal,
} from './MindmapCodeWorkbenchModal';
import {
  MindmapExcelImportDialog,
  type ExcelImportConfirmPayload,
} from './MindmapExcelImportDialog';
import { MindmapExportHtmlDialog } from './MindmapExportHtmlDialog';
import type { ParsedExcelWorkbook } from './mindmap-excel';
import {
  extractClipboardImageCandidate,
  formatImagePasteForMarkdownEditor,
} from './mindmap-image-paste';
import MindmapMiniTree, { type MindmapMiniTreeNode } from './MindmapMiniTree';
import { formatTablePasteForMarkdownEditor } from './mindmap-table-paste';
import type { OfflineExportOptions } from './offline-export';
import PlantUmlWorkspace, {
  openPlantUmlWorkspace,
  type PlantUmlEditorRequest,
} from './PlantUmlWorkspace';

export interface PlantUmlCanvasSession {
  request: PlantUmlEditorRequest;
  source: string;
  savedSource: string;
}

export interface MindmapCodeBlockInsertDialogState {
  nodePath: string;
  nodeLabel: string;
  error: string;
}

export interface MindmapExcelImportDialogState {
  nodePath: string;
  nodeLabel: string;
  workbook: ParsedExcelWorkbook;
  error: string;
}

export interface MindmapHtmlExportDialogState {
  busy: boolean;
  error: string;
  exportedPath: string | null;
  exportedBytes: number;
}

export interface ExternalAgentPromptState {
  id: number;
  mode: AgentAnalysisMode;
  prompt: string;
  autoSend?: boolean;
}

export interface MindmapWorkspaceSectionProps {
  visible: boolean;
  splitSlotClass: string;
  activeWorkspace: ActiveWorkspace;
  readerSplitActive: boolean;
  theme: Theme;
  sourceCollapsed: boolean;
  setSourceCollapsed: Dispatch<SetStateAction<boolean>>;
  libraryCollapsed: boolean;
  setLibraryCollapsed: Dispatch<SetStateAction<boolean>>;
  aiCollapsed: boolean;
  setAiCollapsed: (next: boolean | ((current: boolean) => boolean)) => void;
  markdownFullscreen: boolean;
  setMarkdownFullscreen: Dispatch<SetStateAction<boolean>>;
  markdownPaneMode: 'edit' | 'preview';
  setMarkdownPaneMode: Dispatch<SetStateAction<'edit' | 'preview'>>;
  markdownPaneModeRef: RefObject<'edit' | 'preview'>;
  markdownEditorSession: number;
  markdownEditorRef: RefObject<MarkdownEditorHandle | null>;
  markdownPreviewHtml: string;
  markdownPreviewSource: string;
  codeBlockEditHandlerRef: RefObject<
    (
      language: string,
      previous: string,
      next: string,
      sourceRange?: CodeBlockSourceRange,
    ) => boolean
  >;
  editorDraft: EditorDraft;
  draftRef: RefObject<EditorDraft>;
  saveDraftRef: RefObject<() => Promise<boolean>>;
  patchDraft: (patch: Partial<EditorDraft>) => void;
  saveMessage: string;
  setSaveMessage: Dispatch<SetStateAction<string>>;
  setLibraryError: Dispatch<SetStateAction<string>>;
  librarySnapshot: LibrarySnapshot | null;
  mindmapDocuments: MapDocument[];
  catalogDocuments: MapDocument[];
  libraryQuery: string;
  setLibraryQuery: Dispatch<SetStateAction<string>>;
  categoryFilter: string;
  setCategoryFilter: Dispatch<SetStateAction<string>>;
  libraryBusy: boolean;
  summarizeEpubOnImport: boolean;
  setSummarizeEpubOnImport: Dispatch<SetStateAction<boolean>>;
  knowledgeSidebarWidth: number;
  setKnowledgeSidebarWidth: Dispatch<SetStateAction<number>>;
  htmlPreviewActive: boolean;
  htmlImportBusy: boolean;
  isHtmlInteractiveCanvas: boolean;
  onExitHtmlInteractiveCanvas: () => void;
  activeDocument: ReturnType<typeof useActiveDocument>['active'];
  workbenchDirty: boolean;
  workbenchController: ReturnType<typeof useActiveDocument>['controller'];
  isDocumentMapPreview: boolean;
  plantUmlSession: PlantUmlCanvasSession | null;
  setPlantUmlSession: Dispatch<SetStateAction<PlantUmlCanvasSession | null>>;
  plantUmlSessionRef: RefObject<PlantUmlCanvasSession | null>;
  isStandalonePlantUml: boolean;
  openPlantUmlPath: string | null;
  selectedNodeSource: MarkdownNodeSource | null | undefined;
  canAddSelectedNode: boolean;
  canDeleteSelectedNode: boolean;
  canEditSelectedNodeNote: boolean;
  imageImportLoading: boolean;
  excelImportLoading: boolean;
  activeNodeSpacing: NodeSpacing;
  setNodeSpacing: (spacing: NodeSpacing) => void;
  mindmapStyle: MindmapStyle;
  setMindmapStyle: (style: MindmapStyle) => void;
  mindmapMediaBounds: MindmapMediaBounds;
  setMindmapMediaBounds: (
    next:
      | MindmapMediaBounds
      | ((current: MindmapMediaBounds) => MindmapMediaBounds),
  ) => void;
  activeBookMindmapTargetRelativePath: string | null;
  bookMindmapBusy: boolean;
  focusedMapPath: string | null;
  focusedMindmapPath: MindmapMiniTreeNode[];
  mindmapNavigationTree: MindmapMiniTreeNode | null;
  activeMapPath: string | null;
  canvasNodeContextMenu: { path: string; left: number; top: number } | null;
  svgRef: RefObject<SVGSVGElement | null>;
  markmapRef: RefObject<MarkmapInstance | null>;
  pendingInitialFitRef: RefObject<boolean>;
  providerSettings: ProviderSettings;
  modelPickerRef: RefObject<HTMLDivElement | null>;
  modelPickerOpen: boolean;
  providerModels: string[];
  providerModelsLoading: boolean;
  providerModelsError: string;
  providerModelQuery: string;
  setProviderModelQuery: Dispatch<SetStateAction<string>>;
  manualProviderModel: string;
  setManualProviderModel: Dispatch<SetStateAction<string>>;
  aiMode: AgentAnalysisMode;
  setAiMode: Dispatch<SetStateAction<AgentAnalysisMode>>;
  agentCapabilities: AgentCapabilities;
  selectedAiTarget: {
    nodeId: string | null;
    nodePath: string;
    label: string;
  } | null;
  mindmapTurnBrief: Omit<MindmapTurnBrief, 'target'>;
  externalAgentPrompt: ExternalAgentPromptState | null;
  onClearExternalAgentPrompt: (id: number) => void;
  onFocusSlot: () => void;
  onSwitchToDocuments: () => void;
  saveDisabled: boolean;
  onSaveMindmap: () => void;
  onChooseRoot: () => void;
  onRefreshLibrary: () => void;
  onCreateDocument: (folder?: string) => void;
  onCreateWithAi: () => void;
  onImportEpub: () => void;
  onImportXmind: (folder?: string) => void;
  onCreateCategory: (category: string) => Promise<boolean>;
  onRenameFolder: (path: string, newName: string) => Promise<boolean>;
  onOpenDocument: (
    document: Pick<MapDocument, 'relativePath' | 'kind'>,
  ) => void;
  onDeleteDocument: (document: MapDocument) => void;
  onOpenBook: (book: EpubBookDocument) => void;
  onOpenPlantUmlFile: (file: PlantUmlDocument) => void;
  onDeletePlantUmlFile: (file: PlantUmlDocument) => void;
  onOpenTextDocument: (file: TextDocument) => void;
  onDeleteTextDocument: (file: TextDocument) => void;
  onCreateOfKind: (kind: NewFileKind, folder?: string) => void;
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
  ) => void | Promise<void>;
  onOpenActiveDocAsMindmap: () => void;
  onConvertActiveDocToMindmap: () => void;
  onOpenDocumentHistory: () => void;
  onInsertSvgTemplate: () => void;
  onImportHtmlAsset: () => void;
  onMarkdownEditorChange: (nextMarkdown: string) => void;
  onMarkdownSelectionChange: (selection: MarkdownSelection) => void;
  onApplySelectedNodeOperation: (
    operation: 'child' | 'sibling' | 'delete',
  ) => void;
  onOpenSelectedNodeNote: (nodePath?: string) => void;
  onOpenImageInsertFlow: (nodePath?: string) => void;
  onOpenVideoEmbedDialog: () => void;
  onOpenCodeBlockInsertDialog: (nodePath?: string) => void;
  onOpenExcelImportFlow: (nodePath?: string) => void;
  onZoom: (factor: number) => void;
  onRefreshBookMindmap: () => void;
  onOpenHtmlExportDialog: () => void;
  onRestoreFullMindmap: () => void;
  onSelectMindmapNode: (path: string) => void;
  onFocusMapBranch: (path: string) => void;
  onConvertNodeToCodeBlock: (path: string) => void;
  onToggleModelPicker: () => void;
  onLoadProviderModels: () => void;
  onChooseProviderModel: (model: string) => void;
  onApplyAgentProposal: (proposal: NodeEditProposal) => Promise<number | null>;
  onUndoAgentProposal: (
    proposal: NodeEditProposal,
    appliedRevision: number,
  ) => Promise<boolean>;
}

export function MindmapWorkspaceSection(props: MindmapWorkspaceSectionProps) {
  const [showStructure, setShowStructure] = useState(false);
  const {
    visible,
    splitSlotClass,
    activeWorkspace,
    readerSplitActive,
    theme,
    sourceCollapsed,
    setSourceCollapsed,
    libraryCollapsed,
    setLibraryCollapsed,
    aiCollapsed,
    setAiCollapsed,
    markdownFullscreen,
    setMarkdownFullscreen,
    markdownPaneMode,
    setMarkdownPaneMode,
    markdownPaneModeRef,
    markdownEditorSession,
    markdownEditorRef,
    markdownPreviewHtml,
    markdownPreviewSource,
    codeBlockEditHandlerRef,
    editorDraft,
    draftRef,
    saveDraftRef,
    patchDraft,
    saveMessage,
    setSaveMessage,
    setLibraryError,
    librarySnapshot,
    mindmapDocuments,
    catalogDocuments,
    libraryQuery,
    setLibraryQuery,
    categoryFilter,
    setCategoryFilter,
    libraryBusy,
    summarizeEpubOnImport,
    setSummarizeEpubOnImport,
    knowledgeSidebarWidth,
    setKnowledgeSidebarWidth,
    htmlPreviewActive,
    htmlImportBusy,
    activeDocument,
    workbenchDirty,
    workbenchController,
    isDocumentMapPreview,
    plantUmlSession,
    setPlantUmlSession,
    plantUmlSessionRef,
    isStandalonePlantUml,
    openPlantUmlPath,
    canAddSelectedNode,
    canDeleteSelectedNode,
    canEditSelectedNodeNote,
    imageImportLoading,
    excelImportLoading,
    focusedMapPath,
    focusedMindmapPath,
    mindmapNavigationTree,
    activeMapPath,
    canvasNodeContextMenu,
    svgRef,
    providerSettings,
    modelPickerRef,
    modelPickerOpen,
    providerModels,
    providerModelsLoading,
    providerModelsError,
    providerModelQuery,
    setProviderModelQuery,
    manualProviderModel,
    setManualProviderModel,
    aiMode,
    setAiMode,
    agentCapabilities,
    selectedAiTarget,
    mindmapTurnBrief,
    externalAgentPrompt,
    onClearExternalAgentPrompt,
    onFocusSlot,
    onSwitchToDocuments,
    saveDisabled,
    onSaveMindmap,
    onChooseRoot,
    onRefreshLibrary,
    onCreateDocument,
    onCreateWithAi,
    onImportEpub,
    onImportXmind,
    onCreateCategory,
    onRenameFolder,
    onOpenDocument,
    onDeleteDocument,
    onOpenBook,
    onOpenPlantUmlFile,
    onDeletePlantUmlFile,
    onOpenTextDocument,
    onDeleteTextDocument,
    onCreateOfKind,
    renderDocumentPreview,
    onOpenWikilink,
    onOpenDocumentVideo,
    onOpenYouTubeLink,
    onRunInTerminal,
    onOpenActiveDocAsMindmap,
    onConvertActiveDocToMindmap,
    onOpenDocumentHistory,
    onInsertSvgTemplate,
    onImportHtmlAsset,
    onMarkdownEditorChange,
    onMarkdownSelectionChange,
    onApplySelectedNodeOperation,
    onOpenSelectedNodeNote,
    onOpenImageInsertFlow,
    onOpenCodeBlockInsertDialog,
    onOpenExcelImportFlow,
    onRestoreFullMindmap,
    onSelectMindmapNode,
    onFocusMapBranch,
    onConvertNodeToCodeBlock,
    onToggleModelPicker,
    onLoadProviderModels,
    onChooseProviderModel,
    onApplyAgentProposal,
    onUndoAgentProposal,
  } = props;

  return (
    <section
      className={`workspace${sourceCollapsed ? ' is-source-collapsed' : ''}${libraryCollapsed ? ' is-library-collapsed' : ''}${aiCollapsed ? ' is-ai-collapsed' : ''}${markdownFullscreen ? ' is-markdown-fullscreen' : ''}${activeDocument?.kind === 'mermaid' ? ' is-document-open' : ''}${visible ? ' is-knowledge-map' : ''}${splitSlotClass}${!visible && !readerSplitActive ? ' is-workspace-hidden' : ''}`}
      aria-label="Markdown 思维导图编辑器"
      aria-hidden={!visible && !readerSplitActive}
      onPointerDownCapture={onFocusSlot}
      onFocusCapture={onFocusSlot}
    >
      <LibraryPanel
        snapshot={librarySnapshot}
        documents={mindmapDocuments}
        onSwitchToDocuments={onSwitchToDocuments}
        currentMarkdown={editorDraft.markdown}
        selectedPath={
          activeDocument?.kind === 'mermaid' || openPlantUmlPath
            ? null
            : editorDraft.relativePath
        }
        selectedPlantUmlPath={openPlantUmlPath}
        selectedTextPath={
          activeDocument?.kind === 'mermaid'
            ? activeDocument.relativePath
            : null
        }
        collapsed={libraryCollapsed}
        sidebarWidth={knowledgeSidebarWidth}
        onSidebarWidthChange={(width) => {
          setKnowledgeSidebarWidth(width);
          try {
            localStorage.setItem(
              'seamind.knowledge.sidebarWidth',
              String(width),
            );
          } catch {
            /* Ignore storage errors */
          }
        }}
        shortcutActive={
          activeWorkspace === 'mindmap' &&
          !readerSplitActive &&
          !htmlPreviewActive &&
          !plantUmlSession
        }
        categoryFilter={categoryFilter}
        query={libraryQuery}
        busy={libraryBusy}
        showBooks={false}
        showDocumentCreation={false}
        summarizeEpubOnImport={summarizeEpubOnImport}
        onSearch={setLibraryQuery}
        onChooseRoot={onChooseRoot}
        onRefresh={onRefreshLibrary}
        onCreateDocument={onCreateDocument}
        onCreateWithAi={onCreateWithAi}
        onImportEpub={onImportEpub}
        onImportXmind={onImportXmind}
        onToggleEpubSummary={setSummarizeEpubOnImport}
        onCreateCategory={onCreateCategory}
        onRenameFolder={onRenameFolder}
        onSelectCategory={setCategoryFilter}
        onOpenDocument={onOpenDocument}
        onDeleteDocument={onDeleteDocument}
        onOpenBook={onOpenBook}
        onOpenPlantUmlFile={onOpenPlantUmlFile}
        onDeletePlantUmlFile={onDeletePlantUmlFile}
        onOpenTextDocument={onOpenTextDocument}
        onDeleteTextDocument={onDeleteTextDocument}
        onCreateOfKind={onCreateOfKind}
        onToggleCollapse={() => setLibraryCollapsed((collapsed) => !collapsed)}
        onNavigateToLine={(lineIndex) => {
          const selectLine = () =>
            markdownEditorRef.current?.selectLine(lineIndex, true);
          if (markdownPaneModeRef.current === 'preview') {
            setMarkdownPaneMode('edit');
            window.requestAnimationFrame(selectLine);
          } else {
            selectLine();
          }
        }}
      />

      {visible && activeDocument?.kind !== 'mermaid' && (
        <div className="knowledge-file-header" aria-label="当前导图文件">
          <span className="knowledge-file-kind">
            {isStandalonePlantUml
              ? 'PUML'
              : isDocumentMapPreview
                ? 'DOC'
                : 'MAP'}
          </span>
          <input
            className="knowledge-file-title"
            value={
              isStandalonePlantUml
                ? (plantUmlSession?.request.documentTitle ?? 'PlantUML')
                : editorDraft.title
            }
            onChange={(event) => patchDraft({ title: event.target.value })}
            disabled={isStandalonePlantUml || isDocumentMapPreview}
            aria-label="当前导图标题"
            maxLength={120}
          />
          <span
            className="knowledge-file-path"
            title={
              isStandalonePlantUml
                ? (openPlantUmlPath ?? '')
                : (editorDraft.relativePath ?? '')
            }
          >
            {isStandalonePlantUml
              ? (openPlantUmlPath ?? '独立图表')
              : (editorDraft.relativePath ?? '未保存草稿')}
          </span>
          <LiveSaveStatusText
            override={saveMessage}
            className="knowledge-file-save-state"
            role="status"
          />
          {!isStandalonePlantUml && (
            <LiveMindmapSaveButton
              saveDisabled={saveDisabled}
              isDocumentMapPreview={isDocumentMapPreview}
              onSaveMindmap={onSaveMindmap}
            />
          )}
        </div>
      )}

      {activeDocument?.kind === 'mermaid' &&
        activeWorkspace !== 'knowledge' &&
        activeWorkspace !== 'reader' && (
          <DocumentWorkbench
            document={activeDocument}
            dirty={workbenchDirty}
            statusText={saveMessage}
            theme={theme}
            documents={catalogDocuments}
            categories={librarySnapshot?.documentCategories ?? []}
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
        )}

      <section
        className={`editor-pane${sourceCollapsed ? ' is-collapsed' : ''}${isStandalonePlantUml ? ' is-plantuml-file' : ''}`}
      >
        <div className="pane-heading">
          <div>
            <span className="pane-kicker">01 / SOURCE</span>
            <h1>{isStandalonePlantUml ? 'PUML' : 'Markdown'}</h1>
            {isStandalonePlantUml && (
              <span className="plantuml-source-format">.puml</span>
            )}
          </div>
          {!sourceCollapsed && (
            <div className="source-header-actions">
              <div
                className="markdown-mode-switch"
                role="group"
                aria-label="Markdown 查看模式"
              >
                <button
                  type="button"
                  className={markdownPaneMode === 'edit' ? 'is-active' : ''}
                  aria-pressed={markdownPaneMode === 'edit'}
                  onClick={() => setMarkdownPaneMode('edit')}
                >
                  编辑
                </button>
                <button
                  type="button"
                  className={markdownPaneMode === 'preview' ? 'is-active' : ''}
                  aria-pressed={markdownPaneMode === 'preview'}
                  onClick={() => setMarkdownPaneMode('preview')}
                >
                  预览
                </button>
              </div>
              <button
                type="button"
                className="source-history-button"
                title="查看并恢复历史版本"
                aria-label="查看历史版本"
                disabled={
                  !editorDraft.id ||
                  !editorDraft.relativePath ||
                  isDocumentMapPreview
                }
                onClick={onOpenDocumentHistory}
              >
                历史
              </button>
              <span className="format-badge">.md</span>
              <div className="source-insert-tools" aria-label="插入节点">
                <button
                  type="button"
                  aria-label="插入 SVG 模板"
                  title="在 Markdown 末尾插入 SVG 模板"
                  disabled={isDocumentMapPreview}
                  onClick={onInsertSvgTemplate}
                >
                  SVG
                </button>
                <button
                  type="button"
                  aria-label="导入 HTML 文件"
                  title="导入 HTML 文件并插入本地交互卡片"
                  disabled={htmlImportBusy || isDocumentMapPreview}
                  onClick={onImportHtmlAsset}
                >
                  {htmlImportBusy ? '…' : 'HTML'}
                </button>
              </div>
              <button
                type="button"
                className="markdown-fullscreen-button"
                aria-label={
                  markdownFullscreen ? '退出 Markdown 全屏' : 'Markdown 全屏'
                }
                title={markdownFullscreen ? '退出全屏（Esc）' : 'Markdown 全屏'}
                aria-pressed={markdownFullscreen}
                onClick={() =>
                  setMarkdownFullscreen((fullscreen) => !fullscreen)
                }
              >
                {markdownFullscreen ? '退出' : '全屏'}
              </button>
            </div>
          )}
          <button
            type="button"
            className="pane-collapse-button"
            title={
              sourceCollapsed
                ? '展开 Markdown 源文本栏'
                : '收起 Markdown 源文本栏'
            }
            aria-label={
              sourceCollapsed
                ? '展开 Markdown 源文本栏'
                : '收起 Markdown 源文本栏'
            }
            aria-expanded={!sourceCollapsed}
            aria-controls="markdown-pane-content"
            onClick={() => setSourceCollapsed((collapsed) => !collapsed)}
          >
            <Icon name={sourceCollapsed ? 'expand' : 'collapse'} />
          </button>
        </div>
        <div className="document-metadata" hidden={isStandalonePlantUml}>
          {isDocumentMapPreview && (
            <div className="document-map-preview-notice" role="status">
              文档导图预览 · 只读
              <button
                type="button"
                onClick={() =>
                  onOpenDocument({
                    relativePath: editorDraft.relativePath!,
                    kind: 'doc',
                  })
                }
              >
                返回文档
              </button>
            </div>
          )}
          <label className="metadata-title-field">
            标题
            <input
              value={editorDraft.title}
              disabled={isDocumentMapPreview}
              onChange={(event) => patchDraft({ title: event.target.value })}
              aria-label="思维导图标题"
              maxLength={120}
            />
          </label>
          <div className="metadata-grid">
            <label>
              分类文件夹
              <input
                list="library-category-options"
                value={editorDraft.category}
                disabled={isDocumentMapPreview}
                onChange={(event) =>
                  patchDraft({ category: event.target.value })
                }
                placeholder="例如：学习/AI"
                aria-label="思维导图分类文件夹"
              />
              <datalist id="library-category-options">
                {librarySnapshot?.mindmapCategories.map((category) => (
                  <option value={category} key={category} />
                ))}
              </datalist>
            </label>
            <label>
              类型
              <input
                value={editorDraft.mapType}
                disabled={isDocumentMapPreview}
                onChange={(event) =>
                  patchDraft({ mapType: event.target.value })
                }
                placeholder="例如：读书笔记"
                aria-label="思维导图类型"
                maxLength={40}
              />
            </label>
          </div>
          <label className="metadata-tags-field">
            标签
            <input
              value={editorDraft.tags}
              disabled={isDocumentMapPreview}
              onChange={(event) => patchDraft({ tags: event.target.value })}
              placeholder="用逗号分隔，例如：AI, 入门"
              aria-label="思维导图标签"
            />
          </label>
        </div>
        {isStandalonePlantUml && (
          <div className="plantuml-source-editor-pane">
            <label htmlFor="plantuml-source-editor">PUML 源码</label>
            <textarea
              id="plantuml-source-editor"
              value={plantUmlSession?.source ?? ''}
              onChange={(event) => {
                const source = event.target.value;
                setPlantUmlSession((current) =>
                  current ? { ...current, source } : current,
                );
              }}
              spellCheck={false}
              aria-label="PUML 源码编辑器"
            />
          </div>
        )}
        <div
          id="markdown-pane-content"
          className="markdown-pane-content"
          hidden={isStandalonePlantUml}
        >
          <label
            className="editor-label"
            htmlFor="markdown-editor"
            hidden={markdownPaneMode !== 'edit'}
          >
            编辑源文本
          </label>
          <div
            className="markdown-editor-frame"
            hidden={markdownPaneMode !== 'edit'}
          >
            <MarkdownEditor
              key={markdownEditorSession}
              ref={markdownEditorRef}
              id="markdown-editor"
              value={editorDraft.markdown}
              readOnly={isDocumentMapPreview}
              onChange={onMarkdownEditorChange}
              onSelectionChange={onMarkdownSelectionChange}
              onPaste={(pasteEvent, editorView) => {
                const plain =
                  pasteEvent.clipboardData?.getData('text/plain') ?? '';
                const htmlSource =
                  pasteEvent.clipboardData?.getData('text/html');
                const hasRawGfmTable =
                  /^\s*\|.+\|\s*\r?\n\s*\|[\s:|-]+\|/m.test(plain);
                const htmlMd =
                  !hasRawGfmTable && htmlSource && /<table\b/i.test(htmlSource)
                    ? htmlToKnowledgeMarkdown(
                        new DOMParser().parseFromString(
                          htmlSource,
                          'text/html',
                        ),
                      )
                    : undefined;
                const sel = editorView.state.selection.main;
                const tablePaste = formatTablePasteForMarkdownEditor(
                  editorView.state.doc.toString(),
                  sel.from,
                  sel.to,
                  plain,
                  htmlMd,
                );
                if (tablePaste) {
                  pasteEvent.preventDefault();
                  editorView.dispatch(
                    createPasteTransaction(
                      editorView.state,
                      tablePaste.replaceFrom,
                      tablePaste.replaceTo,
                      tablePaste.text,
                    ),
                  );
                  return true;
                }
                const imageCandidate = extractClipboardImageCandidate(
                  pasteEvent.clipboardData,
                );
                if (!imageCandidate) return false;
                pasteEvent.preventDefault();
                if ('error' in imageCandidate) {
                  setLibraryError(imageCandidate.error);
                  return true;
                }
                setSaveMessage('正在导入本地截图…');
                void (async () => {
                  try {
                    let targetRelativePath = draftRef.current.relativePath;
                    if (!targetRelativePath) {
                      const saved = await saveDraftRef.current();
                      targetRelativePath = draftRef.current.relativePath;
                      if (!saved || !targetRelativePath) {
                        throw new Error('请先选择文件库后再粘贴本地截图。');
                      }
                    }
                    const imported = await importDocumentMedia(
                      targetRelativePath,
                      imageCandidate,
                    );
                    if (!editorView.dom.isConnected) return;
                    const currentSel = editorView.state.selection.main;
                    const mdImage = imageMarkdown(
                      imageCandidate.label,
                      imported.mediaId,
                    );
                    const imageEdit = formatImagePasteForMarkdownEditor(
                      editorView.state.doc.toString(),
                      currentSel.from,
                      currentSel.to,
                      mdImage,
                    );
                    editorView.dispatch(
                      createPasteTransaction(
                        editorView.state,
                        imageEdit.replaceFrom,
                        imageEdit.replaceTo,
                        imageEdit.text,
                      ),
                    );
                    setSaveMessage('已导入本地截图');
                  } catch (error) {
                    setLibraryError(
                      errorMessage(error, '导入剪贴板本地截图失败，请重试。'),
                    );
                  }
                })();
                return true;
              }}
            />
          </div>
          {markdownPaneMode === 'preview' && (
            <MarkdownPreview
              html={markdownPreviewHtml}
              source={markdownPreviewSource}
              theme={theme}
              onCodeChange={(language, previous, next, sourceRange) =>
                codeBlockEditHandlerRef.current(
                  language,
                  previous,
                  next,
                  sourceRange,
                )
              }
              onOpenPlantUmlEditor={(source, language, onSave) =>
                openPlantUmlWorkspace({ source, language, onSave })
              }
              onRunInTerminal={onRunInTerminal}
            />
          )}
        </div>
        <div className="editor-footer">
          {isStandalonePlantUml ? (
            <>
              <span>PUML 源码</span>
              <span>{plantUmlSession?.source.length ?? 0} 字符</span>
            </>
          ) : (
            <>
              <LiveSaveStatusText override={saveMessage} />
              <span>{editorDraft.markdown.length} 字符</span>
            </>
          )}
        </div>
      </section>

      <section className="preview-pane">
        <div className="pane-heading preview-heading">
          <div className="preview-title">
            <span className="pane-kicker">02 / CANVAS</span>
            <h1>
              {plantUmlSession
                ? (plantUmlSession.request.documentTitle ?? 'PlantUML')
                : '思维导图'}
            </h1>
          </div>
          {!plantUmlSession && (
            <MindmapToolbar
              {...props}
              showStructure={showStructure}
              onToggleStructure={() => setShowStructure((value) => !value)}
            />
          )}
        </div>
        {focusedMapPath && !plantUmlSession && (
          <div className="mindmap-focus-banner" aria-label="当前分支路径">
            <div className="mindmap-focus-breadcrumb">
              {focusedMindmapPath.map((node, index) => (
                <span key={node.path}>
                  {index > 0 && <i aria-hidden="true">/</i>}
                  {node.label || '（无标题）'}
                </span>
              ))}
            </div>
            <button type="button" onClick={onRestoreFullMindmap}>
              返回完整图
            </button>
          </div>
        )}
        <div className="canvas-wrap">
          <svg
            ref={svgRef}
            className="mindmap-canvas"
            aria-label="Markdown 思维导图预览"
            style={{ display: plantUmlSession ? 'none' : 'block' }}
          />
          {!plantUmlSession && showStructure && (
            <MindmapMiniTree
              root={mindmapNavigationTree}
              selectedPath={activeMapPath}
              onSelect={onSelectMindmapNode}
            />
          )}
          {!plantUmlSession && canvasNodeContextMenu && (
            <div
              className="canvas-node-context-menu"
              role="menu"
              aria-label="节点操作"
              style={{
                left: canvasNodeContextMenu.left,
                top: canvasNodeContextMenu.top,
              }}
            >
              <button
                type="button"
                role="menuitem"
                onClick={() => onFocusMapBranch(canvasNodeContextMenu.path)}
              >
                以此节点聚焦
              </button>
              <button
                type="button"
                role="menuitem"
                disabled={!canEditSelectedNodeNote}
                onClick={() =>
                  onOpenSelectedNodeNote(canvasNodeContextMenu.path)
                }
              >
                编辑备注
              </button>
              <button
                type="button"
                role="menuitem"
                disabled={!canAddSelectedNode || imageImportLoading}
                onClick={() =>
                  onOpenImageInsertFlow(canvasNodeContextMenu.path)
                }
              >
                插入本地图片
              </button>
              <button
                type="button"
                role="menuitem"
                disabled={!canAddSelectedNode}
                onClick={() =>
                  onOpenCodeBlockInsertDialog(canvasNodeContextMenu.path)
                }
              >
                插入子代码块
              </button>
              <button
                type="button"
                role="menuitem"
                disabled={!canAddSelectedNode || excelImportLoading}
                onClick={() =>
                  onOpenExcelImportFlow(canvasNodeContextMenu.path)
                }
              >
                导入 Excel
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() =>
                  onConvertNodeToCodeBlock(canvasNodeContextMenu.path)
                }
              >
                转为代码块
              </button>
              <button
                type="button"
                role="menuitem"
                className="map-delete-node"
                disabled={!canDeleteSelectedNode}
                onClick={() => onApplySelectedNodeOperation('delete')}
              >
                删除节点
              </button>
            </div>
          )}
          {plantUmlSession ? (
            <PlantUmlWorkspace
              request={plantUmlSession.request}
              source={plantUmlSession.source}
              theme={theme}
              onSourceChange={(source) => {
                const current = plantUmlSessionRef.current;
                if (!current) return;
                const nextSession = { ...current, source };
                plantUmlSessionRef.current = nextSession;
                setPlantUmlSession(nextSession);
              }}
              onSourceSaved={(savedSource) => {
                const current = plantUmlSessionRef.current;
                if (!current) return;
                const nextSession = {
                  ...current,
                  source: savedSource,
                  savedSource,
                  request: { ...current.request, source: savedSource },
                };
                plantUmlSessionRef.current = nextSession;
                setPlantUmlSession(nextSession);
              }}
              onClose={() => {
                plantUmlSessionRef.current = null;
                setPlantUmlSession(null);
              }}
            />
          ) : (
            <div className="canvas-corner">
              MARKMAP <span>0.18</span>
            </div>
          )}
        </div>
      </section>

      <aside
        id="ai-sidebar"
        className={`ai-sidebar${aiCollapsed ? ' is-collapsed' : ''}`}
        aria-label="LLM 面板"
      >
        <div className="pane-heading">
          <div>
            <span className="pane-kicker">03 / CO-PILOT</span>
            <h1>LLM</h1>
          </div>
          {!aiCollapsed && (
            <div className="ai-model-picker" ref={modelPickerRef}>
              <button
                type="button"
                className="ai-model-badge ai-model-picker-trigger"
                aria-haspopup="dialog"
                aria-expanded={modelPickerOpen}
                aria-label={'选择 API 模型，当前为 ' + providerSettings.model}
                title="选择当前 API 提供的模型"
                onClick={onToggleModelPicker}
              >
                <span className="model-dot" />
                <span>API · {providerLabel(providerSettings.baseUrl)}</span>
                <strong>{providerSettings.model || '未配置'}</strong>
                <span className="ai-model-chevron" aria-hidden="true">
                  ⌄
                </span>
              </button>
              {modelPickerOpen && (
                <div
                  className="ai-model-menu"
                  role="dialog"
                  aria-label="选择 API 模型"
                >
                  <div className="ai-model-menu-heading">
                    <strong>选择 API 模型</strong>
                    <button
                      type="button"
                      className="ai-model-refresh"
                      disabled={providerModelsLoading}
                      onClick={onLoadProviderModels}
                    >
                      {providerModelsLoading ? '读取中…' : '刷新列表'}
                    </button>
                  </div>
                  <small className="ai-model-menu-endpoint">
                    {providerSettings.baseUrl}
                  </small>
                  <input
                    className="ai-model-search"
                    type="search"
                    value={providerModelQuery}
                    onChange={(event) =>
                      setProviderModelQuery(event.target.value)
                    }
                    placeholder="筛选模型"
                    aria-label="筛选模型"
                  />
                  {providerModelsLoading && (
                    <div className="ai-model-menu-status">
                      正在读取 API 模型…
                    </div>
                  )}
                  {!providerModelsLoading && providerModelsError && (
                    <div className="ai-model-menu-error" role="status">
                      {providerModelsError}
                    </div>
                  )}
                  {!providerModelsLoading &&
                    providerModels.length === 0 &&
                    !providerModelsError && (
                      <div className="ai-model-menu-status">
                        API 尚未返回模型列表，可在下方手动输入。
                      </div>
                    )}
                  <div
                    className="ai-model-options"
                    role="listbox"
                    aria-label="API 可用模型"
                  >
                    {providerModels
                      .filter((model) =>
                        model
                          .toLowerCase()
                          .includes(providerModelQuery.trim().toLowerCase()),
                      )
                      .map((model) => (
                        <button
                          key={model}
                          type="button"
                          role="option"
                          aria-selected={providerSettings.model === model}
                          className={
                            providerSettings.model === model
                              ? 'is-selected'
                              : ''
                          }
                          onClick={() => onChooseProviderModel(model)}
                        >
                          {model}
                        </button>
                      ))}
                  </div>
                  {!providerModelsLoading &&
                    providerModels.length > 0 &&
                    !providerModels.some((model) =>
                      model
                        .toLowerCase()
                        .includes(providerModelQuery.trim().toLowerCase()),
                    ) && (
                      <div className="ai-model-menu-status">
                        没有匹配的模型。
                      </div>
                    )}
                  <form
                    className="ai-model-manual"
                    onSubmit={(event) => {
                      event.preventDefault();
                      onChooseProviderModel(manualProviderModel);
                    }}
                  >
                    <label htmlFor="manual-api-model">手动输入模型 ID</label>
                    <div>
                      <input
                        id="manual-api-model"
                        value={manualProviderModel}
                        onChange={(event) =>
                          setManualProviderModel(event.target.value)
                        }
                        maxLength={200}
                        placeholder="例如 deepseek-chat"
                      />
                      <button
                        type="submit"
                        disabled={!manualProviderModel.trim()}
                      >
                        使用
                      </button>
                    </div>
                  </form>
                </div>
              )}
            </div>
          )}
          <button
            type="button"
            className="pane-collapse-button"
            title={aiCollapsed ? '展开 LLM 栏' : '收起 LLM 栏'}
            aria-label={aiCollapsed ? '展开 LLM 栏' : '收起 LLM 栏'}
            aria-expanded={!aiCollapsed}
            aria-controls="ai-sidebar"
            onClick={() => setAiCollapsed((collapsed) => !collapsed)}
          >
            <Icon name={aiCollapsed ? 'expand' : 'collapse'} />
          </button>
        </div>
        <div className="ai-content">
          <div
            className="ai-mode-switch"
            role="tablist"
            aria-label="LLM 分析模式"
          >
            <button
              type="button"
              role="tab"
              aria-selected={aiMode === 'drilldown'}
              className={aiMode === 'drilldown' ? 'is-active' : ''}
              onClick={() => setAiMode('drilldown')}
            >
              节点下探
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={aiMode === 'visualization'}
              className={aiMode === 'visualization' ? 'is-active' : ''}
              onClick={() => setAiMode('visualization')}
            >
              可视化分析
            </button>
          </div>
          <div
            className="ai-mode-content ai-agent-mode"
            hidden={aiMode !== 'drilldown'}
          >
            <AgentPanel
              mode="drilldown"
              provider={providerSettings}
              providerLabel={providerLabel(providerSettings.baseUrl)}
              capabilities={agentCapabilities}
              target={selectedAiTarget}
              mapBrief={mindmapTurnBrief}
              mapMarkdown={editorDraft.markdown}
              currentRevision={editorDraft.revision}
              externalPromptRequest={
                externalAgentPrompt?.mode === 'drilldown'
                  ? externalAgentPrompt
                  : null
              }
              onExternalPromptConsumed={onClearExternalAgentPrompt}
              onApplyProposal={onApplyAgentProposal}
              onUndoProposal={onUndoAgentProposal}
            />
          </div>
          <div
            className="ai-mode-content ai-agent-mode"
            hidden={aiMode !== 'visualization'}
          >
            <AgentPanel
              mode="visualization"
              provider={providerSettings}
              providerLabel={providerLabel(providerSettings.baseUrl)}
              capabilities={agentCapabilities}
              target={selectedAiTarget}
              mapBrief={mindmapTurnBrief}
              mapMarkdown={editorDraft.markdown}
              currentRevision={editorDraft.revision}
              externalPromptRequest={
                externalAgentPrompt?.mode === 'visualization'
                  ? externalAgentPrompt
                  : null
              }
              onExternalPromptConsumed={onClearExternalAgentPrompt}
              onApplyProposal={onApplyAgentProposal}
              onUndoProposal={onUndoAgentProposal}
            />
          </div>
        </div>
      </aside>
    </section>
  );
}

export interface MindmapOverlaysSectionProps {
  theme: Theme;
  libraryRootPath: string | null;
  draftRef: RefObject<EditorDraft>;
  fullMindmapRootRef: RefObject<PureNode | null>;
  focusedMapPath: string | null;
  codeBlockInsertDialog: MindmapCodeBlockInsertDialogState | null;
  setCodeBlockInsertDialog: Dispatch<
    SetStateAction<MindmapCodeBlockInsertDialogState | null>
  >;
  excelImportDialog: MindmapExcelImportDialogState | null;
  setExcelImportDialog: Dispatch<
    SetStateAction<MindmapExcelImportDialogState | null>
  >;
  excelImportSubmitting: boolean;
  htmlExportDialog: MindmapHtmlExportDialogState | null;
  setHtmlExportDialog: Dispatch<
    SetStateAction<MindmapHtmlExportDialogState | null>
  >;
  codeWorkbenchModal: MindmapCodeBlockFullscreenRequest | null;
  setCodeWorkbenchModal: Dispatch<
    SetStateAction<MindmapCodeBlockFullscreenRequest | null>
  >;
  codeZoomImageSrc: string | null;
  setCodeZoomImageSrc: Dispatch<SetStateAction<string | null>>;
  codeBlockEditHandlerRef: RefObject<
    (
      language: string,
      previous: string,
      next: string,
      sourceRange?: CodeBlockSourceRange,
    ) => boolean
  >;
  terminalCommandResultsRef: RefObject<Map<string, (output: string) => void>>;
  setTerminalCommandConfirmation: (next: TerminalCommandRequest | null) => void;
  applyMarkdownFromCanvas: (
    nextMarkdown: string,
    options?: {
      lineIndex?: number;
      endLineIndex?: number;
      focus?: boolean;
    },
  ) => void;
  onConfirmInsertCodeBlock: (payload: {
    language: string;
    title: string;
    code: string;
  }) => void;
  onOpenExcelImportFlow: (nodePath?: string) => void;
  onConfirmExcelImport: (payload: ExcelImportConfirmPayload) => void;
  onConfirmHtmlExport: (opts: OfflineExportOptions) => void;
  onOpenCodeInCodeLab: (
    language: TerminalCodeLabLanguage,
    source: string,
    origin?: CodeLabSourceOrigin,
  ) => void;
  onAskAgentAboutMindmapCode: (request: MindmapCodeBlockAgentRequest) => void;
}

export function MindmapOverlaysSection({
  theme,
  libraryRootPath,
  draftRef,
  fullMindmapRootRef,
  focusedMapPath,
  codeBlockInsertDialog,
  setCodeBlockInsertDialog,
  excelImportDialog,
  setExcelImportDialog,
  excelImportSubmitting,
  htmlExportDialog,
  setHtmlExportDialog,
  codeWorkbenchModal,
  setCodeWorkbenchModal,
  codeZoomImageSrc,
  setCodeZoomImageSrc,
  codeBlockEditHandlerRef,
  terminalCommandResultsRef,
  setTerminalCommandConfirmation,
  applyMarkdownFromCanvas,
  onConfirmInsertCodeBlock,
  onOpenExcelImportFlow,
  onConfirmExcelImport,
  onConfirmHtmlExport,
  onOpenCodeInCodeLab,
  onAskAgentAboutMindmapCode,
}: MindmapOverlaysSectionProps) {
  return (
    <>
      {codeBlockInsertDialog && (
        <MindmapCodeInsertDialog
          nodeLabel={codeBlockInsertDialog.nodeLabel}
          theme={theme}
          error={codeBlockInsertDialog.error}
          onCancel={() => setCodeBlockInsertDialog(null)}
          onConfirm={onConfirmInsertCodeBlock}
        />
      )}

      {excelImportDialog && (
        <MindmapExcelImportDialog
          workbook={excelImportDialog.workbook}
          nodeLabel={excelImportDialog.nodeLabel}
          theme={theme}
          busy={excelImportSubmitting}
          error={excelImportDialog.error}
          onChooseAnotherFile={() => {
            const targetPath = excelImportDialog.nodePath;
            onOpenExcelImportFlow(targetPath);
          }}
          onCancel={() => {
            if (!excelImportSubmitting) setExcelImportDialog(null);
          }}
          onConfirm={onConfirmExcelImport}
        />
      )}

      {htmlExportDialog && (
        <MindmapExportHtmlDialog
          title={
            markdownTitle(draftRef.current.markdown) ||
            draftRef.current.title ||
            '思维导图'
          }
          fullRoot={fullMindmapRootRef.current}
          focusedRoot={
            focusedMapPath && fullMindmapRootRef.current
              ? findPureNodeBySourcePath(
                  fullMindmapRootRef.current,
                  focusedMapPath,
                )
              : null
          }
          hasFocusedBranch={Boolean(focusedMapPath)}
          theme={theme}
          busy={htmlExportDialog.busy}
          error={htmlExportDialog.error}
          exportedPath={htmlExportDialog.exportedPath}
          exportedBytes={htmlExportDialog.exportedBytes}
          onCancel={() => {
            if (!htmlExportDialog.busy) setHtmlExportDialog(null);
          }}
          onOpenInBrowser={(filePath) => {
            void libraryApi
              .openExportedHtmlInBrowser({ filePath })
              .catch((error) =>
                setHtmlExportDialog((curr) =>
                  curr
                    ? {
                        ...curr,
                        error: errorMessage(
                          error,
                          '无法在浏览器中打开该文件。',
                        ),
                      }
                    : curr,
                ),
              );
          }}
          onConfirm={onConfirmHtmlExport}
        />
      )}

      {codeWorkbenchModal && (
        <MindmapCodeWorkbenchModal
          request={codeWorkbenchModal}
          theme={theme}
          cwd={libraryRootPath}
          onClose={() => setCodeWorkbenchModal(null)}
          onSaveCode={(nextLang, nextCode) => {
            const currentMd = draftRef.current.markdown;
            try {
              if (codeWorkbenchModal.sourceRange) {
                const replaced = applyReplaceCodeBlockCommand(currentMd, {
                  language: nextLang,
                  code: nextCode,
                  startLine: codeWorkbenchModal.sourceRange.lineIndex,
                  endLine: codeWorkbenchModal.sourceRange.endLineIndex,
                });
                if (replaced.markdown !== currentMd) {
                  applyMarkdownFromCanvas(replaced.markdown, {
                    lineIndex: replaced.lineIndex,
                    endLineIndex: replaced.endLineIndex,
                    focus: false,
                  });
                  setCodeWorkbenchModal((curr) =>
                    curr
                      ? {
                          ...curr,
                          language: nextLang,
                          rawLanguage: nextLang,
                          source: nextCode,
                          sourceRange: {
                            lineIndex: replaced.lineIndex,
                            endLineIndex: replaced.endLineIndex,
                          },
                        }
                      : curr,
                  );
                  return true;
                }
              }
            } catch {
              // fallback to content match below
            }
            const updated = codeBlockEditHandlerRef.current(
              codeWorkbenchModal.rawLanguage || codeWorkbenchModal.language,
              codeWorkbenchModal.source,
              nextCode,
              codeWorkbenchModal.sourceRange,
            );
            if (updated) {
              setCodeWorkbenchModal((curr) =>
                curr ? { ...curr, source: nextCode } : curr,
              );
            }
            return Boolean(updated);
          }}
          onOpenInCodeLab={onOpenCodeInCodeLab}
          onTerminalCommand={(language, source, onResult) => {
            const id = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
            terminalCommandResultsRef.current.set(id, onResult);
            setTerminalCommandConfirmation({ id, language, source });
          }}
          onAskAgent={onAskAgentAboutMindmapCode}
        />
      )}

      {codeZoomImageSrc && (
        <div
          className="mm-code-lightbox"
          onClick={() => setCodeZoomImageSrc(null)}
          role="dialog"
          aria-modal="true"
          aria-label="代码块图表放大预览"
        >
          <img src={codeZoomImageSrc} alt="代码块运行图表放大预览" />
        </div>
      )}
    </>
  );
}
