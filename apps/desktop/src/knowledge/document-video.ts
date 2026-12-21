import {
  parseBilibiliTextTarget,
  parseBilibiliVideoId,
} from '../player/bilibili';
import { parseYouTubeEmbedInput } from '../player/youtube';
import { normalizePastedLinkText, thumbnailUrl } from '../player/video-links';
import { markdownBody } from '../mindmap/commands';
import { previewSourceBlockRange } from '../workbench/markdown-preview-source';

export type DocumentVideo =
  | { kind: 'youtube'; id: string; startSeconds: number }
  | {
      kind: 'bilibili';
      id: string;
      bvid: string;
      page: number;
      startSeconds: number;
      url: string;
      coverUrl: string | null;
    }
  | { kind: 'bilibili-short'; url: string }
  | { kind: 'file'; src: string };

export type OpenDocumentVideo = (video: DocumentVideo, title: string) => void;

export type PlayerVideoRequest =
  | { id: number; title: string; videoId: string; startSeconds: number }
  | { id: number; title: string; video: DocumentVideo };

const POSITIONED_VIDEO = 'seamind-video';
const COVER_HASH_PREFIX = 'seamind_cover=';

function isTrustedBilibiliCover(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    const host = parsed.hostname.toLowerCase();
    return (
      parsed.protocol === 'https:' &&
      (host === 'hdslb.com' ||
        host.endsWith('.hdslb.com') ||
        host === 'bilibili.com' ||
        host.endsWith('.bilibili.com'))
    );
  } catch {
    return false;
  }
}

function extractBilibiliCoverHash(url: URL): string | null {
  const hash = url.hash.replace(/^#/, '');
  if (!hash) return null;
  for (const part of hash.split('&')) {
    if (!part.startsWith(COVER_HASH_PREFIX)) continue;
    try {
      const decoded = decodeURIComponent(part.slice(COVER_HASH_PREFIX.length));
      if (isTrustedBilibiliCover(decoded)) return decoded;
    } catch {
      return null;
    }
  }
  return null;
}

export function attachBilibiliCoverHash(
  rawUrl: string,
  coverUrl: string | null | undefined,
): string {
  const trimmed = normalizePastedLinkText(rawUrl);
  try {
    const parsed = new URL(trimmed);
    const cleanHashParts = parsed.hash
      .replace(/^#/, '')
      .split('&')
      .filter((p) => p && !p.startsWith(COVER_HASH_PREFIX));
    if (coverUrl && isTrustedBilibiliCover(coverUrl)) {
      cleanHashParts.push(
        `${COVER_HASH_PREFIX}${encodeURIComponent(coverUrl)}`,
      );
    }
    parsed.hash = cleanHashParts.length > 0 ? cleanHashParts.join('&') : '';
    return parsed.href;
  } catch {
    return trimmed;
  }
}

export function parseDocumentVideo(input: string): DocumentVideo | null {
  const normalized = normalizePastedLinkText(input);
  if (!normalized) return null;
  let url: URL;
  try {
    url = new URL(normalized);
  } catch {
    return null;
  }
  if (
    !['https:', 'http:'].includes(url.protocol) ||
    url.username ||
    url.password
  )
    return null;
  const youtube = parseYouTubeEmbedInput(url.href);
  if (youtube) return { kind: 'youtube', ...youtube };

  const bili = parseBilibiliTextTarget(url.href);
  if (bili?.kind === 'video') {
    const parsedId = parseBilibiliVideoId(bili.videoId);
    if (parsedId) {
      return {
        kind: 'bilibili',
        id: bili.videoId,
        bvid: parsedId.bvid,
        page: parsedId.page,
        startSeconds: bili.startSeconds,
        url: url.href,
        coverUrl: extractBilibiliCoverHash(url),
      };
    }
  }
  if (bili?.kind === 'bili-short-url') {
    return { kind: 'bilibili-short', url: bili.url };
  }

  return /\.(mp4|webm|ogv|ogg)$/i.test(url.pathname)
    ? { kind: 'file', src: url.href }
    : null;
}

export function documentVideoMarkdown(url: string, title: string): string {
  const source = url.replaceAll('<', '%3C').replaceAll('>', '%3E');
  const label = title.replace(/[\r\n]/g, ' ').replace(/[\\[\]]/g, '\\$&');
  return '![' + label + '](<' + source + '> "' + POSITIONED_VIDEO + '")';
}

function insertVideoAt(
  body: string,
  offset: number,
  block: string,
  newline: string,
): string {
  const before = body.slice(0, offset).replace(/(?:\r?\n)+$/, '');
  const after = body.slice(offset).replace(/^(?:\r?\n)+/, '');
  return (
    (before ? before + newline + newline : '') +
    block +
    (after ? newline + newline + after : newline)
  );
}

export function prependDocumentVideo(markdown: string, block: string): string {
  const body = markdownBody(markdown);
  const preamble = markdown.slice(0, markdown.length - body.length);
  const newline = markdown.includes('\r\n') ? '\r\n' : '\n';
  return (
    (preamble ? preamble + newline + newline : '') +
    insertVideoAt(body, 0, block, newline)
  );
}

export function moveDocumentVideo(
  markdown: string,
  fromLine: number,
  toLine: number,
  url: string,
  title: string,
): string {
  const body = markdownBody(markdown);
  const newline = markdown.includes('\r\n') ? '\r\n' : '\n';
  const offsets = [
    0,
    ...Array.from(body.matchAll(/\n/g), (match) => match.index + 1),
  ];
  const from = offsets[fromLine];
  const end = offsets[fromLine + 1] ?? body.length;
  const to = toLine === offsets.length ? body.length : offsets[toLine];
  if (
    from === undefined ||
    to === undefined ||
    fromLine === toLine ||
    !/^ {0,3}!\[/.test(body.slice(from, end)) ||
    !parseDocumentVideo(url)
  )
    return markdown;

  const relocated = insertVideoAt(
    body.slice(0, from) + body.slice(end),
    to < from ? to : to - (end - from),
    documentVideoMarkdown(url, title),
    newline,
  );
  const preamble = markdown.slice(0, markdown.length - body.length);
  return preamble
    ? preamble + newline + newline + relocated.replace(/^(?:\r?\n)+/, '')
    : relocated;
}

export function enhanceDocumentVideos(root: HTMLElement, doc: Document): void {
  const trailing = new Set<Element>();
  const blocks = Array.from(root.children).filter(
    (element) => !element.hasAttribute('data-seamind-footnotes'),
  );
  const firstBodyBlock = blocks.find(
    (element) => standaloneVideoImage(element)?.title !== POSITIONED_VIDEO,
  );
  for (const block of blocks.reverse()) {
    const image = standaloneVideoImage(block);
    if (!image) break;
    if (image.title !== POSITIONED_VIDEO) trailing.add(block);
  }

  for (const image of root.querySelectorAll<HTMLImageElement>('img[src]')) {
    const source = image.getAttribute('src') ?? '';
    const video = parseDocumentVideo(source);
    if (!video) continue;
    const title = image.alt.trim() || '文档视频';
    const block = image.parentElement;
    const range =
      block?.parentElement === root && standaloneVideoImage(block)
        ? previewSourceBlockRange(block)
        : null;
    const trigger = doc.createElement('button');
    trigger.type = 'button';
    trigger.className = 'workbench-video-card';
    trigger.dataset.documentVideo = source;
    trigger.dataset.videoTitle = title;
    trigger.setAttribute('aria-label', '在播放器分屏播放 ' + title);
    if (range && range[1] === range[0] + 1) {
      trigger.dataset.videoLine = String(range[0]);
      trigger.title = '单击播放 · 长按拖动到其他段落';
    }

    const cover = doc.createElement('span');
    cover.className = 'workbench-video-cover';
    cover.setAttribute('aria-hidden', 'true');
    if (video.kind === 'youtube') {
      const thumbnail = doc.createElement('img');
      thumbnail.src = thumbnailUrl(video.id);
      thumbnail.width = 320;
      thumbnail.height = 180;
      thumbnail.alt = '';
      thumbnail.loading = 'lazy';
      thumbnail.draggable = false;
      thumbnail.referrerPolicy = 'no-referrer';
      cover.append(thumbnail);
    } else if (video.kind === 'bilibili' || video.kind === 'bilibili-short') {
      trigger.classList.add('is-bilibili');
      if (video.kind === 'bilibili') {
        trigger.dataset.biliBvid = video.bvid;
        trigger.dataset.biliPage = String(video.page);
      }
      if (video.kind === 'bilibili' && video.coverUrl) {
        const thumbnail = doc.createElement('img');
        thumbnail.src = video.coverUrl;
        thumbnail.width = 320;
        thumbnail.height = 180;
        thumbnail.alt = '';
        thumbnail.loading = 'lazy';
        thumbnail.draggable = false;
        thumbnail.referrerPolicy = 'no-referrer';
        cover.append(thumbnail);
        const badge = doc.createElement('span');
        badge.className = 'workbench-video-bili-badge';
        badge.textContent =
          video.page > 1 ? `Bilibili · P${video.page}` : 'Bilibili';
        cover.append(badge);
      } else {
        const placeholder = doc.createElement('span');
        placeholder.className = 'workbench-video-bili-placeholder';
        const badge = doc.createElement('span');
        badge.className = 'workbench-video-bili-tag';
        badge.textContent =
          video.kind === 'bilibili'
            ? video.page > 1
              ? `Bilibili · ${video.bvid} · P${video.page}`
              : `Bilibili · ${video.bvid}`
            : 'Bilibili 视频';
        const label = doc.createElement('span');
        label.className = 'workbench-video-bili-title';
        label.textContent = title;
        placeholder.append(badge, label);
        cover.append(placeholder);
      }
    } else {
      const preview = doc.createElement('video');
      const frame = new URL(video.src);
      if (!frame.hash) frame.hash = 't=0.1';
      preview.src = frame.href;
      preview.defaultMuted = true;
      preview.playsInline = true;
      preview.preload = 'metadata';
      cover.append(preview);
    }
    const play = doc.createElement('span');
    play.className = 'workbench-video-card-play';
    play.textContent = '▶';
    cover.append(play);
    trigger.append(cover);
    image.replaceWith(trigger);
    if (block && range) block.classList.add('workbench-video-block');
  }
  if (trailing.size) {
    const fragment = doc.createDocumentFragment();
    fragment.append(...Array.from(trailing).reverse());
    root.insertBefore(
      fragment,
      firstBodyBlock?.parentElement === root ? firstBodyBlock : null,
    );
  }
}

function standaloneVideoImage(block: Element): HTMLImageElement | null {
  if (
    block.tagName !== 'P' ||
    block.children.length !== 1 ||
    block.textContent?.trim()
  )
    return null;
  const image = block.querySelector('img');
  return image && parseDocumentVideo(image.getAttribute('src') ?? '')
    ? image
    : null;
}
