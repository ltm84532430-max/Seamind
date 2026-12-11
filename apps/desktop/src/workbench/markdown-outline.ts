export interface MarkdownHeading {
  /** 1 for `#` and 6 for `######`. */
  depth: number;
  /** The heading as plain text. */
  text: string;
  /** Original inline Markdown, retained where the display may contain math. */
  inlineSource?: string;
  /** Zero-based line of the heading in the source. For a setext heading, its first line. */
  lineIndex: number;
}

const fenceOpening = /^ {0,3}(`{3,}|~{3,})(.*)$/;
const atxHeading = /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?[ \t]*$/;
const setextUnderline = /^ {0,3}(=+|-+)[ \t]*$/;
const blockStart =
  /^ {0,3}(?:[-*+][ \t]|\d{1,9}[.)][ \t]|>|#{1,6}(?:[ \t]|$)|`{3,}|~{3,}|<)/;

/** Drops the inline markup a heading shows as formatting, so the outline reads as plain text. */
function plainHeadingText(raw: string): string {
  return raw
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/<\/?[A-Za-z][^>\n]*>/g, '')
    .replace(/`+([^`]*)`+/g, '$1')
    .replace(/(\*{1,3})(?=\S)([^*]*?\S)\1/g, '$2')
    .replace(/(^|[\s(])(_{1,3})(?=\S)([^_]*?\S)\2(?=$|[\s).,;:!?])/g, '$1$3')
    .replace(/~~(?=\S)(.*?\S)~~/g, '$1')
    .replace(/\\([\\`*_{}[\]()#+\-.!~])/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

function createHeading(
  raw: string,
  depth: number,
  lineIndex: number,
): MarkdownHeading | null {
  const inlineSource = raw.replace(/[ \t]+#+[ \t]*$/, '').trim();
  const text = plainHeadingText(inlineSource);
  if (!text) return null;
  return inlineSource.includes('$')
    ? { depth, text, lineIndex, inlineSource }
    : { depth, text, lineIndex };
}

/**
 * Lists the headings of a Markdown document in source order. Headings inside code fences, HTML
 * comments and a leading YAML front matter are not headings, and the rendered preview has exactly
 * one heading element for each entry, in the same order.
 */
export function extractMarkdownHeadings(markdown: string): MarkdownHeading[] {
  const lines = markdown.split(/\r?\n/);
  const headings: MarkdownHeading[] = [];
  let index = 0;

  if (lines[0]?.trim() === '---') {
    const end = lines.findIndex(
      (line, position) =>
        position > 0 && (line.trim() === '---' || line.trim() === '...'),
    );
    if (end > 0) index = end + 1;
  }

  let fence: { marker: string; length: number } | null = null;
  let inComment = false;
  // Whether the previous line was a paragraph line, so this one only continues that paragraph.
  let inParagraph = false;

  for (; index < lines.length; index += 1) {
    const line = lines[index];

    if (inComment) {
      if (line.includes('-->')) inComment = false;
      continue;
    }

    if (fence) {
      const closing = line.match(/^ {0,3}(`{3,}|~{3,})[ \t]*$/);
      if (
        closing &&
        closing[1][0] === fence.marker &&
        closing[1].length >= fence.length
      )
        fence = null;
      continue;
    }

    if (!line.trim()) {
      inParagraph = false;
      continue;
    }

    const opening = line.match(fenceOpening);
    // A backtick fence's info string cannot contain a backtick, which is how inline code that
    // starts a line (```x```) is told apart from a fence.
    if (opening && !(opening[1][0] === '`' && opening[2].includes('`'))) {
      fence = { marker: opening[1][0], length: opening[1].length };
      inParagraph = false;
      continue;
    }

    if (line.trimStart().startsWith('<!--') && !line.includes('-->')) {
      inComment = true;
      inParagraph = false;
      continue;
    }

    const atx = line.match(atxHeading);
    if (atx) {
      const heading = createHeading(atx[2] ?? '', atx[1].length, index);
      if (heading) headings.push(heading);
      inParagraph = false;
      continue;
    }

    if (inParagraph) continue;
    if (/^( {4}|\t)/.test(line) || blockStart.test(line)) continue;

    // A paragraph underlined with === or --- is a setext heading.
    let last = index;
    while (
      last + 1 < lines.length &&
      lines[last + 1].trim() &&
      !setextUnderline.test(lines[last + 1]) &&
      !blockStart.test(lines[last + 1])
    )
      last += 1;
    const underline = lines[last + 1]?.match(setextUnderline);
    if (underline) {
      const heading = createHeading(
        lines.slice(index, last + 1).join(' '),
        underline[1][0] === '=' ? 1 : 2,
        index,
      );
      if (heading) headings.push(heading);
      index = last + 1;
      inParagraph = false;
    } else {
      inParagraph = true;
    }
  }

  return headings;
}

export interface HeadingPositionSample {
  /** Top offset of the heading relative to the scroll viewport's top edge (px). */
  top: number;
}

/**
 * Picks the active chapter heading anchored near the top edge of the reading viewport.
 * Returns the index of the last heading at or above the top-edge reading zone
 * (clamped to ~18% of viewport height, 72..148px), falling back to 0 at document top.
 */
export function pickActiveHeadingIndexByTopEdge(
  samples: readonly HeadingPositionSample[],
  viewportHeight: number,
  options?: {
    activationOffsetPx?: number;
    atBottom?: boolean;
  },
): number {
  if (samples.length === 0) return -1;
  const safeHeight = Math.max(120, viewportHeight);
  const offset =
    options?.activationOffsetPx ??
    Math.round(Math.max(72, Math.min(148, safeHeight * 0.18)));

  let activeIndex = -1;
  for (let i = 0; i < samples.length; i += 1) {
    if (samples[i].top <= offset) {
      activeIndex = i;
    } else {
      break;
    }
  }

  if (options?.atBottom && samples.length > 0) {
    const activeIsNearTop =
      activeIndex >= 0 &&
      samples[activeIndex].top >= 0 &&
      samples[activeIndex].top <= offset;
    const lastTop = samples[samples.length - 1].top;
    if (!activeIsNearTop && lastTop >= 0 && lastTop < safeHeight) {
      return samples.length - 1;
    }
  }

  return activeIndex >= 0 ? activeIndex : 0;
}

/** Resolves the active outline item lineIndex for a given source line (0-based). */
export function pickActiveOutlineLineByLine(
  items: readonly Pick<MarkdownHeading, 'lineIndex'>[],
  lineIndex: number,
): number {
  if (items.length === 0 || lineIndex < 0) return -1;
  let bestLine = items[0].lineIndex;
  for (const item of items) {
    if (item.lineIndex <= lineIndex) {
      bestLine = item.lineIndex;
    } else {
      break;
    }
  }
  return bestLine;
}

/** Computes the line indexes of parent ancestor headings (strictly shallower depth above active). */
export function collectActiveAncestorOutlineLines(
  items: readonly Pick<MarkdownHeading, 'depth' | 'lineIndex'>[],
  activeLineIndex: number,
): Set<number> {
  const ancestors = new Set<number>();
  if (activeLineIndex < 0) return ancestors;
  const activeIdx = items.findIndex(
    (item) => item.lineIndex === activeLineIndex,
  );
  if (activeIdx <= 0) return ancestors;
  let minDepth = items[activeIdx].depth;
  for (let i = activeIdx - 1; i >= 0 && minDepth > 1; i -= 1) {
    if (items[i].depth < minDepth) {
      ancestors.add(items[i].lineIndex);
      minDepth = items[i].depth;
    }
  }
  return ancestors;
}
