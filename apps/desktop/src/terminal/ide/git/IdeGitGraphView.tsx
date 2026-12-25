import { useMemo, useState } from 'react';
import { IdeFileIcon, IdeRefreshIcon } from '../IdeFileIcons';
import type {
  IdeGitBranchItem,
  IdeGitCommitDetail,
  IdeGitCommitItem,
  IdeGitStatus,
} from '../ide-types';
import { layoutCommitGraphLanes, splitGitFilePath } from './ide-git-model';

const LANE_COLORS = [
  '#0ea5e9',
  '#10b981',
  '#f59e0b',
  '#a855f7',
  '#f43f5e',
  '#14b8a6',
  '#6366f1',
];

const ROW_HEIGHT = 30;
const LANE_STEP = 14;
const LANE_PAD_X = 12;

export interface IdeGitGraphViewProps {
  gitStatus: IdeGitStatus | null;
  commits: IdeGitCommitItem[];
  hasMore: boolean;
  loading: boolean;
  branches: IdeGitBranchItem[];
  branchFilter: string;
  searchQuery: string;
  selectedHash: string | null;
  commitDetail: IdeGitCommitDetail | null;
  detailLoading: boolean;
  busyAction: string | null;
  onBranchFilterChange: (next: string) => void;
  onSearchQueryChange: (next: string) => void;
  onRunSearch: () => void;
  onRefresh: () => void;
  onLoadMore: () => void;
  onSelectCommit: (hash: string) => void;
  onOpenWorkingDiff: (relativePath: string, staged: boolean) => void;
  onOpenConflict: (relativePath: string) => void;
  onOpenCommitFileDiff: (
    hash: string,
    relativePath: string,
    subject: string,
  ) => void;
  onCheckout: (target: string) => Promise<void>;
  onCreateBranchFromCommit: (name: string, fromRef: string) => Promise<boolean>;
  onCherryPick: (hash: string) => Promise<void>;
  onRevert: (hash: string) => Promise<void>;
  onReset: (hash: string, mode: 'soft' | 'mixed' | 'hard') => Promise<void>;
  onClose: () => void;
}

export function IdeGitGraphView({
  gitStatus,
  commits,
  hasMore,
  loading,
  branches,
  branchFilter,
  searchQuery,
  selectedHash,
  commitDetail,
  detailLoading,
  busyAction,
  onBranchFilterChange,
  onSearchQueryChange,
  onRunSearch,
  onRefresh,
  onLoadMore,
  onSelectCommit,
  onOpenWorkingDiff,
  onOpenConflict,
  onOpenCommitFileDiff,
  onCheckout,
  onCreateBranchFromCommit,
  onCherryPick,
  onRevert,
  onReset,
  onClose,
}: IdeGitGraphViewProps) {
  const [selectedWip, setSelectedWip] = useState(false);
  const [branchFromHash, setBranchFromHash] = useState<string | null>(null);
  const [newBranchDraft, setNewBranchDraft] = useState('');
  const [confirmHardResetHash, setConfirmHardResetHash] = useState<
    string | null
  >(null);

  const localBranches = useMemo(
    () => branches.filter((b) => !b.isRemote),
    [branches],
  );

  const graphLayout = useMemo(() => layoutCommitGraphLanes(commits), [commits]);

  const svgWidth = Math.max(
    42,
    LANE_PAD_X * 2 + Math.max(1, graphLayout.columns) * LANE_STEP,
  );

  const wipCount =
    (gitStatus?.staged.length ?? 0) +
    (gitStatus?.unstaged.length ?? 0) +
    (gitStatus?.conflicts.length ?? 0);
  const isBusy = busyAction !== null;

  const laneColor = (idx: number) =>
    LANE_COLORS[Math.abs(idx) % LANE_COLORS.length];

  return (
    <section className="igit-graph-root" aria-label="Git 提交历史图工作台">
      {/* Top Toolbar */}
      <header className="igit-graph-toolbar">
        <div className="igit-graph-title-group">
          <span className="igit-graph-kicker">GIT GRAPH</span>
          <strong>{gitStatus?.branch ?? '提交历史'}</strong>
          <span className="igit-graph-count">{commits.length} 条提交</span>
        </div>

        <div className="igit-graph-filters">
          <select
            className="igit-graph-select"
            aria-label="按分支筛选"
            value={branchFilter}
            onChange={(e) => onBranchFilterChange(e.target.value)}
          >
            <option value="">全部分支 (--all)</option>
            {localBranches.map((b) => (
              <option key={b.name} value={b.name}>
                {b.isCurrent ? `★ ${b.name}` : b.name}
              </option>
            ))}
          </select>

          <form
            className="igit-graph-search-form"
            onSubmit={(e) => {
              e.preventDefault();
              onRunSearch();
            }}
          >
            <input
              type="text"
              className="igit-graph-search"
              placeholder="搜索提交信息或作者…"
              value={searchQuery}
              onChange={(e) => onSearchQueryChange(e.target.value)}
            />
            <button type="submit" className="ide-btn">
              筛选
            </button>
          </form>

          <button
            type="button"
            className="ide-btn"
            title="刷新提交历史"
            disabled={loading}
            onClick={onRefresh}
          >
            <IdeRefreshIcon />
          </button>
          <button type="button" className="ide-btn" onClick={onClose}>
            返回代码
          </button>
        </div>
      </header>

      {/* Main Split: Left Commit Graph Table + Right Commit Inspector */}
      <div className="igit-graph-body">
        <div className="igit-graph-table-wrap">
          {/* WIP Virtual Node when working tree has uncommitted changes */}
          {wipCount > 0 && gitStatus && (
            <div
              className={`igit-graph-row is-wip${selectedWip ? ' is-selected' : ''}`}
              onClick={() => setSelectedWip(true)}
            >
              <div
                className="igit-graph-lanes"
                style={{ width: svgWidth, minWidth: svgWidth }}
              >
                <svg width={svgWidth} height={ROW_HEIGHT}>
                  <line
                    x1={LANE_PAD_X}
                    y1={ROW_HEIGHT / 2 + 5}
                    x2={LANE_PAD_X}
                    y2={ROW_HEIGHT}
                    stroke={laneColor(0)}
                    strokeWidth="1.8"
                    strokeDasharray="3 2"
                  />
                  <circle
                    cx={LANE_PAD_X}
                    cy={ROW_HEIGHT / 2}
                    r="4.5"
                    fill="var(--ui-surface-canvas)"
                    stroke={laneColor(0)}
                    strokeWidth="2"
                  />
                </svg>
              </div>
              <div className="igit-graph-subject">
                <span className="igit-ref-badge is-wip">WIP</span>
                <span className="igit-commit-msg">
                  当前工作区未提交更改（{gitStatus.staged.length} 已暂存 ·{' '}
                  {gitStatus.unstaged.length} 未暂存
                  {gitStatus.conflicts.length > 0
                    ? ` · ${gitStatus.conflicts.length} 冲突`
                    : ''}
                  ）
                </span>
              </div>
              <span className="igit-graph-author">本地工作区</span>
              <span className="igit-graph-date">进行中</span>
              <span className="igit-graph-hash">WORKTREE</span>
            </div>
          )}

          {/* Commit Rows */}
          {loading && commits.length === 0 ? (
            <div className="igit-stage-empty">
              <span>正在加载多分支提交拓扑…</span>
            </div>
          ) : commits.length === 0 ? (
            <div className="igit-stage-empty">
              <span>未找到匹配的提交记录</span>
            </div>
          ) : (
            commits.map((commit, rowIdx) => {
              const row = graphLayout.rows[rowIdx];
              const isSelected = !selectedWip && selectedHash === commit.hash;
              const nodeX = LANE_PAD_X + row.lane * LANE_STEP;
              const midY = ROW_HEIGHT / 2;

              return (
                <div
                  key={commit.hash}
                  className={`igit-graph-row${isSelected ? ' is-selected' : ''}`}
                  onClick={() => {
                    setSelectedWip(false);
                    onSelectCommit(commit.hash);
                  }}
                >
                  <div
                    className="igit-graph-lanes"
                    style={{ width: svgWidth, minWidth: svgWidth }}
                  >
                    <svg width={svgWidth} height={ROW_HEIGHT}>
                      {/* Pass-through lanes */}
                      {row.through.map((t) => {
                        const x = LANE_PAD_X + t.lane * LANE_STEP;
                        return (
                          <line
                            key={`t-${t.lane}`}
                            x1={x}
                            y1={0}
                            x2={x}
                            y2={ROW_HEIGHT}
                            stroke={laneColor(t.colorIndex)}
                            strokeWidth="1.7"
                            opacity="0.78"
                          />
                        );
                      })}
                      {/* Incoming top stub */}
                      {row.incoming && (
                        <line
                          x1={nodeX}
                          y1={0}
                          x2={nodeX}
                          y2={midY}
                          stroke={laneColor(row.colorIndex)}
                          strokeWidth="1.8"
                        />
                      )}
                      {/* Outgoing edges to parents */}
                      {row.parents.map((p, pIdx) => {
                        const px = LANE_PAD_X + p.lane * LANE_STEP;
                        if (px === nodeX) {
                          return (
                            <line
                              key={`p-${pIdx}-${p.lane}`}
                              x1={nodeX}
                              y1={midY}
                              x2={px}
                              y2={ROW_HEIGHT}
                              stroke={laneColor(p.colorIndex)}
                              strokeWidth="1.8"
                            />
                          );
                        }
                        const d = `M ${nodeX} ${midY} C ${nodeX} ${ROW_HEIGHT - 4}, ${px} ${midY + 4}, ${px} ${ROW_HEIGHT}`;
                        return (
                          <path
                            key={`p-${pIdx}-${p.lane}`}
                            d={d}
                            fill="none"
                            stroke={laneColor(p.colorIndex)}
                            strokeWidth="1.8"
                          />
                        );
                      })}
                      {/* Commit dot */}
                      <circle
                        cx={nodeX}
                        cy={midY}
                        r={commit.parents.length > 1 ? 4.3 : 3.7}
                        fill={
                          commit.parents.length > 1
                            ? 'var(--ui-surface-canvas)'
                            : laneColor(row.colorIndex)
                        }
                        stroke={laneColor(row.colorIndex)}
                        strokeWidth={commit.parents.length > 1 ? '2' : '1.5'}
                      />
                    </svg>
                  </div>

                  <div className="igit-graph-subject">
                    {commit.refs.map((r) => (
                      <span
                        key={`${r.kind}:${r.name}`}
                        className={`igit-ref-badge is-${r.kind}`}
                        title={r.name}
                      >
                        {r.name}
                      </span>
                    ))}
                    <span className="igit-commit-msg" title={commit.subject}>
                      {commit.subject}
                    </span>
                  </div>

                  <span className="igit-graph-author" title={commit.author}>
                    {commit.author}
                  </span>
                  <span className="igit-graph-date" title={commit.date}>
                    {commit.relativeDate}
                  </span>
                  <span className="igit-graph-hash">{commit.shortHash}</span>
                </div>
              );
            })
          )}

          {hasMore && (
            <div className="igit-graph-more">
              <button
                type="button"
                className="ide-btn"
                disabled={loading}
                onClick={onLoadMore}
              >
                {loading ? '加载中…' : '加载更多提交'}
              </button>
            </div>
          )}
        </div>

        {/* Right Commit / WIP Inspector Pane */}
        <aside className="igit-inspector" aria-label="提交详情检查器">
          {selectedWip && gitStatus ? (
            <div className="igit-inspector-inner">
              <div className="igit-inspector-head">
                <span className="igit-ref-badge is-wip">WIP</span>
                <strong>工作区未提交更改</strong>
              </div>

              {gitStatus.conflicts.length > 0 && (
                <div className="igit-inspector-group">
                  <div className="igit-inspector-label is-conflict">
                    合并冲突 ({gitStatus.conflicts.length})
                  </div>
                  {gitStatus.conflicts.map((f) => {
                    const { fileName, parentDir } = splitGitFilePath(
                      f.relativePath,
                    );
                    return (
                      <button
                        key={`wc:${f.relativePath}`}
                        type="button"
                        className="igit-inspector-file"
                        onClick={() => onOpenConflict(f.relativePath)}
                      >
                        <IdeFileIcon path={f.relativePath} />
                        <span className="igit-file-name">{fileName}</span>
                        {parentDir && (
                          <span className="igit-file-dir">{parentDir}</span>
                        )}
                        <span className="igit-conflict-pill">解决</span>
                      </button>
                    );
                  })}
                </div>
              )}

              {gitStatus.staged.length > 0 && (
                <div className="igit-inspector-group">
                  <div className="igit-inspector-label">
                    已暂存 ({gitStatus.staged.length})
                  </div>
                  {gitStatus.staged.map((f) => {
                    const { fileName, parentDir } = splitGitFilePath(
                      f.relativePath,
                    );
                    return (
                      <button
                        key={`ws:${f.relativePath}`}
                        type="button"
                        className="igit-inspector-file"
                        onClick={() => onOpenWorkingDiff(f.relativePath, true)}
                      >
                        <IdeFileIcon path={f.relativePath} />
                        <span className="igit-file-name">{fileName}</span>
                        {parentDir && (
                          <span className="igit-file-dir">{parentDir}</span>
                        )}
                        <span className={`ide-git-badge is-${f.status}`}>
                          {f.status}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}

              {gitStatus.unstaged.length > 0 && (
                <div className="igit-inspector-group">
                  <div className="igit-inspector-label">
                    未暂存 ({gitStatus.unstaged.length})
                  </div>
                  {gitStatus.unstaged.map((f) => {
                    const { fileName, parentDir } = splitGitFilePath(
                      f.relativePath,
                    );
                    return (
                      <button
                        key={`wu:${f.relativePath}`}
                        type="button"
                        className="igit-inspector-file"
                        onClick={() => onOpenWorkingDiff(f.relativePath, false)}
                      >
                        <IdeFileIcon path={f.relativePath} />
                        <span className="igit-file-name">{fileName}</span>
                        {parentDir && (
                          <span className="igit-file-dir">{parentDir}</span>
                        )}
                        <span className={`ide-git-badge is-${f.status}`}>
                          {f.status}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          ) : detailLoading ? (
            <div className="igit-stage-empty">
              <span>加载提交详情…</span>
            </div>
          ) : !commitDetail ? (
            <div className="igit-stage-empty">
              <span>点击左侧任意提交查看完整信息、变更文件及操作</span>
            </div>
          ) : (
            <div className="igit-inspector-inner">
              <div className="igit-inspector-head">
                <code className="igit-inspector-hash">
                  {commitDetail.shortHash}
                </code>
                <span className="igit-inspector-meta">
                  {commitDetail.author} · {commitDetail.date.slice(0, 16)}
                </span>
              </div>

              <pre className="igit-inspector-msg">{commitDetail.message}</pre>

              {/* Commit Action Bar */}
              <div className="igit-inspector-actions">
                <button
                  type="button"
                  className="ide-btn"
                  disabled={isBusy}
                  onClick={() => void onCheckout(commitDetail.hash)}
                >
                  Checkout
                </button>
                <button
                  type="button"
                  className="ide-btn"
                  disabled={isBusy}
                  onClick={() => {
                    setBranchFromHash(
                      branchFromHash === commitDetail.hash
                        ? null
                        : commitDetail.hash,
                    );
                    setNewBranchDraft('');
                  }}
                >
                  新建分支
                </button>
                <button
                  type="button"
                  className="ide-btn"
                  disabled={isBusy}
                  onClick={() => void onCherryPick(commitDetail.hash)}
                >
                  Cherry-Pick
                </button>
                <button
                  type="button"
                  className="ide-btn"
                  disabled={isBusy}
                  onClick={() => void onRevert(commitDetail.hash)}
                >
                  Revert
                </button>
                <button
                  type="button"
                  className="ide-btn"
                  disabled={isBusy}
                  title="git reset --soft（保留改动在暂存区）"
                  onClick={() => void onReset(commitDetail.hash, 'soft')}
                >
                  Reset Soft
                </button>
                <button
                  type="button"
                  className="ide-btn"
                  disabled={isBusy}
                  title="git reset --mixed（保留改动在工作区）"
                  onClick={() => void onReset(commitDetail.hash, 'mixed')}
                >
                  Reset Mixed
                </button>
                <button
                  type="button"
                  className="ide-btn igit-btn-danger"
                  disabled={isBusy}
                  title="git reset --hard（彻底丢弃后续改动）"
                  onClick={() => setConfirmHardResetHash(commitDetail.hash)}
                >
                  Reset Hard
                </button>
              </div>

              {branchFromHash === commitDetail.hash && (
                <form
                  className="igit-inline-create"
                  onSubmit={async (e) => {
                    e.preventDefault();
                    const name = newBranchDraft.trim();
                    if (!name) return;
                    const ok = await onCreateBranchFromCommit(
                      name,
                      commitDetail.hash,
                    );
                    if (ok) {
                      setBranchFromHash(null);
                      setNewBranchDraft('');
                    }
                  }}
                >
                  <input
                    type="text"
                    className="ide-inline-input"
                    placeholder={`从 ${commitDetail.shortHash} 新建分支名…`}
                    value={newBranchDraft}
                    autoFocus
                    onChange={(e) => setNewBranchDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Escape') setBranchFromHash(null);
                    }}
                  />
                </form>
              )}

              {confirmHardResetHash === commitDetail.hash && (
                <div className="igit-confirm-banner" role="alert">
                  <div className="igit-confirm-text">
                    确认执行{' '}
                    <code>git reset --hard {commitDetail.shortHash}</code>
                    ？工作区与暂存区所有未提交改动将被永久清空！
                  </div>
                  <div className="igit-confirm-actions">
                    <button
                      type="button"
                      className="igit-confirm-btn is-danger"
                      onClick={() => {
                        setConfirmHardResetHash(null);
                        void onReset(commitDetail.hash, 'hard');
                      }}
                    >
                      确认硬重置
                    </button>
                    <button
                      type="button"
                      className="igit-confirm-btn"
                      onClick={() => setConfirmHardResetHash(null)}
                    >
                      取消
                    </button>
                  </div>
                </div>
              )}

              {/* Changed Files in this Commit */}
              <div className="igit-inspector-group">
                <div className="igit-inspector-label">
                  变更文件 ({commitDetail.files.length})
                </div>
                {commitDetail.files.map((f) => {
                  const { fileName, parentDir } = splitGitFilePath(
                    f.relativePath,
                  );
                  return (
                    <button
                      key={`${commitDetail.hash}:${f.relativePath}`}
                      type="button"
                      className="igit-inspector-file"
                      title={
                        f.oldPath
                          ? `${f.oldPath} → ${f.relativePath}`
                          : f.relativePath
                      }
                      onClick={() =>
                        onOpenCommitFileDiff(
                          commitDetail.hash,
                          f.relativePath,
                          commitDetail.message.split('\n')[0] ?? '',
                        )
                      }
                    >
                      <IdeFileIcon path={f.relativePath} />
                      <span className="igit-file-name">{fileName}</span>
                      {parentDir && (
                        <span className="igit-file-dir">{parentDir}</span>
                      )}
                      <span className={`ide-git-badge is-${f.status}`}>
                        {f.status}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </aside>
      </div>
    </section>
  );
}
