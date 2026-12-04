import katex from 'katex';
import { libraryApi } from '../library/library-api';
import { imageMarkdown } from '../knowledge/knowledge-paste';
import type { PaperParagraphBlock } from './paper-pdf-layout';
import type { MineruContentBlock, MineruParsedDocument } from './mineru-types';
import type { PaperItem } from './types';

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function renderLatexToHtml(latex: string, displayMode: boolean): string {
  const cleaned = latex.trim();
  if (!cleaned) return '';
  try {
    return katex.renderToString(cleaned, {
      displayMode,
      throwOnError: false,
      strict: false,
      trust: false,
      output: 'htmlAndMathml',
    });
  } catch {
    return `<code>${escapeHtml(cleaned)}</code>`;
  }
}

/**
 * Renders inline LaTeX ($...$ and \(...\)) inside plain text paragraphs with KaTeX.
 * Always escapes surrounding prose to prevent XSS.
 */
export function renderInlineMathText(text: string): string {
  if (!text) return '';
  const pattern =
    /(\$\$[\s\S]+?\$\$|\$(?!\s)([^$\n]+?)(?<!\s)\$|\\\(([\s\S]+?)\\\))/g;
  let result = '';
  let lastIndex = 0;

  for (const match of text.matchAll(pattern)) {
    const start = match.index ?? 0;
    if (start > lastIndex) {
      result += escapeHtml(text.slice(lastIndex, start)).replace(
        /\n/g,
        '<br/>',
      );
    }
    const token = match[0];
    if (token.startsWith('$$') && token.endsWith('$$')) {
      result += renderLatexToHtml(token.slice(2, -2), true);
    } else if (token.startsWith('$') && token.endsWith('$')) {
      result += renderLatexToHtml(token.slice(1, -1), false);
    } else if (token.startsWith('\\(') && token.endsWith('\\)')) {
      result += renderLatexToHtml(token.slice(2, -2), false);
    } else {
      result += escapeHtml(token);
    }
    lastIndex = start + token.length;
  }

  if (lastIndex < text.length) {
    result += escapeHtml(text.slice(lastIndex)).replace(/\n/g, '<br/>');
  }
  return result;
}

const ALLOWED_TABLE_TAGS = new Set([
  'TABLE',
  'THEAD',
  'TBODY',
  'TFOOT',
  'TR',
  'TH',
  'TD',
  'CAPTION',
  'SUP',
  'SUB',
  'BR',
  'B',
  'STRONG',
  'I',
  'EM',
  'U',
]);

/**
 * Defense-in-depth HTML table sanitizer preserving colspan/rowspan academic structure.
 */
export function sanitizeMineruTableHtml(rawHtml: string): string {
  const trimmed = rawHtml.trim();
  if (!trimmed) return '';
  if (typeof DOMParser === 'undefined') {
    return trimmed
      .replace(/<script[\s\S]*?<\/script>/gi, '')
      .replace(/\son\w+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '');
  }
  const parser = new DOMParser();
  const doc = parser.parseFromString(trimmed, 'text/html');
  const walk = (node: Node): string => {
    if (node.nodeType === Node.TEXT_NODE) {
      return renderInlineMathText(node.textContent ?? '');
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return '';
    const el = node as Element;
    const tag = el.tagName.toUpperCase();
    if (
      ['SCRIPT', 'STYLE', 'IFRAME', 'OBJECT', 'EMBED', 'TEMPLATE'].includes(tag)
    )
      return '';
    const childrenHtml = Array.from(el.childNodes).map(walk).join('');
    if (!ALLOWED_TABLE_TAGS.has(tag)) {
      return childrenHtml;
    }
    const lower = tag.toLowerCase();
    if (lower === 'br') return '<br/>';
    let attrs = '';
    if (lower === 'td' || lower === 'th') {
      const colspan = el.getAttribute('colspan');
      const rowspan = el.getAttribute('rowspan');
      if (colspan && /^[1-9]\d{0,2}$/.test(colspan))
        attrs += ` colspan="${colspan}"`;
      if (rowspan && /^[1-9]\d{0,2}$/.test(rowspan))
        attrs += ` rowspan="${rowspan}"`;
    }
    return `<${lower}${attrs}>${childrenHtml}</${lower}>`;
  };
  return Array.from(doc.querySelectorAll('body > table')).map(walk).join('');
}

export function htmlTableToMatrix(rawHtml: string): string[][] {
  if (typeof DOMParser === 'undefined') return [];
  const doc = new DOMParser().parseFromString(rawHtml, 'text/html');
  const rows = Array.from(doc.querySelectorAll('tr'));
  const grid: string[][] = [];

  rows.forEach((tr, rowIdx) => {
    if (!grid[rowIdx]) grid[rowIdx] = [];
    let colIdx = 0;
    const cells = Array.from(tr.children).filter(
      (el) => el.tagName === 'TD' || el.tagName === 'TH',
    );
    for (const cell of cells) {
      while (grid[rowIdx][colIdx] !== undefined) {
        colIdx += 1;
      }
      const text = (cell.textContent ?? '').replace(/\s+/g, ' ').trim();
      const colspan = Math.max(
        1,
        Math.min(
          20,
          Number.parseInt(cell.getAttribute('colspan') || '1', 10) || 1,
        ),
      );
      const rowspan = Math.max(
        1,
        Math.min(
          20,
          Number.parseInt(cell.getAttribute('rowspan') || '1', 10) || 1,
        ),
      );
      for (let dr = 0; dr < rowspan; dr += 1) {
        if (!grid[rowIdx + dr]) grid[rowIdx + dr] = [];
        for (let dc = 0; dc < colspan; dc += 1) {
          grid[rowIdx + dr][colIdx + dc] = dr === 0 && dc === 0 ? text : '';
        }
      }
      colIdx += colspan;
    }
  });

  const maxCols = grid.reduce((m, row) => Math.max(m, row.length), 0);
  return grid.map((row) => {
    const filled = [...row];
    while (filled.length < maxCols) filled.push('');
    return filled.map((c) => c ?? '');
  });
}

export function htmlTableToMarkdown(rawHtml: string): string {
  const matrix = htmlTableToMatrix(rawHtml);
  if (matrix.length === 0 || matrix[0].length === 0) return '';
  const esc = (cell: string) => cell.replace(/\|/g, '\\|').trim();
  const header = `| ${matrix[0].map(esc).join(' | ')} |`;
  const sep = `| ${matrix[0].map(() => '---').join(' | ')} |`;
  const body = matrix
    .slice(1)
    .map((row) => `| ${row.map(esc).join(' | ')} |`)
    .join('\n');
  return body ? `${header}\n${sep}\n${body}` : `${header}\n${sep}`;
}

export function htmlTableToCsv(rawHtml: string): string {
  const matrix = htmlTableToMatrix(rawHtml);
  const esc = (cell: string) => {
    if (/[",\n\r]/.test(cell)) {
      return `"${cell.replace(/"/g, '""')}"`;
    }
    return cell;
  };
  return matrix.map((row) => row.map(esc).join(',')).join('\n');
}

export function htmlTableToPythonPandas(
  rawHtml: string,
  caption?: string | null,
): string {
  const csv = htmlTableToCsv(rawHtml);
  const safeCsv = csv.replace(/"""/g, '\\"\\"\\"');
  const titleComment = caption
    ? `# ${caption.replace(/\r?\n/g, ' ').trim()}\n`
    : '';
  return `${titleComment}import io\nimport pandas as pd\n\ncsv_data = """\n${safeCsv}\n"""\n\ndf = pd.read_csv(io.StringIO(csv_data))\nprint(df.to_string(index=False))\n`;
}

/**
 * Converts MinerU's multi-column reading-order blocks on a given page into
 * PaperParagraphBlock[] for PaperPdfReader's bilingual translation & overlay layer.
 * Enables high-accuracy translation on scanned PDFs and complex academic layouts.
 */
export function mineruBlocksToParagraphBlocks(
  doc: MineruParsedDocument,
  pageNumber: number,
): PaperParagraphBlock[] {
  const pageBlocks = doc.blocks.filter(
    (block) =>
      block.pageNumber === pageNumber &&
      (block.type === 'title' ||
        block.type === 'text' ||
        block.type === 'list') &&
      Boolean(block.text?.trim()),
  );

  return pageBlocks.map((block, idx) => {
    const center = block.bbox.x + block.bbox.width / 2;
    const column: 'full' | 'left' | 'right' =
      block.bbox.width >= 0.62 ? 'full' : center < 0.5 ? 'left' : 'right';
    return {
      id: idx,
      pageNumber,
      column,
      text: (block.text ?? '').trim(),
      bbox: { ...block.bbox },
      rects: [{ ...block.bbox }],
      isHeading: block.type === 'title',
    };
  });
}

/**
 * One-click import of a MinerU-parsed paper into Seamind's Knowledge Base:
 * - Creates a rich Markdown document (kind: 'doc') in the '论文精读' category
 * - Imports every local image extracted by MinerU into document-managed media (seamind-media:<id>)
 * - Rewrites all image references so images render natively with zero broken links
 */
export async function importMineruPaperToKnowledge(
  paper: PaperItem,
  doc: MineruParsedDocument,
): Promise<{ relativePath: string; title: string; importedImages: number }> {
  const noteTitle = `${paper.title.trim().slice(0, 80)} · 论文精读修正版`;
  const metaParts = [
    paper.authors.length > 0 ? `**作者**：${paper.authors.join(', ')}` : null,
    paper.year ? `**年份**：${paper.year}` : null,
    paper.venue ? `**出处**：${paper.venue}` : null,
    paper.doi ? `**DOI**：[${paper.doi}](https://doi.org/${paper.doi})` : null,
    `**引用键**：\`@${paper.citeKey}\``,
  ].filter((part): part is string => part !== null);

  const headerBlock = `# ${paper.title}\n\n> ${metaParts.join(' · ')}\n> 本地 MinerU 结构化解析（${doc.pageCount} 页 · ${doc.stats.imageCount} 图 · ${doc.stats.tableCount} 表 · ${doc.stats.equationCount} 公式）\n\n---\n\n`;

  const created = await libraryApi.saveDocument({
    input: {
      id: null,
      relativePath: null,
      title: noteTitle,
      category: '论文精读',
      mapType: '论文精读',
      tags: ['论文精读', 'MinerU'],
      markdown: `${headerBlock}${doc.markdown}`,
      historySource: 'manual',
      kind: 'doc',
      origin: 'manual',
    },
  });

  // Collect all unique local image paths referenced by MinerU blocks
  const relToAbs = new Map<string, string>();
  for (const block of doc.blocks) {
    if (block.imageRelPath && block.imageAbsPath) {
      relToAbs.set(block.imageRelPath, block.imageAbsPath);
    }
  }

  // Also scan markdown for images/<filename> in case markdown cites an image not in blocks
  const imgPattern = /!\[([^\]]*)\]\((images\/[^)\r\n]+)\)/g;
  for (const match of doc.markdown.matchAll(imgPattern)) {
    const rel = match[2];
    if (!relToAbs.has(rel) && doc.imagesDir) {
      const name = rel.replace(/^images\//, '');
      const sep = doc.imagesDir.includes('\\') ? '\\' : '/';
      relToAbs.set(rel, `${doc.imagesDir.replace(/[\\/]+$/, '')}${sep}${name}`);
    }
  }

  const relToMediaId = new Map<string, string>();
  let importedImages = 0;
  for (const [rel, absPath] of relToAbs.entries()) {
    try {
      const imported = await libraryApi.importDocumentMedia({
        documentRelativePath: created.relativePath,
        input: { localPath: absPath },
      });
      relToMediaId.set(rel, imported.mediaId);
      importedImages += 1;
    } catch {
      // Keep original link if a specific image file cannot be imported
    }
  }

  if (relToMediaId.size > 0) {
    const rewrittenBody = doc.markdown.replace(
      imgPattern,
      (full, alt: string, rel: string) => {
        const mediaId = relToMediaId.get(rel);
        if (!mediaId) return full;
        return imageMarkdown(alt || '论文插图', mediaId);
      },
    );
    await libraryApi.saveDocument({
      input: {
        id: created.id,
        relativePath: created.relativePath,
        title: created.title,
        category: created.category,
        mapType: created.mapType,
        tags: created.tags,
        markdown: `${headerBlock}${rewrittenBody}`,
        historySource: 'manual',
        kind: 'doc',
        origin: 'manual',
      },
    });
  }

  return {
    relativePath: created.relativePath,
    title: created.title,
    importedImages,
  };
}

export function extractMineruHeadings(
  doc: MineruParsedDocument,
): MineruContentBlock[] {
  return doc.blocks.filter(
    (b) => b.type === 'title' && Boolean(b.text?.trim()),
  );
}
