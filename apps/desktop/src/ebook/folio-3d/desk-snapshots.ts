import type { DeskDirection } from './desk-page-turn';

type Chapter = { doc: Document; overlayer?: { element: SVGElement } };
type Paginator = EventTarget & {
  getContents(): Chapter[];
  size: number;
  atStart: boolean;
  atEnd: boolean;
  scrolled?: boolean;
};
type Fragment = Chapter & {
  x: number;
  y: number;
  width: number;
  height: number;
};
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
  if (!outer.width || !outer.height || paper === 'rgba(0, 0, 0, 0)') return;
  const frames: Fragment[] = [];
  for (const chapter of renderer.getContents()) {
    const frame = chapter.doc.defaultView?.frameElement;
    if (!frame) continue;
    const rect = frame.getBoundingClientRect();
    if (rect.width < 1 || rect.height < 1) continue;
    frames.push({
      ...chapter,
      x: rect.left - box.left - inset,
      y: rect.top - box.top,
      width: rect.width,
      height: rect.height,
    });
  }
  const page = (offset: number): Spread | undefined => {
    if ((offset < 0 && renderer.atStart) || (offset > 0 && renderer.atEnd))
      return;
    const column = size / (spread ? 2 : 1);
    const fragments = frames
      .map((f) => ({ ...f, x: f.x - offset * size }))
      .filter((f) => f.x < size - 1 && f.x + f.width > 1);
    if (!fragments.length) return;
    let covered = 0;
    for (const { doc, x, width } of fragments) {
      const style = doc.defaultView!.getComputedStyle(doc.documentElement);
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
      box.left - outer.left,
      // Foliate positions columns in CSS pixels, but the browser rounds
      // scrollLeft to device pixels. Keep the same key on arrival.
      ...fragments.map((f) =>
        [id(f.doc), Math.round(f.x / column), f.y, f.width, f.height].join('/'),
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
const MAX_CHAPTER_ELEMENTS = 18000;
const MAX_TOTAL_IMAGE_PIXELS = 4_800_000;
const MAX_SINGLE_IMAGE_DIM = 960;
const MAX_SERIALIZED_CHARS = 5_500_000;

/**
 * Cleans stylesheet text so SVG foreignObject rasterization succeeds on real-world
 * publisher EPUBs (which almost always ship `@font-face` and relative `url(...)` rules).
 * External non-data URLs are stripped cleanly while keeping typography, colors,
 * spacing, tables, code blocks, and inline `data:` assets intact.
 */
export function sanitizeSnapshotCss(cssText: string): string {
  if (!cssText) return '';
  let out = cssText;
  // Drop @import directives (external files cannot resolve inside data:image/svg+xml)
  out = out.replace(/@import\s+(?:url\([^)]*\)|['"][^'"]*['"])[^;]*;/gi, '');
  // Drop @font-face blocks that reference external non-data URLs (fonts fall back to loaded reader stack)
  out = out.replace(/@font-face\s*\{[^}]*\}/gi, (block) => {
    if (/url\s*\(\s*['"]?(?!data:)[^)'"]+['"]?\s*\)/i.test(block)) {
      return '';
    }
    return block;
  });
  // Neutralize any remaining external url(...) references while preserving data: and #id refs
  out = out.replace(/url\s*\(\s*(['"]?)(?!data:|#)([^)'"]+)\1\s*\)/gi, 'none');
  return out;
}

function serializeChapter({ doc, overlayer }: Chapter) {
  const root = doc.documentElement;
  if (root.getElementsByTagName('*').length > MAX_CHAPTER_ELEMENTS) {
    return;
  }
  const inert = document.implementation.createHTMLDocument('');
  const clone = inert.importNode(root, true);
  // Strip active/unsupported embedded elements rather than aborting the whole chapter
  clone
    .querySelectorAll(
      'style,link,script,base,meta,video,audio,iframe,object,embed,noscript',
    )
    .forEach((el) => el.remove());

  const style = inert.createElementNS(XHTML, 'style');
  const rawCss = Array.from(doc.styleSheets)
    .filter((s) => !s.disabled)
    .map((s) => {
      try {
        const css = Array.from(s.cssRules, (rule) => rule.cssText).join('\n');
        return s.media.mediaText ? `@media ${s.media.mediaText}{${css}}` : css;
      } catch {
        return '';
      }
    })
    .join('\n');
  style.textContent = sanitizeSnapshotCss(rawCss);
  clone.querySelector('head')?.append(style);
  clone.style.setProperty('overflow', 'visible', 'important');

  // Capture the two lists before inserting canvas replacements. Otherwise
  // each inserted <img> shifts the mapping for every subsequent illustration.
  const originals = root.querySelectorAll('img');
  const images = clone.querySelectorAll('img');
  clone.querySelectorAll('picture source').forEach((el) => el.remove());

  // Inline live <canvas> elements as images when readable
  const origCanvases = root.querySelectorAll('canvas');
  const cloneCanvases = clone.querySelectorAll('canvas');
  for (let i = 0; i < origCanvases.length && i < cloneCanvases.length; i += 1) {
    try {
      const dataUrl = origCanvases[i].toDataURL('image/png');
      const img = inert.createElementNS(XHTML, 'img');
      img.setAttribute('src', dataUrl);
      img.style.width = `${origCanvases[i].clientWidth || origCanvases[i].width}px`;
      img.style.height = `${origCanvases[i].clientHeight || origCanvases[i].height}px`;
      cloneCanvases[i].replaceWith(img);
    } catch {
      cloneCanvases[i].remove();
    }
  }

  // Strip external <svg><image> links that could taint foreignObject
  clone.querySelectorAll('svg image').forEach((svgImg) => {
    const href =
      svgImg.getAttribute('href') || svgImg.getAttribute('xlink:href') || '';
    if (href && !href.startsWith('data:')) {
      svgImg.remove();
    }
  });

  // Downscale & inline chapter images safely — never abort the entire chapter on one large/pending image
  let pixels = 0;
  for (let i = 0; i < originals.length && i < images.length; i += 1) {
    const source = originals[i];
    const target = images[i];
    target.removeAttribute('srcset');
    target.removeAttribute('loading');
    // Lock the used CSS size, including for reduced/omitted images. A change
    // in intrinsic width can move several columns of text in a long chapter.
    const used = doc.defaultView?.getComputedStyle(source);
    if (used) {
      target.style.setProperty('width', used.width, 'important');
      target.style.setProperty('height', used.height, 'important');
    }
    const { naturalWidth: w, naturalHeight: h } = source;
    if (!w || !h || !/^(blob:|data:)/.test(source.currentSrc)) {
      target.removeAttribute('src');
      target.style.opacity = '0.18';
      continue;
    }
    const downScale = Math.min(1, MAX_SINGLE_IMAGE_DIM / Math.max(w, h));
    const dw = Math.max(1, Math.round(w * downScale));
    const dh = Math.max(1, Math.round(h * downScale));
    if (pixels + dw * dh > MAX_TOTAL_IMAGE_PIXELS) {
      target.removeAttribute('src');
      target.style.opacity = '0.18';
      continue;
    }
    pixels += dw * dh;
    try {
      const canvas = document.createElement('canvas');
      canvas.width = dw;
      canvas.height = dh;
      const c2d = canvas.getContext('2d');
      if (!c2d) {
        target.removeAttribute('src');
        continue;
      }
      c2d.drawImage(source, 0, 0, dw, dh);
      const encoded =
        dw * dh > 140_000
          ? canvas.toDataURL('image/jpeg', 0.86)
          : canvas.toDataURL('image/png');
      target.setAttribute('src', encoded);
    } catch {
      target.removeAttribute('src');
      target.style.opacity = '0.18';
    }
  }

  const serializer = new XMLSerializer();
  const content = serializer.serializeToString(clone);
  const overlay = overlayer?.element;
  const marks =
    overlay && overlay.children.length > 1
      ? serializer.serializeToString(overlay)
      : '';
  if (content.length + marks.length > MAX_SERIALIZED_CHARS) return;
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
      <svg x="${inset + f.x}" y="${top + f.y}" width="${f.width}" height="${f.height}" overflow="hidden">
        <foreignObject width="${f.width}" height="${f.height}">${source.content}</foreignObject>${source.marks}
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
  private direction = 1;
  private renderer?: Paginator;
  private generation = 0;
  private listeners = new AbortController();
  constructor(
    private view: HTMLElement,
    private spread: boolean,
    private interrupt: (invalidated?: Set<string>) => void,
  ) {
    this.sizeObserver.observe(view);
    this.renderer = (view as HTMLElement & { renderer?: Paginator }).renderer;
    // Background chapter preloads do not necessarily cause a relocation.
    this.renderer?.addEventListener('stabilized', this.refresh);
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
        // Unsupported documents continue using the live paginator.
      });
    }, 45);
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
    // At most four spreads (~32 MiB at maximum resolution). Include the
    // second one ahead for repeats without sacrificing immediate reversal.
    const pages = [0, this.direction, -this.direction, 2 * this.direction].map(
      info.page,
    );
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
      if (page !== pages[0]) {
        // Give input and the rolling sheet a chance to paint between prints.
        await new Promise<void>((resolve) => {
          if (window.requestIdleCallback)
            window.requestIdleCallback(() => resolve(), { timeout: 100 });
          else window.setTimeout(resolve, 16);
        });
        if (generation !== this.generation) return;
      }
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
  prioritize(dir: DeskDirection) {
    this.direction = dir === 'next' ? 1 : -1;
  }
  private visiblePage() {
    // A section iframe can be detached between relocate and the final paint.
    try {
      return layout(this.view, this.spread)?.page(0);
    } catch {
      return undefined;
    }
  }
  current() {
    return this.visiblePage()?.key;
  }
  currentCanvas() {
    const key = this.current();
    return key ? this.cache.get(key)?.canvas : undefined;
  }
  stableKey() {
    const page = this.visiblePage();
    if (!page) return;
    for (const { doc, x } of page.fragments) {
      if (doc.readyState === 'loading' || doc.fonts.status === 'loading')
        return;
      // Lazy images outside this spread must not delay the handoff.
      for (const img of doc.images) {
        if (img.complete) continue;
        const rect = img.getBoundingClientRect();
        if (
          rect.right + x > 0 &&
          rect.left + x < page.width - 2 * page.inset &&
          rect.bottom > 0 &&
          rect.top < page.bodyHeight
        )
          return;
      }
    }
    return page.key;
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
    this.renderer?.removeEventListener('stabilized', this.refresh);
    this.cache.clear();
  }
}
