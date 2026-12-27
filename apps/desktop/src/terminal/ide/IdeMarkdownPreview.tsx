import {
  memo,
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
} from 'react';
import type { Theme } from '../../app/app-storage';
import MarkdownPreview, {
  type MarkdownPreviewHandle,
} from '../../workbench/MarkdownPreview';
import {
  computeIdeMarkdownStats,
  extractIdeMarkdownHeadings,
  resolveIdeRelativeLink,
  type IdeMarkdownViewMode,
} from './ide-markdown-model';

export interface IdeMarkdownPreviewProps {
  relativePath: string;
  name: string;
  content: string;
  theme: Theme;
  mode: 'preview' | 'split';
  renderDocumentPreview: (markdown: string) => {
    html: string;
    source: string;
  };
  onChangeMode: (nextMode: IdeMarkdownViewMode) => void;
  onOpenRelativeFile?: (targetRelativePath: string) => void;
  onJumpToSourceLine?: (line: number) => void;
  onFocus?: () => void;
}

export const IdeMarkdownPreview = memo(function IdeMarkdownPreview({
  relativePath,
  name,
  content,
  theme,
  mode,
  renderDocumentPreview,
  onChangeMode,
  onOpenRelativeFile,
  onJumpToSourceLine,
  onFocus,
}: IdeMarkdownPreviewProps) {
  const previewRef = useRef<MarkdownPreviewHandle | null>(null);
  const deferredContent = useDeferredValue(content);

  const headings = useMemo(
    () => extractIdeMarkdownHeadings(deferredContent),
    [deferredContent],
  );
  const stats = useMemo(
    () => computeIdeMarkdownStats(deferredContent, headings.length),
    [deferredContent, headings.length],
  );
  const rendered = useMemo(
    () => renderDocumentPreview(deferredContent),
    [deferredContent, renderDocumentPreview],
  );

  const [tocPreference, setTocPreference] = useState<boolean | null>(null);
  const [activeHeadingIdx, setActiveHeadingIdx] = useState<number>(0);

  // Reset active heading when switching files
  useEffect(() => {
    setActiveHeadingIdx(0);
  }, [relativePath]);

  const showToc =
    headings.length >= 2 &&
    (tocPreference !== null ? tocPreference : mode === 'preview');

  const minHeadingLevel = useMemo(() => {
    if (headings.length === 0) return 1;
    return headings.reduce((min, h) => Math.min(min, h.level), 6);
  }, [headings]);

  const handleLinkClickCapture = useCallback(
    (event: ReactMouseEvent<HTMLDivElement>) => {
      if (!onOpenRelativeFile) return;
      const target = event.target as HTMLElement | null;
      const anchor = target?.closest<HTMLAnchorElement>('a[href]');
      if (!anchor) return;
      const rawHref = anchor.getAttribute('href')?.trim() ?? '';
      const resolved = resolveIdeRelativeLink(relativePath, rawHref);
      if (!resolved) return;
      event.preventDefault();
      event.stopPropagation();
      onOpenRelativeFile(resolved);
    },
    [onOpenRelativeFile, relativePath],
  );

  const isEmpty = deferredContent.trim().length === 0;

  return (
    <div
      className={`ide-md-preview-shell${mode === 'split' ? ' is-split' : ' is-full'}`}
      onMouseDown={onFocus}
    >
      <header className="ide-md-bar" aria-label="Markdown 渲染视图控制条">
        <div className="ide-md-bar-meta">
          <span className="ide-md-bar-badge">
            {mode === 'split' ? '实时渲染' : '渲染视图'}
          </span>
          <span className="ide-md-bar-stat">
            {stats.headings > 0 ? `${stats.headings} 节 · ` : ''}
            {stats.words.toLocaleString()} 字
            {stats.readingMinutes > 0
              ? ` · 约 ${stats.readingMinutes} 分钟`
              : ''}
          </span>
        </div>

        <div className="ide-md-bar-actions">
          {headings.length >= 2 && (
            <button
              type="button"
              className={`ide-md-bar-btn${showToc ? ' is-active' : ''}`}
              title={showToc ? '隐藏文档目录' : '显示文档目录'}
              onClick={() => setTocPreference(!showToc)}
            >
              <svg
                width="13"
                height="13"
                viewBox="0 0 16 16"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.45"
                strokeLinecap="round"
                aria-hidden="true"
              >
                <path d="M2.5 4h11M2.5 8h8M2.5 12h9.5" />
              </svg>
              <span>目录</span>
              <em className="ide-md-bar-count">{headings.length}</em>
            </button>
          )}
          {mode === 'preview' && (
            <button
              type="button"
              className="ide-md-bar-btn"
              title="切换回 Markdown 源码编辑 (Alt+D)"
              onClick={() => onChangeMode('source')}
            >
              <span>编辑源码</span>
              <kbd className="ide-md-kbd">Alt+D</kbd>
            </button>
          )}
        </div>
      </header>

      <div className="ide-md-body">
        <div
          className="ide-md-article-host"
          onClickCapture={handleLinkClickCapture}
        >
          {isEmpty ? (
            <div className="ide-md-empty">
              <p className="ide-md-empty-title">当前 Markdown 文档为空</p>
              <p className="ide-md-empty-sub">
                按 <kbd>Alt+D</kbd>{' '}
                返回源码视图开始编写，支持标题大纲、代码块、表格与 LaTeX
                数学公式。
              </p>
              {mode === 'preview' && (
                <button
                  type="button"
                  className="ide-md-empty-btn"
                  onClick={() => onChangeMode('source')}
                >
                  开始编辑源码
                </button>
              )}
            </div>
          ) : (
            <MarkdownPreview
              ref={previewRef}
              html={rendered.html}
              source={rendered.source}
              theme={theme}
              hideMinimap
              documentTitle={name}
              onActiveHeadingChange={setActiveHeadingIdx}
            />
          )}
        </div>

        {showToc && (
          <aside className="ide-md-toc" aria-label="文档目录大纲">
            <div className="ide-md-toc-head">
              <span>目录</span>
              <span>{headings.length}</span>
            </div>
            <nav className="ide-md-toc-list">
              {headings.map((h) => {
                const depth = Math.max(
                  0,
                  Math.min(4, h.level - minHeadingLevel),
                );
                const isCurrent = activeHeadingIdx === h.index;
                return (
                  <button
                    key={`${h.line}-${h.index}`}
                    type="button"
                    className={`ide-md-toc-item is-depth-${depth}${isCurrent ? ' is-active' : ''}`}
                    title={`${h.text} · 第 ${h.line} 行`}
                    onClick={() => {
                      setActiveHeadingIdx(h.index);
                      previewRef.current?.jumpToHeadingIndex(h.index);
                    }}
                    onDoubleClick={() => {
                      if (onJumpToSourceLine) {
                        if (mode === 'preview') onChangeMode('source');
                        onJumpToSourceLine(h.line);
                      }
                    }}
                  >
                    <span className="ide-md-toc-text">{h.text}</span>
                    <span className="ide-md-toc-line">L{h.line}</span>
                  </button>
                );
              })}
            </nav>
          </aside>
        )}
      </div>
    </div>
  );
});
