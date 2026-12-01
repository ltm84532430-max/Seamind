import type {
  DocumentVersion,
  DocumentVersionSnapshot,
} from '../../library/library';
import {
  formatHistoryBytes,
  formatHistoryTimestamp,
  historySourceLabel,
} from '../../mindmap/app-mindmap-utils';
import MarkdownPreview from '../../workbench/MarkdownPreview';
import type { Theme } from '../app-storage';

export interface DocumentHistoryModalProps {
  open: boolean;
  documentTitle: string;
  versions: readonly DocumentVersion[];
  preview: DocumentVersionSnapshot | null;
  previewHtml: string;
  loading: boolean;
  busy: boolean;
  error: string;
  theme: Theme;
  onClose: () => void;
  onLoadVersion: (versionId: string) => void;
  onRestoreVersion: () => void;
}

export function DocumentHistoryModal({
  open,
  documentTitle,
  versions,
  preview,
  previewHtml,
  loading,
  busy,
  error,
  theme,
  onClose,
  onLoadVersion,
  onRestoreVersion,
}: DocumentHistoryModalProps) {
  if (!open) return null;

  return (
    <div
      className="settings-backdrop history-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busy) onClose();
      }}
    >
      <section
        className="settings-dialog history-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="document-history-title"
      >
        <div className="settings-heading history-heading">
          <div>
            <span className="pane-kicker">DOCUMENT HISTORY</span>
            <h2 id="document-history-title">版本回溯</h2>
            <p>{documentTitle}</p>
          </div>
          <button
            type="button"
            className="dialog-close"
            aria-label="关闭版本历史"
            disabled={busy}
            onClick={onClose}
          >
            ×
          </button>
        </div>
        <div className="history-layout">
          <div className="history-version-list" aria-label="历史版本列表">
            {versions.length === 0 && !loading && (
              <div className="history-empty">
                暂无历史版本。文件打开后会建立初始快照。
              </div>
            )}
            {versions.map((version) => (
              <button
                type="button"
                key={version.versionId}
                className={`history-version-item${preview?.versionId === version.versionId ? ' is-selected' : ''}`}
                aria-pressed={preview?.versionId === version.versionId}
                onClick={() => onLoadVersion(version.versionId)}
              >
                <strong>{formatHistoryTimestamp(version.createdAt)}</strong>
                <span>
                  {historySourceLabel(version.source)} ·{' '}
                  {formatHistoryBytes(version.markdownBytes)}
                </span>
                <small>{version.title}</small>
              </button>
            ))}
          </div>
          <div className="history-preview-column">
            <div className="history-preview-heading">
              <strong>
                {preview
                  ? `${preview.title} · ${historySourceLabel(preview.source)}`
                  : '版本内容预览'}
              </strong>
              {preview && (
                <span>{formatHistoryTimestamp(preview.createdAt)}</span>
              )}
            </div>
            {loading ? (
              <div className="history-preview-message" role="status">
                正在读取版本…
              </div>
            ) : preview ? (
              <div className="history-markdown-preview">
                <MarkdownPreview
                  html={previewHtml}
                  source={preview.markdown}
                  theme={theme}
                />
              </div>
            ) : (
              <div className="history-preview-message">
                选择左侧版本查看当时保存的 Markdown。
              </div>
            )}
          </div>
        </div>
        {error && (
          <div className="history-error" role="alert">
            {error}
          </div>
        )}
        <div className="settings-footer history-footer">
          <span>恢复会保留当前版本，并新增一条恢复记录。</span>
          <button
            type="button"
            className="text-button"
            disabled={busy}
            onClick={onClose}
          >
            关闭
          </button>
          <button
            type="button"
            className="done-button"
            disabled={!preview || busy || loading}
            onClick={onRestoreVersion}
          >
            {busy ? '正在恢复…' : '恢复到此版本'}
          </button>
        </div>
      </section>
    </div>
  );
}
