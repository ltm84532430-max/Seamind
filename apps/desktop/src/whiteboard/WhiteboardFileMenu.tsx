import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react';
import {
  IconBackupFile,
  IconChevronDown,
  IconCopyImage,
  IconDoc,
  IconExchange,
  IconImage,
  IconImportFile,
  IconSelectionBox,
} from './WhiteboardIcons';

export type WhiteboardFileExportFormat =
  'svg' | 'png' | 'clipboard' | 'backup' | 'excalidraw';

export interface WhiteboardFileMenuProps {
  hasDoc: boolean;
  selectedCount: number;
  onImportFile: () => void;
  onExport: (
    format: WhiteboardFileExportFormat,
    selection?: boolean,
  ) => boolean | Promise<boolean> | void;
}

export function WhiteboardFileMenu({
  hasDoc,
  selectedCount,
  onImportFile,
  onExport,
}: WhiteboardFileMenuProps) {
  const menuId = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const openedByKeyboardRef = useRef(false);
  const feedbackTimerRef = useRef<number | null>(null);
  const [open, setOpen] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  useEffect(
    () => () => {
      if (feedbackTimerRef.current !== null) {
        window.clearTimeout(feedbackTimerRef.current);
      }
    },
    [],
  );

  const flashFeedback = (label: string) => {
    setFeedback(label);
    if (feedbackTimerRef.current !== null) {
      window.clearTimeout(feedbackTimerRef.current);
    }
    feedbackTimerRef.current = window.setTimeout(() => {
      setFeedback(null);
      feedbackTimerRef.current = null;
    }, 1700);
  };

  const hasSelection = selectedCount > 0;
  const canExportAll = hasDoc;
  const canExportSelection = hasDoc && hasSelection;

  useLayoutEffect(() => {
    const button = triggerRef.current;
    const menu = panelRef.current;
    if (!button || !menu) return;

    let resize: ResizeObserver | null = null;

    const place = () => {
      const rect = button.getBoundingClientRect();
      const { clientWidth: width, clientHeight: height } =
        document.documentElement;
      const menuW = menu.offsetWidth;
      const menuH = menu.offsetHeight;
      const left = Math.max(8, Math.min(rect.left, width - menuW - 8));
      const top =
        rect.bottom + menuH + 12 <= height
          ? rect.bottom + 5
          : rect.top - menuH - 5;
      menu.style.left = `${left}px`;
      menu.style.top = `${Math.max(8, Math.min(top, height - menuH - 8))}px`;
    };

    const stop = () => {
      resize?.disconnect();
      resize = null;
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };

    const onToggle = () => {
      const isOpen = menu.matches(':popover-open');
      setOpen(isOpen);
      stop();
      if (!isOpen) {
        openedByKeyboardRef.current = false;
        return;
      }
      place();
      resize = new ResizeObserver(place);
      resize.observe(menu);
      window.addEventListener('resize', place);
      window.addEventListener('scroll', place, true);

      if (openedByKeyboardRef.current) {
        menu
          .querySelector<HTMLButtonElement>('[role="menuitem"]:not(:disabled)')
          ?.focus({ preventScroll: true });
      } else {
        menu.focus({ preventScroll: true });
      }
      openedByKeyboardRef.current = false;
    };

    menu.addEventListener('toggle', onToggle);
    return () => {
      menu.removeEventListener('toggle', onToggle);
      stop();
    };
  }, []);

  const closeMenu = (restoreFocus = false) => {
    panelRef.current?.hidePopover();
    if (restoreFocus) {
      triggerRef.current?.focus({ preventScroll: true });
    }
  };

  const toggleMenu = (byKeyboard: boolean) => {
    const menu = panelRef.current;
    if (!menu) return;
    if (menu.matches(':popover-open')) {
      closeMenu(byKeyboard);
      return;
    }
    openedByKeyboardRef.current = byKeyboard;
    menu.showPopover();
  };

  const handleTriggerKeyDown = (
    event: ReactKeyboardEvent<HTMLButtonElement>,
  ) => {
    if (
      event.key === 'ArrowDown' ||
      event.key === 'Enter' ||
      event.key === ' '
    ) {
      event.preventDefault();
      toggleMenu(true);
    }
  };

  const handleMenuKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      closeMenu(true);
      return;
    }

    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
      return;
    }

    const items = Array.from(
      event.currentTarget.querySelectorAll<HTMLButtonElement>(
        '[role="menuitem"]:not(:disabled)',
      ),
    );
    if (!items.length) return;

    event.preventDefault();
    const currentIdx = items.indexOf(
      document.activeElement as HTMLButtonElement,
    );
    let nextIdx = 0;
    if (event.key === 'Home') {
      nextIdx = 0;
    } else if (event.key === 'End') {
      nextIdx = items.length - 1;
    } else if (event.key === 'ArrowDown') {
      nextIdx = currentIdx < 0 ? 0 : (currentIdx + 1) % items.length;
    } else {
      nextIdx =
        currentIdx < 0
          ? items.length - 1
          : (currentIdx - 1 + items.length) % items.length;
    }
    items[nextIdx]?.focus({ preventScroll: true });
  };

  const runExport = (format: WhiteboardFileExportFormat, selection = false) => {
    closeMenu(false);
    void Promise.resolve(onExport(format, selection)).then((ok) => {
      if (ok) {
        flashFeedback(format === 'clipboard' ? '已复制' : '已导出');
      }
    });
  };

  const runImport = () => {
    onImportFile();
    closeMenu(false);
  };

  return (
    <div className="wb-file-menu-wrap">
      <button
        ref={triggerRef}
        type="button"
        className={`wb-tool-btn wb-file-menu-trigger${open ? ' is-active' : ''}${feedback ? ' is-feedback' : ''}`}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={menuId}
        aria-label="白板文件导入与导出"
        title="白板文件导入与导出"
        onClick={() => toggleMenu(false)}
        onKeyDown={handleTriggerKeyDown}
      >
        <IconDoc size={13} />
        <span>{feedback ?? '文件'}</span>
        <IconChevronDown size={10} className="wb-file-menu-caret" />
      </button>

      <div
        ref={panelRef}
        id={menuId}
        className="wb-file-menu"
        role="menu"
        tabIndex={-1}
        aria-label="白板文件"
        popover="auto"
        onKeyDown={handleMenuKeyDown}
      >
        <div className="wb-file-menu-section">
          <div className="wb-file-menu-heading">
            <span>导入与备份</span>
          </div>
          <button
            type="button"
            role="menuitem"
            className="wb-file-menu-item"
            onClick={runImport}
          >
            <span className="wb-file-menu-item-lead">
              <IconImportFile size={13.5} className="wb-file-menu-icon" />
              <span className="wb-file-menu-label">导入白板文件…</span>
            </span>
            <span className="wb-file-menu-tag">.json / .excal</span>
          </button>
          <button
            type="button"
            role="menuitem"
            className="wb-file-menu-item"
            disabled={!canExportAll}
            onClick={() => runExport('backup')}
          >
            <span className="wb-file-menu-item-lead">
              <IconBackupFile size={13.5} className="wb-file-menu-icon" />
              <span className="wb-file-menu-label">导出可编辑备份</span>
            </span>
            <span className="wb-file-menu-tag">.smboard</span>
          </button>
          <button
            type="button"
            role="menuitem"
            className="wb-file-menu-item"
            disabled={!canExportAll}
            onClick={() => runExport('excalidraw')}
          >
            <span className="wb-file-menu-item-lead">
              <IconExchange size={13.5} className="wb-file-menu-icon" />
              <span className="wb-file-menu-label">导出 Excalidraw</span>
            </span>
            <span className="wb-file-menu-tag">.excalidraw</span>
          </button>
        </div>

        <div className="wb-file-menu-sep" role="separator" />

        <div className="wb-file-menu-section">
          <div className="wb-file-menu-heading">
            <span>导出图像</span>
            <span
              className={`wb-file-menu-scope-badge${hasSelection ? ' is-selected' : ''}`}
            >
              {hasSelection ? `已选 ${selectedCount} 项` : '未选元素'}
            </span>
          </div>

          <div
            className={`wb-file-menu-format-row${!canExportAll ? ' is-disabled' : ''}`}
          >
            <span className="wb-file-menu-item-lead">
              <IconImage size={13.5} className="wb-file-menu-icon" />
              <span className="wb-file-menu-label">导出全图</span>
            </span>
            <div className="wb-file-menu-format-actions">
              <button
                type="button"
                role="menuitem"
                className="wb-file-format-pill"
                disabled={!canExportAll}
                aria-label="导出全图 SVG"
                title="导出整张白板为矢量 SVG"
                onClick={() => runExport('svg', false)}
              >
                SVG
              </button>
              <button
                type="button"
                role="menuitem"
                className="wb-file-format-pill"
                disabled={!canExportAll}
                aria-label="导出全图 PNG"
                title="导出整张白板为高清 PNG"
                onClick={() => runExport('png', false)}
              >
                PNG
              </button>
            </div>
          </div>

          <div
            className={`wb-file-menu-format-row${!canExportSelection ? ' is-disabled' : ''}`}
          >
            <span className="wb-file-menu-item-lead">
              <IconSelectionBox size={13.5} className="wb-file-menu-icon" />
              <span className="wb-file-menu-label">导出选区</span>
            </span>
            <div className="wb-file-menu-format-actions">
              <button
                type="button"
                role="menuitem"
                className="wb-file-format-pill"
                disabled={!canExportSelection}
                aria-label="导出选区 SVG"
                title={
                  canExportSelection
                    ? `导出当前已选 ${selectedCount} 项为矢量 SVG`
                    : '请先在画布中选中至少一个元素'
                }
                onClick={() => runExport('svg', true)}
              >
                SVG
              </button>
              <button
                type="button"
                role="menuitem"
                className="wb-file-format-pill"
                disabled={!canExportSelection}
                aria-label="导出选区 PNG"
                title={
                  canExportSelection
                    ? `导出当前已选 ${selectedCount} 项为高清 PNG`
                    : '请先在画布中选中至少一个元素'
                }
                onClick={() => runExport('png', true)}
              >
                PNG
              </button>
            </div>
          </div>
        </div>

        <div className="wb-file-menu-sep" role="separator" />

        <div className="wb-file-menu-section">
          <button
            type="button"
            role="menuitem"
            className="wb-file-menu-item"
            disabled={!canExportAll}
            onClick={() => runExport('clipboard', hasSelection)}
          >
            <span className="wb-file-menu-item-lead">
              <IconCopyImage size={13.5} className="wb-file-menu-icon" />
              <span className="wb-file-menu-label">复制为图片</span>
            </span>
            <span className="wb-file-menu-tag">
              {hasSelection ? '选区 PNG' : '全图 PNG'}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}
