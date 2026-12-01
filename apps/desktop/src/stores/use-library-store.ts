import { create } from 'zustand';
import type { LibrarySnapshot, MapDocument } from '../library/library';

export interface LibraryStoreState {
  snapshot: LibrarySnapshot | null;
  mindmapDocuments: MapDocument[];
  query: string;
  categoryFilter: string;
  busy: boolean;
  error: string;
  saveMessage: string;

  setSnapshot: (snapshot: LibrarySnapshot | null) => void;
  setMindmapDocuments: (docs: MapDocument[]) => void;
  setQuery: (query: string) => void;
  setCategoryFilter: (category: string) => void;
  setBusy: (busy: boolean) => void;
  setError: (error: string) => void;
  setSaveMessage: (message: string) => void;
}

export const useLibraryStore = create<LibraryStoreState>((set) => ({
  snapshot: null,
  mindmapDocuments: [],
  query: '',
  categoryFilter: '',
  busy: false,
  error: '',
  saveMessage: '正在初始化文件库…',

  setSnapshot: (snapshot) => set({ snapshot }),
  setMindmapDocuments: (mindmapDocuments) => set({ mindmapDocuments }),
  setQuery: (query) => set({ query }),
  setCategoryFilter: (categoryFilter) => set({ categoryFilter }),
  setBusy: (busy) => set({ busy }),
  setError: (error) => set({ error }),
  setSaveMessage: (saveMessage) => set({ saveMessage }),
}));
