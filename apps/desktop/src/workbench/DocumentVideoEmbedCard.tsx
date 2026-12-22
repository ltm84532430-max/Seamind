import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import type {
  DocumentVideo,
  OpenDocumentVideo,
} from '../knowledge/document-video';
import { playerApi } from '../player/player-api';
import { thumbnailUrl } from '../player/video-links';
import '../player/player-workspace.css';
import './document-video.css';

const BilibiliPlayerPanel = lazy(() => import('../player/BilibiliPlayerPanel'));
const YouTubePlayerPanel = lazy(() => import('../player/YouTubePlayerPanel'));

const WIDTH_STORAGE_KEY = 'seamind:doc-video-width:v1';
const MIN_WIDTH_PX = 240;
const DEFAULT_POSTER_WIDTH_PX = 380;
const DEFAULT_PLAYING_WIDTH_PX = 640;
const EDGE_SNAP_PX = 14;

type StoredWidthMap = Record<string, number>;

function readStoredWidth(storageKey: string): number | null {
  try {
    const raw = localStorage.getItem(WIDTH_STORAGE_KEY);
    if (!raw) return null;
    const map = JSON.parse(raw) as StoredWidthMap;
    const val = map[storageKey];
    if (
      typeof val === 'number' &&
      Number.isFinite(val) &&
      val >= 20 &&
      val <= 100
    ) {
      return val;
    }
    return null;
  } catch {
    return null;
  }
}

function writeStoredWidth(storageKey: string, pct: number | null): void {
  try {
    const raw = localStorage.getItem(WIDTH_STORAGE_KEY);
    const map: StoredWidthMap = raw ? (JSON.parse(raw) as StoredWidthMap) : {};
    if (pct == null) {
      delete map[storageKey];
    } else {
      map[storageKey] = Math.round(Math.max(20, Math.min(100, pct)) * 10) / 10;
    }
    // Keep map bounded to latest 160 entries
    const keys = Object.keys(map);
    if (keys.length > 160) {
      for (const k of keys.slice(0, keys.length - 160)) {
        delete map[k];
      }
    }
    localStorage.setItem(WIDTH_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // ignore storage quota / availability errors
  }
}

export interface DocumentVideoEmbedCardProps {
  video: DocumentVideo;
  source: string;
  title: string;
  videoLine?: number;
  documentPath?: string;
  active?: boolean;
  onOpenInPlayer?: OpenDocumentVideo;
}

export default function DocumentVideoEmbedCard({
  video,
  source,
  title,
  videoLine,
  documentPath,
  active = true,
  onOpenInPlayer,
}: DocumentVideoEmbedCardProps) {
  const storageKey = `${documentPath ?? ''}::${source}`;
  const wrapRef = useRef<HTMLDivElement>(null);

  const [playing, setPlaying] = useState(false);
  const [resolvingShort, setResolvingShort] = useState(false);
  const [resolveError, setResolveError] = useState<string | null>(null);
  const [activeBiliId, setActiveBiliId] = useState<string>(
    video.kind === 'bilibili' ? video.id : '',
  );
  const [activeBiliStart, setActiveBiliStart] = useState<number>(
    video.kind === 'bilibili' ? video.startSeconds : 0,
  );
  const [hydratedCover, setHydratedCover] = useState<string | null>(
    video.kind === 'bilibili' ? video.coverUrl : null,
  );

  // User-chosen width as % of prose line width (null = automatic responsive default)
  const [customPct, setCustomPct] = useState<number | null>(() =>
    readStoredWidth(storageKey),
  );
  const [resizing, setResizing] = useState<{
    liveWidthPx: number;
    maxWidthPx: number;
    pct: number;
    snappedFull: boolean;
  } | null>(null);

  useEffect(() => {
    setCustomPct(readStoredWidth(storageKey));
    setPlaying(false);
    setResolveError(null);
    setActiveBiliId(video.kind === 'bilibili' ? video.id : '');
    setActiveBiliStart(video.kind === 'bilibili' ? video.startSeconds : 0);
    setHydratedCover(video.kind === 'bilibili' ? video.coverUrl : null);
  }, [storageKey, video]);

  // Hydrate Bilibili thumbnail when markdown URL doesn't carry `#seamind_cover=`
  useEffect(() => {
    if (video.kind !== 'bilibili' || hydratedCover) return;
    let cancelled = false;
    void playerApi
      .bilibiliVideoInfo(video.bvid, video.page)
      .then((info) => {
        if (!cancelled && info.thumbnailUrl) {
          setHydratedCover(info.thumbnailUrl);
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [video, hydratedCover]);

  const handleStartInlinePlay = useCallback(async () => {
    setResolveError(null);
    if (video.kind === 'bilibili-short') {
      if (activeBiliId) {
        setPlaying(true);
        return;
      }
      setResolvingShort(true);
      try {
        const resolved = await playerApi.bilibiliResolveUrl(video.url);
        if (resolved.target.kind !== 'video') {
          setResolveError('该 B 站短链不是可播放的视频链接');
          return;
        }
        setActiveBiliId(resolved.target.videoId);
        setActiveBiliStart(resolved.target.startSeconds);
        setPlaying(true);
      } catch (err) {
        setResolveError(
          err instanceof Error ? err.message : '解析 B 站短链失败',
        );
      } finally {
        setResolvingShort(false);
      }
      return;
    }
    setPlaying(true);
  }, [activeBiliId, video]);

  const measureLineWidth = useCallback((): number => {
    const el = wrapRef.current;
    if (!el) return 720;
    const block =
      el.closest<HTMLElement>('.workbench-video-block') ?? el.parentElement;
    return Math.max(MIN_WIDTH_PX, block?.clientWidth ?? 720);
  }, []);

  const handleResizePointerDown = useCallback(
    (event: ReactPointerEvent, corner: 'e' | 'se') => {
      if (event.button !== 0) return;
      event.preventDefault();
      event.stopPropagation();

      const el = wrapRef.current;
      if (!el) return;
      const maxWidthPx = measureLineWidth();
      const startWidthPx = el.getBoundingClientRect().width;
      const startX = event.clientX;
      const startY = event.clientY;
      let latestPct = Math.min(100, (startWidthPx / maxWidthPx) * 100);

      setResizing({
        liveWidthPx: Math.round(startWidthPx),
        maxWidthPx: Math.round(maxWidthPx),
        pct: Math.round(latestPct),
        snappedFull: maxWidthPx - startWidthPx <= EDGE_SNAP_PX,
      });

      const onMove = (moveEvent: PointerEvent) => {
        const dx = moveEvent.clientX - startX;
        const dy = moveEvent.clientY - startY;
        // For bottom-right diagonal drag, use whichever axis gives a smoother natural 16:9 feel
        const effectiveDelta =
          corner === 'se'
            ? Math.abs(dx) >= Math.abs(dy * (16 / 9))
              ? dx
              : dy * (16 / 9)
            : dx;
        let nextPx = Math.max(
          MIN_WIDTH_PX,
          Math.min(maxWidthPx, startWidthPx + effectiveDelta),
        );
        const snappedFull = maxWidthPx - nextPx <= EDGE_SNAP_PX;
        if (snappedFull) nextPx = maxWidthPx;
        latestPct = snappedFull ? 100 : (nextPx / maxWidthPx) * 100;
        setCustomPct(latestPct);
        setResizing({
          liveWidthPx: Math.round(nextPx),
          maxWidthPx: Math.round(maxWidthPx),
          pct: Math.round(latestPct),
          snappedFull,
        });
      };

      const onUp = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onUp);
        setResizing(null);
        writeStoredWidth(storageKey, latestPct);
      };

      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onUp);
    },
    [measureLineWidth, storageKey],
  );

  const toggleFullLineWidth = useCallback(() => {
    const isFull = customPct !== null && customPct >= 99;
    const next = isFull ? null : 100;
    setCustomPct(next);
    writeStoredWidth(storageKey, next);
  }, [customPct, storageKey]);

  const widthStyle = useMemo(() => {
    if (customPct !== null) {
      return { width: `${customPct}%` };
    }
    return {
      width: `min(100%, ${playing ? DEFAULT_PLAYING_WIDTH_PX : DEFAULT_POSTER_WIDTH_PX}px)`,
    };
  }, [customPct, playing]);

  const platformBadge = useMemo(() => {
    if (video.kind === 'bilibili') {
      return video.page > 1 ? `Bilibili · P${video.page}` : 'Bilibili';
    }
    if (video.kind === 'bilibili-short') return 'Bilibili';
    if (video.kind === 'youtube') return 'YouTube';
    return '视频';
  }, [video]);

  const filePreviewSrc = useMemo(() => {
    if (video.kind !== 'file') return '';
    try {
      const frame = new URL(video.src);
      if (!frame.hash) frame.hash = 't=0.1';
      return frame.href;
    } catch {
      return video.src;
    }
  }, [video]);

  const isFullWidth = customPct !== null && customPct >= 99;

  return (
    <div
      ref={wrapRef}
      className={`doc-video-embed${playing ? ' is-playing' : ''}${resizing ? ' is-resizing' : ''}`}
      style={widthStyle}
    >
      {playing ? (
        <div className="doc-video-inline-shell">
          <div className="doc-video-inline-bar">
            <span className="doc-video-inline-badge">{platformBadge}</span>
            <span className="doc-video-inline-title" title={title}>
              {title}
            </span>
            <div className="doc-video-inline-actions">
              <button
                type="button"
                className="doc-video-bar-btn"
                title={isFullWidth ? '恢复默认宽度' : '撑满整行宽度'}
                onClick={toggleFullLineWidth}
              >
                {isFullWidth ? '默认宽' : '满行宽'}
              </button>
              {onOpenInPlayer && (
                <button
                  type="button"
                  className="doc-video-bar-btn"
                  title="在播放器分屏中打开（支持字幕、评论与笔记）"
                  onClick={() => onOpenInPlayer(video, title)}
                >
                  分屏
                </button>
              )}
              <button
                type="button"
                className="doc-video-bar-btn is-close"
                title="收起播放器"
                aria-label="收起播放器"
                onClick={() => setPlaying(false)}
              >
                ×
              </button>
            </div>
          </div>

          <div className="doc-video-inline-body">
            {video.kind === 'file' ? (
              <video
                className="doc-video-inline-native"
                src={video.src}
                controls
                autoPlay
                playsInline
                aria-label={title}
              />
            ) : video.kind === 'youtube' ? (
              <Suspense
                fallback={
                  <div className="doc-video-inline-loading">
                    正在加载 YouTube 播放器…
                  </div>
                }
              >
                <YouTubePlayerPanel
                  variant="page"
                  selection={{
                    id: video.id,
                    title,
                    startSeconds: video.startSeconds,
                  }}
                  active={active}
                  pauseWhenHidden
                />
              </Suspense>
            ) : (
              <Suspense
                fallback={
                  <div className="doc-video-inline-loading">
                    正在加载 Bilibili 播放器…
                  </div>
                }
              >
                <BilibiliPlayerPanel
                  variant="page"
                  selection={{
                    id: activeBiliId,
                    title,
                    startSeconds: activeBiliStart,
                  }}
                  active={active}
                  pauseWhenHidden
                  onSelectPage={(nextId) => {
                    setActiveBiliId(nextId);
                    setActiveBiliStart(0);
                  }}
                />
              </Suspense>
            )}
          </div>
        </div>
      ) : (
        <div className="doc-video-poster-shell">
          <button
            type="button"
            className={`workbench-video-card doc-video-poster-btn${video.kind === 'bilibili' || video.kind === 'bilibili-short' ? ' is-bilibili' : ''}`}
            style={{
              display: 'block',
              width: '100%',
              maxWidth: '100%',
              padding: 0,
            }}
            data-document-video={source}
            data-video-title={title}
            data-video-line={
              videoLine !== undefined ? String(videoLine) : undefined
            }
            aria-label={`直接播放 ${title}`}
            title={
              videoLine !== undefined
                ? '单击直接播放 · 拖右/右下边缘调大小 · 长按拖动到其他段落'
                : '单击直接播放 · 拖右/右下边缘调大小'
            }
            disabled={resolvingShort}
            onClick={() => void handleStartInlinePlay()}
          >
            <span
              className="workbench-video-cover doc-video-cover-box"
              style={{
                position: 'relative',
                display: 'block',
                width: '100%',
                aspectRatio: '16 / 9',
                overflow: 'hidden',
              }}
              aria-hidden="true"
            >
              {video.kind === 'youtube' ? (
                <img
                  className="doc-video-cover-media"
                  style={{
                    position: 'absolute',
                    inset: 0,
                    width: '100%',
                    height: '100%',
                    maxWidth: 'none',
                    maxHeight: 'none',
                    objectFit: 'cover',
                    display: 'block',
                    margin: 0,
                    border: 0,
                  }}
                  src={thumbnailUrl(video.id)}
                  alt=""
                  loading="lazy"
                  draggable={false}
                  referrerPolicy="no-referrer"
                />
              ) : video.kind === 'bilibili' ||
                video.kind === 'bilibili-short' ? (
                hydratedCover ? (
                  <>
                    <img
                      className="doc-video-cover-media"
                      style={{
                        position: 'absolute',
                        inset: 0,
                        width: '100%',
                        height: '100%',
                        maxWidth: 'none',
                        maxHeight: 'none',
                        objectFit: 'cover',
                        display: 'block',
                        margin: 0,
                        border: 0,
                      }}
                      src={hydratedCover}
                      alt=""
                      loading="lazy"
                      draggable={false}
                      referrerPolicy="no-referrer"
                    />
                    <span className="workbench-video-bili-badge">
                      {platformBadge}
                    </span>
                  </>
                ) : (
                  <span className="workbench-video-bili-placeholder doc-video-fill-placeholder">
                    <span className="workbench-video-bili-tag">
                      {video.kind === 'bilibili'
                        ? video.page > 1
                          ? `Bilibili · ${video.bvid} · P${video.page}`
                          : `Bilibili · ${video.bvid}`
                        : 'Bilibili 视频'}
                    </span>
                    <span className="workbench-video-bili-title">{title}</span>
                  </span>
                )
              ) : (
                <video
                  className="doc-video-cover-media"
                  style={{
                    position: 'absolute',
                    inset: 0,
                    width: '100%',
                    height: '100%',
                    maxWidth: 'none',
                    maxHeight: 'none',
                    objectFit: 'cover',
                    display: 'block',
                    margin: 0,
                    border: 0,
                  }}
                  src={filePreviewSrc}
                  muted
                  playsInline
                  preload="metadata"
                />
              )}
              <span className="workbench-video-card-play">
                {resolvingShort ? '…' : '▶'}
              </span>
            </span>
          </button>

          {onOpenInPlayer && (
            <button
              type="button"
              className="doc-video-poster-split"
              title="改为在播放器分屏打开"
              onClick={(e) => {
                e.stopPropagation();
                onOpenInPlayer(video, title);
              }}
            >
              分屏
            </button>
          )}

          {resolveError && (
            <p className="doc-video-inline-error" role="alert">
              {resolveError}
            </p>
          )}
        </div>
      )}

      {/* Free Drag Resize Handles (Right Edge & Bottom-Right Corner — max 100% line width) */}
      <div
        className="doc-video-resize-e"
        role="separator"
        aria-orientation="vertical"
        aria-label="拖动调整视频宽度"
        title="左右拖动调整宽度 · 双击切换满行宽"
        onPointerDown={(e) => handleResizePointerDown(e, 'e')}
        onDoubleClick={toggleFullLineWidth}
      />
      <div
        className="doc-video-resize-se"
        role="separator"
        aria-label="拖动调整视频尺寸"
        title="拖动自由缩放（最大到行边界）· 双击切换满行宽"
        onPointerDown={(e) => handleResizePointerDown(e, 'se')}
        onDoubleClick={toggleFullLineWidth}
      />

      {resizing && (
        <div className="doc-video-resize-hud" role="status">
          {resizing.snappedFull
            ? `100% · 已贴合行边界 (${resizing.liveWidthPx}px)`
            : `${resizing.pct}% · ${resizing.liveWidthPx}px`}
        </div>
      )}
    </div>
  );
}
