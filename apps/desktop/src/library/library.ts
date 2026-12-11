export type DocumentOrigin = 'manual' | 'ebook' | 'player' | 'unknown';

/** 来源定位只描述关联，不改变笔记在本地文件库中的路径。 */
export interface DocumentSourceRef {
  bookRelativePath?: string;
  chapterHref?: string;
  chapterCfi?: string;
  videoId?: string;
  videoUrl?: string;
  channelName?: string;
}

export interface MapDocument {
  id: string;
  relativePath: string;
  title: string;
  category: string;
  mapType: string;
  tags: string[];
  createdAt: number;
  updatedAt: number;
  /** "mindmap" opens on the mind map canvas, "doc" as a Markdown document. */
  kind: DocumentKind;
  origin?: DocumentOrigin;
  sourceRef?: DocumentSourceRef | null;
}

export type DocumentKind = 'mindmap' | 'doc';

export interface EpubBookDocument {
  relativePath: string;
  title: string;
  category: string;
  fileSize: number;
  updatedAt: number;
}

export interface PdfBookDocument {
  relativePath: string;
  title: string;
  category: string;
  fileSize: number;
  updatedAt: number;
}

export interface OpenedPdfBook {
  path: string;
  sha256: string;
}

export interface PlantUmlDocument {
  relativePath: string;
  title: string;
  category: string;
  fileSize: number;
  updatedAt: number;
}

/** A plain-text document that is not Markdown (today: Mermaid/Pele diagrams, `.mmd`). */
export interface TextDocument {
  id: string;
  relativePath: string;
  title: string;
  category: string;
  kind: TextDocumentKind;
  fileSize: number;
  updatedAt: number;
}

export type TextDocumentKind = 'mermaid';

export interface OpenedTextDocument {
  document: TextDocument;
  source: string;
}

export interface LibrarySnapshot {
  rootPath: string | null;
  documents: MapDocument[];
  books: EpubBookDocument[];
  pdfBooks: PdfBookDocument[];
  plantumlFiles: PlantUmlDocument[];
  textDocuments: TextDocument[];
  categories: string[];
  documentCategories: string[];
  mindmapCategories: string[];
  graphFiles?: Record<string, GraphLibraryFile>;
}

export interface GraphLibraryFile {
  modifiedAt: number;
  contentRevision?: string;
}

export interface OpenedDocument {
  document: MapDocument;
  markdown: string;
}

export interface SaveDocumentInput {
  id: string | null;
  relativePath: string | null;
  title: string;
  category: string;
  mapType: string;
  tags: string[];
  markdown: string;
  historySource?: 'autosave' | 'manual' | 'restore' | 'ai';
  /** Left out, an existing file keeps its kind and a new one is a mind map. */
  kind?: DocumentKind;
  /** Omitted on edits: the backend keeps the existing provenance. */
  origin?: DocumentOrigin;
  sourceRef?: DocumentSourceRef | null;
  mediaCopy?: {
    sourceRelativePath: string;
    references: import('../knowledge/markdown-media').MarkdownMediaReference[];
  };
}

export type DocumentVersionSource =
  'baseline' | 'autosave' | 'manual' | 'ai' | 'restore';

export interface DocumentVersion {
  versionId: string;
  documentId: string;
  relativePath: string;
  title: string;
  category: string;
  mapType: string;
  tags: string[];
  source: DocumentVersionSource;
  createdAt: number;
  markdownBytes: number;
}

export interface DocumentVersionSnapshot extends DocumentVersion {
  markdown: string;
}

export interface KnowledgeHeatmapDay {
  date: string;
  totalCount: number;
  createdCount: number;
  updatedCount: number;
  docCount: number;
  mindmapCount: number;
  charDelta: number;
}

export interface KnowledgeHeatmapSummary {
  fromDate: string;
  toDate: string;
  days: KnowledgeHeatmapDay[];
}

export interface KnowledgeHeatmapDayEntry {
  date: string;
  documentId: string;
  title: string;
  relativePath: string;
  action: 'create' | 'edit' | string;
  kind: DocumentKind | string;
  origin: DocumentOrigin | string;
  charDelta: number;
  lastWriteAt: number;
  existsInLibrary: boolean;
}
