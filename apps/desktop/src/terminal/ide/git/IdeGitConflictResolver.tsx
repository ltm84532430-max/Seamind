import { useEffect, useMemo, useState } from 'react';
import { IdeFileIcon } from '../IdeFileIcons';
import {
  buildResolvedConflictText,
  parseMergeConflicts,
  splitGitFilePath,
  type ConflictChoice,
} from './ide-git-model';

export interface IdeGitConflictResolverProps {
  relativePath: string;
  rawContent: string;
  loading: boolean;
  busy?: boolean;
  onResolveSave: (
    resolvedContent: string,
    stageAfter: boolean,
  ) => Promise<void>;
  onOpenFile: (relativePath: string) => void;
  onClose: () => void;
}

export function IdeGitConflictResolver({
  relativePath,
  rawContent,
  loading,
  busy = false,
  onResolveSave,
  onOpenFile,
  onClose,
}: IdeGitConflictResolverProps) {
  const segments = useMemo(() => parseMergeConflicts(rawContent), [rawContent]);
  const conflictBlocks = useMemo(
    () =>
      segments.filter(
        (s): s is Extract<(typeof segments)[number], { kind: 'conflict' }> =>
          s.kind === 'conflict',
      ),
    [segments],
  );

  const [choices, setChoices] = useState<Record<number, ConflictChoice>>({});
  const [manualText, setManualText] = useState<string | null>(null);
  const [showMergedEditor, setShowMergedEditor] = useState(true);

  useEffect(() => {
    setChoices({});
    setManualText(null);
  }, [relativePath, rawContent]);

  const computedResolved = useMemo(
    () => buildResolvedConflictText(segments, choices),
    [choices, segments],
  );
  const finalText = manualText ?? computedResolved;

  const hasRemainingMarkers =
    finalText.includes('<<<<<<<') ||
    finalText.includes('=======') ||
    finalText.includes('>>>>>>>');

  const resolvedCount = conflictBlocks.filter((b) => {
    const c = choices[b.id];
    return c && c !== 'unresolved';
  }).length;

  const chooseBlock = (id: number, choice: ConflictChoice) => {
    setManualText(null);
    setChoices((prev) => ({ ...prev, [id]: choice }));
  };

  const chooseAll = (choice: ConflictChoice) => {
    setManualText(null);
    const next: Record<number, ConflictChoice> = {};
    for (const blk of conflictBlocks) {
      next[blk.id] = choice;
    }
    setChoices(next);
  };

  const { fileName, parentDir } = splitGitFilePath(relativePath);

  if (loading) {
    return (
      <div className="igit-stage-empty">
        <span>正在解析合并冲突标记…</span>
      </div>
    );
  }

  return (
    <section className="igit-conflict-root" aria-label="并排合并冲突解决器">
      <header className="igit-diff-header">
        <div className="igit-diff-file-meta">
          <IdeFileIcon path={relativePath} />
          <div className="igit-diff-path-group">
            <strong className="igit-diff-filename">{fileName}</strong>
            {parentDir && <span className="igit-diff-parent">{parentDir}</span>}
          </div>
          <span className="igit-conflict-pill">
            {conflictBlocks.length === 0
              ? '未检测到冲突标记'
              : `已决策 ${resolvedCount} / ${conflictBlocks.length} 处冲突`}
          </span>
        </div>

        <div className="igit-diff-controls">
          {conflictBlocks.length > 0 && (
            <>
              <button
                type="button"
                className="ide-btn"
                onClick={() => chooseAll('ours')}
              >
                全部采用当前
              </button>
              <button
                type="button"
                className="ide-btn"
                onClick={() => chooseAll('theirs')}
              >
                全部采用传入
              </button>
            </>
          )}
          <button
            type="button"
            className="ide-btn is-primary"
            disabled={busy || hasRemainingMarkers}
            title={
              hasRemainingMarkers
                ? '请先解决所有冲突区块（或手动清理冲突标记）'
                : '写入解决后的文件内容并自动执行 git add'
            }
            onClick={() => void onResolveSave(finalText, true)}
          >
            {busy ? '保存中…' : '保存并标记已解决 (git add)'}
          </button>
          <button
            type="button"
            className="ide-btn"
            onClick={() => onOpenFile(relativePath)}
          >
            打开源码
          </button>
          <button type="button" className="ide-btn" onClick={onClose}>
            关闭
          </button>
        </div>
      </header>

      <div className="igit-conflict-body">
        <div className="igit-conflict-blocks">
          {conflictBlocks.length === 0 ? (
            <div className="igit-stage-empty">
              <span>
                文件中已无标准 <code>&lt;&lt;&lt;&lt;&lt;&lt;&lt;</code>{' '}
                冲突标记，可直接点击右上角「保存并标记已解决」。
              </span>
            </div>
          ) : (
            conflictBlocks.map((blk) => {
              const choice = choices[blk.id] ?? 'unresolved';
              return (
                <div
                  key={blk.id}
                  className={`igit-conflict-card${choice !== 'unresolved' ? ' is-resolved' : ''}`}
                >
                  <div className="igit-conflict-card-head">
                    <span className="igit-conflict-index">冲突 #{blk.id}</span>
                    <div className="igit-conflict-choices">
                      <button
                        type="button"
                        className={`igit-hunk-btn${choice === 'ours' ? ' is-primary' : ''}`}
                        onClick={() => chooseBlock(blk.id, 'ours')}
                      >
                        采用当前 (Ours)
                      </button>
                      <button
                        type="button"
                        className={`igit-hunk-btn${choice === 'theirs' ? ' is-primary' : ''}`}
                        onClick={() => chooseBlock(blk.id, 'theirs')}
                      >
                        采用传入 (Theirs)
                      </button>
                      <button
                        type="button"
                        className={`igit-hunk-btn${choice === 'both' ? ' is-primary' : ''}`}
                        onClick={() => chooseBlock(blk.id, 'both')}
                      >
                        两者保留
                      </button>
                    </div>
                  </div>

                  <div className="igit-conflict-sides">
                    <div
                      className={`igit-conflict-pane is-ours${choice === 'ours' || choice === 'both' ? ' is-picked' : ''}`}
                    >
                      <div className="igit-conflict-pane-label">
                        当前更改 · {blk.oursLabel}
                      </div>
                      <pre className="igit-conflict-code">
                        {blk.ours || ' '}
                      </pre>
                    </div>
                    <div
                      className={`igit-conflict-pane is-theirs${choice === 'theirs' || choice === 'both' ? ' is-picked' : ''}`}
                    >
                      <div className="igit-conflict-pane-label">
                        传入更改 · {blk.theirsLabel}
                      </div>
                      <pre className="igit-conflict-code">
                        {blk.theirs || ' '}
                      </pre>
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Live Editable Merged Result */}
        <div className="igit-conflict-merged">
          <div className="igit-conflict-merged-head">
            <span>
              合并结果预览（可直接手工微调）
              {hasRemainingMarkers ? ' · 仍有未解决冲突标记' : ' · 已就绪'}
            </span>
            <button
              type="button"
              className="igit-hunk-btn"
              onClick={() => setShowMergedEditor((v) => !v)}
            >
              {showMergedEditor ? '收起预览' : '展开预览'}
            </button>
          </div>
          {showMergedEditor && (
            <textarea
              className="igit-conflict-textarea"
              spellCheck={false}
              value={finalText}
              onChange={(e) => setManualText(e.target.value)}
            />
          )}
        </div>
      </div>
    </section>
  );
}
