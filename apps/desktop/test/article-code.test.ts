import { describe, expect, it } from 'vitest';
import {
  continuationIndent,
  indexCodeFootnotes,
} from '../src/workbench/article-code-model';
import { tokenizeUniversalCodeLine } from '../src/workbench/code-syntax-utils';
import { findMarkdownCodeFences } from '../src/workbench/markdown-code-block';

describe('knowledge article code', () => {
  it('indexes all notes for the same line without mixing other fences or prose', () => {
    const source = [
      '~~~python seamind-id=trade-a',
      '[^code-trade-a-l9-8]: inside a fence',
      '~~~',
      '',
      '[^code-trade-a-l3-1]: First',
      '',
      '[^code-trade-a-l3-2]: Second',
      '',
      '[^code-trade-b-l3-1]: Other',
      '',
      '[^normal]: Ordinary',
    ].join('\n');
    const notes = indexCodeFootnotes(source);
    expect([...notes.keys()]).toEqual(['trade-a', 'trade-b']);
    expect(notes.get('trade-a')).toEqual([
      { id: 'code-trade-a-l3-1', plainText: 'First', line: 3 },
      { id: 'code-trade-a-l3-2', plainText: 'Second', line: 3 },
    ]);
  });

  it('keeps identical blocks distinct and preserves indentation and deliberate blank lines', () => {
    const block = '~~~python\r\n\tvalue = 1\r\n\r\n~~~\r\n';
    const fences = findMarkdownCodeFences(block + block);
    expect(fences.map((f) => [f.lineIndex, f.endLineIndex, f.code])).toEqual([
      [0, 4, '\tvalue = 1\n'],
      [4, 8, '\tvalue = 1\n'],
    ]);
  });

  it.each([
    ['abc', 2],
    ['    abc', 6],
    [' \tabc', 6],
    ['\t  abc', 8],
    [' '.repeat(1000), 16],
  ] as const)(
    'uses four-column tab stops and caps continuation indentation (%#)',
    (line, columns) => {
      expect(continuationIndent(line)).toBe(columns);
    },
  );

  it.each([
    ['python', '\tprint("错误日期")  # 保留缩进'],
    ['javascript', 'const symbol = "MSFT";'],
    ['sql', 'SELECT * FROM trades WHERE price < 0;'],
    ['rust', 'fn main() { println!("Hello"); }'],
    ['cpp', '#include <vector>'],
    ['json', '    "Price": [230.5, 232.0, -10.0],'],
    ['text', '<script> literal & plain text </script>'],
  ])('retains all %s characters after syntax coloring', (language, text) => {
    expect(
      tokenizeUniversalCodeLine(text, language)
        .map((t) => t.text)
        .join(''),
    ).toBe(text);
  });
});
