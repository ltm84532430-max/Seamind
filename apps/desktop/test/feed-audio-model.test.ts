import { describe, expect, it, vi, afterEach } from 'vitest';
import {
  activeCaptionIndex,
  episodeTimeLabel,
  formatAudioTime,
  readEpisodeHistory,
  recordEpisode,
  writeEpisodeHistory,
  type EpisodeHistory,
} from '../src/feed/feed-audio-model';

describe('podcast display and resume', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('shows feed estimates only until playback supplies the duration', () => {
    expect(episodeTimeLabel(undefined, 38)).toBe('约 00:38');
    const history = recordEpisode(new Map(), 'episode', 38 * 60 + 9.8);
    expect(episodeTimeLabel(history.get('episode'), 38)).toBe('38:09');
    expect(episodeTimeLabel(undefined, -1)).toBe('');
    expect(formatAudioTime(3661)).toBe('1:01:01');
    expect(formatAudioTime(Infinity)).toBe('00:00');
  });

  it('preserves the playhead through metadata changes and clears it near the end', () => {
    const first = recordEpisode(new Map(), 'a', 90, 25);
    const second = recordEpisode(first, 'a', 120);
    expect(second.get('a')).toEqual({ duration: 120, position: 25 });
    expect(recordEpisode(second, 'a', Infinity, 25)).toBe(second);
    expect(recordEpisode(second, 'a', NaN, 119.9).get('a')).toEqual({
      duration: 120,
      position: 0,
    });
    expect(recordEpisode(second, 'a', 20).get('a')?.position).toBe(0);
    expect(first.get('a')?.duration).toBe(90);
  });

  it('bounds local records and ignores corrupt entries', () => {
    let raw = 'not json';
    vi.stubGlobal('localStorage', {
      getItem: () => raw,
      setItem: (_: string, data: string) => {
        raw = data;
      },
    });
    expect(readEpisodeHistory().size).toBe(0);
    raw = JSON.stringify([
      ['bad', { duration: -1, position: 1 }],
      null,
      ['ok', { duration: 19, position: 3 }],
    ]);
    let history: EpisodeHistory = readEpisodeHistory();
    expect([...history.keys()]).toEqual(['ok']);
    for (let i = 0; i < 300; ++i)
      history = recordEpisode(history, String(i), 60, 4);
    writeEpisodeHistory(history);
    expect(readEpisodeHistory().size).toBe(300);
    expect(readEpisodeHistory().has('ok')).toBe(false);
    expect(readEpisodeHistory().get('299')).toEqual({
      duration: 60,
      position: 4,
    });
  });

  it('highlights only the current segment and prefers the latest matching caption', () => {
    const cues = [
      [2, 6],
      [5, 9],
      [10, 11],
    ].map(([start, end]) => ({
      sessionId: 's',
      start,
      end,
      text: String(start),
      error: null,
      isFinal: true,
    }));
    expect(activeCaptionIndex(cues, 0)).toBe(-1);
    expect(activeCaptionIndex(cues, 2)).toBe(0);
    expect(activeCaptionIndex(cues, 5.5)).toBe(1);
    expect(activeCaptionIndex(cues, 9)).toBe(-1);
    expect(activeCaptionIndex(cues, 10)).toBe(2);
  });
});
