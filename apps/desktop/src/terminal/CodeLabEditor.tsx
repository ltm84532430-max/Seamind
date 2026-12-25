import {
  memo,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MutableRefObject,
} from 'react';
import { closeCompletion, completionStatus } from '@codemirror/autocomplete';
import { markdown } from '@codemirror/lang-markdown';
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language';
import {
  Annotation,
  Compartment,
  EditorState,
  Prec,
  type Extension,
} from '@codemirror/state';
import { tags } from '@lezer/highlight';
import { basicSetup, EditorView } from 'codemirror';
import type { Theme } from '../app/app-storage';
import { THEME_PALETTE_CHANGED_EVENT } from '../ui/theme-engine';
import {
  resolveCodeLabFontFamilyCss,
  resolveCodeLabPalette,
  useCodeLabAppearance,
  type CodeLabEditorAppearance,
} from './codelab-appearance';
import { createCodeLabCompletionExtension } from './ide/completions/engine';
import { buildIdeLanguageExtension } from './ide/ide-languages';
import type { IdeLanguageId } from './ide/ide-types';
import type { TerminalCodeLabLanguage } from './terminal-types';

const externalSyncAnnotation = Annotation.define<boolean>();
const DEBOUNCE_COMMIT_MS = 140;
const cellLanguageCompartment = new Compartment();
const cellThemeCompartment = new Compartment();
const cellWrapCompartment = new Compartment();
const cellTabSizeCompartment = new Compartment();

const PY_KEYWORDS = new Set([
  'False',
  'None',
  'True',
  'and',
  'as',
  'assert',
  'async',
  'await',
  'break',
  'class',
  'continue',
  'def',
  'del',
  'elif',
  'else',
  'except',
  'finally',
  'for',
  'from',
  'global',
  'if',
  'import',
  'in',
  'is',
  'lambda',
  'nonlocal',
  'not',
  'or',
  'pass',
  'raise',
  'return',
  'try',
  'while',
  'with',
  'yield',
]);

const C_KEYWORDS = new Set([
  'auto',
  'bool',
  'break',
  'case',
  'char',
  'class',
  'const',
  'constexpr',
  'continue',
  'default',
  'do',
  'double',
  'else',
  'enum',
  'extern',
  'false',
  'float',
  'for',
  'if',
  'include',
  'inline',
  'int',
  'long',
  'namespace',
  'new',
  'nullptr',
  'private',
  'public',
  'return',
  'short',
  'signed',
  'sizeof',
  'static',
  'struct',
  'switch',
  'template',
  'this',
  'true',
  'typedef',
  'typename',
  'union',
  'unsigned',
  'using',
  'virtual',
  'void',
  'while',
]);

const SQL_KEYWORDS = new Set([
  'SELECT',
  'FROM',
  'WHERE',
  'GROUP',
  'BY',
  'ORDER',
  'HAVING',
  'LIMIT',
  'OFFSET',
  'JOIN',
  'LEFT',
  'RIGHT',
  'INNER',
  'OUTER',
  'FULL',
  'CROSS',
  'ON',
  'AS',
  'AND',
  'OR',
  'NOT',
  'IN',
  'IS',
  'NULL',
  'DISTINCT',
  'CASE',
  'WHEN',
  'THEN',
  'ELSE',
  'END',
  'UNION',
  'ALL',
  'WITH',
  'CREATE',
  'TABLE',
  'VIEW',
  'TEMP',
  'INSERT',
  'INTO',
  'VALUES',
  'UPDATE',
  'SET',
  'DELETE',
  'DROP',
  'DESC',
  'ASC',
  'COUNT',
  'SUM',
  'AVG',
  'MIN',
  'MAX',
  'PRAGMA',
  'DESCRIBE',
  'SHOW',
]);

const R_KEYWORDS = new Set([
  'function',
  'if',
  'else',
  'for',
  'in',
  'while',
  'repeat',
  'next',
  'break',
  'return',
  'TRUE',
  'FALSE',
  'NULL',
  'NA',
  'Inf',
  'NaN',
  'library',
  'require',
  'data.frame',
  'summary',
  'head',
  'plot',
  'ggplot',
  'aes',
  'c',
  'list',
  'lm',
]);

interface StaticToken {
  kind: 'plain' | 'kw' | 'str' | 'num' | 'cmt' | 'fn';
  text: string;
}

function tokenizeStaticCodeLine(
  line: string,
  language: TerminalCodeLabLanguage,
): StaticToken[] {
  if (!line) return [{ kind: 'plain', text: ' ' }];
  const tokens: StaticToken[] = [];
  const isHashComment = language === 'python' || language === 'r';
  const isSql = language === 'sql';
  const keywords =
    language === 'python'
      ? PY_KEYWORDS
      : language === 'sql'
        ? SQL_KEYWORDS
        : language === 'r'
          ? R_KEYWORDS
          : C_KEYWORDS;
  let i = 0;

  while (i < line.length) {
    const ch = line[i];
    // Comments
    if (
      (isHashComment && ch === '#') ||
      (isSql && ch === '-' && line[i + 1] === '-') ||
      (!isHashComment && !isSql && ch === '/' && line[i + 1] === '/')
    ) {
      tokens.push({ kind: 'cmt', text: line.slice(i) });
      break;
    }
    // Preprocessor directive in C/C++
    if (
      !isHashComment &&
      !isSql &&
      ch === '#' &&
      line.slice(0, i).trim() === ''
    ) {
      const m = /^#[a-zA-Z_]+/.exec(line.slice(i));
      if (m) {
        tokens.push({ kind: 'kw', text: m[0] });
        i += m[0].length;
        continue;
      }
    }
    // Strings
    if (ch === '"' || ch === "'") {
      let j = i + 1;
      while (j < line.length) {
        if (line[j] === '\\') {
          j += 2;
          continue;
        }
        if (line[j] === ch) {
          j += 1;
          break;
        }
        j += 1;
      }
      tokens.push({ kind: 'str', text: line.slice(i, j) });
      i = j;
      continue;
    }
    // Numbers
    if (/[0-9]/.test(ch) && (i === 0 || !/[a-zA-Z0-9_]/.test(line[i - 1]))) {
      const m =
        /^(?:0x[0-9a-fA-F]+|\d+(?:\.\d+)?(?:[eE][+-]?\d+)?[fFlLuU]*)/.exec(
          line.slice(i),
        );
      if (m) {
        tokens.push({ kind: 'num', text: m[0] });
        i += m[0].length;
        continue;
      }
    }
    // Identifiers / Keywords / Function calls
    if (/[a-zA-Z_]/.test(ch)) {
      const m = /^[a-zA-Z_][a-zA-Z0-9_.]*/.exec(line.slice(i));
      if (m) {
        const matchedWord = m[0];
        const isKw = isSql
          ? keywords.has(matchedWord.toUpperCase())
          : keywords.has(matchedWord);
        const nextChar = line[i + matchedWord.length];
        const kind: StaticToken['kind'] = isKw
          ? 'kw'
          : nextChar === '('
            ? 'fn'
            : 'plain';
        tokens.push({
          kind,
          text: matchedWord,
        });
        i += matchedWord.length;
        continue;
      }
    }
    // Plain char run
    let j = i + 1;
    while (j < line.length && !/[#"'0-9a-zA-Z_/-]/.test(line[j])) {
      j += 1;
    }
    tokens.push({ kind: 'plain', text: line.slice(i, j) });
    i = j;
  }

  return tokens;
}

function getLanguageExtension(
  kind: 'code' | 'markdown',
  language: TerminalCodeLabLanguage,
): Extension {
  if (kind === 'markdown') return markdown();
  return buildIdeLanguageExtension(language as IdeLanguageId);
}

function buildCodeLabCmTheme(
  theme: Theme,
  appearance: CodeLabEditorAppearance,
): Extension {
  const palette = resolveCodeLabPalette(appearance.themePreset, theme);
  const fontFamily = resolveCodeLabFontFamilyCss(appearance.fontFamily);
  const lineNumberSize = `${Math.max(10, appearance.fontSize - 2.5)}px`;

  const editorTheme = EditorView.theme(
    {
      '&': {
        backgroundColor: palette.bg,
        color: palette.fg,
        fontSize: `${appearance.fontSize}px`,
        lineHeight: String(appearance.lineHeight),
        fontFamily,
      },
      '.cm-scroller': {
        fontFamily: 'inherit',
        lineHeight: 'inherit',
        overflowX: 'auto',
      },
      '.cm-content': {
        caretColor: palette.caret,
        padding: '12px 0',
      },
      '.cm-line': {
        padding: '0 18px 0 12px',
      },
      '.cm-gutters': {
        backgroundColor: palette.gutterBg,
        color: palette.gutterFg,
        borderRight: appearance.showLineNumbers
          ? `1px solid ${palette.border}`
          : 'none',
        minWidth: appearance.showLineNumbers ? '34px' : '0px',
        display: appearance.showLineNumbers ? 'flex' : 'none',
        userSelect: 'none',
      },
      '.cm-lineNumbers .cm-gutterElement': {
        padding: '0 8px 0 6px',
        fontSize: lineNumberSize,
        fontVariantNumeric: 'tabular-nums',
      },
      '.cm-foldGutter .cm-gutterElement': {
        padding: '0 3px 0 0',
        opacity: '0.55',
      },
      '.cm-activeLine': {
        backgroundColor: palette.activeLine,
      },
      '.cm-activeLineGutter': {
        backgroundColor: 'transparent',
        color: palette.gutterActiveFg,
        fontWeight: '600',
      },
      '.cm-cursor, .cm-dropCursor': {
        borderLeftColor: palette.caret,
        borderLeftWidth: '1.5px',
      },
      '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection':
        {
          backgroundColor: `${palette.selection} !important`,
        },
      '&.cm-focused .cm-matchingBracket, &.cm-focused .cm-nonmatchingBracket': {
        backgroundColor: palette.bracket,
        outline: `1px solid ${palette.caret}`,
      },
      '&.cm-focused': {
        outline: 'none',
      },
    },
    { dark: palette.isDark },
  );

  const highlightStyle = HighlightStyle.define([
    {
      tag: [
        tags.keyword,
        tags.controlKeyword,
        tags.definitionKeyword,
        tags.moduleKeyword,
        tags.operatorKeyword,
        tags.modifier,
      ],
      color: palette.tokKw,
      fontWeight: '500',
    },
    {
      tag: [tags.string, tags.special(tags.string), tags.regexp, tags.escape],
      color: palette.tokStr,
    },
    {
      tag: [tags.number, tags.integer, tags.float, tags.bool, tags.atom],
      color: palette.tokNum,
    },
    {
      tag: [tags.comment, tags.lineComment, tags.blockComment, tags.docComment],
      color: palette.tokCmt,
      fontStyle: 'italic',
    },
    {
      tag: [
        tags.function(tags.variableName),
        tags.function(tags.propertyName),
        tags.definition(tags.variableName),
      ],
      color: palette.tokFn,
    },
    {
      tag: [tags.typeName, tags.className, tags.namespace, tags.macroName],
      color: palette.tokType,
    },
    {
      tag: [tags.propertyName, tags.attributeName, tags.self],
      color: palette.tokProp,
    },
    {
      tag: [tags.operator, tags.compareOperator, tags.logicOperator],
      color: palette.tokOp,
    },
    {
      tag: [tags.heading],
      color: palette.tokKw,
      fontWeight: '600',
    },
  ]);

  return [editorTheme, syntaxHighlighting(highlightStyle)];
}

export interface CodeLabEditorProps {
  cellId: string;
  value: string;
  language: TerminalCodeLabLanguage;
  kind: 'code' | 'markdown';
  theme: Theme;
  hydrated: boolean;
  shouldFocus: boolean;
  liveSourceMapRef: MutableRefObject<Map<string, string>>;
  onRequestHydrate: (cellId: string) => void;
  onCommitChange: (cellId: string, next: string) => void;
  onFocus: (cellId: string) => void;
  onBlur: (cellId: string) => void;
  onRunAndAdvance: (cellId: string) => void;
  onRunInPlace: (cellId: string) => void;
  onEscapeToCommandMode: (cellId: string) => void;
  highlightRange?: {
    startLine: number;
    endLine: number;
    pulseId: number;
    focusEditor?: boolean;
    label?: string;
    kind?: string;
    mode?: 'selected' | 'hover';
    scroll?: boolean;
  } | null;
  onCursorLineChange?: (
    cellId: string,
    line: number,
    selection?: readonly [number, number],
  ) => void;
}

export const CodeLabEditor = memo(function CodeLabEditor({
  cellId,
  value,
  language,
  kind,
  theme,
  hydrated,
  shouldFocus,
  liveSourceMapRef,
  onRequestHydrate,
  onCommitChange,
  onFocus,
  onBlur,
  onRunAndAdvance,
  onRunInPlace,
  onEscapeToCommandMode,
  highlightRange,
  onCursorLineChange,
}: CodeLabEditorProps) {
  const appearance = useCodeLabAppearance();
  const wrapRef = useRef<HTMLDivElement>(null);
  const hostRef = useRef<HTMLDivElement>(null);
  const staticHostRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const cachedStateRef = useRef<EditorState | null>(null);
  const debounceTimerRef = useRef<number | null>(null);
  const pendingClickCoordsRef = useRef<{ x: number; y: number } | null>(null);
  const lastCommittedValueRef = useRef<string>(value);
  const languageRef = useRef<IdeLanguageId>(language as IdeLanguageId);
  languageRef.current = language as IdeLanguageId;
  const kindRef = useRef<'code' | 'markdown'>(kind);
  kindRef.current = kind;
  const [glowFrame, setGlowFrame] = useState<{
    top: number;
    height: number;
    left: number;
    width: number;
    badge: string;
    mode: 'selected' | 'hover';
    pulseId: number;
  } | null>(null);

  const callbacksRef = useRef({
    cellId,
    onCommitChange,
    onFocus,
    onBlur,
    onRunAndAdvance,
    onRunInPlace,
    onEscapeToCommandMode,
    onCursorLineChange,
  });
  callbacksRef.current = {
    cellId,
    onCommitChange,
    onFocus,
    onBlur,
    onRunAndAdvance,
    onRunInPlace,
    onEscapeToCommandMode,
    onCursorLineChange,
  };

  const flushPendingCommit = () => {
    if (debounceTimerRef.current !== null) {
      window.clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
    const view = viewRef.current;
    if (!view) return;
    const docText = view.state.doc.toString();
    liveSourceMapRef.current.set(callbacksRef.current.cellId, docText);
    if (docText !== lastCommittedValueRef.current) {
      lastCommittedValueRef.current = docText;
      callbacksRef.current.onCommitChange(callbacksRef.current.cellId, docText);
    }
  };

  // Mount live CodeMirror 6 instance ONLY when hydrated; preserve EditorState in local ref on dehydrate.
  useEffect(() => {
    if (!hydrated) return;
    const host = hostRef.current;
    if (!host) return;

    const latestValue = liveSourceMapRef.current.get(cellId) ?? value;
    const cachedState = cachedStateRef.current;

    const buildFreshState = () =>
      EditorState.create({
        doc: latestValue,
        extensions: [
          basicSetup,
          cellLanguageCompartment.of(getLanguageExtension(kind, language)),
          cellThemeCompartment.of(buildCodeLabCmTheme(theme, appearance)),
          cellWrapCompartment.of(
            appearance.wordWrap ? EditorView.lineWrapping : [],
          ),
          cellTabSizeCompartment.of(EditorState.tabSize.of(appearance.tabSize)),
          createCodeLabCompletionExtension(languageRef, kindRef),
          Prec.highest(
            EditorView.domEventHandlers({
              keydown(event, view) {
                if (event.key === 'Enter' && event.shiftKey) {
                  event.preventDefault();
                  flushPendingCommit();
                  callbacksRef.current.onRunAndAdvance(
                    callbacksRef.current.cellId,
                  );
                  return true;
                }
                if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
                  event.preventDefault();
                  flushPendingCommit();
                  callbacksRef.current.onRunInPlace(
                    callbacksRef.current.cellId,
                  );
                  return true;
                }
                if (event.key === 'Escape') {
                  if (completionStatus(view.state) !== null) {
                    event.preventDefault();
                    closeCompletion(view);
                    return true;
                  }
                  event.preventDefault();
                  flushPendingCommit();
                  viewRef.current?.contentDOM.blur();
                  callbacksRef.current.onEscapeToCommandMode(
                    callbacksRef.current.cellId,
                  );
                  return true;
                }
                return false;
              },
              focus() {
                callbacksRef.current.onFocus(callbacksRef.current.cellId);
                return false;
              },
              blur() {
                flushPendingCommit();
                callbacksRef.current.onBlur(callbacksRef.current.cellId);
                return false;
              },
            }),
          ),
          EditorView.updateListener.of((update) => {
            if (
              update.selectionSet &&
              callbacksRef.current.onCursorLineChange
            ) {
              const lineNo = update.state.doc.lineAt(
                update.state.selection.main.head,
              ).number;
              const range = update.state.selection.main;
              callbacksRef.current.onCursorLineChange(
                callbacksRef.current.cellId,
                lineNo,
                update.view.hasFocus && !update.docChanged && !range.empty
                  ? [
                      update.state.doc.lineAt(range.from).number,
                      update.state.doc.lineAt(range.to - 1).number,
                    ]
                  : undefined,
              );
            }
            if (!update.docChanged) return;
            const isExternal = update.transactions.some((tr) =>
              tr.annotation(externalSyncAnnotation),
            );
            const nextDoc = update.state.doc.toString();
            liveSourceMapRef.current.set(callbacksRef.current.cellId, nextDoc);
            if (isExternal) return;

            if (debounceTimerRef.current !== null) {
              window.clearTimeout(debounceTimerRef.current);
            }
            debounceTimerRef.current = window.setTimeout(() => {
              debounceTimerRef.current = null;
              lastCommittedValueRef.current = nextDoc;
              callbacksRef.current.onCommitChange(
                callbacksRef.current.cellId,
                nextDoc,
              );
            }, DEBOUNCE_COMMIT_MS);
          }),
          EditorState.allowMultipleSelections.of(false),
        ],
      });

    // Reuse cached EditorState if doc still matches (preserves undo/redo history & scroll/selection).
    const initialState =
      cachedState && cachedState.doc.toString() === latestValue
        ? cachedState
        : buildFreshState();

    const view = new EditorView({ state: initialState, parent: host });
    viewRef.current = view;

    if (initialState === cachedState) {
      view.dispatch({
        effects: [
          cellLanguageCompartment.reconfigure(
            getLanguageExtension(kind, language),
          ),
          cellThemeCompartment.reconfigure(
            buildCodeLabCmTheme(theme, appearance),
          ),
          cellWrapCompartment.reconfigure(
            appearance.wordWrap ? EditorView.lineWrapping : [],
          ),
          cellTabSizeCompartment.reconfigure(
            EditorState.tabSize.of(appearance.tabSize),
          ),
        ],
      });
    }

    if (pendingClickCoordsRef.current) {
      const coords = pendingClickCoordsRef.current;
      pendingClickCoordsRef.current = null;
      requestAnimationFrame(() => {
        if (viewRef.current !== view) return;
        const pos = view.posAtCoords(coords);
        if (pos !== null) {
          view.dispatch({ selection: { anchor: pos } });
        }
        view.focus();
      });
    }

    return () => {
      if (debounceTimerRef.current !== null) {
        window.clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
        const finalDoc = view.state.doc.toString();
        liveSourceMapRef.current.set(callbacksRef.current.cellId, finalDoc);
        if (finalDoc !== lastCommittedValueRef.current) {
          lastCommittedValueRef.current = finalDoc;
          callbacksRef.current.onCommitChange(
            callbacksRef.current.cellId,
            finalDoc,
          );
        }
      }
      cachedStateRef.current = view.state;
      view.destroy();
      viewRef.current = null;
    };
    // Mount/unmount ONLY on hydration toggle or cell identity change.
    // Language, kind, and theme are hot-reconfigured via Compartment below.
  }, [hydrated, cellId]);

  // Zero-rebuild language / kind reconfiguration via Compartment
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: cellLanguageCompartment.reconfigure(
        getLanguageExtension(kind, language),
      ),
    });
  }, [kind, language]);

  // Zero-rebuild theme, typography, wrap & tabSize reconfiguration via Compartments
  useEffect(() => {
    const reconfigure = () => {
      const view = viewRef.current;
      if (!view) return;
      view.dispatch({
        effects: [
          cellThemeCompartment.reconfigure(
            buildCodeLabCmTheme(theme, appearance),
          ),
          cellWrapCompartment.reconfigure(
            appearance.wordWrap ? EditorView.lineWrapping : [],
          ),
          cellTabSizeCompartment.reconfigure(
            EditorState.tabSize.of(appearance.tabSize),
          ),
        ],
      });
    };
    reconfigure();
    window.addEventListener(THEME_PALETTE_CHANGED_EVENT, reconfigure);
    return () =>
      window.removeEventListener(THEME_PALETTE_CHANGED_EVENT, reconfigure);
  }, [theme, appearance]);

  // Sync external value changes (file switch / format / snippet insert) without clobbering fast local typing
  useEffect(() => {
    if (value === lastCommittedValueRef.current) return;
    lastCommittedValueRef.current = value;
    const view = viewRef.current;
    if (!view) return;
    const current = view.state.doc.toString();
    if (current !== value) {
      liveSourceMapRef.current.set(cellId, value);
      view.dispatch({
        changes: { from: 0, to: current.length, insert: value },
        annotations: externalSyncAnnotation.of(true),
      });
    }
  }, [cellId, liveSourceMapRef, value]);

  // Focus editor when explicitly activated
  useEffect(() => {
    if (!hydrated || !shouldFocus) return;
    const raf = requestAnimationFrame(() => {
      viewRef.current?.focus();
    });
    return () => window.cancelAnimationFrame(raf);
  }, [hydrated, shouldFocus]);

  // Bi-directional Code Logic Graph -> CodeMirror 6 precise line scroll & persistent luminous glow frame
  useEffect(() => {
    if (!highlightRange) {
      setGlowFrame(null);
      return;
    }

    const mode: 'selected' | 'hover' = highlightRange.mode ?? 'selected';
    const shouldScrollNow = highlightRange.scroll ?? mode === 'selected';
    const linesLabel =
      highlightRange.startLine === highlightRange.endLine
        ? `L${highlightRange.startLine}`
        : `L${highlightRange.startLine}-${highlightRange.endLine}`;
    const badge = highlightRange.label
      ? `${highlightRange.label} · ${linesLabel}`
      : linesLabel;

    if (!hydrated) {
      // Static pre-rendered cell fallback: scroll highlighted line cleanly into view when selected
      if (!shouldScrollNow) return;
      const raf = window.requestAnimationFrame(() => {
        const host = staticHostRef.current;
        const firstLineEl = host?.querySelector<HTMLElement>(
          '.codelab-static-line.is-lg-locate-first',
        );
        firstLineEl?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      });
      return () => window.cancelAnimationFrame(raf);
    }

    const view = viewRef.current;
    const wrapEl = wrapRef.current;
    if (!view || !wrapEl) return;

    const total = view.state.doc.lines;
    const s = Math.max(1, Math.min(total, highlightRange.startLine));
    const e = Math.max(s, Math.min(total, highlightRange.endLine));
    const startInfo = view.state.doc.line(s);
    const endInfo = view.state.doc.line(e);

    if (highlightRange.focusEditor && mode === 'selected') {
      view.dispatch({ selection: { anchor: startInfo.from } });
      view.focus();
    }

    let cancelled = false;
    const measureAndScroll = (shouldScroll: boolean) => {
      if (cancelled || viewRef.current !== view) return;
      view.requestMeasure({
        read(v) {
          const w = wrapRef.current;
          if (!w) return null;
          const getMountedLineRect = (pos: number): DOMRect | null => {
            try {
              const domRes = v.domAtPos(pos);
              const el =
                domRes.node instanceof HTMLElement
                  ? domRes.node
                  : domRes.node.parentElement;
              const lineEl = el?.closest<HTMLElement>('.cm-line');
              return lineEl ? lineEl.getBoundingClientRect() : null;
            } catch {
              return null;
            }
          };
          const startLineRect = getMountedLineRect(startInfo.from);
          const endLineRect = getMountedLineRect(endInfo.to);
          const startBlock = v.lineBlockAt(startInfo.from);
          const endBlock = v.lineBlockAt(endInfo.to);
          const contentRect = v.contentDOM.getBoundingClientRect();
          const wrapRect = w.getBoundingClientRect();

          // Exact line-edge alignment: prefer mounted .cm-line DOM rect (0px error),
          // fallback to v.documentTop + lineBlockAt (correctly includes .cm-content paddingTop).
          const exactTop = startLineRect
            ? startLineRect.top - wrapRect.top
            : v.documentTop - wrapRect.top + startBlock.top;
          const exactBottom = endLineRect
            ? endLineRect.bottom - wrapRect.top
            : v.documentTop - wrapRect.top + endBlock.bottom;

          const top = exactTop;
          const height = Math.max(18, exactBottom - exactTop);
          const left = Math.max(0, contentRect.left - wrapRect.left);
          const width = Math.max(
            120,
            Math.min(wrapRect.width - left - 4, contentRect.width - 2),
          );
          return { top, height, left, width, wrapTop: wrapRect.top };
        },
        write(measured) {
          if (cancelled || !measured) return;
          const snapHalf = (n: number) => Math.round(n * 2) / 2;
          setGlowFrame({
            top: snapHalf(measured.top),
            height: snapHalf(measured.height),
            left: snapHalf(measured.left),
            width: snapHalf(measured.width),
            badge,
            mode,
            pulseId: highlightRange.pulseId,
          });
          if (shouldScroll) {
            const scroller = wrapRef.current?.closest<HTMLElement>(
              '.codelab-cells-scroll',
            );
            if (scroller) {
              const scrollerRect = scroller.getBoundingClientRect();
              const targetAbsY =
                measured.wrapTop +
                measured.top +
                Math.min(measured.height * 0.4, 96);
              const desiredViewportY =
                scrollerRect.top + scrollerRect.height * 0.36;
              const delta = targetAbsY - desiredViewportY;
              scroller.scrollTo({
                top: Math.max(0, scroller.scrollTop + delta),
                behavior: 'smooth',
              });
            } else {
              view.dispatch({
                effects: EditorView.scrollIntoView(startInfo.from, {
                  y: 'center',
                }),
              });
            }
          }
        },
      });
    };

    // Initial measure + scroll, plus quiet re-measures after scroll/hydration settles and on resize
    measureAndScroll(shouldScrollNow);
    const settleTimer1 = window.setTimeout(() => measureAndScroll(false), 150);
    const settleTimer2 = window.setTimeout(() => measureAndScroll(false), 420);
    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(() => measureAndScroll(false));
      ro.observe(wrapEl);
    }

    return () => {
      cancelled = true;
      window.clearTimeout(settleTimer1);
      window.clearTimeout(settleTimer2);
      ro?.disconnect();
    };
  }, [hydrated, highlightRange]);

  const staticLines = useMemo(() => {
    if (hydrated) return null;
    const text = liveSourceMapRef.current.get(cellId) ?? value ?? '';
    return text.split('\n').map((line) => ({
      tokens:
        kind === 'markdown'
          ? [{ kind: 'plain' as const, text: line || ' ' }]
          : tokenizeStaticCodeLine(line, language),
    }));
  }, [cellId, hydrated, kind, language, liveSourceMapRef, value]);

  if (!hydrated && staticLines) {
    return (
      <div
        ref={staticHostRef}
        className={`codelab-static-code${appearance.showLineNumbers ? '' : ' is-no-line-numbers'}${appearance.wordWrap ? ' is-word-wrap' : ''}`}
        role="textbox"
        aria-multiline="true"
        aria-label={`${kind === 'markdown' ? 'Markdown' : language} 代码格（点击进入编辑）`}
        tabIndex={0}
        onMouseDown={(event) => {
          pendingClickCoordsRef.current = {
            x: event.clientX,
            y: event.clientY,
          };
          onRequestHydrate(cellId);
        }}
        onFocus={() => {
          onRequestHydrate(cellId);
        }}
      >
        {appearance.showLineNumbers && (
          <div className="codelab-static-gutter" aria-hidden="true">
            {staticLines.map((_, idx) => (
              <span key={idx}>{idx + 1}</span>
            ))}
          </div>
        )}
        <pre className="codelab-static-pre">
          {staticLines.map((line, idx) => {
            const lineNum = idx + 1;
            const isHighlighted = Boolean(
              highlightRange &&
              lineNum >= highlightRange.startLine &&
              lineNum <= highlightRange.endLine,
            );
            const isFirst = Boolean(
              isHighlighted &&
              highlightRange &&
              lineNum === highlightRange.startLine,
            );
            const isLast = Boolean(
              isHighlighted &&
              highlightRange &&
              lineNum === Math.min(staticLines.length, highlightRange.endLine),
            );
            const isPreview = highlightRange?.mode === 'hover';
            return (
              <div
                key={idx}
                className={`codelab-static-line${isHighlighted ? (isPreview ? ' is-lg-preview' : ' is-lg-locate') : ''}${isFirst ? ' is-lg-locate-first' : ''}${isLast ? ' is-lg-locate-last' : ''}`}
              >
                {line.tokens.map((tok, tIdx) =>
                  tok.kind === 'plain' ? (
                    <span key={tIdx}>{tok.text}</span>
                  ) : (
                    <span key={tIdx} className={`cl-tok-${tok.kind}`}>
                      {tok.text}
                    </span>
                  ),
                )}
              </div>
            );
          })}
        </pre>
      </div>
    );
  }

  return (
    <div ref={wrapRef} className="codelab-cm-wrap">
      <div ref={hostRef} className="codelab-cm-host" />
      {glowFrame && (
        <div
          key={glowFrame.pulseId}
          className={`cm-lg-glow-box${glowFrame.mode === 'hover' ? ' is-preview' : ' is-persistent'}`}
          style={{
            top: `${glowFrame.top}px`,
            left: `${glowFrame.left}px`,
            width: `${glowFrame.width}px`,
            height: `${glowFrame.height}px`,
          }}
          aria-hidden="true"
        >
          <span
            className={`cm-lg-glow-badge${glowFrame.mode === 'hover' ? ' is-preview' : ''}`}
          >
            {glowFrame.badge}
          </span>
        </div>
      )}
    </div>
  );
});
