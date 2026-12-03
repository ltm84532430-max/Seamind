import type { CodeLabCell, CodeLabCellKind } from './terminal-codelab-model';
import type { TerminalCodeLabLanguage } from './terminal-types';
import type {
  NotebookExecutionContext,
  NotebookPerformanceReport,
} from './codelab-performance';

export interface CodeLabCellSnapshot {
  cellId: string;
  index: number;
  kind: CodeLabCellKind;
  language: TerminalCodeLabLanguage;
  status: CodeLabCell['status'];
  executionCount: number | null;
  groupId?: string;
  groupTitle?: string;
  sqlConnectionId?: string;
  sqlResultVar?: string;
  source: string;
  outputs: string[];
}

export interface CodeLabLiveNotebookSnapshot {
  source: 'live' | 'draft' | 'saved';
  tabId?: string;
  fileId: string | null;
  title: string;
  folder: string;
  language: TerminalCodeLabLanguage;
  cells: CodeLabCellSnapshot[];
}

export interface CodeLabSourceNotebook {
  fileId: string | null;
  tabId?: string;
  title: string;
  language: TerminalCodeLabLanguage;
  prologueSource?: string;
  executionContext?: NotebookExecutionContext;
  cells: CodeLabCell[];
}

type CodeLabSourceNotebookIdentity = Pick<
  CodeLabSourceNotebook,
  'fileId' | 'tabId'
>;

export interface CodeLabProfileRequest {
  notebook: CodeLabSourceNotebook;
  mode: 'editor' | 'reference';
  groupId?: string;
  onProgress?: (
    completed: number,
    total: number,
    active?: { index: number; language: TerminalCodeLabLanguage },
  ) => void;
}

export interface CodeLabNotebookSelector {
  fileId?: string;
  title?: string;
}

export interface CodeLabPushCellRequest extends CodeLabNotebookSelector {
  kind: CodeLabCellKind;
  language: TerminalCodeLabLanguage;
  source: string;
  autoRun?: boolean;
  sqlConnectionId?: string;
  sqlResultVar?: string;
  groupId?: string;
  groupTitle?: string;
  afterCellId?: string;
}

export interface CodeLabUpdateCellRequest extends CodeLabNotebookSelector {
  cellId?: string;
  cellIndex?: number;
  groupId?: string;
  matchLanguage?: TerminalCodeLabLanguage | 'markdown';
  source?: string;
  kind?: CodeLabCellKind;
  language?: TerminalCodeLabLanguage;
  sqlConnectionId?: string;
  sqlResultVar?: string;
  newGroupId?: string;
  newGroupTitle?: string;
  autoRun?: boolean;
}

export interface CodeLabRunCellRequest extends CodeLabNotebookSelector {
  cellId?: string;
  cellIndex?: number;
  groupId?: string;
  runAll?: boolean;
}

export interface CodeLabDeleteCellRequest extends CodeLabNotebookSelector {
  cellId?: string;
  cellIndex?: number;
  groupId?: string;
}

export interface CodeLabCellExecutionRecord {
  cellId: string;
  index: number;
  language: TerminalCodeLabLanguage;
  groupId?: string;
  status: CodeLabCell['status'];
  executionCount: number | null;
  outputs: string[];
}

export interface CodeLabMutationResult {
  ok: boolean;
  notebookTitle: string;
  fileId: string | null;
  tabId?: string;
  cellId?: string;
  cellIndex?: number;
  groupId?: string;
  groupTitle?: string;
  deletedCount?: number;
  executedCells?: CodeLabCellExecutionRecord[];
  message: string;
  error?: string;
}

export interface CodeLabLiveBridgeController {
  readSourceNotebook?: (
    identity?: CodeLabSourceNotebookIdentity,
  ) => CodeLabSourceNotebook | null;
  readNotebookEnvironment?: () => NotebookExecutionContext;
  openSourceNotebook?: (notebook: CodeLabSourceNotebookIdentity) => boolean;
  profileNotebook?: (
    request: CodeLabProfileRequest,
  ) => Promise<NotebookPerformanceReport>;
  stopNotebookProfile?: () => boolean;
  readNotebook: (
    selector?: CodeLabNotebookSelector,
  ) => Promise<CodeLabLiveNotebookSnapshot | null>;
  pushCell: (request: CodeLabPushCellRequest) => Promise<CodeLabMutationResult>;
  updateCell: (
    request: CodeLabUpdateCellRequest,
  ) => Promise<CodeLabMutationResult>;
  runCell: (request: CodeLabRunCellRequest) => Promise<CodeLabMutationResult>;
  deleteCell: (
    request: CodeLabDeleteCellRequest,
  ) => Promise<CodeLabMutationResult>;
}

export interface ActiveLabTabSnapshot {
  mode: 'notebook' | 'er';
  title: string;
  erConnectionId?: string | null;
}

let activeLiveBridgeController: CodeLabLiveBridgeController | null = null;
let pendingSourceNotebook: CodeLabSourceNotebookIdentity | null = null;
let pendingProfile: ((controller: CodeLabLiveBridgeController) => void) | null =
  null;
let activeLabTabSnapshot: ActiveLabTabSnapshot | null = null;
const labTabListeners = new Set<() => void>();

/**
 * Registers the live Code Lab workspace controller so Agent & MCP tools can
 * directly inspect, edit, execute, and delete cells in the visible notebook
 * pane without brittle fire-and-forget DOM events.
 */
export function registerCodeLabLiveBridge(
  controller: CodeLabLiveBridgeController,
): () => void {
  activeLiveBridgeController = controller;
  if (controller.profileNotebook && pendingProfile) {
    const start = pendingProfile;
    pendingProfile = null;
    start(controller);
  }
  if (pendingSourceNotebook && controller.openSourceNotebook) {
    const notebook = pendingSourceNotebook;
    pendingSourceNotebook = null;
    controller.openSourceNotebook(notebook);
  }
  return () => {
    if (activeLiveBridgeController === controller) {
      activeLiveBridgeController = null;
    }
  };
}

export function getCodeLabLiveBridge(): CodeLabLiveBridgeController | null {
  return activeLiveBridgeController;
}

export function profileCodeLabNotebook(
  request: CodeLabProfileRequest,
  mountEditor: () => void,
): Promise<NotebookPerformanceReport> {
  if (activeLiveBridgeController?.profileNotebook)
    return activeLiveBridgeController.profileNotebook(request);
  if (pendingProfile)
    return Promise.reject(new Error('实验本录制正在等待编辑器启动。'));
  return new Promise((resolve, reject) => {
    const timeout = window.setTimeout(() => {
      pendingProfile = null;
      reject(new Error('编辑器启动超时，请重新录制。'));
    }, 12000);
    pendingProfile = (controller) => {
      window.clearTimeout(timeout);
      void controller.profileNotebook!(request).then(resolve, reject);
    };
    mountEditor();
  });
}

export function openCodeLabSourceNotebook(
  notebook: CodeLabSourceNotebookIdentity,
): boolean {
  if (activeLiveBridgeController?.openSourceNotebook) {
    return activeLiveBridgeController.openSourceNotebook(notebook);
  }
  if (!notebook.fileId) return false;
  pendingSourceNotebook = { fileId: notebook.fileId, tabId: notebook.tabId };
  return true;
}

export function setActiveLabTabSnapshot(
  snapshot: ActiveLabTabSnapshot | null,
): void {
  const prev = activeLabTabSnapshot;
  if (
    prev?.mode === snapshot?.mode &&
    prev?.title === snapshot?.title &&
    (prev?.erConnectionId ?? null) === (snapshot?.erConnectionId ?? null)
  ) {
    return;
  }
  activeLabTabSnapshot = snapshot;
  for (const listener of labTabListeners) {
    listener();
  }
}

export function getActiveLabTabSnapshot(): ActiveLabTabSnapshot | null {
  return activeLabTabSnapshot;
}

export function subscribeActiveLabTabSnapshot(
  listener: () => void,
): () => void {
  labTabListeners.add(listener);
  return () => {
    labTabListeners.delete(listener);
  };
}
