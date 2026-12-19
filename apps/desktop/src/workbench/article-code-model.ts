import {
  parseMarkdownFootnotes,
  type MarkdownFootnote,
} from './markdown-footnotes';

export interface CodeNote extends Pick<MarkdownFootnote, 'id' | 'plainText'> {
  line: number;
}

// Share a single footnote pass across all the fences in a document.
export function indexCodeFootnotes(source: string) {
  const index = new Map<string, CodeNote[]>();
  if (!/\[\^code-/i.test(source)) return index;
  for (const { id, plainText } of parseMarkdownFootnotes(source).footnotes) {
    const match = /^code-([a-z0-9-]{1,40})-l([1-9]\d*)-\d+$/i.exec(id);
    if (!match) continue;
    const key = match[1].toLowerCase();
    const notes = index.get(key) ?? [];
    notes.push({ id, plainText, line: Number(match[2]) });
    index.set(key, notes);
  }
  return index;
}

export function continuationIndent(line: string): number {
  let columns = 0;
  for (const ch of line) {
    if (ch === '\t') columns += 4 - (columns % 4);
    else if (ch === ' ') columns++;
    else break;
    if (columns >= 14) return 16;
  }
  return columns + 2;
}
