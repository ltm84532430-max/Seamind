import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { createPortal } from 'react-dom';
import { convertFileSrc } from '@tauri-apps/api/core';
import type { HtmlCardDefinition } from '../app/app-style-utils';
import { libraryApi } from '../library/library-api';
import './document-html-embed.css';

export interface DocumentHtmlEmbedCardProps {
  card: HtmlCardDefinition;
  documentRelativePath?: string;
}

const MIN_FRAME_HEIGHT = 180;
const MAX_FRAME_HEIGHT = 960;

export function DocumentHtmlEmbedCard({
  card,
  documentRelativePath,
}: DocumentHtmlEmbedCardProps) {
  const [resolvedPath, setResolvedPath] = useState<string>('');
  const [iframeSrc, setIframeSrc] = useState<string>('');
  const [loading, setLoading] = useState<boolean>(true);
  const [errorText, setErrorText] = useState<string>('');
  const [collapsed, setCollapsed] = useState<boolean>(false);
  const [fullscreen, setFullscreen] = useState<boolean>(false);
  const [reloadNonce, setReloadNonce] = useState<number>(0);
  const [frameHeight, setFrameHeight] = useState<number>(() =>
    Math.max(MIN_FRAME_HEIGHT, Math.min(MAX_FRAME_HEIGHT, card.height || 480)),
  );
  const [isResizing, setIsResizing] = useState<boolean>(false);
  const resizeOriginRef = useRef<{ y: number; height: number } | null>(null);

  const loadAsset = useCallback(() => {
    if (!documentRelativePath) {
      setLoading(false);
      setErrorText('当前文档尚未关联到文件库，无法定位本地 HTML 资源。');
      return;
    }
    let cancelled = false;
    setLoading(true);
    setErrorText('');
    void libraryApi
      .resolveHtmlAsset({
        documentRelativePath,
        assetId: card.assetId,
        entryPath: card.entryPath,
      })
      .then((filePath) => {
        if (cancelled) return;
        setResolvedPath(filePath);
        const assetUrl = convertFileSrc(filePath);
        setIframeSrc(assetUrl);
        setLoading(false);
      })
      .catch((error) => {
        if (cancelled) return;
        const msg =
          error instanceof Error ? error.message : String(error || '加载失败');
        setErrorText(msg);
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [card.assetId, card.entryPath, documentRelativePath]);

  useEffect(() => loadAsset(), [loadAsset]);

  useEffect(() => {
    if (!fullscreen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setFullscreen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [fullscreen]);

  const startResize = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    resizeOriginRef.current = { y: event.clientY, height: frameHeight };
    setIsResizing(true);

    const onMove = (ev: PointerEvent) => {
      if (!resizeOriginRef.current) return;
      const dy = ev.clientY - resizeOriginRef.current.y;
      const next = Math.max(
        MIN_FRAME_HEIGHT,
        Math.min(
          MAX_FRAME_HEIGHT,
          Math.round(resizeOriginRef.current.height + dy),
        ),
      );
      setFrameHeight(next);
    };

    const onUp = () => {
      resizeOriginRef.current = null;
      setIsResizing(false);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  const handleOpenExternal = () => {
    if (!resolvedPath) return;
    void libraryApi.openExportedHtmlInBrowser({ filePath: resolvedPath });
  };

  const renderFrameContent = (full: boolean) => {
    if (loading) {
      return (
        <div className="kb-html-embed-state">
          <span>正在加载本地 HTML 资源…</span>
        </div>
      );
    }
    if (errorText || !iframeSrc) {
      return (
        <div className="kb-html-embed-state is-error">
          <strong>无法加载本地 HTML 文件</strong>
          <p>{errorText || '找不到对应的本地 HTML 资源文件。'}</p>
          <button
            type="button"
            className="kb-html-embed-action-btn"
            onClick={() => loadAsset()}
          >
            重新加载
          </button>
        </div>
      );
    }
    return (
      <iframe
        key={`${card.assetId}-${reloadNonce}-${full ? 'full' : 'inline'}`}
        className="kb-html-embed-iframe"
        title={`本地 HTML 嵌入：${card.title}`}
        src={iframeSrc}
        sandbox="allow-scripts allow-same-origin allow-forms allow-popups"
        referrerPolicy="no-referrer"
      />
    );
  };

  const fullscreenModal =
    fullscreen && typeof document !== 'undefined'
      ? createPortal(
          <div
            className="kb-html-embed-lightbox"
            role="dialog"
            aria-modal="true"
            aria-label={`全屏预览本地 HTML：${card.title}`}
            onClick={(event) => {
              if (event.target === event.currentTarget) {
                setFullscreen(false);
              }
            }}
          >
            <div className="kb-html-embed-lightbox-sheet">
              <header className="kb-html-embed-bar">
                <div className="kb-html-embed-meta">
                  <span className="kb-html-embed-tag">HTML</span>
                  <strong className="kb-html-embed-title" title={card.title}>
                    {card.title}
                  </strong>
                  <span className="kb-html-embed-file">{card.entryPath}</span>
                </div>
                <div className="kb-html-embed-tools">
                  <button
                    type="button"
                    className="kb-html-embed-action-btn"
                    title="刷新 HTML 内容"
                    onClick={() => setReloadNonce((n) => n + 1)}
                  >
                    刷新
                  </button>
                  {resolvedPath && (
                    <button
                      type="button"
                      className="kb-html-embed-action-btn"
                      title="在系统默认浏览器中打开此本地 HTML 文件"
                      onClick={handleOpenExternal}
                    >
                      浏览器打开
                    </button>
                  )}
                  <button
                    type="button"
                    className="kb-html-embed-action-btn is-primary"
                    title="退出全屏 (Esc)"
                    onClick={() => setFullscreen(false)}
                  >
                    退出全屏
                  </button>
                </div>
              </header>
              <div className="kb-html-embed-lightbox-stage">
                {renderFrameContent(true)}
              </div>
            </div>
          </div>,
          document.querySelector('.app-shell') ?? document.body,
        )
      : null;

  return (
    <div
      className={`kb-html-embed-card${collapsed ? ' is-collapsed' : ''}${isResizing ? ' is-resizing' : ''}`}
      contentEditable={false}
    >
      <header
        className="kb-html-embed-bar is-draggable"
        title="长按或拖拽此处可调整 HTML 卡片在文档中的位置"
      >
        <div className="kb-html-embed-meta">
          <span className="kb-html-embed-grip" aria-hidden="true">
            ⋮⋮
          </span>
          <span className="kb-html-embed-tag">HTML</span>
          <strong className="kb-html-embed-title" title={card.title}>
            {card.title}
          </strong>
          <span className="kb-html-embed-file" title={card.entryPath}>
            {card.entryPath}
          </span>
        </div>

        <div className="kb-html-embed-tools">
          {!collapsed && (
            <div
              className="kb-html-embed-heights"
              role="group"
              aria-label="嵌入高度快捷切换"
            >
              {([340, 480, 660] as const).map((h) => (
                <button
                  key={h}
                  type="button"
                  className={`kb-html-embed-size-btn${Math.abs(frameHeight - h) < 24 ? ' is-active' : ''}`}
                  title={`设为 ${h}px 高度`}
                  onClick={() => setFrameHeight(h)}
                >
                  {h === 340 ? '小' : h === 480 ? '中' : '大'}
                </button>
              ))}
            </div>
          )}
          <button
            type="button"
            className="kb-html-embed-action-btn"
            title="重新加载本地 HTML"
            onClick={() => setReloadNonce((n) => n + 1)}
          >
            刷新
          </button>
          {resolvedPath && (
            <button
              type="button"
              className="kb-html-embed-action-btn"
              title="在系统默认浏览器打开"
              onClick={handleOpenExternal}
            >
              外部打开
            </button>
          )}
          <button
            type="button"
            className="kb-html-embed-action-btn"
            title="全屏交互预览"
            onClick={() => setFullscreen(true)}
          >
            全屏
          </button>
          <button
            type="button"
            className="kb-html-embed-action-btn"
            title={collapsed ? '展开 HTML 视图' : '收起 HTML 视图'}
            onClick={() => setCollapsed((v) => !v)}
          >
            {collapsed ? '展开' : '收起'}
          </button>
        </div>
      </header>

      {!collapsed && (
        <>
          <div
            className="kb-html-embed-stage"
            style={{ height: `${frameHeight}px` }}
          >
            {renderFrameContent(false)}
          </div>
          <div
            className="kb-html-embed-resizer"
            role="separator"
            aria-orientation="horizontal"
            aria-label="拖拽调整本地 HTML 嵌入高度"
            title="上下拖拽调整嵌入高度（双击恢复 480px）"
            onPointerDown={startResize}
            onDoubleClick={() => setFrameHeight(480)}
          >
            <span className="kb-html-embed-resizer-grip" aria-hidden="true" />
          </div>
        </>
      )}

      {fullscreenModal}
    </div>
  );
}
