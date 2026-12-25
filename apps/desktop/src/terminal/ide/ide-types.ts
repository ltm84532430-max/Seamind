export interface IdeDirEntry {
  name: string;
  relativePath: string;
  isDir: boolean;
  size: number;
  isHidden: boolean;
}

export interface IdeFileContent {
  relativePath: string;
  content: string;
  size: number;
  lineCount: number;
  isBinary: boolean;
  truncated: boolean;
}

export interface IdeFileIndexResult {
  files: string[];
  truncated: boolean;
}

export interface IdeSearchMatch {
  line: number;
  column: number;
  matchEnd: number;
  lineText: string;
}

export interface IdeSearchFileGroup {
  relativePath: string;
  matches: IdeSearchMatch[];
}

export interface IdeSearchResponse {
  groups: IdeSearchFileGroup[];
  totalMatches: number;
  filesScanned: number;
  durationMs: number;
  truncated: boolean;
}

export interface IdeGitFileChange {
  relativePath: string;
  oldPath?: string | null;
  status: string;
  staged: boolean;
}

export interface IdeGitStatus {
  isRepo: boolean;
  branch: string;
  upstream?: string | null;
  ahead: number;
  behind: number;
  detached: boolean;
  staged: IdeGitFileChange[];
  unstaged: IdeGitFileChange[];
  conflicts: IdeGitFileChange[];
  changes: IdeGitFileChange[];
}

export interface IdeGitDiffLine {
  kind: 'context' | 'add' | 'del' | 'meta' | string;
  oldLine?: number | null;
  newLine?: number | null;
  text: string;
}

export interface IdeGitDiffHunk {
  header: string;
  oldStart: number;
  oldLines: number;
  newStart: number;
  newLines: number;
  lines: IdeGitDiffLine[];
}

export interface IdeGitParsedDiff {
  relativePath: string;
  staged: boolean;
  isUntracked: boolean;
  isBinary: boolean;
  additions: number;
  deletions: number;
  hunks: IdeGitDiffHunk[];
  rawPatch: string;
}

export interface IdeGitUndoInfo {
  canUndo: boolean;
  label?: string | null;
  isPushed: boolean;
}

export interface IdeGitActionResult {
  ok: boolean;
  message: string;
  requiresConfirmation: boolean;
}

export interface IdeGitRefBadge {
  name: string;
  kind: 'head' | 'branch' | 'remote' | 'tag' | string;
}

export interface IdeGitCommitItem {
  hash: string;
  shortHash: string;
  parents: string[];
  author: string;
  date: string;
  relativeDate: string;
  subject: string;
  refs: IdeGitRefBadge[];
}

export interface IdeGitGraphPage {
  commits: IdeGitCommitItem[];
  hasMore: boolean;
}

export interface IdeGitCommitFile {
  status: string;
  relativePath: string;
  oldPath?: string | null;
}

export interface IdeGitCommitDetail {
  hash: string;
  shortHash: string;
  author: string;
  email: string;
  date: string;
  message: string;
  parents: string[];
  files: IdeGitCommitFile[];
}

export interface IdeGitBranchItem {
  name: string;
  isCurrent: boolean;
  isRemote: boolean;
  upstream?: string | null;
  shortHash: string;
  subject: string;
}

export interface IdeGitStashItem {
  index: number;
  refName: string;
  message: string;
  relativeDate: string;
}

export interface IdeGitBlameLine {
  line: number;
  shortHash: string;
  author: string;
  date: string;
  summary: string;
}

export interface IdeGitWorktreeItem {
  path: string;
  branch: string;
  head: string;
  isMain: boolean;
}

export interface IdeSymbolItem {
  name: string;
  kind: string;
  line: number;
  endLine: number;
  parent?: string | null;
}

export type IdeLanguageId =
  | 'python'
  | 'typescript'
  | 'javascript'
  | 'java'
  | 'r'
  | 'rust'
  | 'cpp'
  | 'c'
  | 'cuda'
  | 'markdown'
  | 'json'
  | 'yaml'
  | 'toml'
  | 'sql'
  | 'css'
  | 'html'
  | 'shell'
  | 'plaintext';

export interface IdeWorkspaceSymbol {
  name: string;
  kind: string;
  relativePath: string;
  line: number;
  parent?: string | null;
}

export interface IdeOpenFileBuffer {
  relativePath: string;
  name: string;
  language: IdeLanguageId;
  content: string;
  savedContent: string;
  size: number;
  isBinary: boolean;
  truncated: boolean;
  symbols: IdeSymbolItem[];
  diagnostics: IdeDiagnostic[];
  cursorLine: number;
  cursorCol: number;
}

export interface IdeLspToolStatus {
  language: string;
  serverName: string;
  binaryPath?: string | null;
  available: boolean;
}

export interface IdeLspDetection {
  servers: IdeLspToolStatus[];
  ruffPath?: string | null;
}

export interface IdeDiagnostic {
  line: number;
  column: number;
  endLine: number;
  endColumn: number;
  severity: 'error' | 'warning' | 'info' | string;
  message: string;
  source: string;
  code?: string | null;
}

export interface IdeCompletionItem {
  label: string;
  kind: string;
  detail?: string | null;
  documentation?: string | null;
  insertText?: string | null;
  insertTextFormat?: number | null;
}

export interface IdeHoverResult {
  contents: string;
}

export interface IdeDefinitionLocation {
  relativePath: string;
  line: number;
  column: number;
}

export interface IdeTensorInspectItem {
  name: string;
  category: 'tensor' | 'array' | 'module' | 'dataframe' | 'value';
  typeName: string;
  shape?: string;
  dtype?: string;
  device?: string;
  requiresGrad?: boolean;
  min?: number | null;
  max?: number | null;
  mean?: number | null;
  std?: number | null;
  nanCount?: number;
  infCount?: number;
  zeroRatio?: number | null;
  gradNorm?: number | null;
  paramCount?: number;
  trainableParams?: number;
  preview?: string;
}

export interface IdeInteractiveRunEntry {
  id: string;
  runIndex: number;
  cellTitle: string;
  sourceFile: string;
  codePreview: string;
  ok: boolean;
  stdout: string;
  stderr: string;
  resultText: string;
  images: string[];
  error?: string | null;
  durationMs: number;
  timestamp: number;
}

export interface IdeGpuHostMetrics {
  cpuPercent: number;
  logicalCores: number;
  memoryTotalBytes: number;
  memoryUsedBytes: number;
  memoryPercent: number;
}

export interface IdeGpuDeviceMetrics {
  index: number;
  name: string;
  uuid: string;
  pciBusId: string;
  memoryTotalBytes: number;
  memoryUsedBytes: number;
  memoryFreeBytes: number;
  memoryPercent: number;
  gpuUtilPercent: number | null;
  memUtilPercent: number | null;
  temperatureC: number | null;
  fanSpeedPercent: number | null;
  powerDrawW: number | null;
  powerLimitW: number | null;
  pstate: string | null;
  graphicsClockMhz: number | null;
  memClockMhz: number | null;
  computeProcessCount: number;
  graphicsProcessCount: number;
}

export interface IdeGpuProcessItem {
  gpuIndex: number;
  pid: number;
  ppid: number;
  name: string;
  parentName: string | null;
  exePath: string | null;
  contextType: 'C' | 'G' | 'C+G' | string;
  gpuMemoryBytes: number | null;
  gpuSmPercent: number | null;
  gpuMemPercent: number | null;
  hostMemoryBytes: number;
  isSeamindTree: boolean;
}

export interface IdeGpuSnapshot {
  timestampMs: number;
  nvmlAvailable: boolean;
  nvmlError: string | null;
  driverVersion: string | null;
  cudaVersion: string | null;
  seamindPid: number;
  host: IdeGpuHostMetrics;
  devices: IdeGpuDeviceMetrics[];
  processes: IdeGpuProcessItem[];
}

export interface IdeGitHubAuthStatus {
  authenticated: boolean;
  source: 'pat' | 'gh_cli' | 'env' | 'none' | string;
  hasSavedPat: boolean;
  hasGhCli: boolean;
}

export interface IdeGitHubProfile {
  login: string;
  name: string | null;
  avatarUrl: string;
  bio: string | null;
  htmlUrl: string;
  company: string | null;
  location: string | null;
  followers: number;
  following: number;
  createdAt: string;
}

export interface IdeGitHubContributionDay {
  date: string;
  count: number;
  level: 0 | 1 | 2 | 3 | 4;
  weekday: number;
}

export interface IdeGitHubContributions {
  totalContributions: number;
  commitContributions: number;
  prContributions: number;
  issueContributions: number;
  reviewContributions: number;
  restrictedContributions: number;
  currentStreak: number;
  longestStreak: number;
  activeDays: number;
  maxDaily: number;
  busiestDate: string | null;
  availableYears: number[];
  selectedYear: number | null;
  weeks: IdeGitHubContributionDay[][];
}

export interface IdeGitHubLanguageStat {
  name: string;
  color: string;
  bytes: number;
  percent: number;
}

export interface IdeGitHubRepo {
  name: string;
  fullName: string;
  description: string | null;
  isPrivate: boolean;
  isFork: boolean;
  isArchived: boolean;
  htmlUrl: string;
  cloneUrl: string;
  sshUrl: string;
  defaultBranch: string;
  stars: number;
  forks: number;
  openIssues: number;
  openPrs: number;
  pushedAt: string | null;
  updatedAt: string | null;
  diskUsageKb: number;
  primaryLanguage: string | null;
  primaryLanguageColor: string | null;
}

export interface IdeGitHubOverview {
  authSource: string;
  fetchedAtMs: number;
  profile: IdeGitHubProfile;
  contributions: IdeGitHubContributions;
  totalRepoCount: number;
  publicRepoCount: number;
  privateRepoCount: number;
  totalStars: number;
  languages: IdeGitHubLanguageStat[];
  repos: IdeGitHubRepo[];
}

export interface IdeGitHubLocalRemote {
  owner: string;
  repo: string;
  fullName: string;
  remoteUrl: string;
  branch: string | null;
}

export interface IdeGitHubPublishResult {
  fullName: string;
  htmlUrl: string;
  cloneUrl: string;
  pushed: boolean;
  message: string;
}

export type IdeActivityPanel = 'explorer' | 'search' | 'git' | 'gpu';

export type IdeEditorMode = 'project' | 'notebook';
