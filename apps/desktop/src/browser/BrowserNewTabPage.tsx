import { useState, type FormEvent } from 'react';
import {
  formatClipModeLabel,
  type BrowserBookmark,
  type BrowserClipRecord,
  type BrowserHistoryItem,
} from './browser-types';
import { buildFaviconBadge, formatDisplayHost } from './browser-url';
import {
  IconClose,
  IconGoogleMark,
  IconPlus,
  IconSearch,
} from './BrowserIcons';

interface BrowserNewTabPageProps {
  bookmarks: BrowserBookmark[];
  history: BrowserHistoryItem[];
  clips: BrowserClipRecord[];
  onOpenUrl: (input: string) => void;
  onDeleteBookmark: (id: string) => void;
  onAddBookmark: (url: string, title: string) => void;
  onOpenClipRecord: (record: BrowserClipRecord) => void;
  onOpenClipperDrawer: () => void;
  onClearHistory: () => void;
}

function formatShortTime(ts: number): string {
  if (!ts) return '';
  try {
    const d = new Date(ts);
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    const hh = String(d.getHours()).padStart(2, '0');
    const mi = String(d.getMinutes()).padStart(2, '0');
    return `${mm}-${dd} ${hh}:${mi}`;
  } catch {
    return '';
  }
}

export default function BrowserNewTabPage({
  bookmarks,
  history,
  clips,
  onOpenUrl,
  onDeleteBookmark,
  onAddBookmark,
  onOpenClipRecord,
  onOpenClipperDrawer,
  onClearHistory,
}: BrowserNewTabPageProps) {
  const [searchText, setSearchText] = useState('');
  const [addingBookmark, setAddingBookmark] = useState(false);
  const [newBmTitle, setNewBmTitle] = useState('');
  const [newBmUrl, setNewBmUrl] = useState('');

  const handleSearchSubmit = (event: FormEvent) => {
    event.preventDefault();
    const q = searchText.trim();
    if (!q) return;
    onOpenUrl(q);
  };

  const handleSaveBookmark = (event: FormEvent) => {
    event.preventDefault();
    const url = newBmUrl.trim();
    if (!url) return;
    const normalized = /^https?:\/\//i.test(url) ? url : `https://${url}`;
    const title = newBmTitle.trim() || formatDisplayHost(normalized);
    onAddBookmark(normalized, title);
    setNewBmTitle('');
    setNewBmUrl('');
    setAddingBookmark(false);
  };

  return (
    <div className="br-ntp">
      <div className="br-ntp-container">
        <section className="br-ntp-search-stage" aria-label="Google 检索">
          <div className="br-ntp-wordmark" aria-hidden="true">
            <IconGoogleMark size={20} className="br-ntp-wordmark-icon" />
            <span>Google</span>
          </div>

          <form className="br-ntp-search-form" onSubmit={handleSearchSubmit}>
            <span className="br-ntp-search-glyph" aria-hidden="true">
              <IconSearch size={15} />
            </span>
            <input
              type="text"
              className="br-ntp-search-input"
              value={searchText}
              onChange={(event) => setSearchText(event.target.value)}
              placeholder="在 Google 搜索或输入网址…"
              aria-label="在 Google 搜索或输入网址"
              autoFocus
            />
            <button
              type="submit"
              className="br-ntp-search-enter"
              disabled={!searchText.trim()}
              title="按 Enter 检索或打开网页"
            >
              ↵
            </button>
          </form>
        </section>

        <section className="br-ntp-section" aria-label="常用站点">
          <div className="br-ntp-section-head">
            <div className="br-ntp-section-title-group">
              <h2 className="br-ntp-section-title">常用站点</h2>
              <span className="br-ntp-count">{bookmarks.length}</span>
            </div>
            <button
              type="button"
              className="br-ntp-subtle-btn"
              onClick={() => setAddingBookmark((prev) => !prev)}
            >
              {addingBookmark ? (
                '取消'
              ) : (
                <>
                  <IconPlus size={12} />
                  <span>添加站点</span>
                </>
              )}
            </button>
          </div>

          {addingBookmark && (
            <form className="br-ntp-add-bm" onSubmit={handleSaveBookmark}>
              <input
                type="text"
                className="br-ntp-add-bm-input"
                value={newBmTitle}
                onChange={(event) => setNewBmTitle(event.target.value)}
                placeholder="名称（如：Google Scholar）"
              />
              <input
                type="text"
                className="br-ntp-add-bm-input is-url"
                value={newBmUrl}
                onChange={(event) => setNewBmUrl(event.target.value)}
                placeholder="网址（如：https://scholar.google.com）"
              />
              <button type="submit" className="br-ntp-add-bm-submit">
                添加
              </button>
            </form>
          )}

          <div className="br-ntp-bookmark-grid">
            {bookmarks.map((bm) => (
              <div key={bm.id} className="br-ntp-bm-card">
                <button
                  type="button"
                  className="br-ntp-bm-main"
                  onClick={() => onOpenUrl(bm.url)}
                  title={`${bm.title} (${bm.url})`}
                >
                  <span className="br-ntp-bm-badge">
                    {buildFaviconBadge(bm.url, bm.title)}
                  </span>
                  <span className="br-ntp-bm-meta">
                    <span className="br-ntp-bm-title">{bm.title}</span>
                    <span className="br-ntp-bm-host">
                      {formatDisplayHost(bm.url)}
                    </span>
                  </span>
                </button>
                <button
                  type="button"
                  className="br-ntp-bm-del"
                  title="移除书签"
                  aria-label={`移除书签 ${bm.title}`}
                  onClick={() => onDeleteBookmark(bm.id)}
                >
                  <IconClose size={11} />
                </button>
              </div>
            ))}
          </div>
        </section>

        <div className="br-ntp-bottom-grid">
          <section className="br-ntp-panel" aria-label="最近浏览">
            <div className="br-ntp-panel-head">
              <div className="br-ntp-section-title-group">
                <h2 className="br-ntp-section-title">最近浏览</h2>
                <span className="br-ntp-count">{history.length}</span>
              </div>
              {history.length > 0 && (
                <button
                  type="button"
                  className="br-ntp-head-action"
                  onClick={onClearHistory}
                >
                  清空
                </button>
              )}
            </div>
            {history.length === 0 ? (
              <div className="br-ntp-empty">暂无浏览记录</div>
            ) : (
              <ul className="br-ntp-list">
                {history.slice(0, 8).map((item) => (
                  <li key={item.id} className="br-ntp-list-item">
                    <button
                      type="button"
                      className="br-ntp-row-btn"
                      onClick={() => onOpenUrl(item.url)}
                      title={item.url}
                    >
                      <span className="br-ntp-row-title">
                        {item.title || formatDisplayHost(item.url)}
                      </span>
                      <span className="br-ntp-row-host">
                        {formatDisplayHost(item.url)}
                      </span>
                      <span className="br-ntp-row-time">
                        {formatShortTime(item.visitedAt)}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="br-ntp-panel" aria-label="最近剪藏">
            <div className="br-ntp-panel-head">
              <div className="br-ntp-section-title-group">
                <h2 className="br-ntp-section-title">最近剪藏</h2>
                <span className="br-ntp-count">{clips.length}</span>
              </div>
              <button
                type="button"
                className="br-ntp-head-action"
                onClick={onOpenClipperDrawer}
              >
                按 URL 直抓
              </button>
            </div>
            {clips.length === 0 ? (
              <div className="br-ntp-empty">
                浏览网页时可一键抓取正文、选区、表格或代码入库
              </div>
            ) : (
              <ul className="br-ntp-list">
                {clips.slice(0, 8).map((clip) => (
                  <li key={clip.id} className="br-ntp-list-item">
                    <button
                      type="button"
                      className="br-ntp-row-btn"
                      onClick={() => onOpenClipRecord(clip)}
                      title={clip.url}
                    >
                      <span className="br-ntp-mode-tag">
                        {formatClipModeLabel(clip.mode)}
                      </span>
                      <span className="br-ntp-row-title">{clip.title}</span>
                      <span className="br-ntp-row-time">
                        {formatShortTime(clip.createdAt)}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
