import { parseYouTubeEmbedInput } from '../player/youtube';
import { thumbnailUrl } from '../player/video-links';
import { markdownBody } from '../mindmap/commands';

export type DocumentVideo =
  | { kind: 'youtube'; id: string; startSeconds: number }
  | { kind: 'file'; src: string };

export type OpenDocumentVideo = (video: DocumentVideo, title: string) => void;

export type PlayerVideoRequest =
  | { id: number; title: string; videoId: string; startSeconds: number }
  | { id: number; title: string; video: DocumentVideo };

const POSITIONED_VIDEO = 'seamind-video';
const blockRangeAttribute = 'data-seamind-video-block-range';
export const documentVideoBlockSelector = '[' + blockRangeAttribute + ']';

export function parseDocumentVideo(input: string): DocumentVideo | null {
  let url: URL;
  try {
    url = new URL(input.trim());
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

interface PreviewToken {
  type: string;
  level: number;
  map: [number, number] | null;
  attrSet(name: string, value: string): void;
}

export function renderDocumentVideoBlocks(
  renderer: unknown,
  source: string,
): string {
  const md = renderer as {
    parse(markdown: string, env: object): PreviewToken[];
    renderer: {
      render(tokens: PreviewToken[], options: object, env: object): string;
    };
    options: object;
  };
  const env = {};
  const tokens = md.parse(source, env);
  for (const token of tokens) {
    if (
      token.level === 0 &&
      token.map &&
      (token.type.endsWith('_open') || token.type === 'hr')
    ) {
      token.attrSet(blockRangeAttribute, token.map.join(':'));
    }
  }
  return md.renderer.render(tokens, md.options, env);
}

export function documentVideoBlockRange(
  element: Element,
): [number, number] | null {
  const value = element.getAttribute(blockRangeAttribute);
  if (!value || !/^\d+:\d+$/.test(value)) return null;
  const [start, end] = value.split(':').map(Number);
  return [start, end];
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
        ? documentVideoBlockRange(block)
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
      thumbnail.alt = '';
      thumbnail.loading = 'lazy';
      thumbnail.draggable = false;
      thumbnail.referrerPolicy = 'no-referrer';
      cover.append(thumbnail);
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

    const caption = doc.createElement('span');
    caption.className = 'workbench-video-caption';
    const name = doc.createElement('strong');
    name.textContent = title;
    const action = doc.createElement('small');
    action.textContent =
      video.kind === 'youtube' ? 'YouTube · 分屏播放' : '视频 · 分屏播放';
    caption.append(name, action);
    trigger.append(cover, caption);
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
