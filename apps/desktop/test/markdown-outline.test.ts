import { describe, expect, it } from 'vitest';
import {
  collectActiveAncestorOutlineLines,
  extractMarkdownHeadings,
  pickActiveHeadingIndexByTopEdge,
  pickActiveOutlineLineByLine,
} from '../src/workbench/markdown-outline';
import { renderOutlineMath } from '../src/workbench/markdown-outline-math';

const outline = (markdown: string) =>
  extractMarkdownHeadings(markdown).map(
    ({ depth, text, lineIndex }) => `${depth}:${text}@${lineIndex}`,
  );

describe('extractMarkdownHeadings', () => {
  it('lists # headings with their depth and line', () => {
    expect(outline('# One\n\ntext\n\n## Two\n###### Six\n')).toEqual([
      '1:One@0',
      '2:Two@4',
      '6:Six@5',
    ]);
  });

  it('needs a space after the hashes and allows at most six', () => {
    expect(outline('#hashtag\n####### seven\n#\n## real')).toEqual([
      '2:real@3',
    ]);
  });

  it('drops the closing hashes and the inline markup', () => {
    expect(
      outline(
        '## Title ##\n# C#\n# a **bold** and `code` and [link](http://x) and ![alt](y.png)\n# snake_case_name _em_',
      ),
    ).toEqual([
      '2:Title@0',
      '1:C#@1',
      '1:a bold and code and link and alt@2',
      '1:snake_case_name em@3',
    ]);
  });

  it('keeps the original TeX from ATX and setext titles for the navigation display', () => {
    const [atx, setext] = extractMarkdownHeadings(
      [
        String.raw`## 2.2 $n$ 阶行列式与 $\{a\}$ ##`,
        '11.3 验证 $(AB)^{T}=B^{T}A^{T}$',
        '---',
      ].join('\n'),
    );
    expect(atx.inlineSource).toBe(String.raw`2.2 $n$ 阶行列式与 $\{a\}$`);
    const atxParts = renderOutlineMath(atx.inlineSource);
    const setextParts = renderOutlineMath(setext.inlineSource);
    expect(atxParts?.filter((part) => 'mathHtml' in part)).toHaveLength(2);
    expect(setextParts).toMatchObject([
      { text: '11.3 验证 ' },
      { mathHtml: expect.stringContaining('(AB)^{T}=B^{T}A^{T}') },
    ]);
  });

  it('leaves escaped dollars, code and invalid TeX readable', () => {
    const parts = renderOutlineMath('价格 \\$5、`$n$` 和 $\\unknownCommand$');
    expect(
      parts
        ?.map((part) => ('text' in part ? part.text : part.mathHtml))
        .join(''),
    ).toBe('价格 $5、$n$ 和 $\\unknownCommand$');
  });

  it('skips headings inside code fences, whatever the fence is', () => {
    const markdown = [
      '# Real',
      '```md',
      '# not a heading',
      '```',
      '~~~~',
      '## nor this',
      '~~~',
      '## still inside the longer fence',
      '~~~~',
      '## After',
    ].join('\n');
    expect(outline(markdown)).toEqual(['1:Real@0', '2:After@9']);
  });

  it('does not take inline code that starts a line for a fence', () => {
    expect(outline('```x``` is inline\n# Heading')).toEqual(['1:Heading@1']);
  });

  it('skips HTML comments and a leading front matter', () => {
    const markdown = [
      '---',
      'title: x',
      '# yaml comment',
      '---',
      '# Title',
      '<!--',
      '# hidden',
      '-->',
      '## Visible',
    ].join('\n');
    expect(outline(markdown)).toEqual(['1:Title@4', '2:Visible@8']);
  });

  it('finds setext headings, also under several paragraph lines', () => {
    const markdown = [
      'Big',
      '===',
      '',
      'Small',
      '---',
      '',
      'Two line',
      'heading',
      '---',
      '',
      'plain paragraph',
      'continues here',
      '',
      '---',
    ].join('\n');
    expect(outline(markdown)).toEqual([
      '1:Big@0',
      '2:Small@3',
      '2:Two line heading@6',
    ]);
  });

  it('does not take a list item or a quote for a setext heading', () => {
    expect(outline('- item\n---\n\n> quote\n===\n')).toEqual([]);
  });

  it('puts a setext heading right after an ATX heading', () => {
    expect(outline('# Top\nbody line\n---\n')).toEqual([
      '1:Top@0',
      '2:body line@1',
    ]);
  });

  it('reads CRLF text and skips indented code', () => {
    expect(outline('# A\r\n\r\n    # code\r\n## B\r\n')).toEqual([
      '1:A@0',
      '2:B@3',
    ]);
  });

  it('has nothing for an empty document', () => {
    expect(outline('')).toEqual([]);
    expect(outline('just text')).toEqual([]);
  });
});

describe('top-edge outline scroll-spy helpers', () => {
  it('picks the heading nearest the top-edge reading zone rather than a heading near the bottom', () => {
    // Mirrors reading DataFrame near the top while Series sits near the bottom.
    const samples = [{ top: -640 }, { top: -320 }, { top: 36 }, { top: 690 }];
    expect(pickActiveHeadingIndexByTopEdge(samples, 800)).toBe(2);
  });

  it('stays on the last passed heading while reading its body below the top edge', () => {
    const samples = [{ top: -480 }, { top: -120 }, { top: 410 }];
    expect(pickActiveHeadingIndexByTopEdge(samples, 800)).toBe(1);
  });

  it('falls back to the first heading at the top of a document and handles empty input', () => {
    expect(pickActiveHeadingIndexByTopEdge([], 800)).toBe(-1);
    expect(
      pickActiveHeadingIndexByTopEdge([{ top: 220 }, { top: 640 }], 800),
    ).toBe(0);
  });

  it('lights up a short trailing section when pinned to the bottom without displacing a top-edge heading', () => {
    // At bottom, heading 1 passed off-screen (-260) and final short section (2) is visible at 360px
    expect(
      pickActiveHeadingIndexByTopEdge(
        [{ top: -800 }, { top: -260 }, { top: 360 }],
        700,
        { atBottom: true },
      ),
    ).toBe(2);

    // At bottom, heading 1 is actively sitting near the top edge (40px) — keep top-edge heading!
    expect(
      pickActiveHeadingIndexByTopEdge(
        [{ top: -500 }, { top: 40 }, { top: 520 }],
        700,
        { atBottom: true },
      ),
    ).toBe(1);
  });

  it('maps source line numbers and collects parent ancestor chain accurately', () => {
    const items = [
      { depth: 1, lineIndex: 0 },
      { depth: 2, lineIndex: 12 },
      { depth: 3, lineIndex: 25 },
      { depth: 3, lineIndex: 48 },
      { depth: 2, lineIndex: 70 },
    ];
    expect(pickActiveOutlineLineByLine(items, 32)).toBe(25);
    expect(pickActiveOutlineLineByLine(items, 5)).toBe(0);
    expect([...collectActiveAncestorOutlineLines(items, 48)]).toEqual([12, 0]);
    expect([...collectActiveAncestorOutlineLines(items, 70)]).toEqual([0]);
  });
});
