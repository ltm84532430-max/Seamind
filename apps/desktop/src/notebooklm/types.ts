export type NotebookArtifactKind =
  | 'audio'
  | 'mind_map'
  | 'quiz'
  | 'flashcards'
  | 'study_guide'
  | 'report'
  | 'slides'
  | 'video'
  | 'infographic'
  | 'site'
  | 'comic'
  | (string & {});

export interface NotebookEnvironment {
  installed: boolean;
  cliPath: string | null;
  cliVersion: string | null;
  mcpInstalled: boolean;
  mcpPath: string | null;
  uvInstalled: boolean;
  uvPath: string | null;
  chromeInstalled: boolean;
  chromePath: string | null;
  hasLogin: boolean;
  profiles: string[];
  installCommand: string;
  loginCommand: string;
}

export interface NotebookSummary {
  id: string;
  title: string;
  sourceCount: number | null;
  updatedAt: string | null;
}

export interface NotebookSource {
  id: string;
  title: string;
  kind: string;
  status: string | null;
  url: string | null;
}

export interface ExportedEpubSource {
  filePath: string;
  relativePath: string;
  title: string;
  charCount: number;
  chapterCount: number;
  truncated: boolean;
}

export interface NotebookCitation {
  label: string;
  text: string | null;
  sourceId: string | null;
}

export interface NotebookQueryResult {
  answer: string;
  citations: NotebookCitation[];
  conversationId?: string | null;
}

export interface NotebookDescription {
  summary: string;
  suggestedTopics: string[];
}

export interface NotebookNote {
  id: string;
  title: string;
  content: string;
}

export interface NotebookChatTurn {
  failure?: string;
  id: string;
  question: string;
  answer: string;
  citations: NotebookCitation[];
  sourceCount: number;
  createdAt: number;
}

export interface NotebookArtifact {
  id: string;
  title: string;
  kind: NotebookArtifactKind;
  status: string;
  createdAt: string | null;
}

export interface DownloadedArtifact {
  localPath: string;
  relativePath: string | null;
  kind: NotebookArtifactKind;
  title: string;
  byteSize: number;
  textContent: string | null;
}

export interface NotebookMcpConfig {
  available: boolean;
  command: string;
  args: string[];
  claudeAddCommand: string;
  configJson: string;
}

export type NotebookSourceOrigin =
  'ebook' | 'literature' | 'player' | 'knowledge' | 'manual';

export interface PendingNotebookSource {
  kind: 'file' | 'epub' | 'url' | 'markdown';
  title: string;
  subtitle?: string;
  filePath?: string;
  relativePath?: string;
  chapterIndex?: number;
  url?: string;
  markdown?: string;
  sourceOrigin: NotebookSourceOrigin;
}

export interface LocalNotebookAudio {
  id: string;
  notebookId: string;
  title: string;
  localPath: string;
  byteSize: number;
  createdAt: number;
}
