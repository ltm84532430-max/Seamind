import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import {
  attachBilibiliCoverHash,
  documentVideoMarkdown,
  parseDocumentVideo,
} from '../knowledge/document-video';
import { bilibiliWatchUrl } from '../player/bilibili';
import { playerApi } from '../player/player-api';
import {
  extractHttpUrlFromText,
  normalizePastedLinkText,
} from '../player/video-links';
import './document-video.css';

function extractLeadingShareTitle(raw: string): string | null {
  const match = /^\s*【([^】]{1,120})】/.exec(raw);
  return match ? match[1].trim() : null;
}

export default function DocumentVideoDialog({
  onInsert,
  onClose,
}: {
  onInsert(markdown: string): void;
  onClose(): void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const addressInput = useRef<HTMLInputElement>(null);
  const titleTouchedRef = useRef(false);
  const headingId = useId();
  const hintId = useId();
  const [address, setAddress] = useState('');
  const [title, setTitle] = useState('');
  const [addressTouched, setAddressTouched] = useState(false);
  const [biliMeta, setBiliMeta] = useState<{
    sourceKey: string;
    canonicalUrl: string;
    title: string;
    coverUrl: string | null;
  } | null>(null);
  const [loadingBiliMeta, setLoadingBiliMeta] = useState(false);

  const video = parseDocumentVideo(address);
  const invalid = addressTouched && Boolean(address.trim()) && !video;

  useLayoutEffect(() => {
    const modal = dialog.current;
    if (!modal) return;
    if (!modal.open) modal.showModal();
    addressInput.current?.focus();
  }, []);

  // Resolve Bilibili title & cover automatically so embedded cards display real covers immediately.
  const biliLookupKey =
    video?.kind === 'bilibili'
      ? `${video.bvid}:${video.page}:${video.startSeconds}`
      : video?.kind === 'bilibili-short'
        ? `short:${video.url}`
        : null;

  useEffect(() => {
    if (!biliLookupKey || !video) {
      setBiliMeta(null);
      setLoadingBiliMeta(false);
      return;
    }
    if (video.kind !== 'bilibili' && video.kind !== 'bilibili-short') return;

    let cancelled = false;
    setLoadingBiliMeta(true);

    void (async () => {
      try {
        let targetBvid = video.kind === 'bilibili' ? video.bvid : '';
        let targetPage = video.kind === 'bilibili' ? video.page : 1;
        let targetStart = video.kind === 'bilibili' ? video.startSeconds : 0;
        let canonicalUrl = video.url;

        if (video.kind === 'bilibili-short') {
          const resolved = await playerApi.bilibiliResolveUrl(video.url);
          if (cancelled) return;
          if (resolved.target.kind === 'video') {
            targetBvid = resolved.target.bvid;
            targetPage = resolved.target.page;
            targetStart = resolved.target.startSeconds;
            canonicalUrl = bilibiliWatchUrl(
              resolved.target.videoId,
              targetStart,
            );
          }
        }

        if (!targetBvid) {
          if (!cancelled) setLoadingBiliMeta(false);
          return;
        }

        const info = await playerApi.bilibiliVideoInfo(targetBvid, targetPage);
        if (cancelled) return;
        const resolvedUrl =
          video.kind === 'bilibili'
            ? attachBilibiliCoverHash(video.url, info.thumbnailUrl)
            : attachBilibiliCoverHash(canonicalUrl, info.thumbnailUrl);
        setBiliMeta({
          sourceKey: biliLookupKey,
          canonicalUrl: resolvedUrl,
          title: info.title,
          coverUrl: info.thumbnailUrl,
        });
        if (!titleTouchedRef.current && info.title) {
          setTitle(info.title);
        }
      } catch {
        // Non-fatal: users can still insert the Bilibili link even if metadata fetch fails.
      } finally {
        if (!cancelled) setLoadingBiliMeta(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [biliLookupKey]);

  const activeBiliMeta =
    biliMeta && biliMeta.sourceKey === biliLookupKey ? biliMeta : null;

  const format =
    video?.kind === 'youtube'
      ? 'YouTube'
      : video?.kind === 'bilibili'
        ? video.page > 1
          ? `Bilibili · ${video.bvid} P${video.page}`
          : `Bilibili · ${video.bvid}`
        : video?.kind === 'bilibili-short'
          ? 'Bilibili 短链'
          : video
            ? new URL(video.src).pathname.split('.').at(-1)?.toUpperCase()
            : undefined;
  const start =
    video?.kind === 'youtube' || video?.kind === 'bilibili'
      ? video.startSeconds
      : 0;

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
          const normalizedUrl = normalizePastedLinkText(address);
          const targetUrl =
            activeBiliMeta?.canonicalUrl ?? new URL(normalizedUrl).href;
          const finalTitle =
            title.trim() ||
            activeBiliMeta?.title ||
            (video.kind === 'bilibili' ? `Bilibili ${video.bvid}` : '视频');
          onInsert(documentVideoMarkdown(targetUrl, finalTitle));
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
              placeholder="粘贴 YouTube、B站链接（含分享文案/b23短链）或视频直链"
              aria-describedby={hintId}
              aria-invalid={invalid || undefined}
              onBlur={() => setAddressTouched(true)}
              onChange={(event) => setAddress(event.target.value)}
              onPaste={(event) => {
                const pasted = event.clipboardData.getData('text');
                const extracted = extractHttpUrlFromText(pasted);
                if (extracted && extracted !== pasted.trim()) {
                  event.preventDefault();
                  setAddress(extracted);
                  const shareTitle = extractLeadingShareTitle(pasted);
                  if (shareTitle && !titleTouchedRef.current && !title.trim()) {
                    setTitle(shareTitle);
                  }
                }
              }}
            />
          </label>
          <p
            id={hintId}
            className={`workbench-video-dialog-hint${invalid ? ' is-invalid' : ''}`}
            aria-live="polite"
          >
            {invalid ? (
              '请输入有效的 YouTube、Bilibili（含 b23 短链）或视频直链。'
            ) : format ? (
              <>
                <strong>{format}</strong>
                <span>
                  {loadingBiliMeta
                    ? '正在获取封面与标题…'
                    : start
                      ? `从 ${start} 秒开始播放`
                      : '在播放器分屏播放'}
                </span>
              </>
            ) : (
              '支持 YouTube、Bilibili（BV / b23 短链）、MP4、WebM 和 OGV。'
            )}
          </p>
          {activeBiliMeta?.coverUrl && (
            <div className="workbench-video-dialog-preview">
              <img
                src={activeBiliMeta.coverUrl}
                alt=""
                referrerPolicy="no-referrer"
              />
              <span>{activeBiliMeta.title}</span>
            </div>
          )}
          <label>
            <span>
              显示标题 <small>可选</small>
            </span>
            <input
              type="text"
              value={title}
              maxLength={120}
              placeholder="例如：向量空间的几何直觉"
              onChange={(event) => {
                titleTouchedRef.current = true;
                setTitle(event.target.value);
              }}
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
