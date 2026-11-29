import type { BrowserClipPayload, BrowserClippedTable } from './browser-types';

function escapeMdTableCell(text: string): string {
  return text
    .replace(/\|/g, '\\|')
    .replace(/\r?\n+/g, ' ')
    .trim();
}

function escapeYamlScalar(value: string): string {
  return value.replace(/"/g, '\\"').replace(/\r?\n/g, ' ').trim();
}

export function tableToMarkdown(table: BrowserClippedTable): string {
  const colCount = Math.max(
    table.headers.length,
    ...table.rows.map((r) => r.length),
    1,
  );
  const headers = Array.from({ length: colCount }, (_, idx) =>
    escapeMdTableCell(table.headers[idx] || `列 ${idx + 1}`),
  );
  const lines: string[] = [];
  if (table.caption) {
    lines.push(`**${table.caption}**`, '');
  }
  lines.push(`| ${headers.join(' | ')} |`);
  lines.push(`| ${headers.map(() => '---').join(' | ')} |`);
  for (const row of table.rows) {
    const cells = Array.from({ length: colCount }, (_, idx) =>
      escapeMdTableCell(row[idx] ?? ''),
    );
    lines.push(`| ${cells.join(' | ')} |`);
  }
  return lines.join('\n');
}

export function tableToCsv(table: BrowserClippedTable): string {
  const escapeCsv = (val: string) => {
    const s = val.replace(/\r?\n/g, ' ').trim();
    return /[",]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines: string[] = [];
  if (table.headers.length > 0) {
    lines.push(table.headers.map(escapeCsv).join(','));
  }
  for (const row of table.rows) {
    lines.push(row.map(escapeCsv).join(','));
  }
  return lines.join('\n');
}

export function tableToPythonDataFrameCode(
  table: BrowserClippedTable,
  sourceUrl?: string,
): string {
  const cols =
    table.headers.length > 0
      ? table.headers
      : Array.from(
          { length: Math.max(...table.rows.map((r) => r.length), 1) },
          (_, i) => `col_${i + 1}`,
        );
  const dataJson = JSON.stringify(table.rows.slice(0, 120), null, 2);
  const colsJson = JSON.stringify(cols);
  const headerComment = sourceUrl
    ? `# 从网页表格自动抓取：${sourceUrl}\n`
    : '# 从内置浏览器网页表格自动抓取\n';
  return `${headerComment}import pandas as pd\n\ncolumns = ${colsJson}\nrows = ${dataJson}\ndf = pd.DataFrame(rows, columns=columns[:len(rows[0])] if rows else columns)\ndf\n`;
}

function resolveRelativeUrl(raw: string, baseUrl: string): string {
  const trimmed = raw.trim();
  if (!trimmed || /^javascript:/i.test(trimmed)) return '';
  try {
    return new URL(trimmed, baseUrl).href;
  } catch {
    return trimmed;
  }
}

function renderNodeToMarkdown(
  node: Node,
  baseUrl: string,
  listDepth = 0,
): string {
  if (node.nodeType === Node.TEXT_NODE) {
    return (node.textContent ?? '').replace(/[ \t\r\n]+/g, ' ');
  }
  if (node.nodeType !== Node.ELEMENT_NODE) return '';

  const el = node as Element;
  const tag = el.tagName.toLowerCase();

  if (
    tag === 'script' ||
    tag === 'style' ||
    tag === 'noscript' ||
    tag === 'svg' ||
    tag === 'button' ||
    tag === 'input' ||
    tag === 'textarea' ||
    tag === 'select'
  ) {
    return '';
  }

  // Preserved KaTeX / MathJax TeX marker from clipper script
  const tex = el.getAttribute('data-sm-tex');
  if (tex) {
    const isBlock = el.getAttribute('data-sm-display') === 'block';
    return isBlock ? `\n\n$$\n${tex.trim()}\n$$\n\n` : `$${tex.trim()}$`;
  }

  const renderChildren = (nextDepth = listDepth) =>
    Array.from(el.childNodes)
      .map((child) => renderNodeToMarkdown(child, baseUrl, nextDepth))
      .join('');

  switch (tag) {
    case 'h1':
    case 'h2':
    case 'h3':
    case 'h4':
    case 'h5':
    case 'h6': {
      const level = Number(tag.slice(1));
      const text = renderChildren().trim().replace(/\n+/g, ' ');
      if (!text) return '';
      return `\n\n${'#'.repeat(level)} ${text}\n\n`;
    }
    case 'p': {
      const text = renderChildren().trim();
      return text ? `\n\n${text}\n\n` : '';
    }
    case 'br':
      return '  \n';
    case 'hr':
      return '\n\n---\n\n';
    case 'strong':
    case 'b': {
      const text = renderChildren().trim();
      return text ? `**${text}**` : '';
    }
    case 'em':
    case 'i': {
      const text = renderChildren().trim();
      return text ? `*${text}*` : '';
    }
    case 'del':
    case 's': {
      const text = renderChildren().trim();
      return text ? `~~${text}~~` : '';
    }
    case 'code': {
      if (el.parentElement?.tagName.toLowerCase() === 'pre') {
        return el.textContent ?? '';
      }
      const raw = (el.textContent ?? '').replace(/\r?\n/g, ' ').trim();
      if (!raw) return '';
      return raw.includes('`') ? `\`\` ${raw} \`\`` : `\`${raw}\``;
    }
    case 'pre': {
      const codeEl = el.querySelector('code') ?? el;
      const lang = el.getAttribute('data-sm-lang') ?? '';
      const rawCode = (codeEl.textContent ?? '')
        .replace(/\r\n/g, '\n')
        .replace(/^\n+|\n+$/g, '');
      if (!rawCode) return '';
      return `\n\n\`\`\`${lang}\n${rawCode}\n\`\`\`\n\n`;
    }
    case 'blockquote': {
      const inner = renderChildren().trim();
      if (!inner) return '';
      const quoted = inner
        .split('\n')
        .map((line) => `> ${line}`)
        .join('\n');
      return `\n\n${quoted}\n\n`;
    }
    case 'a': {
      const href = resolveRelativeUrl(el.getAttribute('href') ?? '', baseUrl);
      const text = renderChildren().trim().replace(/\n+/g, ' ');
      if (!href) return text;
      if (!text) return `[${href}](${href})`;
      return `[${text}](${href})`;
    }
    case 'img': {
      const src = resolveRelativeUrl(
        el.getAttribute('src') ??
          el.getAttribute('data-src') ??
          el.getAttribute('data-original') ??
          '',
        baseUrl,
      );
      if (!src || src.startsWith('data:image/gif')) return '';
      const alt = (el.getAttribute('alt') ?? el.getAttribute('title') ?? '图片')
        .replace(/[\r\n[\]]+/g, ' ')
        .trim();
      return `\n\n![${alt || '图片'}](${src})\n\n`;
    }
    case 'ul':
    case 'ol': {
      const items = Array.from(el.children).filter(
        (child) => child.tagName.toLowerCase() === 'li',
      );
      if (items.length === 0) return renderChildren();
      const indent = '  '.repeat(listDepth);
      const rendered = items
        .map((li, idx) => {
          const prefix = tag === 'ol' ? `${idx + 1}. ` : '- ';
          const content = Array.from(li.childNodes)
            .map((child) => renderNodeToMarkdown(child, baseUrl, listDepth + 1))
            .join('')
            .trim()
            .replace(/\n{2,}/g, `\n${indent}  `);
          return content ? `${indent}${prefix}${content}` : '';
        })
        .filter(Boolean)
        .join('\n');
      return rendered ? `\n\n${rendered}\n\n` : '';
    }
    case 'table': {
      const rows = Array.from(el.querySelectorAll('tr'))
        .map((tr) =>
          Array.from(tr.querySelectorAll('th, td')).map((cell) =>
            renderNodeToMarkdown(cell, baseUrl, listDepth)
              .replace(/\n+/g, ' ')
              .trim(),
          ),
        )
        .filter((r) => r.length > 0 && r.some((c) => c.length > 0));
      if (rows.length === 0) return '';
      const hasTh = el.querySelector('thead th, tr:first-child th') !== null;
      const headers = hasTh
        ? rows[0]
        : rows[0].map((_, idx) => `列 ${idx + 1}`);
      const bodyRows = hasTh ? rows.slice(1) : rows;
      return `\n\n${tableToMarkdown({
        index: 1,
        caption: '',
        headers,
        rows: bodyRows,
      })}\n\n`;
    }
    case 'figure':
    case 'section':
    case 'article':
    case 'div':
    case 'main': {
      const inner = renderChildren();
      return inner.trim() ? `\n${inner}\n` : '';
    }
    default:
      return renderChildren();
  }
}

/**
 * Converts cleaned HTML into readable Markdown while preserving external image links,
 * tables, fenced code blocks, and KaTeX/MathJax TeX formulas.
 */
export function htmlToCleanMarkdown(html: string, baseUrl: string): string {
  const trimmed = html.trim();
  if (!trimmed) return '';

  if (typeof DOMParser !== 'undefined') {
    const doc = new DOMParser().parseFromString(trimmed, 'text/html');
    const body = doc.body;
    const raw = renderNodeToMarkdown(body, baseUrl, 0);
    return raw
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  // Fallback for pure Node/test environments without DOMParser
  return trimmed
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(
      /<span[^>]*data-sm-tex=["']([^"']+)["'][^>]*>[\s\S]*?<\/span>/gi,
      (full, tex: string) => {
        const isBlock = /data-sm-display=["']block["']/i.test(full);
        return isBlock ? `\n\n$$\n${tex.trim()}\n$$\n\n` : `$${tex.trim()}$`;
      },
    )
    .replace(
      /<pre([^>]*)>\s*(?:<code[^>]*>)?([\s\S]*?)(?:<\/code>)?\s*<\/pre>/gi,
      (_, attrs: string, code: string) => {
        const langMatch = /data-sm-lang=["']([^"']+)["']/i.exec(attrs);
        const lang = langMatch ? langMatch[1] : '';
        const cleaned = code
          .replace(/<[^>]+>/g, '')
          .replace(/&lt;/gi, '<')
          .replace(/&gt;/gi, '>')
          .replace(/&amp;/gi, '&')
          .replace(/&quot;/gi, '"')
          .trim();
        return cleaned ? `\n\n\`\`\`${lang}\n${cleaned}\n\`\`\`\n\n` : '';
      },
    )
    .replace(
      /<h([1-6])[^>]*>([\s\S]*?)<\/h\1>/gi,
      (_, lvl: string, t: string) =>
        `\n\n${'#'.repeat(Number(lvl))} ${t.replace(/<[^>]+>/g, '').trim()}\n\n`,
    )
    .replace(/<img([^>]+)>/gi, (_, attrs: string) => {
      const srcMatch = /(?:src|data-src)=["']([^"']+)["']/i.exec(attrs);
      if (!srcMatch) return '';
      const altMatch = /alt=["']([^"']*)["']/i.exec(attrs);
      const alt = (altMatch?.[1] || '图片').trim();
      return `\n\n![${alt}](${resolveRelativeUrl(srcMatch[1], baseUrl)})\n\n`;
    })
    .replace(
      /<a[^>]+href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi,
      (_, href: string, t: string) =>
        `[${t.replace(/<[^>]+>/g, '').trim() || href}](${resolveRelativeUrl(href, baseUrl)})`,
    )
    .replace(/<\/(?:p|div|li|tr|blockquote)>/gi, '\n\n')
    .replace(/<br\s*\/?>/gi, '  \n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export interface FormatClipOptions {
  includeFrontmatter?: boolean;
  quoteSelection?: boolean;
}

export function formatClipPayloadToMarkdown(
  payload: BrowserClipPayload,
  options: FormatClipOptions = {},
): string {
  const { includeFrontmatter = true, quoteSelection = true } = options;
  const title = payload.title.trim() || '网页剪藏';
  const nowIso = new Date().toISOString().slice(0, 19).replace('T', ' ');
  const parts: string[] = [];

  if (includeFrontmatter) {
    parts.push(
      [
        '---',
        `title: "${escapeYamlScalar(title)}"`,
        `source: "${escapeYamlScalar(payload.url)}"`,
        payload.author ? `author: "${escapeYamlScalar(payload.author)}"` : '',
        payload.siteName ? `site: "${escapeYamlScalar(payload.siteName)}"` : '',
        `clipped_at: "${nowIso}"`,
        'tags: [网页剪藏]',
        '---',
      ]
        .filter(Boolean)
        .join('\n'),
    );
  }

  if (payload.mode === 'selection') {
    const body =
      htmlToCleanMarkdown(payload.contentHtml, payload.url) ||
      payload.plainText.trim();
    if (!body) return '';
    const formatted = quoteSelection
      ? body
          .split('\n')
          .map((line) => (line.trim() ? `> ${line}` : '>'))
          .join('\n')
      : body;
    parts.push(
      `### 摘录自 [${title}](${payload.url})\n\n${formatted}\n\n*摘录时间：${nowIso}*`,
    );
    return parts.join('\n\n').trim();
  }

  if (payload.mode === 'tables') {
    parts.push(
      `# ${title} — 网页表格抓取\n\n> 来源：[${payload.url}](${payload.url})`,
    );
    if (payload.tables.length === 0) {
      parts.push('当前网页未检测到可提取的 HTML 数据表格。');
    } else {
      for (const tbl of payload.tables) {
        parts.push(
          `## 表格 ${tbl.index}${tbl.caption ? ` · ${tbl.caption}` : ''}\n\n${tableToMarkdown(tbl)}`,
        );
      }
    }
    return parts.join('\n\n').trim();
  }

  if (payload.mode === 'code') {
    parts.push(
      `# ${title} — 网页代码片段\n\n> 来源：[${payload.url}](${payload.url})`,
    );
    if (payload.codeBlocks.length === 0) {
      parts.push('当前网页未检测到代码块。');
    } else {
      for (const block of payload.codeBlocks) {
        parts.push(
          `## 代码片段 ${block.index}${block.language ? ` (${block.language})` : ''}\n\n\`\`\`${block.language}\n${block.code}\n\`\`\``,
        );
      }
    }
    return parts.join('\n\n').trim();
  }

  if (payload.mode === 'links') {
    parts.push(
      `# ${title} — 链接与图片索引\n\n> 来源：[${payload.url}](${payload.url})`,
    );
    const scholarly = payload.links.filter((l) => l.isScholarly);
    if (scholarly.length > 0) {
      parts.push(
        `## 学术/文献链接 (${scholarly.length})\n\n` +
          scholarly.map((l) => `- [${l.text}](${l.href})`).join('\n'),
      );
    }
    if (payload.links.length > 0) {
      parts.push(
        `## 页面链接 (${payload.links.length})\n\n` +
          payload.links.map((l) => `- [${l.text}](${l.href})`).join('\n'),
      );
    }
    if (payload.images.length > 0) {
      parts.push(
        `## 页面图片外链 (${payload.images.length})\n\n` +
          payload.images
            .map((img) => `![${img.alt || '网页图片'}](${img.src})`)
            .join('\n\n'),
      );
    }
    return parts.join('\n\n').trim();
  }

  // Default: 'article' or 'picker'
  const converted =
    htmlToCleanMarkdown(payload.contentHtml, payload.url) ||
    payload.plainText.trim();
  const headingPrefix = converted.startsWith('# ') ? '' : `# ${title}\n\n`;
  const sourceNote = `> 原文链接：[${payload.url}](${payload.url})${payload.author ? ` · 作者：${payload.author}` : ''}`;
  parts.push(`${headingPrefix}${sourceNote}\n\n${converted}`);
  return parts.join('\n\n').trim();
}
