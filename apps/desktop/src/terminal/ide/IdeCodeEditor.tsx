import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language';
import {
  Annotation,
  Compartment,
  EditorState,
  MapMode,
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
import { THEME_PALETTE_CHANGED_EVENT } from '../../ui/theme-engine';
import {
  resolveCodeLabFontFamilyCss,
  resolveCodeLabPalette,
  useCodeLabAppearance,
  type CodeLabEditorAppearance,
} from '../codelab-appearance';
import { createIdeCompletionExtension } from './completions/engine';
import { ideApi } from './ide-api';
import {
  countSelectedChars,
  createIdeBracketErgonomicsExtension,
} from './ide-editor-ergonomics';
import { buildIdeLanguageExtension } from './ide-languages';
import {
  computeDualPageLineRanges,
  computeDualPageLinesPerPage,
  computeDualPageOffset,
  computeDualPageTailPadding,
  syncScrollFromPrimary,
  syncScrollFromSecondary,
} from './ide-dual-page';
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
  IdeWorkspaceSymbol,
} from './ide-types';
import type { IdeLogicCodeHighlight } from './logic-flow/IdeLogicFlowCanvas';

const externalSyncAnnotation = Annotation.define<boolean>();
const dualSyncAnnotation = Annotation.define<boolean>();
const languageCompartment = new Compartment();
const themeCompartment = new Compartment();
const wrapCompartment = new Compartment();
const tabSizeCompartment = new Compartment();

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

class LogicLineRange extends RangeValue {
  readonly widget = null;
  readonly spec: { class: string };

  constructor(className: string) {
    super();
    this.startSide = -2e8;
    this.endSide = -2e8;
    this.point = true;
    this.mapMode = MapMode.TrackBefore;
    this.spec = { class: className };
  }

  get heightRelevant(): boolean {
    return false;
  }

  hasHeight(): boolean {
    return false;
  }

  override eq(other: RangeValue): boolean {
    return (
      other instanceof LogicLineRange && this.spec.class === other.spec.class
    );
  }
}

const LOGIC_LINE_SELECTED = new LogicLineRange('ide-logic-line-selected');
const LOGIC_LINE_HOVER = new LogicLineRange('ide-logic-line-hover');

const setLogicHighlightEffect =
  StateEffect.define<IdeLogicCodeHighlight | null>();

const logicHighlightField = StateField.define<EditorDecorationSet>({
  create() {
    return RangeSet.empty as unknown as EditorDecorationSet;
  },
  update(decos, tr) {
    for (const eff of tr.effects) {
      if (eff.is(setLogicHighlightEffect)) {
        const hl = eff.value;
        if (!hl || tr.state.doc.lines === 0) {
          return RangeSet.empty as unknown as EditorDecorationSet;
        }
        const doc = tr.state.doc;
        const startLine = Math.max(
          1,
          Math.min(doc.lines, Math.floor(hl.startLine)),
        );
        const endLine = Math.max(
          startLine,
          Math.min(doc.lines, Math.floor(hl.endLine)),
        );
        const deco =
          hl.mode === 'selected' ? LOGIC_LINE_SELECTED : LOGIC_LINE_HOVER;
        const builder = new RangeSetBuilder<RangeValue>();
        for (let ln = startLine; ln <= endLine; ln += 1) {
          const line = doc.line(ln);
          builder.add(line.from, line.from, deco);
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
  /** When false, scrolls without stealing keyboard focus (default true). */
  focus?: boolean;
}

export interface IdeCodeEditorProps {
  studioViews?: Map<EditorView, { fileKey: string; flush: () => void }>;
  fileKey: string;
  projectRoot?: string;
  relativePath?: string;
  value: string;
  language: IdeLanguageId;
  theme: Theme;
  diagnostics?: IdeDiagnostic[];
  workspaceSymbols?: readonly IdeWorkspaceSymbol[];
  lspEnabled?: boolean;
  readOnly?: boolean;
  showMinimap?: boolean;
  dualPage?: boolean;
  jumpRequest?: IdeJumpRequest | null;
  logicHighlight?: IdeLogicCodeHighlight | null;
  focusNonce?: number;
  onChange: (nextValue: string) => void;
  onSave?: (latestValue: string) => void;
  onFormat?: () => void;
  onCursorChange?: (
    line: number,
    column: number,
    selectedChars?: number,
  ) => void;
  onFocus?: () => void;
  onGotoDefinition?: (loc: IdeDefinitionLocation) => void;
  onRunInteractiveCode?: (title: string, code: string) => void;
}

function buildIdeAppearanceExtensions(
  theme: Theme,
  appearance: CodeLabEditorAppearance,
): Extension[] {
  const palette = resolveCodeLabPalette(appearance.themePreset, theme);
  const isSystem = appearance.themePreset === 'system';
  const fontFamily = resolveCodeLabFontFamilyCss(appearance.fontFamily);
  const lineNumberSize = `${Math.max(10, appearance.fontSize - 2)}px`;

  const editorTheme = EditorView.theme(
    {
      '&': {
        height: '100%',
        fontSize: `${appearance.fontSize}px`,
        backgroundColor: isSystem ? 'var(--ui-surface-canvas)' : palette.bg,
        color: isSystem ? 'var(--ui-ink-primary)' : palette.fg,
        fontFamily,
      },
      '.cm-scroller': {
        overflow: 'auto',
        fontFamily: 'inherit',
        lineHeight: String(appearance.lineHeight),
      },
      '.cm-content': {
        padding: '10px 0 60px 0',
        caretColor: isSystem ? 'var(--ui-accent-solid)' : palette.caret,
      },
      '.cm-line': {
        padding: '0 14px 0 10px',
      },
      '.cm-gutters': {
        backgroundColor: isSystem
          ? 'var(--ui-surface-canvas)'
          : palette.gutterBg,
        color: isSystem ? 'var(--ui-ink-muted)' : palette.gutterFg,
        borderRight: appearance.showLineNumbers
          ? `1px solid ${isSystem ? 'var(--ui-border-subtle)' : palette.border}`
          : 'none',
        minWidth: appearance.showLineNumbers ? '46px' : '0px',
        display: appearance.showLineNumbers ? 'flex' : 'none',
        userSelect: 'none',
      },
      '.cm-lineNumbers .cm-gutterElement': {
        fontSize: lineNumberSize,
        fontVariantNumeric: 'tabular-nums',
      },
      '.cm-activeLineGutter': {
        backgroundColor: isSystem
          ? 'var(--ui-surface-hover)'
          : palette.activeLine,
        color: isSystem ? 'var(--ui-ink-primary)' : palette.gutterActiveFg,
        fontWeight: '600',
      },
      '.cm-activeLine': {
        backgroundColor: isSystem
          ? 'color-mix(in srgb, var(--ui-accent-solid) 6%, transparent)'
          : palette.activeLine,
      },
      '.cm-cursor, .cm-dropCursor': {
        borderLeftColor: isSystem ? 'var(--ui-accent-solid)' : palette.caret,
        borderLeftWidth: '1.8px',
      },
      '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, &.cm-focused .cm-selectionBackground, .cm-selectionBackground':
        {
          backgroundColor: isSystem
            ? 'color-mix(in srgb, var(--ui-accent-solid) 32%, transparent)'
            : palette.selection,
        },
      '.cm-selectionMatch': {
        backgroundColor: isSystem
          ? 'color-mix(in srgb, var(--ui-accent-solid) 14%, transparent)'
          : palette.bracket,
        outline: `1px solid ${
          isSystem
            ? 'color-mix(in srgb, var(--ui-accent-solid) 42%, transparent)'
            : palette.border
        }`,
        borderRadius: '2px',
      },
      '&.cm-focused .cm-matchingBracket, &.cm-focused .cm-nonmatchingBracket': {
        backgroundColor: 'transparent',
        outline: `1px solid ${
          isSystem
            ? 'color-mix(in srgb, var(--ui-accent-solid) 62%, transparent)'
            : palette.caret
        }`,
        borderRadius: '2px',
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
      color: isSystem ? 'var(--ui-syntax-kw, #7c3aed)' : palette.tokKw,
      fontWeight: '600',
    },
    {
      tag: [tags.string, tags.special(tags.string), tags.regexp, tags.escape],
      color: isSystem ? 'var(--ui-syntax-str, #0f766e)' : palette.tokStr,
    },
    {
      tag: [
        tags.number,
        tags.integer,
        tags.float,
        tags.bool,
        tags.atom,
        tags.null,
      ],
      color: isSystem ? 'var(--ui-syntax-num, #b45309)' : palette.tokNum,
    },
    {
      tag: [tags.comment, tags.lineComment, tags.blockComment, tags.docComment],
      color: isSystem ? 'var(--ui-syntax-comment, #64748b)' : palette.tokCmt,
      fontStyle: 'italic',
    },
    {
      tag: [
        tags.function(tags.variableName),
        tags.function(tags.propertyName),
        tags.definition(tags.variableName),
      ],
      color: isSystem ? 'var(--ui-syntax-fn, #2563eb)' : palette.tokFn,
    },
    {
      tag: [tags.typeName, tags.className, tags.namespace, tags.macroName],
      color: isSystem ? 'var(--ui-syntax-type, #0d9488)' : palette.tokType,
    },
    {
      tag: [tags.propertyName, tags.attributeName, tags.self],
      color: isSystem ? 'var(--ui-syntax-prop, #6645d4)' : palette.tokProp,
    },
    {
      tag: [
        tags.operator,
        tags.compareOperator,
        tags.logicOperator,
        tags.punctuation,
      ],
      color: isSystem ? 'var(--ui-ink-secondary, #475569)' : palette.tokOp,
    },
  ]);

  return [editorTheme, syntaxHighlighting(highlightStyle)];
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
  studioViews,
  fileKey,
  projectRoot,
  relativePath,
  value,
  language,
  theme,
  diagnostics = [],
  workspaceSymbols = [],
  lspEnabled = false,
  readOnly = false,
  showMinimap = true,
  dualPage = false,
  jumpRequest,
  logicHighlight = null,
  focusNonce = 0,
  onChange,
  onSave,
  onFormat,
  onCursorChange,
  onFocus,
  onGotoDefinition,
  onRunInteractiveCode,
}: IdeCodeEditorProps) {
  const appearance = useCodeLabAppearance();
  const surfaceRef = useRef<HTMLDivElement | null>(null);
  const hostRef = useRef<HTMLDivElement | null>(null);
  const rightHostRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<EditorView | null>(null);
  const rightViewRef = useRef<EditorView | null>(null);
  const recalcDualLayoutRef = useRef<(() => void) | null>(null);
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
  const dualPageRef = useRef(dualPage);
  dualPageRef.current = dualPage;
  const dualOffsetRef = useRef(0);
  const expectedScrollRef = useRef<{
    left: { val: number; until: number } | null;
    right: { val: number; until: number } | null;
  }>({ left: null, right: null });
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
  const workspaceSymbolsRef =
    useRef<readonly IdeWorkspaceSymbol[]>(workspaceSymbols);
  workspaceSymbolsRef.current = workspaceSymbols;
  const diagnosticsRef = useRef(diagnostics);
  diagnosticsRef.current = diagnostics;
  const logicHighlightRef = useRef<IdeLogicCodeHighlight | null>(
    logicHighlight,
  );
  logicHighlightRef.current = logicHighlight;
  const themeRef = useRef(theme);
  themeRef.current = theme;
  const appearanceRef = useRef(appearance);
  appearanceRef.current = appearance;
  const showMinimapRef = useRef(showMinimap);
  showMinimapRef.current = showMinimap;
  const isPythonRef = useRef(language === 'python');
  isPythonRef.current = language === 'python';

  const [cursorLineForCells, setCursorLineForCells] = useState(1);
  const [hoverPopup, setHoverPopup] = useState<HoverPopupState | null>(null);
  const [dualTailInfo, setDualTailInfo] = useState<{
    beyondEof: boolean;
    totalLines: number;
    linesPerPage: number;
  }>({ beyondEof: false, totalLines: 1, linesPerPage: 32 });

  const surfaceStyle = useMemo<CSSProperties | undefined>(() => {
    if (appearance.themePreset === 'system') return undefined;
    const pal = resolveCodeLabPalette(appearance.themePreset, theme);
    return {
      '--ide-code-bg': pal.bg,
      '--ide-code-fg': pal.fg,
      '--ide-code-gutter-fg': pal.gutterFg,
      '--ide-code-border': pal.border,
      '--ide-code-slider': pal.isDark
        ? 'rgba(255, 255, 255, 0.10)'
        : 'rgba(15, 23, 42, 0.08)',
      '--ide-code-slider-hover': pal.isDark
        ? 'rgba(255, 255, 255, 0.18)'
        : 'rgba(15, 23, 42, 0.14)',
    } as CSSProperties;
  }, [appearance.themePreset, theme]);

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
    const visibleSpanH = dualPageRef.current
      ? Math.min(sm.scrollHeight, sm.clientHeight * 2)
      : sm.clientHeight;
    const visibleLineRatio =
      sm.scrollHeight > 0 ? Math.min(1, visibleSpanH / sm.scrollHeight) : 1;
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

    const activeAppearance = appearanceRef.current;
    const resolvedPal = resolveCodeLabPalette(
      activeAppearance.themePreset,
      themeRef.current,
    );
    const isDark = resolvedPal.isDark;
    const palette: Record<MinimapTokenKind, string> =
      activeAppearance.themePreset !== 'system'
        ? {
            keyword: resolvedPal.tokKw,
            string: resolvedPal.tokStr,
            comment: resolvedPal.tokCmt,
            number: resolvedPal.tokNum,
            type: resolvedPal.tokType,
            function: resolvedPal.tokFn,
            ident: resolvedPal.fg,
            punct: resolvedPal.gutterFg,
          }
        : isDark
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

  const updateDualTailBadge = useCallback((leftView: EditorView) => {
    const scroller = leftView.scrollDOM;
    const lineH = leftView.defaultLineHeight || 20.8;
    const totalLines = leftView.state.doc.lines;
    const ranges = computeDualPageLineRanges(
      scroller.scrollTop,
      scroller.clientHeight,
      lineH,
      totalLines,
    );
    setDualTailInfo((prev) => {
      if (!ranges.rightBeyondEof && !prev.beyondEof) return prev;
      if (
        prev.beyondEof === ranges.rightBeyondEof &&
        prev.totalLines === totalLines &&
        prev.linesPerPage === ranges.linesPerPage
      ) {
        return prev;
      }
      return {
        beyondEof: ranges.rightBeyondEof,
        totalLines,
        linesPerPage: ranges.linesPerPage,
      };
    });
  }, []);

  const createViewExtensions = useCallback(
    (role: 'primary' | 'secondary'): Extension[] => {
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

      const emitCursorFromView = (view: EditorView) => {
        const pos = view.state.selection.main.head;
        const selectedChars = countSelectedChars(view.state.selection);
        const lineObj = view.state.doc.lineAt(pos);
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
          onCursorChangeRef.current?.(lineNum, colNum, selectedChars);
        }, 70);
      };

      const completionExt = createIdeCompletionExtension({
        projectRootRef,
        relativePathRef,
        languageRef,
        lspEnabledRef,
        workspaceSymbolsRef,
      });

      const bracketErgonomicsExt = createIdeBracketErgonomicsExtension(
        () => languageRef.current,
      );

      const updateListener = EditorView.updateListener.of((update) => {
        const isExternal = update.transactions.some((tr) =>
          tr.annotation(externalSyncAnnotation),
        );
        const isDualMirror = update.transactions.some((tr) =>
          tr.annotation(dualSyncAnnotation),
        );

        if (update.docChanged) {
          if (!isDualMirror) {
            const peer =
              role === 'primary' ? rightViewRef.current : viewRef.current;
            if (peer) {
              const peerLen = peer.state.doc.length;
              if (peerLen === update.startState.doc.length) {
                peer.dispatch({
                  changes: update.changes,
                  annotations: [
                    dualSyncAnnotation.of(true),
                    externalSyncAnnotation.of(true),
                  ],
                });
              } else {
                const fullText = update.state.doc.toString();
                peer.dispatch({
                  changes: { from: 0, to: peerLen, insert: fullText },
                  annotations: [
                    dualSyncAnnotation.of(true),
                    externalSyncAnnotation.of(true),
                  ],
                });
              }
            }
          }

          if (!isExternal && !isDualMirror) {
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

          if (dualPageRef.current && viewRef.current) {
            if (
              role === 'primary' &&
              rightViewRef.current &&
              dualOffsetRef.current > 0
            ) {
              const targetRight = syncScrollFromPrimary(
                viewRef.current.scrollDOM.scrollTop,
                dualOffsetRef.current,
              );
              const rightScroller = rightViewRef.current.scrollDOM;
              if (Math.abs(rightScroller.scrollTop - targetRight) > 0.5) {
                expectedScrollRef.current.right = {
                  val: targetRight,
                  until: performance.now() + 90,
                };
                rightScroller.scrollTop = targetRight;
              }
            }
            updateDualTailBadge(viewRef.current);
          }
        }

        if ((update.selectionSet || update.docChanged) && !isDualMirror) {
          emitCursorFromView(update.view);
        }

        if (update.focusChanged && update.view.hasFocus) {
          onFocusRef.current?.();
          emitCursorFromView(update.view);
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
          if (
            event.shiftKey &&
            event.altKey &&
            event.key.toLowerCase() === 'f'
          ) {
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
              onRunInteractiveRef.current(
                `选中代码 (L${startLn})`,
                selectedCode,
              );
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
          if (role === 'secondary' && viewRef.current) {
            const leftView = viewRef.current;
            const linesPerPage = computeDualPageLinesPerPage(
              leftView.scrollDOM.clientHeight,
              leftView.defaultLineHeight || 20.8,
            );
            if (leftView.state.doc.lines <= linesPerPage) {
              event.preventDefault();
              const endPos = leftView.state.doc.length;
              leftView.dispatch({ selection: { anchor: endPos } });
              leftView.focus();
              return true;
            }
          }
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

      return [completionExt, bracketErgonomicsExt, updateListener, domHandlers];
    },
    [
      flushPendingChange,
      scheduleMinimapDraw,
      scheduleMinimapTokenize,
      updateDualTailBadge,
    ],
  );

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    lastEmittedValueRef.current = value;
    pendingDocValueRef.current = null;
    cursorLineRef.current = 1;
    canvasDimsRef.current = { w: 0, h: 0, dpr: 0 };

    const state = EditorState.create({
      doc: value,
      extensions: [
        basicSetup,
        tabSizeCompartment.of(
          EditorState.tabSize.of(appearanceRef.current.tabSize),
        ),
        wrapCompartment.of(
          appearanceRef.current.wordWrap ? EditorView.lineWrapping : [],
        ),
        EditorState.readOnly.of(readOnly),
        EditorView.editable.of(!readOnly),
        languageCompartment.of(
          buildIdeLanguageExtension(
            languageRef.current,
            relativePathRef.current,
          ),
        ),
        themeCompartment.of(
          buildIdeAppearanceExtensions(themeRef.current, appearanceRef.current),
        ),
        diagnosticsField,
        logicHighlightField,
        ...createViewExtensions('primary'),
      ],
    });

    const view = new EditorView({ state, parent: host });
    viewRef.current = view;
    if (diagnosticsRef.current.length > 0) {
      view.dispatch({
        effects: setDiagnosticsEffect.of(diagnosticsRef.current),
      });
    }
    if (logicHighlightRef.current) {
      view.dispatch({
        effects: setLogicHighlightEffect.of(logicHighlightRef.current),
      });
    }
    studioViews?.set(view, { fileKey, flush: flushPendingChange });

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
      studioViews?.delete(view);
      view.destroy();
      viewRef.current = null;
    };
  }, [
    createViewExtensions,
    fileKey,
    flushPendingChange,
    readOnly,
    scheduleMinimapDraw,
    scheduleMinimapTokenize,
    studioViews,
  ]);

  // Continuous Dual-Page (Book-Spread) synchronized right-column EditorView
  useEffect(() => {
    const surface = surfaceRef.current;
    if (!dualPage) {
      surface?.style.removeProperty('--ide-dual-tail-pad');
      dualOffsetRef.current = 0;
      expectedScrollRef.current = { left: null, right: null };
      setDualTailInfo((prev) =>
        prev.beyondEof ? { ...prev, beyondEof: false } : prev,
      );
      scheduleMinimapDraw();
      return;
    }

    const leftView = viewRef.current;
    const rightHost = rightHostRef.current;
    if (!leftView || !rightHost) return;

    const initialDoc = leftView.state.doc.toString();
    const rightState = EditorState.create({
      doc: initialDoc,
      extensions: [
        basicSetup,
        tabSizeCompartment.of(
          EditorState.tabSize.of(appearanceRef.current.tabSize),
        ),
        wrapCompartment.of(
          appearanceRef.current.wordWrap ? EditorView.lineWrapping : [],
        ),
        EditorState.readOnly.of(readOnly),
        EditorView.editable.of(!readOnly),
        languageCompartment.of(
          buildIdeLanguageExtension(
            languageRef.current,
            relativePathRef.current,
          ),
        ),
        themeCompartment.of(
          buildIdeAppearanceExtensions(themeRef.current, appearanceRef.current),
        ),
        diagnosticsField,
        logicHighlightField,
        ...createViewExtensions('secondary'),
      ],
    });

    const rightView = new EditorView({ state: rightState, parent: rightHost });
    rightViewRef.current = rightView;
    if (diagnosticsRef.current.length > 0) {
      rightView.dispatch({
        effects: setDiagnosticsEffect.of(diagnosticsRef.current),
      });
    }
    if (logicHighlightRef.current) {
      rightView.dispatch({
        effects: setLogicHighlightEffect.of(logicHighlightRef.current),
      });
    }
    studioViews?.set(rightView, { fileKey, flush: flushPendingChange });

    const leftScroller = leftView.scrollDOM;
    const rightScroller = rightView.scrollDOM;

    const applyDualLayoutAndSync = () => {
      const clientH = leftScroller.clientHeight;
      const lineH = leftView.defaultLineHeight || 20.8;
      if (clientH <= 0 || lineH <= 0) return;

      const offset = computeDualPageOffset(clientH, lineH);
      dualOffsetRef.current = offset;
      const tailPad = computeDualPageTailPadding(clientH, offset);
      surface?.style.setProperty('--ide-dual-tail-pad', `${tailPad}px`);
      // Ensure the browser accounts for the updated bottom tail padding before setting scrollTop
      void rightScroller.scrollHeight;

      const targetRight = syncScrollFromPrimary(leftScroller.scrollTop, offset);
      if (Math.abs(rightScroller.scrollTop - targetRight) > 0.5) {
        expectedScrollRef.current.right = {
          val: targetRight,
          until: performance.now() + 90,
        };
        rightScroller.scrollTop = targetRight;
      }
      rightView.requestMeasure();
      updateDualTailBadge(leftView);
      scheduleMinimapDraw();
    };

    const onLeftScroll = () => {
      const exp = expectedScrollRef.current.left;
      if (
        exp &&
        performance.now() <= exp.until &&
        Math.abs(leftScroller.scrollTop - exp.val) <= 2
      ) {
        expectedScrollRef.current.left = null;
        updateDualTailBadge(leftView);
        return;
      }
      expectedScrollRef.current.left = null;

      const offset =
        dualOffsetRef.current ||
        computeDualPageOffset(
          leftScroller.clientHeight,
          leftView.defaultLineHeight || 20.8,
        );
      const targetRight = syncScrollFromPrimary(leftScroller.scrollTop, offset);
      if (Math.abs(rightScroller.scrollTop - targetRight) > 0.5) {
        expectedScrollRef.current.right = {
          val: targetRight,
          until: performance.now() + 90,
        };
        rightScroller.scrollTop = targetRight;
      }
      updateDualTailBadge(leftView);
    };

    const onRightScroll = () => {
      const exp = expectedScrollRef.current.right;
      if (
        exp &&
        performance.now() <= exp.until &&
        Math.abs(rightScroller.scrollTop - exp.val) <= 2
      ) {
        expectedScrollRef.current.right = null;
        return;
      }
      expectedScrollRef.current.right = null;

      const offset =
        dualOffsetRef.current ||
        computeDualPageOffset(
          leftScroller.clientHeight,
          leftView.defaultLineHeight || 20.8,
        );
      const maxLeftScroll = Math.max(
        0,
        leftScroller.scrollHeight - leftScroller.clientHeight,
      );
      const { primaryScrollTop, secondaryScrollTop } = syncScrollFromSecondary(
        rightScroller.scrollTop,
        offset,
        maxLeftScroll,
      );
      if (Math.abs(leftScroller.scrollTop - primaryScrollTop) > 0.5) {
        expectedScrollRef.current.left = {
          val: primaryScrollTop,
          until: performance.now() + 90,
        };
        leftScroller.scrollTop = primaryScrollTop;
      }
      if (Math.abs(rightScroller.scrollTop - secondaryScrollTop) > 0.5) {
        expectedScrollRef.current.right = {
          val: secondaryScrollTop,
          until: performance.now() + 90,
        };
        rightScroller.scrollTop = secondaryScrollTop;
      }
      updateDualTailBadge(leftView);
    };

    leftScroller.addEventListener('scroll', onLeftScroll, { passive: true });
    rightScroller.addEventListener('scroll', onRightScroll, { passive: true });
    const dualRo = new ResizeObserver(applyDualLayoutAndSync);
    dualRo.observe(leftScroller);
    recalcDualLayoutRef.current = applyDualLayoutAndSync;

    applyDualLayoutAndSync();
    const initRaf = window.requestAnimationFrame(applyDualLayoutAndSync);

    return () => {
      recalcDualLayoutRef.current = null;
      window.cancelAnimationFrame(initRaf);
      dualRo.disconnect();
      leftScroller.removeEventListener('scroll', onLeftScroll);
      rightScroller.removeEventListener('scroll', onRightScroll);
      studioViews?.delete(rightView);
      rightView.destroy();
      rightViewRef.current = null;
      surface?.style.removeProperty('--ide-dual-tail-pad');
      dualOffsetRef.current = 0;
      expectedScrollRef.current = { left: null, right: null };
    };
  }, [
    createViewExtensions,
    dualPage,
    fileKey,
    flushPendingChange,
    readOnly,
    scheduleMinimapDraw,
    studioViews,
    updateDualTailBadge,
  ]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    if (value === lastEmittedValueRef.current) return;
    const cur = view.state.doc.toString();
    if (cur === value) return;
    lastEmittedValueRef.current = value;
    view.dispatch({
      changes: { from: 0, to: cur.length, insert: value },
      annotations: [
        externalSyncAnnotation.of(true),
        dualSyncAnnotation.of(true),
      ],
    });
    const rightView = rightViewRef.current;
    if (rightView) {
      const rightCur = rightView.state.doc.toString();
      if (rightCur !== value) {
        rightView.dispatch({
          changes: { from: 0, to: rightCur.length, insert: value },
          annotations: [
            externalSyncAnnotation.of(true),
            dualSyncAnnotation.of(true),
          ],
        });
      }
      updateDualTailBadge(view);
    }
    scheduleMinimapTokenize(value, true);
  }, [scheduleMinimapTokenize, updateDualTailBadge, value]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({ effects: setDiagnosticsEffect.of(diagnostics) });
    rightViewRef.current?.dispatch({
      effects: setDiagnosticsEffect.of(diagnostics),
    });
    scheduleMinimapDraw();
  }, [diagnostics, scheduleMinimapDraw]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({ effects: setLogicHighlightEffect.of(logicHighlight) });
    rightViewRef.current?.dispatch({
      effects: setLogicHighlightEffect.of(logicHighlight),
    });
  }, [logicHighlight]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const langExt = buildIdeLanguageExtension(language, relativePath);
    view.dispatch({
      effects: languageCompartment.reconfigure(langExt),
    });
    rightViewRef.current?.dispatch({
      effects: languageCompartment.reconfigure(langExt),
    });
  }, [language, relativePath]);

  useEffect(() => {
    let rafId: number | null = null;
    const reconfigure = () => {
      const view = viewRef.current;
      if (!view) return;
      const effects = [
        themeCompartment.reconfigure(
          buildIdeAppearanceExtensions(theme, appearance),
        ),
        wrapCompartment.reconfigure(
          appearance.wordWrap ? EditorView.lineWrapping : [],
        ),
        tabSizeCompartment.reconfigure(
          EditorState.tabSize.of(appearance.tabSize),
        ),
      ];
      view.dispatch({ effects });
      rightViewRef.current?.dispatch({ effects });
      view.requestMeasure();
      rightViewRef.current?.requestMeasure();
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      rafId = window.requestAnimationFrame(() => {
        rafId = null;
        recalcDualLayoutRef.current?.();
        scheduleMinimapDraw();
      });
    };
    reconfigure();
    window.addEventListener(THEME_PALETTE_CHANGED_EVENT, reconfigure);
    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      window.removeEventListener(THEME_PALETTE_CHANGED_EVENT, reconfigure);
    };
  }, [appearance, scheduleMinimapDraw, theme]);

  useEffect(() => {
    if (showMinimap) {
      const view = viewRef.current;
      scheduleMinimapTokenize(view ? view.state.doc.toString() : value, true);
    }
  }, [scheduleMinimapTokenize, showMinimap]);

  useEffect(() => {
    if (!focusNonce) return;
    const view = viewRef.current;
    if (!view) return;
    const raf = window.requestAnimationFrame(() => {
      if (viewRef.current !== view) return;
      view.requestMeasure();
      rightViewRef.current?.requestMeasure();
      view.focus();
      scheduleMinimapDraw();
    });
    return () => window.cancelAnimationFrame(raf);
  }, [focusNonce, scheduleMinimapDraw]);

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

    const shouldFocus = jumpRequest.focus !== false;
    const rightView = rightViewRef.current;
    if (dualPageRef.current && rightView) {
      const ranges = computeDualPageLineRanges(
        view.scrollDOM.scrollTop,
        view.scrollDOM.clientHeight,
        view.defaultLineHeight || 20.8,
        totalLines,
      );
      if (
        !ranges.rightBeyondEof &&
        targetLine >= ranges.rightStart &&
        targetLine <= ranges.rightEnd
      ) {
        rightView.dispatch({ selection: { anchor: pos } });
        if (shouldFocus) rightView.focus();
        return;
      }
    }

    view.dispatch({
      selection: { anchor: pos },
      effects: EditorView.scrollIntoView(pos, { y: 'center' }),
    });
    if (shouldFocus) view.focus();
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

      <div
        ref={surfaceRef}
        className={`ide-editor-surface${dualPage ? ' is-dual-page' : ''}`}
        style={surfaceStyle}
      >
        <div
          ref={hostRef}
          className={`ide-cm-host${dualPage ? ' is-dual-primary' : ''}`}
        />
        {dualPage && (
          <>
            <div className="ide-dual-page-seam" aria-hidden="true" />
            <div className="ide-dual-secondary-wrap">
              <div
                ref={rightHostRef}
                className="ide-cm-host is-dual-secondary"
              />
              {dualTailInfo.beyondEof && (
                <div className="ide-dual-tail-hint" aria-hidden="true">
                  <span className="ide-dual-tail-title">双页续排区</span>
                  <span className="ide-dual-tail-meta">
                    当前 {dualTailInfo.totalLines} 行 · 超出左页约{' '}
                    {dualTailInfo.linesPerPage} 行后自动连续接续至此
                  </span>
                </div>
              )}
            </div>
          </>
        )}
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
