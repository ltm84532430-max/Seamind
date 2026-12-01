import { create } from 'zustand';

export interface ModalStoreState {
  settingsOpen: boolean;
  categoryDialogOpen: boolean;
  categoryDraft: string;
  historyOpen: boolean;
  generationDialogOpen: boolean;
  bookDropKind: 'epub' | 'books' | null;

  setSettingsOpen: (open: boolean) => void;
  setCategoryDialogOpen: (open: boolean) => void;
  setCategoryDraft: (draft: string) => void;
  setHistoryOpen: (open: boolean) => void;
  setGenerationDialogOpen: (open: boolean) => void;
  setBookDropKind: (kind: 'epub' | 'books' | null) => void;
}

export const useModalStore = create<ModalStoreState>((set) => ({
  settingsOpen: false,
  categoryDialogOpen: false,
  categoryDraft: '',
  historyOpen: false,
  generationDialogOpen: false,
  bookDropKind: null,

  setSettingsOpen: (settingsOpen) => set({ settingsOpen }),
  setCategoryDialogOpen: (categoryDialogOpen) => set({ categoryDialogOpen }),
  setCategoryDraft: (categoryDraft) => set({ categoryDraft }),
  setHistoryOpen: (historyOpen) => set({ historyOpen }),
  setGenerationDialogOpen: (generationDialogOpen) =>
    set({ generationDialogOpen }),
  setBookDropKind: (bookDropKind) => set({ bookDropKind }),
}));
