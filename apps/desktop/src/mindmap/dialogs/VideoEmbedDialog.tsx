import type { FormEvent } from 'react';

export interface VideoEmbedDialogState {
  nodePath: string;
  nodeLabel: string;
  input: string;
  title: string;
  error: string;
}

export interface VideoEmbedDialogProps {
  dialog: VideoEmbedDialogState | null;
  onChange: (
    updater: (
      prev: VideoEmbedDialogState | null,
    ) => VideoEmbedDialogState | null,
  ) => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
}

export function VideoEmbedDialog({
  dialog,
  onChange,
  onSubmit,
}: VideoEmbedDialogProps) {
  if (!dialog) return null;

  return (
    <div
      className="settings-backdrop video-embed-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onChange(() => null);
      }}
    >
      <section
        className="settings-dialog video-embed-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="video-embed-title"
        aria-describedby="video-embed-description"
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.stopPropagation();
            onChange(() => null);
          }
        }}
      >
        <div className="settings-heading">
          <div>
            <span className="pane-kicker">VIDEO · YOUTUBE</span>
            <h2 id="video-embed-title">嵌入视频到节点</h2>
          </div>
          <button
            type="button"
            className="dialog-close"
            aria-label="关闭视频嵌入窗口"
            onClick={() => onChange(() => null)}
          >
            ×
          </button>
        </div>
        <p id="video-embed-description" className="video-embed-description">
          目标节点：{dialog.nodeLabel}。粘贴 YouTube 链接或完整
          iframe，确认后会在目标节点下添加可播放的视频节点。
        </p>
        <form onSubmit={onSubmit}>
          <label className="video-embed-field" htmlFor="video-embed-input">
            视频链接或 iframe
            <textarea
              id="video-embed-input"
              value={dialog.input}
              maxLength={5000}
              onChange={(event) =>
                onChange((prev) =>
                  prev
                    ? { ...prev, input: event.target.value, error: '' }
                    : prev,
                )
              }
              placeholder={
                'https://www.youtube.com/watch?v=…\n或粘贴 YouTube iframe 代码'
              }
              autoFocus
            />
          </label>
          <label className="video-embed-field" htmlFor="video-embed-node-label">
            节点标题（可选）
            <input
              id="video-embed-node-label"
              value={dialog.title}
              maxLength={120}
              onChange={(event) =>
                onChange((prev) =>
                  prev
                    ? { ...prev, title: event.target.value, error: '' }
                    : prev,
                )
              }
              placeholder="默认显示 YouTube 视频"
            />
          </label>
          {dialog.error && (
            <p className="video-embed-error" role="alert">
              {dialog.error}
            </p>
          )}
          <div className="node-note-actions video-embed-actions">
            <span>支持 YouTube 视频链接与 embed iframe</span>
            <button
              type="button"
              className="agent-reject-button"
              onClick={() => onChange(() => null)}
            >
              取消
            </button>
            <button type="submit" className="agent-apply-button">
              添加视频节点
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}
