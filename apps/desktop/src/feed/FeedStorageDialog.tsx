import React, { useCallback, useEffect, useState } from 'react';
import { feedApi } from './feed-api';
import type { FeedStorageStats } from './types';

interface FeedStorageDialogProps {
  isOpen: boolean;
  refreshIntervalMin: number;
  onChangeRefreshInterval: (minutes: number) => void;
  onDataChanged: () => Promise<void>;
  onClose: () => void;
}

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export const FeedStorageDialog: React.FC<FeedStorageDialogProps> = ({
  isOpen,
  refreshIntervalMin,
  onChangeRefreshInterval,
  onDataChanged,
  onClose,
}) => {
  const [stats, setStats] = useState<FeedStorageStats | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const [pruneDays, setPruneDays] = useState(30);

  const loadStats = useCallback(async () => {
    try {
      const next = await feedApi.storageInfo();
      setStats(next);
    } catch (err) {
      setNotice(
        `读取存储信息失败：${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    setNotice('');
    void loadStats();
  }, [isOpen, loadStats]);

  if (!isOpen) return null;

  const runAction = async (
    key: string,
    fn: () => Promise<string>,
    refreshParent = true,
  ) => {
    setBusy(key);
    setNotice('');
    try {
      const msg = await fn();
      setNotice(msg);
      await loadStats();
      if (refreshParent) {
        await onDataChanged();
      }
    } catch (err) {
      setNotice(
        `操作失败：${err instanceof Error ? err.message : String(err)}`,
      );
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="feed-dialog-overlay" onClick={onClose}>
      <div
        className="feed-dialog-box is-storage-dialog"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="feed-dialog-header">
          <h3 className="feed-dialog-title">订阅存储治理与自动同步</h3>
          <button type="button" className="feed-text-btn" onClick={onClose}>
            关闭
          </button>
        </div>

        <div className="feed-dialog-body">
          {notice && <div className="feed-storage-notice">{notice}</div>}

          <div className="feed-storage-grid">
            <div className="feed-storage-card">
              <span className="feed-storage-label">SQLite 数据库</span>
              <strong className="feed-storage-value">
                {stats ? formatBytes(stats.dbBytes + stats.walBytes) : '—'}
              </strong>
              <small className="feed-storage-sub">
                {stats
                  ? `共 ${stats.totalArticles} 篇 · 可压缩 ${formatBytes(stats.reclaimableBytes)}`
                  : '统计中...'}
              </small>
            </div>

            <div className="feed-storage-card">
              <span className="feed-storage-label">已提取全文缓存</span>
              <strong className="feed-storage-value">
                {stats ? formatBytes(stats.fullTextBytes) : '—'}
              </strong>
              <small className="feed-storage-sub">
                {stats ? `${stats.fullTextCount} 篇已替换全文` : '统计中...'}
              </small>
            </div>

            <div className="feed-storage-card">
              <span className="feed-storage-label">播客音频与字幕</span>
              <strong className="feed-storage-value">
                {stats ? formatBytes(stats.audioCacheBytes) : '—'}
              </strong>
              <small className="feed-storage-sub">
                删源/清理旧文时自动回收
              </small>
            </div>

            <div className="feed-storage-card">
              <span className="feed-storage-label">双语译文缓存</span>
              <strong className="feed-storage-value">
                {stats ? formatBytes(stats.translationBytes) : '—'}
              </strong>
              <small className="feed-storage-sub">
                已统一收纳至本地数据目录
              </small>
            </div>
          </div>

          <div className="feed-storage-section">
            <div className="feed-storage-row">
              <div>
                <div className="feed-storage-row-title">后台静默自动刷新</div>
                <div className="feed-storage-row-desc">
                  基于 HTTP ETag / 304 增量轮询，无更新源零解析开销
                </div>
              </div>
              <select
                className="feed-storage-select"
                value={refreshIntervalMin}
                onChange={(e) =>
                  onChangeRefreshInterval(Number(e.target.value))
                }
              >
                <option value={0}>仅手动刷新</option>
                <option value={15}>每 15 分钟</option>
                <option value={30}>每 30 分钟</option>
                <option value={60}>每 60 分钟</option>
              </select>
            </div>

            <div className="feed-storage-row">
              <div>
                <div className="feed-storage-row-title">清理过期已读文章</div>
                <div className="feed-storage-row-desc">
                  保留所有未读与星标文章，并记录水位线防止旧文重新抓回
                </div>
              </div>
              <div className="feed-storage-inline-actions">
                <select
                  className="feed-storage-select"
                  value={pruneDays}
                  onChange={(e) => setPruneDays(Number(e.target.value))}
                >
                  <option value={7}>7 天前</option>
                  <option value={30}>30 天前</option>
                  <option value={90}>90 天前</option>
                </select>
                <button
                  type="button"
                  className="feed-text-btn"
                  disabled={busy !== null}
                  onClick={() =>
                    void runAction('prune', async () => {
                      const deleted = await feedApi.pruneOldRead(pruneDays);
                      return `已清理 ${deleted} 篇超过 ${pruneDays} 天的已读旧文及其缓存。`;
                    })
                  }
                >
                  {busy === 'prune' ? '清理中...' : '立即清理'}
                </button>
              </div>
            </div>

            <div className="feed-storage-row">
              <div>
                <div className="feed-storage-row-title">释放全文提取缓存</div>
                <div className="feed-storage-row-desc">
                  将已抓取全文的文章恢复为原始 RSS 摘要，缩小数据库体积
                </div>
              </div>
              <button
                type="button"
                className="feed-text-btn"
                disabled={busy !== null || (stats?.fullTextCount ?? 0) === 0}
                onClick={() =>
                  void runAction('clear-full', async () => {
                    const count = await feedApi.clearFullTextCache();
                    return `已释放 ${count} 篇文章的全文缓存并恢复原始摘要。`;
                  })
                }
              >
                {busy === 'clear-full' ? '释放中...' : '释放全文'}
              </button>
            </div>

            <div className="feed-storage-row">
              <div>
                <div className="feed-storage-row-title">
                  压缩数据库与 FTS5 索引
                </div>
                <div className="feed-storage-row-desc">
                  执行 WAL 截断、FTS5 倒排优化与 SQLite VACUUM 物理收缩
                </div>
              </div>
              <button
                type="button"
                className="feed-text-btn"
                disabled={busy !== null}
                onClick={() =>
                  void runAction(
                    'compact',
                    async () => {
                      const after = await feedApi.compactDatabase();
                      setStats(after);
                      return `压缩完成，当前数据库体积 ${formatBytes(after.dbBytes + after.walBytes)}。`;
                    },
                    false,
                  )
                }
              >
                {busy === 'compact' ? '压缩中...' : '压缩优化'}
              </button>
            </div>

            <div className="feed-storage-row">
              <div>
                <div className="feed-storage-row-title">补全站点图标</div>
                <div className="feed-storage-row-desc">
                  为尚未缓存 Favicon 的订阅源并发拉取 32px 站点图标
                </div>
              </div>
              <button
                type="button"
                className="feed-text-btn"
                disabled={busy !== null}
                onClick={() =>
                  void runAction('icons', async () => {
                    const count = await feedApi.syncMissingIcons();
                    return count > 0
                      ? `已成功拉取 ${count} 个订阅源的站点图标。`
                      : '所有订阅源图标均已检测完毕。';
                  })
                }
              >
                {busy === 'icons' ? '拉取中...' : '补全图标'}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
