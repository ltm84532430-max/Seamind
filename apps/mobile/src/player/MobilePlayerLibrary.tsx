import { useState, type FormEvent } from 'react';
import type { MediaItem, Playlist, QueueSnapshot } from './mobile-player-api';

interface Props {
  queue: QueueSnapshot;
  playlists: Playlist[];
  selectedPlaylist: string;
  playlistItems: MediaItem[];
  history: MediaItem[];
  onOpen(item: MediaItem): void;
  onAddToQueue(mediaId: string): void;
  onRemoveFromQueue(mediaId: string): void;
  onSelectPlaylist(playlistId: string): void;
  onCreatePlaylist(name: string): Promise<boolean>;
  onDeletePlaylist(): void;
  onRemoveFromPlaylist(mediaId: string): void;
}

export default function MobilePlayerLibrary({
  queue,
  playlists,
  selectedPlaylist,
  playlistItems,
  history,
  onOpen,
  onAddToQueue,
  onRemoveFromQueue,
  onSelectPlaylist,
  onCreatePlaylist,
  onDeletePlaylist,
  onRemoveFromPlaylist,
}: Props) {
  const [playlistName, setPlaylistName] = useState('');

  const createPlaylist = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void onCreatePlaylist(playlistName).then((created) => {
      if (created) setPlaylistName('');
    });
  };

  return (
    <>
      <section
        className="mobile-player-history"
        aria-labelledby="queue-heading"
      >
        <h2 id="queue-heading">播放队列</h2>
        {queue.items.length === 0 ? (
          <p>加入队列后可按顺序继续播放。</p>
        ) : (
          <ul>
            {queue.items.map((item) => (
              <li key={item.mediaId}>
                <button
                  type="button"
                  aria-current={
                    queue.activeMediaId === item.mediaId ? 'true' : undefined
                  }
                  onClick={() => onOpen(item)}
                >
                  <span>
                    {queue.activeMediaId === item.mediaId ? '正在播放 · ' : ''}
                    {item.title}
                  </span>
                  <small>
                    {item.progressSeconds
                      ? `${Math.floor(item.progressSeconds)} 秒`
                      : '未开始'}
                  </small>
                </button>
                <button
                  type="button"
                  aria-label={`移出队列：${item.title}`}
                  onClick={() => onRemoveFromQueue(item.mediaId)}
                >
                  移除
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section
        className="mobile-player-history"
        aria-labelledby="playlists-heading"
      >
        <h2 id="playlists-heading">我的列表</h2>
        <form className="mobile-player-input-row" onSubmit={createPlaylist}>
          <input
            aria-label="新列表名称"
            autoComplete="off"
            enterKeyHint="done"
            value={playlistName}
            onChange={(event) => setPlaylistName(event.target.value)}
            placeholder="新列表名称"
          />
          <button type="submit">新建</button>
        </form>
        {playlists.length > 0 && (
          <div className="mobile-player-input-row">
            <select
              aria-label="选择列表"
              value={selectedPlaylist}
              onChange={(event) => onSelectPlaylist(event.target.value)}
            >
              <option value="">选择列表</option>
              {playlists.map((item) => (
                <option key={item.playlistId} value={item.playlistId}>
                  {item.name} · {item.itemCount}
                </option>
              ))}
            </select>
            {selectedPlaylist && (
              <button type="button" onClick={onDeletePlaylist}>
                删除
              </button>
            )}
          </div>
        )}
        {selectedPlaylist && (
          <ul>
            {playlistItems.map((item) => (
              <li key={item.mediaId}>
                <button type="button" onClick={() => onOpen(item)}>
                  <span>{item.title}</span>
                </button>
                <button
                  type="button"
                  aria-label={`移出列表：${item.title}`}
                  onClick={() => onRemoveFromPlaylist(item.mediaId)}
                >
                  移除
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section
        className="mobile-player-history"
        aria-labelledby="history-heading"
      >
        <h2 id="history-heading">最近播放</h2>
        {history.length === 0 ? (
          <p>打开媒体后会显示在这里。</p>
        ) : (
          <ul>
            {history.map((item) => (
              <li key={item.mediaId}>
                <button type="button" onClick={() => onOpen(item)}>
                  <span>{item.title}</span>
                  <small>
                    {item.finished
                      ? '已看完'
                      : item.progressSeconds
                        ? `继续播放 · ${Math.floor(item.progressSeconds)} 秒`
                        : '未开始'}
                  </small>
                </button>
                <button
                  type="button"
                  aria-label={`加入队列：${item.title}`}
                  onClick={() => onAddToQueue(item.mediaId)}
                >
                  加入队列
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}
