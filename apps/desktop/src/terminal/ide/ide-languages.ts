import { cpp } from '@codemirror/lang-cpp';
import { css } from '@codemirror/lang-css';
import { html } from '@codemirror/lang-html';
import { java } from '@codemirror/lang-java';
import { javascript } from '@codemirror/lang-javascript';
import { json } from '@codemirror/lang-json';
import { markdown } from '@codemirror/lang-markdown';
import { python } from '@codemirror/lang-python';
import { rust } from '@codemirror/lang-rust';
import { sql } from '@codemirror/lang-sql';
import { StreamLanguage } from '@codemirror/language';
import type { Extension } from '@codemirror/state';
import type { IdeLanguageId } from './ide-types';

const R_KEYWORDS = new Set([
  'if',
  'else',
  'repeat',
  'while',
  'function',
  'for',
  'in',
  'next',
  'break',
  'return',
  'library',
  'require',
]);

const R_ATOMS = new Set([
  'TRUE',
  'FALSE',
  'T',
  'F',
  'NULL',
  'NA',
  'NA_integer_',
  'NA_real_',
  'NA_complex_',
  'NA_character_',
  'NaN',
  'Inf',
]);

/**
 * Lightweight zero-dependency R syntax highlighter via CodeMirror 6 StreamLanguage.
 */
export const rStreamLanguage = StreamLanguage.define<{
  stringChar: string | null;
}>({
  name: 'r',
  startState: () => ({ stringChar: null }),
  token(stream, state) {
    if (state.stringChar) {
      let escaped = false;
      while (!stream.eol()) {
        const ch = stream.next();
        if (ch === state.stringChar && !escaped) {
          state.stringChar = null;
          break;
        }
        escaped = !escaped && ch === '\\';
      }
      return 'string';
    }

    if (stream.eatSpace()) return null;

    if (stream.peek() === '#') {
      stream.skipToEnd();
      return 'comment';
    }

    const ch = stream.peek();
    if (ch === '"' || ch === "'") {
      state.stringChar = stream.next() ?? null;
      let escaped = false;
      while (!stream.eol()) {
        const c = stream.next();
        if (c === state.stringChar && !escaped) {
          state.stringChar = null;
          break;
        }
        escaped = !escaped && c === '\\';
      }
      return 'string';
    }

    if (ch === '`') {
      stream.next();
      stream.eatWhile((c) => c !== '`');
      stream.eat('`');
      return 'variableName';
    }

    if (
      stream.match(/^0[xX][0-9a-fA-F]+L?/) ||
      stream.match(/^\d+(\.\d+)?([eE][+-]?\d+)?[iL]?/)
    ) {
      return 'number';
    }

    if (
      stream.match(/^<<-/) ||
      stream.match(/^->>/) ||
      stream.match(/^<-/) ||
      stream.match(/^->/) ||
      stream.match(/^\|>/) ||
      stream.match(/^%[^%\s]+%/) ||
      stream.match(/^:::?/) ||
      stream.match(/^[=!<>]=/) ||
      stream.match(/^&&|\|\|/)
    ) {
      return 'operator';
    }

    if (stream.match(/^[A-Za-z.][A-Za-z0-9_.]*/)) {
      const word = stream.current();
      if (R_KEYWORDS.has(word)) return 'keyword';
      if (R_ATOMS.has(word)) return 'atom';
      if (stream.peek() === '(') return 'function(variableName)';
      return 'variableName';
    }

    if (stream.match(/^[+\-*/^~$@:?&|=<>!]/)) {
      return 'operator';
    }

    stream.next();
    return null;
  },
});

/**
 * Returns the CodeMirror 6 syntax/language Extension for all supported IDE & Jupyter languages.
 */
export function buildIdeLanguageExtension(
  language: IdeLanguageId,
  filePath?: string,
): Extension {
  const lowerPath = (filePath ?? '').toLowerCase();
  switch (language) {
    case 'python':
      return python();
    case 'cpp':
    case 'c':
    case 'cuda':
      return cpp();
    case 'java':
      return java();
    case 'typescript':
      return javascript({
        typescript: true,
        jsx: lowerPath.endsWith('.tsx') || !lowerPath,
      });
    case 'javascript':
      return javascript({ jsx: true });
    case 'html':
      return html();
    case 'css':
      return css();
    case 'json':
      return json();
    case 'sql':
      return sql();
    case 'rust':
      return rust();
    case 'markdown':
      return markdown();
    case 'r':
      return rStreamLanguage;
    default:
      return [];
  }
}
