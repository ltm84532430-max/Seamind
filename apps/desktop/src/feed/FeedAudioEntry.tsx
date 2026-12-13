import { RailStarIcon } from '../components/WorkspaceSidebarRail';
import { useEpisodeState } from './FeedAudioEngine';
import { episodeTimeLabel } from './feed-audio-model';
import type { FeedArticle } from './types';

export function PlaySymbol({
  playing,
  size = 18,
}: {
  playing: boolean;
  size?: number;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 20 20"
      fill="currentColor"
      aria-hidden="true"
    >
      {playing ? (
        <>
          <rect x="4" y="3" width="4" height="14" rx="1" />
          <rect x="12" y="3" width="4" height="14" rx="1" />
        </>
      ) : (
        <path d="M5 3.2a.9.9 0 0 1 1.4-.76l10.3 6.8a.9.9 0 0 1 0 1.52l-10.3 6.8A.9.9 0 0 1 5 16.8z" />
      )}
    </svg>
  );
}

export function FeedAudioEntry({
  article,
  onPlay,
  onStar,
  compact = false,
}: {
  article: FeedArticle;
  onPlay?: (article: FeedArticle) => void;
  onStar?: (id: string, starred: boolean) => void;
  compact?: boolean;
}) {
  const { current, playing, record } = useEpisodeState(article.id);
  const time = episodeTimeLabel(record, article.audioDuration);
  const action = playing ? '暂停' : record?.position ? '继续收听' : '收听本期';
  if (compact)
    return (
      <button
        type="button"
        className="feed-article-play"
        aria-label={action + ' · ' + article.title}
        aria-pressed={playing}
        data-current={current}
        onClick={() => onPlay?.(article)}
      >
        <PlaySymbol playing={playing} size={12} />
        {time || '播客'}
      </button>
    );

  return (
    <div className="podcast-entry">
      <button
        type="button"
        className="podcast-listen"
        onClick={() => onPlay?.(article)}
        aria-pressed={playing}
      >
        <span className="podcast-disc">
          <PlaySymbol playing={playing} size={16} />
        </span>
        {action}
      </button>
      {time && <span className="podcast-length">{time}</span>}
      <span className="podcast-kind">
        <svg
          width="15"
          height="15"
          viewBox="0 0 20 20"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.6"
          aria-hidden="true"
        >
          <path d="M2 12V9a8 8 0 0 1 16 0v3" />
          <rect x="2" y="10" width="4" height="7" rx="1.5" />
          <rect x="14" y="10" width="4" height="7" rx="1.5" />
        </svg>
        播客
      </span>
      {onStar && (
        <button
          type="button"
          className="podcast-star"
          aria-pressed={article.starred}
          onClick={() => onStar(article.id, article.starred)}
        >
          <RailStarIcon filled={article.starred} />
          {article.starred ? '已收藏' : '收藏'}
        </button>
      )}
    </div>
  );
}
