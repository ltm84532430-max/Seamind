import type { IdeGitHubContributionDay } from '../terminal/ide/ide-types';

export type PublishSourceKind = 'knowledge' | 'jupyter' | 'code' | 'custom';

export type PublishSiteThemeId =
  'warm-paper' | 'editorial-ink' | 'swiss-slate' | 'forest-mint';

export interface PublishAutoSyncConfig {
  enabled: boolean;
  /** Interval poll in minutes (5, 15, 30, 60). */
  intervalMinutes: number;
  /** Quiet period after source edits before auto-pushing (0 = interval only). */
  idleDebounceMinutes: number;
  commitTemplate: string;
  notifyOnAutoSync: boolean;
}

export interface PublishSyncHistoryEntry {
  id: string;
  timestamp: number;
  trigger: 'manual' | 'auto';
  commitHash?: string | null;
  changedFiles: number;
  ok: boolean;
  message: string;
}

export interface PublishDiffLine {
  kind: 'ctx' | 'add' | 'del' | string;
  oldLine?: number | null;
  newLine?: number | null;
  text: string;
}

export interface PublishItemDiff {
  itemId: string;
  targetPath: string;
  hasPrevious: boolean;
  additions: number;
  deletions: number;
  truncated: boolean;
  lines: PublishDiffLine[];
}

export interface PublishInlineAsset {
  filename: string;
  base64Png: string;
}

export interface PublishManifestItem {
  id: string;
  sourceKind: PublishSourceKind;
  /** Curated category folder inside the Publish workspace (e.g. "机器学习笔记"). */
  folder: string;
  title: string;
  slug: string;
  /** Absolute disk path for Knowledge Base .md or IDE code files. */
  sourcePath?: string;
  /** Vault root or IDE project root for resolving relative images/links. */
  sourceRoot?: string;
  /** CodeLabSavedFile.id when sourceKind === 'jupyter'. */
  notebookId?: string;
  /** Language tag for code or custom files (markdown, python, cpp, java, typescript, r, ...). */
  language?: string;
  /** Directly authored content when sourceKind === 'custom' (isolated per publish project). */
  inlineContent?: string;
  /** Optional explicit repo-relative path for custom files (e.g. "README.md", "LICENSE", "CHANGELOG.md"). */
  customTargetPath?: string;
  addedAt: number;
  lastSyncedHash?: string;
}

export interface PublishSiteConfig {
  owner: string;
  repo: string;
  branch: string;
  enableSite: boolean;
  siteTitle: string;
  siteDescription: string;
  authorName: string;
  customDomain: string;
  siteTheme: PublishSiteThemeId;
  heroCtaText: string;
  footerText: string;
  enableMath: boolean;
  enableSearch: boolean;
  showLastUpdated: boolean;
}

export interface PublishManifest {
  version: 1;
  folders: string[];
  items: PublishManifestItem[];
  siteConfig: PublishSiteConfig;
  autoSync: PublishAutoSyncConfig;
  syncHistory: PublishSyncHistoryEntry[];
  lastSyncedAt: number | null;
  lastCommitHash: string | null;
}

export type PublishProjectTemplateId = 'blank' | 'ml' | 'data' | 'engineering';

export interface PublishProject {
  id: string;
  /** Human-readable project name (supports CJK, e.g. "机器学习从0到1"). */
  name: string;
  description: string;
  createdAt: number;
  updatedAt: number;
  folders: string[];
  items: PublishManifestItem[];
  siteConfig: PublishSiteConfig;
  autoSync: PublishAutoSyncConfig;
  syncHistory: PublishSyncHistoryEntry[];
  lastSyncedAt: number | null;
  lastCommitHash: string | null;
}

export interface PublishStore {
  version: 2;
  /** Currently opened project id, or null when viewing the All Projects hub. */
  activeProjectId: string | null;
  projects: PublishProject[];
}

export interface PublishExportItemPayload {
  id: string;
  sourceKind: PublishSourceKind;
  folder: string;
  title: string;
  slug: string;
  sourcePath?: string | null;
  sourceRoot?: string | null;
  language?: string | null;
  customTargetPath?: string | null;
  inlineMarkdown?: string | null;
  inlineIpynbJson?: string | null;
  inlineAssets: PublishInlineAsset[];
}

export interface PublishRepoBinding {
  owner: string;
  repo: string;
  fullName: string;
  htmlUrl: string;
  cloneUrl: string;
  defaultBranch: string;
  isPrivate: boolean;
  pagesUrl: string;
}

export interface PublishSecurityFinding {
  itemId: string;
  itemTitle: string;
  severity: 'secret' | 'warning' | string;
  rule: string;
  snippet: string;
}

export interface PublishItemPreviewStatus {
  id: string;
  status: 'added' | 'modified' | 'unchanged' | 'missing' | string;
  targetDocPath: string;
  targetRawPath?: string | null;
  contentHash: string;
  previewMarkdown: string;
  assetCount: number;
}

export interface PublishPreviewResult {
  addedCount: number;
  modifiedCount: number;
  removedCount: number;
  unchangedCount: number;
  missingCount: number;
  items: PublishItemPreviewStatus[];
  findings: PublishSecurityFinding[];
  pagesUrl: string;
}

export type PublishGitStepStatus = 'ok' | 'skipped' | 'warn' | 'error';

export interface PublishGitStep {
  id: string;
  label: string;
  command: string;
  status: PublishGitStepStatus | string;
  detail: string;
  durationMs: number;
}

export interface PublishGitStatusFile {
  path: string;
  status: string;
  staged: boolean;
}

export interface PublishGitCommitEntry {
  hash: string;
  shortHash: string;
  subject: string;
  author: string;
  date: string;
  pushed: boolean;
}

export interface PublishGitRepoState {
  gitInstalled: boolean;
  gitVersion: string;
  mirrorDir: string;
  isInitialized: boolean;
  branch: string;
  headHash?: string | null;
  headSubject?: string | null;
  userName?: string | null;
  userEmail?: string | null;
  remoteUrl?: string | null;
  hasRemoteTracking: boolean;
  ahead: number;
  behind: number;
  stagedFiles: PublishGitStatusFile[];
  unstagedFiles: PublishGitStatusFile[];
  recentCommits: PublishGitCommitEntry[];
  authSource: string;
  authLogin?: string | null;
  tokenScopes: string[];
  hasRepoScope: boolean;
  hasWorkflowScope: boolean;
  isFineGrainedToken: boolean;
  canRefreshGhWorkflow: boolean;
  localUnpushedHasWorkflow: boolean;
}

export type PublishGitActionKind =
  | 'init'
  | 'fetch'
  | 'pull'
  | 'stage'
  | 'commit'
  | 'push'
  | 'reset_mirror'
  | 'grant_workflow_scope'
  | 'open_mirror';

export interface PublishGitActionReport {
  ok: boolean;
  action: PublishGitActionKind | string;
  message: string;
  errorCode?: string | null;
  steps: PublishGitStep[];
  state?: PublishGitRepoState | null;
}

export interface PublishSyncResult {
  pushed: boolean;
  commitHash?: string | null;
  changedFiles: number;
  repoUrl: string;
  pagesUrl: string;
  pagesEnabled: boolean;
  message: string;
  syncedHashes: Record<string, string>;
  workflowSkipped?: boolean;
  missingWorkflowScope?: boolean;
  errorCode?: string | null;
  steps?: PublishGitStep[];
}

export interface PublishPagesStatus {
  enabled: boolean;
  status:
    | 'built'
    | 'building'
    | 'queued'
    | 'errored'
    | 'not_enabled'
    | 'unknown'
    | string;
  htmlUrl: string;
  workflowRunUrl?: string | null;
  updatedAt?: string | null;
  message: string;
}

export interface PublishRepoHeatmap {
  owner: string;
  repo: string;
  branch: string;
  totalCommits: number;
  currentStreak: number;
  longestStreak: number;
  activeDays: number;
  maxDaily: number;
  busiestDate?: string | null;
  availableYears: number[];
  selectedYear?: number | null;
  weeks: IdeGitHubContributionDay[][];
  source: 'github+local' | 'github' | 'local' | 'empty' | string;
}
