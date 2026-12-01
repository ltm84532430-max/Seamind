import type { PendingCliProposal } from '../../agent/pending-proposal';
import ReaderActionProposalDialog from '../../agent/ReaderActionProposalDialog';
import FavoritesProposalDialog from '../../player/FavoritesProposalDialog';
import LearningPathProposalDialog from '../../player/LearningPathProposalDialog';

export interface GlobalProposalModalsProps {
  pendingCliProposal: PendingCliProposal | null;
  busy: boolean;
  error: string;
  onResolve: (approved: boolean) => Promise<void> | void;
}

export function GlobalProposalModals({
  pendingCliProposal,
  busy,
  error,
  onResolve,
}: GlobalProposalModalsProps) {
  if (!pendingCliProposal) return null;

  if (pendingCliProposal.kind === 'mindmap') {
    const proposal = pendingCliProposal.proposal;
    return (
      <div className="settings-backdrop agent-cli-approval-backdrop">
        <section
          className="settings-dialog agent-cli-approval-dialog"
          role="dialog"
          aria-modal="true"
          aria-labelledby="agent-cli-approval-title"
        >
          <div className="agent-cli-approval-kicker">CLI · SEAMIND MCP</div>
          <h2 id="agent-cli-approval-title">确认导图修改</h2>
          <p>
            {proposal.operation === 'rename'
              ? `将「${proposal.previousLabel}」改为「${proposal.nextLabel}」`
              : proposal.operation === 'add_child'
                ? `在「${proposal.previousLabel}」下添加「${proposal.nextLabel}」`
                : proposal.operation === 'add_sibling'
                  ? `在「${proposal.previousLabel}」旁添加「${proposal.nextLabel}」`
                  : proposal.operation === 'add_branch'
                    ? `在「${proposal.previousLabel}」下插入${proposal.analysisMode === 'visualization' ? '可视化' : '下探'}分支「${proposal.nextLabel}」`
                    : proposal.operation === 'delete'
                      ? `删除「${proposal.previousLabel}」及其子节点`
                      : `更新「${proposal.previousLabel}」的备注`}
          </p>
          {proposal.htmlAssets?.length ? (
            <p className="agent-cli-approval-rationale">
              确认后保存 {proposal.htmlAssets.length} 个隔离 HTML 组件。
            </p>
          ) : null}
          {proposal.rationale && (
            <p className="agent-cli-approval-rationale">{proposal.rationale}</p>
          )}
          <details>
            <summary>查看修改内容</summary>
            <pre>
              {proposal.operation === 'add_branch'
                ? proposal.branchMarkdown || '(分支为空)'
                : proposal.operation === 'set_note'
                  ? `− ${proposal.previousNote || '(空备注)'}\n+ ${proposal.nextNote || '(空备注)'}`
                  : proposal.operation === 'delete'
                    ? `− ${proposal.previousLabel}（及其子节点）`
                    : `− ${proposal.previousLabel}\n+ ${proposal.nextLabel}`}
            </pre>
          </details>
          <p className="agent-cli-approval-note">
            确认后会更新当前编辑器草稿，并按现有设置自动保存。导图若已变化，提案将无法应用。
          </p>
          <div className="agent-cli-approval-actions">
            <button
              type="button"
              className="agent-cli-reject-button"
              onClick={() => void onResolve(false)}
            >
              拒绝
            </button>
            <button
              type="button"
              className="agent-cli-apply-button"
              onClick={() => void onResolve(true)}
            >
              应用并自动保存
            </button>
          </div>
        </section>
      </div>
    );
  }

  if (pendingCliProposal.kind === 'learning-path') {
    return (
      <LearningPathProposalDialog
        proposal={pendingCliProposal.proposal}
        sourceLabel="cli"
        busy={busy}
        error={error}
        onCancel={() => void onResolve(false)}
        onConfirm={() => void onResolve(true)}
      />
    );
  }

  if (pendingCliProposal.kind === 'reader') {
    return (
      <ReaderActionProposalDialog
        proposal={pendingCliProposal.proposal}
        busy={busy}
        error={error}
        onCancel={() => void onResolve(false)}
        onConfirm={() => void onResolve(true)}
      />
    );
  }

  if (pendingCliProposal.kind === 'favorites') {
    return (
      <FavoritesProposalDialog
        proposal={pendingCliProposal.proposal}
        sourceLabel="cli"
        busy={busy}
        error={error}
        onCancel={() => void onResolve(false)}
        onConfirm={() => void onResolve(true)}
      />
    );
  }

  return null;
}
