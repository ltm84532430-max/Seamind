import { useState } from 'react';
import { browserApi } from '../browser/browser-api';

export function openFeedWebLink(value: string): Promise<void> {
  try {
    const url = new URL(value);
    if (
      ['https:', 'http:'].includes(url.protocol) &&
      !url.username &&
      !url.password
    )
      return browserApi.openExternal(url.href);
  } catch {
    // The WebView should never handle an unsupported article destination.
  }
  return Promise.reject(new Error('仅支持打开 HTTP 或 HTTPS 链接。'));
}

export function FeedVideoBlock({
  id,
  startSeconds,
  title,
}: {
  id: string;
  startSeconds: number;
  title: string;
}) {
  const [playing, setPlaying] = useState(false);
  const [poster, setPoster] = useState<'maxresdefault' | 'hqdefault' | null>(
    'maxresdefault',
  );
  const [error, setError] = useState('');
  const base = 'https://www.youtube-nocookie.com/embed/' + id;
  const start = startSeconds > 0 ? '&start=' + startSeconds : '';
  const external =
    'https://www.youtube.com/watch?v=' +
    id +
    (startSeconds > 0 ? '&t=' + startSeconds : '');
  return (
    <section className="feed-video-block" aria-label="YouTube 视频">
      <div className="feed-video-media">
        {playing ? (
          <iframe
            title={title}
            src={base + '?autoplay=1&playsinline=1' + start}
            allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
            sandbox="allow-scripts allow-same-origin allow-presentation"
            referrerPolicy="strict-origin-when-cross-origin"
            allowFullScreen
          />
        ) : (
          <button
            type="button"
            className="feed-video-poster"
            onClick={() => setPlaying(true)}
          >
            {poster && (
              <img
                alt=""
                src={'https://i.ytimg.com/vi/' + id + '/' + poster + '.jpg'}
                loading="lazy"
                referrerPolicy="no-referrer"
                onError={() =>
                  setPoster(poster === 'maxresdefault' ? 'hqdefault' : null)
                }
              />
            )}
            <span>加载 YouTube 播放器</span>
          </button>
        )}
      </div>
      <div className="feed-video-actions">
        {playing && (
          <button
            type="button"
            className="feed-action-btn"
            onClick={() => setPlaying(false)}
          >
            关闭播放器
          </button>
        )}
        <button
          type="button"
          className="feed-action-btn"
          onClick={() => {
            setError('');
            void openFeedWebLink(external).catch((reason) =>
              setError(String(reason)),
            );
          }}
        >
          在 YouTube 打开
        </button>
      </div>
      {error && (
        <p role="alert" className="feed-phase-error">
          {error}
        </p>
      )}
    </section>
  );
}
