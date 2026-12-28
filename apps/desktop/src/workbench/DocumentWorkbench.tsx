import type { OpenDocumentVideo } from '../knowledge/document-video';
import type { ActiveDocument } from './active-document';
import MarkdownDocWorkbench, {
  type DocViewMode,
  type MarkdownDocWorkbenchProps,
} from './MarkdownDocWorkbench';
import type { PreviewFootnoteJumpRequest } from './MarkdownPreview';
import MermaidWorkbench from './MermaidWorkbench';
import type { MapDocument } from '../library/library';
import type { CodeBlockHandlers } from './code-blocks';
import type { Theme } from '../app/app-storage';
import type { KnowledgeLocationRequest } from '../knowledge/knowledge-document-location';
import type { OpenKnowledgeNoteOptions } from '../knowledge/use-knowledge-split';
import type { InlineDocumentProposalControl } from './mcp-inline-proposal';

export interface DocumentWorkbenchProps {
  document: ActiveDocument;
  dirty: boolean;
  statusText: string;
  theme: Theme;
  pendingProposal?: InlineDocumentProposalControl | null;
  documents?: readonly MapDocument[];
  openDocuments?: MarkdownDocWorkbenchProps['openDocuments'];
  categories?: readonly string[];
  scrollToFootnoteRequest?: PreviewFootnoteJumpRequest | null;
  chapterRequest?: { headingIndex: number; nonce: number };
  locationRequest?: KnowledgeLocationRequest;
  onReadingHeadingChange?(headingIndex: number): void;
  paneKey?: string;
  compactSplit?: boolean;
  controlledViewMode?: DocViewMode;
  onViewModeChange?(mode: DocViewMode): void;
  renderMarkdownPreview(markdown: string): { html: string; source: string };
  onSourceChange(source: string): void;
  onSave(): void;
  onRename(title: string): Promise<boolean>;
  onChangeCategory?(category: string): Promise<boolean>;
  onChangeTags?(tags: string[]): Promise<boolean>;
  studyWorkspace?: string;
  onOpenStudyPath?(pathId: string, title: string): void;
  onOpenWikilink?(target: string, options?: OpenKnowledgeNoteOptions): void;
  createLinkedNote?: MarkdownDocWorkbenchProps['createLinkedNote'];
  onOpenLinkedNote?: MarkdownDocWorkbenchProps['onOpenLinkedNote'];
  onOpenWhiteboardBacklink?(boardId: string, nodeId: string): void;
  onOpenDocumentVideo?: OpenDocumentVideo;
  onOpenYouTubeLink?(
    videoId: string,
    startSeconds: number,
    fallbackTitle?: string,
  ): void;
  onRunInTerminal?: CodeBlockHandlers['onRunInTerminal'];
  onOpenAsMindmap(): void;
  onConvertToMindmap(): void;
}

/**
 * The workspace for the files that are not mind maps. It picks the panes that fit the open
 * document's kind; a new kind is another branch here.
 */
export default function DocumentWorkbench({
  document,
  renderMarkdownPreview,
  scrollToFootnoteRequest,
  chapterRequest,
  locationRequest,
  createLinkedNote,
  onOpenLinkedNote,
  onReadingHeadingChange,
  paneKey,
  compactSplit,
  controlledViewMode,
  onViewModeChange,
  onOpenAsMindmap,
  onConvertToMindmap,
  onChangeCategory,
  onChangeTags,
  studyWorkspace,
  onOpenStudyPath,
  onOpenWikilink,
  onOpenWhiteboardBacklink,
  onOpenDocumentVideo,
  onOpenYouTubeLink,
  onRunInTerminal,
  theme,
  pendingProposal,
  documents,
  openDocuments,
  categories,
  ...shared
}: DocumentWorkbenchProps) {
  // Another file gets fresh panes, a rename of this one keeps them.
  if (document.kind === 'mermaid')
    return (
      <MermaidWorkbench
        key={document.session}
        document={document}
        {...shared}
      />
    );
  return (
    <MarkdownDocWorkbench
      key={paneKey ? `${paneKey}-${document.session}` : document.session}
      document={document}
      documents={documents}
      openDocuments={openDocuments}
      categories={categories}
      theme={theme}
      pendingProposal={pendingProposal}
      scrollToFootnoteRequest={scrollToFootnoteRequest}
      chapterRequest={chapterRequest}
      locationRequest={locationRequest}
      createLinkedNote={createLinkedNote}
      onOpenLinkedNote={onOpenLinkedNote}
      onReadingHeadingChange={onReadingHeadingChange}
      paneKey={paneKey}
      compactSplit={compactSplit}
      controlledViewMode={controlledViewMode}
      onViewModeChange={onViewModeChange}
      renderPreview={renderMarkdownPreview}
      onChangeCategory={onChangeCategory}
      onChangeTags={onChangeTags}
      studyWorkspace={studyWorkspace}
      onOpenStudyPath={onOpenStudyPath}
      onOpenWikilink={onOpenWikilink}
      onOpenWhiteboardBacklink={onOpenWhiteboardBacklink}
      onOpenYouTubeLink={onOpenYouTubeLink}
      onOpenDocumentVideo={onOpenDocumentVideo}
      onRunInTerminal={onRunInTerminal}
      onOpenAsMindmap={onOpenAsMindmap}
      onConvertToMindmap={onConvertToMindmap}
      {...shared}
    />
  );
}
