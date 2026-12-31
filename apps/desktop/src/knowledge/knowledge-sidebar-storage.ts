import {
  clampKnowledgeSidebarWidth,
  KNOWLEDGE_SIDEBAR_DEFAULT_WIDTH,
} from '../workbench/workbench-pane-resize';

export const SIDEBAR_WIDTH_STORAGE_KEY = 'seamind.knowledge.sidebarWidth';
export const SIDEBAR_COLLAPSED_STORAGE_KEY =
  'seamind.knowledge.sidebarCollapsed';
export const DEFAULT_SIDEBAR_WIDTH = KNOWLEDGE_SIDEBAR_DEFAULT_WIDTH;

export function readKnowledgeSidebarWidth(): number {
  try {
    const raw = localStorage.getItem(SIDEBAR_WIDTH_STORAGE_KEY);
    if (!raw) return DEFAULT_SIDEBAR_WIDTH;
    const parsed = Number(raw);
    return Number.isFinite(parsed)
      ? clampKnowledgeSidebarWidth(parsed)
      : DEFAULT_SIDEBAR_WIDTH;
  } catch {
    return DEFAULT_SIDEBAR_WIDTH;
  }
}

export function readKnowledgeSidebarCollapsed(): boolean {
  try {
    return localStorage.getItem(SIDEBAR_COLLAPSED_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}
