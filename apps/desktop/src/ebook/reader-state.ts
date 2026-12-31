import type { Theme } from '../app/app-storage';
import { readLiveCssVar } from '../ui/theme-engine';
import type { EpubAnnotationStyle } from './ebook-storage';

export type FoliateTocItem = {
  href: string;
  label: string | Record<string, string>;
  subitems?: FoliateTocItem[];
  id?: number;
};

export type ReaderPalette = 'light' | 'sepia' | 'dark';
export type ReaderFlow = 'paginated' | 'scrolled';

export type ReaderSettings = {
  fontSize: number;
  lineHeight: number;
  palette: ReaderPalette;
  /** True only when the user explicitly overrode the page palette for this book. */
  paletteCustom?: boolean;
  flow: ReaderFlow;
};

export function defaultPaletteForTheme(appTheme: Theme): ReaderPalette {
  return appTheme === 'light' ? 'light' : 'dark';
}

export interface ReaderStyleTarget {
  renderer?: {
    getAttribute?(qualifiedName: string): string | null;
    setAttribute(qualifiedName: string, value: string): void;
    setStyles?: (styles: string) => void;
  };
  isFixedLayout?: boolean;
}

export const DEFAULT_ANNOTATION_COLOR = '#8d969b';
export const ANNOTATION_COLORS = [
  { value: DEFAULT_ANNOTATION_COLOR, label: '石墨灰' },
  { value: '#c4a27d', label: '浅赭色' },
  { value: '#87a799', label: '鼠尾草绿' },
  { value: '#8aa9bc', label: '灰蓝色' },
  { value: '#a49bb7', label: '灰紫色' },
] as const;

const LEGACY_ANNOTATION_COLORS: Record<string, string> = {
  '#ed7771': '#ba9b96',
  '#f2d675': '#c4a27d',
  '#55c68a': '#87a799',
  '#55a9e8': '#8aa9bc',
  '#a78bfa': '#a49bb7',
};

export function annotationDisplayColor(color: string) {
  return LEGACY_ANNOTATION_COLORS[color.toLowerCase()] ?? color;
}

export const ANNOTATION_STYLES: {
  value: EpubAnnotationStyle;
  label: string;
  symbol: string;
}[] = [
  { value: 'highlight', label: '高亮', symbol: '▰' },
  { value: 'underline', label: '下划线', symbol: 'A̲' },
  { value: 'squiggly', label: '波浪线', symbol: '〰' },
];

export const MIN_READER_FONT_SIZE = 10;
export const MAX_READER_FONT_SIZE = 30;

export const DEFAULT_READER_SETTINGS: ReaderSettings = {
  fontSize: 18,
  lineHeight: 1.6,
  palette: 'light',
  paletteCustom: false,
  flow: 'paginated',
};

const READER_PALETTES: Record<
  ReaderPalette,
  { background: string; foreground: string; link: string }
> = {
  light: { background: '#fbf9f4', foreground: '#1f1e1a', link: '#0f766e' },
  sepia: { background: '#f4ecd8', foreground: '#3c2f21', link: '#8c4826' },
  dark: { background: '#21211e', foreground: '#e2dfd9', link: '#58d5c2' },
};

export function displayLabel(value: unknown): string {
  if (typeof value === 'string') return value;
  if (Array.isArray(value))
    return value.map(displayLabel).filter(Boolean).join('、');
  if (value && typeof value === 'object') {
    const labels = Object.values(value).filter(
      (label): label is string => typeof label === 'string',
    );
    return labels[0] ?? '';
  }
  return '';
}

export function flattenTocItems(items: FoliateTocItem[]): FoliateTocItem[] {
  return items.flatMap((item) => [
    item,
    ...flattenTocItems(item.subitems ?? []),
  ]);
}

export function tocPathForId(
  items: FoliateTocItem[],
  targetId: number,
  parentKey = '',
): string[] | null {
  for (const [index, item] of items.entries()) {
    const key = parentKey ? `${parentKey}.${index}` : String(index);
    if (item.id === targetId) return [key];
    const childPath = tocPathForId(item.subitems ?? [], targetId, key);
    if (childPath) return [key, ...childPath];
  }
  return null;
}

export function normalizeNavHref(href: string) {
  try {
    return decodeURIComponent(href).replaceAll('\\', '/');
  } catch {
    return href.replaceAll('\\', '/');
  }
}

export function countReadableWords(source: string) {
  const cjk =
    source.match(
      /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/gu,
    )?.length ?? 0;
  const nonCjk =
    source
      .replace(
        /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/gu,
        ' ',
      )
      .match(/[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*/gu)?.length ?? 0;
  return cjk + nonCjk;
}

const WORD_COUNT_CHUNK_CHARS = 120_000;

function stripHtmlBlockNoise(source: string) {
  return source
    .replace(/<head\b[^>]*>[\s\S]*?<\/head>/gi, ' ')
    .replace(/<(script|style|noscript)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ');
}

function stripHtmlTagsAndEntities(source: string) {
  return source.replace(/<[^>]+>/g, ' ').replace(/&[a-z#0-9]+;/gi, ' ');
}

export async function estimateBookWordCount(
  sections: Array<{ loadText?: () => Promise<string | null | undefined> }>,
  signal?: { cancelled?: boolean },
) {
  let total = 0;
  for (const [index, section] of sections.entries()) {
    if (signal?.cancelled) return total;
    if (!section.loadText) continue;
    try {
      const source = await section.loadText();
      if (signal?.cancelled) return total;
      if (source) {
        const sanitized = stripHtmlBlockNoise(source);
        if (sanitized.length <= WORD_COUNT_CHUNK_CHARS) {
          total += countReadableWords(stripHtmlTagsAndEntities(sanitized));
        } else {
          let offset = 0;
          while (offset < sanitized.length) {
            if (signal?.cancelled) return total;
            let end = Math.min(
              sanitized.length,
              offset + WORD_COUNT_CHUNK_CHARS,
            );
            if (end < sanitized.length) {
              const lastTagOpen = sanitized.lastIndexOf('<', end);
              const lastTagClose = sanitized.lastIndexOf('>', end);
              if (lastTagOpen > lastTagClose) {
                const tagClose = sanitized.indexOf('>', end);
                if (tagClose !== -1 && tagClose - end < 1024) {
                  end = tagClose + 1;
                }
              } else {
                const ws = sanitized.indexOf(' ', end);
                if (ws !== -1 && ws - end < 64) {
                  end = ws + 1;
                }
              }
            }
            total += countReadableWords(
              stripHtmlTagsAndEntities(sanitized.slice(offset, end)),
            );
            offset = end;
            if (offset < sanitized.length) {
              await new Promise<void>((resolve) =>
                globalThis.setTimeout(resolve, 0),
              );
            }
          }
        }
      }
    } catch {
      // A malformed or image-only section does not prevent the rest of the book from being counted.
    }
    if (index > 0) {
      await new Promise<void>((resolve) => globalThis.setTimeout(resolve, 0));
    }
  }
  return total;
}

export function normalizeTocHref(href: string) {
  try {
    return decodeURIComponent(href.split('#')[0]).replaceAll('\\', '/');
  } catch {
    return href.split('#')[0].replaceAll('\\', '/');
  }
}

export function resolveTocHierarchy(
  items: FoliateTocItem[],
  targetId?: number | null,
  targetHref?: string,
): string[] {
  const normTargetHref = targetHref ? normalizeTocHref(targetHref) : '';
  function search(list: FoliateTocItem[], trail: string[]): string[] | null {
    for (const item of list) {
      const currentTrail = [...trail, displayLabel(item.label)];
      const matchId = typeof targetId === 'number' && item.id === targetId;
      const matchHref =
        Boolean(normTargetHref) &&
        normalizeTocHref(item.href) === normTargetHref;
      if (matchId || matchHref) {
        return currentTrail;
      }
      if (item.subitems && item.subitems.length > 0) {
        const found = search(item.subitems, currentTrail);
        if (found) return found;
      }
    }
    return null;
  }
  return search(items, []) ?? [];
}

export function normalizeTocLabel(value: string): string {
  return value
    .normalize('NFKC')
    .toLocaleLowerCase()
    .replace(
      /^\s*(?:(?:第\s*[0-9一二三四五六七八九十百零]+\s*(?:章|节|篇|部分))|(?:(?:chapter|chap\.?|part|section)\s+\d+(?:\.\d+)*))\s*[.、:：-]?\s*/iu,
      '',
    )
    .replace(/^\s*\d+(?:\.\d+)*\s*[.、:：-]?\s*/u, '')
    .replace(/[^\p{L}\p{N}]/gu, '');
}

export function safeEpubDestination(value: string): string {
  const href = value.trim();
  if (
    !href ||
    /^(?:[a-z][a-z\d+.-]*:|\/\/)/iu.test(href) ||
    // Backslashes and control characters never belong in an EPUB link target.
    // eslint-disable-next-line no-control-regex
    /[\\\u0000-\u001f]/u.test(href)
  )
    return '';
  return href;
}

export function savedLocationKey(progressKey: string): string {
  return `seamind:epub-progress:v1:${encodeURIComponent(progressKey)}`;
}

export function savedSettingsKey(progressKey: string): string {
  return `seamind:epub-settings:v1:${encodeURIComponent(progressKey)}`;
}

export async function createCoverThumbnail(blob: Blob): Promise<string> {
  if (!blob.type.startsWith('image/')) return '';
  try {
    const bitmap = await createImageBitmap(blob);
    const scale = Math.min(1, 240 / bitmap.width, 340 / bitmap.height);
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext('2d');
    if (!context) {
      bitmap.close();
      return '';
    }
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    const thumbnail = canvas.toDataURL('image/jpeg', 0.78);
    return thumbnail.length <= 220_000 ? thumbnail : '';
  } catch {
    return '';
  }
}

export function loadReaderSettings(
  progressKey: string,
  appTheme: Theme,
): ReaderSettings {
  const themePalette = defaultPaletteForTheme(appTheme);
  const defaults: ReaderSettings = {
    ...DEFAULT_READER_SETTINGS,
    palette: themePalette,
    paletteCustom: false,
  };
  try {
    const value = JSON.parse(
      localStorage.getItem(savedSettingsKey(progressKey)) ?? 'null',
    );
    if (!value || typeof value !== 'object') return defaults;
    const fontSize = Number(value.fontSize);
    const lineHeight = Number(value.lineHeight);
    const rawPalette = value.palette;
    const isValidPalette =
      rawPalette === 'light' || rawPalette === 'sepia' || rawPalette === 'dark';

    let paletteCustom = false;
    let resolvedPalette: ReaderPalette = themePalette;

    if (typeof value.paletteCustom === 'boolean') {
      if (value.paletteCustom && isValidPalette) {
        paletteCustom = true;
        resolvedPalette = rawPalette;
      }
    } else if (rawPalette === 'sepia') {
      // Legacy storage without `paletteCustom`: only `sepia` was unambiguously user-chosen;
      // legacy `light`/`dark` entries were auto-written from the active theme and should follow it.
      paletteCustom = true;
      resolvedPalette = 'sepia';
    }

    return {
      fontSize: Number.isFinite(fontSize)
        ? Math.min(
            MAX_READER_FONT_SIZE,
            Math.max(MIN_READER_FONT_SIZE, Math.round(fontSize)),
          )
        : defaults.fontSize,
      lineHeight: [1.4, 1.6, 1.8, 2].includes(lineHeight)
        ? lineHeight
        : defaults.lineHeight,
      palette: resolvedPalette,
      paletteCustom,
      flow: value.flow === 'scrolled' ? 'scrolled' : 'paginated',
    };
  } catch {
    return defaults;
  }
}

export function getReaderPalette(paletteKey: ReaderPalette, appTheme?: Theme) {
  if (paletteKey === 'sepia') {
    return READER_PALETTES.sepia;
  }
  if (paletteKey === 'light') {
    if (appTheme === 'light') {
      return {
        background: readLiveCssVar(
          '--ui-prose-bg',
          READER_PALETTES.light.background,
        ),
        foreground: readLiveCssVar(
          '--ui-prose-ink',
          READER_PALETTES.light.foreground,
        ),
        link: readLiveCssVar('--ui-prose-link', READER_PALETTES.light.link),
      };
    }
    return READER_PALETTES.light;
  }
  const fallback =
    appTheme === 'navy'
      ? { background: '#162238', foreground: '#e6effb', link: '#6db8f2' }
      : appTheme === 'purple'
        ? { background: '#201c32', foreground: '#efeaf9', link: '#b49cff' }
        : READER_PALETTES.dark;
  return {
    background: readLiveCssVar('--ui-prose-bg', fallback.background),
    foreground: readLiveCssVar('--ui-prose-ink', fallback.foreground),
    link: readLiveCssVar('--ui-prose-link', fallback.link),
  };
}

export interface ReaderTranslationTheme {
  bg: string;
  headingBg: string;
  accent: string;
  border: string;
  fg: string;
  shadow: string;
}

export function getReaderTranslationTheme(
  paletteKey: ReaderPalette,
  appTheme?: Theme,
): ReaderTranslationTheme {
  if (paletteKey === 'sepia') {
    return {
      bg: 'rgba(180, 83, 9, 0.105)',
      headingBg: 'rgba(180, 83, 9, 0.145)',
      accent: '#b45309',
      border: 'rgba(180, 83, 9, 0.25)',
      fg: '#271c12',
      shadow: '0 2px 8px rgba(120, 53, 15, 0.08)',
    };
  }
  if (paletteKey === 'light') {
    return {
      bg: 'rgba(47, 93, 98, 0.08)',
      headingBg: 'rgba(47, 93, 98, 0.12)',
      accent: '#2f5d62',
      border: 'rgba(47, 93, 98, 0.24)',
      fg: '#0f172a',
      shadow: '0 2px 8px rgba(47, 93, 98, 0.07)',
    };
  }
  if (appTheme === 'navy') {
    return {
      bg: 'rgba(42, 191, 216, 0.14)',
      headingBg: 'rgba(42, 191, 216, 0.19)',
      accent: '#2abfd8',
      border: 'rgba(42, 191, 216, 0.32)',
      fg: '#e0f7ff',
      shadow: '0 4px 14px rgba(20, 147, 168, 0.14)',
    };
  }
  if (appTheme === 'purple') {
    return {
      bg: 'rgba(180, 156, 255, 0.15)',
      headingBg: 'rgba(180, 156, 255, 0.2)',
      accent: '#b49cff',
      border: 'rgba(180, 156, 255, 0.34)',
      fg: '#f6f0ff',
      shadow: '0 4px 14px rgba(139, 116, 232, 0.15)',
    };
  }
  return {
    bg: 'rgba(143, 217, 196, 0.14)',
    headingBg: 'rgba(143, 217, 196, 0.2)',
    accent: '#8fd9c4',
    border: 'rgba(143, 217, 196, 0.32)',
    fg: '#f2fff9',
    shadow: '0 4px 14px rgba(47, 93, 98, 0.16)',
  };
}

export interface FolioPaperOverride {
  background: string;
  foreground: string;
  heading: string;
  link: string;
  colorScheme: 'light' | 'dark';
}

export function getFolioDeskPaperOverride(
  lighting: 'lamp' | 'daylight' | 'night',
  darkPaper = false,
): FolioPaperOverride {
  if (darkPaper) {
    return {
      background: lighting === 'night' ? '#1c1b18' : '#23211d',
      foreground: '#ddd5c7',
      heading: '#ece3d3',
      link: '#c8a679',
      colorScheme: 'dark',
    };
  }
  if (lighting === 'daylight') {
    return {
      background: '#f6f3eb',
      foreground: '#1d1d1b',
      heading: '#182230',
      link: '#1d5360',
      colorScheme: 'light',
    };
  }
  if (lighting === 'night') {
    return {
      background: '#d6c8ae',
      foreground: '#1f1913',
      heading: '#231e17',
      link: '#5c381d',
      colorScheme: 'light',
    };
  }
  // Warm tungsten reading lamp paper matching physical hardcover books
  return {
    background: '#f3dfbc',
    foreground: '#231d16',
    heading: '#1f293a',
    link: '#6c4223',
    colorScheme: 'light',
  };
}

export function applyReaderSettings(
  view: ReaderStyleTarget | null,
  settings: ReaderSettings,
  appTheme?: Theme,
  folioOverride?: FolioPaperOverride | null,
) {
  const renderer = view?.renderer;
  if (!renderer) return;
  // Foliate renders the entire spread on every flow write, even for the same value.
  if (renderer.getAttribute?.('flow') !== settings.flow) {
    renderer.setAttribute('flow', settings.flow);
  }
  if (!renderer.setStyles || view?.isFixedLayout) return;

  const basePalette = getReaderPalette(settings.palette, appTheme);
  const palette = folioOverride
    ? {
        background: folioOverride.background,
        foreground: folioOverride.foreground,
        link: folioOverride.link,
      }
    : basePalette;
  const effectiveTransPalette: ReaderPalette = folioOverride
    ? folioOverride.colorScheme === 'dark'
      ? 'dark'
      : 'sepia'
    : settings.palette;
  const transTheme = getReaderTranslationTheme(effectiveTransPalette, appTheme);
  const effectiveScheme = folioOverride
    ? folioOverride.colorScheme
    : settings.palette === 'dark'
      ? 'dark'
      : 'light';
  const headingStyle = folioOverride
    ? `
    body, h1, h2, h3, h4 {
      font-family: Georgia, "Noto Serif SC", "Noto Serif CJK SC", "Source Han Serif SC", "Songti SC", "SimSun", serif;
    }
    h1, h2, h3, h4 {
      color: ${folioOverride.heading} !important;
    }`
    : '';
  renderer.setStyles(`
    html {
      color-scheme: ${effectiveScheme} !important;
      --theme-bg-color: ${palette.background};
      --seamind-trans-bg: ${transTheme.bg};
      --seamind-trans-heading-bg: ${transTheme.headingBg};
      --seamind-trans-accent: ${transTheme.accent};
      --seamind-trans-border: ${transTheme.border};
      --seamind-trans-fg: ${transTheme.fg};
      --seamind-trans-shadow: ${transTheme.shadow};
      font-size: ${settings.fontSize}px !important;
      background-color: ${palette.background} !important;
    }
    body {
      color: ${palette.foreground} !important;
      background-color: ${palette.background} !important;
      line-height: ${settings.lineHeight} !important;
      text-rendering: optimizeLegibility;
    }${headingStyle}
    a, a:visited { color: ${palette.link} !important; }
    ::selection { background: rgb(141 150 155 / 35%) !important; color: inherit !important; }
  `);
}
