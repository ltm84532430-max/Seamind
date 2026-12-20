import { useEffect } from 'react';

export interface TaskShortcutHandlers {
  enabled: boolean;
  onFocusQuickAdd(): void;
  onMoveSelection(delta: -1 | 1): void;
  onOpenSelected(): void;
  onToggleDone(): void;
  onToggleTimer(): void;
  onQuickAddSubtask(): void;
  onEditEstimate(): void;
  onEnterFocus(): void;
  onGoToday(): void;
  onGoPlanner(): void;
  onGoCalendar(): void;
  onToggleHelp(): void;
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (target.isContentEditable) return true;
  if (
    target.closest(
      '[contenteditable="true"], [role="dialog"], [role="menu"], .t-inline-subtask',
    )
  )
    return true;
  return false;
}

export function useTaskShortcuts(handlers: TaskShortcutHandlers): void {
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
      if (event.shiftKey && (key === 'T' || key === 't')) {
        event.preventDefault();
        handlers.onGoToday();
        return;
      }
      if (event.shiftKey && (key === 'L' || key === 'l')) {
        event.preventDefault();
        handlers.onGoPlanner();
        return;
      }
      if (event.shiftKey && (key === 'S' || key === 's')) {
        event.preventDefault();
        handlers.onGoCalendar();
        return;
      }
      if (key === 'F' && event.shiftKey) {
        event.preventDefault();
        handlers.onEnterFocus();
        return;
      }
      if (key === '?' || (event.shiftKey && key === '/')) {
        event.preventDefault();
        handlers.onToggleHelp();
        return;
      }

      if (event.shiftKey) return;
      if (key === 'j' || key === 'ArrowDown') {
        event.preventDefault();
        handlers.onMoveSelection(1);
      } else if (key === 'k' || key === 'ArrowUp') {
        event.preventDefault();
        handlers.onMoveSelection(-1);
      } else if (key === 'Enter') {
        // Let focused buttons handle their own Enter
        if (event.target instanceof HTMLButtonElement) return;
        event.preventDefault();
        handlers.onOpenSelected();
      } else if (key === 'd') {
        event.preventDefault();
        handlers.onToggleDone();
      } else if (key === 's') {
        event.preventDefault();
        handlers.onToggleTimer();
      } else if (key === 'a') {
        event.preventDefault();
        handlers.onQuickAddSubtask();
      } else if (key === 't') {
        event.preventDefault();
        handlers.onEditEstimate();
      } else if (key === 'f') {
        event.preventDefault();
        handlers.onEnterFocus();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handlers]);
}
