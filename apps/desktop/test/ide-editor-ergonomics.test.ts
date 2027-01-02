import { EditorSelection, EditorState } from '@codemirror/state';
import { basicSetup } from 'codemirror';
import { describe, expect, it } from 'vitest';
import {
  countSelectedChars,
  createIdeBracketErgonomicsExtension,
  isDeclarationNameContext,
  resolveSafeDoubleClickSelection,
  shouldSkipClosingBracket,
  shouldTabOutOfClosingBracket,
} from '../src/terminal/ide/ide-editor-ergonomics';
import { buildIdeLanguageExtension } from '../src/terminal/ide/ide-languages';

describe('IDE editor bracket & double-click ergonomics', () => {
  it('prevents trailing-EOL and bracket double-clicks from selecting () in def buy()', () => {
    const line = 'def buy()';

    // Double-click in blank space right of `def buy()` -> empty cursor at EOL
    expect(
      resolveSafeDoubleClickSelection({
        lineText: line,
        lineFrom: 100,
        pos: 109,
        bias: -1,
        clickedPastEol: true,
      }),
    ).toEqual({ anchor: 109, head: 109 });

    // Double-click right on the trailing edge of `)` -> empty cursor at EOL
    expect(
      resolveSafeDoubleClickSelection({
        lineText: line,
        lineFrom: 100,
        pos: 109,
        bias: -1,
        clickedPastEol: false,
      }),
    ).toEqual({ anchor: 109, head: 109 });

    // Double-click between `(` and `)` -> jumps cleanly past `)` with empty cursor
    expect(
      resolveSafeDoubleClickSelection({
        lineText: line,
        lineFrom: 100,
        pos: 108,
        bias: 1,
        clickedPastEol: false,
      }),
    ).toEqual({ anchor: 109, head: 109 });

    // Double-click directly on `(` selects at most 1 char, never merging `()`
    expect(
      resolveSafeDoubleClickSelection({
        lineText: line,
        lineFrom: 100,
        pos: 107,
        bias: 1,
        clickedPastEol: false,
      }),
    ).toEqual({ anchor: 107, head: 108 });

    // Double-click on the right half of `y` in `buy` preserves normal word selection
    expect(
      resolveSafeDoubleClickSelection({
        lineText: line,
        lineFrom: 100,
        pos: 107,
        bias: -1,
        clickedPastEol: false,
      }),
    ).toBeNull();
  });

  it('skips balanced closing brackets cleanly without breaking unbalanced lines, strings, or comments', () => {
    // Balanced `def buy(|)` -> typing `)` steps over `)`
    expect(shouldSkipClosingBracket('def buy()', 8, ')', 'python')).toBe(true);
    // Balanced with args `def buy(symbol|)` -> typing `)` steps over `)`
    expect(shouldSkipClosingBracket('def buy(symbol)', 14, ')', 'python')).toBe(
      true,
    );
    // Nested balanced `foo(bar(|))` -> steps over inner then outer `)`
    expect(shouldSkipClosingBracket('foo(bar())', 8, ')', 'python')).toBe(true);
    expect(shouldSkipClosingBracket('foo(bar())', 9, ')', 'python')).toBe(true);

    // Unbalanced `foo((|)` is missing a closing paren -> MUST NOT skip, should insert `)`
    expect(shouldSkipClosingBracket('foo(()', 5, ')', 'python')).toBe(false);
    // Inside string literal -> MUST NOT skip
    expect(shouldSkipClosingBracket('msg = "a)"', 8, ')', 'python')).toBe(
      false,
    );
    // Inside Python comment -> MUST NOT skip
    expect(shouldSkipClosingBracket('# note ()', 8, ')', 'python')).toBe(false);
    // Non-bracket characters (like `:`) never skipped
    expect(shouldSkipClosingBracket('def buy()', 8, ':', 'python')).toBe(false);
  });

  it('allows Tab-out only before a balanced closing bracket outside leading indentation', () => {
    expect(shouldTabOutOfClosingBracket('def buy()', 8, 'python')).toBe(true);
    expect(shouldTabOutOfClosingBracket('items[0]', 7, 'python')).toBe(true);
    expect(shouldTabOutOfClosingBracket('    )', 4, 'python')).toBe(false);
    expect(shouldTabOutOfClosingBracket('def buy()', 9, 'python')).toBe(false);
    expect(shouldTabOutOfClosingBracket('foo(()', 5, 'python')).toBe(false);
  });

  it('detects function and class declaration-name contexts accurately', () => {
    expect(isDeclarationNameContext('python', 'def buy')).toBe(true);
    expect(isDeclarationNameContext('python', '    async def fetch_data')).toBe(
      true,
    );
    expect(isDeclarationNameContext('python', 'class Account')).toBe(true);
    // Typing `def` keyword itself or inside parameter list still allows completion
    expect(isDeclarationNameContext('python', 'def')).toBe(false);
    expect(isDeclarationNameContext('python', 'def buy(sym')).toBe(false);
    expect(isDeclarationNameContext('python', 'buy')).toBe(false);

    expect(
      isDeclarationNameContext('typescript', 'export async function buy'),
    ).toBe(true);
    expect(isDeclarationNameContext('rust', 'pub async fn execute')).toBe(true);
  });

  it('counts selected characters and mounts cleanly with basicSetup in EditorState', () => {
    expect(countSelectedChars(EditorSelection.single(7, 9))).toBe(2);
    expect(countSelectedChars(EditorSelection.single(9))).toBe(0);
    expect(
      countSelectedChars(
        EditorSelection.create([
          EditorSelection.range(0, 3),
          EditorSelection.range(7, 9),
        ]),
      ),
    ).toBe(5);

    const state = EditorState.create({
      doc: 'def buy()',
      extensions: [
        basicSetup,
        buildIdeLanguageExtension('python', '复刻.py'),
        createIdeBracketErgonomicsExtension(() => 'python'),
      ],
    });
    expect(state.doc.toString()).toBe('def buy()');
  });
});
