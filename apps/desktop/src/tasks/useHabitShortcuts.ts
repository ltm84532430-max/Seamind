import { useEffect } from 'react';

export interface HabitShortcutHandlers {
  enabled: boolean;
  listNavigationEnabled: boolean;
  onFocusQuickAdd(): void;
  onMoveSelection(delta: -1 | 1): void;
  onEditSelected(): void;
  onToggleCheck(): void;
  onSkipSelected(): void;
  onToggleActive(): void;
  onToggleHelp(): void;
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (target.isContentEditable) return true;
  if (
    target.closest(
      '[contenteditable="true"], [role="dialog"], [role="menu"], :popover-open',
    )
  ) {
    return true;
  }
  return false;
}

export function useHabitShortcuts(handlers: HabitShortcutHandlers): void {
  useEffect(() => {
    if (!handlers.enabled) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.keyCode === 229)
        return;
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (isEditableTarget(event.target)) return;

      const key = event.key;
      if (event.shiftKey && (key === 'A' || key === 'a')) {
        event.preventDefault();
        handlers.onFocusQuickAdd();
        return;
      }
      if (key === '?' || (event.shiftKey && key === '/')) {
        event.preventDefault();
        handlers.onToggleHelp();
        return;
      }

      if (event.shiftKey || !handlers.listNavigationEnabled) return;
      if (key === 'j' || key === 'ArrowDown') {
        event.preventDefault();
        handlers.onMoveSelection(1);
      } else if (key === 'k' || key === 'ArrowUp') {
        event.preventDefault();
        handlers.onMoveSelection(-1);
      } else if (key === 'Enter') {
        if (event.target instanceof HTMLButtonElement) return;
        event.preventDefault();
        handlers.onEditSelected();
      } else if (key === 'e') {
        event.preventDefault();
        handlers.onEditSelected();
      } else if (key === 'd') {
        event.preventDefault();
        handlers.onToggleCheck();
      } else if (key === 'x') {
        event.preventDefault();
        handlers.onSkipSelected();
      } else if (key === 'p') {
        event.preventDefault();
        handlers.onToggleActive();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handlers]);
}
