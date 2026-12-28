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
          <div className="agent-cli-approval-body">
            <p>
              {proposal.operation === 'rename'
                ? `将「${proposal.previousLabel}」改为「${proposal.nextLabel}」`
                : proposal.operation === 'add_child'
                  ? `在「${proposal.previousLabel}」下添加「${proposal.nextLabel}」`
                  : proposal.operation === 'add_sibling'
                    ? `在「${proposal.previousLabel}」旁添加「${proposal.nextLabel}」`
                    : proposal.operation === 'add_branch'
                      ? `在「${proposal.previousLabel}」下插入${proposal.analysisMode === 'visualization' ? '可视化' : '下探'}分支「${proposal.nextLabel}」`
                      : proposal.operation === 'add_code_block'
                        ? `在「${proposal.previousLabel}」下插入代码块「${proposal.nextLabel}」`
                        : proposal.operation === 'update_code_block'
                          ? `更新「${proposal.previousLabel}」中的代码块`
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
              <p className="agent-cli-approval-rationale">
                {proposal.rationale}
              </p>
            )}
            <details>
              <summary>查看修改内容</summary>
              <pre>
                {proposal.operation === 'add_branch'
                  ? proposal.branchMarkdown || '(分支为空)'
                  : proposal.operation === 'set_note' ||
                      proposal.operation === 'add_code_block' ||
                      proposal.operation === 'update_code_block'
                    ? `− ${proposal.previousNote || '(空)'}\n+ ${proposal.nextNote || '(空)'}`
                    : proposal.operation === 'delete'
                      ? `− ${proposal.previousLabel}（及其子节点）`
                      : `− ${proposal.previousLabel}\n+ ${proposal.nextLabel}`}
              </pre>
            </details>
            <p className="agent-cli-approval-note">
              确认后会更新当前编辑器草稿，并按现有设置自动保存。导图若已变化，提案将无法应用。
            </p>
          </div>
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

  if (pendingCliProposal.kind === 'knowledge-document') {
    const proposal = pendingCliProposal.proposal;
    const isCreate = proposal.mode === 'create_copy';
    const isAppend = proposal.mode === 'append';
    const previewBody =
      proposal.diffPreview ??
      (proposal.content.length > 3500
        ? `${proposal.content.slice(0, 3500)}\n\n…（预览仅展示前 3,500 字符，全文共 ${proposal.content.length.toLocaleString()} 字）`
        : proposal.content);

    return (
      <div className="settings-backdrop agent-cli-approval-backdrop">
        <section
          className="settings-dialog agent-cli-approval-dialog"
          role="dialog"
          aria-modal="true"
          aria-labelledby="agent-cli-approval-title"
        >
          <div className="agent-cli-approval-kicker">
            CLI · SEAMIND MCP · 知识库文档
          </div>
          <h2 id="agent-cli-approval-title">
            {isCreate
              ? `新建知识库文档「${proposal.newTitle ?? proposal.targetTitle}」`
              : isAppend
                ? `向「${proposal.targetTitle}」追加内容`
                : proposal.patchSummary
                  ? `精准修订「${proposal.targetTitle}」`
                  : `更新知识库文档「${proposal.targetTitle}」`}
          </h2>
          <div className="agent-cli-approval-body">
            <p>
              目标分类：{proposal.targetCategory}
              {proposal.targetRelativePath
                ? ` · ${proposal.targetRelativePath}`
                : ''}
              {proposal.patchSummary ? ` · ${proposal.patchSummary}` : ''}
            </p>
            {proposal.rationale && (
              <p className="agent-cli-approval-rationale">
                {proposal.rationale}
              </p>
            )}
            {error && <p className="agent-cli-approval-rationale">{error}</p>}
            <details open>
              <summary>
                {proposal.diffPreview ? '查看章节变更差异' : '查看写入正文预览'}
                （{proposal.content.length.toLocaleString()} 字）
              </summary>
              <pre>{previewBody}</pre>
            </details>
          </div>
          <div className="agent-cli-approval-actions">
            <button
              type="button"
              className="agent-cli-reject-button"
              disabled={busy}
              onClick={() => void onResolve(false)}
            >
              拒绝
            </button>
            <button
              type="button"
              className="agent-cli-apply-button"
              disabled={busy}
              onClick={() => void onResolve(true)}
            >
              {busy ? '正在写入…' : '确认并写入知识库'}
            </button>
          </div>
        </section>
      </div>
    );
  }

  if (pendingCliProposal.kind === 'logic-chain') {
    const proposal = pendingCliProposal.proposal;
    const actionLabel: Record<typeof proposal.action, string> = {
      create_chain: `新建逻辑传导链「${proposal.chainTitle ?? ''}」`,
      add_doc_node: `添加文档节点「${proposal.nodeTitle ?? proposal.docPath ?? ''}」`,
      add_concept_node: `添加逻辑结论卡「${proposal.nodeTitle ?? ''}」`,
      connect_edge: `连接传导边（${proposal.relation ?? 'derives'}）`,
      remove_edge: '移除传导连线',
      auto_layout: '执行 DAG 自动分层排版',
    };
    return (
      <div className="settings-backdrop agent-cli-approval-backdrop">
        <section
          className="settings-dialog agent-cli-approval-dialog"
          role="dialog"
          aria-modal="true"
          aria-labelledby="agent-cli-approval-title"
        >
          <div className="agent-cli-approval-kicker">
            CLI · SEAMIND MCP · 文档逻辑导图
          </div>
          <h2 id="agent-cli-approval-title">确认逻辑导图变更</h2>
          <div className="agent-cli-approval-body">
            <p>{actionLabel[proposal.action]}</p>
            {proposal.rationale && (
              <p className="agent-cli-approval-rationale">
                {proposal.rationale}
              </p>
            )}
            {proposal.takeaway && (
              <details open>
                <summary>查看节点要点</summary>
                <pre>{proposal.takeaway}</pre>
              </details>
            )}
            {error && <p className="agent-cli-approval-rationale">{error}</p>}
          </div>
          <div className="agent-cli-approval-actions">
            <button
              type="button"
              className="agent-cli-reject-button"
              disabled={busy}
              onClick={() => void onResolve(false)}
            >
              拒绝
            </button>
            <button
              type="button"
              className="agent-cli-apply-button"
              disabled={busy}
              onClick={() => void onResolve(true)}
            >
              {busy ? '应用中…' : '应用至逻辑导图'}
            </button>
          </div>
        </section>
      </div>
    );
  }

  if (pendingCliProposal.kind === 'publish-manifest') {
    const proposal = pendingCliProposal.proposal;
    return (
      <div className="settings-backdrop agent-cli-approval-backdrop">
        <section
          className="settings-dialog agent-cli-approval-dialog"
          role="dialog"
          aria-modal="true"
          aria-labelledby="agent-cli-approval-title"
        >
          <div className="agent-cli-approval-kicker">
            CLI · SEAMIND MCP · 知识发布清单
          </div>
          <h2 id="agent-cli-approval-title">
            确认更新「{proposal.projectName}」
          </h2>
          <div className="agent-cli-approval-body">
            <p>
              操作：{proposal.action}
              {proposal.folderPath ? ` · 目录：${proposal.folderPath}` : ''}
              {proposal.title ? ` · 文件：${proposal.title}` : ''}
            </p>
            {proposal.rationale && (
              <p className="agent-cli-approval-rationale">
                {proposal.rationale}
              </p>
            )}
            {proposal.content && (
              <details>
                <summary>
                  查看文件内容（{proposal.content.length.toLocaleString()} 字）
                </summary>
                <pre>{proposal.content.slice(0, 3000)}</pre>
              </details>
            )}
            {error && <p className="agent-cli-approval-rationale">{error}</p>}
          </div>
          <div className="agent-cli-approval-actions">
            <button
              type="button"
              className="agent-cli-reject-button"
              disabled={busy}
              onClick={() => void onResolve(false)}
            >
              拒绝
            </button>
            <button
              type="button"
              className="agent-cli-apply-button"
              disabled={busy}
              onClick={() => void onResolve(true)}
            >
              {busy ? '应用中…' : '确认更新发布清单'}
            </button>
          </div>
        </section>
      </div>
    );
  }

  if (pendingCliProposal.kind === 'task-update') {
    const proposal = pendingCliProposal.proposal;
    return (
      <div className="settings-backdrop agent-cli-approval-backdrop">
        <section
          className="settings-dialog agent-cli-approval-dialog"
          role="dialog"
          aria-modal="true"
          aria-labelledby="agent-cli-approval-title"
        >
          <div className="agent-cli-approval-kicker">
            CLI · SEAMIND MCP · 任务中心
          </div>
          <h2 id="agent-cli-approval-title">
            {proposal.action === 'create_task'
              ? `新建任务「${proposal.title}」`
              : `更新任务「${proposal.title}」`}
          </h2>
          <div className="agent-cli-approval-body">
            <p>
              状态：{proposal.status}
              {proposal.priority !== undefined
                ? ` · 优先级 P${proposal.priority}`
                : ''}
              {proposal.dueDate ? ` · 截止 ${proposal.dueDate}` : ''}
            </p>
            {proposal.rationale && (
              <p className="agent-cli-approval-rationale">
                {proposal.rationale}
              </p>
            )}
            {proposal.note && (
              <details>
                <summary>查看任务备注</summary>
                <pre>{proposal.note}</pre>
              </details>
            )}
            {error && <p className="agent-cli-approval-rationale">{error}</p>}
          </div>
          <div className="agent-cli-approval-actions">
            <button
              type="button"
              className="agent-cli-reject-button"
              disabled={busy}
              onClick={() => void onResolve(false)}
            >
              拒绝
            </button>
            <button
              type="button"
              className="agent-cli-apply-button"
              disabled={busy}
              onClick={() => void onResolve(true)}
            >
              {busy ? '保存中…' : '确认写入任务中心'}
            </button>
          </div>
        </section>
      </div>
    );
  }

  if (pendingCliProposal.kind === 'terminal-command') {
    const proposal = pendingCliProposal.proposal;
    return (
      <div className="settings-backdrop agent-cli-approval-backdrop">
        <section
          className="settings-dialog agent-cli-approval-dialog"
          role="dialog"
          aria-modal="true"
          aria-labelledby="agent-cli-approval-title"
        >
          <div className="agent-cli-approval-kicker">
            CLI · SEAMIND MCP · 终端命令
          </div>
          <h2 id="agent-cli-approval-title">
            确认向终端窗格 #{proposal.paneIndex} 发送命令
          </h2>
          <div className="agent-cli-approval-body">
            {proposal.reason && (
              <p className="agent-cli-approval-rationale">{proposal.reason}</p>
            )}
            <pre>{proposal.command}</pre>
          </div>
          <div className="agent-cli-approval-actions">
            <button
              type="button"
              className="agent-cli-reject-button"
              disabled={busy}
              onClick={() => void onResolve(false)}
            >
              拒绝
            </button>
            <button
              type="button"
              className="agent-cli-apply-button"
              disabled={busy}
              onClick={() => void onResolve(true)}
            >
              确认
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
