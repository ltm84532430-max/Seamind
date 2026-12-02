import { describe, expect, it } from 'vitest';
import {
  mineruBlocksToParagraphBlocks,
  renderInlineMathText,
  sanitizeMineruTableHtml,
} from '../src/literature/paper-mineru-utils';
import type { MineruParsedDocument } from '../src/literature/mineru-types';

describe('paper-mineru-utils', () => {
  it('escapes HTML and renders inline KaTeX math safely', () => {
    const html = renderInlineMathText(
      'We optimize <script>alert(1)</script> with loss $L = \\alpha + \\beta$.',
    );
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;');
    expect(html).toContain('katex');
  });

  it('sanitizes table HTML in Node fallback without stripping table tags', () => {
    const dirty =
      '<table><script>evil()</script><tr><th onclick="x()">A</th></tr></table>';
    const clean = sanitizeMineruTableHtml(dirty);
    expect(clean).not.toContain('<script>');
    expect(clean).not.toContain('onclick');
    expect(clean).toContain('<table>');
  });

  it('converts MinerU reading-order text/title blocks into PaperParagraphBlock[] while skipping equations and tables', () => {
    const doc: MineruParsedDocument = {
      schemaVersion: 1,
      pdfSha256: 'a'.repeat(64),
      runtime: 'local_cli',
      backend: 'pipeline',
      device: 'cuda',
      parsedAt: 1,
      pageCount: 2,
      markdown: '# Intro\n\nBody text.',
      imagesDir: '/tmp/images',
      stats: {
        titleCount: 1,
        paragraphCount: 1,
        imageCount: 0,
        tableCount: 1,
        equationCount: 1,
      },
      blocks: [
        {
          id: 0,
          pageNumber: 1,
          type: 'title',
          textLevel: 1,
          text: '1 Introduction',
          latex: null,
          html: null,
          imageRelPath: null,
          imageAbsPath: null,
          caption: null,
          footnote: null,
          bbox: { x: 0.08, y: 0.1, width: 0.84, height: 0.03 },
        },
        {
          id: 1,
          pageNumber: 1,
          type: 'equation',
          textLevel: null,
          text: null,
          latex: 'E = mc^2',
          html: null,
          imageRelPath: null,
          imageAbsPath: null,
          caption: null,
          footnote: null,
          bbox: { x: 0.1, y: 0.2, width: 0.35, height: 0.05 },
        },
        {
          id: 2,
          pageNumber: 1,
          type: 'text',
          textLevel: null,
          text: 'Left column academic paragraph.',
          latex: null,
          html: null,
          imageRelPath: null,
          imageAbsPath: null,
          caption: null,
          footnote: null,
          bbox: { x: 0.08, y: 0.28, width: 0.38, height: 0.08 },
        },
        {
          id: 3,
          pageNumber: 1,
          type: 'table',
          textLevel: null,
          text: null,
          latex: null,
          html: '<table><tr><td>1</td></tr></table>',
          imageRelPath: null,
          imageAbsPath: null,
          caption: 'Table 1',
          footnote: null,
          bbox: { x: 0.54, y: 0.28, width: 0.38, height: 0.12 },
        },
      ],
    };

    const blocks = mineruBlocksToParagraphBlocks(doc, 1);
    expect(blocks).toHaveLength(2);
    expect(blocks[0]).toMatchObject({
      isHeading: true,
      column: 'full',
      text: '1 Introduction',
    });
    expect(blocks[1]).toMatchObject({
      isHeading: false,
      column: 'left',
      text: 'Left column academic paragraph.',
    });
  });
});
