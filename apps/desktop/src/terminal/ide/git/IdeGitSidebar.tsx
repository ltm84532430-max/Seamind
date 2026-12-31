import { memo, useMemo, useState } from 'react';
import {
  IdeChevronIcon,
  IdeFileIcon,
  IdeFolderIcon,
  IdeRefreshIcon,
} from '../IdeFileIcons';
import type {
  IdeGitBranchItem,
  IdeGitFileChange,
  IdeGitStashItem,
  IdeGitStatus,
  IdeGitUndoInfo,
  IdeGitWorktreeItem,
} from '../ide-types';
import {
  buildGitFileTree,
  groupBranchesByFolder,
  splitGitFilePath,
  type GitFileTreeNode,
} from './ide-git-model';

export interface IdeGitSidebarProps {
  projectRoot: string;
  gitStatus: IdeGitStatus | null;
  branches: IdeGitBranchItem[];
  stashes: IdeGitStashItem[];
  worktrees: IdeGitWorktreeItem[];
  undoInfo: IdeGitUndoInfo | null;
  busyAction: string | null;
  activeDiffPath: string | null;
  activeDiffStaged: boolean | null;
  graphActive: boolean;
  onRefreshAll: () => void;
  onOpenGraph: () => void;
  onOpenFile: (relativePath: string) => void;
  onOpenDiff: (relativePath: string, staged: boolean) => void;
  onOpenConflict: (relativePath: string) => void;
  onStagePaths: (paths: string[]) => Promise<void>;
  onUnstagePaths: (paths: string[]) => Promise<void>;
  onDiscardPaths: (paths: string[], untracked: boolean) => Promise<void>;
  onCommit: (
    message: string,
    amend: boolean,
    autoStageAll: boolean,
  ) => Promise<boolean>;
  onSync: (action: 'fetch' | 'pull' | 'push') => Promise<void>;
  onSessionUndo: (forcePushed: boolean) => Promise<void>;
  onCheckoutBranch: (target: string) => Promise<void>;
  onCreateBranch: (name: string) => Promise<boolean>;
  onDeleteBranch: (name: string, force: boolean) => Promise<void>;
  onMergeBranch: (source: string) => Promise<void>;
  onStashPush: (message: string) => Promise<boolean>;
  onStashApply: (index: number, pop: boolean) => Promise<void>;
  onStashDrop: (index: number) => Promise<void>;
  onSwitchWorktree: (worktreePath: string) => void;
}

type ConfirmPrompt =
  | {
      kind: 'discard-files';
      paths: string[];
      untracked: boolean;
      label: string;
    }
  | { kind: 'undo-pushed' }
  | { kind: 'delete-branch'; name: string };

export const IdeGitSidebar = memo(function IdeGitSidebar({
  projectRoot,
  gitStatus,
  branches,
  stashes,
  worktrees,
  undoInfo,
  busyAction,
  activeDiffPath,
  activeDiffStaged,
  graphActive,
  onRefreshAll,
  onOpenGraph,
  onOpenFile,
  onOpenDiff,
  onOpenConflict,
  onStagePaths,
  onUnstagePaths,
  onDiscardPaths,
  onCommit,
  onSync,
  onSessionUndo,
  onCheckoutBranch,
  onCreateBranch,
  onDeleteBranch,
  onMergeBranch,
  onStashPush,
  onStashApply,
  onStashDrop,
  onSwitchWorktree,
}: IdeGitSidebarProps) {
  const [viewMode, setViewMode] = useState<'tree' | 'flat'>('tree');
  const [commitMsg, setCommitMsg] = useState('');
  const [amendMode, setAmendMode] = useState(false);

  // Collapsible working-tree sections
  const [conflictsOpen, setConflictsOpen] = useState(true);
  const [stagedOpen, setStagedOpen] = useState(true);
  const [unstagedOpen, setUnstagedOpen] = useState(true);
  const [collapsedDirs, setCollapsedDirs] = useState<Record<string, boolean>>(
    {},
  );

  // Bottom accordions
  const [branchesOpen, setBranchesOpen] = useState(false);
  const [branchTab, setBranchTab] = useState<'local' | 'remote'>('local');
  const [collapsedBranchFolders, setCollapsedBranchFolders] = useState<
    Record<string, boolean>
  >({});
  const [creatingBranch, setCreatingBranch] = useState(false);
  const [newBranchName, setNewBranchName] = useState('');

  const [stashesOpen, setStashesOpen] = useState(false);
  const [creatingStash, setCreatingStash] = useState(false);
  const [newStashMsg, setNewStashMsg] = useState('');

  const [worktreesOpen, setWorktreesOpen] = useState(false);
  const [confirmPrompt, setConfirmPrompt] = useState<ConfirmPrompt | null>(
    null,
  );

  const stagedFiles = gitStatus?.staged ?? [];
  const unstagedFiles = gitStatus?.unstaged ?? [];
  const conflictFiles = gitStatus?.conflicts ?? [];

  const stagedTree = useMemo(
    () => buildGitFileTree(stagedFiles),
    [stagedFiles],
  );
  const unstagedTree = useMemo(
    () => buildGitFileTree(unstagedFiles),
    [unstagedFiles],
  );

  const localBranches = useMemo(
    () => branches.filter((b) => !b.isRemote),
    [branches],
  );
  const remoteBranches = useMemo(
    () => branches.filter((b) => b.isRemote),
    [branches],
  );
  const groupedBranches = useMemo(
    () =>
      groupBranchesByFolder(
        branchTab === 'local' ? localBranches : remoteBranches,
      ),
    [branchTab, localBranches, remoteBranches],
  );

  const isBusy = busyAction !== null;

  const handleSubmitCommit = async () => {
    const trimmed = commitMsg.trim();
    if (!trimmed && !amendMode) return;
    if (conflictFiles.length > 0) return;
    const autoStageAll =
      stagedFiles.length === 0 && unstagedFiles.length > 0 && !amendMode;
    const ok = await onCommit(trimmed, amendMode, autoStageAll);
    if (ok) {
      setCommitMsg('');
      setAmendMode(false);
    }
  };

  const handleConfirmExecute = async () => {
    if (!confirmPrompt) return;
    const current = confirmPrompt;
    setConfirmPrompt(null);
    if (current.kind === 'discard-files') {
      await onDiscardPaths(current.paths, current.untracked);
    } else if (current.kind === 'undo-pushed') {
      await onSessionUndo(true);
    } else if (current.kind === 'delete-branch') {
      await onDeleteBranch(current.name, false);
    }
  };

  const toggleDir = (key: string) => {
    setCollapsedDirs((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const renderFlatFileRow = (file: IdeGitFileChange, staged: boolean) => {
    const { fileName, parentDir } = splitGitFilePath(file.relativePath);
    const isActive =
      activeDiffPath === file.relativePath && activeDiffStaged === staged;
    const isUntracked = file.status === 'U' || file.status === '?';

    return (
      <div
        key={`${staged ? 's' : 'u'}:${file.relativePath}`}
        className={`igit-file-row${isActive ? ' is-active' : ''}`}
        title={
          file.oldPath
            ? `${file.oldPath} → ${file.relativePath}`
            : file.relativePath
        }
        onClick={() => onOpenDiff(file.relativePath, staged)}
      >
        <IdeFileIcon path={file.relativePath} />
        <div className="igit-file-labels">
          <span className="igit-file-name">{fileName}</span>
          {parentDir && <span className="igit-file-dir">{parentDir}</span>}
        </div>
        <span className="igit-row-actions" onClick={(e) => e.stopPropagation()}>
          <button
            type="button"
            className="igit-mini-btn"
            title="在编辑器打开源码"
            onClick={() => onOpenFile(file.relativePath)}
          >
            ↗
          </button>
          {!staged && (
            <button
              type="button"
              className="igit-mini-btn is-danger"
              title="丢弃此文件更改"
              disabled={isBusy}
              onClick={() =>
                setConfirmPrompt({
                  kind: 'discard-files',
                  paths: [file.relativePath],
                  untracked: isUntracked,
                  label: fileName,
                })
              }
            >
              ↺
            </button>
          )}
          <button
            type="button"
            className="igit-mini-btn"
            title={staged ? '取消暂存' : '暂存更改'}
            disabled={isBusy}
            onClick={() =>
              staged
                ? void onUnstagePaths([file.relativePath])
                : void onStagePaths([file.relativePath])
            }
          >
            {staged ? '−' : '+'}
          </button>
        </span>
        <span className={`ide-git-badge is-${file.status}`}>{file.status}</span>
      </div>
    );
  };

  const renderTreeNodes = (
    nodes: GitFileTreeNode[],
    staged: boolean,
    depth: number,
  ) =>
    nodes.map((node) => {
      if (node.isDir) {
        const dirKey = `${staged ? 's' : 'u'}:${node.id}`;
        const isOpen = !collapsedDirs[dirKey];
        const shortName = node.name.split('/').pop() ?? node.name;
        return (
          <div key={dirKey}>
            <div
              className="igit-tree-dir-row"
              style={{ paddingLeft: 8 + depth * 13 }}
              title={node.name}
              onClick={() => toggleDir(dirKey)}
            >
              <IdeChevronIcon open={isOpen} />
              <IdeFolderIcon name={shortName} open={isOpen} />
              <span className="igit-tree-dir-name">{node.name}</span>
              <span className="igit-tree-dir-count">
                {node.allPaths.length}
              </span>
              <span
                className="igit-row-actions"
                onClick={(e) => e.stopPropagation()}
              >
                <button
                  type="button"
                  className="igit-mini-btn"
                  title={
                    staged
                      ? `取消暂存此目录下 ${node.allPaths.length} 个文件`
                      : `暂存此目录下 ${node.allPaths.length} 个文件`
                  }
                  disabled={isBusy}
                  onClick={() =>
                    staged
                      ? void onUnstagePaths(node.allPaths)
                      : void onStagePaths(node.allPaths)
                  }
                >
                  {staged ? '−' : '+'}
                </button>
              </span>
            </div>
            {isOpen && renderTreeNodes(node.children, staged, depth + 1)}
          </div>
        );
      }

      const file = node.file!;
      const isActive =
        activeDiffPath === file.relativePath && activeDiffStaged === staged;
      const isUntracked = file.status === 'U' || file.status === '?';

      return (
        <div
          key={node.id}
          className={`igit-file-row${isActive ? ' is-active' : ''}`}
          style={{ paddingLeft: 16 + depth * 13 }}
          title={
            file.oldPath
              ? `${file.oldPath} → ${file.relativePath}`
              : file.relativePath
          }
          onClick={() => onOpenDiff(file.relativePath, staged)}
        >
          <IdeFileIcon path={file.relativePath} />
          <span className="igit-file-name">{node.name}</span>
          <span
            className="igit-row-actions"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              className="igit-mini-btn"
              title="在编辑器打开源码"
              onClick={() => onOpenFile(file.relativePath)}
            >
              ↗
            </button>
            {!staged && (
              <button
                type="button"
                className="igit-mini-btn is-danger"
                title="丢弃此文件更改"
                disabled={isBusy}
                onClick={() =>
                  setConfirmPrompt({
                    kind: 'discard-files',
                    paths: [file.relativePath],
                    untracked: isUntracked,
                    label: node.name,
                  })
                }
              >
                ↺
              </button>
            )}
            <button
              type="button"
              className="igit-mini-btn"
              title={staged ? '取消暂存' : '暂存更改'}
              disabled={isBusy}
              onClick={() =>
                staged
                  ? void onUnstagePaths([file.relativePath])
                  : void onStagePaths([file.relativePath])
              }
            >
              {staged ? '−' : '+'}
            </button>
          </span>
          <span className={`ide-git-badge is-${file.status}`}>
            {file.status}
          </span>
        </div>
      );
    });

  const renderBranchItem = (b: IdeGitBranchItem, indent = 0) => {
    const displayName =
      indent > 0 ? b.name.slice(b.name.indexOf('/') + 1) : b.name;
    return (
      <div
        key={`${b.isRemote ? 'r' : 'l'}:${b.name}`}
        className={`igit-branch-row${b.isCurrent ? ' is-current' : ''}`}
        style={{ paddingLeft: 10 + indent * 14 }}
        title={`${b.name} (${b.shortHash}) ${b.subject}`}
        onClick={() => {
          if (!b.isCurrent && !isBusy) {
            void onCheckoutBranch(b.name);
          }
        }}
      >
        <span className="igit-branch-dot" aria-hidden="true">
          {b.isCurrent ? '●' : '○'}
        </span>
        <span className="igit-branch-name">{displayName}</span>
        <span className="igit-branch-hash">{b.shortHash}</span>
        {!b.isCurrent && (
          <span
            className="igit-row-actions"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              className="igit-mini-btn"
              title={`将 ${b.name} 合并到当前分支`}
              disabled={isBusy}
              onClick={() => void onMergeBranch(b.name)}
            >
              ⤨
            </button>
            {!b.isRemote && (
              <button
                type="button"
                className="igit-mini-btn is-danger"
                title={`删除分支 ${b.name}`}
                disabled={isBusy}
                onClick={() =>
                  setConfirmPrompt({ kind: 'delete-branch', name: b.name })
                }
              >
                ×
              </button>
            )}
          </span>
        )}
      </div>
    );
  };

  if (!projectRoot || !gitStatus?.isRepo) {
    return (
      <div className="ide-panel igit-sidebar">
        <div className="ide-panel-head">
          <span className="ide-panel-title">源代码管理</span>
          <div className="ide-panel-actions">
            <button
              type="button"
              className="ide-icon-action"
              title="刷新"
              onClick={onRefreshAll}
            >
              <IdeRefreshIcon />
            </button>
          </div>
        </div>
        <div className="ide-panel-empty">
          <p>{projectRoot ? '当前目录不是 Git 仓库' : '尚未打开工程目录'}</p>
        </div>
      </div>
    );
  }

  const commitCount =
    stagedFiles.length > 0 ? stagedFiles.length : unstagedFiles.length;
  const commitBtnText = amendMode
    ? '修正上次提交 (Amend)'
    : stagedFiles.length > 0
      ? `提交 (${stagedFiles.length})`
      : unstagedFiles.length > 0
        ? `全部暂存并提交 (${unstagedFiles.length})`
        : '提交';

  return (
    <div className="ide-panel igit-sidebar">
      {/* Header */}
      <div className="ide-panel-head">
        <span className="ide-panel-title">源代码管理</span>
        <div className="ide-panel-actions">
          <button
            type="button"
            className={`igit-head-pill${graphActive ? ' is-active' : ''}`}
            title="在编辑器主区打开 Git 提交历史图与审查面板"
            onClick={onOpenGraph}
          >
            提交图
          </button>
          <button
            type="button"
            className="ide-icon-action"
            title={
              viewMode === 'tree'
                ? '切换为紧凑列表视图'
                : '切换为树形文件夹视图'
            }
            onClick={() => setViewMode((m) => (m === 'tree' ? 'flat' : 'tree'))}
          >
            {viewMode === 'tree' ? '☰' : '⊞'}
          </button>
          <button
            type="button"
            className="ide-icon-action"
            title="刷新 Git 状态、分支与储藏"
            disabled={isBusy}
            onClick={onRefreshAll}
          >
            <IdeRefreshIcon />
          </button>
        </div>
      </div>

      {/* Branch & Remote Sync Bar */}
      <div className="igit-sync-bar">
        <button
          type="button"
          className="igit-branch-pill"
          title={
            gitStatus.upstream
              ? `当前分支 ${gitStatus.branch} → ${gitStatus.upstream}`
              : `当前分支 ${gitStatus.branch}（未绑定上游）`
          }
          onClick={onOpenGraph}
        >
          <span className="igit-branch-glyph">⎇</span>
          <span className="igit-branch-label">{gitStatus.branch}</span>
          {(gitStatus.behind > 0 || gitStatus.ahead > 0) && (
            <span className="igit-sync-counters">
              {gitStatus.behind > 0 ? `↓${gitStatus.behind}` : ''}
              {gitStatus.ahead > 0 ? ` ↑${gitStatus.ahead}` : ''}
            </span>
          )}
        </button>

        <div className="igit-sync-actions">
          <button
            type="button"
            className="igit-sync-btn"
            title="Fetch 远程更新"
            disabled={isBusy}
            onClick={() => void onSync('fetch')}
          >
            Fetch
          </button>
          <button
            type="button"
            className={`igit-sync-btn${gitStatus.behind > 0 ? ' is-attention' : ''}`}
            title="Pull 拉取合并"
            disabled={isBusy}
            onClick={() => void onSync('pull')}
          >
            ↓
          </button>
          <button
            type="button"
            className={`igit-sync-btn${gitStatus.ahead > 0 ? ' is-attention' : ''}`}
            title="Push 推送至远程"
            disabled={isBusy}
            onClick={() => void onSync('push')}
          >
            ↑
          </button>
          {undoInfo?.canUndo && (
            <button
              type="button"
              className="igit-sync-btn is-undo"
              title={`会话安全撤销：${undoInfo.label ?? '回退上次 Git 操作'}`}
              disabled={isBusy}
              onClick={() => {
                if (undoInfo.isPushed) {
                  setConfirmPrompt({ kind: 'undo-pushed' });
                } else {
                  void onSessionUndo(false);
                }
              }}
            >
              ↶
            </button>
          )}
        </div>
      </div>

      {/* Inline Safety Confirmation Banner */}
      {confirmPrompt && (
        <div className="igit-confirm-banner" role="alert">
          <div className="igit-confirm-text">
            {confirmPrompt.kind === 'discard-files' &&
              `确认丢弃「${confirmPrompt.label}」的本地修改？此操作不可恢复。`}
            {confirmPrompt.kind === 'undo-pushed' &&
              '当前提交已推送至远程分支，撤销会改写本地历史（下次需强推），确认继续？'}
            {confirmPrompt.kind === 'delete-branch' &&
              `确认删除本地分支「${confirmPrompt.name}」？`}
          </div>
          <div className="igit-confirm-actions">
            <button
              type="button"
              className="igit-confirm-btn is-danger"
              onClick={() => void handleConfirmExecute()}
            >
              确认
            </button>
            <button
              type="button"
              className="igit-confirm-btn"
              onClick={() => setConfirmPrompt(null)}
            >
              取消
            </button>
          </div>
        </div>
      )}

      {/* Commit Composer */}
      <div className="igit-commit-box">
        <textarea
          className="igit-commit-input"
          rows={2}
          placeholder={
            amendMode
              ? '留空则保留原提交说明，输入新文本可改写…'
              : '提交说明 (Ctrl+Enter 提交)…'
          }
          value={commitMsg}
          onChange={(e) => setCommitMsg(e.target.value)}
          onKeyDown={(e) => {
            if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
              e.preventDefault();
              void handleSubmitCommit();
            }
          }}
        />
        <div className="igit-commit-footer">
          <button
            type="button"
            className={`igit-amend-toggle${amendMode ? ' is-active' : ''}`}
            title="修改最近一次本地提交 (git commit --amend)"
            onClick={() => setAmendMode((v) => !v)}
          >
            Amend
          </button>
          <button
            type="button"
            className="igit-commit-btn"
            disabled={
              isBusy ||
              conflictFiles.length > 0 ||
              (!amendMode && (!commitMsg.trim() || commitCount === 0))
            }
            onClick={() => void handleSubmitCommit()}
          >
            {busyAction === 'commit' ? '提交中…' : commitBtnText}
          </button>
        </div>
      </div>

      {/* Working Tree Scrollable Area */}
      <div className="ide-panel-scroll igit-changes-scroll">
        {/* 1. Merge Conflicts */}
        {conflictFiles.length > 0 && (
          <div className="igit-section is-conflict">
            <div className="igit-section-head">
              <button
                type="button"
                className="igit-section-toggle"
                onClick={() => setConflictsOpen((v) => !v)}
              >
                <IdeChevronIcon open={conflictsOpen} />
                <span>合并冲突</span>
                <em className="igit-section-count is-conflict">
                  {conflictFiles.length}
                </em>
              </button>
            </div>
            {conflictsOpen &&
              conflictFiles.map((file) => {
                const { fileName, parentDir } = splitGitFilePath(
                  file.relativePath,
                );
                return (
                  <div
                    key={`c:${file.relativePath}`}
                    className="igit-file-row is-conflict"
                    title={`点击打开并排冲突解决器：${file.relativePath}`}
                    onClick={() => onOpenConflict(file.relativePath)}
                  >
                    <IdeFileIcon path={file.relativePath} />
                    <div className="igit-file-labels">
                      <span className="igit-file-name">{fileName}</span>
                      {parentDir && (
                        <span className="igit-file-dir">{parentDir}</span>
                      )}
                    </div>
                    <span className="igit-conflict-pill">解决</span>
                  </div>
                );
              })}
          </div>
        )}

        {/* 2. Staged Changes */}
        {stagedFiles.length > 0 && (
          <div className="igit-section">
            <div className="igit-section-head">
              <button
                type="button"
                className="igit-section-toggle"
                onClick={() => setStagedOpen((v) => !v)}
              >
                <IdeChevronIcon open={stagedOpen} />
                <span>暂存的更改</span>
                <em className="igit-section-count is-staged">
                  {stagedFiles.length}
                </em>
              </button>
              <div className="igit-section-actions">
                <button
                  type="button"
                  className="igit-mini-btn"
                  title="取消暂存全部更改"
                  disabled={isBusy}
                  onClick={() =>
                    void onUnstagePaths(stagedFiles.map((f) => f.relativePath))
                  }
                >
                  −
                </button>
              </div>
            </div>
            {stagedOpen &&
              (viewMode === 'tree'
                ? renderTreeNodes(stagedTree, true, 0)
                : stagedFiles.map((f) => renderFlatFileRow(f, true)))}
          </div>
        )}

        {/* 3. Unstaged Changes */}
        <div className="igit-section">
          <div className="igit-section-head">
            <button
              type="button"
              className="igit-section-toggle"
              onClick={() => setUnstagedOpen((v) => !v)}
            >
              <IdeChevronIcon open={unstagedOpen} />
              <span>更改</span>
              <em className="igit-section-count">{unstagedFiles.length}</em>
            </button>
            {unstagedFiles.length > 0 && (
              <div className="igit-section-actions">
                <button
                  type="button"
                  className="igit-mini-btn is-danger"
                  title="丢弃全部未跟踪以外的已修改文件"
                  disabled={isBusy}
                  onClick={() => {
                    const tracked = unstagedFiles
                      .filter((f) => f.status !== 'U' && f.status !== '?')
                      .map((f) => f.relativePath);
                    if (tracked.length > 0) {
                      setConfirmPrompt({
                        kind: 'discard-files',
                        paths: tracked,
                        untracked: false,
                        label: `${tracked.length} 个已修改文件`,
                      });
                    }
                  }}
                >
                  ↺
                </button>
                <button
                  type="button"
                  className="igit-mini-btn"
                  title="暂存全部更改"
                  disabled={isBusy}
                  onClick={() =>
                    void onStagePaths(unstagedFiles.map((f) => f.relativePath))
                  }
                >
                  +
                </button>
              </div>
            )}
          </div>
          {unstagedOpen &&
            (unstagedFiles.length === 0 ? (
              <div className="igit-section-empty">
                {stagedFiles.length > 0
                  ? '剩余改动已全部暂存'
                  : '工作区干净，暂无未提交改动'}
              </div>
            ) : viewMode === 'tree' ? (
              renderTreeNodes(unstagedTree, false, 0)
            ) : (
              unstagedFiles.map((f) => renderFlatFileRow(f, false))
            ))}
        </div>
      </div>

      {/* Bottom Accordion 1: Branches */}
      <div className="ide-explorer-accordion">
        <div className="igit-acc-bar">
          <button
            type="button"
            className="ide-accordion-header"
            onClick={() => setBranchesOpen((v) => !v)}
          >
            <IdeChevronIcon open={branchesOpen} />
            <span>分支</span>
            <em className="ide-accordion-count">{localBranches.length}</em>
          </button>
          <button
            type="button"
            className="igit-mini-btn igit-acc-add"
            title="从当前 HEAD 创建新分支"
            onClick={() => {
              setBranchesOpen(true);
              setCreatingBranch((v) => !v);
            }}
          >
            +
          </button>
        </div>
        {branchesOpen && (
          <div className="ide-accordion-body igit-acc-body">
            {creatingBranch && (
              <form
                className="igit-inline-create"
                onSubmit={async (e) => {
                  e.preventDefault();
                  const clean = newBranchName.trim();
                  if (!clean) return;
                  const ok = await onCreateBranch(clean);
                  if (ok) {
                    setNewBranchName('');
                    setCreatingBranch(false);
                  }
                }}
              >
                <input
                  type="text"
                  className="ide-inline-input"
                  placeholder="新分支名（如 feature/ui）"
                  value={newBranchName}
                  autoFocus
                  onChange={(e) => setNewBranchName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') setCreatingBranch(false);
                  }}
                />
              </form>
            )}
            <div className="igit-subtabs">
              <button
                type="button"
                className={`igit-subtab${branchTab === 'local' ? ' is-active' : ''}`}
                onClick={() => setBranchTab('local')}
              >
                本地 ({localBranches.length})
              </button>
              <button
                type="button"
                className={`igit-subtab${branchTab === 'remote' ? ' is-active' : ''}`}
                onClick={() => setBranchTab('remote')}
              >
                远程 ({remoteBranches.length})
              </button>
            </div>
            {groupedBranches.topLevel.map((b) => renderBranchItem(b, 0))}
            {groupedBranches.folders.map((grp) => {
              const fKey = `${branchTab}:${grp.folder}`;
              const open = !collapsedBranchFolders[fKey];
              return (
                <div key={fKey}>
                  <button
                    type="button"
                    className="igit-branch-folder"
                    onClick={() =>
                      setCollapsedBranchFolders((prev) => ({
                        ...prev,
                        [fKey]: !prev[fKey],
                      }))
                    }
                  >
                    <IdeChevronIcon open={open} />
                    <span>{grp.folder}/</span>
                    <em>{grp.branches.length}</em>
                  </button>
                  {open && grp.branches.map((b) => renderBranchItem(b, 1))}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Bottom Accordion 2: Stashes */}
      <div className="ide-explorer-accordion">
        <div className="igit-acc-bar">
          <button
            type="button"
            className="ide-accordion-header"
            onClick={() => setStashesOpen((v) => !v)}
          >
            <IdeChevronIcon open={stashesOpen} />
            <span>储藏</span>
            <em className="ide-accordion-count">{stashes.length}</em>
          </button>
          <button
            type="button"
            className="igit-mini-btn igit-acc-add"
            title="储藏当前工作区改动 (git stash push -u)"
            onClick={() => {
              setStashesOpen(true);
              setCreatingStash((v) => !v);
            }}
          >
            +
          </button>
        </div>
        {stashesOpen && (
          <div className="ide-accordion-body igit-acc-body">
            {creatingStash && (
              <form
                className="igit-inline-create"
                onSubmit={async (e) => {
                  e.preventDefault();
                  const ok = await onStashPush(newStashMsg.trim());
                  if (ok) {
                    setNewStashMsg('');
                    setCreatingStash(false);
                  }
                }}
              >
                <input
                  type="text"
                  className="ide-inline-input"
                  placeholder="储藏说明（可留空，回车保存）…"
                  value={newStashMsg}
                  autoFocus
                  onChange={(e) => setNewStashMsg(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') setCreatingStash(false);
                  }}
                />
              </form>
            )}
            {stashes.length === 0 ? (
              <div className="ide-accordion-empty">暂无储藏记录</div>
            ) : (
              stashes.map((s) => (
                <div
                  key={s.refName}
                  className="igit-stash-row"
                  title={s.message}
                >
                  <div className="igit-stash-main">
                    <span className="igit-stash-msg">{s.message}</span>
                    <span className="igit-stash-meta">
                      {s.refName} · {s.relativeDate}
                    </span>
                  </div>
                  <div className="igit-row-actions is-visible">
                    <button
                      type="button"
                      className="igit-mini-btn"
                      title="应用并保留 (Apply)"
                      disabled={isBusy}
                      onClick={() => void onStashApply(s.index, false)}
                    >
                      ↳
                    </button>
                    <button
                      type="button"
                      className="igit-mini-btn"
                      title="弹出并删除 (Pop)"
                      disabled={isBusy}
                      onClick={() => void onStashApply(s.index, true)}
                    >
                      ⤴
                    </button>
                    <button
                      type="button"
                      className="igit-mini-btn is-danger"
                      title="丢弃此储藏 (Drop)"
                      disabled={isBusy}
                      onClick={() => void onStashDrop(s.index)}
                    >
                      ×
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        )}
      </div>

      {/* Bottom Accordion 3: Worktrees (shown when repo has worktrees) */}
      {worktrees.length > 0 && (
        <div className="ide-explorer-accordion">
          <button
            type="button"
            className="ide-accordion-header"
            onClick={() => setWorktreesOpen((v) => !v)}
          >
            <IdeChevronIcon open={worktreesOpen} />
            <span>工作树</span>
            <em className="ide-accordion-count">{worktrees.length}</em>
          </button>
          {worktreesOpen && (
            <div className="ide-accordion-body igit-acc-body">
              {worktrees.map((wt) => {
                const normRoot = projectRoot.replace(/\\/g, '/').toLowerCase();
                const normWt = wt.path.replace(/\\/g, '/').toLowerCase();
                const isCurrent = normRoot === normWt;
                return (
                  <button
                    key={wt.path}
                    type="button"
                    className={`igit-worktree-row${isCurrent ? ' is-current' : ''}`}
                    title={wt.path}
                    onClick={() => {
                      if (!isCurrent) onSwitchWorktree(wt.path);
                    }}
                  >
                    <span className="igit-branch-dot">
                      {isCurrent ? '●' : '○'}
                    </span>
                    <span className="igit-branch-name">{wt.branch}</span>
                    <span className="igit-branch-hash">{wt.head}</span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
});
