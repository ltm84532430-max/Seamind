import { Transformer } from 'markmap-lib';
import { isScalar, isSeq, parseDocument } from 'yaml';
import {
  editorFileId,
  editorLinkPrefix,
  type EditorFileLink,
} from './editor-file-link';

export type GraphLinkType = 'wikilink' | 'markdown' | 'embed';

export interface ParsedGraphLink {
  type: GraphLinkType;
  syntax: 'wiki' | 'markdown';
  raw: string;
  target: string;
  displayText?: string;
  line: number;
  context: string;
  surroundingContext?: string;
}

interface WikiInlineState {
  src: string;
  pos: number;
  posMax: number;
  push(
    type: string,
    tag: string,
    nesting: number,
  ): {
    content: string;
    markup: string;
    meta: unknown;
  };
}

interface WikiTokenMeta {
  offset: number;
  target: string;
  displayText?: string;
  embed: boolean;
}

interface CommentBlockState {
  src: string;
  bMarks: number[];
  eMarks: number[];
  tShift: number[];
  line: number;
}

const wikiPattern = /^(!?)\[\[([^\]|\r\n]+)(?:\|([^\]\r\n]+))?\]\]/;

function readInlineComment(state: WikiInlineState, silent: boolean): boolean {
  if (!state.src.startsWith('%%', state.pos)) return false;
  const end = state.src.indexOf('%%', state.pos + 2);
  if (end < 0 || end + 2 > state.posMax) return false;
  if (!silent)
    state.push('knowledge_comment', '', 0).content = state.src.slice(
      state.pos,
      end + 2,
    );
  state.pos = end + 2;
  return true;
}

function readBlockComment(
  state: CommentBlockState,
  start: number,
  end: number,
  silent: boolean,
): boolean {
  const lineText = (line: number) =>
    state.src
      .slice(state.bMarks[line] + state.tShift[line], state.eMarks[line])
      .trimEnd();
  if (lineText(start) !== '%%') return false;
  for (let line = start + 1; line < end; line += 1) {
    if (lineText(line) !== '%%') continue;
    if (!silent) state.line = line + 1;
    return true;
  }
  return false;
}

function readWikiLink(state: WikiInlineState, silent: boolean): boolean {
  const first = state.src[state.pos];
  if (first !== '[' && first !== '!') return false;
  const match = wikiPattern.exec(state.src.slice(state.pos, state.posMax));
  if (!match || !match[2].trim()) return false;
  if (!silent) {
    const token = state.push('knowledge_wikilink', '', 0);
    token.content = match[0];
    token.meta = {
      offset: state.pos,
      target: match[2].trim(),
      displayText: match[3]?.trim(),
      embed: match[1] === '!',
    } satisfies WikiTokenMeta;
  }
  state.pos += match[0].length;
  return true;
}

let graphParser: Transformer['md'] | undefined;

function parser() {
  if (!graphParser) {
    const md = new Transformer([]).md;
    // HTML tokens are parsed to recognize comments, but the index never renders HTML.
    md.set({ html: true });
    md.block.ruler.before(
      'paragraph',
      'knowledge_graph_comment',
      readBlockComment,
      { alt: ['paragraph'] },
    );
    md.inline.ruler.before(
      'link',
      'knowledge_graph_comment',
      readInlineComment,
    );
    md.inline.ruler.before('link', 'knowledge_graph_wikilink', readWikiLink);
    graphParser = md;
  }
  return graphParser;
}

function listOfStrings(value: unknown): string[] {
  const values = Array.isArray(value) ? value : [value];
  return [
    ...new Set(
      values
        .filter((item): item is string => typeof item === 'string')
        .map((item) => item.trim())
        .filter(Boolean),
    ),
  ];
}

export function parseGraphDocument(markdown: string) {
  const lines = markdown.replace(/^\uFEFF/, '').split(/\r\n?|\n/);
  const lastYamlLine =
    lines[0]?.trim() === '---'
      ? lines.findIndex(
          (line, index) => index > 0 && /^(---|\.\.\.)$/.test(line.trim()),
        )
      : -1;
  const firstLine = lastYamlLine + 1;
  const yaml = parseDocument(lines.slice(1, firstLine - 1).join('\n'));
  const metadataValue = (field: string) => {
    const value = yaml.get(field, true);
    if (isSeq(value))
      return value.items.filter(isScalar).map((item) => item.value);
    return isScalar(value) ? value.value : undefined;
  };
  const links: ParsedGraphLink[] = [];
  const editorFiles = new Map<string, EditorFileLink>();
  const inlineTags = new Set<string>();
  const inlineTagRe =
    /(?:^|[\s(（[【,;，；])#([\w\u4e00-\u9fa5][\w\u4e00-\u9fa5\-_/]{0,38})/g;
  const surrounding = (lineIndex: number) => {
    const startIdx = Math.max(firstLine, lineIndex - 1);
    const endIdx = Math.min(lines.length - 1, lineIndex + 1);
    return lines
      .slice(startIdx, endIdx + 1)
      .map((item) => item.trim())
      .filter(Boolean)
      .join('\n');
  };
  const body = lines.slice(firstLine).join('\n');

  for (const block of parser().parse(body, {})) {
    if (block.type !== 'inline' || !block.map || !block.children) continue;
    const start = firstLine + block.map[0];
    let line = start;
    for (const [index, token] of block.children.entries()) {
      if (token.type === 'knowledge_wikilink') {
        const meta = token.meta as WikiTokenMeta;
        line =
          start + block.content.slice(0, meta.offset).split('\n').length - 1;
        links.push({
          type: meta.embed ? 'embed' : 'wikilink',
          syntax: 'wiki',
          raw: token.content,
          target: meta.target,
          displayText: meta.displayText,
          line,
          context: lines[line]?.trim() ?? '',
          surroundingContext: surrounding(line),
        });
      } else if (token.type === 'link_open' || token.type === 'image') {
        const target = token.attrGet(token.type === 'image' ? 'src' : 'href');
        if (!target || /^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(target)) continue;
        // Editor resources have their own reverse lookup. Never resolve them as
        // vault paths, headings, attachments or missing graph nodes.
        if (target.startsWith(editorLinkPrefix)) {
          const fileId = editorFileId(target);
          if (
            token.type === 'link_open' &&
            fileId &&
            !editorFiles.has(fileId)
          ) {
            let label = '';
            for (let n = index + 1; n < block.children.length; n++) {
              const part = block.children[n];
              if (part.type === 'link_close') break;
              label += part.content;
            }
            editorFiles.set(fileId, {
              fileId,
              label: label.trim() || '代码文件',
            });
          }
          continue;
        }
        const text =
          token.type === 'image'
            ? token.content
            : block.children
                .slice(index + 1)
                .find((child) => child.type === 'text')?.content;
        links.push({
          type: token.type === 'image' ? 'embed' : 'markdown',
          syntax: 'markdown',
          raw: lines[line]?.trim() || target,
          target,
          displayText: text,
          line,
          context: lines[line]?.trim() ?? '',
          surroundingContext: surrounding(line),
        });
      } else if (token.type === 'text') {
        inlineTagRe.lastIndex = 0;
        let tagMatch = inlineTagRe.exec(token.content);
        while (tagMatch) {
          const tagValue = tagMatch[1]?.trim();
          if (tagValue && !/^\d+$/.test(tagValue)) {
            inlineTags.add(tagValue);
          }
          tagMatch = inlineTagRe.exec(token.content);
        }
      } else if (token.type === 'softbreak' || token.type === 'hardbreak') {
        line += 1;
      } else if (
        token.type === 'html_inline' ||
        token.type === 'knowledge_comment'
      ) {
        line += token.content.split('\n').length - 1;
      }
    }
  }
  const yamlTags = listOfStrings(metadataValue('tags')).map((tag) =>
    tag.replace(/^#+/, ''),
  );
  return {
    aliases: listOfStrings(metadataValue('aliases') ?? metadataValue('alias')),
    tags: [...new Set([...yamlTags, ...inlineTags])].filter(Boolean),
    ...(editorFiles.size ? { editorFiles: [...editorFiles.values()] } : {}),
    links,
  };
}

export type ParsedGraphDocument = ReturnType<typeof parseGraphDocument>;
