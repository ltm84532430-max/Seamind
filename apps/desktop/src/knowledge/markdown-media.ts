import { Transformer } from 'markmap-lib';
import { mediaIdFromSource } from './knowledge-paste';

export interface MarkdownMediaReference {
  mediaId: string;
  location: string;
}

const parser = new Transformer([]).md;
parser.set({ html: false });

export function collectMarkdownMediaReferences(
  markdown: string,
): MarkdownMediaReference[] {
  if (!/seamind-media:/i.test(markdown)) return [];

  let section = '';
  const references: MarkdownMediaReference[] = [];
  const tokens = parser.parse(markdown, {});
  for (const [index, token] of tokens.entries()) {
    if (token.type !== 'inline') continue;
    if (tokens[index - 1]?.type === 'heading_open') {
      section = token.content.trim().slice(0, 100);
    }
    for (const child of token.children ?? []) {
      if (child.type !== 'image') continue;
      const mediaId = mediaIdFromSource(child.attrGet('src') ?? '');
      if (!mediaId) continue;
      const label = child.content.trim().slice(0, 80) || '图片';
      const line = (token.map?.[0] ?? 0) + 1;
      references.push({
        mediaId,
        location: `${section ? `「${section}」` : ''}第 ${line} 行「${label}」`,
      });
    }
  }
  return references;
}
