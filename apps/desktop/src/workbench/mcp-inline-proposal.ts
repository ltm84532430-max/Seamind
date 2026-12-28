import type { PendingCliProposal } from '../agent/pending-proposal';
import type { KnowledgeDocumentEditProposal } from '../agent/types';

export interface InlineDocumentProposalControl {
  proposal: KnowledgeDocumentEditProposal;
  busy: boolean;
  error: string;
  onResolve: (approved: boolean) => Promise<void> | void;
}

export function normalizeProposalPath(path: string | null | undefined): string {
  return (path ?? '').trim().replace(/\\/g, '/').replace(/^\/+/, '');
}

/**
 * Computes the exact resulting Markdown that will be written to the document
 * if the user accepts the proposal.
 */
export function computeProposedDocumentMarkdown(
  currentSource: string,
  proposal: KnowledgeDocumentEditProposal,
): string {
  if (proposal.mode === 'append') {
    const trimmedCurrent = currentSource.trimEnd();
    const trimmedAppend = proposal.content.trimStart();
    if (!trimmedCurrent) return trimmedAppend;
    return `${trimmedCurrent}\n\n${trimmedAppend}`;
  }
  return proposal.content;
}

/**
 * Resolves the open Knowledge document path that should host an MCP document
 * edit proposal inline (directly inside the document pane without blocking
 * the app with a center modal). Returns null when the proposal must fall back
 * to the global dialog (e.g. creating a new copy or Knowledge workspace hidden).
 */
export function resolveInlineKnowledgeProposalPath(
  pendingCliProposal: PendingCliProposal | null,
  knowledgeVisible: boolean,
  openDocumentPaths: readonly string[],
  focusedPath: string | null,
): string | null {
  if (!knowledgeVisible) return null;
  if (!pendingCliProposal || pendingCliProposal.kind !== 'knowledge-document') {
    return null;
  }
  const { proposal } = pendingCliProposal;
  if (proposal.mode === 'create_copy') return null;

  const targetNorm = normalizeProposalPath(proposal.targetRelativePath);
  if (targetNorm) {
    const matched = openDocumentPaths.find(
      (openPath) => normalizeProposalPath(openPath) === targetNorm,
    );
    if (matched) return matched;
  }

  if (focusedPath) {
    const focusedNorm = normalizeProposalPath(focusedPath);
    const matchedFocused = openDocumentPaths.find(
      (openPath) => normalizeProposalPath(openPath) === focusedNorm,
    );
    if (matchedFocused && !targetNorm) return matchedFocused;
  }

  return null;
}

export function describeDocumentProposalMode(
  proposal: KnowledgeDocumentEditProposal,
): { badge: string; verb: string } {
  if (proposal.mode === 'append') {
    return { badge: 'MCP 追加', verb: '向当前文档追加内容' };
  }
  if (proposal.patchSummary) {
    return { badge: 'MCP 章节修订', verb: proposal.patchSummary };
  }
  return { badge: 'MCP 扩写改写', verb: '更新当前文档正文' };
}
