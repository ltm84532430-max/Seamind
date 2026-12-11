export interface KnowledgeBlockAnchor {
  id: string;
  /** Zero-based content line. A standalone marker points to the preceding block. */
  lineIndex: number;
  markerLine: number;
  from: number;
  to: number;
  standalone: boolean;
}

const markerPattern = /(^|[ \t]+)\^([A-Za-z0-9-]{1,128})[ \t]*$/;

export function collectKnowledgeBlockAnchors(
  source: string,
): KnowledgeBlockAnchor[] {
  const lines = source.split('\n');
  const anchors: KnowledgeBlockAnchor[] = [];
  const frontmatterEnd =
    lines[0]?.trim() === '---'
      ? lines.findIndex(
          (line, index) => index > 0 && /^(---|\.\.\.)$/.test(line.trim()),
        )
      : -1;
  let offset = 0;
  let previousContent = -1;
  let fence = '';
  let inComment = false;
  for (const [index, rawLine] of lines.entries()) {
    const start = offset;
    offset += rawLine.length + 1;
    if (index <= frontmatterEnd) continue;
    const line = rawLine.replace(/\r$/, '');
    const fenceMatch = /^\s*(`{3,}|~{3,})(.*)$/.exec(line);
    if (fence) {
      if (fenceMatch?.[1].startsWith(fence) && !fenceMatch[2].trim()) {
        fence = '';
        previousContent = -1;
      }
      continue;
    }
    if (!inComment && fenceMatch) {
      fence = fenceMatch[1];
      continue;
    }
    const visible = line.replace(
      inComment ? /^.*?(?:-->|$)|<!--.*?(?:-->|$)/g : /<!--.*?(?:-->|$)/g,
      (comment) => {
        inComment = !comment.endsWith('-->');
        return '\u0000'.repeat(comment.length);
      },
    );
    const marker = markerPattern.exec(visible);
    if (!marker) {
      if (visible.replaceAll('\u0000', '').trim()) previousContent = index;
      continue;
    }
    const standalone = !visible.slice(0, marker.index).trim();
    if (standalone && previousContent < 0) continue;
    anchors.push({
      id: marker[2],
      lineIndex: standalone ? previousContent : index,
      markerLine: index,
      from: start + marker.index,
      to: start + line.length,
      standalone,
    });
    if (!standalone) previousContent = index;
  }
  return anchors;
}

export function hideKnowledgeBlockMarkers(
  source: string,
  anchors: readonly KnowledgeBlockAnchor[],
): string {
  let offset = 0;
  const segments: string[] = [];
  for (const anchor of anchors) {
    segments.push(source.slice(offset, anchor.from));
    segments.push(' '.repeat(anchor.to - anchor.from));
    offset = anchor.to;
  }
  segments.push(source.slice(offset));
  return segments.join('');
}
