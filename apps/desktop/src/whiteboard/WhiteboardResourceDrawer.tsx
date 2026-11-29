import { useMemo, useState } from 'react';
import type {
  EpubBookDocument,
  MapDocument,
  PdfBookDocument,
} from '../library/library';
import type { PaperItem } from '../literature/types';
import type { VideoItem } from '../player/types';
import {
  formatVideoTimestamp,
  parseVideoLinkInput,
} from './whiteboard-geometry';
import type {
  WhiteboardEntityKind,
  WhiteboardEntityRef,
} from './whiteboard-types';
import { IconClose, IconSearch } from './WhiteboardIcons';

export const WB_DRAG_REF_MIME = 'application/x-seamind-wb-ref';

interface WhiteboardResourceDrawerProps {
  documents: readonly MapDocument[];
  books: readonly EpubBookDocument[];
  pdfBooks: readonly PdfBookDocument[];
  videos: readonly VideoItem[];
  papers: readonly PaperItem[];
  loadingExternal: boolean;
  onRefreshExternal: () => void;
  onInsertEntity: (ref: WhiteboardEntityRef) => void;
  onClose: () => void;
}

const DRAWER_TABS: ReadonlyArray<{ id: WhiteboardEntityKind; label: string }> =
  [
    { id: 'doc', label: '笔记' },
    { id: 'mindmap', label: '导图' },
    { id: 'video', label: '播放器' },
    { id: 'ebook', label: '电子书' },
    { id: 'paper', label: '论文' },
  ];

export function WhiteboardResourceDrawer({
  documents,
  books,
  pdfBooks,
  videos,
  papers,
  loadingExternal,
  onRefreshExternal,
  onInsertEntity,
  onClose,
}: WhiteboardResourceDrawerProps) {
  const [activeTab, setActiveTab] = useState<WhiteboardEntityKind>('doc');
  const [query, setQuery] = useState('');
  const [videoUrlInput, setVideoUrlInput] = useState('');
  const [videoTitleInput, setVideoTitleInput] = useState('');
  const [videoPasteError, setVideoPasteError] = useState<string | null>(null);

  const items = useMemo<WhiteboardEntityRef[]>(() => {
    const q = query.trim().toLowerCase();
    const matches = (label: string, subtitle?: string) =>
      !q ||
      label.toLowerCase().includes(q) ||
      (subtitle?.toLowerCase().includes(q) ?? false);

    if (activeTab === 'doc') {
      return documents
        .filter((d) => d.kind === 'doc')
        .filter((d) => matches(d.title, d.category || d.relativePath))
        .slice(0, 80)
        .map((d) => ({
          kind: 'doc',
          targetRef: d.relativePath,
          label: d.title,
          subtitle: d.category || d.relativePath,
        }));
    }

    if (activeTab === 'mindmap') {
      return documents
        .filter((d) => d.kind === 'mindmap')
        .filter((d) => matches(d.title, d.category || d.relativePath))
        .slice(0, 80)
        .map((d) => ({
          kind: 'mindmap',
          targetRef: d.relativePath,
          label: d.title,
          subtitle: d.category || d.relativePath,
        }));
    }

    if (activeTab === 'video') {
      return videos
        .filter((v) => matches(v.title, v.channelName ?? v.videoId))
        .slice(0, 80)
        .map((v) => {
          const progress = Math.floor(v.progressSeconds ?? 0);
          const ts = formatVideoTimestamp(progress);
          const channel = v.channelName || 'YouTube';
          return {
            kind: 'video',
            targetRef: v.videoId,
            label: v.title || v.videoId,
            subtitle: ts ? `${channel} · 上次看到 ${ts}` : channel,
            startSeconds: progress > 0 ? progress : 0,
          };
        });
    }

    if (activeTab === 'ebook') {
      const merged: WhiteboardEntityRef[] = [
        ...books.map((b) => ({
          kind: 'ebook' as const,
          targetRef: b.relativePath,
          label: b.title,
          subtitle: `EPUB · ${b.category || '书架'}`,
        })),
        ...pdfBooks.map((p) => ({
          kind: 'ebook' as const,
          targetRef: p.relativePath,
          label: p.title,
          subtitle: `PDF · ${p.category || '书架'}`,
        })),
      ];
      return merged.filter((b) => matches(b.label, b.subtitle)).slice(0, 80);
    }

    return papers
      .filter((p) =>
        matches(
          p.title,
          [p.authors.slice(0, 2).join(', '), p.year, p.venue]
            .filter(Boolean)
            .join(' · '),
        ),
      )
      .slice(0, 80)
      .map((p) => ({
        kind: 'paper',
        targetRef: p.id,
        label: p.title,
        subtitle:
          [p.authors.slice(0, 2).join(', '), p.year, p.venue]
            .filter(Boolean)
            .join(' · ') || p.citeKey,
      }));
  }, [activeTab, books, documents, papers, pdfBooks, query, videos]);

  const handlePasteVideo = () => {
    const parsed = parseVideoLinkInput(videoUrlInput);
    if (!parsed) {
      setVideoPasteError('无法识别 YouTube 链接或 11 位视频 ID');
      return;
    }
    setVideoPasteError(null);
    const ts = formatVideoTimestamp(parsed.startSeconds);
    onInsertEntity({
      kind: 'video',
      targetRef: parsed.videoId,
      label:
        videoTitleInput.trim() ||
        (ts ? `视频片段 (${ts})` : `YouTube 视频 ${parsed.videoId}`),
      subtitle: ts ? `播放器直达 · ${ts}` : '播放器直达链接',
      startSeconds: parsed.startSeconds,
    });
    setVideoUrlInput('');
    setVideoTitleInput('');
  };

  return (
    <aside
      className="wb-resource-drawer"
      aria-label="知识库与播放器反链素材抽屉"
    >
      <div className="wb-rail-header">
        <span className="wb-rail-title">素材与反链库</span>
        <div className="wb-topbar-group">
          {(activeTab === 'video' || activeTab === 'paper') && (
            <button
              type="button"
              className="wb-tool-btn"
              onClick={onRefreshExternal}
              disabled={loadingExternal}
              title="刷新播放器与论文列表"
            >
              {loadingExternal ? '刷新中…' : '刷新'}
            </button>
          )}
          <button
            type="button"
            className="wb-mini-btn"
            onClick={onClose}
            title="收起素材抽屉"
          >
            <IconClose size={13} />
          </button>
        </div>
      </div>

      <div className="wb-drawer-tabs" role="tablist">
        {DRAWER_TABS.map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={activeTab === tab.id}
            className={`wb-drawer-tab${activeTab === tab.id ? ' is-active' : ''}`}
            onClick={() => setActiveTab(tab.id)}
          >
            {tab.label}
          </button>
        ))}
      </div>

      <div className="wb-drawer-search-wrap">
        <IconSearch size={13} />
        <input
          type="search"
          className="wb-drawer-search-input"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="筛选标题、频道或路径…"
        />
      </div>

      {activeTab === 'video' && (
        <div className="wb-video-quickpaste">
          <div className="wb-video-quickpaste-title">
            粘贴播放器链接 / 时间戳（如 ?t=125）
          </div>
          <input
            type="text"
            className="wb-video-quickpaste-input"
            value={videoUrlInput}
            onChange={(e) => {
              setVideoUrlInput(e.target.value);
              if (videoPasteError) setVideoPasteError(null);
            }}
            placeholder="https://youtu.be/xxxx?t=90 或视频 ID"
            onKeyDown={(e) => {
              if (e.key === 'Enter') handlePasteVideo();
            }}
          />
          <div className="wb-video-quickpaste-row">
            <input
              type="text"
              className="wb-video-quickpaste-input"
              value={videoTitleInput}
              onChange={(e) => setVideoTitleInput(e.target.value)}
              placeholder="自定义卡片标题（可选）"
              onKeyDown={(e) => {
                if (e.key === 'Enter') handlePasteVideo();
              }}
            />
            <button
              type="button"
              className="wb-resource-insert-btn"
              onClick={handlePasteVideo}
            >
              插入
            </button>
          </div>
          {videoPasteError && (
            <div
              className="wb-resource-sub"
              style={{ color: 'var(--wb-danger)' }}
            >
              {videoPasteError}
            </div>
          )}
        </div>
      )}

      <div className="wb-drawer-list">
        {items.length === 0 ? (
          <div className="wb-drawer-empty">
            {activeTab === 'video'
              ? '暂无播放器历史或订阅视频，可上方粘贴链接插入。'
              : '未找到匹配条目。'}
          </div>
        ) : (
          items.map((item) => (
            <div
              key={`${item.kind}-${item.targetRef}`}
              className="wb-resource-row"
              draggable
              title="拖拽到白板或点击右侧按钮插入引用卡"
              onDragStart={(e) => {
                e.dataTransfer.setData(WB_DRAG_REF_MIME, JSON.stringify(item));
                e.dataTransfer.effectAllowed = 'copy';
              }}
            >
              <div className="wb-resource-info">
                <div className="wb-resource-name" title={item.label}>
                  {item.label}
                </div>
                {item.subtitle && (
                  <div className="wb-resource-sub" title={item.subtitle}>
                    {item.subtitle}
                  </div>
                )}
              </div>
              <button
                type="button"
                className="wb-resource-insert-btn"
                onClick={() => onInsertEntity(item)}
              >
                + 插入
              </button>
            </div>
          ))
        )}
      </div>
    </aside>
  );
}
