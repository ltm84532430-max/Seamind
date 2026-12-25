import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import {
  autocompletion,
  type CompletionContext,
  type CompletionResult,
} from '@codemirror/autocomplete';
import { cpp } from '@codemirror/lang-cpp';
import { markdown } from '@codemirror/lang-markdown';
import { python } from '@codemirror/lang-python';
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language';
import {
  Annotation,
  Compartment,
  EditorState,
  RangeSet,
  RangeSetBuilder,
  RangeValue,
  StateEffect,
  StateField,
  type Extension,
} from '@codemirror/state';
import { tags } from '@lezer/highlight';
import { basicSetup, EditorView } from 'codemirror';
import type { Theme } from '../../app/app-storage';
import { ideApi } from './ide-api';
import {
  detectInteractiveCells,
  extractInteractiveCellAtLine,
  extractInteractiveCellsUpToLine,
  tokenizeMinimapLine,
  type MinimapToken,
  type MinimapTokenKind,
} from './ide-model';
import type {
  IdeDefinitionLocation,
  IdeDiagnostic,
  IdeLanguageId,
} from './ide-types';

const externalSyncAnnotation = Annotation.define<boolean>();
const languageCompartment = new Compartment();
const themeCompartment = new Compartment();

type EditorDecorationSet = Exclude<
  Parameters<typeof EditorView.decorations.of>[0],
  (...args: never[]) => unknown
>;

class DiagnosticMarkRange extends RangeValue {
  readonly widget = null;
  readonly startSide = 1;
  readonly endSide = -1;
  readonly point = false;
  readonly spec: { class: string };

  constructor(className: string) {
    super();
    this.spec = { class: className };
  }

  eq(other: RangeValue): boolean {
    return (
      other instanceof DiagnosticMarkRange &&
      other.spec.class === this.spec.class
    );
  }
}

const DIAG_ERROR_MARK = new DiagnosticMarkRange('ide-diag-error');
const DIAG_WARN_MARK = new DiagnosticMarkRange('ide-diag-warning');
const DIAG_INFO_MARK = new DiagnosticMarkRange('ide-diag-info');

const setDiagnosticsEffect = StateEffect.define<IdeDiagnostic[]>();

const diagnosticsField = StateField.define<EditorDecorationSet>({
  create() {
    return RangeSet.empty as unknown as EditorDecorationSet;
  },
  update(decos, tr) {
    for (const eff of tr.effects) {
      if (eff.is(setDiagnosticsEffect)) {
        const builder = new RangeSetBuilder<RangeValue>();
        const doc = tr.state.doc;
        const marks: { from: number; to: number; severity: string }[] = [];
        for (const diag of eff.value) {
          if (diag.line < 1 || diag.line > doc.lines) continue;
          const startLine = doc.line(diag.line);
          const endLine = doc.line(
            Math.max(diag.line, Math.min(doc.lines, diag.endLine || diag.line)),
          );
          const from = Math.min(
            startLine.to,
            startLine.from + Math.max(0, diag.column - 1),
          );
          let to = Math.min(
            endLine.to,
            endLine.from + Math.max(0, (diag.endColumn || diag.column + 1) - 1),
          );
          if (to <= from) {
            to = Math.min(startLine.to, from + 1);
          }
          if (to > from) {
            marks.push({ from, to, severity: diag.severity });
          }
        }
        marks.sort((a, b) => a.from - b.from || a.to - b.to);
        for (const m of marks) {
          const mark =
            m.severity === 'error'
              ? DIAG_ERROR_MARK
              : m.severity === 'warning'
                ? DIAG_WARN_MARK
                : DIAG_INFO_MARK;
          builder.add(m.from, m.to, mark);
        }
        return builder.finish() as unknown as EditorDecorationSet;
      }
    }
    return decos.map(tr.changes);
  },
  provide: (f) => EditorView.decorations.from(f),
});

export interface IdeJumpRequest {
  line: number;
  column?: number;
  nonce: number;
}

export interface IdeCodeEditorProps {
  fileKey: string;
  projectRoot?: string;
  relativePath?: string;
  value: string;
  language: IdeLanguageId;
  theme: Theme;
  diagnostics?: IdeDiagnostic[];
  lspEnabled?: boolean;
  readOnly?: boolean;
  showMinimap?: boolean;
  jumpRequest?: IdeJumpRequest | null;
  onChange: (nextValue: string) => void;
  onSave?: (latestValue: string) => void;
  onFormat?: () => void;
  onCursorChange?: (line: number, column: number) => void;
  onFocus?: () => void;
  onGotoDefinition?: (loc: IdeDefinitionLocation) => void;
  onRunInteractiveCode?: (title: string, code: string) => void;
}

function buildLanguageExtension(language: IdeLanguageId): Extension {
  switch (language) {
    case 'python':
      return python();
    case 'cpp':
    case 'c':
    case 'cuda':
      return cpp();
    case 'markdown':
      return markdown();
    default:
      return [];
  }
}

function buildIdeHighlightStyle(): HighlightStyle {
  return HighlightStyle.define([
    {
      tag: [tags.keyword, tags.controlKeyword, tags.definitionKeyword],
      color: 'var(--ui-syntax-kw, #7c3aed)',
      fontWeight: '600',
    },
    {
      tag: [tags.string, tags.special(tags.string)],
      color: 'var(--ui-syntax-str, #0f766e)',
    },
    {
      tag: [tags.number, tags.bool, tags.atom, tags.null],
      color: 'var(--ui-syntax-num, #b45309)',
    },
    {
      tag: [tags.comment, tags.lineComment, tags.blockComment],
      color: 'var(--ui-syntax-comment, #64748b)',
      fontStyle: 'italic',
    },
    {
      tag: [
        tags.function(tags.variableName),
        tags.function(tags.propertyName),
        tags.definition(tags.variableName),
      ],
      color: 'var(--ui-syntax-fn, #2563eb)',
    },
    {
      tag: [tags.typeName, tags.className, tags.namespace],
      color: 'var(--ui-syntax-type, #0d9488)',
    },
    {
      tag: [tags.operator, tags.punctuation],
      color: 'var(--ui-ink-secondary, #475569)',
    },
  ]);
}

function buildIdeEditorTheme(theme: Theme): Extension {
  const isDark = theme !== 'light';
  return EditorView.theme(
    {
      '&': {
        height: '100%',
        fontSize: '13px',
        backgroundColor: 'var(--ui-surface-canvas)',
        color: 'var(--ui-ink-primary)',
        fontFamily:
          "var(--font-mono, 'JetBrains Mono', 'Cascadia Code', Consolas, monospace)",
      },
      '.cm-scroller': {
        overflow: 'auto',
        fontFamily:
          "var(--font-mono, 'JetBrains Mono', 'Cascadia Code', Consolas, monospace)",
        lineHeight: '1.6',
      },
      '.cm-content': {
        padding: '10px 0 60px 0',
        caretColor: 'var(--ui-accent-solid)',
      },
      '.cm-line': {
        padding: '0 14px 0 10px',
      },
      '.cm-gutters': {
        backgroundColor: 'var(--ui-surface-canvas)',
        color: 'var(--ui-ink-muted)',
        borderRight: '1px solid var(--ui-border-subtle)',
        minWidth: '46px',
      },
      '.cm-activeLineGutter': {
        backgroundColor: 'var(--ui-surface-hover)',
        color: 'var(--ui-ink-primary)',
        fontWeight: '600',
      },
      '.cm-activeLine': {
        backgroundColor:
          'color-mix(in srgb, var(--ui-accent-solid) 6%, transparent)',
      },
      '.cm-cursor, .cm-dropCursor': {
        borderLeftColor: 'var(--ui-accent-solid)',
        borderLeftWidth: '1.8px',
      },
      '&.cm-focused .cm-selectionBackground, .cm-selectionBackground': {
        backgroundColor:
          'color-mix(in srgb, var(--ui-accent-solid) 20%, transparent)',
      },
    },
    { dark: isDark },
  );
}

interface HoverPopupState {
  x: number;
  y: number;
  diags: IdeDiagnostic[];
  docText: string;
}

const MINIMAP_LINE_PITCH = 2.6;
const MINIMAP_PAD_TOP = 6;
const MINIMAP_MAX_LINES = 6000;

export const IdeCodeEditor = memo(function IdeCodeEditor({
  fileKey,
  projectRoot,
  relativePath,
  value,
  language,
  theme,
  diagnostics = [],
  lspEnabled = false,
  readOnly = false,
  showMinimap = true,
  jumpRequest,
  onChange,
  onSave,
  onFormat,
  onCursorChange,
  onFocus,
  onGotoDefinition,
  onRunInteractiveCode,
}: IdeCodeEditorProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<EditorView | null>(null);
  const minimapCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const minimapWrapRef = useRef<HTMLDivElement | null>(null);
  const minimapSliderRef = useRef<HTMLDivElement | null>(null);
  const minimapDraggingRef = useRef(false);
  const canvasDimsRef = useRef<{ w: number; h: number; dpr: number }>({
    w: 0,
    h: 0,
    dpr: 0,
  });

  // Zero-React-re-render hot refs for scroll, cursor, minimap tokens & RAF scheduling
  const scrollMetricsRef = useRef({
    scrollTop: 0,
    scrollHeight: 1,
    clientHeight: 1,
  });
  const cursorLineRef = useRef(1);
  const tokenizedLinesRef = useRef<MinimapToken[][]>([]);
  const totalLinesRef = useRef(1);
  const minimapRafRef = useRef<number | null>(null);
  const tokenizeTimerRef = useRef<number | null>(null);
  const changeEmitTimerRef = useRef<number | null>(null);
  const cursorEmitTimerRef = useRef<number | null>(null);
  const pendingDocValueRef = useRef<string | null>(null);
  const lastEmittedValueRef = useRef(value);
  const hoverTimerRef = useRef<number | null>(null);
  const hoverSeqRef = useRef(0);

  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const onSaveRef = useRef(onSave);
  onSaveRef.current = onSave;
  const onFormatRef = useRef(onFormat);
  onFormatRef.current = onFormat;
  const onCursorChangeRef = useRef(onCursorChange);
  onCursorChangeRef.current = onCursorChange;
  const onFocusRef = useRef(onFocus);
  onFocusRef.current = onFocus;
  const onGotoDefRef = useRef(onGotoDefinition);
  onGotoDefRef.current = onGotoDefinition;
  const onRunInteractiveRef = useRef(onRunInteractiveCode);
  onRunInteractiveRef.current = onRunInteractiveCode;

  const projectRootRef = useRef(projectRoot);
  projectRootRef.current = projectRoot;
  const relativePathRef = useRef(relativePath);
  relativePathRef.current = relativePath;
  const languageRef = useRef(language);
  languageRef.current = language;
  const lspEnabledRef = useRef(lspEnabled);
  lspEnabledRef.current = lspEnabled;
  const diagnosticsRef = useRef(diagnostics);
  diagnosticsRef.current = diagnostics;
  const themeRef = useRef(theme);
  themeRef.current = theme;
  const showMinimapRef = useRef(showMinimap);
  showMinimapRef.current = showMinimap;
  const isPythonRef = useRef(language === 'python');
  isPythonRef.current = language === 'python';

  const [cursorLineForCells, setCursorLineForCells] = useState(1);
  const [hoverPopup, setHoverPopup] = useState<HoverPopupState | null>(null);

  const highlightStyle = useMemo(() => buildIdeHighlightStyle(), []);

  const interactiveCells = useMemo(
    () => (language === 'python' ? detectInteractiveCells(value) : []),
    [language, value],
  );
  const hasInteractiveCellsRef = useRef(interactiveCells.length > 0);
  hasInteractiveCellsRef.current = interactiveCells.length > 0;

  const computeMinimapGeometry = useCallback(() => {
    const sm = scrollMetricsRef.current;
    const totalLines = Math.max(1, totalLinesRef.current);
    const totalContentH = totalLines * MINIMAP_LINE_PITCH;
    const viewH = Math.max(120, sm.clientHeight);
    const usableH = Math.max(60, viewH - MINIMAP_PAD_TOP * 2);
    const maxEditorScroll = Math.max(0, sm.scrollHeight - sm.clientHeight);
    const scrollRatio =
      maxEditorScroll > 0 ? sm.scrollTop / maxEditorScroll : 0;
    const maxMinimapScroll = Math.max(0, totalContentH - usableH);
    const minimapScrollY = scrollRatio * maxMinimapScroll;
    const visibleLineRatio =
      sm.scrollHeight > 0 ? Math.min(1, sm.clientHeight / sm.scrollHeight) : 1;
    const sliderHeight = Math.max(
      18,
      Math.min(usableH, totalContentH * visibleLineRatio),
    );
    const sliderTop =
      MINIMAP_PAD_TOP +
      scrollRatio *
        Math.max(0, Math.min(totalContentH, usableH) - sliderHeight);

    return {
      totalLines,
      totalContentH,
      usableH,
      minimapScrollY,
      sliderTop,
      sliderHeight,
    };
  }, []);

  const drawMinimapNow = useCallback(() => {
    if (!showMinimapRef.current) return;
    const canvas = minimapCanvasRef.current;
    const wrap = minimapWrapRef.current;
    if (!canvas || !wrap) return;

    const geom = computeMinimapGeometry();
    const slider = minimapSliderRef.current;
    if (slider) {
      slider.style.transform = `translate3d(0, ${geom.sliderTop}px, 0)`;
      slider.style.height = `${geom.sliderHeight}px`;
    }

    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const width = wrap.clientWidth || 104;
    const height = wrap.clientHeight || 400;
    if (width <= 0 || height <= 0) return;

    // Only reallocate GPU canvas buffer when dimensions actually change!
    const dims = canvasDimsRef.current;
    if (dims.w !== width || dims.h !== height || dims.dpr !== dpr) {
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      canvasDimsRef.current = { w: width, h: height, dpr };
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);

    const isDark = themeRef.current !== 'light';
    const palette: Record<MinimapTokenKind, string> = isDark
      ? {
          keyword: 'rgba(192, 132, 252, 0.88)',
          string: 'rgba(251, 146, 60, 0.82)',
          comment: 'rgba(100, 145, 115, 0.62)',
          number: 'rgba(163, 230, 53, 0.82)',
          type: 'rgba(56, 189, 248, 0.86)',
          function: 'rgba(250, 204, 21, 0.86)',
          ident: 'rgba(196, 214, 238, 0.68)',
          punct: 'rgba(148, 163, 184, 0.45)',
        }
      : {
          keyword: 'rgba(124, 58, 237, 0.82)',
          string: 'rgba(15, 118, 110, 0.78)',
          comment: 'rgba(100, 116, 139, 0.48)',
          number: 'rgba(180, 83, 9, 0.78)',
          type: 'rgba(2, 132, 199, 0.82)',
          function: 'rgba(37, 99, 235, 0.8)',
          ident: 'rgba(30, 41, 59, 0.56)',
          punct: 'rgba(100, 116, 139, 0.42)',
        };

    const { minimapScrollY, totalLines } = geom;
    const tokensByLine = tokenizedLinesRef.current;
    const codeAreaLeft = 6;
    const rulerWidth = 10;
    const maxCodeX = width - rulerWidth - 3;
    const charW = 0.86;
    const glyphH = 1.55;

    const firstVisibleLine = Math.max(
      0,
      Math.floor((minimapScrollY - MINIMAP_PAD_TOP) / MINIMAP_LINE_PITCH),
    );
    const lastVisibleLine = Math.min(
      tokensByLine.length - 1,
      Math.ceil((minimapScrollY + height) / MINIMAP_LINE_PITCH),
    );

    const curLine = cursorLineRef.current;
    const curY =
      MINIMAP_PAD_TOP + (curLine - 1) * MINIMAP_LINE_PITCH - minimapScrollY;
    if (curY >= 0 && curY <= height) {
      ctx.fillStyle = isDark
        ? 'rgba(148, 163, 184, 0.14)'
        : 'rgba(15, 118, 110, 0.08)';
      ctx.fillRect(0, curY - 0.5, width - rulerWidth, MINIMAP_LINE_PITCH + 1);
    }

    for (let i = firstVisibleLine; i <= lastVisibleLine; i += 1) {
      const tokens = tokensByLine[i];
      if (!tokens || tokens.length === 0) continue;
      const y = MINIMAP_PAD_TOP + i * MINIMAP_LINE_PITCH - minimapScrollY;
      if (y < -MINIMAP_LINE_PITCH || y > height) continue;

      for (const tok of tokens) {
        const x = codeAreaLeft + tok.start * charW;
        if (x >= maxCodeX) break;
        const w = Math.min(maxCodeX - x, Math.max(1.1, tok.length * charW));
        ctx.fillStyle = palette[tok.kind];
        ctx.fillRect(x, y, w, glyphH);
      }
    }

    // Far-right VS Code Overview Ruler track (cursor + diagnostics)
    const rulerX = width - rulerWidth + 1;
    ctx.fillStyle = isDark
      ? 'rgba(255, 255, 255, 0.04)'
      : 'rgba(15, 23, 42, 0.03)';
    ctx.fillRect(rulerX - 1, 0, 1, height);

    const rulerCursorY =
      MINIMAP_PAD_TOP +
      ((curLine - 1) / totalLines) * Math.max(1, height - MINIMAP_PAD_TOP * 2);
    ctx.fillStyle = isDark
      ? 'rgba(226, 232, 240, 0.72)'
      : 'rgba(15, 118, 110, 0.65)';
    ctx.fillRect(rulerX, Math.max(2, rulerCursorY - 1), rulerWidth - 3, 2);

    for (const d of diagnosticsRef.current) {
      const dy =
        MINIMAP_PAD_TOP +
        ((d.line - 1) / totalLines) * Math.max(1, height - MINIMAP_PAD_TOP * 2);
      ctx.fillStyle =
        d.severity === 'error'
          ? 'rgba(239, 68, 68, 0.92)'
          : 'rgba(245, 158, 11, 0.88)';
      ctx.fillRect(rulerX, Math.max(2, dy - 1), rulerWidth - 3, 2.5);
    }
  }, [computeMinimapGeometry]);

  const scheduleMinimapDraw = useCallback(() => {
    if (!showMinimapRef.current) return;
    if (minimapRafRef.current !== null) return;
    minimapRafRef.current = window.requestAnimationFrame(() => {
      minimapRafRef.current = null;
      drawMinimapNow();
    });
  }, [drawMinimapNow]);

  const refreshMinimapTokens = useCallback(
    (docText: string) => {
      if (!showMinimapRef.current) return;
      const split = docText.split('\n');
      totalLinesRef.current = Math.max(1, split.length);
      const cap = Math.min(split.length, MINIMAP_MAX_LINES);
      const next: MinimapToken[][] = new Array(cap);
      for (let i = 0; i < cap; i += 1) {
        next[i] = tokenizeMinimapLine(split[i], 112);
      }
      tokenizedLinesRef.current = next;
      scheduleMinimapDraw();
    },
    [scheduleMinimapDraw],
  );

  const scheduleMinimapTokenize = useCallback(
    (docText: string, immediate = false) => {
      if (tokenizeTimerRef.current !== null) {
        window.clearTimeout(tokenizeTimerRef.current);
        tokenizeTimerRef.current = null;
      }
      if (immediate) {
        refreshMinimapTokens(docText);
        return;
      }
      tokenizeTimerRef.current = window.setTimeout(() => {
        tokenizeTimerRef.current = null;
        refreshMinimapTokens(docText);
      }, 180);
    },
    [refreshMinimapTokens],
  );

  const flushPendingChange = useCallback(() => {
    if (changeEmitTimerRef.current !== null) {
      window.clearTimeout(changeEmitTimerRef.current);
      changeEmitTimerRef.current = null;
    }
    if (pendingDocValueRef.current !== null) {
      const nextVal = pendingDocValueRef.current;
      pendingDocValueRef.current = null;
      lastEmittedValueRef.current = nextVal;
      onChangeRef.current(nextVal);
    }
  }, []);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    lastEmittedValueRef.current = value;
    pendingDocValueRef.current = null;
    cursorLineRef.current = 1;
    canvasDimsRef.current = { w: 0, h: 0, dpr: 0 };

    const triggerGotoDefAtPos = (view: EditorView, pos: number) => {
      const root = projectRootRef.current;
      const rel = relativePathRef.current;
      if (!root || !rel || !lspEnabledRef.current) return;
      const lineObj = view.state.doc.lineAt(pos);
      void ideApi
        .lspDefinition({
          root,
          relativePath: rel,
          language: languageRef.current,
          line: lineObj.number,
          character: pos - lineObj.from + 1,
        })
        .then((loc) => {
          if (loc) onGotoDefRef.current?.(loc);
        })
        .catch(() => {});
    };

    const lspCompletionSource = async (
      context: CompletionContext,
    ): Promise<CompletionResult | null> => {
      const root = projectRootRef.current;
      const rel = relativePathRef.current;
      if (!root || !rel || !lspEnabledRef.current) return null;
      const word = context.matchBefore(/[\w$]+/);
      const isDot =
        context.pos > 0 &&
        context.state.sliceDoc(context.pos - 1, context.pos) === '.';
      if (!context.explicit && !isDot && (!word || word.text.length < 2)) {
        return null;
      }
      const lineObj = context.state.doc.lineAt(context.pos);
      try {
        const items = await ideApi.lspComplete({
          root,
          relativePath: rel,
          language: languageRef.current,
          line: lineObj.number,
          character: context.pos - lineObj.from + 1,
        });
        if (!items.length) return null;
        return {
          from: word ? word.from : context.pos,
          options: items.map((item) => ({
            label: item.label,
            type: item.kind,
            detail: item.detail ?? undefined,
            info: item.documentation ?? undefined,
            apply: item.insertText ?? item.label,
          })),
        };
      } catch {
        return null;
      }
    };

    const updateListener = EditorView.updateListener.of((update) => {
      if (update.docChanged) {
        const isExternal = update.transactions.some((tr) =>
          tr.annotation(externalSyncAnnotation),
        );
        if (!isExternal) {
          const docText = update.state.doc.toString();
          pendingDocValueRef.current = docText;
          scheduleMinimapTokenize(docText, false);
          if (changeEmitTimerRef.current !== null) {
            window.clearTimeout(changeEmitTimerRef.current);
          }
          changeEmitTimerRef.current = window.setTimeout(() => {
            changeEmitTimerRef.current = null;
            if (pendingDocValueRef.current !== null) {
              const nextVal = pendingDocValueRef.current;
              pendingDocValueRef.current = null;
              lastEmittedValueRef.current = nextVal;
              onChangeRef.current(nextVal);
            }
          }, 140);
        }
      }
      if (update.selectionSet || update.docChanged) {
        const pos = update.state.selection.main.head;
        const lineObj = update.state.doc.lineAt(pos);
        const lineNum = lineObj.number;
        const colNum = pos - lineObj.from + 1;
        cursorLineRef.current = lineNum;
        scheduleMinimapDraw();

        if (hasInteractiveCellsRef.current) {
          setCursorLineForCells(lineNum);
        }
        if (cursorEmitTimerRef.current !== null) {
          window.clearTimeout(cursorEmitTimerRef.current);
        }
        cursorEmitTimerRef.current = window.setTimeout(() => {
          cursorEmitTimerRef.current = null;
          onCursorChangeRef.current?.(lineNum, colNum);
        }, 70);
      }
      if (update.focusChanged && update.view.hasFocus) {
        onFocusRef.current?.();
      }
    });

    const domHandlers = EditorView.domEventHandlers({
      keydown: (event, view) => {
        if (
          (event.ctrlKey || event.metaKey) &&
          event.key.toLowerCase() === 's'
        ) {
          event.preventDefault();
          const latest = view.state.doc.toString();
          pendingDocValueRef.current = null;
          if (changeEmitTimerRef.current !== null) {
            window.clearTimeout(changeEmitTimerRef.current);
            changeEmitTimerRef.current = null;
          }
          if (latest !== lastEmittedValueRef.current) {
            lastEmittedValueRef.current = latest;
            onChangeRef.current(latest);
          }
          onSaveRef.current?.(latest);
          return true;
        }
        if (event.shiftKey && event.altKey && event.key.toLowerCase() === 'f') {
          event.preventDefault();
          flushPendingChange();
          onFormatRef.current?.();
          return true;
        }
        if (event.key === 'F12') {
          event.preventDefault();
          triggerGotoDefAtPos(view, view.state.selection.main.head);
          return true;
        }
        if (
          event.shiftKey &&
          event.key === 'Enter' &&
          !event.ctrlKey &&
          !event.metaKey &&
          !event.altKey &&
          isPythonRef.current &&
          onRunInteractiveRef.current
        ) {
          event.preventDefault();
          const sel = view.state.selection.main;
          if (!sel.empty) {
            const selectedCode = view.state.sliceDoc(sel.from, sel.to);
            const startLn = view.state.doc.lineAt(sel.from).number;
            onRunInteractiveRef.current(`选中代码 (L${startLn})`, selectedCode);
          } else {
            const lineNum = view.state.doc.lineAt(sel.head).number;
            const cell = extractInteractiveCellAtLine(
              view.state.doc.toString(),
              lineNum,
            );
            onRunInteractiveRef.current(cell.title, cell.code);
          }
          return true;
        }
        return false;
      },
      mousedown: (event, view) => {
        setHoverPopup(null);
        if ((event.ctrlKey || event.metaKey) && event.button === 0) {
          const pos = view.posAtCoords({
            x: event.clientX,
            y: event.clientY,
          });
          if (pos !== null) {
            event.preventDefault();
            triggerGotoDefAtPos(view, pos);
            return true;
          }
        }
        return false;
      },
      mousemove: (event, view) => {
        if (hoverTimerRef.current !== null) {
          window.clearTimeout(hoverTimerRef.current);
          hoverTimerRef.current = null;
        }
        const cx = event.clientX;
        const cy = event.clientY;
        hoverTimerRef.current = window.setTimeout(() => {
          hoverTimerRef.current = null;
          const pos = view.posAtCoords({ x: cx, y: cy });
          if (pos === null) {
            setHoverPopup(null);
            return;
          }
          const lineObj = view.state.doc.lineAt(pos);
          const col = pos - lineObj.from + 1;
          const ch = view.state.sliceDoc(
            pos,
            Math.min(view.state.doc.length, pos + 1),
          );
          const diags = diagnosticsRef.current.filter(
            (d) => d.line === lineObj.number,
          );
          const root = projectRootRef.current;
          const rel = relativePathRef.current;
          const isWordChar = /[\w$]/.test(ch);

          if (root && rel && lspEnabledRef.current && isWordChar) {
            const seq = ++hoverSeqRef.current;
            void ideApi
              .lspHover({
                root,
                relativePath: rel,
                language: languageRef.current,
                line: lineObj.number,
                character: col,
              })
              .then((res) => {
                if (seq !== hoverSeqRef.current) return;
                const docText = res?.contents ?? '';
                if (diags.length === 0 && !docText) {
                  setHoverPopup(null);
                  return;
                }
                setHoverPopup({ x: cx, y: cy, diags, docText });
              })
              .catch(() => {
                if (seq !== hoverSeqRef.current) return;
                if (diags.length > 0) {
                  setHoverPopup({ x: cx, y: cy, diags, docText: '' });
                } else {
                  setHoverPopup(null);
                }
              });
          } else if (diags.length > 0) {
            setHoverPopup({ x: cx, y: cy, diags, docText: '' });
          } else {
            setHoverPopup(null);
          }
        }, 520);
        return false;
      },
      mouseleave: () => {
        hoverSeqRef.current += 1;
        if (hoverTimerRef.current !== null) {
          window.clearTimeout(hoverTimerRef.current);
          hoverTimerRef.current = null;
        }
        setHoverPopup(null);
        return false;
      },
    });

    const state = EditorState.create({
      doc: value,
      extensions: [
        basicSetup,
        EditorState.tabSize.of(4),
        EditorState.readOnly.of(readOnly),
        EditorView.editable.of(!readOnly),
        syntaxHighlighting(highlightStyle),
        languageCompartment.of(buildLanguageExtension(language)),
        themeCompartment.of(buildIdeEditorTheme(theme)),
        diagnosticsField,
        autocompletion({ override: [lspCompletionSource] }),
        updateListener,
        domHandlers,
      ],
    });

    const view = new EditorView({ state, parent: host });
    viewRef.current = view;

    const scroller = view.scrollDOM;
    const syncScrollRefAndPaint = () => {
      scrollMetricsRef.current = {
        scrollTop: scroller.scrollTop,
        scrollHeight: Math.max(1, scroller.scrollHeight),
        clientHeight: Math.max(1, scroller.clientHeight),
      };
      scheduleMinimapDraw();
    };
    syncScrollRefAndPaint();
    scheduleMinimapTokenize(value, true);

    scroller.addEventListener('scroll', syncScrollRefAndPaint, {
      passive: true,
    });
    const ro = new ResizeObserver(syncScrollRefAndPaint);
    ro.observe(scroller);

    return () => {
      flushPendingChange();
      hoverSeqRef.current += 1;
      if (hoverTimerRef.current !== null) {
        window.clearTimeout(hoverTimerRef.current);
        hoverTimerRef.current = null;
      }
      if (tokenizeTimerRef.current !== null) {
        window.clearTimeout(tokenizeTimerRef.current);
        tokenizeTimerRef.current = null;
      }
      if (cursorEmitTimerRef.current !== null) {
        window.clearTimeout(cursorEmitTimerRef.current);
        cursorEmitTimerRef.current = null;
      }
      if (minimapRafRef.current !== null) {
        window.cancelAnimationFrame(minimapRafRef.current);
        minimapRafRef.current = null;
      }
      ro.disconnect();
      scroller.removeEventListener('scroll', syncScrollRefAndPaint);
      view.destroy();
      viewRef.current = null;
    };
  }, [fileKey, readOnly]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    if (value === lastEmittedValueRef.current) return;
    const cur = view.state.doc.toString();
    if (cur === value) return;
    lastEmittedValueRef.current = value;
    view.dispatch({
      changes: { from: 0, to: cur.length, insert: value },
      annotations: externalSyncAnnotation.of(true),
    });
    scheduleMinimapTokenize(value, true);
  }, [scheduleMinimapTokenize, value]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({ effects: setDiagnosticsEffect.of(diagnostics) });
    scheduleMinimapDraw();
  }, [diagnostics, scheduleMinimapDraw]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: languageCompartment.reconfigure(
        buildLanguageExtension(language),
      ),
    });
  }, [language]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: themeCompartment.reconfigure(buildIdeEditorTheme(theme)),
    });
    scheduleMinimapDraw();
  }, [scheduleMinimapDraw, theme]);

  useEffect(() => {
    if (showMinimap) {
      const view = viewRef.current;
      scheduleMinimapTokenize(view ? view.state.doc.toString() : value, true);
    }
  }, [scheduleMinimapTokenize, showMinimap]);

  useEffect(() => {
    if (!jumpRequest) return;
    const view = viewRef.current;
    if (!view) return;
    const totalLines = view.state.doc.lines;
    const targetLine = Math.max(1, Math.min(totalLines, jumpRequest.line));
    const lineInfo = view.state.doc.line(targetLine);
    const colOffset = Math.max(
      0,
      Math.min(lineInfo.length, (jumpRequest.column ?? 1) - 1),
    );
    const pos = lineInfo.from + colOffset;
    view.dispatch({
      selection: { anchor: pos },
      effects: EditorView.scrollIntoView(pos, { y: 'center' }),
    });
    view.focus();
  }, [jumpRequest]);

  const scrollEditorFromMinimap = useCallback(
    (clientY: number) => {
      const view = viewRef.current;
      const wrap = minimapWrapRef.current;
      if (!view || !wrap) return;
      const rect = wrap.getBoundingClientRect();
      const localY = clientY - rect.top;
      const { usableH, totalContentH, sliderHeight } = computeMinimapGeometry();
      const trackSpan = Math.max(
        1,
        Math.min(totalContentH, usableH) - sliderHeight,
      );
      const ratio = Math.max(
        0,
        Math.min(1, (localY - MINIMAP_PAD_TOP - sliderHeight / 2) / trackSpan),
      );
      const scroller = view.scrollDOM;
      const maxScroll = Math.max(
        0,
        scroller.scrollHeight - scroller.clientHeight,
      );
      scroller.scrollTop = ratio * maxScroll;
    },
    [computeMinimapGeometry],
  );

  const handleMinimapPointerDown = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      if (e.button !== 0) return;
      minimapDraggingRef.current = true;
      e.currentTarget.setPointerCapture(e.pointerId);
      scrollEditorFromMinimap(e.clientY);
    },
    [scrollEditorFromMinimap],
  );

  const handleMinimapPointerMove = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      if (!minimapDraggingRef.current) return;
      scrollEditorFromMinimap(e.clientY);
    },
    [scrollEditorFromMinimap],
  );

  const handleMinimapPointerUp = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      minimapDraggingRef.current = false;
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    },
    [],
  );

  return (
    <div className="ide-editor-column">
      {interactiveCells.length > 0 && onRunInteractiveCode && (
        <div
          className="ide-codelens-strip"
          role="toolbar"
          aria-label="# %% 交互区块"
        >
          <span className="ide-codelens-strip-label"># %%</span>
          <div className="ide-codelens-chips">
            {interactiveCells.map((cell) => {
              const isHere =
                cursorLineForCells >= cell.startLine &&
                cursorLineForCells <= cell.endLine;
              return (
                <div
                  key={cell.index}
                  className={`ide-codelens-chip${isHere ? ' is-current' : ''}`}
                >
                  <button
                    type="button"
                    className="ide-codelens-btn is-run"
                    title={`运行第 ${cell.index} 块：${cell.title} (L${cell.startLine}–${cell.endLine})`}
                    onClick={() => {
                      const docText =
                        viewRef.current?.state.doc.toString() ?? value;
                      const extracted = extractInteractiveCellAtLine(
                        docText,
                        cell.startLine,
                      );
                      onRunInteractiveCode(extracted.title, extracted.code);
                    }}
                  >
                    ▶ {cell.title}
                  </button>
                  <button
                    type="button"
                    className="ide-codelens-btn"
                    title="运行至本块（包含上方所有前置代码）"
                    onClick={() => {
                      const docText =
                        viewRef.current?.state.doc.toString() ?? value;
                      const upTo = extractInteractiveCellsUpToLine(
                        docText,
                        cell.startLine,
                      );
                      onRunInteractiveCode(upTo.title, upTo.code);
                    }}
                  >
                    ↑
                  </button>
                </div>
              );
            })}
          </div>
          <span className="ide-codelens-title">Shift+Enter 运行当前块</span>
        </div>
      )}

      <div className="ide-editor-surface">
        <div ref={hostRef} className="ide-cm-host" />
        {showMinimap && (
          <div
            ref={minimapWrapRef}
            className="ide-minimap"
            aria-hidden="true"
            onPointerDown={handleMinimapPointerDown}
            onPointerMove={handleMinimapPointerMove}
            onPointerUp={handleMinimapPointerUp}
            onPointerCancel={handleMinimapPointerUp}
          >
            <canvas ref={minimapCanvasRef} className="ide-minimap-canvas" />
            <div ref={minimapSliderRef} className="ide-minimap-slider" />
          </div>
        )}
      </div>

      {hoverPopup && (
        <div
          className="ide-hover-floating"
          style={{
            left: Math.min(hoverPopup.x + 12, window.innerWidth - 460),
            top: Math.max(12, hoverPopup.y - 16),
          }}
        >
          {hoverPopup.diags.slice(0, 3).map((d, i) => (
            <div key={i} className={`ide-hover-diag is-${d.severity}`}>
              [{d.source}
              {d.code ? ` ${d.code}` : ''}] {d.message}
            </div>
          ))}
          {hoverPopup.docText && (
            <pre className="ide-hover-doc">
              {hoverPopup.docText.slice(0, 900)}
            </pre>
          )}
        </div>
      )}
    </div>
  );
});
