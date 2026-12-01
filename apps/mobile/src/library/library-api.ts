import { invoke } from '@tauri-apps/api/core';
import {
  newNoteId,
  normalizeTags,
  sanitizeCategory,
  seedLibrary,
  stripLibraryHeader,
  type LibraryList,
  type OpenedNote,
  type SaveNoteInput,
} from './library-model';

const STORAGE_KEY = 'seamind.mobile.library.v1';

export function libraryUsesFiles(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

export function libraryStorageLabel(): string {
  return libraryUsesFiles()
    ? 'Markdown 存在本机应用目录'
    : '浏览器预览，存在本地存储';
}

function readLocal(): OpenedNote[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      const seeded = seedLibrary();
      localStorage.setItem(STORAGE_KEY, JSON.stringify(seeded));
      return seeded;
    }
    const parsed = JSON.parse(raw) as OpenedNote[];
    return Array.isArray(parsed) ? parsed : seedLibrary();
  } catch {
    return seedLibrary();
  }
}

function writeLocal(notes: OpenedNote[]) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(notes));
}

function matches(note: OpenedNote, query: string): boolean {
  const needle = query.trim().toLowerCase();
  if (!needle) return true;
  return [
    note.document.title,
    note.document.category,
    note.document.tags.join('\n'),
    note.markdown,
  ]
    .join('\n')
    .toLowerCase()
    .includes(needle);
}

function localList(query?: string | null): LibraryList {
  const notes = readLocal().sort(
    (left, right) => right.document.updatedAt - left.document.updatedAt,
  );
  const categories = [
    ...new Set(
      notes
        .map((note) => note.document.category)
        .filter((category) => category),
    ),
  ].sort();
  return {
    categories,
    documents: notes
      .filter((note) => matches(note, query ?? ''))
      .map((note) => note.document),
  };
}

function localOpen(id: string): OpenedNote {
  const note = readLocal().find((item) => item.document.id === id);
  if (!note) throw new Error('找不到这篇文库文件。');
  return note;
}

function localSave(input: SaveNoteInput): OpenedNote['document'] {
  const category = sanitizeCategory(input.category);
  const notes = readLocal();
  const existing = input.id
    ? notes.find((note) => note.document.id === input.id)
    : undefined;
  const id = existing?.document.id ?? input.id ?? newNoteId();
  const title = input.title.trim().slice(0, 80) || '未命名';
  const document = {
    id,
    relativePath: category ? `${category}/${id}.md` : `${id}.md`,
    title,
    category,
    kind: input.kind,
    mapType:
      input.mapType.trim().slice(0, 24) ||
      (input.kind === 'doc' ? '文档' : '通用'),
    tags: normalizeTags(input.tags),
    updatedAt: Date.now(),
  };
  const next = existing
    ? notes.map((note) =>
        note.document.id === id
          ? { document, markdown: stripLibraryHeader(input.markdown) }
          : note,
      )
    : [{ document, markdown: stripLibraryHeader(input.markdown) }, ...notes];
  writeLocal(next);
  return document;
}

export const libraryApi = {
  list(query?: string): Promise<LibraryList> {
    if (libraryUsesFiles()) {
      return invoke<LibraryList>('mobile_library_list', {
        query: query?.trim() || null,
      });
    }
    return Promise.resolve(localList(query));
  },
  open(id: string): Promise<OpenedNote> {
    if (libraryUsesFiles())
      return invoke<OpenedNote>('mobile_library_open', { id });
    return Promise.resolve(localOpen(id));
  },
  save(input: SaveNoteInput) {
    if (libraryUsesFiles()) {
      return invoke<OpenedNote['document']>('mobile_library_save', { input });
    }
    return Promise.resolve(localSave(input));
  },
  remove(id: string): Promise<void> {
    if (libraryUsesFiles())
      return invoke<void>('mobile_library_delete', { id });
    writeLocal(readLocal().filter((note) => note.document.id !== id));
    return Promise.resolve();
  },
};
