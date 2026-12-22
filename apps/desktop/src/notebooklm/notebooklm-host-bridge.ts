export interface NotebookHostHandlers {
  onRefreshLibrary: () => Promise<void>;
  onOpenMindmap: (markdown: string, title: string) => void;
  onNotify: (message: string) => void;
}

let activeHandlers: NotebookHostHandlers | null = null;

export function registerNotebookHostHandlers(
  handlers: NotebookHostHandlers | null,
): void {
  activeHandlers = handlers;
}

export function getNotebookHostHandlers(): NotebookHostHandlers | null {
  return activeHandlers;
}
