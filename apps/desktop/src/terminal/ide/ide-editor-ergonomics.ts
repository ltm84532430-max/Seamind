import {
  completionStatus,
  hasNextSnippetField,
} from '@codemirror/autocomplete';
import { EditorSelection, Prec, type Extension } from '@codemirror/state';
import { EditorView } from 'codemirror';
import type { IdeLanguageId } from './ide-types';

const CLOSING_TO_OPENING: Readonly<Record<string, string>> = {
  ')': '(',
  ']': '[',
  '}': '{',
};

const BRACKET_CHARS = new Set(['(', ')', '[', ']', '{', '}']);

/**
 * Returns true when the cursor is positioned at a new function / class / type
 * declaration identifier (e.g. `def buy`, `async def run`, `class Account`),
 * where popping up callable call-snippets like `buy(${})` from other files
 * disrupts typing `def buy():`.
 */
export function isDeclarationNameContext(
  language: IdeLanguageId,
  textBeforeCursor: string,
): boolean {
  switch (language) {
    case 'python':
      return (
        /^\s*(?:async\s+)?def\s+[A-Za-z_]\w*$/.test(textBeforeCursor) ||
        /^\s*class\s+[A-Za-z_]\w*$/.test(textBeforeCursor)
      );
    case 'javascript':
    case 'typescript':
      return (
        /^\s*(?:export\s+(?:default\s+)?)?(?:async\s+)?function\s*\*?\s+[A-Za-z_$][\w$]*$/.test(
          textBeforeCursor,
        ) ||
        /^\s*(?:export\s+(?:default\s+)?)?(?:abstract\s+)?class\s+[A-Za-z_$][\w$]*$/.test(
          textBeforeCursor,
        )
      );
    case 'rust':
      return (
        /^\s*(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?(?:unsafe\s+)?fn\s+[A-Za-z_]\w*$/.test(
          textBeforeCursor,
        ) ||
        /^\s*(?:pub(?:\([^)]*\))?\s+)?(?:struct|enum|trait)\s+[A-Za-z_]\w*$/.test(
          textBeforeCursor,
        )
      );
    default:
      return false;
  }
}

interface LineDelimiterScan {
  insideStringOrCommentAtCol: boolean;
  openCount: number;
  closeCount: number;
  depthBeforeCol: number;
}

/**
 * Scans a single source line while respecting quotes and line comments to
 * determine whether `col` sits inside a balanced delimiter pair `(open, close)`.
 */
function scanLineDelimiters(
  lineText: string,
  col: number,
  open: string,
  close: string,
  language: IdeLanguageId,
): LineDelimiterScan {
  let quote: string | null = null;
  let inComment = false;
  let insideStringOrCommentAtCol = false;
  let openCount = 0;
  let closeCount = 0;
  let depth = 0;
  let depthBeforeCol = 0;

  for (let i = 0; i < lineText.length; i += 1) {
    if (i === col) {
      insideStringOrCommentAtCol = Boolean(quote) || inComment;
      depthBeforeCol = depth;
    }
    const ch = lineText[i];
    const next = lineText[i + 1] ?? '';

    if (inComment) continue;

    if (quote) {
      if (ch === '\\') {
        i += 1;
        continue;
      }
      if (ch === quote) {
        quote = null;
      }
      continue;
    }

    if (
      (language === 'python' || language === 'r' || language === 'shell') &&
      ch === '#'
    ) {
      inComment = true;
      continue;
    }
    if (
      (language === 'c' ||
        language === 'cpp' ||
        language === 'cuda' ||
        language === 'java' ||
        language === 'javascript' ||
        language === 'typescript' ||
        language === 'rust' ||
        language === 'css') &&
      ch === '/' &&
      next === '/'
    ) {
      inComment = true;
      continue;
    }
    if (language === 'sql' && ch === '-' && next === '-') {
      inComment = true;
      continue;
    }

    if (ch === '"' || ch === "'" || ch === '`') {
      quote = ch;
      continue;
    }

    if (ch === open) {
      openCount += 1;
      depth += 1;
    } else if (ch === close) {
      closeCount += 1;
      depth = Math.max(0, depth - 1);
    }
  }

  if (col >= lineText.length) {
    insideStringOrCommentAtCol = Boolean(quote) || inComment;
    depthBeforeCol = depth;
  }

  return {
    insideStringOrCommentAtCol,
    openCount,
    closeCount,
    depthBeforeCol,
  };
}

/**
 * Returns true when typing `inserted` (one of `)`, `]`, `}`) at `col` should
 * smoothly step over an already-present balanced closing bracket instead of
 * duplicating it (covers snippet-inserted `()` and revisited lines where
 * CodeMirror's transient `closeBracketEffect` is no longer active).
 */
export function shouldSkipClosingBracket(
  lineText: string,
  col: number,
  inserted: string,
  language: IdeLanguageId = 'python',
): boolean {
  const open = CLOSING_TO_OPENING[inserted];
  if (!open) return false;
  if (col < 0 || col >= lineText.length) return false;
  if (lineText[col] !== inserted) return false;

  const scan = scanLineDelimiters(lineText, col, open, inserted, language);
  if (scan.insideStringOrCommentAtCol) return false;
  return scan.depthBeforeCol > 0 && scan.openCount === scan.closeCount;
}

/**
 * Returns true when pressing plain `Tab` at `col` (with no active completion or
 * snippet tab-stop) should jump cleanly past an immediately following balanced
 * closing bracket (`)`, `]`, `}`) rather than inserting tab spaces before it.
 */
export function shouldTabOutOfClosingBracket(
  lineText: string,
  col: number,
  language: IdeLanguageId = 'python',
): boolean {
  if (col <= 0 || col >= lineText.length) return false;
  // Never hijack indentation when cursor is in leading whitespace
  if (/^\s*$/.test(lineText.slice(0, col))) return false;
  const nextChar = lineText[col];
  return shouldSkipClosingBracket(lineText, col, nextChar, language);
}

/**
 * Decides whether a double-click should be guarded against CodeMirror 6's
 * `groupAt` back-selecting adjacent punctuation such as `()` in `def buy()`.
 *
 * Returns a safe `{ anchor, head }` (relative to the document) when guarded,
 * or `null` to let CodeMirror's normal word selection run unchanged.
 */
export function resolveSafeDoubleClickSelection(params: {
  lineText: string;
  lineFrom: number;
  pos: number;
  bias: -1 | 1;
  clickedPastEol: boolean;
}): { anchor: number; head: number } | null {
  const { lineText, lineFrom, pos, bias, clickedPastEol } = params;
  const lineTo = lineFrom + lineText.length;

  // 1) Double-clicking in the blank space past the last character on the line:
  // place a clean empty cursor at EOL instead of back-selecting `()` or trailing tokens.
  if (clickedPastEol) {
    return { anchor: lineTo, head: lineTo };
  }

  const col = Math.max(0, Math.min(lineText.length, pos - lineFrom));
  const charBefore = col > 0 ? lineText[col - 1] : '';
  const charAt = col < lineText.length ? lineText[col] : '';

  // 2) Double-clicking right after a closing bracket at EOL (e.g. `def buy()|`)
  // or between an empty bracket pair (`(|)` / `[|]` / `{|}`):
  // place a clean cursor past the closing bracket so typing `:` never deletes `()`.
  if (
    col === lineText.length &&
    (charBefore === ')' || charBefore === ']' || charBefore === '}')
  ) {
    return { anchor: lineTo, head: lineTo };
  }
  if (
    (charBefore === '(' && charAt === ')') ||
    (charBefore === '[' && charAt === ']') ||
    (charBefore === '{' && charAt === '}')
  ) {
    return { anchor: lineFrom + col + 1, head: lineFrom + col + 1 };
  }

  // 3) Respect which side of the boundary the pointer actually hit (`bias`),
  // so double-clicking the right edge of `buy` in `buy()` still selects `buy`,
  // while double-clicking directly on a bracket delimiter selects at most 1 char
  // instead of merging `()` / `))` into a multi-character selection.
  const targetCol =
    bias < 0
      ? col > 0
        ? col - 1
        : col
      : col < lineText.length
        ? col
        : col - 1;
  if (targetCol >= 0 && targetCol < lineText.length) {
    const targetChar = lineText[targetCol];
    if (BRACKET_CHARS.has(targetChar)) {
      // If clicking the opening bracket of an empty `()` at EOL, also step safely
      // to a single-char selection rather than grabbing `()`, or keep normal single char.
      return { anchor: lineFrom + targetCol, head: lineFrom + targetCol + 1 };
    }
  }

  return null;
}

/**
 * Counts the total number of selected characters across all selection ranges.
 */
export function countSelectedChars(selection: EditorSelection): number {
  let total = 0;
  for (const range of selection.ranges) {
    total += Math.abs(range.to - range.from);
  }
  return total;
}

/**
 * CodeMirror 6 extension bundle that prevents accidental `()` overwrite when
 * authoring function definitions:
 * 1. Guards trailing-blank-space & bracket double-clicks from selecting `()`.
 * 2. Smoothly steps over balanced closing brackets `)`, `]`, `}` on overtype.
 * 3. Lets plain `Tab` jump past an immediately following balanced closing
 *    bracket when no autocomplete popup or snippet field is active.
 */
export function createIdeBracketErgonomicsExtension(
  getLanguage: () => IdeLanguageId,
): Extension {
  const safeDoubleClickExt = EditorView.mouseSelectionStyle.of(
    (view, event) => {
      if (
        event.button !== 0 ||
        event.detail !== 2 ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        event.shiftKey
      ) {
        return null;
      }

      const pos = view.posAtCoords(
        { x: event.clientX, y: event.clientY },
        false,
      );
      if (pos === null) return null;

      const line = view.state.doc.lineAt(pos);
      let clickedPastEol = false;
      if (pos === line.to) {
        const eolCoords =
          line.length > 0
            ? view.coordsAtPos(line.to, -1)
            : view.coordsAtPos(line.from, 1);
        if (eolCoords && event.clientX > eolCoords.right + 2) {
          clickedPastEol = true;
        }
      }

      const boundary = view.coordsAtPos(pos, 1);
      const bias: -1 | 1 =
        pos === line.to
          ? -1
          : boundary && event.clientX < boundary.left
            ? -1
            : 1;

      const guarded = resolveSafeDoubleClickSelection({
        lineText: line.text,
        lineFrom: line.from,
        pos,
        bias,
        clickedPastEol,
      });
      if (!guarded) return null;

      let anchor = guarded.anchor;
      let head = guarded.head;

      return {
        update(update) {
          if (update.docChanged) {
            anchor = update.changes.mapPos(anchor);
            head = update.changes.mapPos(head);
          }
        },
        get() {
          return EditorSelection.create([EditorSelection.range(anchor, head)]);
        },
      };
    },
  );

  const balancedBracketOvertypeExt = EditorView.inputHandler.of(
    (view, from, to, insert) => {
      if (view.compositionStarted || view.state.readOnly) return false;
      if (insert.length !== 1 || !CLOSING_TO_OPENING[insert]) return false;
      const sel = view.state.selection.main;
      if (!sel.empty || from !== sel.from || to !== sel.to) return false;

      const line = view.state.doc.lineAt(from);
      const col = from - line.from;
      if (!shouldSkipClosingBracket(line.text, col, insert, getLanguage())) {
        return false;
      }

      view.dispatch({
        selection: EditorSelection.cursor(from + 1),
        scrollIntoView: true,
        userEvent: 'input.type',
      });
      return true;
    },
  );

  const bracketTabOutExt = Prec.default(
    EditorView.domEventHandlers({
      keydown(event, view) {
        if (
          event.key !== 'Tab' ||
          event.shiftKey ||
          event.ctrlKey ||
          event.metaKey ||
          event.altKey ||
          event.isComposing ||
          view.state.readOnly
        ) {
          return false;
        }
        if (completionStatus(view.state) === 'active') return false;
        if (hasNextSnippetField(view.state)) return false;

        const sel = view.state.selection.main;
        if (!sel.empty) return false;

        const line = view.state.doc.lineAt(sel.head);
        const col = sel.head - line.from;
        if (!shouldTabOutOfClosingBracket(line.text, col, getLanguage())) {
          return false;
        }

        event.preventDefault();
        view.dispatch({
          selection: EditorSelection.cursor(sel.head + 1),
          scrollIntoView: true,
          userEvent: 'select',
        });
        return true;
      },
    }),
  );

  return [safeDoubleClickExt, balancedBracketOvertypeExt, bracketTabOutExt];
}
