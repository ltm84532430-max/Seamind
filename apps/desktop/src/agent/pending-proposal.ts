import type { ReaderActionProposal } from './ReaderActionProposalDialog';
import type { TerminalCommandProposal } from './tool-api';
import type {
  FavoritesCategorizationProposal,
  KnowledgeDocumentEditProposal,
  LearningPathProposal,
  LogicChainUpdateProposal,
  NodeEditProposal,
  PublishManifestUpdateProposal,
  TaskUpdateProposal,
} from './types';

export type PendingCliProposal =
  | {
      kind: 'mindmap';
      requestId: string;
      proposal: NodeEditProposal;
    }
  | {
      kind: 'learning-path';
      requestId: string;
      proposal: LearningPathProposal;
    }
  | {
      kind: 'favorites';
      requestId: string;
      proposal: FavoritesCategorizationProposal;
    }
  | {
      kind: 'reader';
      requestId: string;
      proposal: ReaderActionProposal;
    }
  | {
      kind: 'knowledge-document';
      requestId: string;
      proposal: KnowledgeDocumentEditProposal;
    }
  | {
      kind: 'terminal-command';
      requestId: string;
      proposal: TerminalCommandProposal;
    }
  | {
      kind: 'logic-chain';
      requestId: string;
      proposal: LogicChainUpdateProposal;
    }
  | {
      kind: 'publish-manifest';
      requestId: string;
      proposal: PublishManifestUpdateProposal;
    }
  | {
      kind: 'task-update';
      requestId: string;
      proposal: TaskUpdateProposal;
    };
