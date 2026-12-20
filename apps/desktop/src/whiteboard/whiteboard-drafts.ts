import type { WhiteboardDocument } from './whiteboard-types';

export interface WhiteboardDraft {
  boardId: string;
  baseUpdatedAt: number;
  token: string;
  savedAt?: number;
  deferred?: boolean;
  scene: WhiteboardDocument;
}

const STORE = 'drafts';
const RECOVERY = 'recoveries';
const LIBRARY = 'templates';
let database: Promise<IDBDatabase> | undefined;

function openDrafts() {
  return (database ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('seamind-whiteboard-drafts', 3);
    request.onupgradeneeded = (event) => {
      if (event.oldVersion < 1)
        request.result.createObjectStore(STORE, { keyPath: 'boardId' });
      if (event.oldVersion < 2)
        request.result.createObjectStore(LIBRARY, { keyPath: 'id' });
      const recovery = request.result.createObjectStore(RECOVERY, {
        keyPath: ['boardId', 'token'],
      });
      recovery.createIndex('byBoard', 'boardId');
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => {
        db.close();
        database = undefined;
      };
      resolve(db);
    };
    request.onerror = () => reject(request.error);
    request.onblocked = () =>
      reject(new Error('白板草稿存储正在被其他窗口占用。'));
  }).catch((error) => {
    database = undefined;
    throw error;
  }));
}

// Claim any interrupted edit before allowing new writes to the same board.
// The transfer and read share one transaction, including for pre-v3 drafts.
async function withDrafts<T>(
  action: (
    working: IDBObjectStore,
    history: IDBObjectStore,
    finish: (result: T) => void,
  ) => void,
): Promise<T> {
  const db = await openDrafts();
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction([STORE, RECOVERY], 'readwrite');
    let value: T;
    tx.oncomplete = () => resolve(value);
    tx.onabort = () => reject(tx.error ?? new Error('无法更新白板草稿'));
    action(tx.objectStore(STORE), tx.objectStore(RECOVERY), (result) => {
      value = result;
    });
  });
}

export function collectWhiteboardDrafts(
  boardId: string,
): Promise<WhiteboardDraft[]> {
  return withDrafts((working, history, finish) => {
    const read = working.get(boardId);
    read.onsuccess = () => {
      if (read.result) {
        history.put(read.result);
        working.delete(boardId);
      }
      const archived = history.index('byBoard').getAll(boardId);
      archived.onsuccess = () => finish(archived.result);
    };
  });
}

export function deferWhiteboardDraft(boardId: string, token: string) {
  return withDrafts<void>((_, history) => {
    const read = history.get([boardId, token]);
    read.onsuccess = () => {
      if (read.result) history.put({ ...read.result, deferred: true });
    };
  });
}

async function updateStore(
  store: string,
  update: (items: IDBObjectStore) => void,
) {
  const db = await openDrafts();
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction(store, 'readwrite');
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error);
    update(tx.objectStore(store));
  });
}

export function writeWhiteboardDraft(draft: WhiteboardDraft) {
  return withDrafts<void>((working, history) => {
    const read = working.get(draft.boardId);
    read.onsuccess = () => {
      const previous: WhiteboardDraft | undefined = read.result;
      // Never overwrite the pending checkpoint of another window.
      if (
        previous &&
        previous.token.split(':')[0] !== draft.token.split(':')[0]
      ) {
        history.put(previous);
      }
      working.put(draft);
    };
  });
}

/** An older save acknowledgement cannot delete a newer draft. */
export function removeWhiteboardDraft(boardId: string, token?: string) {
  return withDrafts<void>((working, history) => {
    if (!token) {
      working.delete(boardId);
      const keys = history.index('byBoard').getAllKeys(boardId);
      keys.onsuccess = () => keys.result.forEach((key) => history.delete(key));
      return;
    }
    history.delete([boardId, token]);
    const request = working.get(boardId);
    request.onsuccess = () => {
      if (request.result?.token === token) working.delete(boardId);
    };
  });
}

export interface WhiteboardLibraryItem {
  id: string;
  title: string;
  scene: WhiteboardDocument;
}

export async function listWhiteboardLibrary() {
  const db = await openDrafts();
  return new Promise<WhiteboardLibraryItem[]>((resolve, reject) => {
    const request = db.transaction(LIBRARY).objectStore(LIBRARY).getAll();
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export function saveWhiteboardLibraryItem(item: WhiteboardLibraryItem) {
  return updateStore(LIBRARY, (store) => {
    store.put(item);
  });
}

export function deleteWhiteboardLibraryItem(id: string) {
  return updateStore(LIBRARY, (store) => {
    store.delete(id);
  });
}
