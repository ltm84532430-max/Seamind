export interface AgentConversationSummary {
  workspace: string;
  id: string;
  title: string;
  updatedAt: number;
  studyPath?: string;
}

export interface AgentConversationTurn {
  id: string;
  prompt: string;
  reply: string;
  engine: string;
  status: 'completed' | 'interrupted' | 'failed';
  startedAt: number;
  finishedAt?: number;
}

export interface AgentConversation extends AgentConversationSummary {
  turns: AgentConversationTurn[];
}

export interface DocumentStudyProgress {
  workspace: string;
  pathId: string;
  documentId: string;
  status: 'studying' | 'review' | 'completed';
  note: string;
  updatedAt: number;
  conversationId?: string;
  previous?: Array<
    Pick<
      DocumentStudyProgress,
      'status' | 'note' | 'updatedAt' | 'conversationId'
    >
  >;
}

export const AGENT_CONVERSATIONS_CHANGED =
  'seamind:agent-conversations-changed';
export const STUDY_PROGRESS_CHANGED = 'seamind:document-study-progress-changed';

let databasePromise: Promise<IDBDatabase> | undefined;

function openDatabase(): Promise<IDBDatabase> {
  if (databasePromise) return databasePromise;
  databasePromise = new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('seamind-agent-local', 1);
    request.onupgradeneeded = () => {
      const database = request.result;
      database.createObjectStore('conversations', {
        keyPath: ['workspace', 'id'],
      });
      const summaries = database.createObjectStore('conversationSummaries', {
        keyPath: ['workspace', 'id'],
      });
      summaries.createIndex('workspace', 'workspace');
      const progress = database.createObjectStore('studyProgress', {
        keyPath: ['workspace', 'pathId', 'documentId'],
      });
      progress.createIndex('path', ['workspace', 'pathId']);
    };
    request.onsuccess = () => {
      const database = request.result;
      database.onversionchange = () => {
        database.close();
        databasePromise = undefined;
      };
      resolve(database);
    };
    request.onerror = () => reject(request.error);
  }).catch((error: unknown) => {
    databasePromise = undefined;
    throw error;
  });
  return databasePromise;
}

function readResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function transactionDone(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = () =>
      reject(transaction.error ?? new Error('本地保存已中断'));
  });
}

export async function loadAgentConversation(
  workspace: string,
  id: string,
): Promise<AgentConversation | undefined> {
  const database = await openDatabase();
  return readResult(
    database
      .transaction('conversations')
      .objectStore('conversations')
      .get([workspace, id]),
  );
}

export async function listAgentConversations(
  workspace: string,
): Promise<AgentConversationSummary[]> {
  const database = await openDatabase();
  const summaries: AgentConversationSummary[] = await readResult(
    database
      .transaction('conversationSummaries')
      .objectStore('conversationSummaries')
      .index('workspace')
      .getAll(workspace),
  );
  return summaries.sort((left, right) => right.updatedAt - left.updatedAt);
}

export async function saveAgentConversation(
  conversation: AgentConversation,
): Promise<void> {
  const database = await openDatabase();
  const transaction = database.transaction(
    ['conversations', 'conversationSummaries'],
    'readwrite',
  );
  const done = transactionDone(transaction);
  const { turns, ...summary } = conversation;
  const store = transaction.objectStore('conversations');
  const summaries = transaction.objectStore('conversationSummaries');
  const key = [summary.workspace, summary.id];
  if (turns.length) {
    const request = store.get(key);
    request.onsuccess = () => {
      const existing: AgentConversation | undefined = request.result;
      const byId = new Map(existing?.turns.map((turn) => [turn.id, turn]));
      for (const turn of turns) byId.set(turn.id, turn);
      const nextSummary = {
        ...summary,
        updatedAt: Math.max(summary.updatedAt, existing?.updatedAt ?? 0),
      };
      const ordered = [...byId.values()].sort(
        (a, b) => a.startedAt - b.startedAt,
      );
      store.put({ ...nextSummary, turns: ordered });
      summaries.put(nextSummary);
    };
  } else {
    store.delete(key);
    summaries.delete(key);
  }
  await done;
  window.dispatchEvent(
    new CustomEvent(AGENT_CONVERSATIONS_CHANGED, { detail: summary.workspace }),
  );
}

export async function readDocumentStudyProgress(
  workspace: string,
  pathId: string,
): Promise<DocumentStudyProgress[]> {
  const database = await openDatabase();
  return readResult(
    database
      .transaction('studyProgress')
      .objectStore('studyProgress')
      .index('path')
      .getAll([workspace, pathId]),
  );
}

export async function saveDocumentStudyProgress(
  progress: DocumentStudyProgress,
): Promise<void> {
  const database = await openDatabase();
  const transaction = database.transaction('studyProgress', 'readwrite');
  const done = transactionDone(transaction);
  const store = transaction.objectStore('studyProgress');
  const request = store.get([
    progress.workspace,
    progress.pathId,
    progress.documentId,
  ]);
  request.onsuccess = () => {
    const existing: DocumentStudyProgress | undefined = request.result;
    if (existing?.status === progress.status && existing.note === progress.note)
      return;
    const previous = existing
      ? [
          ...(existing.previous ?? []),
          {
            status: existing.status,
            note: existing.note,
            updatedAt: existing.updatedAt,
            conversationId: existing.conversationId,
          },
        ]
      : [];
    store.put({ ...progress, previous });
  };
  await done;
  window.dispatchEvent(
    new CustomEvent(STUDY_PROGRESS_CHANGED, { detail: progress.pathId }),
  );
}
