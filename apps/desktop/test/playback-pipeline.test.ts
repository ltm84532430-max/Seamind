import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  classifyFailure,
  localStreams,
  validateStreams,
  safeFailure,
  retryPlan,
} from '../src/player/playback-pipeline';
import { proxiedFetch } from '../src/player/youtube-proxy';
import {
  readPreferNative,
  writePreferNative,
} from '../src/player/youtube-player';
vi.mock('../src/player/youtube-proxy', () => ({ proxiedFetch: vi.fn() }));
const streams = localStreams({
  backend: 'mpv',
  mediaType: 'separateStreams',
  provider: 'yt-dlp',
  reason: '',
  mediaUrl: 'https://test.googlevideo.com/video',
  audioUrl: 'https://test.googlevideo.com/audio',
});
const signal = new AbortController().signal;
afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

describe('parsed playback', () => {
  it('defaults to resolution, and respects an explicit embed preference', () => {
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (k: string, v: string) => store.set(k, v),
    });
    expect(readPreferNative()).toBe(true);
    writePreferNative(false);
    expect(readPreferNative()).toBe(false);
  });
  it('uses bounded range requests for both tracks and cancels the remaining data', async () => {
    const cancel = vi.fn();
    vi.mocked(proxiedFetch).mockImplementation(async (_url, init) => {
      expect(new Headers(init?.headers).get('Range')).toBe('bytes=0-4095');
      return new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(new Uint8Array([0, 1, 2]));
          },
          cancel,
        }),
        { status: 206 },
      );
    });
    expect(await validateStreams(streams, signal)).toBe('视频 + 音频');
    expect(cancel).toHaveBeenCalledTimes(2);
  });
  it('fails when only audio is rejected', async () => {
    vi.mocked(proxiedFetch)
      .mockResolvedValueOnce(new Response('ok', { status: 206 }))
      .mockResolvedValueOnce(new Response('', { status: 403 }));
    await expect(validateStreams(streams, signal)).rejects.toThrow(
      '音频验证失败 · HTTP 403',
    );
  });
  it('does not request an expired URL or an unrelated host', async () => {
    for (const url of [
      'https://test.googlevideo.com/v?expire=1',
      'https://notgooglevideo.com/a',
    ]) {
      await expect(
        validateStreams([{ kind: '视频', url }], signal),
      ).rejects.toThrow();
    }
    expect(proxiedFetch).not.toHaveBeenCalled();
  });
  it('does not treat HTML, JSON or empty results as video', async () => {
    for (const body of ['<!DOCTYPE html>', '{"error":"fail"}', '']) {
      vi.mocked(proxiedFetch).mockResolvedValueOnce(new Response(body));
      await expect(
        validateStreams(streams.slice(0, 1), signal),
      ).rejects.toThrow();
    }
  });
  it('does not loop or retry authentication failures', () => {
    for (const message of [
      'YouTube 要求登录或真人验证',
      'LOGIN_REQUIRED',
      'Sign in to confirm you’re not a bot',
    ]) {
      expect(
        retryPlan('auto', classifyFailure(message, 'resolve'), false),
      ).toBeNull();
    }
    expect(retryPlan('auto', 'expired', false)).toBe('auto');
    expect(retryPlan('auto', 'expired', true)).toBe('native');
    expect(retryPlan('native', 'expired', true)).toBeNull();
    expect(retryPlan('external', 'decoder', false)).toBeNull();
    expect(
      safeFailure('HTTP 403 https://example.com/v?sig=abc token=123'),
    ).not.toMatch(/abc|123/);
  });
});
