import { describe, expect, it } from 'vitest';
import {
  buildTrackWaveform,
  computeLiveBarScale,
  MINI_WAVEFORM_BAR_COUNT,
  resolveWaveformBarState,
} from '../src/media/audio-waveform';

describe('audio-waveform', () => {
  it('generates deterministic normalized envelopes per track seed', () => {
    const a1 = buildTrackWaveform('video:abc:Title A');
    const a2 = buildTrackWaveform('video:abc:Title A');
    const b = buildTrackWaveform('podcast:xyz:Title B');

    expect(a1).toHaveLength(MINI_WAVEFORM_BAR_COUNT);
    expect(a1).toEqual(a2);
    expect(a1).not.toEqual(b);
    for (const value of a1) {
      expect(value).toBeGreaterThanOrEqual(0.16);
      expect(value).toBeLessThanOrEqual(1);
    }
    expect(Math.max(...a1)).toBe(1);
  });

  it('flattens bar scale when muted and gently scales down when paused', () => {
    const base = 0.9;
    const mutedScale = computeLiveBarScale(base, 12, 44, 0.25, 1.5, true, true);
    const pausedScale = computeLiveBarScale(
      base,
      12,
      44,
      0.25,
      1.5,
      false,
      false,
    );
    const playingA = computeLiveBarScale(base, 12, 44, 0.25, 0.2, true, false);
    const playingB = computeLiveBarScale(base, 12, 44, 0.25, 1.8, true, false);

    expect(mutedScale).toBeLessThanOrEqual(0.32);
    expect(pausedScale).toBeCloseTo(base * 0.88, 3);
    expect(playingA).not.toBe(playingB);
    expect(playingA).toBeGreaterThanOrEqual(0.16);
    expect(playingA).toBeLessThanOrEqual(1);
  });

  it('classifies played, preview, buffered, and idle waveform bars', () => {
    expect(resolveWaveformBarState(1, 10, 0.3, 0.6, 0.5)).toBe('played');
    expect(resolveWaveformBarState(4, 10, 0.3, 0.6, 0.5)).toBe('preview');
    expect(resolveWaveformBarState(5, 10, 0.3, 0.6, 0.5)).toBe('buffered');
    expect(resolveWaveformBarState(8, 10, 0.3, 0.6, 0.5)).toBe('idle');
    // Hover behind playhead does not mark future bars as preview
    expect(resolveWaveformBarState(4, 10, 0.3, 0.6, 0.2)).toBe('buffered');
  });
});
