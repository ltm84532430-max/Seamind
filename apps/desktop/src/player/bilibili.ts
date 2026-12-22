import type { VideoInput } from './types';

export interface BiliAccount {
  loggedIn: boolean;
  mid: string | null;
  uname: string | null;
  face: string | null;
  vipStatus: number;
  vipLabel: string | null;
}

export interface BiliQrGenerateResult {
  qrcodeKey: string;
  url: string;
  svgDataUrl: string | null;
}

export interface BiliQrPollResult {
  status: 'waiting' | 'scanned' | 'expired' | 'confirmed' | 'error';
  message: string;
  account?: BiliAccount;
}

export interface BiliPageItem {
  page: number;
  cid: number;
  part: string;
  durationSeconds: number;
  videoId: string;
}

export interface BiliUgcSeason {
  seasonId: string;
  title: string;
  mid: string;
  listId: string;
}

export interface BiliVideoInfo {
  bvid: string;
  aid: number;
  videoId: string;
  baseTitle: string;
  title: string;
  desc: string;
  thumbnailUrl: string | null;
  durationSeconds: number;
  publishedAt: number | null;
  viewCount: number;
  channelId: string | null;
  channelName: string | null;
  channelAvatarUrl: string | null;
  page: number;
  cid: number;
  pages: BiliPageItem[];
  ugcSeason: BiliUgcSeason | null;
}

export interface BiliQualityOption {
  qn: number;
  label: string;
}

export interface BiliPlaybackResolution {
  bvid: string;
  aid: number;
  cid: number;
  page: number;
  videoId: string;
  title: string;
  baseTitle: string;
  thumbnailUrl: string | null;
  channelId: string | null;
  channelName: string | null;
  durationSeconds: number;
  dashMpd: string | null;
  mp4Url: string | null;
  quality: number;
  qualities: BiliQualityOption[];
  loggedIn: boolean;
  pages: BiliPageItem[];
  ugcSeason: BiliUgcSeason | null;
  userAgent: string;
  referer: string;
}

export interface BiliSubtitleTrack {
  id: string;
  lan: string;
  name: string;
  url: string;
  isAuto: boolean;
}

export interface BiliSubtitlesListResult {
  videoId: string;
  bvid?: string;
  cid?: number;
  tracks: BiliSubtitleTrack[];
  loggedIn: boolean;
}

export interface BiliSubtitleCue {
  startSeconds: number;
  endSeconds: number;
  text: string;
}

export interface BiliChannelInfo {
  channelId: string;
  name: string;
  handle: string | null;
  avatarUrl: string | null;
  description: string | null;
}

export interface BiliChannelResult {
  info: BiliChannelInfo;
  videos: VideoInput[];
  page: number;
  total: number;
  hasMore: boolean;
}

export interface BiliCollectionResult {
  listId: string;
  title: string;
  channelName: string | null;
  videos: VideoInput[];
  truncated: boolean;
}

export interface BiliChannelCollectionItem {
  listId: string;
  kind: 'season' | 'series';
  id: string;
  mid: string;
  title: string;
  description: string | null;
  coverUrl: string | null;
  total: number;
  updatedAt: number | null;
}

export interface BiliChannelCollectionsResult {
  mid: string;
  page: number;
  pageSize: number;
  total: number;
  hasMore: boolean;
  items: BiliChannelCollectionItem[];
}

export interface BiliCommentEmote {
  text: string;
  url: string;
}

export interface BiliCommentPicture {
  src: string;
  width: number;
  height: number;
}

export interface BiliCommentItem {
  rpid: string;
  root: string;
  parent: string;
  mid: string;
  uname: string;
  avatar: string | null;
  isUp: boolean;
  isTop: boolean;
  upLiked: boolean;
  upReplied: boolean;
  likeCount: number;
  replyCount: number;
  ctime: number;
  timeDesc: string | null;
  location: string | null;
  message: string;
  emotes: BiliCommentEmote[];
  pictures: BiliCommentPicture[];
  previewReplies: BiliCommentItem[];
}

export type BiliCommentSortMode = 'hot' | 'latest';

export interface BiliCommentsResponse {
  bvid: string | null;
  aid: number;
  upMid: string | null;
  mode: BiliCommentSortMode;
  totalCount: number;
  isEnd: boolean;
  nextCursor: string | null;
  loggedIn: boolean;
  topComments: BiliCommentItem[];
  items: BiliCommentItem[];
}

export interface BiliCommentRepliesResponse {
  aid: number;
  root: string;
  page: number;
  pageSize: number;
  totalCount: number;
  hasMore: boolean;
  items: BiliCommentItem[];
}

export type BiliSearchOrder = 'totalrank' | 'click' | 'pubdate' | 'dm';

export interface BiliSearchVideoItem extends VideoInput {
  danmakuCount?: number | null;
}

export interface BiliSearchResult {
  keyword: string;
  order: BiliSearchOrder;
  page: number;
  pageSize: number;
  numResults: number;
  numPages: number;
  hasMore: boolean;
  items: BiliSearchVideoItem[];
}

export interface BiliResolvedUrlResult {
  resolvedUrl: string;
  target:
    | {
        kind: 'video';
        bvid: string;
        page: number;
        videoId: string;
        startSeconds: number;
      }
    | { kind: 'channel'; channelId: string }
    | { kind: 'playlist'; listId: string };
}

const BILI_VIDEO_RE = /^bili:(BV[0-9A-Za-z]{10})(?::p([1-9]\d{0,4}))?$/;
const BILI_BVID_RE = /^(BV[0-9A-Za-z]{10})$/;
const BILI_CHANNEL_RE = /^bili:mid:([1-9]\d{0,19})$/;
const BILI_SEASON_RE = /^bili:(season|series):([1-9]\d{0,19}):([1-9]\d{0,19})$/;
const BILI_FAV_RE = /^bili:fav:([1-9]\d{0,19})$/;

export const BILIBILI_PROXIED_SUFFIXES = [
  'bilivideo.com',
  'bilivideo.cn',
  'bilibili.com',
  'hdslb.com',
  'akamaized.net',
  'szbdyd.com',
];

export function isBilibiliVideoId(value: string): boolean {
  return BILI_VIDEO_RE.test(value);
}

export function formatBilibiliVideoId(bvid: string, page = 1): string {
  const clean = bvid.trim();
  return page > 1 ? `bili:${clean}:p${page}` : `bili:${clean}`;
}

export function parseBilibiliVideoId(
  value: string,
): { bvid: string; page: number } | null {
  const match = BILI_VIDEO_RE.exec(value.trim());
  if (!match) return null;
  return {
    bvid: match[1],
    page: match[2] ? Number(match[2]) : 1,
  };
}

export function isBilibiliChannelId(value: string): boolean {
  return BILI_CHANNEL_RE.test(value);
}

export function parseBilibiliChannelId(value: string): string | null {
  const match = BILI_CHANNEL_RE.exec(value.trim());
  return match ? match[1] : null;
}

export function isBilibiliPlaylistId(value: string): boolean {
  return BILI_SEASON_RE.test(value) || BILI_FAV_RE.test(value);
}

export function parseBilibiliPlaylistId(
  value: string,
): { kind: 'season' | 'series' | 'fav'; id: string; mid?: string } | null {
  const season = BILI_SEASON_RE.exec(value.trim());
  if (season) {
    return {
      kind: season[1] as 'season' | 'series',
      mid: season[2],
      id: season[3],
    };
  }
  const fav = BILI_FAV_RE.exec(value.trim());
  if (fav) {
    return { kind: 'fav', id: fav[1] };
  }
  return null;
}

export function bilibiliWatchUrl(videoId: string, startSeconds = 0): string {
  const parsed = parseBilibiliVideoId(videoId);
  if (!parsed) return 'https://www.bilibili.com';
  const params = new URLSearchParams();
  if (parsed.page > 1) params.set('p', String(parsed.page));
  if (startSeconds > 0) params.set('t', String(Math.floor(startSeconds)));
  const query = params.toString();
  return `https://www.bilibili.com/video/${parsed.bvid}${query ? `?${query}` : ''}`;
}

export function bilibiliChannelUrl(channelId: string): string {
  const mid = parseBilibiliChannelId(channelId);
  return mid ? `https://space.bilibili.com/${mid}` : 'https://www.bilibili.com';
}

export function bilibiliEmbedUrl(bvid: string, page = 1, cid?: number): string {
  const params = new URLSearchParams({
    bvid,
    page: String(Math.max(1, page)),
    high_quality: '1',
    danmaku: '0',
    autoplay: '0',
  });
  if (cid && cid > 0) params.set('cid', String(cid));
  return `https://player.bilibili.com/player.html?${params.toString()}`;
}

export function isBilibiliHost(host: string): boolean {
  const lower = host.toLowerCase();
  return BILIBILI_PROXIED_SUFFIXES.some(
    (suffix) => lower === suffix || lower.endsWith(`.${suffix}`),
  );
}

export type ParsedBilibiliTarget =
  | {
      kind: 'video';
      videoId: string;
      startSeconds: number;
      listId: string | null;
    }
  | { kind: 'channel'; channelId: string }
  | { kind: 'playlist'; listId: string }
  | { kind: 'bili-short-url'; url: string };

const BILI_EMBEDDED_URL_RE =
  /https?:\/\/[^\s<>'"\u3000【】（）《》「」『』，。！？、；：]+/i;
const BILI_TRAILING_PUNCT_RE = /[),.;!?'"`]+$/;

export function parseBilibiliTextTarget(
  raw: string,
): ParsedBilibiliTarget | null {
  const rawTrimmed = raw.trim();
  if (!rawTrimmed) return null;
  const embeddedMatch = BILI_EMBEDDED_URL_RE.exec(rawTrimmed);
  let trimmed = embeddedMatch ? embeddedMatch[0] : rawTrimmed;
  if (embeddedMatch) {
    while (BILI_TRAILING_PUNCT_RE.test(trimmed)) {
      trimmed = trimmed.slice(0, -1);
    }
  }

  if (BILI_VIDEO_RE.test(trimmed)) {
    return { kind: 'video', videoId: trimmed, startSeconds: 0, listId: null };
  }
  if (BILI_BVID_RE.test(trimmed)) {
    return {
      kind: 'video',
      videoId: formatBilibiliVideoId(trimmed, 1),
      startSeconds: 0,
      listId: null,
    };
  }
  if (BILI_CHANNEL_RE.test(trimmed)) {
    return { kind: 'channel', channelId: trimmed };
  }
  if (isBilibiliPlaylistId(trimmed)) {
    return { kind: 'playlist', listId: trimmed };
  }

  let url: URL;
  try {
    url = new URL(
      /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`,
    );
  } catch {
    return null;
  }

  const host = url.hostname.toLowerCase();
  if (
    host === 'b23.tv' ||
    host.endsWith('.b23.tv') ||
    host === 'bili2233.cn' ||
    host.endsWith('.bili2233.cn')
  ) {
    return { kind: 'bili-short-url', url: url.toString() };
  }

  if (host !== 'bilibili.com' && !host.endsWith('.bilibili.com')) {
    return null;
  }

  const path = url.pathname;
  const bvMatch = /(BV[0-9A-Za-z]{10})/.exec(path);
  if (bvMatch) {
    const pRaw = url.searchParams.get('p');
    const page =
      pRaw && /^\d+$/.test(pRaw) && Number(pRaw) >= 1 ? Number(pRaw) : 1;
    const tRaw = url.searchParams.get('t');
    const tNum = tRaw ? Math.floor(Number(tRaw)) : 0;
    const startSeconds = Number.isFinite(tNum) && tNum > 0 ? tNum : 0;
    return {
      kind: 'video',
      videoId: formatBilibiliVideoId(bvMatch[1], page),
      startSeconds,
      listId: null,
    };
  }

  if (/\/video\/av\d+/i.test(path)) {
    return { kind: 'bili-short-url', url: url.toString() };
  }

  if (host === 'space.bilibili.com') {
    const segs = path.split('/').filter(Boolean);
    if (segs[0] && /^\d+$/.test(segs[0])) {
      const mid = segs[0];
      if (segs[1] === 'lists' && segs[2] && /^\d+$/.test(segs[2])) {
        const listType = url.searchParams.get('type');
        const kind = listType === 'series' ? 'series' : 'season';
        return { kind: 'playlist', listId: `bili:${kind}:${mid}:${segs[2]}` };
      }
      if (segs[1] === 'channel' && segs[2]) {
        const sid = url.searchParams.get('sid');
        if (sid && /^\d+$/.test(sid)) {
          const kind = segs[2].includes('series') ? 'series' : 'season';
          return { kind: 'playlist', listId: `bili:${kind}:${mid}:${sid}` };
        }
      }
      if (segs[1] === 'favlist') {
        const fid = url.searchParams.get('fid');
        if (fid && /^\d+$/.test(fid)) {
          return { kind: 'playlist', listId: `bili:fav:${fid}` };
        }
      }
      return { kind: 'channel', channelId: `bili:mid:${mid}` };
    }
  }

  const mlMatch = /\/medialist\/detail\/ml(\d+)/.exec(path);
  if (mlMatch) {
    return { kind: 'playlist', listId: `bili:fav:${mlMatch[1]}` };
  }

  return null;
}

export function buildBiliPageVideoInputs(info: BiliVideoInfo): VideoInput[] {
  if (info.pages.length <= 1) {
    return [
      {
        videoId: info.videoId,
        channelId: info.channelId,
        channelName: info.channelName,
        title: info.title,
        publishedAt: info.publishedAt,
        durationSeconds: info.durationSeconds,
        viewCount: info.viewCount,
        thumbnailUrl: info.thumbnailUrl,
      },
    ];
  }
  return info.pages.map((p) => ({
    videoId: p.videoId,
    channelId: info.channelId,
    channelName: info.channelName,
    title: `${info.baseTitle} - P${p.page} ${p.part}`,
    publishedAt: info.publishedAt,
    durationSeconds: p.durationSeconds,
    viewCount: info.viewCount,
    thumbnailUrl: info.thumbnailUrl,
  }));
}
