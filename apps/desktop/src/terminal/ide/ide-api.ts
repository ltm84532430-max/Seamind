import { invoke } from '@tauri-apps/api/core';
import type {
  IdeCodeRunResult,
  IdeStaticCheckResult,
  IdeToolchainStatus,
} from './ide-testing-types';
import type {
  IdeCompletionItem,
  IdeDefinitionLocation,
  IdeDiagnostic,
  IdeDirEntry,
  IdeFileContent,
  IdeFileIndexResult,
  IdeGitActionResult,
  IdeGitBlameLine,
  IdeGitBranchItem,
  IdeGitCommitDetail,
  IdeGitGraphPage,
  IdeGitParsedDiff,
  IdeGitStashItem,
  IdeGitStatus,
  IdeGitUndoInfo,
  IdeGitWorktreeItem,
  IdeGitHubAuthStatus,
  IdeGitHubLocalRemote,
  IdeGitHubOverview,
  IdeGitHubPublishResult,
  IdeGpuSnapshot,
  IdeHoverResult,
  IdeLspDetection,
  IdeSearchResponse,
  IdeSymbolItem,
  IdeWorkspaceSymbol,
} from './ide-types';

export const ideApi = {
  listDir: (root: string, relativeDir?: string) =>
    invoke<IdeDirEntry[]>('ide_list_dir', {
      root,
      relativeDir: relativeDir || null,
    }),

  listAllFiles: (root: string, limit?: number) =>
    invoke<IdeFileIndexResult>('ide_list_all_files', {
      root,
      limit: limit ?? null,
    }),

  readFile: (root: string, relativePath: string) =>
    invoke<IdeFileContent>('ide_read_file', { root, relativePath }),

  writeFile: (root: string, relativePath: string, content: string) =>
    invoke<number>('ide_write_file', { root, relativePath, content }),

  createEntry: (
    root: string,
    relativePath: string,
    isDir: boolean,
    initialContent?: string,
  ) =>
    invoke<string>('ide_create_entry', {
      root,
      relativePath,
      isDir,
      initialContent: initialContent ?? null,
    }),

  renameEntry: (root: string, fromRelative: string, toRelative: string) =>
    invoke<string>('ide_rename_entry', { root, fromRelative, toRelative }),

  deleteEntry: (root: string, relativePath: string) =>
    invoke<void>('ide_delete_entry', { root, relativePath }),

  pruneExistingDirs: (paths: string[]) =>
    invoke<string[]>('ide_prune_existing_dirs', { paths }),

  watchWorkspace: (root: string) =>
    invoke<void>('ide_watch_workspace', { root }),

  unwatchWorkspace: () => invoke<void>('ide_unwatch_workspace'),

  searchWorkspace: (args: {
    root: string;
    query: string;
    caseSensitive?: boolean;
    useRegex?: boolean;
    includeFilter?: string;
    maxMatches?: number;
  }) =>
    invoke<IdeSearchResponse>('ide_search_workspace', {
      root: args.root,
      query: args.query,
      caseSensitive: args.caseSensitive ?? false,
      useRegex: args.useRegex ?? false,
      includeFilter: args.includeFilter ?? null,
      maxMatches: args.maxMatches ?? null,
    }),

  gitStatus: (root: string) => invoke<IdeGitStatus>('ide_git_status', { root }),

  gitDiff: (root: string, relativePath: string) =>
    invoke<string>('ide_git_diff', { root, relativePath }),

  gitDiffParsed: (root: string, relativePath: string, staged = false) =>
    invoke<IdeGitParsedDiff>('ide_git_diff_parsed', {
      root,
      relativePath,
      staged,
    }),

  gitStagePaths: (root: string, paths: string[]) =>
    invoke<void>('ide_git_stage_paths', { root, paths }),

  gitUnstagePaths: (root: string, paths: string[]) =>
    invoke<void>('ide_git_unstage_paths', { root, paths }),

  gitDiscardPaths: (root: string, paths: string[], untracked = false) =>
    invoke<void>('ide_git_discard_paths', { root, paths, untracked }),

  gitApplyPatch: (args: {
    root: string;
    patch: string;
    cached: boolean;
    reverse: boolean;
  }) => invoke<void>('ide_git_apply_patch', args),

  gitCommit: (root: string, message: string, amend = false) =>
    invoke<string>('ide_git_commit', { root, message, amend }),

  gitSync: (root: string, action: 'fetch' | 'pull' | 'push') =>
    invoke<string>('ide_git_sync', { root, action }),

  gitSessionUndoInfo: (root: string) =>
    invoke<IdeGitUndoInfo>('ide_git_session_undo_info', { root }),

  gitSessionUndo: (root: string, forcePushed = false) =>
    invoke<IdeGitActionResult>('ide_git_session_undo', { root, forcePushed }),

  gitResolveConflict: (args: {
    root: string;
    relativePath: string;
    resolvedContent: string;
    stageAfter: boolean;
  }) => invoke<void>('ide_git_resolve_conflict', args),

  gitGraph: (args: {
    root: string;
    limit?: number;
    skip?: number;
    branchFilter?: string | null;
    searchQuery?: string | null;
  }) =>
    invoke<IdeGitGraphPage>('ide_git_graph', {
      root: args.root,
      limit: args.limit ?? 100,
      skip: args.skip ?? 0,
      branchFilter: args.branchFilter ?? null,
      searchQuery: args.searchQuery ?? null,
    }),

  gitCommitDetail: (root: string, hash: string) =>
    invoke<IdeGitCommitDetail>('ide_git_commit_detail', { root, hash }),

  gitCommitFileDiff: (root: string, hash: string, relativePath: string) =>
    invoke<IdeGitParsedDiff>('ide_git_commit_file_diff', {
      root,
      hash,
      relativePath,
    }),

  gitBranches: (root: string) =>
    invoke<IdeGitBranchItem[]>('ide_git_branches', { root }),

  gitCheckout: (root: string, target: string) =>
    invoke<string>('ide_git_checkout', { root, target }),

  gitCreateBranch: (root: string, name: string, fromRef?: string | null) =>
    invoke<string>('ide_git_create_branch', {
      root,
      name,
      fromRef: fromRef ?? null,
    }),

  gitDeleteBranch: (root: string, name: string, force = false) =>
    invoke<string>('ide_git_delete_branch', { root, name, force }),

  gitMerge: (root: string, source: string) =>
    invoke<string>('ide_git_merge', { root, source }),

  gitCherryPick: (root: string, hash: string) =>
    invoke<string>('ide_git_cherry_pick', { root, hash }),

  gitRevert: (root: string, hash: string) =>
    invoke<string>('ide_git_revert', { root, hash }),

  gitReset: (root: string, hash: string, mode: 'soft' | 'mixed' | 'hard') =>
    invoke<string>('ide_git_reset', { root, hash, mode }),

  gitStashes: (root: string) =>
    invoke<IdeGitStashItem[]>('ide_git_stashes', { root }),

  gitStashPush: (root: string, message?: string, includeUntracked = true) =>
    invoke<string>('ide_git_stash_push', {
      root,
      message: message ?? null,
      includeUntracked,
    }),

  gitStashApply: (root: string, index: number, pop = false) =>
    invoke<string>('ide_git_stash_apply', { root, index, pop }),

  gitStashDrop: (root: string, index: number) =>
    invoke<string>('ide_git_stash_drop', { root, index }),

  gitBlame: (root: string, relativePath: string) =>
    invoke<IdeGitBlameLine[]>('ide_git_blame', { root, relativePath }),

  gitWorktrees: (root: string) =>
    invoke<IdeGitWorktreeItem[]>('ide_git_worktrees', { root }),

  extractSymbols: (relativePath: string, content: string) =>
    invoke<IdeSymbolItem[]>('ide_extract_symbols', { relativePath, content }),

  indexProjectSymbols: (root: string, limit?: number) =>
    invoke<IdeWorkspaceSymbol[]>('ide_index_project_symbols', {
      root,
      limit: limit ?? null,
    }),

  lspDetect: (root?: string | null) =>
    invoke<IdeLspDetection>('ide_lsp_detect', { root: root || null }),

  lspSyncDocument: (args: {
    root: string;
    relativePath: string;
    language: string;
    content: string;
  }) => invoke<string | null>('ide_lsp_sync_document', args),

  lspComplete: (args: {
    root: string;
    relativePath: string;
    language: string;
    line: number;
    character: number;
  }) => invoke<IdeCompletionItem[]>('ide_lsp_complete', args),

  lspHover: (args: {
    root: string;
    relativePath: string;
    language: string;
    line: number;
    character: number;
  }) => invoke<IdeHoverResult | null>('ide_lsp_hover', args),

  lspDefinition: (args: {
    root: string;
    relativePath: string;
    language: string;
    line: number;
    character: number;
  }) => invoke<IdeDefinitionLocation | null>('ide_lsp_definition', args),

  lspDiagnostics: (args: {
    root: string;
    relativePath: string;
    language: string;
    content: string;
  }) => invoke<IdeDiagnostic[]>('ide_lsp_diagnostics', args),

  formatDocument: (args: {
    root: string;
    relativePath: string;
    language: string;
    content: string;
  }) => invoke<string | null>('ide_format_document', args),

  testDetectToolchains: (root?: string | null) =>
    invoke<IdeToolchainStatus[]>('ide_test_detect_toolchains', {
      root: root || null,
    }),

  runStaticCheck: (args: {
    root: string;
    relativePath?: string | null;
    language: string;
    scope: 'file' | 'project';
  }) =>
    invoke<IdeStaticCheckResult>('ide_run_static_check', {
      root: args.root,
      relativePath: args.relativePath ?? null,
      language: args.language,
      scope: args.scope,
    }),

  runCodeOrTest: (args: {
    root: string;
    relativePath?: string | null;
    language: string;
    mode: 'run' | 'test';
    args?: string[];
    stdinText?: string | null;
  }) =>
    invoke<IdeCodeRunResult>('ide_run_code_or_test', {
      root: args.root,
      relativePath: args.relativePath ?? null,
      language: args.language,
      mode: args.mode,
      args: args.args ?? [],
      stdinText: args.stdinText ?? null,
    }),

  gpuSnapshot: () => invoke<IdeGpuSnapshot>('ide_gpu_snapshot'),

  gpuKillProcess: (pid: number) =>
    invoke<string>('ide_gpu_kill_process', { pid }),

  githubAuthStatus: () => invoke<IdeGitHubAuthStatus>('ide_github_auth_status'),

  githubSaveToken: (token: string) =>
    invoke<IdeGitHubAuthStatus>('ide_github_save_token', { token }),

  githubClearToken: () => invoke<IdeGitHubAuthStatus>('ide_github_clear_token'),

  githubOverview: (year?: number | null) =>
    invoke<IdeGitHubOverview>('ide_github_overview', { year: year ?? null }),

  githubLocalRemote: (root: string) =>
    invoke<IdeGitHubLocalRemote | null>('ide_github_local_remote', { root }),

  githubCloneRepo: (args: {
    cloneUrl: string;
    parentDir: string;
    folderName?: string | null;
  }) =>
    invoke<string>('ide_github_clone_repo', {
      cloneUrl: args.cloneUrl,
      parentDir: args.parentDir,
      folderName: args.folderName ?? null,
    }),

  githubPublishProject: (args: {
    root: string;
    repoName: string;
    description?: string | null;
    isPrivate: boolean;
  }) =>
    invoke<IdeGitHubPublishResult>('ide_github_publish_project', {
      root: args.root,
      repoName: args.repoName,
      description: args.description ?? null,
      isPrivate: args.isPrivate,
    }),

  githubOpenExternal: (url: string) =>
    invoke<void>('ide_github_open_external', { url }),
};
