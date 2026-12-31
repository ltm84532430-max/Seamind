import {
  lazy,
  memo,
  Suspense,
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { Theme } from '../../../app/app-storage';
import type { LibrarySnapshot, MapDocument } from '../../../library/library';
import { libraryApi } from '../../../library/library-api';
import MarkdownPreview, {
  type MarkdownPreviewHandle,
} from '../../../workbench/MarkdownPreview';
import {
  computeIdeMarkdownStats,
  extractIdeMarkdownHeadings,
} from '../ide-markdown-model';
import type { IdeKnowledgeKind } from './ide-knowledge-split-model';
import { IdeKnowledgeSplitPicker } from './IdeKnowledgeSplitPicker';
import './ide-knowledge-split.css';

const IdeSplitMindmapCanvas = lazy(() =>
  import('./IdeSplitMindmapCanvas').then((m) => ({
    default: m.IdeSplitMindmapCanvas,
  })),
);

// Lightweight in-memory LRU cache (max 24 opened notes) so switching back is instant (<1ms)
const MAX_CACHED_DOCS = 24;
const markdownCache = new Map<
  string,
  { markdown: string; updatedAt: number }
>();

function readCachedMarkdown(
  relativePath: string,
  expectedUpdatedAt: number,
): string | null {
  const hit = markdownCache.get(relativePath);
  if (!hit || hit.updatedAt !== expectedUpdatedAt) return null;
  // Refresh LRU recency
  markdownCache.delete(relativePath);
  markdownCache.set(relativePath, hit);
  return hit.markdown;
}

function writeCachedMarkdown(
  relativePath: string,
  updatedAt: number,
  markdown: string,
): void {
  markdownCache.delete(relativePath);
  markdownCache.set(relativePath, { markdown, updatedAt });
  if (markdownCache.size > MAX_CACHED_DOCS) {
    const oldest = markdownCache.keys().next().value;
    if (oldest !== undefined) markdownCache.delete(oldest);
  }
}

export interface IdeKnowledgeSplitDockProps {
  theme: Theme;
  snapshot: LibrarySnapshot | null;
  document: MapDocument;
  viewMode: IdeKnowledgeKind;
  loadingLibrary?: boolean;
  renderDocumentPreview: (markdown: string) => {
    html: string;
    source: string;
  };
  onChangeViewMode: (next: IdeKnowledgeKind) => void;
  onSelectDocument: (doc: MapDocument, initialView: IdeKnowledgeKind) => void;
  onRequestRefreshLibrary?: () => void;
  onClose: () => void;
}

export const IdeKnowledgeSplitDock = memo(function IdeKnowledgeSplitDock({
  theme,
  snapshot,
  document,
  viewMode,
  loadingLibrary = false,
  renderDocumentPreview,
  onChangeViewMode,
  onSelectDocument,
  onRequestRefreshLibrary,
  onClose,
}: IdeKnowledgeSplitDockProps) {
  const [markdown, setMarkdown] = useState<string>(
    () => readCachedMarkdown(document.relativePath, document.updatedAt) ?? '',
  );
  const [loading, setLoading] = useState<boolean>(
    () =>
      readCachedMarkdown(document.relativePath, document.updatedAt) === null,
  );
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [tocOpen, setTocOpen] = useState(false);
  const [activeHeadingIdx, setActiveHeadingIdx] = useState(0);

  const previewRef = useRef<MarkdownPreviewHandle | null>(null);

  useEffect(() => {
    let cancelled = false;
    const cached =
      reloadNonce === 0
        ? readCachedMarkdown(document.relativePath, document.updatedAt)
        : null;

    if (cached !== null) {
      setMarkdown(cached);
      setLoading(false);
      setErrorMsg(null);
      setActiveHeadingIdx(0);
      return;
    }

    setLoading(true);
    setErrorMsg(null);
    setActiveHeadingIdx(0);

    void libraryApi
      .openDocument({ relativePath: document.relativePath })
      .then((opened) => {
        if (cancelled) return;
        writeCachedMarkdown(
          document.relativePath,
          opened.document.updatedAt || document.updatedAt,
          opened.markdown,
        );
        setMarkdown(opened.markdown);
        setLoading(false);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setErrorMsg(
          err instanceof Error ? err.message : '无法读取知识库文件内容',
        );
        setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [document.relativePath, document.updatedAt, reloadNonce]);

  const deferredMarkdown = useDeferredValue(markdown);

  const headings = useMemo(
    () =>
      viewMode === 'doc' ? extractIdeMarkdownHeadings(deferredMarkdown) : [],
    [deferredMarkdown, viewMode],
  );

  const stats = useMemo(
    () =>
      viewMode === 'doc'
        ? computeIdeMarkdownStats(deferredMarkdown, headings.length)
        : null,
    [deferredMarkdown, headings.length, viewMode],
  );

  const rendered = useMemo(
    () =>
      viewMode === 'doc' && !loading && markdown.trim().length > 0
        ? renderDocumentPreview(markdown)
        : null,
    [loading, markdown, renderDocumentPreview, viewMode],
  );

  const minHeadingLevel = useMemo(() => {
    if (headings.length === 0) return 1;
    return headings.reduce((min, h) => Math.min(min, h.level), 6);
  }, [headings]);

  const handleOpenWikilink = useCallback(
    (target: string) => {
      if (!snapshot) return;
      const needle = target.trim().toLocaleLowerCase();
      if (!needle) return;
      const match = snapshot.documents.find(
        (d) =>
          d.title.toLocaleLowerCase() === needle ||
          d.relativePath.toLocaleLowerCase() === needle ||
          d.relativePath.toLocaleLowerCase().endsWith(`/${needle}.md`),
      );
      if (match) {
        onSelectDocument(match, match.kind);
      }
    },
    [onSelectDocument, snapshot],
  );

  const categoryLabel = document.category?.trim() || '未分类';

  return (
    <section
      className="iks-dock"
      data-theme={theme}
      aria-label="IDE 知识库文档与思维导图分屏面板"
    >
      {/* Institutional Compact 34px Header */}
      <header className="iks-header">
        <div className="iks-header-left">
          <div className="iks-view-tabs" role="tablist" aria-label="分屏视图">
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === 'doc'}
              className={viewMode === 'doc' ? 'is-active' : ''}
              title="以格式化文档方式阅读"
              onClick={() => onChangeViewMode('doc')}
            >
              文档
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === 'mindmap'}
              className={viewMode === 'mindmap' ? 'is-active' : ''}
              title="以交互式思维导图展开"
              onClick={() => onChangeViewMode('mindmap')}
            >
              导图
            </button>
          </div>

          <IdeKnowledgeSplitPicker
            snapshot={snapshot}
            activeRelativePath={document.relativePath}
            activeViewMode={viewMode}
            loadingLibrary={loadingLibrary}
            triggerVariant="dock-header"
            triggerLabel={document.title}
            onSelectDocument={onSelectDocument}
            onCloseSplit={onClose}
            onRequestRefreshLibrary={onRequestRefreshLibrary}
          />
        </div>

        <div className="iks-header-right">
          {viewMode === 'doc' && headings.length >= 2 && (
            <button
              type="button"
              className={`iks-icon-btn${tocOpen ? ' is-on' : ''}`}
              title={tocOpen ? '收起章节目录' : '展开章节目录'}
              aria-pressed={tocOpen}
              onClick={() => setTocOpen((v) => !v)}
            >
              <svg
                width="13"
                height="13"
                viewBox="0 0 16 16"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.35"
                strokeLinecap="round"
                aria-hidden="true"
              >
                <path d="M2.5 4h11M2.5 8h8M2.5 12h9.5" />
              </svg>
            </button>
          )}
          <button
            type="button"
            className="iks-icon-btn"
            title="重新加载最新内容"
            aria-label="刷新内容"
            onClick={() => setReloadNonce((n) => n + 1)}
          >
            <svg
              width="12.5"
              height="12.5"
              viewBox="0 0 16 16"
              fill="none"
              aria-hidden="true"
            >
              <path
                d="M13 8a5 5 0 1 1-1.35-3.42M13 3.2v2.6h-2.6"
                stroke="currentColor"
                strokeWidth="1.35"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </button>
          <button
            type="button"
            className="iks-icon-btn"
            title="关闭知识分屏"
            aria-label="关闭知识分屏"
            onClick={onClose}
          >
            <svg
              width="12"
              height="12"
              viewBox="0 0 14 14"
              fill="none"
              aria-hidden="true"
            >
              <path
                d="M3.2 3.2L10.8 10.8M10.8 3.2L3.2 10.8"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
              />
            </svg>
          </button>
        </div>
      </header>

      {/* Subtle Institutional Partition Breadcrumb Strip */}
      <div className="iks-subbar">
        <span className="iks-subbar-cat" title={categoryLabel}>
          {categoryLabel}
        </span>
        {viewMode === 'doc' && stats && (
          <span className="iks-subbar-stat">
            {stats.headings > 0 ? `${stats.headings} 节 · ` : ''}
            {stats.words.toLocaleString()} 字
          </span>
        )}
        {viewMode === 'mindmap' && (
          <span className="iks-subbar-stat">
            滚轮缩放 · 拖拽平移 · 点击折叠
          </span>
        )}
      </div>

      {/* Main Content Stage */}
      <div className="iks-body">
        {loading ? (
          <div className="iks-state-msg">正在加载「{document.title}」…</div>
        ) : errorMsg ? (
          <div className="iks-state-msg is-error">
            <strong>加载失败</strong>
            <span>{errorMsg}</span>
            <button
              type="button"
              className="iks-retry-btn"
              onClick={() => setReloadNonce((n) => n + 1)}
            >
              重试
            </button>
          </div>
        ) : viewMode === 'mindmap' ? (
          <Suspense
            fallback={
              <div className="iks-state-msg">正在准备交互式思维导图…</div>
            }
          >
            <IdeSplitMindmapCanvas
              markdown={markdown}
              title={document.title}
              theme={theme}
            />
          </Suspense>
        ) : (
          <div className="iks-doc-layout">
            <div className="iks-doc-scroll">
              {markdown.trim().length === 0 ? (
                <div className="iks-state-msg">该文档当前内容为空</div>
              ) : (
                rendered && (
                  <MarkdownPreview
                    ref={previewRef}
                    html={rendered.html}
                    source={rendered.source}
                    theme={theme}
                    hideMinimap
                    documentTitle={document.title}
                    mediaDocumentPath={document.relativePath}
                    documents={snapshot?.documents}
                    onOpenWikilink={handleOpenWikilink}
                    onActiveHeadingChange={setActiveHeadingIdx}
                  />
                )
              )}
            </div>

            {tocOpen && headings.length >= 2 && (
              <aside className="iks-toc" aria-label="文档目录">
                <div className="iks-toc-head">
                  <span>目录大纲</span>
                  <span>{headings.length}</span>
                </div>
                <nav className="iks-toc-list">
                  {headings.map((h) => {
                    const depth = Math.max(
                      0,
                      Math.min(3, h.level - minHeadingLevel),
                    );
                    const isCur = activeHeadingIdx === h.index;
                    return (
                      <button
                        key={`${h.line}-${h.index}`}
                        type="button"
                        className={`iks-toc-item is-d${depth}${isCur ? ' is-active' : ''}`}
                        title={h.text}
                        onClick={() => {
                          setActiveHeadingIdx(h.index);
                          previewRef.current?.jumpToHeadingIndex(h.index);
                        }}
                      >
                        <span>{h.text}</span>
                      </button>
                    );
                  })}
                </nav>
              </aside>
            )}
          </div>
        )}
      </div>
    </section>
  );
});
