import type { FeedAsrCaption } from './feed-asr-api';

export interface EpisodeProgress {
  duration: number;
  position: number;
}

const storageKey = 'seamind.feed.episode-progress.v1';
const historyLimit = 300;
export type EpisodeHistory = ReadonlyMap<string, EpisodeProgress>;

export function readEpisodeHistory(): EpisodeHistory {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(storageKey) || '[]');
    if (!Array.isArray(raw)) return new Map();
    const result = new Map<string, EpisodeProgress>();
    for (const entry of raw.slice(-historyLimit)) {
      if (!Array.isArray(entry)) continue;
      const [id, value] = entry;
      if (
        typeof id === 'string' &&
        Number.isFinite(value?.duration) &&
        value.duration >= 0 &&
        Number.isFinite(value.position) &&
        value.position >= 0
      )
        result.set(id, { duration: value.duration, position: value.position });
    }
    return result;
  } catch {
    return new Map();
  }
}

export function writeEpisodeHistory(history: EpisodeHistory) {
  try {
    localStorage.setItem(storageKey, JSON.stringify([...history]));
  } catch {
    // The in-memory copy still works if storage is unavailable.
  }
}

// Only the audio element can establish a verified duration. RSS data is a fallback.
export function recordEpisode(
  history: EpisodeHistory,
  id: string,
  duration: number,
  position?: number,
): EpisodeHistory {
  const previous = history.get(id);
  const measured =
    Number.isFinite(duration) && duration > 0
      ? duration
      : (previous?.duration ?? 0);
  const time = position ?? previous?.position ?? 0;
  const resume =
    Number.isFinite(time) && time > 0 && (!measured || time < measured - 1)
      ? time
      : 0;
  if (previous?.duration === measured && previous.position === resume)
    return history;
  const next = new Map(history);
  next.delete(id);
  next.set(id, { duration: measured, position: resume });
  if (next.size > historyLimit) next.delete(next.keys().next().value!);
  return next;
}

export function formatAudioTime(seconds: number) {
  const value = Number.isFinite(seconds) ? Math.max(0, Math.floor(seconds)) : 0;
  const mm = String(Math.floor(value / 60) % 60).padStart(2, '0');
  const ss = String(value % 60).padStart(2, '0');
  const hours = Math.floor(value / 3600);
  return (hours ? hours + ':' : '') + mm + ':' + ss;
}

export function episodeTimeLabel(
  record: EpisodeProgress | undefined,
  feedDuration?: number | null,
) {
  if (record?.duration) return formatAudioTime(record.duration);
  if (!feedDuration || !Number.isFinite(feedDuration) || feedDuration <= 0)
    return '';
  return '约 ' + formatAudioTime(feedDuration);
}

export function activeCaptionIndex(cues: FeedAsrCaption[], time: number) {
  for (let i = cues.length - 1; i >= 0; --i) {
    if (time >= cues[i].start && time < cues[i].end) return i;
  }
  return -1;
}
