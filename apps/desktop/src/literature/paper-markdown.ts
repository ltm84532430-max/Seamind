import { sanitizeMineruTableHtml } from './paper-mineru-utils';

type RenderToken = { content: string; map?: [number, number] };
type InlineState = {
  src: string;
  pos: number;
  push: (type: string, tag: string, nesting: number) => RenderToken;
};
type BlockState = {
  src: string;
  line: number;
  bMarks: number[];
  eMarks: number[];
  tShift: number[];
  sCount: number[];
  blkIndent: number;
  push: InlineState['push'];
};
type RenderRule = (tokens: RenderToken[], index: number) => string;
type PaperMarkdownParser = {
  inline: {
    ruler: {
      before(
        name: string,
        rule: string,
        handler: (state: InlineState, silent: boolean) => boolean,
      ): void;
    };
  };
  block: {
    ruler: {
      before(
        name: string,
        rule: string,
        handler: (
          state: BlockState,
          start: number,
          end: number,
          silent: boolean,
        ) => boolean,
        options: { alt: string[] },
      ): void;
    };
  };
  renderer: { rules: Record<string, RenderRule | undefined> };
};

const inlineTag = /^<\/?(?:sup|sub|b|strong|i|em|u)>|^<br\s*\/?>/i;
const tableStart = /^<table(?:\s|>)/i;
const tableEnd = /<\/table>\s*$/i;

export function paperMarkdownFormatting(md: PaperMarkdownParser) {
  md.inline.ruler.before('html_inline', 'paper_inline', (state, silent) => {
    if (state.src[state.pos] !== '<') return false;
    const tag = inlineTag.exec(state.src.slice(state.pos))?.[0];
    if (!tag) return false;
    if (!silent) state.push('paper_inline', '', 0).content = tag.toLowerCase();
    state.pos += tag.length;
    return true;
  });
  md.renderer.rules.paper_inline = (tokens, index) => tokens[index].content;

  md.block.ruler.before(
    'html_block',
    'paper_table',
    (state, first, end, silent) => {
      if (state.sCount[first] - state.blkIndent >= 4) return false;
      const start = state.bMarks[first] + state.tShift[first];
      if (!tableStart.test(state.src.slice(start, state.eMarks[first])))
        return false;
      if (silent) return true;
      let last = first;
      while (
        last < end &&
        !tableEnd.test(state.src.slice(state.bMarks[last], state.eMarks[last]))
      )
        last++;
      if (last === end) return false;
      const token = state.push('paper_table', 'table', 0);
      token.content = state.src.slice(start, state.eMarks[last]);
      token.map = [first, last + 1];
      state.line = last + 1;
      return true;
    },
    { alt: ['paragraph', 'reference', 'blockquote'] },
  );
  md.renderer.rules.paper_table = (tokens, index) =>
    `${sanitizeMineruTableHtml(tokens[index].content).replace(
      /<table>/g,
      '<table class="paper-article-table">',
    )}\n`;
}
