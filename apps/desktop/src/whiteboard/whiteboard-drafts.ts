import type { WhiteboardDocument } from './whiteboard-types';

export interface WhiteboardDraft {
  boardId: string;
  baseUpdatedAt: number;
  token: string;
  scene: WhiteboardDocument;
}

const STORE = 'drafts';
const LIBRARY = 'templates';
let database: Promise<IDBDatabase> | undefined;

function openDrafts() {
  return (database ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('seamind-whiteboard-drafts', 2);
    request.onupgradeneeded = (event) => {
      if (event.oldVersion < 1)
        request.result.createObjectStore(STORE, { keyPath: 'boardId' });
      request.result.createObjectStore(LIBRARY, { keyPath: 'id' });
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

export async function readWhiteboardDraft(boardId: string) {
  const db = await openDrafts();
  return new Promise<WhiteboardDraft | undefined>((resolve, reject) => {
    const request = db.transaction(STORE).objectStore(STORE).get(boardId);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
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
  return updateStore(STORE, (store) => {
    store.put(draft);
  });
}

/** An older save acknowledgment cannot delete a newer draft. */
export function removeWhiteboardDraft(boardId: string, token?: string) {
  return updateStore(STORE, (store) => {
    if (!token) {
      store.delete(boardId);
      return;
    }
    const request = store.get(boardId);
    request.onsuccess = () => {
      if (request.result?.token === token) store.delete(boardId);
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
