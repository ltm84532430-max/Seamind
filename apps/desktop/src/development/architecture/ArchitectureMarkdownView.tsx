import { memo, useMemo, useState, type ReactNode } from 'react';
import katex from 'katex';
import 'katex/dist/katex.min.css';
import {
  CheckIcon,
  CopyIcon,
  FileTextIcon,
} from '../../terminal/agent/AgentIcons';
import type { ConstellationNode } from './architecture-api';

export interface ArchitectureMarkdownNodeLookup {
  byPath: Map<string, number>;
  byBasename: Map<string, number>;
  rootNorm: string;
}

export interface ArchitectureMarkdownViewProps {
  content: string;
  root?: string;
  nodes?: readonly ConstellationNode[];
  onLocateNode?: (nodeIdx: number) => void;
  onOpenFile?: (relativePath: string, line?: number) => void;
}

type ListItemNode = {
  text: string;
  ordered: boolean;
  indent: number;
  children: ListItemNode[];
};

type MarkdownBlock =
  | { type: 'heading'; level: number; text: string }
  | { type: 'paragraph'; text: string }
  | { type: 'blockquote'; callout?: string; lines: string[] }
  | { type: 'list'; ordered: boolean; items: ListItemNode[] }
  | { type: 'code'; language: string; code: string }
  | { type: 'math'; formula: string }
  | { type: 'table'; headers: string[]; rows: string[][] }
  | { type: 'hr' };

const CALLOUT_TITLES: Record<string, string> = {
  NOTE: '说明',
  TIP: '建议',
  IMPORTANT: '重点',
  WARNING: '风险警告',
  CAUTION: '高危注意',
};

function normalizePath(raw: string): string {
  return raw
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\/+([a-zA-Z]:\/)/, '$1')
    .replace(/\/+/g, '/');
}

export function buildArchitectureNodeLookup(
  nodes: readonly ConstellationNode[] | undefined,
  root?: string,
): ArchitectureMarkdownNodeLookup {
  const byPath = new Map<string, number>();
  const byBasename = new Map<string, number>();
  const basenamePriority = new Map<string, number>();

  const rootNorm = root
    ? normalizePath(root).replace(/\/$/, '').toLowerCase()
    : '';

  if (nodes) {
    for (let i = 0; i < nodes.length; i += 1) {
      const node = nodes[i];
      const rel = normalizePath(node.path).replace(/^\.\//, '').toLowerCase();
      if (rel) {
        byPath.set(rel, node.idx);
        const withoutLeadingApps = rel.replace(/^apps\/[^/]+\//, '');
        if (withoutLeadingApps !== rel && !byPath.has(withoutLeadingApps)) {
          byPath.set(withoutLeadingApps, node.idx);
        }
      }
      const base = node.name.trim().toLowerCase();
      if (base && base.includes('.')) {
        const score = node.fanIn * 3 + node.lines * 0.01 + node.pagerank * 100;
        const prev = basenamePriority.get(base) ?? -1;
        if (score > prev) {
          basenamePriority.set(base, score);
          byBasename.set(base, node.idx);
        }
      }
    }
  }

  return { byPath, byBasename, rootNorm };
}

export function resolveFileHrefToTarget(
  rawHref: string,
  lookup: ArchitectureMarkdownNodeLookup,
): { nodeIdx: number | null; relativePath: string | null; line?: number } {
  let cleaned = rawHref.trim();
  if (!cleaned) return { nodeIdx: null, relativePath: null };

  if (/^file:\/\//i.test(cleaned)) {
    cleaned = cleaned.replace(/^file:\/\//i, '');
  }
  try {
    cleaned = decodeURIComponent(cleaned);
  } catch {
    // keep raw string if malformed percent-encoding
  }

  let line: number | undefined;
  const hashLineMatch = /#L(\d+)(?:-L?\d+)?$/i.exec(cleaned);
  if (hashLineMatch) {
    line = Number(hashLineMatch[1]);
    cleaned = cleaned.slice(0, hashLineMatch.index);
  } else {
    const colonLineMatch = /:(\d+)(?::\d+)?$/.exec(cleaned);
    if (colonLineMatch && !/^[a-zA-Z]:$/.test(cleaned.slice(0, 2))) {
      line = Number(colonLineMatch[1]);
      cleaned = cleaned.slice(0, colonLineMatch.index);
    }
  }

  const norm = normalizePath(cleaned);
  const lower = norm.toLowerCase();

  let rel = norm;
  if (lookup.rootNorm && lower.startsWith(`${lookup.rootNorm}/`)) {
    rel = norm.slice(lookup.rootNorm.length + 1);
  } else if (lower.startsWith('./')) {
    rel = norm.slice(2);
  }
  const relLower = rel.toLowerCase();

  const exact = lookup.byPath.get(relLower);
  if (exact !== undefined) {
    return { nodeIdx: exact, relativePath: rel, line };
  }

  // Suffix match when the LLM omitted a monorepo prefix (e.g. `src/app/app-storage.ts`)
  if (relLower.includes('/')) {
    const suffix = `/${relLower}`;
    for (const [k, idx] of lookup.byPath.entries()) {
      if (k.endsWith(suffix)) {
        return { nodeIdx: idx, relativePath: k, line };
      }
    }
  }

  const base = relLower.split('/').pop() ?? '';
  if (base) {
    const byBase = lookup.byBasename.get(base);
    if (byBase !== undefined) {
      return { nodeIdx: byBase, relativePath: rel, line };
    }
  }

  const isLocalRelative =
    rel &&
    !/^[a-zA-Z]:\//.test(rel) &&
    !rel.startsWith('/') &&
    !rel.startsWith('http://') &&
    !rel.startsWith('https://');
  return {
    nodeIdx: null,
    relativePath: isLocalRelative ? rel : null,
    line,
  };
}

function renderKatex(formula: string, displayMode: boolean): string {
  try {
    return katex.renderToString(formula.trim(), {
      displayMode,
      throwOnError: false,
      strict: false,
      trust: false,
    });
  } catch {
    return formula;
  }
}

export function splitStreamingMarkdownChunks(markdown: string): string[] {
  const normalized = markdown.replace(/\r\n?/g, '\n');
  if (!normalized.trim()) return [];
  const lines = normalized.split('\n');
  const chunks: string[] = [];
  let buf: string[] = [];
  let inFence = false;
  let inMath = false;

  const flush = () => {
    const chunk = buf.join('\n').trim();
    if (chunk) chunks.push(chunk);
    buf = [];
  };

  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed.startsWith('```')) {
      inFence = !inFence;
      buf.push(line);
      continue;
    }
    if (!inFence && trimmed.startsWith('$$')) {
      if (!(trimmed.endsWith('$$') && trimmed.length > 4)) {
        inMath = !inMath;
      }
      buf.push(line);
      continue;
    }
    if (!inFence && !inMath && /^#{1,4}\s+/.test(trimmed) && buf.length > 0) {
      flush();
      buf.push(line);
      continue;
    }
    if (!inFence && !inMath && trimmed === '' && buf.length >= 10) {
      flush();
      continue;
    }
    buf.push(line);
  }
  flush();
  return chunks;
}

function parseNestedList(
  lines: string[],
  startIdx: number,
): { block: MarkdownBlock; nextIdx: number } {
  const rootItems: ListItemNode[] = [];
  const stack: ListItemNode[] = [];
  let i = startIdx;

  const matchListLine = (line: string) => {
    const ul = /^(\s*)([-*+])\s+(.*)$/.exec(line);
    if (ul) {
      return {
        indent: ul[1].replace(/\t/g, '  ').length,
        ordered: false,
        text: ul[3],
      };
    }
    const ol = /^(\s*)(\d+)[.)]\s+(.*)$/.exec(line);
    if (ol) {
      return {
        indent: ol[1].replace(/\t/g, '  ').length,
        ordered: true,
        text: ol[3],
      };
    }
    return null;
  };

  const first = matchListLine(lines[i]);
  const rootOrdered = first?.ordered ?? false;

  while (i < lines.length) {
    const raw = lines[i];
    const trimmed = raw.trim();
    if (!trimmed) {
      // Allow a single blank line between list items if the next line continues the list
      if (i + 1 < lines.length && matchListLine(lines[i + 1])) {
        i += 1;
        continue;
      }
      break;
    }

    const parsed = matchListLine(raw);
    if (parsed) {
      const node: ListItemNode = {
        text: parsed.text,
        ordered: parsed.ordered,
        indent: parsed.indent,
        children: [],
      };
      while (
        stack.length > 0 &&
        stack[stack.length - 1].indent >= node.indent
      ) {
        stack.pop();
      }
      if (stack.length === 0) {
        rootItems.push(node);
      } else {
        stack[stack.length - 1].children.push(node);
      }
      stack.push(node);
      i += 1;
      continue;
    }

    // Indented continuation line belonging to the current list item
    const leadingSpaces =
      /^(\s+)/.exec(raw)?.[1].replace(/\t/g, '  ').length ?? 0;
    if (
      stack.length > 0 &&
      leadingSpaces > stack[stack.length - 1].indent &&
      !trimmed.startsWith('```') &&
      !trimmed.startsWith('#') &&
      !trimmed.startsWith('>')
    ) {
      stack[stack.length - 1].text += ` ${trimmed}`;
      i += 1;
      continue;
    }
    break;
  }

  return {
    block: { type: 'list', ordered: rootOrdered, items: rootItems },
    nextIdx: i,
  };
}

export function parseArchitectureMarkdown(markdown: string): MarkdownBlock[] {
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n');
  const blocks: MarkdownBlock[] = [];
  let i = 0;

  const isBlockStart = (line: string, nextLine?: string): boolean => {
    const t = line.trim();
    if (!t) return true;
    if (t.startsWith('```') || t.startsWith('$$')) return true;
    if (/^#{1,4}\s+/.test(t)) return true;
    if (t.startsWith('>')) return true;
    if (/^(?:-{3,}|\*{3,}|_{3,})$/.test(t)) return true;
    if (/^\s*(?:[-*+]|\d+[.)])\s+/.test(line)) return true;
    if (
      t.includes('|') &&
      nextLine !== undefined &&
      /^\s*\|?[\s:-]+\|[\s|:-]*$/.test(nextLine.trim())
    ) {
      return true;
    }
    return false;
  };

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    // Fenced code block
    const fenceMatch = /^```([a-zA-Z0-9_+.-]*)\s*$/.exec(trimmed);
    if (fenceMatch) {
      const language = (fenceMatch[1] || 'text').toLowerCase();
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) i += 1;
      blocks.push({ type: 'code', language, code: codeLines.join('\n') });
      continue;
    }

    // Display math block
    if (trimmed.startsWith('$$')) {
      if (trimmed.endsWith('$$') && trimmed.length > 4) {
        blocks.push({ type: 'math', formula: trimmed.slice(2, -2) });
        i += 1;
        continue;
      }
      const mathLines: string[] = [trimmed.slice(2)];
      i += 1;
      while (i < lines.length && !lines[i].trim().endsWith('$$')) {
        mathLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) {
        mathLines.push(lines[i].trim().slice(0, -2));
        i += 1;
      }
      blocks.push({ type: 'math', formula: mathLines.join('\n') });
      continue;
    }

    // Horizontal rule
    if (/^(?:-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      blocks.push({ type: 'hr' });
      i += 1;
      continue;
    }

    // Heading
    const headingMatch = /^(#{1,4})\s+(.+)$/.exec(trimmed);
    if (headingMatch) {
      blocks.push({
        type: 'heading',
        level: headingMatch[1].length,
        text: headingMatch[2],
      });
      i += 1;
      continue;
    }

    // Blockquote / GitHub Callout
    if (trimmed.startsWith('>')) {
      const qLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith('>')) {
        qLines.push(lines[i].trim().replace(/^>\s?/, ''));
        i += 1;
      }
      let callout: string | undefined;
      if (qLines.length > 0) {
        const calloutMatch =
          /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*(.*)$/i.exec(qLines[0]);
        if (calloutMatch) {
          callout = calloutMatch[1].toUpperCase();
          if (calloutMatch[2].trim()) {
            qLines[0] = calloutMatch[2].trim();
          } else {
            qLines.shift();
          }
        }
      }
      blocks.push({ type: 'blockquote', callout, lines: qLines });
      continue;
    }

    // GFM Table
    if (
      trimmed.includes('|') &&
      i + 1 < lines.length &&
      /^\s*\|?[\s:-]+\|[\s|:-]*$/.test(lines[i + 1].trim())
    ) {
      const parseCells = (row: string) =>
        row
          .trim()
          .replace(/^\|/, '')
          .replace(/\|$/, '')
          .split('|')
          .map((c) => c.trim());
      const headers = parseCells(trimmed);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim().includes('|')) {
        rows.push(parseCells(lines[i]));
        i += 1;
      }
      blocks.push({ type: 'table', headers, rows });
      continue;
    }

    // Nested unordered or ordered list
    if (/^\s*(?:[-*+]|\d+[.)])\s+/.test(line)) {
      const { block, nextIdx } = parseNestedList(lines, i);
      blocks.push(block);
      i = nextIdx;
      continue;
    }

    // Paragraph
    const paraLines: string[] = [lines[i]];
    i += 1;
    while (i < lines.length && !isBlockStart(lines[i], lines[i + 1])) {
      paraLines.push(lines[i]);
      i += 1;
    }
    blocks.push({ type: 'paragraph', text: paraLines.join('\n') });
  }

  return blocks;
}

interface InlineContext {
  lookup: ArchitectureMarkdownNodeLookup;
  nodes?: readonly ConstellationNode[];
  onLocateNode?: (nodeIdx: number) => void;
  onOpenFile?: (relativePath: string, line?: number) => void;
}

function renderInlineMarkdown(
  text: string,
  ctx: InlineContext,
  depth = 0,
): ReactNode[] {
  if (!text || depth > 4) return [text];
  const nodes: ReactNode[] = [];
  // Order matters: links, code spans, bold-italic, bold (allows nested single *), strike, italic, inline math
  const tokenRe =
    /(\[[^\]]+\]\([^)\n]+\)|`[^`\n]+`|\*\*\*(?:\*(?!\*\*)|[^*\n])+?\*\*\*|\*\*(?:\*(?!\*)|[^*\n])+?\*\*|~~[^~\n]+?~~|\*[^*\s][^*\n]*?\*|\$[^$\n]+\$)/g;

  let lastIndex = 0;
  let k = 0;

  for (const match of text.matchAll(tokenRe)) {
    const start = match.index ?? 0;
    if (start > lastIndex) {
      nodes.push(text.slice(lastIndex, start));
    }
    const token = match[0];
    k += 1;

    if (token.startsWith('[')) {
      const linkMatch = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(token);
      if (linkMatch) {
        const label = linkMatch[1];
        const href = linkMatch[2].trim();
        if (href.startsWith('https://') || href.startsWith('http://')) {
          nodes.push(
            <a
              key={`a-${depth}-${k}`}
              href={href}
              target="_blank"
              rel="noopener noreferrer"
              className="aconst-md-link"
            >
              {renderInlineMarkdown(label, ctx, depth + 1)}
            </a>,
          );
        } else {
          const target = resolveFileHrefToTarget(href, ctx.lookup);
          const matchedNode =
            target.nodeIdx !== null
              ? ctx.nodes?.find((n) => n.idx === target.nodeIdx)
              : undefined;
          const canLocate =
            target.nodeIdx !== null && Boolean(ctx.onLocateNode);
          const canOpen =
            Boolean(ctx.onOpenFile) &&
            Boolean(matchedNode?.path || target.relativePath);
          if (canLocate || canOpen) {
            const targetPath =
              matchedNode?.path ?? target.relativePath ?? label;
            nodes.push(
              <button
                key={`f-${depth}-${k}`}
                type="button"
                className="aconst-md-filelink"
                title={
                  canLocate && canOpen
                    ? `点击在星系中定位 ${targetPath} · Shift+点击打开源码`
                    : canLocate
                      ? `点击在星系中定位 ${targetPath}`
                      : `点击打开 ${targetPath}`
                }
                onClick={(ev) => {
                  if (ev.shiftKey && canOpen && ctx.onOpenFile) {
                    ctx.onOpenFile(targetPath, target.line);
                  } else if (canLocate && target.nodeIdx !== null) {
                    ctx.onLocateNode?.(target.nodeIdx);
                  } else if (canOpen && ctx.onOpenFile) {
                    ctx.onOpenFile(targetPath, target.line);
                  }
                }}
              >
                <FileTextIcon size={11} />
                <span>{label}</span>
                {target.line ? (
                  <em className="aconst-md-fileline">:{target.line}</em>
                ) : null}
              </button>,
            );
          } else {
            nodes.push(
              <code key={`fl-${depth}-${k}`} className="aconst-md-code">
                {label}
              </code>,
            );
          }
        }
      } else {
        nodes.push(token);
      }
    } else if (token.startsWith('`') && token.endsWith('`')) {
      const inner = token.slice(1, -1);
      // Turn backticked repo file paths/filenames into one-click Constellation locators
      const looksLikeFile =
        /[./]/.test(inner) &&
        !/\s/.test(inner) &&
        inner.length >= 3 &&
        inner.length <= 160;
      const target = looksLikeFile
        ? resolveFileHrefToTarget(inner, ctx.lookup)
        : null;
      if (target && target.nodeIdx !== null && ctx.onLocateNode) {
        const matchedNode = ctx.nodes?.find((n) => n.idx === target.nodeIdx);
        nodes.push(
          <button
            key={`cf-${depth}-${k}`}
            type="button"
            className="aconst-md-filelink is-code"
            title={`点击在星系中定位 ${matchedNode?.path ?? inner}`}
            onClick={(ev) => {
              if (ev.shiftKey && ctx.onOpenFile && matchedNode?.path) {
                ctx.onOpenFile(matchedNode.path, target.line);
              } else {
                ctx.onLocateNode?.(target.nodeIdx!);
              }
            }}
          >
            {inner}
          </button>,
        );
      } else {
        nodes.push(
          <code key={`c-${depth}-${k}`} className="aconst-md-code">
            {inner}
          </code>,
        );
      }
    } else if (token.startsWith('***') && token.endsWith('***')) {
      nodes.push(
        <strong key={`bi-${depth}-${k}`}>
          <em>{renderInlineMarkdown(token.slice(3, -3), ctx, depth + 1)}</em>
        </strong>,
      );
    } else if (token.startsWith('**') && token.endsWith('**')) {
      nodes.push(
        <strong key={`b-${depth}-${k}`}>
          {renderInlineMarkdown(token.slice(2, -2), ctx, depth + 1)}
        </strong>,
      );
    } else if (token.startsWith('~~') && token.endsWith('~~')) {
      nodes.push(
        <del key={`s-${depth}-${k}`}>
          {renderInlineMarkdown(token.slice(2, -2), ctx, depth + 1)}
        </del>,
      );
    } else if (token.startsWith('*') && token.endsWith('*')) {
      nodes.push(
        <em key={`i-${depth}-${k}`}>
          {renderInlineMarkdown(token.slice(1, -1), ctx, depth + 1)}
        </em>,
      );
    } else if (token.startsWith('$') && token.endsWith('$')) {
      const html = renderKatex(token.slice(1, -1), false);
      nodes.push(
        <span
          key={`m-${depth}-${k}`}
          className="aconst-md-inline-math"
          dangerouslySetInnerHTML={{ __html: html }}
        />,
      );
    }

    lastIndex = start + token.length;
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }
  return nodes;
}

function renderListItems(items: ListItemNode[], ctx: InlineContext): ReactNode {
  return items.map((item, idx) => {
    const SubTag = item.children[0]?.ordered ? 'ol' : 'ul';
    return (
      <li key={idx} className="aconst-md-li">
        <div className="aconst-md-li-text">
          {renderInlineMarkdown(item.text, ctx)}
        </div>
        {item.children.length > 0 && (
          <SubTag
            className={
              item.children[0]?.ordered
                ? 'aconst-md-ol is-nested'
                : 'aconst-md-ul is-nested'
            }
          >
            {renderListItems(item.children, ctx)}
          </SubTag>
        )}
      </li>
    );
  });
}

const CodeFenceBlock = memo(function CodeFenceBlock({
  language,
  code,
}: {
  language: string;
  code: string;
}) {
  const [copied, setCopied] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const lineCount = useMemo(
    () => (code ? code.replace(/\r\n?/g, '\n').split('\n').length : 0),
    [code],
  );

  return (
    <div className="aconst-md-codeblock">
      <div className="aconst-md-codehead">
        <span className="aconst-md-codelang">{language || 'text'}</span>
        <div className="aconst-md-codeacts">
          {lineCount > 24 && (
            <button
              type="button"
              className="aconst-md-codebtn"
              onClick={() => setCollapsed((v) => !v)}
            >
              {collapsed ? `展开 (${lineCount}行)` : '折叠'}
            </button>
          )}
          <button
            type="button"
            className="aconst-md-codebtn"
            onClick={() => {
              void navigator.clipboard?.writeText(code).then(() => {
                setCopied(true);
                window.setTimeout(() => setCopied(false), 1400);
              });
            }}
          >
            {copied ? <CheckIcon size={11} /> : <CopyIcon size={11} />}
            <span>{copied ? '已复制' : '复制'}</span>
          </button>
        </div>
      </div>
      {!collapsed && (
        <pre className="aconst-md-pre">
          <code>{code}</code>
        </pre>
      )}
    </div>
  );
});

const MarkdownChunk = memo(function MarkdownChunk({
  chunk,
  ctx,
}: {
  chunk: string;
  ctx: InlineContext;
}) {
  const blocks = useMemo(() => parseArchitectureMarkdown(chunk), [chunk]);

  return (
    <>
      {blocks.map((block, idx) => {
        if (block.type === 'hr') {
          return <hr key={idx} className="aconst-md-hr" />;
        }
        if (block.type === 'heading') {
          const Tag =
            block.level === 1
              ? 'h2'
              : block.level === 2
                ? 'h3'
                : block.level === 3
                  ? 'h4'
                  : 'h5';
          return (
            <Tag key={idx} className={`aconst-md-h is-l${block.level}`}>
              {renderInlineMarkdown(block.text, ctx)}
            </Tag>
          );
        }
        if (block.type === 'blockquote') {
          const calloutKind = block.callout?.toLowerCase();
          return (
            <blockquote
              key={idx}
              className={`aconst-md-quote${calloutKind ? ` is-callout is-${calloutKind}` : ''}`}
            >
              {block.callout && (
                <div className="aconst-md-callout-title">
                  {CALLOUT_TITLES[block.callout] ?? block.callout}
                </div>
              )}
              {block.lines.map((l, li) => (
                <div key={li}>{renderInlineMarkdown(l, ctx)}</div>
              ))}
            </blockquote>
          );
        }
        if (block.type === 'math') {
          const html = renderKatex(block.formula, true);
          return (
            <div
              key={idx}
              className="aconst-md-math"
              dangerouslySetInnerHTML={{ __html: html }}
            />
          );
        }
        if (block.type === 'list') {
          const ListTag = block.ordered ? 'ol' : 'ul';
          return (
            <ListTag
              key={idx}
              className={block.ordered ? 'aconst-md-ol' : 'aconst-md-ul'}
            >
              {renderListItems(block.items, ctx)}
            </ListTag>
          );
        }
        if (block.type === 'table') {
          return (
            <div key={idx} className="aconst-md-table-wrap">
              <table className="aconst-md-table">
                <thead>
                  <tr>
                    {block.headers.map((h, hi) => (
                      <th key={hi}>{renderInlineMarkdown(h, ctx)}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {block.rows.map((row, ri) => (
                    <tr key={ri}>
                      {row.map((cell, ci) => (
                        <td key={ci}>{renderInlineMarkdown(cell, ctx)}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          );
        }
        if (block.type === 'code') {
          return (
            <CodeFenceBlock
              key={idx}
              language={block.language}
              code={block.code}
            />
          );
        }
        return (
          <p key={idx} className="aconst-md-p">
            {block.text.split('\n').map((line, li, arr) => (
              <span key={li}>
                {renderInlineMarkdown(line, ctx)}
                {li < arr.length - 1 && <br />}
              </span>
            ))}
          </p>
        );
      })}
    </>
  );
});

export const ArchitectureMarkdownView = memo(function ArchitectureMarkdownView({
  content,
  root,
  nodes,
  onLocateNode,
  onOpenFile,
}: ArchitectureMarkdownViewProps) {
  const lookup = useMemo(
    () => buildArchitectureNodeLookup(nodes, root),
    [nodes, root],
  );
  const ctx = useMemo<InlineContext>(
    () => ({ lookup, nodes, onLocateNode, onOpenFile }),
    [lookup, nodes, onLocateNode, onOpenFile],
  );
  const chunks = useMemo(
    () => splitStreamingMarkdownChunks(content),
    [content],
  );

  return (
    <div className="aconst-md">
      {chunks.map((chunk, idx) => (
        <MarkdownChunk key={idx} chunk={chunk} ctx={ctx} />
      ))}
    </div>
  );
});
