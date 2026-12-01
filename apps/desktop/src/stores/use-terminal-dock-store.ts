import { create } from 'zustand';
import { readTerminalHeight, TERMINAL_HEIGHT_KEY } from '../app/app-storage';
import type { PendingTerminalRawInput } from '../system/TerminalPanel';

export const TERMINAL_DOCK_KEY = 'seamind:terminal-dock:v1';
export const TERMINAL_WIDTH_KEY = 'seamind:terminal-width:v1';

export interface TerminalCommandRequest {
  id: string;
  language: string;
  source: string;
}

function readTerminalDock(): 'bottom' | 'right' {
  try {
    return localStorage.getItem(TERMINAL_DOCK_KEY) === 'right'
      ? 'right'
      : 'bottom';
  } catch {
    return 'bottom';
  }
}

function readTerminalWidth(): number {
  try {
    return Math.max(
      320,
      Math.min(720, Number(localStorage.getItem(TERMINAL_WIDTH_KEY)) || 440),
    );
  } catch {
    return 440;
  }
}

function safeSetItem(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // ignore storage errors
  }
}

export interface TerminalDockStoreState {
  terminalOpen: boolean;
  terminalDock: 'bottom' | 'right';
  terminalHeight: number;
  terminalWidth: number;
  terminalSplitRatio: number;
  terminalFeedArticleTitle: string;
  terminalCommandConfirmation: TerminalCommandRequest | null;
  pendingTerminalCommand: TerminalCommandRequest | null;
  pendingTerminalRawInput: PendingTerminalRawInput | null;
  runnerTerminalOpen: boolean;
  pendingRunnerCommand: TerminalCommandRequest | null;
  pendingRunnerRawInput: PendingTerminalRawInput | null;

  setTerminalOpen: (open: boolean | ((prev: boolean) => boolean)) => void;
  setTerminalDock: (dock: 'bottom' | 'right', persist?: boolean) => void;
  setTerminalHeight: (height: number, persist?: boolean) => void;
  setTerminalWidth: (width: number, persist?: boolean) => void;
  setTerminalSplitRatio: (ratio: number) => void;
  setTerminalFeedArticleTitle: (title: string) => void;
  setTerminalCommandConfirmation: (req: TerminalCommandRequest | null) => void;
  setPendingTerminalCommand: (req: TerminalCommandRequest | null) => void;
  setPendingTerminalRawInput: (input: PendingTerminalRawInput | null) => void;
  setRunnerTerminalOpen: (open: boolean | ((prev: boolean) => boolean)) => void;
  setPendingRunnerCommand: (req: TerminalCommandRequest | null) => void;
  setPendingRunnerRawInput: (input: PendingTerminalRawInput | null) => void;
}

export const useTerminalDockStore = create<TerminalDockStoreState>((set) => ({
  terminalOpen: false,
  terminalDock: readTerminalDock(),
  terminalHeight: readTerminalHeight(),
  terminalWidth: readTerminalWidth(),
  terminalSplitRatio: 0.5,
  terminalFeedArticleTitle: '',
  terminalCommandConfirmation: null,
  pendingTerminalCommand: null,
  pendingTerminalRawInput: null,
  runnerTerminalOpen: false,
  pendingRunnerCommand: null,
  pendingRunnerRawInput: null,

  setTerminalOpen: (openOrUpdater) =>
    set((state) => ({
      terminalOpen:
        typeof openOrUpdater === 'function'
          ? openOrUpdater(state.terminalOpen)
          : openOrUpdater,
    })),

  setTerminalDock: (dock, persist = true) => {
    if (persist) safeSetItem(TERMINAL_DOCK_KEY, dock);
    set({ terminalDock: dock });
  },

  setTerminalHeight: (height, persist = false) => {
    const clamped = Math.max(160, Math.min(900, Math.round(height)));
    if (persist) safeSetItem(TERMINAL_HEIGHT_KEY, String(clamped));
    set({ terminalHeight: clamped });
  },

  setTerminalWidth: (width, persist = false) => {
    const clamped = Math.max(320, Math.min(720, Math.round(width)));
    if (persist) safeSetItem(TERMINAL_WIDTH_KEY, String(clamped));
    set({ terminalWidth: clamped });
  },

  setTerminalSplitRatio: (terminalSplitRatio) => set({ terminalSplitRatio }),
  setTerminalFeedArticleTitle: (terminalFeedArticleTitle) =>
    set({ terminalFeedArticleTitle }),
  setTerminalCommandConfirmation: (terminalCommandConfirmation) =>
    set({ terminalCommandConfirmation }),
  setPendingTerminalCommand: (pendingTerminalCommand) =>
    set({ pendingTerminalCommand }),
  setPendingTerminalRawInput: (pendingTerminalRawInput) =>
    set({ pendingTerminalRawInput }),
  setRunnerTerminalOpen: (openOrUpdater) =>
    set((state) => ({
      runnerTerminalOpen:
        typeof openOrUpdater === 'function'
          ? openOrUpdater(state.runnerTerminalOpen)
          : openOrUpdater,
    })),
  setPendingRunnerCommand: (pendingRunnerCommand) =>
    set({ pendingRunnerCommand }),
  setPendingRunnerRawInput: (pendingRunnerRawInput) =>
    set({ pendingRunnerRawInput }),
}));
