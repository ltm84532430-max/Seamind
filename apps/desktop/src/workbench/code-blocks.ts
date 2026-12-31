import type { EditorView as CodeMirrorEditorView } from 'codemirror';
import { libraryApi } from '../library/library-api';
import type { StoredExcelTablePayload } from '../mindmap/mindmap-excel';
import { plantUmlApi } from '../mindmap/plantuml-api';
import { systemApi } from '../system/system-api';
import {
  createMathVisualizationOption,
  parseMathVisualizationSpec,
  type MathVisualizationResult,
  type MathVisualizationSpec,
  type MathVisualizationRangeControl,
  type MathVisualizationWorkerResponse,
} from './math-visualization';
import type { MathSurface3dController } from './math-surface-3d';
import type { Theme } from '../app/app-storage';
import { readLiveCssVar } from '../ui/theme-engine';
import { parseSafeSvgElement, preparePastedSvg } from '../app/svg-sanitize';
import {
  codeLanguageDisplayName,
  detectCodeLanguageFromSource,
  isDiagramCodeLanguage,
} from './code-execution-service';
import {
  createMindmapCodeCard,
  type MindmapCodeBlockAgentRequest,
  type MindmapCodeBlockFullscreenRequest,
} from './mindmap-code-card';
import {
  buildMindmapExcelCard,
  hydrateMindmapTables,
} from './mindmap-table-card';
import { hydrateMindmapMedia } from './mindmap-media-card';
import { hydrateMindmapNoteCards } from './mindmap-note-card';
import { attachMermaidFullscreen } from './mermaid-fullscreen';
import { applyMermaidMindmapTheme } from './mermaid-mindmap-theme';
import {
  codeFenceForPreview,
  findMarkdownCodeFences,
  type MarkdownCodeFence,
} from './markdown-code-block';
import { mountArticleCode, type ArticleCodeLayout } from './article-code';
import { indexCodeFootnotes } from './article-code-model';
import { attachReadableCodeWorkspace } from './readable-code-workspace';
import type { MapDocument } from '../library/library';

export { preparePastedSvg };
export type { MindmapCodeBlockAgentRequest, MindmapCodeBlockFullscreenRequest };

type AppTheme = Theme;

function getCodeMirrorThemeConfig(theme: AppTheme) {
  if (theme === 'light') {
    return {
      bg: readLiveCssVar('--ui-syntax-bg', '#f6f8fa'),
      fg: readLiveCssVar('--ui-syntax-fg', '#111827'),
      gutterBg: readLiveCssVar('--ui-syntax-bg', '#f6f8fa'),
      gutterFg: readLiveCssVar('--ui-syntax-gutter', '#5c6776'),
      dark: false,
    };
  }
  const fallbackBg =
    theme === 'navy' ? '#0d1524' : theme === 'purple' ? '#141120' : '#151513';
  const fallbackFg =
    theme === 'navy' ? '#e6effb' : theme === 'purple' ? '#efeaf9' : '#edebe6';
  const fallbackGutter =
    theme === 'navy' ? '#8ba6c9' : theme === 'purple' ? '#9b8ebd' : '#716f68';
  return {
    bg: readLiveCssVar('--ui-syntax-bg', fallbackBg),
    fg: readLiveCssVar('--ui-syntax-fg', fallbackFg),
    gutterBg: readLiveCssVar('--ui-syntax-bg', fallbackBg),
    gutterFg: readLiveCssVar('--ui-syntax-gutter', fallbackGutter),
    dark: true,
  };
}

const maxVisualizationSource = 50_000;
let diagramId = 0;

interface EChartsController {
  setOption(option: Record<string, unknown>): void;
  dispose(): void;
}

type PythonWorkerMessage = {
  type: 'result' | 'error';
  output?: string;
  error?: string;
};

export interface CodeBlockHandlers {
  onCodeChange?: (
    language: string,
    previous: string,
    next: string,
    sourceRange?: CodeBlockSourceRange,
  ) => void | boolean;
  onOpenPlantUmlEditor?: (
    source: string,
    language: 'plantuml' | 'puml',
    onSave: (nextSource: string) => void,
    sourceRange?: CodeBlockSourceRange,
  ) => void;
  onMathVisualizationChange?: (
    language: string,
    previous: string,
    next: string,
    nodePath: string | null,
  ) => void;
  onTerminalCommand?: (
    language: string,
    source: string,
    onResult: (output: string) => void,
  ) => void;
  onRunInTerminal?: (language: string, source: string, title?: string) => void;
  onOpenInCodeLab?: (
    language: 'python' | 'c' | 'cpp',
    source: string,
    title?: string,
  ) => void;
  onOpenCodeFullscreen?: (request: MindmapCodeBlockFullscreenRequest) => void;
  onAskAgentAboutCode?: (request: MindmapCodeBlockAgentRequest) => void;
  onZoomImage?: (dataUrl: string) => void;
  onEditNodeNote?: (nodePath: string) => void;
  onOpenCodeBlockEditor?: (
    language: string,
    source: string,
    sourceRange?: CodeBlockSourceRange,
  ) => void;
  onAddCodeFootnote?: (
    sourceRange: CodeBlockSourceRange,
    lineNumber: number,
  ) => void;
  onEditFootnote?: (footnoteId: string) => void;
  onOpenWikilink?: (target: string, options?: { split?: boolean }) => void;
}

export interface CodeBlockSourceRange {
  lineIndex: number;
  endLineIndex: number;
}

export interface CodeBlockHydrationOptions {
  articleCode?: ArticleCodeLayout;
  mode?: 'mindmap' | 'markdown-preview';
  cwd?: string | null;
  documentRelativePath?: string;
  markdownSource?: string;
  documents?: readonly MapDocument[];
}

function normalizeFenceSource(source: string): string {
  return source.replace(/\r\n/g, '\n').replace(/\n$/, '');
}

export function updateMarkdownCodeFence(
  markdown: string,
  language: string,
  previousSource: string,
  nextSource: string,
): string {
  const lineEnding = markdown.includes('\r\n') ? '\r\n' : '\n';
  const lines = markdown.split(/\r?\n/);
  let match: [number, number] | null = null;
  for (let start = 0; start < lines.length; start += 1) {
    const opening = lines[start].match(/^ {0,3}(`{3,}|~{3,})[ \t]*(.*)$/);
    if (!opening) continue;
    const infoLanguage = opening[2]
      .trim()
      .split(/[ \t]+/, 1)[0]
      ?.toLowerCase();
    if (infoLanguage !== language.toLowerCase()) continue;

    const fence = opening[1];
    let end = start + 1;
    for (; end < lines.length; end += 1) {
      const closing = lines[end].match(/^ {0,3}(`+|~+)\s*$/);
      if (
        closing &&
        closing[1][0] === fence[0] &&
        closing[1].length >= fence.length
      )
        break;
    }
    if (end === lines.length) continue;

    const body = lines.slice(start + 1, end).join('\n');
    if (normalizeFenceSource(body) !== normalizeFenceSource(previousSource)) {
      start = end;
      continue;
    }

    if (match) return markdown;
    match = [start, end];
  }
  if (!match) return markdown;
  const [start, end] = match;
  const replacement = normalizeFenceSource(nextSource).split('\n');
  lines.splice(start + 1, end - start - 1, ...replacement);
  return lines.join(lineEnding);
}

export function updateMarkdownCodeFenceAtRange(
  markdown: string,
  language: string,
  lineIndex: number,
  endLineIndex: number,
  previousSource: string,
  nextSource: string,
): string {
  const lineEnding = markdown.includes('\r\n') ? '\r\n' : '\n';
  const lines = markdown.split(/\r?\n/);
  const targetStart = Math.max(0, lineIndex - 1);
  const targetEnd = Math.min(
    lines.length - 1,
    Math.max(lineIndex, endLineIndex),
  );
  for (let start = targetStart; start <= targetEnd; start += 1) {
    const opening = lines[start]?.match(/^ {0,3}(`{3,}|~{3,})[ \t]*(.*)$/);
    if (!opening) continue;
    const infoLanguage = opening[2]
      .trim()
      .split(/[ \t]+/, 1)[0]
      ?.toLowerCase();
    if (infoLanguage !== language.toLowerCase()) continue;
    const fence = opening[1];
    let end = start + 1;
    for (; end < lines.length; end += 1) {
      const closing = lines[end]?.match(/^ {0,3}(`+|~+)\s*$/);
      if (
        closing &&
        closing[1][0] === fence[0] &&
        closing[1].length >= fence.length
      )
        break;
    }
    if (end >= lines.length || end < lineIndex || start > endLineIndex)
      continue;
    const body = lines.slice(start + 1, end).join('\n');
    if (normalizeFenceSource(body) !== normalizeFenceSource(previousSource))
      continue;
    lines.splice(
      start + 1,
      end - start - 1,
      ...normalizeFenceSource(nextSource).split('\n'),
    );
    return lines.join(lineEnding);
  }

  const matches: Array<[number, number]> = [];
  for (let start = 0; start < lines.length; start += 1) {
    const opening = lines[start]?.match(/^ {0,3}(`{3,}|~{3,})[ \t]*(.*)$/);
    if (!opening) continue;
    const infoLanguage = opening[2]
      .trim()
      .split(/[ \t]+/, 1)[0]
      ?.toLowerCase();
    if (infoLanguage !== language.toLowerCase()) continue;
    const fence = opening[1];
    let end = start + 1;
    for (; end < lines.length; end += 1) {
      const closing = lines[end]?.match(/^ {0,3}(`+|~+)\s*$/);
      if (
        closing &&
        closing[1][0] === fence[0] &&
        closing[1].length >= fence.length
      )
        break;
    }
    if (
      end < lines.length &&
      normalizeFenceSource(lines.slice(start + 1, end).join('\n')) ===
        normalizeFenceSource(previousSource)
    )
      matches.push([start, end]);
  }
  if (matches.length !== 1) return markdown;
  const [start, end] = matches[0]!;
  lines.splice(
    start + 1,
    end - start - 1,
    ...normalizeFenceSource(nextSource).split('\n'),
  );
  return lines.join(lineEnding);
}

function createPanel(title: string, kind: string): HTMLElement {
  const panel = document.createElement('section');
  panel.className = `seamind-code-panel seamind-${kind}-panel`;
  panel.setAttribute('aria-label', title);

  const heading = document.createElement('div');
  heading.className = 'seamind-code-panel-heading';
  const label = document.createElement('strong');
  label.textContent = title;
  heading.append(label);
  panel.append(heading);
  return panel;
}

function replacePre(
  pre: HTMLElement,
  panel: HTMLElement,
  source: string,
  language: string,
  dispose: (callback: () => void) => void,
): void {
  pre.dataset.seamindHydrated = 'true';
  panel.dataset.language = language;
  panel.dataset.sourceLength = String(source.length);
  if (isDiagramCodeLanguage(language)) {
    panel.dataset.seamindSource = source;
  }
  pre.replaceWith(panel);
  dispose(() => {
    // Markmap can reuse this foreignObject, so restore the source for the next hydration pass.
    delete pre.dataset.seamindHydrated;
    if (panel.isConnected) panel.replaceWith(pre);
  });
}

function decorateReadableCodeBlock(
  pre: HTMLElement,
  source: string,
  language: string,
  dispose: (callback: () => void) => void,
  onOpenEditor?: CodeBlockHandlers['onOpenCodeBlockEditor'],
  markdownSource?: string,
  options?: CodeBlockHydrationOptions,
  handlers?: CodeBlockHandlers,
  sourceFence?: MarkdownCodeFence,
  articleNotes?: ReturnType<typeof indexCodeFootnotes>,
): void {
  const lineRange = pre.dataset.lines?.split(',').map(Number);
  const sourceRange =
    lineRange?.length === 2 && lineRange.every(Number.isFinite)
      ? { lineIndex: lineRange[0]!, endLineIndex: lineRange[1]! }
      : undefined;
  const matchingFence =
    sourceFence ??
    (markdownSource
      ? codeFenceForPreview(markdownSource, sourceRange, source)
      : null);
  const canonicalSource = matchingFence?.code ?? source;
  const range = matchingFence
    ? {
        lineIndex: matchingFence.lineIndex,
        endLineIndex: matchingFence.endLineIndex,
      }
    : undefined;
  if (options?.articleCode && handlers) {
    dispose(
      mountArticleCode({
        pre,
        source: matchingFence?.code ?? source.replace(/\n$/, ''),
        language,
        info: matchingFence?.info ?? language,
        range,
        layout: options.articleCode,
        notes: articleNotes,
        handlers,
        documents: options.documents,
        documentRelativePath: options.documentRelativePath,
      }),
    );
    return;
  }

  const panel = createPanel('CODE', 'text-code');
  const heading = panel.querySelector<HTMLElement>(
    '.seamind-code-panel-heading',
  );
  const label = heading?.querySelector('strong');
  if (!heading || !label) return;
  label.textContent = `CODE / ${codeLanguageDisplayName(language || 'text')}`;
  const copyButton = document.createElement('button');
  copyButton.type = 'button';
  copyButton.textContent = '复制';
  copyButton.setAttribute('aria-label', '复制代码块');
  const copy = async () => {
    let copied = false;
    try {
      await navigator.clipboard.writeText(canonicalSource);
      copied = true;
    } catch {
      const temporary = document.createElement('textarea');
      temporary.value = canonicalSource;
      temporary.style.cssText = 'position:fixed;opacity:0;pointer-events:none';
      document.body.append(temporary);
      temporary.select();
      try {
        copied = document.execCommand('copy');
      } catch {
        copied = false;
      } finally {
        temporary.remove();
      }
    }
    copyButton.textContent = copied ? '已复制' : '复制失败';
    window.setTimeout(() => {
      if (copyButton.isConnected) copyButton.textContent = '复制';
    }, 1500);
  };
  copyButton.addEventListener('click', copy);
  heading.append(copyButton);

  let editButton: HTMLButtonElement | null = null;
  let edit: (() => void) | null = null;
  if (onOpenEditor && matchingFence) {
    editButton = document.createElement('button');
    editButton.type = 'button';
    editButton.textContent = '编辑';
    editButton.setAttribute('aria-label', '编辑代码块');
    edit = () => onOpenEditor(language, source, range);
    editButton.addEventListener('click', edit);
    heading.append(editButton);
  }

  pre.dataset.seamindHydrated = 'true';
  panel.dataset.language = language || 'text';
  panel.dataset.sourceLength = String(source.length);
  pre.replaceWith(panel);
  panel.append(pre);
  attachReadableCodeWorkspace({
    panel,
    pre,
    source: canonicalSource,
    language,
    info: matchingFence?.info ?? language,
    markdownSource,
    documentRelativePath: options?.documentRelativePath,
    documents: options?.documents,
    sourceRange: range,
    onOpenWikilink: handlers?.onOpenWikilink,
    onEditFootnote: handlers?.onEditFootnote,
    onAddCodeFootnote: handlers?.onAddCodeFootnote,
    dispose,
  });
  dispose(() => {
    delete pre.dataset.seamindHydrated;
    if (panel.isConnected) {
      panel.before(pre);
      panel.remove();
    }
  });
  dispose(() => {
    copyButton.removeEventListener('click', copy);
    if (editButton && edit) editButton.removeEventListener('click', edit);
  });
}

const sanitizeMermaidSvg = parseSafeSvgElement;

export const sanitizeDiagramSvg = sanitizeMermaidSvg;

function renderStaticSvg(source: string, output: HTMLElement): void {
  const diagram = sanitizeMermaidSvg(source);
  if (
    !diagram ||
    !diagram.querySelector(
      'path,line,circle,rect,ellipse,polyline,polygon,text,tspan,foreignObject,foreignobject,use',
    )
  )
    throw new Error('SVG 图形未通过安全检查。');
  diagram.setAttribute('role', 'img');
  diagram.setAttribute('aria-label', 'SVG 图形');
  diagram.classList.add('seamind-diagram-svg');
  output.replaceChildren(diagram);
}

function showError(container: HTMLElement, message: string): void {
  const error = document.createElement('p');
  error.className = 'seamind-code-error';
  error.textContent = message;
  container.replaceChildren(error);
}

function parseEChartsOption(source: string): Record<string, unknown> {
  if (source.length > maxVisualizationSource)
    throw new Error('ECharts JSON 超过 50 KB。');
  const candidate: unknown = JSON.parse(source);
  if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate))
    throw new Error('ECharts 代码块必须是 JSON 对象。');

  const option = candidate as Record<string, unknown>;
  if (Array.isArray(option.tooltip))
    throw new Error('tooltip 请使用单个对象，以保留安全的富文本渲染。');
  const series = option.series;
  if (series !== undefined) {
    if (!Array.isArray(series)) throw new Error('series 必须是数组。');
    const supported = new Set(['bar', 'line', 'pie', 'scatter']);
    for (const item of series) {
      if (!item || typeof item !== 'object' || Array.isArray(item))
        throw new Error('每个 series 都必须是 JSON 对象。');
      const type = (item as Record<string, unknown>).type;
      if (typeof type !== 'string' || !supported.has(type)) {
        throw new Error('目前支持 bar、line、pie 和 scatter 图表。');
      }
    }
  }

  const sanitize = (value: unknown, key = ''): unknown => {
    if (Array.isArray(value))
      return value.map((item) => sanitize(item, key === 'symbol' ? key : ''));
    if (!value || typeof value !== 'object') {
      if (
        key === 'symbol' &&
        typeof value === 'string' &&
        value.startsWith('image://')
      )
        return 'circle';
      return value;
    }
    const result: Record<string, unknown> = {};
    Object.entries(value as Record<string, unknown>).forEach(
      ([childKey, child]) => {
        if (
          /^on/i.test(childKey) ||
          [
            'formatter',
            'renderItem',
            'graphic',
            'toolbox',
            'link',
            'href',
          ].includes(childKey)
        )
          return;
        result[childKey] = sanitize(child, childKey);
      },
    );
    if (key === 'tooltip') result.renderMode = 'richText';
    return result;
  };

  return sanitize(option) as Record<string, unknown>;
}

async function renderMermaid(
  source: string,
  output: HTMLElement,
  theme: AppTheme,
  signal: AbortSignal,
): Promise<void> {
  if (source.length > maxVisualizationSource)
    throw new Error('Mermaid 代码块超过 50 KB。');
  const { default: mermaid } = await import('mermaid');
  if (signal.aborted || !output.isConnected) return;
  const fallbackPalette =
    theme === 'navy'
      ? {
          background: '#17243d',
          surface: '#1d2c49',
          surfaceAlt: '#243658',
          text: '#e6effb',
          border: '#3a588a',
          line: '#8ba6c9',
        }
      : theme === 'purple'
        ? {
            background: '#211d35',
            surface: '#282341',
            surfaceAlt: '#312b4f',
            text: '#efeaf9',
            border: '#50467e',
            line: '#9b8ebd',
          }
        : theme === 'dark'
          ? {
              background: '#20201d',
              surface: '#262622',
              surfaceAlt: '#2e2e2a',
              text: '#edebe6',
              border: '#52504a',
              line: '#95928a',
            }
          : {
              background: '#ffffff',
              surface: '#f5f7fa',
              surfaceAlt: '#f8f9fb',
              text: '#111827',
              border: '#b5c0cc',
              line: '#5c6776',
            };
  const palette = {
    background: readLiveCssVar(
      '--ui-surface-canvas',
      fallbackPalette.background,
    ),
    surface: readLiveCssVar('--ui-surface-card', fallbackPalette.surface),
    surfaceAlt: readLiveCssVar(
      '--ui-surface-elevated',
      fallbackPalette.surfaceAlt,
    ),
    text: readLiveCssVar('--ui-ink-primary', fallbackPalette.text),
    border: readLiveCssVar('--ui-border-strong', fallbackPalette.border),
    line: readLiveCssVar('--ui-ink-muted', fallbackPalette.line),
  };
  mermaid.initialize({
    startOnLoad: false,
    securityLevel: 'strict',
    suppressErrorRendering: true,
    maxTextSize: maxVisualizationSource,
    maxEdges: 500,
    theme: 'base',
    themeVariables: {
      background: palette.background,
      primaryColor: palette.surface,
      primaryTextColor: palette.text,
      primaryBorderColor: palette.border,
      secondaryColor: palette.surfaceAlt,
      secondaryTextColor: palette.text,
      secondaryBorderColor: palette.border,
      tertiaryColor: palette.background,
      tertiaryTextColor: palette.text,
      tertiaryBorderColor: palette.border,
      textColor: palette.text,
      lineColor: palette.line,
      mainBkg: palette.surface,
      nodeBorder: palette.border,
      nodeTextColor: palette.text,
      clusterBkg: palette.surfaceAlt,
      clusterBorder: palette.border,
      edgeLabelBackground: palette.background,
      arrowheadColor: palette.line,
      fontFamily: 'Inter, Segoe UI, Microsoft YaHei UI, sans-serif',
    },
    htmlLabels: false,
    flowchart: { useMaxWidth: true, wrappingWidth: 220, minNodeWidth: 164 },
    state: { wrappingWidth: 220, minNodeWidth: 164 },
  });
  const svgId = `seamind-diagram-${++diagramId}`;
  const { svg } = await mermaid.render(svgId, source);
  if (signal.aborted || !output.isConnected) return;
  const diagram = parseSafeSvgElement(svg, { mermaidScopeId: svgId });
  if (!diagram) throw new Error('Mermaid 输出未通过 SVG 安全检查。');
  applyMermaidMindmapTheme(
    diagram,
    {
      ...palette,
      accent: readLiveCssVar('--ui-accent-ink', '#D7AB6F'),
    },
    theme !== 'light',
  );
  diagram.setAttribute('role', 'img');
  diagram.setAttribute('aria-label', 'Mermaid 思维图');
  diagram.classList.add('seamind-diagram-svg');
  const intrinsicWidth = diagram.viewBox.baseVal.width;
  if (Number.isFinite(intrinsicWidth) && intrinsicWidth > 0) {
    diagram.style.minWidth = `${Math.min(intrinsicWidth, 3000)}px`;
    diagram.style.maxWidth = 'none';
  }
  output.replaceChildren(diagram);
}

async function renderPlantUml(
  source: string,
  output: HTMLElement,
  theme: AppTheme,
  signal: AbortSignal,
): Promise<void> {
  if (source.length > maxVisualizationSource)
    throw new Error('PlantUML 源码超过 50 KB。');
  if (signal.aborted || !output.isConnected) return;
  const result = await plantUmlApi.render({
    source,
    dark: theme !== 'light',
    authorizedIncludeDirectory: null,
    cacheKey: null,
  });
  if (signal.aborted || !output.isConnected) return;
  const diagram = sanitizeMermaidSvg(result.svg);
  if (!diagram) throw new Error('PlantUML 输出未通过 SVG 安全检查。');
  diagram.setAttribute('role', 'img');
  diagram.setAttribute('aria-label', 'PlantUML 图表');
  diagram.classList.add('seamind-diagram-svg');
  output.replaceChildren(diagram);
  if (result.diagnostics?.length) {
    const status = document.createElement('small');
    status.className = 'seamind-plantuml-diagnostics';
    status.textContent = result.diagnostics.join(' · ');
    output.append(status);
  }
}

async function renderPele(
  source: string,
  output: HTMLElement,
  signal: AbortSignal,
  dispose: (callback: () => void) => void,
): Promise<void> {
  if (source.length > maxVisualizationSource)
    throw new Error('Pele 代码块超过 50 KB。');

  const { mountAsync } = await import('pele/lazy');
  if (signal.aborted || !output.isConnected) return;

  const mounted = await mountAsync(output, source, {
    zoom: 'auto',
    responsive: true,
    autoDirection: true,
    links: false,
    images: false,
    limit: maxVisualizationSource,
    outputLimit: 300_000,
    maxEdges: 500,
    sanitize: (svg) => {
      const diagram = sanitizeMermaidSvg(svg);
      if (!diagram) throw new Error('Pele 输出未通过 SVG 安全检查。');
      return diagram;
    },
    onError: (error) => {
      if (!signal.aborted)
        showError(
          output,
          error instanceof Error ? error.message : 'Pele 图表渲染失败。',
        );
    },
  });

  if (signal.aborted || !output.isConnected) {
    mounted.destroy();
    return;
  }
  dispose(() => mounted.destroy());
}

async function renderEChartsOption(
  option: Record<string, unknown>,
  output: HTMLElement,
  theme: AppTheme,
  dispose: (callback: () => void) => void,
  signal: AbortSignal,
): Promise<EChartsController | null> {
  const [core, charts, components, renderers] = await Promise.all([
    import('echarts/core'),
    import('echarts/charts'),
    import('echarts/components'),
    import('echarts/renderers'),
  ]);
  if (signal.aborted || !output.isConnected) return null;
  core.use([
    charts.BarChart,
    charts.LineChart,
    charts.PieChart,
    charts.ScatterChart,
    components.TitleComponent,
    components.TooltipComponent,
    components.LegendComponent,
    components.GridComponent,
    components.DatasetComponent,
    renderers.CanvasRenderer,
  ]);
  output.replaceChildren();
  const chart = core.init(output, theme === 'light' ? undefined : 'dark', {
    renderer: 'canvas',
  });
  chart.setOption(option);
  const resizeObserver = new ResizeObserver(() => chart.resize());
  resizeObserver.observe(output);
  let disposed = false;
  const controller: EChartsController = {
    setOption(nextOption) {
      if (!disposed) chart.setOption(nextOption, { notMerge: true });
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      resizeObserver.disconnect();
      chart.dispose();
    },
  };
  dispose(controller.dispose);
  return controller;
}

async function renderECharts(
  source: string,
  output: HTMLElement,
  theme: AppTheme,
  dispose: (callback: () => void) => void,
  signal: AbortSignal,
): Promise<void> {
  await renderEChartsOption(
    parseEChartsOption(source),
    output,
    theme,
    dispose,
    signal,
  );
}

async function renderMathVisualization(
  source: string,
  panel: HTMLElement,
  output: HTMLElement,
  theme: AppTheme,
  dispose: (callback: () => void) => void,
  signal: AbortSignal,
  handlers: CodeBlockHandlers,
  nodePath: string | null,
  readOnly = false,
): Promise<void> {
  let currentSpec = parseMathVisualizationSpec(source);
  if (signal.aborted) return;
  const controls = document.createElement('div');
  controls.className = 'seamind-math-controls';
  const status = document.createElement('span');
  status.className = 'seamind-math-control-status';
  const applyButton = document.createElement('button');
  applyButton.type = 'button';
  applyButton.className = 'seamind-math-apply';
  applyButton.textContent = '应用到 Markdown';
  applyButton.disabled = true;
  const actionRow = document.createElement('div');
  actionRow.className = 'seamind-math-control-actions';
  actionRow.append(status, applyButton);
  const apply = () => {
    if (handlers.onMathVisualizationChange) {
      handlers.onMathVisualizationChange(
        panel.dataset.language || 'seamind-math',
        source,
        JSON.stringify(currentSpec, null, 2),
        nodePath,
      );
      status.textContent = '已写入 Markdown';
      applyButton.disabled = true;
    } else {
      status.textContent = '当前无法写入 Markdown';
    }
  };
  applyButton.addEventListener('click', apply);
  dispose(() => applyButton.removeEventListener('click', apply));

  let chart: EChartsController | null = null;
  let surfaceRenderer: MathSurface3dController | null = null;
  let chartCreation: Promise<EChartsController | null> | null = null;
  let activeRequest:
    | {
        worker: Worker;
        cancel: () => void;
      }
    | undefined;
  let requestTimer: number | undefined;
  let renderTimer: number | undefined;
  let renderRevision = 0;
  const cancelActiveRequest = () => activeRequest?.cancel();
  dispose(() => {
    if (requestTimer !== undefined) window.clearTimeout(requestTimer);
    if (renderTimer !== undefined) window.clearTimeout(renderTimer);
    cancelActiveRequest();
  });

  const calculate = (spec: MathVisualizationSpec) =>
    new Promise<MathVisualizationResult>((resolve, reject) => {
      cancelActiveRequest();
      const worker = new Worker(
        new URL('./math-visualization.worker.ts', import.meta.url),
        { type: 'module' },
      );
      const id = ++diagramId;
      let settled = false;
      const finish = (callback: () => void) => {
        if (settled) return;
        settled = true;
        if (requestTimer !== undefined) window.clearTimeout(requestTimer);
        signal.removeEventListener('abort', handleAbort);
        worker.terminate();
        if (activeRequest?.worker === worker) activeRequest = undefined;
        callback();
      };
      const handleAbort = () =>
        finish(() => reject(new Error('数学可视化计算已取消。')));
      const cancel = () =>
        finish(() => reject(new Error('数学可视化计算已被新参数替换。')));
      activeRequest = { worker, cancel };
      worker.onmessage = (
        event: MessageEvent<MathVisualizationWorkerResponse>,
      ) => {
        if (event.data.id !== id) return;
        finish(() => {
          if (event.data.error) reject(new Error(event.data.error));
          else if (event.data.result) resolve(event.data.result);
          else reject(new Error('数学可视化 Worker 返回了空结果。'));
        });
      };
      worker.onerror = (event) =>
        finish(() =>
          reject(new Error(event.message || '数学可视化 Worker 执行失败。')),
        );
      signal.addEventListener('abort', handleAbort, { once: true });
      requestTimer = window.setTimeout(
        () =>
          finish(() => reject(new Error('数学可视化计算超过 8 秒，已停止。'))),
        8_000,
      );
      worker.postMessage({ id, spec });
    });

  const draw = async (spec: MathVisualizationSpec, revision: number) => {
    try {
      const result = await calculate(spec);
      if (signal.aborted || revision !== renderRevision || !output.isConnected)
        return;
      if (spec.kind === 'surface-3d') {
        if (!result.surface) throw new Error('三维曲面计算没有返回网格数据。');
        if (!surfaceRenderer) {
          const { renderMathSurface3d } = await import('./math-surface-3d');
          if (
            signal.aborted ||
            revision !== renderRevision ||
            !output.isConnected
          )
            return;
          surfaceRenderer = renderMathSurface3d(
            output,
            theme,
            spec,
            result.surface,
          );
          dispose(surfaceRenderer.dispose);
        } else surfaceRenderer.setSurface(spec, result.surface);
        return;
      }
      const option = createMathVisualizationOption(spec, result);
      if (!chart) {
        chartCreation ??= renderEChartsOption(
          option,
          output,
          theme,
          dispose,
          signal,
        ).then((created) => {
          chart = created;
          return created;
        });
        const pendingCreation = chartCreation;
        let renderer: EChartsController | null;
        try {
          renderer = await pendingCreation;
        } finally {
          if (chartCreation === pendingCreation) chartCreation = null;
        }
        if (signal.aborted || revision !== renderRevision || !renderer) return;
        renderer.setOption(option);
      } else chart.setOption(option);
    } catch (error) {
      if (signal.aborted || revision !== renderRevision) return;
      chart?.dispose();
      chart = null;
      surfaceRenderer?.dispose();
      surfaceRenderer = null;
      showError(
        output,
        error instanceof Error ? error.message : '数学可视化计算失败。',
      );
    }
  };

  const scheduleDraw = () => {
    renderRevision += 1;
    const revision = renderRevision;
    if (renderTimer !== undefined) window.clearTimeout(renderTimer);
    cancelActiveRequest();
    renderTimer = window.setTimeout(
      () => void draw(currentSpec, revision),
      100,
    );
  };

  const addSlider = (
    label: string,
    value: number,
    min: number,
    max: number,
    step: number,
    onInput: (value: number) => void,
  ) => {
    const field = document.createElement('label');
    field.className = 'seamind-math-control';
    const heading = document.createElement('span');
    heading.className = 'seamind-math-control-label';
    heading.textContent = label;
    const valueLabel = document.createElement('output');
    valueLabel.textContent = String(value);
    const input = document.createElement('input');
    input.type = 'range';
    input.min = String(min);
    input.max = String(max);
    input.step = String(step);
    input.value = String(value);
    const update = () => {
      valueLabel.textContent = input.value;
      onInput(Number(input.value));
    };
    input.addEventListener('input', update);
    field.append(heading, valueLabel, input);
    controls.append(field);
    dispose(() => input.removeEventListener('input', update));
    return {
      input,
      setRange(nextMin: number, nextMax: number) {
        input.min = String(nextMin);
        input.max = String(nextMax);
      },
      setValue(nextValue: number) {
        input.value = String(nextValue);
        valueLabel.textContent = String(nextValue);
      },
    };
  };

  const markChanged = () => {
    applyButton.disabled = false;
    status.textContent = '拖动预览中；点击应用后写回源文本';
  };
  const setDomainRange = (
    spec: MathVisualizationSpec,
    axis: 'x' | 'y',
    range: [number, number],
  ) => {
    if (axis === 'x') spec.domain.x = range;
    else if (
      spec.kind === 'contour-2d' ||
      spec.kind === 'vector-field-2d' ||
      spec.kind === 'surface-3d'
    )
      spec.domain.y = range;
  };
  const getDomainRange = (
    spec: MathVisualizationSpec,
    axis: 'x' | 'y',
  ): [number, number] | undefined => {
    if (axis === 'x') return spec.domain.x;
    if (
      spec.kind === 'contour-2d' ||
      spec.kind === 'vector-field-2d' ||
      spec.kind === 'surface-3d'
    )
      return spec.domain.y;
    return undefined;
  };
  const addPair = (
    label: string,
    current: [number, number],
    bounds: MathVisualizationRangeControl,
    onInput: (range: [number, number]) => void,
  ) => {
    let range: [number, number] = [...current];
    const sliders: ReturnType<typeof addSlider>[] = [];
    const sync = () => {
      const low = sliders[0];
      const high = sliders[1];
      if (!low || !high) return;
      low.setRange(bounds.min, range[1] - bounds.step);
      high.setRange(range[0] + bounds.step, bounds.max);
      low.setValue(range[0]);
      high.setValue(range[1]);
    };
    sliders.push(
      addSlider(
        label + ' 下限',
        range[0],
        bounds.min,
        range[1] - bounds.step,
        bounds.step,
        (value) => {
          range = [Math.min(value, range[1] - bounds.step), range[1]];
          sync();
          onInput([...range]);
        },
      ),
    );
    sliders.push(
      addSlider(
        label + ' 上限',
        range[1],
        range[0] + bounds.step,
        bounds.max,
        bounds.step,
        (value) => {
          range = [range[0], Math.max(value, range[0] + bounds.step)];
          sync();
          onInput([...range]);
        },
      ),
    );
    sync();
  };

  Object.entries(currentSpec.parameters ?? {}).forEach(([name, parameter]) => {
    addSlider(
      parameter.label || name,
      parameter.value,
      parameter.min,
      parameter.max,
      parameter.step,
      (value) => {
        const next = JSON.parse(
          JSON.stringify(currentSpec),
        ) as MathVisualizationSpec;
        if (next.parameters) next.parameters[name]!.value = value;
        currentSpec = next;
        markChanged();
        scheduleDraw();
      },
    );
  });
  (['x', 'y'] as const).forEach((axis) => {
    const bounds = currentSpec.controls?.domain?.[axis];
    const range = getDomainRange(currentSpec, axis);
    if (!bounds || !range) return;
    addPair(axis + ' 范围', range, bounds, (nextRange) => {
      const next = JSON.parse(
        JSON.stringify(currentSpec),
      ) as MathVisualizationSpec;
      setDomainRange(next, axis, nextRange);
      currentSpec = next;
      markChanged();
      scheduleDraw();
    });
  });
  if (currentSpec.kind === 'integral-1d' && currentSpec.controls?.interval) {
    addPair(
      '积分区间',
      currentSpec.interval,
      currentSpec.controls.interval,
      (range) => {
        const next = JSON.parse(
          JSON.stringify(currentSpec),
        ) as MathVisualizationSpec;
        if (next.kind === 'integral-1d') next.interval = range;
        currentSpec = next;
        markChanged();
        scheduleDraw();
      },
    );
  }

  if (controls.childElementCount > 0) {
    controls.addEventListener('pointerdown', (event) =>
      event.stopPropagation(),
    );
    panel.append(controls, actionRow);
    if (readOnly) {
      controls.hidden = true;
      actionRow.hidden = true;
    }
    dispose(() => {
      controls.replaceChildren();
      actionRow.remove();
    });
  } else {
    applyButton.removeEventListener('click', apply);
  }
  void draw(currentSpec, ++renderRevision);
}

function createPythonPanel(
  pre: HTMLElement,
  source: string,
  language: string,
  theme: AppTheme,
  signal: AbortSignal,
  dispose: (callback: () => void) => void,
  onCodeChange?: CodeBlockHandlers['onCodeChange'],
): HTMLElement {
  const panel = createPanel('Python · 点击运行', 'python');
  const header = panel.querySelector<HTMLElement>(
    '.seamind-code-panel-heading',
  );
  const runButton = document.createElement('button');
  runButton.type = 'button';
  runButton.className = 'seamind-python-run';
  runButton.textContent = '运行';
  runButton.setAttribute('aria-label', '运行 Python 代码');
  header?.append(runButton);

  const editButton = document.createElement('button');
  editButton.type = 'button';
  editButton.className = 'seamind-python-edit';
  editButton.textContent = '编辑代码';
  const saveButton = document.createElement('button');
  saveButton.type = 'button';
  saveButton.textContent = '保存';
  saveButton.hidden = true;
  const cancelButton = document.createElement('button');
  cancelButton.type = 'button';
  cancelButton.textContent = '取消';
  cancelButton.hidden = true;
  header?.append(editButton, saveButton, cancelButton);

  const code = document.createElement('pre');
  code.className = 'seamind-python-source';
  const codeText = document.createElement('code');
  codeText.textContent = source;
  code.append(codeText);
  const editorHost = document.createElement('div');
  editorHost.className = 'seamind-python-editor';
  editorHost.hidden = true;
  const output = document.createElement('pre');
  output.className = 'seamind-python-output';
  output.textContent = '第三方包未启用；可直接使用 Python 标准库。';
  panel.append(code, editorHost, output);

  let currentSource = source;
  let persistedSource = source;
  let editor: CodeMirrorEditorView | null = null;
  let worker: Worker | null = null;
  let timeout: number | undefined;
  const closeEditor = () => {
    editor?.destroy();
    editor = null;
    editorHost.hidden = true;
    code.hidden = false;
    runButton.disabled = false;
    editButton.disabled = false;
    editButton.hidden = false;
    saveButton.hidden = true;
    cancelButton.hidden = true;
  };
  const startEditing = async () => {
    editButton.disabled = true;
    output.textContent = '正在加载 Python 编辑器…';
    try {
      const [codemirror, pythonLanguage] = await Promise.all([
        import('codemirror'),
        import('@codemirror/lang-python'),
      ]);
      if (signal.aborted) return;
      editorHost.hidden = false;
      code.hidden = true;
      runButton.disabled = true;
      editButton.hidden = true;
      saveButton.hidden = false;
      cancelButton.hidden = false;
      const cmCfg = getCodeMirrorThemeConfig(theme);
      editor = new codemirror.EditorView({
        doc: currentSource,
        parent: editorHost,
        extensions: [
          codemirror.basicSetup,
          pythonLanguage.python(),
          codemirror.EditorView.theme(
            {
              '&': {
                fontSize: '12px',
                maxHeight: '240px',
                backgroundColor: cmCfg.bg,
                color: cmCfg.fg,
              },
              '.cm-scroller': { overflow: 'auto', fontFamily: 'monospace' },
              '.cm-gutters': {
                backgroundColor: cmCfg.gutterBg,
                color: cmCfg.gutterFg,
                border: 'none',
              },
            },
            { dark: cmCfg.dark },
          ),
        ],
      });
      editor.focus();
    } catch (error) {
      output.textContent = `编辑器加载失败：${error instanceof Error ? error.message : String(error)}`;
      editButton.disabled = false;
    }
  };
  const openEditor = () => void startEditing();
  const saveEditing = () => {
    if (!editor) return;
    currentSource = editor.state.doc.toString();
    codeText.textContent = currentSource;
    const previousSource = persistedSource;
    persistedSource = currentSource;
    closeEditor();
    onCodeChange?.(language, previousSource, currentSource);
    output.textContent = '代码已保存到 Markdown。';
  };
  const cancelEditing = () => {
    if (!editor) return;
    closeEditor();
    output.textContent = '已取消编辑，代码未更改。';
  };
  const run = () => {
    if (signal.aborted) return;
    if (timeout !== undefined) window.clearTimeout(timeout);
    if (currentSource.length > 30_000) {
      output.textContent = 'Python 代码块超过 30 KB。';
      return;
    }
    worker ??= new Worker(new URL('./python.worker.ts', import.meta.url), {
      type: 'module',
    });
    runButton.disabled = true;
    runButton.textContent = '启动中…';
    output.textContent = '正在启动 Python WebAssembly…';
    const workerRef = worker;
    worker.onmessage = (event: MessageEvent<PythonWorkerMessage>) => {
      if (worker !== workerRef) return;
      if (timeout !== undefined) window.clearTimeout(timeout);
      runButton.disabled = false;
      runButton.textContent = '重新运行';
      output.textContent =
        event.data.type === 'error'
          ? `错误：${event.data.error || '执行失败'}`
          : event.data.output || '执行完成（无输出）。';
    };
    worker.onerror = (event) => {
      if (worker !== workerRef) return;
      if (timeout !== undefined) window.clearTimeout(timeout);
      runButton.disabled = false;
      runButton.textContent = '重新运行';
      output.textContent = `Python Worker 错误：${event.message}`;
      worker?.terminate();
      worker = null;
    };
    const indexURL = new URL('pyodide/', document.baseURI).href;
    const moduleURL = new URL('pyodide/pyodide.mjs', document.baseURI).href;
    worker.postMessage({ source: currentSource, indexURL, moduleURL });
    timeout = window.setTimeout(() => {
      worker?.terminate();
      worker = null;
      runButton.disabled = false;
      runButton.textContent = '重新运行';
      output.textContent = '执行超过 20 秒，已停止本次 Python Worker。';
    }, 20_000);
  };
  runButton.addEventListener('click', run);
  editButton.addEventListener('click', openEditor);
  saveButton.addEventListener('click', saveEditing);
  cancelButton.addEventListener('click', cancelEditing);
  dispose(() => {
    runButton.removeEventListener('click', run);
    editButton.removeEventListener('click', openEditor);
    saveButton.removeEventListener('click', saveEditing);
    cancelButton.removeEventListener('click', cancelEditing);
    if (timeout !== undefined) window.clearTimeout(timeout);
    worker?.terminate();
    worker = null;
    editor?.destroy();
    editor = null;
  });
  replacePre(pre, panel, source, 'python', dispose);
  return panel;
}

function createTerminalCommandPanel(
  pre: HTMLElement,
  source: string,
  language: string,
  signal: AbortSignal,
  dispose: (callback: () => void) => void,
  onTerminalCommand?: CodeBlockHandlers['onTerminalCommand'],
): HTMLElement {
  const panel = createPanel(
    `${language.toUpperCase()} · 本机终端`,
    'terminal-code',
  );
  const header = panel.querySelector<HTMLElement>(
    '.seamind-code-panel-heading',
  );
  const sendButton = document.createElement('button');
  sendButton.type = 'button';
  sendButton.className = 'seamind-terminal-code-run';
  sendButton.textContent = '请求运行';
  sendButton.setAttribute('aria-label', '请求在本机终端运行此命令');
  header?.append(sendButton);
  const code = document.createElement('pre');
  code.className = 'seamind-terminal-code-source';
  code.textContent = source;
  const output = document.createElement('pre');
  output.className = 'seamind-terminal-code-output';
  output.hidden = true;
  const note = document.createElement('p');
  note.className = 'seamind-terminal-code-note';
  note.textContent = '点击后先预览完整命令；确认后才会在本机终端执行。';
  if (new TextEncoder().encode(source).length > 40_000) {
    sendButton.disabled = true;
    sendButton.textContent = '命令过长';
    note.textContent = '终端命令超过 40 KB，无法发送。';
  }
  panel.append(code, note, output);
  const requestRun = () => {
    if (signal.aborted) return;
    if (!onTerminalCommand) return;
    sendButton.disabled = true;
    sendButton.textContent = '等待确认';
    output.hidden = false;
    output.textContent = '等待确认并启动终端…';
    onTerminalCommand(language, source, (result) => {
      if (signal.aborted) return;
      output.textContent = result || '执行完成（无输出）。';
      sendButton.disabled = false;
      sendButton.textContent = '请求运行';
    });
  };
  sendButton.addEventListener('click', requestRun);
  dispose(() => sendButton.removeEventListener('click', requestRun));
  replacePre(pre, panel, source, language, dispose);
  return panel;
}

function createCPanel(
  pre: HTMLElement,
  source: string,
  language: string,
  theme: AppTheme,
  signal: AbortSignal,
  dispose: (callback: () => void) => void,
  onCodeChange?: CodeBlockHandlers['onCodeChange'],
  onRunInTerminal?: CodeBlockHandlers['onRunInTerminal'],
): HTMLElement {
  const isCpp = language === 'cpp' || language === 'c++' || language === 'cxx';
  const langName = isCpp ? 'C++' : 'C';
  const panel = createPanel(`${langName} · 本机编译运行`, 'c-runner');
  const header = panel.querySelector<HTMLElement>(
    '.seamind-code-panel-heading',
  );

  const actions = document.createElement('div');
  actions.className = 'seamind-c-actions';

  const runButton = document.createElement('button');
  runButton.type = 'button';
  runButton.className = 'seamind-c-run';
  runButton.textContent = '▶ 运行';
  runButton.setAttribute('aria-label', `编译并在本地运行 ${langName} 代码`);

  const termButton = document.createElement('button');
  termButton.type = 'button';
  termButton.className = 'seamind-c-term-run';
  termButton.textContent = '在终端运行 ↗';
  termButton.setAttribute(
    'aria-label',
    `在右侧/底部终端中编译并交互运行 ${langName} 代码`,
  );

  const stdinToggle = document.createElement('button');
  stdinToggle.type = 'button';
  stdinToggle.className = 'seamind-c-stdin-btn';
  stdinToggle.textContent = '输入 (stdin) ▾';
  stdinToggle.setAttribute('aria-label', '展开或收起标准输入框');

  const editButton = document.createElement('button');
  editButton.type = 'button';
  editButton.className = 'seamind-c-edit';
  editButton.textContent = '编辑代码';

  const saveButton = document.createElement('button');
  saveButton.type = 'button';
  saveButton.className = 'seamind-c-save';
  saveButton.textContent = '保存';
  saveButton.hidden = true;

  const cancelButton = document.createElement('button');
  cancelButton.type = 'button';
  cancelButton.className = 'seamind-c-cancel';
  cancelButton.textContent = '取消';
  cancelButton.hidden = true;

  actions.append(
    runButton,
    termButton,
    stdinToggle,
    editButton,
    saveButton,
    cancelButton,
  );
  header?.append(actions);

  // Stdin drawer
  const stdinDrawer = document.createElement('div');
  stdinDrawer.className = 'seamind-c-stdin-drawer';
  stdinDrawer.hidden = true;

  const stdinTextarea = document.createElement('textarea');
  stdinTextarea.className = 'seamind-c-stdin-input';
  stdinTextarea.placeholder =
    '预设标准输入 (stdin)：若代码包含 scanf / getchar / fgets，请在此预置输入（多项以换行或空格分隔）...';
  stdinDrawer.append(stdinTextarea);

  // Code source
  const code = document.createElement('pre');
  code.className = 'seamind-c-source';
  const codeText = document.createElement('code');
  codeText.textContent = source;
  code.append(codeText);

  // CodeMirror editor host
  const editorHost = document.createElement('div');
  editorHost.className = 'seamind-c-editor';
  editorHost.hidden = true;

  // Console output area
  const consoleArea = document.createElement('div');
  consoleArea.className = 'seamind-c-console';

  const consoleBar = document.createElement('div');
  consoleBar.className = 'seamind-c-console-bar';
  const consoleStatus = document.createElement('span');
  consoleStatus.className = 'seamind-c-console-status';
  consoleStatus.textContent = '本地 GCC 就绪';
  const clearButton = document.createElement('button');
  clearButton.type = 'button';
  clearButton.className = 'seamind-c-console-clear';
  clearButton.textContent = '清空控制台';
  consoleBar.append(consoleStatus, clearButton);

  const output = document.createElement('pre');
  output.className = 'seamind-c-output';
  output.textContent =
    '点击「▶ 运行」在本地环境编译执行，或点击「在终端运行 ↗」以全功能终端交互。';
  consoleArea.append(consoleBar, output);

  panel.append(stdinDrawer, code, editorHost, consoleArea);

  let currentSource = source;
  let persistedSource = source;
  let editor: CodeMirrorEditorView | null = null;

  // Stdin drawer toggle
  const toggleStdin = () => {
    stdinDrawer.hidden = !stdinDrawer.hidden;
    stdinToggle.textContent = stdinDrawer.hidden
      ? '输入 (stdin) ▾'
      : '收起输入 ▴';
    if (!stdinDrawer.hidden) {
      stdinTextarea.focus();
    }
  };
  stdinToggle.addEventListener('click', toggleStdin);

  // Clear output
  const clearConsole = () => {
    output.textContent = '';
    consoleStatus.textContent = '已清空';
    consoleStatus.className = 'seamind-c-console-status';
  };
  clearButton.addEventListener('click', clearConsole);

  // Editor functions
  const closeEditor = () => {
    editor?.destroy();
    editor = null;
    editorHost.hidden = true;
    code.hidden = false;
    runButton.disabled = false;
    termButton.disabled = false;
    editButton.disabled = false;
    editButton.hidden = false;
    saveButton.hidden = true;
    cancelButton.hidden = true;
  };

  const startEditing = async () => {
    editButton.disabled = true;
    try {
      const codemirror = await import('codemirror');
      if (signal.aborted) return;
      editorHost.hidden = false;
      code.hidden = true;
      runButton.disabled = true;
      termButton.disabled = true;
      editButton.hidden = true;
      saveButton.hidden = false;
      cancelButton.hidden = false;
      const cmCfg = getCodeMirrorThemeConfig(theme);
      editor = new codemirror.EditorView({
        doc: currentSource,
        parent: editorHost,
        extensions: [
          codemirror.basicSetup,
          codemirror.EditorView.theme(
            {
              '&': {
                fontSize: '12px',
                maxHeight: '320px',
                backgroundColor: cmCfg.bg,
                color: cmCfg.fg,
              },
              '.cm-scroller': { overflow: 'auto', fontFamily: 'monospace' },
              '.cm-gutters': {
                backgroundColor: cmCfg.gutterBg,
                color: cmCfg.gutterFg,
                border: 'none',
              },
            },
            { dark: cmCfg.dark },
          ),
        ],
      });
      editor.focus();
    } catch (error) {
      output.textContent = `编辑器加载失败：${error instanceof Error ? error.message : String(error)}`;
      editButton.disabled = false;
    }
  };

  const saveEditing = () => {
    if (!editor) return;
    currentSource = editor.state.doc.toString();
    codeText.textContent = currentSource;
    const previousSource = persistedSource;
    persistedSource = currentSource;
    closeEditor();
    onCodeChange?.(language, previousSource, currentSource);
    consoleStatus.textContent = '代码已保存到笔记';
  };

  const cancelEditing = () => {
    if (!editor) return;
    closeEditor();
  };

  editButton.addEventListener('click', () => void startEditing());
  saveButton.addEventListener('click', saveEditing);
  cancelButton.addEventListener('click', cancelEditing);

  // Run in Mode A
  const runCode = async () => {
    if (signal.aborted) return;
    runButton.disabled = true;
    runButton.textContent = '编译运行中…';
    consoleStatus.textContent = '正在编译…';
    consoleStatus.className = 'seamind-c-console-status is-running';

    try {
      const stdinInput = stdinTextarea.value.trim()
        ? stdinTextarea.value
        : null;
      const result = await systemApi.runCCode({
        source: currentSource,
        stdinInput,
        isCpp,
      });

      if (signal.aborted) return;

      runButton.disabled = false;
      runButton.textContent = '▶ 重新运行';

      if (result.success) {
        consoleStatus.textContent = `运行成功 (耗时 ${result.durationMs}ms, 退出码 ${result.exitCode ?? 0})`;
        consoleStatus.className = 'seamind-c-console-status is-success';
        const displayOut = result.stdout || '(程序执行完成，无标准输出)';
        output.textContent = result.stderr
          ? `${displayOut}\n\n[编译提示/警告]:\n${result.stderr}`
          : displayOut;
      } else {
        const stageDesc =
          result.stage === 'compilation'
            ? '编译错误'
            : result.stage === 'timeout'
              ? '执行超时'
              : '运行时错误';
        consoleStatus.textContent = `${stageDesc} (退出码 ${result.exitCode ?? -1})`;
        consoleStatus.className = 'seamind-c-console-status is-error';
        const combined = [result.stderr, result.stdout]
          .filter(Boolean)
          .join('\n');
        output.textContent = combined || '程序异常退出。';
      }
    } catch (err) {
      if (signal.aborted) return;
      runButton.disabled = false;
      runButton.textContent = '▶ 运行';
      consoleStatus.textContent = '执行失败';
      consoleStatus.className = 'seamind-c-console-status is-error';
      output.textContent = `启动失败：${err instanceof Error ? err.message : String(err)}`;
    }
  };

  runButton.addEventListener('click', () => void runCode());

  // Run in Mode B (Terminal)
  const runInTerminal = () => {
    if (signal.aborted) return;
    // Extract title if present from comments like // summing.c or /* summing.c */
    const titleMatch = currentSource.match(
      /(?:\/\/|\/\*)\s*([a-zA-Z0-9_\-.]+\.(?:c|cpp|cc|cxx|h))/i,
    );
    const suggestedTitle = titleMatch
      ? titleMatch[1].replace(/\.[^.]+$/, '')
      : undefined;
    onRunInTerminal?.(language, currentSource, suggestedTitle);
    consoleStatus.textContent = '已在右侧终端启动运行';
  };
  termButton.addEventListener('click', runInTerminal);

  dispose(() => {
    stdinToggle.removeEventListener('click', toggleStdin);
    clearButton.removeEventListener('click', clearConsole);
    saveButton.removeEventListener('click', saveEditing);
    cancelButton.removeEventListener('click', cancelEditing);
    editor?.destroy();
    editor = null;
  });

  replacePre(pre, panel, source, language, dispose);
  return panel;
}

export async function hydrateCodeBlocks(
  container: ParentNode,
  theme: AppTheme,
  signal: AbortSignal,
  handlers: CodeBlockHandlers = {},
  options: CodeBlockHydrationOptions = {},
): Promise<() => void> {
  const cleanupCallbacks: Array<() => void> = [];
  let cleaned = false;
  const dispose = (callback: () => void) => cleanupCallbacks.push(callback);
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    cleanupCallbacks
      .splice(0)
      .reverse()
      .forEach((callback) => callback());
    signal.removeEventListener('abort', cleanup);
  };
  signal.addEventListener('abort', cleanup, { once: true });

  const isMindmapMode = options.mode !== 'markdown-preview';
  if (isMindmapMode && !signal.aborted && !cleaned) {
    hydrateMindmapTables(container, dispose);
    hydrateMindmapNoteCards(container, {
      onEditNote: handlers.onEditNodeNote,
      dispose,
    });
  }
  const codeNodes = Array.from(
    container.querySelectorAll<HTMLElement>('pre > code'),
  );
  const previewFences =
    !isMindmapMode && options.markdownSource
      ? findMarkdownCodeFences(options.markdownSource)
      : [];
  const articleNotes =
    !isMindmapMode && options.articleCode && previewFences.length
      ? indexCodeFootnotes(options.markdownSource ?? '')
      : undefined;
  const usedPreviewFences = new Set<number>();
  for (const code of codeNodes) {
    if (signal.aborted || cleaned) break;
    const pre = code.parentElement;
    if (
      !(pre instanceof HTMLElement) ||
      pre.dataset.seamindHydrated ||
      pre.closest('.seamind-code-panel, .seamind-node-note')
    ) {
      continue;
    }
    const rawLanguage =
      Array.from(code.classList)
        .find((name) => name.startsWith('language-'))
        ?.slice('language-'.length)
        .toLowerCase() ?? '';
    const source = code.textContent ?? '';

    if (rawLanguage === 'seamind-excel') {
      const nodePath =
        pre.closest<SVGGElement>('g.markmap-node')?.getAttribute('data-path') ??
        undefined;
      const docRelativePath = options.documentRelativePath?.trim();
      const excelCard = buildMindmapExcelCard({
        source,
        nodePath,
        loadDataset: docRelativePath
          ? async (assetId) => {
              const rawJson = await libraryApi.readMindmapTableAsset({
                documentRelativePath: docRelativePath,
                assetId,
              });
              return JSON.parse(rawJson) as StoredExcelTablePayload;
            }
          : undefined,
        signal,
        dispose,
      });
      if (excelCard) {
        replacePre(pre, excelCard, source, 'seamind-excel', dispose);
        continue;
      }
    }

    if (!isMindmapMode && !isDiagramCodeLanguage(rawLanguage)) {
      const fenceIndex = previewFences.findIndex(
        (fence, index) =>
          !usedPreviewFences.has(index) &&
          fence.language.toLowerCase() === rawLanguage &&
          normalizeFenceSource(fence.code) === normalizeFenceSource(source),
      );
      if (fenceIndex >= 0) usedPreviewFences.add(fenceIndex);
      decorateReadableCodeBlock(
        pre,
        source,
        rawLanguage,
        dispose,
        handlers.onOpenCodeBlockEditor,
        options.markdownSource,
        options,
        handlers,
        fenceIndex >= 0 ? previewFences[fenceIndex] : undefined,
        articleNotes,
      );
      continue;
    }

    if (
      isMindmapMode &&
      (!rawLanguage || !isDiagramCodeLanguage(rawLanguage))
    ) {
      const effectiveLanguage =
        rawLanguage ||
        (source.includes('\n') ? detectCodeLanguageFromSource(source) : 'text');
      const panel = createMindmapCodeCard({
        pre,
        source,
        rawLanguage,
        language: effectiveLanguage,
        theme,
        signal,
        dispose,
        handlers,
        cwd: options.cwd,
      });
      replacePre(pre, panel, source, effectiveLanguage, dispose);
      continue;
    }

    const language = rawLanguage;
    if (
      !language ||
      ![
        'mermaid',
        'svg',
        'pele',
        'plantuml',
        'puml',
        'echarts',
        'echart',
        'seamind-math',
        'seamind-viz',
        'python',
        'py',
        'powershell',
        'pwsh',
        'c',
        'cpp',
        'c++',
        'cxx',
      ].includes(language)
    )
      continue;

    if (
      language === 'c' ||
      language === 'cpp' ||
      language === 'c++' ||
      language === 'cxx'
    ) {
      createCPanel(
        pre,
        source,
        language,
        theme,
        signal,
        dispose,
        handlers.onCodeChange,
        handlers.onRunInTerminal,
      );
      continue;
    }

    if (language === 'python' || language === 'py') {
      if (options.mode === 'markdown-preview') continue;
      createPythonPanel(
        pre,
        source,
        language,
        theme,
        signal,
        dispose,
        handlers.onCodeChange,
      );
      continue;
    }

    if (language === 'powershell' || language === 'pwsh') {
      if (options.mode === 'markdown-preview') continue;
      createTerminalCommandPanel(
        pre,
        source,
        language,
        signal,
        dispose,
        handlers.onTerminalCommand,
      );
      continue;
    }

    const isMermaid = language === 'mermaid';
    const isSvg = language === 'svg';
    const isPele = language === 'pele';
    const isPlantUml = language === 'plantuml' || language === 'puml';
    const isMathVisualization =
      language === 'seamind-math' || language === 'seamind-viz';
    const panel = createPanel(
      isSvg
        ? 'SVG 图形'
        : isMermaid
          ? 'MERMAID'
          : isPlantUml
            ? 'PLANTUML'
            : isMathVisualization
              ? '数学可视化'
              : 'ECharts 图表',
      isSvg
        ? 'svg'
        : isMermaid
          ? 'mermaid'
          : isPlantUml
            ? 'plantuml'
            : isMathVisualization
              ? 'math'
              : 'echarts',
    );
    if (isPele) {
      panel.classList.remove('seamind-echarts-panel');
      panel.classList.add('seamind-pele-panel');
      const label = panel.querySelector('.seamind-code-panel-heading strong');
      if (label) label.textContent = 'PELE · MERMAID SVG';
    }
    if (isPlantUml && handlers.onOpenPlantUmlEditor) {
      const editButton = document.createElement('button');
      editButton.type = 'button';
      editButton.className = 'seamind-plantuml-edit';
      editButton.textContent = '在画布中编辑';
      editButton.setAttribute('aria-label', '在思维导图画布中编辑 PlantUML');
      let persistedSource = source;
      const lineRange = pre.dataset.lines?.split(',').map(Number);
      const sourceRange =
        lineRange?.length === 2 && lineRange.every(Number.isFinite)
          ? { lineIndex: lineRange[0]! + 1, endLineIndex: lineRange[1]! }
          : undefined;
      const openEditor = () => {
        handlers.onOpenPlantUmlEditor?.(
          persistedSource,
          language as 'plantuml' | 'puml',
          (nextSource) => {
            const updated = handlers.onCodeChange?.(
              language,
              persistedSource,
              nextSource,
              sourceRange,
            );
            if (updated === false)
              throw new Error('无法定位原 PlantUML 围栏，Markdown 未更新。');
            persistedSource = nextSource;
          },
          sourceRange,
        );
      };
      editButton.addEventListener('click', openEditor);
      panel.querySelector('.seamind-code-panel-heading')?.append(editButton);
      dispose(() => editButton.removeEventListener('click', openEditor));
    }
    const output = document.createElement('div');
    output.className = 'seamind-viz-output';
    panel.append(output);
    replacePre(pre, panel, source, language, dispose);

    if (isSvg) {
      try {
        renderStaticSvg(source, output);
      } catch (error) {
        if (!signal.aborted)
          showError(
            output,
            error instanceof Error ? error.message : 'SVG 图形渲染失败。',
          );
      }
    } else if (isPele) {
      try {
        await renderPele(source, output, signal, dispose);
      } catch (error) {
        if (!signal.aborted)
          showError(
            output,
            error instanceof Error ? error.message : 'Pele 图表渲染失败。',
          );
      }
    } else if (isMermaid) {
      try {
        await renderMermaid(source, output, theme, signal);
        if (!signal.aborted && output.isConnected)
          attachMermaidFullscreen(panel, output, dispose);
      } catch (error) {
        if (!signal.aborted)
          showError(
            output,
            error instanceof Error ? error.message : 'Mermaid 渲染失败。',
          );
      }
    } else if (isPlantUml) {
      try {
        await renderPlantUml(source, output, theme, signal);
      } catch (error) {
        if (!signal.aborted)
          showError(
            output,
            error instanceof Error ? error.message : 'PlantUML 渲染失败。',
          );
      }
    } else if (isMathVisualization) {
      try {
        await renderMathVisualization(
          source,
          panel,
          output,
          theme,
          dispose,
          signal,
          handlers,
          pre
            .closest<SVGGElement>('g.markmap-node')
            ?.getAttribute('data-path') ?? null,
          options.mode === 'markdown-preview',
        );
      } catch (error) {
        if (!signal.aborted)
          showError(
            output,
            error instanceof Error ? error.message : '数学可视化渲染失败。',
          );
      }
    } else {
      try {
        await renderECharts(source, output, theme, dispose, signal);
      } catch (error) {
        if (!signal.aborted)
          showError(
            output,
            error instanceof Error ? error.message : 'ECharts 渲染失败。',
          );
      }
    }
  }
  if (isMindmapMode && !signal.aborted && !cleaned) {
    hydrateMindmapMedia(container, dispose, {
      signal,
      documentRelativePath: options.documentRelativePath,
      onZoomImage: handlers.onZoomImage,
    });
  }
  if (signal.aborted) cleanup();
  return cleanup;
}
