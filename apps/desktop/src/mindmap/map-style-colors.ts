import type { MindmapStyle, Theme } from '../app/app-storage';

export function mapNodeColor(
  style: MindmapStyle,
  depth: number,
  path: string,
  theme: Theme,
): string {
  if (style === 'gray') {
    if (theme === 'navy') return '#7fd4f5';
    if (theme === 'purple') return '#b49cff';
    return theme === 'dark' ? '#94a3b8' : '#475569';
  }
  if (style === 'roots') {
    if (theme === 'navy') return '#2abfd8';
    if (theme === 'purple') return '#8b74e8';
    return theme === 'dark' ? '#94a3b8' : '#334155';
  }
  if (depth === 0) {
    if (theme === 'navy') return '#e0f7ff';
    if (theme === 'purple') return '#f6f0ff';
    return theme === 'dark' ? '#cbd5e1' : '#0f172a';
  }

  // Warm maps fan out across the palette at each fork. Engineering
  // maps keep a consistent hue throughout each top-level branch.
  const parts = path.split('.');
  const branchId = Number(style === 'warm' ? parts.at(-1) : parts[1]) || 1;
  const palette =
    theme === 'navy'
      ? ['#2abfd8', '#7fd4f5', '#8fb4d4', '#5ba7a0', '#e0a960', '#b49cff']
      : theme === 'purple'
        ? ['#b49cff', '#d4c4ff', '#8b74e8', '#f6f0ff', '#e0a960', '#2abfd8']
        : style === 'warm'
          ? theme === 'dark'
            ? ['#e58a62', '#d7aa58', '#84a27e', '#829cbd', '#bd8fc1', '#d17b84']
            : ['#c25e38', '#b57c26', '#5d7d4c', '#4a6f94', '#845893', '#b34d5c']
          : theme === 'dark'
            ? ['#8aa7b5', '#8ca897', '#a695bc', '#bea27e', '#7f9bbd', '#b18888']
            : [
                '#475569',
                '#3b5a6c',
                '#5a4f6e',
                '#6e5a40',
                '#3b5c77',
                '#6c4b4b',
              ];
  return palette[Math.abs(branchId - 1) % palette.length];
}

export function mapNodeLinkAnchor(): 'bottom' {
  return 'bottom';
}

export function mapNodeLineWidth(depth: number): number {
  return depth === 0 ? 1.75 : depth === 1 ? 1.4 : 1.1;
}

export function mindmapBranchOptions(style: MindmapStyle, theme: Theme) {
  return {
    linkShape: 'curve' as const,
    linkAnchor: mapNodeLinkAnchor,
    color: (node: { state: { depth: number; path?: string } }) =>
      mapNodeColor(style, node.state.depth - 1, node.state.path ?? '', theme),
    lineWidth: (node: { state: { depth: number } }) =>
      mapNodeLineWidth(node.state.depth - 1),
  };
}
