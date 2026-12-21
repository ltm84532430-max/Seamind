import { describe, expect, it } from 'vitest';
import {
  attachBilibiliCoverHash,
  parseDocumentVideo,
} from '../src/knowledge/document-video';
import {
  bilibiliEmbedUrl,
  bilibiliWatchUrl,
  buildBiliPageVideoInputs,
  formatBilibiliVideoId,
  isBilibiliChannelId,
  isBilibiliPlaylistId,
  isBilibiliVideoId,
  parseBilibiliChannelId,
  parseBilibiliPlaylistId,
  parseBilibiliVideoId,
} from '../src/player/bilibili';
import {
  channelUrl,
  extractHttpUrlFromText,
  isChannelId,
  isPlaylistId,
  isVideoId,
  parseYouTubeTarget,
  thumbnailUrl,
  videoWatchUrl,
} from '../src/player/video-links';
import { isProxiedYouTubeUrl } from '../src/player/youtube-proxy';

describe('Bilibili player integration (Scheme B)', () => {
  it('formats and validates Bilibili video, channel, and playlist IDs cleanly', () => {
    expect(formatBilibiliVideoId('BV1xx411c7mD', 1)).toBe('bili:BV1xx411c7mD');
    expect(formatBilibiliVideoId('BV1xx411c7mD', 3)).toBe(
      'bili:BV1xx411c7mD:p3',
    );
    expect(isBilibiliVideoId('bili:BV1xx411c7mD')).toBe(true);
    expect(isBilibiliVideoId('bili:BV1xx411c7mD:p12')).toBe(true);
    expect(isBilibiliVideoId('bili:BV1xx411c7mD:p0')).toBe(false);
    expect(isVideoId('bili:BV1xx411c7mD:p2')).toBe(true);
    expect(parseBilibiliVideoId('bili:BV1xx411c7mD:p5')).toEqual({
      bvid: 'BV1xx411c7mD',
      page: 5,
    });

    expect(isBilibiliChannelId('bili:mid:546195')).toBe(true);
    expect(isChannelId('bili:mid:546195')).toBe(true);
    expect(parseBilibiliChannelId('bili:mid:546195')).toBe('546195');

    expect(isBilibiliPlaylistId('bili:season:546195:12345')).toBe(true);
    expect(isBilibiliPlaylistId('bili:fav:998877')).toBe(true);
    expect(isPlaylistId('bili:season:546195:12345')).toBe(true);
    expect(parseBilibiliPlaylistId('bili:series:546195:888')).toEqual({
      kind: 'series',
      mid: '546195',
      id: '888',
    });
  });

  it('parses Bilibili video URLs, BV numbers, short links, UP spaces, and collections', () => {
    expect(parseYouTubeTarget('BV1xx411c7mD')).toEqual({
      kind: 'video',
      videoId: 'bili:BV1xx411c7mD',
      startSeconds: 0,
      listId: null,
    });
    expect(
      parseYouTubeTarget(
        'https://www.bilibili.com/video/BV1xx411c7mD/?p=3&t=92',
      ),
    ).toEqual({
      kind: 'video',
      videoId: 'bili:BV1xx411c7mD:p3',
      startSeconds: 92,
      listId: null,
    });
    expect(parseYouTubeTarget('https://b23.tv/abcDEF1')).toEqual({
      kind: 'bili-short-url',
      url: 'https://b23.tv/abcDEF1',
    });
    expect(
      parseYouTubeTarget('https://space.bilibili.com/546195/video'),
    ).toEqual({
      kind: 'channel',
      channelId: 'bili:mid:546195',
    });
    expect(
      parseYouTubeTarget(
        'https://space.bilibili.com/546195/lists/102030?type=season',
      ),
    ).toEqual({
      kind: 'playlist',
      listId: 'bili:season:546195:102030',
    });
    expect(
      parseYouTubeTarget(
        'https://space.bilibili.com/546195/favlist?fid=456789',
      ),
    ).toEqual({
      kind: 'playlist',
      listId: 'bili:fav:456789',
    });
  });

  it('extracts https URLs from Bilibili and YouTube share text with leading titles', () => {
    const biliShare =
      '【加缪：在这荒诞的世界里，我只想做那个守住夏天的人】https://www.bilibili.com/video/BV1CQALzCEzA?vd_source=640999d4e4303fba08386974a05e6fa7';
    expect(extractHttpUrlFromText(biliShare)).toBe(
      'https://www.bilibili.com/video/BV1CQALzCEzA?vd_source=640999d4e4303fba08386974a05e6fa7',
    );
    expect(parseYouTubeTarget(biliShare)).toEqual({
      kind: 'video',
      videoId: 'bili:BV1CQALzCEzA',
      startSeconds: 0,
      listId: null,
    });
    expect(
      parseYouTubeTarget('【精彩视频】 https://b23.tv/abcDEF1，快来看看！'),
    ).toEqual({
      kind: 'bili-short-url',
      url: 'https://b23.tv/abcDEF1',
    });
    expect(
      parseYouTubeTarget(
        '推荐看这个视频：https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=42s。',
      ),
    ).toEqual({
      kind: 'video',
      videoId: 'dQw4w9WgXcQ',
      startSeconds: 42,
      listId: null,
    });
  });

  it('generates Bilibili watch, channel, embed URLs and proxies Bilibili CDN hosts', () => {
    expect(videoWatchUrl('bili:BV1xx411c7mD:p2', 65)).toBe(
      'https://www.bilibili.com/video/BV1xx411c7mD?p=2&t=65',
    );
    expect(bilibiliWatchUrl('bili:BV1xx411c7mD')).toBe(
      'https://www.bilibili.com/video/BV1xx411c7mD',
    );
    expect(channelUrl('bili:mid:546195')).toBe(
      'https://space.bilibili.com/546195',
    );
    expect(thumbnailUrl('bili:BV1xx411c7mD')).toBe('');
    expect(bilibiliEmbedUrl('BV1xx411c7mD', 2, 999)).toContain(
      'https://player.bilibili.com/player.html?',
    );
    expect(
      isProxiedYouTubeUrl(
        'https://upos-sz-mirrorcos.bilivideo.com/upgcxcode/video.m4s',
      ),
    ).toBe(true);
    expect(isProxiedYouTubeUrl('https://cn-gd-fx-01.bilivideo.cn/a.m4s')).toBe(
      true,
    );
  });

  it('expands multi-P Bilibili videos into individual queue entries', () => {
    const inputs = buildBiliPageVideoInputs({
      bvid: 'BV1xx411c7mD',
      aid: 123,
      videoId: 'bili:BV1xx411c7mD',
      baseTitle: '线性代数课程',
      title: '线性代数课程 - P1 行列式',
      desc: '',
      thumbnailUrl: 'https://i0.hdslb.com/bfs/archive/test.jpg',
      durationSeconds: 600,
      publishedAt: 1700000000,
      viewCount: 1000,
      channelId: 'bili:mid:546195',
      channelName: '测试UP',
      channelAvatarUrl: null,
      page: 1,
      cid: 111,
      pages: [
        {
          page: 1,
          cid: 111,
          part: '行列式',
          durationSeconds: 600,
          videoId: 'bili:BV1xx411c7mD',
        },
        {
          page: 2,
          cid: 222,
          part: '矩阵乘法',
          durationSeconds: 720,
          videoId: 'bili:BV1xx411c7mD:p2',
        },
      ],
      ugcSeason: null,
    });
    expect(inputs).toHaveLength(2);
    expect(inputs[0].videoId).toBe('bili:BV1xx411c7mD');
    expect(inputs[1].videoId).toBe('bili:BV1xx411c7mD:p2');
    expect(inputs[1].title).toBe('线性代数课程 - P2 矩阵乘法');
  });

  it('parses Bilibili URLs, share text, cover hashes, and short links in Knowledge Base documents', () => {
    const pasted =
      'https://www.bilibili.com/video/BV1KmnmzEEEH?share_source=copy_web&p=2&t=35';
    expect(parseDocumentVideo(pasted)).toEqual({
      kind: 'bilibili',
      id: 'bili:BV1KmnmzEEEH:p2',
      bvid: 'BV1KmnmzEEEH',
      page: 2,
      startSeconds: 35,
      url: pasted,
      coverUrl: null,
    });

    const withCover = attachBilibiliCoverHash(
      pasted,
      'https://i0.hdslb.com/bfs/archive/test-cover.jpg',
    );
    expect(parseDocumentVideo(withCover)).toMatchObject({
      kind: 'bilibili',
      id: 'bili:BV1KmnmzEEEH:p2',
      bvid: 'BV1KmnmzEEEH',
      coverUrl: 'https://i0.hdslb.com/bfs/archive/test-cover.jpg',
    });

    const shareText =
      '【加缪：在这荒诞的世界里】https://www.bilibili.com/video/BV1CQALzCEzA?vd_source=abc';
    expect(parseDocumentVideo(shareText)).toMatchObject({
      kind: 'bilibili',
      id: 'bili:BV1CQALzCEzA',
      bvid: 'BV1CQALzCEzA',
      page: 1,
    });

    expect(parseDocumentVideo('https://b23.tv/abcDEF1')).toEqual({
      kind: 'bilibili-short',
      url: 'https://b23.tv/abcDEF1',
    });
  });
});
