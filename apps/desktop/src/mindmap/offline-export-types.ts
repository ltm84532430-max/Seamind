import type { PureNode } from 'markmap-lib';

export interface OfflineExportOptions {
  scope: 'full' | 'focused';
  preserveFoldAndView: boolean;
  includeMediaAndExcel: boolean;
  includeCodeResults: boolean;
  includeNotes: boolean;
}

export interface OfflineExportStats {
  nodeCount: number;
  mediaCount: number;
  excelCount: number;
  noteCount: number;
  codeCount: number;
  hasMath: boolean;
}

export function analyzeExportTreeStats(
  root: PureNode,
  includeNotes = true,
): OfflineExportStats {
  let nodeCount = 0;
  let mediaCount = 0;
  let excelCount = 0;
  let noteCount = 0;
  let codeCount = 0;
  let hasMath = false;

  const visit = (node: PureNode) => {
    nodeCount += 1;
    const html = node.content || '';
    if (html.includes('katex') || html.includes('$')) hasMath = true;
    const parsed = new DOMParser().parseFromString(html, 'text/html');
    mediaCount += parsed.body.querySelectorAll('img').length;
    if (includeNotes) {
      noteCount += parsed.body.querySelectorAll('.seamind-node-note').length;
    }
    parsed.body.querySelectorAll('pre > code').forEach((codeEl) => {
      const lang =
        Array.from(codeEl.classList)
          .find((c) => c.startsWith('language-'))
          ?.slice('language-'.length)
          .toLowerCase() ?? '';
      if (lang === 'seamind-excel') {
        excelCount += 1;
      } else {
        codeCount += 1;
      }
    });
    (node.children || []).forEach(visit);
  };
  visit(root);

  return {
    nodeCount,
    mediaCount,
    excelCount,
    noteCount,
    codeCount,
    hasMath,
  };
}
