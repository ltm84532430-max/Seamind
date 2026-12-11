import { useId, useLayoutEffect, useRef, useState } from 'react';
import {
  documentVideoMarkdown,
  parseDocumentVideo,
} from '../knowledge/document-video';
import './document-video.css';

export default function DocumentVideoDialog({
  onInsert,
  onClose,
}: {
  onInsert(markdown: string): void;
  onClose(): void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const addressInput = useRef<HTMLInputElement>(null);
  const headingId = useId();
  const hintId = useId();
  const [address, setAddress] = useState('');
  const [title, setTitle] = useState('');
  const [addressTouched, setAddressTouched] = useState(false);
  const video = parseDocumentVideo(address);
  const invalid = addressTouched && Boolean(address.trim()) && !video;

  useLayoutEffect(() => {
    const modal = dialog.current;
    if (!modal) return;
    if (!modal.open) modal.showModal();
    addressInput.current?.focus();
  }, []);

  const format =
    video?.kind === 'youtube'
      ? 'YouTube'
      : video && new URL(video.src).pathname.split('.').at(-1)?.toUpperCase();
  const start = video?.kind === 'youtube' ? video.startSeconds : 0;

  return (
    <dialog
      ref={dialog}
      className="workbench-video-dialog"
      aria-labelledby={headingId}
      onClose={onClose}
    >
      <form
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          if (!video) return;
          onInsert(
            documentVideoMarkdown(
              new URL(address.trim()).href,
              title.trim() || '视频',
            ),
          );
          dialog.current?.close();
        }}
      >
        <header className="workbench-video-dialog-head">
          <span className="workbench-video-dialog-icon" aria-hidden="true">
            ▶
          </span>
          <h2 id={headingId}>插入视频</h2>
          <button
            type="button"
            className="workbench-video-dialog-dismiss"
            aria-label="关闭插入视频"
            onClick={() => dialog.current?.close()}
          >
            ×
          </button>
        </header>
        <div className="workbench-video-dialog-fields">
          <label>
            <span>视频地址</span>
            <input
              ref={addressInput}
              type="text"
              inputMode="url"
              autoComplete="off"
              spellCheck={false}
              required
              value={address}
              placeholder="粘贴视频链接"
              aria-describedby={hintId}
              aria-invalid={invalid || undefined}
              onBlur={() => setAddressTouched(true)}
              onChange={(event) => setAddress(event.target.value)}
            />
          </label>
          <p
            id={hintId}
            className={`workbench-video-dialog-hint${invalid ? ' is-invalid' : ''}`}
            aria-live="polite"
          >
            {invalid ? (
              '请输入有效的 YouTube 或视频直链。'
            ) : format ? (
              <>
                <strong>{format}</strong>
                <span>
                  {start ? `从 ${start} 秒开始播放` : '在播放器分屏播放'}
                </span>
              </>
            ) : (
              '支持 YouTube、MP4、WebM 和 OGV。'
            )}
          </p>
          <label>
            <span>
              显示标题 <small>可选</small>
            </span>
            <input
              type="text"
              value={title}
              maxLength={120}
              placeholder="例如：向量空间的几何直觉"
              onChange={(event) => setTitle(event.target.value)}
            />
          </label>
        </div>
        <footer className="workbench-video-dialog-actions">
          <button type="button" onClick={() => dialog.current?.close()}>
            取消
          </button>
          <button
            type="submit"
            className="workbench-video-dialog-primary"
            disabled={!video}
          >
            插入视频
          </button>
        </footer>
      </form>
    </dialog>
  );
}
