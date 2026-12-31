import type { DeskDirection } from './desk-page-turn';

type Chapter = { doc: Document; overlayer?: { element: SVGElement } };
type Paginator = {
  getContents(): Chapter[];
  size: number;
  atStart: boolean;
  atEnd: boolean;
  scrolled?: boolean;
};
type Fragment = Chapter & { x: number; width: number };
type Spread = {
  key: string;
  fragments: Fragment[];
  paper: string;
  width: number;
  height: number;
  inset: number;
  top: number;
  bodyHeight: number;
};

export type DeskPrint = {
  current: HTMLCanvasElement;
  target: HTMLCanvasElement;
  origin: string;
  expected: string;
};

const docIds = new WeakMap<Document, number>();
let sequence = 0;
function id(doc: Document) {
  if (!docIds.has(doc)) docIds.set(doc, ++sequence);
  return docIds.get(doc);
}

// Use the real offsets of Foliate's mounted frames. Chapters can end halfway
// through a spread. Never navigate the reader in order to capture a page.
function layout(view: HTMLElement, spread: boolean) {
  const renderer = (view as HTMLElement & { renderer?: Paginator }).renderer;
  const stage = view.parentElement;
  if (!stage || !renderer?.getContents || renderer.scrolled) return;
  const box = view.getBoundingClientRect();
  const outer = stage.getBoundingClientRect();
  const size = renderer.size;
  if (!(size > 0 && box.height > 0 && size <= box.width + 1)) return;
  const inset = (box.width - size) / 2;
  const paper = getComputedStyle(view).backgroundColor;
  const frames: Fragment[] = [];
  for (const chapter of renderer.getContents()) {
    const frame = chapter.doc.defaultView?.frameElement;
    if (!frame) continue;
    const rect = frame.getBoundingClientRect();
    if (rect.width < 1) continue;
    frames.push({
      ...chapter,
      x: rect.left - box.left - inset,
      width: rect.width,
    });
  }
  const page = (offset: number): Spread | undefined => {
    if ((offset < 0 && renderer.atStart) || (offset > 0 && renderer.atEnd))
      return;
    const fragments = frames
      .map((f) => ({ ...f, x: f.x - offset * size }))
      .filter((f) => f.x < size - 1 && f.x + f.width > 1);
    if (!fragments.length) return;
    let covered = 0;
    for (const { doc, x, width } of fragments) {
      const style = doc.defaultView!.getComputedStyle(doc.documentElement);
      const column = size / (spread ? 2 : 1);
      if (
        style.direction !== 'ltr' ||
        style.writingMode !== 'horizontal-tb' ||
        Math.abs(x - Math.round(x / column) * column) > 1.5
      )
        return;
      covered += Math.min(size, x + width) - Math.max(0, x);
    }
    if (covered < size - 1.5) return;
    const key = [
      paper,
      window.devicePixelRatio,
      box.width,
      box.height,
      size,
      outer.width,
      outer.height,
      box.top - outer.top,
      ...fragments.map((f) =>
        [id(f.doc), Math.round((f.x / size) * 2), f.width].join('/'),
      ),
    ].join(':');
    return {
      key,
      fragments,
      paper,
      width: outer.width,
      height: outer.height,
      inset,
      top: box.top - outer.top,
      bodyHeight: box.height,
    };
  };
  return { frames, page };
}

const XHTML = 'http://www.w3.org/1999/xhtml';
function serializeChapter({ doc, overlayer }: Chapter) {
  const root = doc.documentElement;
  if (
    doc.fonts.status !== 'loaded' ||
    root.getElementsByTagName('*').length > 6500 ||
    root.querySelector(
      'video,audio,canvas,iframe,object,embed,form,svg image,math',
    )
  )
    return;
  const inert = document.implementation.createHTMLDocument('');
  const clone = inert.importNode(root, true);
  // Use computed stylesheet rules, including the reader's injected paged
  // typography. The SVG is a self-contained image, never a live document.
  clone
    .querySelectorAll('style,link,script,base,meta')
    .forEach((el) => el.remove());
  const style = inert.createElementNS(XHTML, 'style');
  style.textContent = Array.from(doc.styleSheets)
    .filter((s) => !s.disabled)
    .map((s) => {
      const css = Array.from(s.cssRules, (rule) => rule.cssText).join('\n');
      return s.media.mediaText
        ? '@media ' + s.media.mediaText + '{' + css + '}'
        : css;
    })
    .join('\n');
  if (
    /@import|@font-face|url\s*\(\s*['"]?(?!data:|#)[a-z]+:/i.test(
      style.textContent,
    )
  )
    return;
  clone.querySelector('head')?.append(style);
  clone.style.setProperty('overflow', 'visible', 'important');
  const originals = root.querySelectorAll('img');
  let pixels = 0;
  const images = clone.querySelectorAll('img');
  for (let i = 0; i < originals.length; i++) {
    const source = originals[i];
    const { naturalWidth: w, naturalHeight: h } = source;
    pixels += w * h;
    if (
      !w ||
      !h ||
      pixels > 2500000 ||
      !/^(blob:|data:)/.test(source.currentSrc)
    )
      return;
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    canvas.getContext('2d')!.drawImage(source, 0, 0);
    images[i].removeAttribute('srcset');
    images[i].setAttribute('src', canvas.toDataURL());
  }
  const serializer = new XMLSerializer();
  const content = serializer.serializeToString(clone);
  const overlay = overlayer?.element;
  const marks =
    overlay && overlay.children.length > 1
      ? serializer.serializeToString(overlay)
      : '';
  if (content.length + marks.length > 3500000) return;
  return { content, marks };
}

type ChapterSource = ReturnType<typeof serializeChapter>;

async function rasterize(
  spread: Spread,
  sources: Map<Document, ChapterSource>,
) {
  const { width, height, inset, top, bodyHeight, paper, fragments } = spread;
  const scale = Math.min(
    window.devicePixelRatio || 1,
    1.5,
    Math.sqrt(2100000 / (width * height)),
  );
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  const ctx = canvas.getContext('2d', { alpha: false })!;
  ctx.fillStyle = paper;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.scale(canvas.width / width, canvas.height / height);
  ctx.beginPath();
  ctx.rect(inset, top, width - 2 * inset, bodyHeight);
  ctx.clip();
  for (const f of fragments) {
    if (!sources.has(f.doc)) sources.set(f.doc, serializeChapter(f));
    const source = sources.get(f.doc);
    if (!source) return;
    const image = new Image();
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${canvas.width}" height="${canvas.height}" viewBox="0 0 ${width} ${height}" preserveAspectRatio="none">
      <svg x="${inset + f.x}" y="${top}" width="${f.width}" height="${bodyHeight}" overflow="hidden">
        <foreignObject width="${f.width}" height="${bodyHeight}">${source.content}</foreignObject>${source.marks}
      </svg></svg>`;
    image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
    try {
      await image.decode();
      ctx.drawImage(image, 0, 0, width, height);
    } finally {
      image.removeAttribute('src');
    }
  }
  // Reject tainted canvases before GPU upload.
  ctx.getImageData(0, 0, 1, 1);
  return canvas;
}

export class DeskSnapshots {
  private cache = new Map<
    string,
    { canvas: HTMLCanvasElement; docs: Document[] }
  >();
  // Keep just the active chapter's markup. Moving one spread within the
  // chapter should not clone the DOM or re-encode every illustration.
  private chapter?: { doc: Document; source: ChapterSource };
  private observers: MutationObserver[] = [];
  private sizeObserver = new ResizeObserver(() => this.invalidate());
  private timer = 0;
  private generation = 0;
  private listeners = new AbortController();
  constructor(
    private view: HTMLElement,
    private spread: boolean,
    private interrupt: (invalidated?: Set<string>) => void,
  ) {
    this.sizeObserver.observe(view);
    view.addEventListener('relocate', this.refresh);
    this.refresh();
  }
  private invalidate(doc?: Document) {
    if (!doc || this.chapter?.doc === doc) this.chapter = undefined;
    const removed = new Set<string>();
    for (const [key, entry] of this.cache) {
      if (doc && !entry.docs.includes(doc)) continue;
      this.cache.delete(key);
      removed.add(key);
    }
    if (!doc || removed.size) this.interrupt(doc ? removed : undefined);
    this.refresh();
  }
  private unwatch() {
    for (const observer of this.observers) observer.disconnect();
    this.observers.length = 0;
    this.listeners.abort();
  }
  private refresh = () => {
    const generation = ++this.generation;
    window.clearTimeout(this.timer);
    this.timer = window.setTimeout(() => {
      void this.prepare(generation).catch(() => {
        // Unsupported CSS, CSP and image formats use the native transition.
      });
    }, 110);
  };
  private async prepare(generation: number) {
    const info = layout(this.view, this.spread);
    this.unwatch();
    this.listeners = new AbortController();
    if (!info) {
      this.chapter = undefined;
      this.cache.clear();
      return;
    }
    const { signal } = this.listeners;
    for (const { doc, overlayer } of info.frames) {
      const observe = {
        childList: true,
        attributes: true,
        characterData: true,
        subtree: true,
      };
      const invalidate = () => this.invalidate(doc);
      const observer = new MutationObserver(invalidate);
      this.observers.push(observer);
      observer.observe(doc.documentElement, observe);
      if (overlayer?.element) observer.observe(overlayer.element, observe);
      doc.addEventListener('load', invalidate, {
        capture: true,
        signal,
      });
      doc.fonts.addEventListener('loadingdone', invalidate, {
        signal,
      });
    }
    const pages = [info.page(0), info.page(1), info.page(-1)];
    for (const key of this.cache.keys()) {
      if (!pages.some((page) => page?.key === key)) this.cache.delete(key);
    }
    const activeDoc = pages[0]?.fragments[0].doc;
    const sources = new Map<Document, ChapterSource>();
    if (this.chapter && this.chapter.doc === activeDoc) {
      sources.set(activeDoc, this.chapter.source);
    } else this.chapter = undefined;
    if (!activeDoc) return;
    for (const page of pages) {
      if (!page || this.cache.has(page.key)) continue;
      if (generation !== this.generation) return;
      // One broken image on the next spread must not disable backward curl.
      const canvas = await rasterize(page, sources).catch(() => undefined);
      if (generation !== this.generation) return;
      if (sources.has(activeDoc))
        this.chapter = { doc: activeDoc, source: sources.get(activeDoc) };
      if (canvas)
        this.cache.set(page.key, {
          canvas,
          docs: page.fragments.map((f) => f.doc),
        });
      else if (page === pages[0]) return;
    }
  }
  current() {
    return layout(this.view, this.spread)?.page(0)?.key;
  }
  pair(dir: DeskDirection): DeskPrint | undefined {
    if (this.cache.size < 2) return;
    const info = layout(this.view, this.spread);
    const from = info?.page(0),
      to = info?.page(dir === 'next' ? 1 : -1);
    if (!from || !to) return;
    const current = this.cache.get(from.key)?.canvas,
      target = this.cache.get(to.key)?.canvas;
    if (current && target)
      return { current, target, origin: from.key, expected: to.key };
  }
  dispose() {
    ++this.generation;
    this.unwatch();
    this.chapter = undefined;
    this.sizeObserver.disconnect();
    window.clearTimeout(this.timer);
    this.view.removeEventListener('relocate', this.refresh);
    this.cache.clear();
  }
}
