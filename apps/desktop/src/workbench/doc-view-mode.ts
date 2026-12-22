export type DocViewMode = 'edit' | 'read';

const storageKey = 'seamind.docWorkbench.viewMode';

export function readStoredViewMode(): DocViewMode {
  try {
    // Keep existing source-mode preferences. Retired split views open in reading mode.
    return localStorage.getItem(storageKey) === 'edit' ? 'edit' : 'read';
  } catch {
    return 'read';
  }
}

export function writeStoredViewMode(mode: DocViewMode): void {
  try {
    localStorage.setItem(storageKey, mode);
  } catch {
    // Preferences are optional when local storage is unavailable.
  }
}
