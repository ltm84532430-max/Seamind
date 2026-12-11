import markdownItKatex from '@vscode/markdown-it-katex';
import katex from 'katex';
import { Transformer } from 'markmap-lib';

let parser: Transformer['md'] | undefined;

type OutlineTitlePart = { text: string } | { mathHtml: string };

export function renderOutlineMath(
  inlineSource: string | undefined,
): OutlineTitlePart[] | undefined {
  if (!inlineSource?.includes('$')) return undefined;
  parser ??= new Transformer([]).md.use(markdownItKatex, { katex });
  const parts: OutlineTitlePart[] = [];
  for (const token of parser.parseInline(inlineSource, {})[0]?.children ?? []) {
    switch (token.type) {
      case 'math_inline':
      case 'math_inline_block': {
        const tex = token.content.replace(/^`([^`]+)`$/, '$1');
        try {
          parts.push({ mathHtml: katex.renderToString(tex, { trust: false }) });
        } catch {
          parts.push({ text: token.markup + token.content + token.markup });
        }
        break;
      }
      case 'text':
      case 'code_inline':
      case 'image':
        parts.push({ text: token.content });
        break;
      case 'softbreak':
      case 'hardbreak':
        parts.push({ text: ' ' });
        break;
    }
  }
  return parts;
}
