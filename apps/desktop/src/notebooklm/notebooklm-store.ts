import { create } from 'zustand';
import type {
  LocalNotebookAudio,
  NotebookSummary,
  PendingNotebookSource,
} from './types';

const PROFILE_KEY = 'seamind:notebooklm-profile:v1';
const AUDIOS_KEY = 'seamind:notebooklm-audios:v1';

export type NotebookModalTab = 'notebooks' | 'send' | 'studio' | 'mcp';

function readStoredProfile(): string {
  try {
    return localStorage.getItem(PROFILE_KEY) ?? '';
  } catch {
    return '';
  }
}

function readStoredAudios(): LocalNotebookAudio[] {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(AUDIOS_KEY) ?? '[]');
    if (!Array.isArray(raw)) return [];
    return raw.filter(
      (item): item is LocalNotebookAudio =>
        Boolean(item) &&
        typeof item === 'object' &&
        typeof (item as LocalNotebookAudio).localPath === 'string' &&
        typeof (item as LocalNotebookAudio).title === 'string',
    );
  } catch {
    return [];
  }
}

function writeStoredAudios(items: LocalNotebookAudio[]): void {
  try {
    localStorage.setItem(AUDIOS_KEY, JSON.stringify(items.slice(0, 40)));
  } catch {
    // ignore storage quota errors
  }
}

export interface NotebookLmStoreState {
  modalOpen: boolean;
  activeTab: NotebookModalTab;
  pendingSource: PendingNotebookSource | null;
  profile: string;
  selectedNotebookId: string | null;
  lastModalWrite?:
    | { profile: string; section: 'notebook'; notebook: NotebookSummary }
    | {
        profile: string;
        notebookId: string;
        section: 'sources' | 'artifacts';
      };
  downloadedAudios: LocalNotebookAudio[];

  openHub: (tab?: NotebookModalTab) => void;
  openSendDialog: (source: PendingNotebookSource) => void;
  closeModal: () => void;
  setActiveTab: (tab: NotebookModalTab) => void;
  setProfile: (profile: string) => void;
  setSelectedNotebookId: (id: string | null) => void;
  clearPendingSource: () => void;
  recordDownloadedAudio: (audio: LocalNotebookAudio) => void;
}

export const useNotebookLmStore = create<NotebookLmStoreState>((set) => ({
  modalOpen: false,
  activeTab: 'notebooks',
  pendingSource: null,
  profile: readStoredProfile(),
  selectedNotebookId: null,
  downloadedAudios: readStoredAudios(),

  openHub: (tab = 'notebooks') =>
    set({
      modalOpen: true,
      activeTab: tab,
    }),

  openSendDialog: (source) =>
    set({
      modalOpen: true,
      activeTab: 'send',
      pendingSource: source,
    }),

  closeModal: () =>
    set({
      modalOpen: false,
    }),

  setActiveTab: (tab) => set({ activeTab: tab }),

  setProfile: (profile) => {
    try {
      localStorage.setItem(PROFILE_KEY, profile);
    } catch {
      // ignore storage errors
    }
    set({ profile });
  },

  setSelectedNotebookId: (id) => set({ selectedNotebookId: id }),

  clearPendingSource: () => set({ pendingSource: null }),

  recordDownloadedAudio: (audio) =>
    set((state) => {
      const next = [
        audio,
        ...state.downloadedAudios.filter(
          (a) => a.localPath !== audio.localPath,
        ),
      ].slice(0, 40);
      writeStoredAudios(next);
      return { downloadedAudios: next };
    }),
}));
