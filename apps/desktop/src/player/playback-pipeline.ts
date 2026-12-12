import type { NativePlayback } from './youtube-native';
import type { YouTubePlaybackResolution } from './youtube-player';
import { proxiedFetch } from './youtube-proxy';

export type Stage =
  'metadata' | 'resolve' | 'probe' | 'decode' | 'frame' | 'play';
export type Route = 'auto' | 'native' | 'external' | 'embedded';
export type Problem =
  | 'auth'
  | 'network'
  | 'expired'
  | 'media'
  | 'restricted'
  | 'decoder'
  | 'resolver';

export function classifyFailure(message: string, stage: Stage): Problem {
  if (
    /登录|真人验证|人机验证|LOGIN_REQUIRED|not a bot|sign in|浏览器会话|年龄限制/i.test(
      message,
    )
  )
    return 'auth';
  if (
    /private video|members.only|unavailable in your country|会员专享|私享|地区限制/i.test(
      message,
    )
  )
    return 'restricted';
  if (/过期|HTTP (403|410)|expired/i.test(message)) return 'expired';
  if (
    /timeout|timed out|超时|网络|ECONN|connection|failed to fetch|HTTP (429|5\d\d)/i.test(
      message,
    )
  )
    return 'network';
  if (stage === 'probe') return 'media';
  return stage === 'resolve' ? 'resolver' : 'decoder';
}

export function safeFailure(error: unknown) {
  const text =
    error instanceof Error
      ? error.message
      : typeof error === 'string'
        ? error
        : '视频加载失败';
  return text
    .replace(/https?:\/\/\S+/gi, '[链接已隐藏]')
    .replace(/(cookie|token|signature|authorization)\s*[:=]\s*\S+/gi, '$1=***')
    .slice(0, 260);
}

export function retryPlan(
  route: Route,
  problem: Problem,
  refreshed: boolean,
): Route | null {
  if (problem === 'auth' || problem === 'restricted' || route === 'external')
    return null;
  if (
    !refreshed &&
    (problem === 'network' || problem === 'expired' || problem === 'media')
  )
    return route;
  return route === 'native' ? null : 'native';
}

export interface Probe {
  url: string;
  kind: '视频' | '音频' | '清单' | '音视频';
  agent?: string | null;
}

export function localStreams(r: YouTubePlaybackResolution): Probe[] {
  if (r.backend === 'html5') return [{ url: r.url, kind: '音视频' }];
  if (!r.mediaUrl) throw new Error('没有可用的视频地址');
  const video: Probe = {
    url: r.mediaUrl,
    kind: r.audioUrl ? '视频' : r.mediaType === 'hls' ? '清单' : '音视频',
    agent: r.userAgent,
  };
  return r.audioUrl
    ? [video, { url: r.audioUrl, kind: '音频', agent: r.userAgent }]
    : [video];
}

export function nativeStreams(p: NativePlayback): Probe[] {
  if (p.expiresAt > 0 && p.expiresAt <= Date.now())
    throw new Error('播放地址已过期');
  const { source, userAgent: agent } = p;
  if (source.kind === 'sabr') return []; // Shaka verifies the stream during initialization.
  if (source.kind === 'hls') return [{ url: source.url, kind: '清单', agent }];
  const xml = new DOMParser().parseFromString(
    source.manifest,
    'application/xml',
  );
  const streams: Probe[] = [];
  for (const group of xml.querySelectorAll('AdaptationSet')) {
    const rep = group.querySelector('Representation');
    const mime =
      group.getAttribute('contentType') ||
      group.getAttribute('mimeType') ||
      rep?.getAttribute('mimeType') ||
      '';
    const kind = mime.startsWith('video')
      ? '视频'
      : mime.startsWith('audio')
        ? '音频'
        : null;
    const url = rep?.querySelector('BaseURL')?.textContent?.trim();
    if (kind && url && !streams.some((s) => s.kind === kind))
      streams.push({ kind, url, agent });
  }
  return streams;
}

async function probe({ url, kind, agent }: Probe, signal: AbortSignal) {
  const target = new URL(url);
  if (
    target.protocol !== 'https:' ||
    !/(^|\.)googlevideo\.com$/i.test(target.hostname)
  )
    throw new Error(kind + '地址无效');
  const expiry = Number(target.searchParams.get('expire'));
  if (expiry && expiry * 1000 <= Date.now() + 5000)
    throw new Error(kind + '地址已过期');
  const headers = new Headers({ range: 'bytes=0-4095' });
  if (agent) headers.set('x-seamind-ua', agent);
  const response = await proxiedFetch(url, { headers, signal });
  const reader = response.body?.getReader();
  try {
    if (response.status !== 206 && response.status !== 200)
      throw new Error(kind + '验证失败 · HTTP ' + response.status);
    const mime = response.headers.get('content-type') || '';
    if (
      /html|json/i.test(mime) ||
      (kind === '音频' && mime.startsWith('video/')) ||
      (kind === '视频' && mime.startsWith('audio/'))
    )
      throw new Error(kind + '响应类型错误');
    const first = await reader?.read();
    if (!first?.value?.byteLength) throw new Error(kind + '返回空数据');
    if (
      /^\s*(?:<!doctype|<html|[{[])/i.test(
        new TextDecoder().decode(first.value.subarray(0, 40)),
      )
    )
      throw new Error(kind + '返回非媒体内容');
  } finally {
    void reader?.cancel().catch(() => {});
  }
}
export async function validateStreams(streams: Probe[], parent: AbortSignal) {
  const controller = new AbortController();
  const timeout = AbortSignal.timeout(12000);
  const signal = AbortSignal.any([parent, controller.signal, timeout]);
  try {
    signal.throwIfAborted();
    await Promise.all(streams.map((stream) => probe(stream, signal)));
  } catch (error) {
    if (timeout.aborted) throw new Error('媒体连接超时');
    throw error;
  } finally {
    controller.abort();
  }
  return streams.map((s) => s.kind).join(' + ');
}
