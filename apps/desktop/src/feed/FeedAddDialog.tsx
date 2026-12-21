import React, { useEffect, useState } from 'react';
import type { FeedSection } from './feed-section-model';

interface FeedAddDialogProps {
  isOpen: boolean;
  section?: FeedSection;
  categories?: string[];
  onClose: () => void;
  onAdd: (
    url: string,
    category?: string,
    customTitle?: string,
  ) => Promise<void>;
}

const PRESET_ARTICLE_FEEDS = [
  {
    name: '阮一峰的网络日志',
    url: 'https://www.ruanyifeng.com/blog/atom.xml',
    category: '技术博客',
  },
  {
    name: 'Rust 官方博客',
    url: 'https://blog.rust-lang.org/feed.xml',
    category: '技术博客',
  },
  {
    name: 'GitHub 官方博客',
    url: 'https://github.blog/feed/',
    category: '技术博客',
  },
  {
    name: 'Hacker News Top',
    url: 'https://news.ycombinator.com/rss',
    category: '资讯聚合',
  },
  {
    name: 'Solidot 奇客',
    url: 'https://www.solidot.org/index.rss',
    category: '资讯聚合',
  },
];

const PRESET_PODCAST_FEEDS = [
  {
    name: 'Goldman Sachs · Exchanges',
    url: 'https://feeds.megaphone.fm/GLD4133496924',
    category: '金融与量化',
  },
  {
    name: 'Morgan Stanley · Thoughts on the Market',
    url: 'https://feeds.megaphone.fm/thoughtsonmarket',
    category: '金融与量化',
  },
  {
    name: 'Bloomberg · Odd Lots',
    url: 'https://feeds.megaphone.fm/BLM2451951590',
    category: '金融与量化',
  },
  {
    name: 'IMF Podcasts',
    url: 'https://feeds.simplecast.com/7xXq1w_K',
    category: '金融与量化',
  },
  {
    name: 'The ECB Podcast',
    url: 'https://www.ecb.europa.eu/rss/podcast.html',
    category: '金融与量化',
  },
];

export const FeedAddDialog: React.FC<FeedAddDialogProps> = ({
  isOpen,
  section = 'articles',
  categories = [],
  onClose,
  onAdd,
}) => {
  const isPodcast = section === 'podcasts';
  const presets = isPodcast ? PRESET_PODCAST_FEEDS : PRESET_ARTICLE_FEEDS;
  const defaultCategory = isPodcast ? '金融与量化' : '技术博客';
  const [url, setUrl] = useState('');
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState(defaultCategory);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (isOpen) {
      setCategory(defaultCategory);
      setError('');
    }
  }, [isOpen, defaultCategory]);

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanUrl = url.trim();
    if (!cleanUrl) {
      setError(
        isPodcast ? '请输入播客订阅链接或主页地址' : '请输入订阅源或博客地址',
      );
      return;
    }
    setError('');
    setSubmitting(true);
    try {
      await onAdd(
        cleanUrl,
        category.trim() || undefined,
        title.trim() || undefined,
      );
      setUrl('');
      setTitle('');
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleSelectPreset = (preset: (typeof PRESET_ARTICLE_FEEDS)[0]) => {
    setUrl(preset.url);
    setTitle(preset.name);
    setCategory(preset.category);
  };

  return (
    <div className="feed-dialog-overlay" onClick={onClose}>
      <div className="feed-dialog-box" onClick={(e) => e.stopPropagation()}>
        <div className="feed-dialog-header">
          <h3 className="feed-dialog-title">
            {isPodcast ? '添加播客订阅' : '添加博客 / RSS 订阅'}
          </h3>
          <button type="button" className="feed-text-btn" onClick={onClose}>
            关闭
          </button>
        </div>

        <form onSubmit={handleSubmit}>
          <div className="feed-dialog-body">
            {error && (
              <div style={{ color: 'var(--accent)', fontSize: '13px' }}>
                {error}
              </div>
            )}

            <div className="feed-dialog-field">
              <label className="feed-dialog-label">
                {isPodcast
                  ? '播客 RSS / Atom 链接或节目主页（支持音频节目解析）'
                  : '网站主页、YouTube 频道或订阅链接（自动发现 RSS / Atom / JSON Feed）'}
              </label>
              <input
                type="text"
                className="feed-dialog-input"
                placeholder={
                  isPodcast
                    ? '例如 https://feeds.megaphone.fm/GLD4133496924'
                    : '例如 blog.rust-lang.org 或 https://example.com/feed.xml'
                }
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                autoFocus
                required
              />
            </div>

            <div className="feed-dialog-field">
              <label className="feed-dialog-label">
                {isPodcast ? '快捷推荐播客源' : '快捷预设源推荐'}
              </label>
              <div className="feed-presets">
                {presets.map((p) => (
                  <button
                    type="button"
                    key={p.url}
                    className="feed-preset-chip"
                    onClick={() => handleSelectPreset(p)}
                  >
                    {p.name}
                  </button>
                ))}
              </div>
            </div>

            <div className="feed-dialog-field">
              <label className="feed-dialog-label">
                自定义名称 (可选，留空将自动抓取)
              </label>
              <input
                type="text"
                className="feed-dialog-input"
                placeholder={isPodcast ? '我的播客' : '我的博客'}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />
            </div>

            <div className="feed-dialog-field">
              <label className="feed-dialog-label">归类分组</label>
              <input
                type="text"
                list="feed-category-suggestions"
                className="feed-dialog-input"
                placeholder="选择已有分类或输入新分类名称"
                value={category}
                onChange={(e) => setCategory(e.target.value)}
              />
              {categories.length > 0 && (
                <datalist id="feed-category-suggestions">
                  {categories.map((cat) => (
                    <option key={cat} value={cat} />
                  ))}
                </datalist>
              )}
            </div>
          </div>

          <div className="feed-dialog-footer">
            <button
              type="button"
              className="feed-text-btn"
              onClick={onClose}
              disabled={submitting}
            >
              取消
            </button>
            <button
              type="submit"
              className="feed-text-btn is-primary"
              disabled={submitting}
            >
              {submitting ? '抓取中...' : '确认添加'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
