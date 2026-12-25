import { useEffect, useState, type MouseEvent as ReactMouseEvent } from 'react';
import { IdeFileIcon } from '../IdeFileIcons';
import type { IdeGitDiffHunk, IdeGitParsedDiff } from '../ide-types';
import {
  buildHunkPatch,
  buildSelectedLinesPatch,
  buildSideBySideRows,
  splitGitFilePath,
} from './ide-git-model';

export interface IdeGitDiffViewerProps {
  diff: IdeGitParsedDiff | null;
  loading: boolean;
  commitHash?: string | null;
  commitSubject?: string | null;
  busy?: boolean;
  onToggleStaged?: (staged: boolean) => void;
  onStageFile?: (relativePath: string) => Promise<void>;
  onUnstageFile?: (relativePath: string) => Promise<void>;
  onDiscardFile?: (relativePath: string, untracked: boolean) => Promise<void>;
  onApplyPatch?: (args: {
    patch: string;
    cached: boolean;
    reverse: boolean;
  }) => Promise<void>;
  onOpenFile: (relativePath: string) => void;
  onBackToGraph?: () => void;
  onClose: () => void;
}

export function IdeGitDiffViewer({
  diff,
  loading,
  commitHash,
  commitSubject,
  busy = false,
  onToggleStaged,
  onStageFile,
  onUnstageFile,
  onDiscardFile,
  onApplyPatch,
  onOpenFile,
  onBackToGraph,
  onClose,
}: IdeGitDiffViewerProps) {
  const [layout, setLayout] = useState<'inline' | 'split'>('inline');
  // Selected line indices per hunk index (for Gitilla line-level staging/discarding)
  const [selectedByHunk, setSelectedByHunk] = useState<
    Record<number, number[]>
  >({});
  const [lastClicked, setLastClicked] = useState<{
    hunkIdx: number;
    lineIdx: number;
  } | null>(null);
  const [confirmDiscardFile, setConfirmDiscardFile] = useState(false);

  // Reset line selections when switching file or staged state
  useEffect(() => {
    setSelectedByHunk({});
    setLastClicked(null);
    setConfirmDiscardFile(false);
  }, [diff?.relativePath, diff?.staged, commitHash, diff?.hunks.length]);

  const isReadOnly = Boolean(commitHash) || Boolean(diff?.isUntracked);

  const toggleLineSelect = (
    hunkIdx: number,
    lineIdx: number,
    hunk: IdeGitDiffHunk,
    e: ReactMouseEvent,
  ) => {
    if (isReadOnly) return;
    const line = hunk.lines[lineIdx];
    if (!line || (line.kind !== 'add' && line.kind !== 'del')) return;

    setSelectedByHunk((prev) => {
      const nextSet = new Set(prev[hunkIdx] ?? []);
      if (e.shiftKey && lastClicked && lastClicked.hunkIdx === hunkIdx) {
        const lo = Math.min(lastClicked.lineIdx, lineIdx);
        const hi = Math.max(lastClicked.lineIdx, lineIdx);
        for (let i = lo; i <= hi; i += 1) {
          const k = hunk.lines[i]?.kind;
          if (k === 'add' || k === 'del') nextSet.add(i);
        }
      } else if (nextSet.has(lineIdx)) {
        nextSet.delete(lineIdx);
      } else {
        nextSet.add(lineIdx);
      }
      return { ...prev, [hunkIdx]: Array.from(nextSet) };
    });
    setLastClicked({ hunkIdx, lineIdx });
  };

  const applyHunk = async (
    hunk: IdeGitDiffHunk,
    action: 'stage' | 'unstage' | 'discard',
  ) => {
    if (!diff || !onApplyPatch) return;
    const patch = buildHunkPatch(diff.relativePath, hunk);
    await onApplyPatch({
      patch,
      cached: action !== 'discard',
      reverse: action === 'unstage' || action === 'discard',
    });
  };

  const applySelectedLines = async (
    hunkIdx: number,
    hunk: IdeGitDiffHunk,
    action: 'stage' | 'unstage' | 'discard',
  ) => {
    if (!diff || !onApplyPatch) return;
    const indices = new Set(selectedByHunk[hunkIdx] ?? []);
    const reverse = action === 'unstage' || action === 'discard';
    const patch = buildSelectedLinesPatch(
      diff.relativePath,
      hunk,
      indices,
      reverse,
    );
    if (!patch) return;
    await onApplyPatch({
      patch,
      cached: action !== 'discard',
      reverse,
    });
    setSelectedByHunk((prev) => ({ ...prev, [hunkIdx]: [] }));
  };

  if (loading && !diff) {
    return (
      <div className="igit-stage-empty">
        <span>正在解析代码差异…</span>
      </div>
    );
  }

  if (!diff) {
    return (
      <div className="igit-stage-empty">
        <span>请从左侧源代码管理面板或提交图中选择一个文件查看 Diff</span>
      </div>
    );
  }

  const { fileName, parentDir } = splitGitFilePath(diff.relativePath);

  return (
    <section className="igit-diff-root" aria-label="Git 交互式差异审查视图">
      {/* Header Bar */}
      <header className="igit-diff-header">
        <div className="igit-diff-file-meta">
          {commitHash && onBackToGraph && (
            <button
              type="button"
              className="ide-btn"
              onClick={onBackToGraph}
              title="返回提交图"
            >
              ← 提交图
            </button>
          )}
          <IdeFileIcon path={diff.relativePath} />
          <div className="igit-diff-path-group">
            <strong className="igit-diff-filename">{fileName}</strong>
            {parentDir && <span className="igit-diff-parent">{parentDir}</span>}
          </div>
          {commitHash ? (
            <span
              className="igit-diff-mode-badge is-commit"
              title={commitSubject ?? ''}
            >
              {commitHash.slice(0, 7)}
            </span>
          ) : (
            <span
              className={`igit-diff-mode-badge${diff.staged ? ' is-staged' : ''}`}
            >
              {diff.isUntracked
                ? '新文件 (Untracked)'
                : diff.staged
                  ? '已暂存 (Staged)'
                  : '工作区 (Unstaged)'}
            </span>
          )}
          <span className="igit-diff-stat is-add">+{diff.additions}</span>
          <span className="igit-diff-stat is-del">−{diff.deletions}</span>
        </div>

        <div className="igit-diff-controls">
          {!commitHash && !diff.isUntracked && onToggleStaged && (
            <div className="igit-seg-group">
              <button
                type="button"
                className={`igit-seg-btn${!diff.staged ? ' is-active' : ''}`}
                onClick={() => onToggleStaged(false)}
              >
                未暂存
              </button>
              <button
                type="button"
                className={`igit-seg-btn${diff.staged ? ' is-active' : ''}`}
                onClick={() => onToggleStaged(true)}
              >
                已暂存
              </button>
            </div>
          )}

          <div className="igit-seg-group">
            <button
              type="button"
              className={`igit-seg-btn${layout === 'inline' ? ' is-active' : ''}`}
              onClick={() => setLayout('inline')}
            >
              内联
            </button>
            <button
              type="button"
              className={`igit-seg-btn${layout === 'split' ? ' is-active' : ''}`}
              onClick={() => setLayout('split')}
            >
              并排
            </button>
          </div>

          {!commitHash && !diff.staged && onStageFile && (
            <button
              type="button"
              className="ide-btn is-primary"
              disabled={busy}
              onClick={() => void onStageFile(diff.relativePath)}
            >
              暂存文件
            </button>
          )}
          {!commitHash && diff.staged && onUnstageFile && (
            <button
              type="button"
              className="ide-btn"
              disabled={busy}
              onClick={() => void onUnstageFile(diff.relativePath)}
            >
              取消暂存
            </button>
          )}
          {!commitHash &&
            !diff.staged &&
            onDiscardFile &&
            (confirmDiscardFile ? (
              <span className="igit-inline-confirm">
                <button
                  type="button"
                  className="igit-confirm-btn is-danger"
                  disabled={busy}
                  onClick={() => {
                    setConfirmDiscardFile(false);
                    void onDiscardFile(diff.relativePath, diff.isUntracked);
                  }}
                >
                  确认丢弃
                </button>
                <button
                  type="button"
                  className="igit-confirm-btn"
                  onClick={() => setConfirmDiscardFile(false)}
                >
                  取消
                </button>
              </span>
            ) : (
              <button
                type="button"
                className="ide-btn"
                disabled={busy}
                onClick={() => setConfirmDiscardFile(true)}
              >
                丢弃修改
              </button>
            ))}

          <button
            type="button"
            className="ide-btn"
            onClick={() => onOpenFile(diff.relativePath)}
          >
            打开原文件
          </button>
          <button type="button" className="ide-btn" onClick={onClose}>
            关闭
          </button>
        </div>
      </header>

      {/* Hint bar for line-level staging */}
      {!isReadOnly && diff.hunks.length > 0 && (
        <div className="igit-diff-hint">
          <span>
            点击左侧变更行号选中单行（按住 <kbd>Shift</kbd> 多选），支持像
            Gitilla 一样精确到单行或单块暂存 / 丢弃。
          </span>
        </div>
      )}

      {/* Body */}
      <div className="igit-diff-scroll">
        {diff.isBinary ? (
          <div className="igit-stage-empty">
            <span>二进制文件（不支持文本差异对比）</span>
          </div>
        ) : diff.hunks.length === 0 ? (
          <div className="igit-stage-empty">
            <span>
              {diff.staged
                ? '此文件在暂存区暂无文本差异'
                : '此文件在工作区暂无文本差异（可能仅权限变更或已全部暂存）'}
            </span>
          </div>
        ) : (
          diff.hunks.map((hunk, hunkIdx) => {
            const selArr = selectedByHunk[hunkIdx] ?? [];
            const selSet = new Set(selArr);
            const splitRows =
              layout === 'split' ? buildSideBySideRows(hunk) : null;

            return (
              <div key={`${hunk.header}-${hunkIdx}`} className="igit-hunk">
                <div className="igit-hunk-bar">
                  <code className="igit-hunk-header">{hunk.header}</code>
                  {!isReadOnly && (
                    <div className="igit-hunk-actions">
                      {selArr.length > 0 ? (
                        <>
                          <span className="igit-sel-pill">
                            已选 {selArr.length} 行
                          </span>
                          {!diff.staged ? (
                            <>
                              <button
                                type="button"
                                className="igit-hunk-btn is-primary"
                                disabled={busy}
                                onClick={() =>
                                  void applySelectedLines(
                                    hunkIdx,
                                    hunk,
                                    'stage',
                                  )
                                }
                              >
                                暂存选中行
                              </button>
                              <button
                                type="button"
                                className="igit-hunk-btn is-danger"
                                disabled={busy}
                                onClick={() =>
                                  void applySelectedLines(
                                    hunkIdx,
                                    hunk,
                                    'discard',
                                  )
                                }
                              >
                                丢弃选中行
                              </button>
                            </>
                          ) : (
                            <button
                              type="button"
                              className="igit-hunk-btn is-primary"
                              disabled={busy}
                              onClick={() =>
                                void applySelectedLines(
                                  hunkIdx,
                                  hunk,
                                  'unstage',
                                )
                              }
                            >
                              取消暂存选中行
                            </button>
                          )}
                          <button
                            type="button"
                            className="igit-hunk-btn"
                            onClick={() =>
                              setSelectedByHunk((prev) => ({
                                ...prev,
                                [hunkIdx]: [],
                              }))
                            }
                          >
                            清除
                          </button>
                        </>
                      ) : !diff.staged ? (
                        <>
                          <button
                            type="button"
                            className="igit-hunk-btn is-primary"
                            disabled={busy}
                            onClick={() => void applyHunk(hunk, 'stage')}
                          >
                            暂存此块
                          </button>
                          <button
                            type="button"
                            className="igit-hunk-btn is-danger"
                            disabled={busy}
                            onClick={() => void applyHunk(hunk, 'discard')}
                          >
                            丢弃此块
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          className="igit-hunk-btn is-primary"
                          disabled={busy}
                          onClick={() => void applyHunk(hunk, 'unstage')}
                        >
                          取消暂存此块
                        </button>
                      )}
                    </div>
                  )}
                </div>

                {layout === 'inline' ? (
                  <div className="igit-hunk-lines">
                    {hunk.lines.map((line, lineIdx) => {
                      const selectable =
                        !isReadOnly &&
                        (line.kind === 'add' || line.kind === 'del');
                      const isSel = selSet.has(lineIdx);
                      const sig =
                        line.kind === 'add'
                          ? '+'
                          : line.kind === 'del'
                            ? '−'
                            : line.kind === 'meta'
                              ? '·'
                              : ' ';
                      return (
                        <div
                          key={lineIdx}
                          className={`igit-diff-row is-${line.kind}${isSel ? ' is-selected' : ''}`}
                        >
                          <button
                            type="button"
                            className={`igit-diff-gutter${selectable ? ' is-selectable' : ''}`}
                            disabled={!selectable}
                            title={
                              selectable
                                ? '点击选中此行（Shift+点击范围多选）'
                                : undefined
                            }
                            onClick={(e) =>
                              toggleLineSelect(hunkIdx, lineIdx, hunk, e)
                            }
                          >
                            <span className="igit-ln">
                              {line.oldLine ?? ''}
                            </span>
                            <span className="igit-ln">
                              {line.newLine ?? ''}
                            </span>
                            <span className="igit-sig">
                              {isSel ? '✓' : sig}
                            </span>
                          </button>
                          <pre className="igit-diff-code">
                            {line.text || ' '}
                          </pre>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div className="igit-split-table">
                    {splitRows!.map((row, rowIdx) => {
                      const l = row.left;
                      const r = row.right;
                      const lSelectable =
                        !isReadOnly && l && l.line.kind === 'del';
                      const rSelectable =
                        !isReadOnly && r && r.line.kind === 'add';
                      const lSel = l ? selSet.has(l.index) : false;
                      const rSel = r ? selSet.has(r.index) : false;

                      return (
                        <div key={rowIdx} className="igit-split-row">
                          <div
                            className={`igit-split-cell${l ? ` is-${l.line.kind}` : ' is-empty'}${lSel ? ' is-selected' : ''}`}
                          >
                            <button
                              type="button"
                              className={`igit-split-gutter${lSelectable ? ' is-selectable' : ''}`}
                              disabled={!lSelectable}
                              onClick={(e) =>
                                l && toggleLineSelect(hunkIdx, l.index, hunk, e)
                              }
                            >
                              <span className="igit-ln">
                                {l?.line.oldLine ?? ''}
                              </span>
                              <span className="igit-sig">
                                {lSel
                                  ? '✓'
                                  : l?.line.kind === 'del'
                                    ? '−'
                                    : ' '}
                              </span>
                            </button>
                            <pre className="igit-diff-code">
                              {l ? l.line.text || ' ' : ' '}
                            </pre>
                          </div>

                          <div
                            className={`igit-split-cell${r ? ` is-${r.line.kind}` : ' is-empty'}${rSel ? ' is-selected' : ''}`}
                          >
                            <button
                              type="button"
                              className={`igit-split-gutter${rSelectable ? ' is-selectable' : ''}`}
                              disabled={!rSelectable}
                              onClick={(e) =>
                                r && toggleLineSelect(hunkIdx, r.index, hunk, e)
                              }
                            >
                              <span className="igit-ln">
                                {r?.line.newLine ?? ''}
                              </span>
                              <span className="igit-sig">
                                {rSel
                                  ? '✓'
                                  : r?.line.kind === 'add'
                                    ? '+'
                                    : ' '}
                              </span>
                            </button>
                            <pre className="igit-diff-code">
                              {r ? r.line.text || ' ' : ' '}
                            </pre>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </section>
  );
}
