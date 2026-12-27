import type { IdeLanguageId } from './ide-types';

export type IdeMarkdownViewMode = 'source' | 'split' | 'preview';

export interface IdeMarkdownHeading {
  level: 1 | 2 | 3 | 4 | 5 | 6;
  text: string;
  line: number;
  /** 0-based index matching rendered DOM heading order for jumpToHeadingIndex. */
  index: number;
}

export interface IdeMarkdownStats {
  words: number;
  lines: number;
  headings: number;
  readingMinutes: number;
}

const MARKDOWN_EXT_RE = /\.(?:md|mdx|markdown)$/i;

export function isIdeMarkdownFile(
  language?: IdeLanguageId | null,
  relativePath?: string | null,
): boolean {
  if (language === 'markdown') return true;
  if (relativePath && MARKDOWN_EXT_RE.test(relativePath.trim())) return true;
  return false;
}

/**
 * Alt+D toggle contract:
 * - source / split / unset -> full rendered preview
 * - preview -> source editor
 */
export function toggleIdeMarkdownViewMode(
  current: IdeMarkdownViewMode | undefined,
): IdeMarkdownViewMode {
  return current === 'preview' ? 'source' : 'preview';
}

function stripInlineMarkdown(raw: string): string {
  return raw
    .replace(/\s+#+\s*$/, '')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/(\*\*|__)(.*?)\1/g, '$2')
    .replace(/(\*|_)(.*?)\1/g, '$2')
    .replace(/~~(.*?)~~/g, '$1')
    .replace(/<[^>]+>/g, '')
    .trim();
}

/**
 * Extracts ATX Markdown headings while skipping YAML frontmatter and fenced
 * code blocks so `# comments` inside code fences are never mistaken for titles.
 */
export function extractIdeMarkdownHeadings(
  markdown: string,
): IdeMarkdownHeading[] {
  if (!markdown) return [];
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n');
  const headings: IdeMarkdownHeading[] = [];
  let lineIdx = 0;

  // Skip optional YAML frontmatter at top of document.
  if (lines[0]?.trim() === '---') {
    for (let i = 1; i < lines.length; i += 1) {
      const trimmed = lines[i].trim();
      if (trimmed === '---' || trimmed === '...') {
        lineIdx = i + 1;
        break;
      }
    }
  }

  let activeFence: { char: '`' | '~'; length: number } | null = null;

  for (let i = lineIdx; i < lines.length; i += 1) {
    const raw = lines[i];
    const fenceMatch = raw.match(/^\s{0,3}(`{3,}|~{3,})/);
    if (fenceMatch) {
      const marker = fenceMatch[1];
      const char = marker[0] as '`' | '~';
      if (!activeFence) {
        activeFence = { char, length: marker.length };
      } else if (
        activeFence.char === char &&
        marker.length >= activeFence.length &&
        raw.trim().slice(marker.length).trim() === ''
      ) {
        activeFence = null;
      }
      continue;
    }
    if (activeFence) continue;

    const headingMatch = raw.match(/^\s{0,3}(#{1,6})\s+(.+)$/);
    if (!headingMatch) continue;

    const level = headingMatch[1].length as 1 | 2 | 3 | 4 | 5 | 6;
    const text = stripInlineMarkdown(headingMatch[2]);
    if (!text) continue;

    headings.push({
      level,
      text,
      line: i + 1,
      index: headings.length,
    });
  }

  return headings;
}

export function computeIdeMarkdownStats(
  markdown: string,
  headingsCount?: number,
): IdeMarkdownStats {
  const normalized = markdown.replace(/\r\n?/g, '\n');
  const lines = normalized.length === 0 ? 0 : normalized.split('\n').length;
  const trimmed = normalized.trim();
  if (!trimmed) {
    return {
      words: 0,
      lines,
      headings: headingsCount ?? 0,
      readingMinutes: 0,
    };
  }
  const cjkMatches = trimmed.match(/[\u3400-\u9fff\uf900-\ufaff]/g);
  const cjkCount = cjkMatches ? cjkMatches.length : 0;
  const nonCjk = trimmed.replace(/[\u3400-\u9fff\uf900-\ufaff]/g, ' ');
  const latinMatches = nonCjk.match(/[A-Za-z0-9_]+/g);
  const latinCount = latinMatches ? latinMatches.length : 0;
  const words = cjkCount + latinCount;
  const readingMinutes = words > 0 ? Math.max(1, Math.ceil(words / 280)) : 0;

  return {
    words,
    lines,
    headings: headingsCount ?? extractIdeMarkdownHeadings(markdown).length,
    readingMinutes,
  };
}

/**
 * Resolves a relative Markdown link (e.g. `./foo.ipynb`, `../README.md`)
 * against the active file's project-relative path. Returns null for external
 * URLs, hash anchors, data URIs, or paths escaping above the project root.
 */
export function resolveIdeRelativeLink(
  currentRelativePath: string,
  rawHref: string,
): string | null {
  const href = rawHref.trim();
  if (!href || href.startsWith('#')) return null;
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(href) || href.startsWith('//')) {
    return null;
  }

  const cleanHref = href.split('#')[0].split('?')[0].trim();
  if (!cleanHref) return null;

  let decodedHref = cleanHref;
  try {
    decodedHref = decodeURIComponent(cleanHref);
  } catch {
    decodedHref = cleanHref;
  }

  const normalizedHref = decodedHref.replace(/\\/g, '/');
  const baseParts = normalizedHref.startsWith('/')
    ? []
    : currentRelativePath
        .replace(/\\/g, '/')
        .split('/')
        .slice(0, -1)
        .filter(Boolean);

  const segments = normalizedHref.split('/');
  const resolved = [...baseParts];
  for (const seg of segments) {
    if (!seg || seg === '.') continue;
    if (seg === '..') {
      if (resolved.length === 0) return null;
      resolved.pop();
    } else {
      resolved.push(seg);
    }
  }

  return resolved.length > 0 ? resolved.join('/') : null;
}
