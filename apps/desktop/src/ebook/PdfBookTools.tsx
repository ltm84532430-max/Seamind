import { WorkspaceMenu } from '../components/WorkspaceMenu';
import type { PaperTranslationDisplayMode } from '../literature/PaperPdfPage';
import {
  MAX_SCALE,
  MIN_SCALE,
  type ReaderMode,
  type ZoomMode,
} from '../literature/paper-pdf-layout';
import './pdf-book-tools.css';

const layouts = {
  auto: '自动',
  single: '单页',
  spread: '双页',
  scroll: '连续阅读',
  folio3d: '3D 精装',
} as const;

const fitOptions = {
  fitWidth: '适合宽度',
  fitPage: '适合页面',
} as const;

const translations = {
  sidebar: '侧栏对照',
  overlay: '页内覆盖',
  bilingual: '页内浮卡',
} as const;

const paths = {
  pages: 'M3 4h18v16H3zM12 4v16',
  bookmark: 'M6 3h12v18l-6-4-6 4z',
  translate:
    'M2 6h12M8 3v3m4 0c-1 5-4 9-9 11m2-8c1 3 3 5 6 7m1 5 5-12 5 12m-8-4h6',
  keyboard:
    'M2 5h20v14H2zM5 9h.1M8.5 9h.1M12 9h.1M15.5 9h.1M19 9h.1M5 12h.1M8.5 12h.1M12 12h.1M15.5 12h.1M19 12h.1M8 15h8',
};

function ToolIcon({ name }: { name: keyof typeof paths }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width="16"
      height="16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={paths[name]} />
    </svg>
  );
}

function choices<T extends string>(
  labels: Record<T, string>,
  current: string,
  select: (next: T) => void,
  disabled: boolean,
) {
  return (Object.keys(labels) as T[]).map((value) => (
    <button
      type="button"
      key={value}
      role="menuitemradio"
      aria-checked={value === current}
      disabled={disabled}
      onClick={() => select(value)}
    >
      {labels[value]}
    </button>
  ));
}

interface Props {
  loading: boolean;
  mode: ReaderMode;
  narrowSpread: boolean;
  setMode: (mode: ReaderMode) => void;
  scale: number;
  zoomMode: ZoomMode;
  changeScale: (scale: number) => void;
  chooseFit: (mode: Exclude<ZoomMode, 'manual'>) => void;
  bookmarked: boolean;
  toggleBookmark: () => void;
  translation: PaperTranslationDisplayMode;
  setTranslation: (mode: PaperTranslationDisplayMode) => void;
  toggleBilingual: () => void;
  translatePage: () => void;
  stopLabel: string | null;
  search: () => void;
  previousPage: () => void;
  nextPage: () => void;
}

export function PdfBookTools({
  loading,
  mode,
  narrowSpread,
  setMode,
  scale,
  zoomMode,
  changeScale,
  chooseFit,
  bookmarked,
  toggleBookmark,
  translation,
  setTranslation,
  toggleBilingual,
  translatePage,
  stopLabel,
  search,
  previousPage,
  nextPage,
}: Props) {
  const percent = Math.round(scale * 100) + '%';
  const fit = zoomMode === 'manual' ? '手动缩放' : fitOptions[zoomMode];
  const bookmarkLabel = bookmarked ? '移除书签' : '添加书签';
  const zoomOut = () => changeScale(scale - 0.1);
  const zoomIn = () => changeScale(scale + 0.1);
  const shortcuts = [
    ['搜索', 'Ctrl+F', search, false],
    [bookmarkLabel, 'Ctrl+B', toggleBookmark, loading],
    ['上一页', '←', previousPage, loading],
    ['下一页', '→', nextPage, loading],
    ['缩小', 'Ctrl+−', zoomOut, loading || scale <= MIN_SCALE],
    ['放大', 'Ctrl++', zoomIn, loading || scale >= MAX_SCALE],
  ] as const;

  return (
    <>
      <div className="pdf-book-tool-group">
        <WorkspaceMenu
          label={'页面显示方式 · ' + layouts[mode]}
          align="start"
          triggerClassName="pdf-book-dropdown"
          panelClassName="pdf-book-menu"
          trigger={
            <>
              <ToolIcon name="pages" />
              {layouts[mode]}
            </>
          }
        >
          {choices(layouts, mode, setMode, loading)}
        </WorkspaceMenu>
        <button
          type="button"
          className={mode === 'folio3d' ? 'is-selected' : undefined}
          aria-pressed={mode === 'folio3d'}
          disabled={loading}
          title={
            mode === 'folio3d'
              ? '退出 3D 精装书桌，切回平铺双页'
              : '切换至 3D 实体精装书桌（支持立体翻页与台灯光照）'
          }
          onClick={() => setMode(mode === 'folio3d' ? 'spread' : 'folio3d')}
        >
          <svg
            viewBox="0 0 24 24"
            width="15"
            height="15"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.7"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M2.5 5.5c3-.9 6.3-.5 9.5 1.3 3.2-1.8 6.5-2.2 9.5-1.3v12.8c-3-.9-6.3-.5-9.5 1.3-3.2-1.8-6.5-2.2-9.5-1.3Z" />
            <path d="M12 6.8v12.8" />
          </svg>
          <span className="pdf-book-tool-label">3D 精装</span>
        </button>
        <div className="pdf-book-zoom" role="group" aria-label="页面缩放">
          <button
            type="button"
            aria-label="缩小"
            onClick={zoomOut}
            disabled={loading || scale <= MIN_SCALE}
          >
            −
          </button>
          <WorkspaceMenu
            label={'缩放与适配 · ' + fit + ' · ' + percent}
            trigger={percent}
            align="start"
            triggerClassName="pdf-book-dropdown"
            panelClassName="pdf-book-menu"
          >
            {choices(fitOptions, zoomMode, chooseFit, loading)}
            <button
              type="button"
              role="menuitemradio"
              disabled={loading}
              aria-checked={zoomMode === 'manual' && scale === 1}
              onClick={() => changeScale(1)}
            >
              实际大小 <kbd>100%</kbd>
            </button>
          </WorkspaceMenu>
          <button
            type="button"
            aria-label="放大"
            onClick={zoomIn}
            disabled={loading || scale >= MAX_SCALE}
          >
            +
          </button>
        </div>
      </div>
      <div className="pdf-book-tool-group">
        <button
          type="button"
          aria-pressed={bookmarked}
          disabled={loading}
          title={bookmarkLabel + ' (Ctrl+B)'}
          aria-label={bookmarkLabel}
          onClick={toggleBookmark}
        >
          <ToolIcon name="bookmark" />
          <span className="pdf-book-tool-label">书签</span>
        </button>
        <WorkspaceMenu
          label={
            translation === 'off'
              ? '翻译'
              : '翻译 · ' + translations[translation]
          }
          align="start"
          triggerClassName={
            'pdf-book-dropdown' + (translation !== 'off' ? ' is-selected' : '')
          }
          panelClassName="pdf-book-menu"
          trigger={
            <>
              <ToolIcon name="translate" />
              <span className="pdf-book-tool-label">翻译</span>
            </>
          }
        >
          <button
            type="button"
            role="menuitem"
            disabled={loading}
            onClick={translatePage}
          >
            {stopLabel ?? '翻译本页'}
          </button>
          <button
            type="button"
            role="menuitem"
            disabled={loading}
            onClick={toggleBilingual}
          >
            {translation === 'off' ? '开启双语对照' : '关闭双语对照'}
          </button>
          {translation !== 'off' && (
            <div role="group" aria-label="双语译文显示方式">
              {choices(
                translations,
                translation,
                (mode) => setTranslation(mode),
                loading,
              )}
            </div>
          )}
        </WorkspaceMenu>
        {stopLabel && (
          <button
            type="button"
            className="pdf-book-stop"
            onClick={translatePage}
          >
            {stopLabel}
          </button>
        )}
      </div>
      {narrowSpread && (
        <span className="paper-reader-mode-notice" role="status">
          阅读区较窄，暂按单页显示
        </span>
      )}
      <div className="pdf-book-shortcuts">
        <WorkspaceMenu
          label="阅读快捷键"
          panelClassName="pdf-book-menu pdf-book-keys"
          trigger={<ToolIcon name="keyboard" />}
        >
          {shortcuts.map(([label, key, action, disabled]) => (
            <button
              key={key}
              type="button"
              role="menuitem"
              onClick={action}
              disabled={disabled}
            >
              {label}
              <kbd>{key}</kbd>
            </button>
          ))}
          <div className="pdf-book-gesture">滚轮翻页 · Ctrl + 滚轮缩放</div>
        </WorkspaceMenu>
      </div>
    </>
  );
}
