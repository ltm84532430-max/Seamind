import type { HtmlPreviewSelection } from '../../app/app-style-utils';

export interface HtmlPreviewDrawerProps {
  preview: HtmlPreviewSelection | null;
  src: string;
  error: string;
  onClose: () => void;
  onEmbedInCanvas: () => void;
}

export function HtmlPreviewDrawer({
  preview,
  src,
  error,
  onClose,
  onEmbedInCanvas,
}: HtmlPreviewDrawerProps) {
  if (!preview) return null;

  return (
    <div
      className="html-preview-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        className="html-preview-drawer"
        role="dialog"
        aria-modal="true"
        aria-labelledby="html-preview-title"
      >
        <div className="html-preview-heading">
          <div>
            <span className="pane-kicker">LOCAL HTML COMPONENT</span>
            <h2 id="html-preview-title">{preview.title}</h2>
          </div>
          <div className="html-preview-actions">
            <button
              type="button"
              className="html-preview-embed-button"
              disabled={!src || Boolean(error)}
              onClick={onEmbedInCanvas}
            >
              在画布中交互
            </button>
            <button
              type="button"
              className="dialog-close"
              aria-label="关闭 HTML 预览"
              onClick={onClose}
            >
              ×
            </button>
          </div>
        </div>
        <div className="html-preview-meta">
          本地资源 · {preview.width} × {preview.height} 卡片
        </div>
        <div className="html-preview-content" aria-busy={!src && !error}>
          {error ? (
            <div className="html-preview-message" role="alert">
              {error}
            </div>
          ) : src ? (
            <iframe
              className="html-preview-frame"
              title={`${preview.title}交互预览`}
              src={src}
              sandbox="allow-scripts"
              referrerPolicy="no-referrer"
            />
          ) : (
            <div className="html-preview-message" role="status">
              正在打开本地 HTML 组件…
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
