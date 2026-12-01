import { memo, useState, type ReactNode } from 'react';
import type { Theme } from '../../app/app-storage';
import type { DataScalarValue } from '../terminal-api';
import {
  truncateOutputForDisplay,
  type CodeLabOutputItem,
} from '../terminal-codelab-model';
import {
  KatexOutputBlock,
  SafeSvgOutput,
  SandboxedHtmlTableFrame,
} from '../TerminalRichContent';
import { CodeLabInteractivePlot } from './CodeLabInteractivePlot';
import { CodeLabParamForm } from './CodeLabParamForm';
import { QuantDataGrid } from './QuantDataGrid';

/* ==========================================================================
   Seamind CodeLab — Extensible MIME Output Renderer Registry
   Inspired by JupyterLab / BeakerX MIME renderer architecture:
   Every output kind registers a dedicated renderer so new rich types
   (tables, interactive ECharts plots, live param forms, etc.) plug in cleanly.
   ========================================================================== */

export interface OutputRenderContext {
  cellId: string;
  index: number;
  theme: Theme;
  isRunning: boolean;
  cellParams?: Record<string, DataScalarValue>;
  onZoomImage: (src: string) => void;
  onChangeSqlPage?: (cellId: string, nextPage: number) => void;
  onChangeCellParams?: (
    cellId: string,
    nextParams: Record<string, DataScalarValue>,
    autoRun: boolean,
  ) => void;
  onInspectBusVar?: (varName: string) => void;
}

export type OutputRendererFn<
  K extends CodeLabOutputItem['kind'] = CodeLabOutputItem['kind'],
> = (
  item: Extract<CodeLabOutputItem, { kind: K }>,
  ctx: OutputRenderContext,
) => ReactNode;

export const GuardedTextOutput = memo(function GuardedTextOutput({
  text,
  className,
}: {
  text: string;
  className: string;
}) {
  const [expanded, setExpanded] = useState(false);
  const slice = truncateOutputForDisplay(text);

  if (!slice.truncated || expanded) {
    return (
      <div className="codelab-text-block">
        <pre className={className}>{text}</pre>
        {slice.truncated && expanded && (
          <button
            type="button"
            className="codelab-output-expand-btn"
            onClick={() => setExpanded(false)}
          >
            收起长输出（共 {slice.totalLines.toLocaleString()} 行）
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="codelab-text-block">
      <pre className={className}>{slice.previewText}</pre>
      <button
        type="button"
        className="codelab-output-expand-btn"
        onClick={() => setExpanded(true)}
      >
        展开全部输出（共 {slice.totalLines.toLocaleString()} 行 ·{' '}
        {(slice.totalChars / 1024).toFixed(1)} KB）
      </button>
    </div>
  );
});

type AnyOutputRendererFn = (
  item: CodeLabOutputItem,
  ctx: OutputRenderContext,
) => ReactNode;

const REGISTRY = new Map<CodeLabOutputItem['kind'], AnyOutputRendererFn>();

export function registerCodeLabOutputRenderer<
  K extends CodeLabOutputItem['kind'],
>(kind: K, renderer: OutputRendererFn<K>): void {
  REGISTRY.set(kind, renderer as unknown as AnyOutputRendererFn);
}

export function getRegisteredCodeLabOutputKinds(): CodeLabOutputItem['kind'][] {
  return Array.from(REGISTRY.keys());
}

export function hasCodeLabOutputRenderer(
  kind: CodeLabOutputItem['kind'],
): boolean {
  return REGISTRY.has(kind);
}

// Built-in MIME renderers
registerCodeLabOutputRenderer('stream', (out, ctx) => (
  <GuardedTextOutput
    key={ctx.index}
    text={out.text}
    className={`codelab-stream is-${out.name}`}
  />
));

registerCodeLabOutputRenderer('text', (out, ctx) => (
  <GuardedTextOutput
    key={ctx.index}
    text={out.text}
    className="codelab-text-out"
  />
));

registerCodeLabOutputRenderer('image/png', (out, ctx) => {
  const handleDownloadImage = () => {
    const a = document.createElement('a');
    a.href = out.dataUrl;
    const ext = out.dataUrl.startsWith('data:image/jpeg')
      ? 'jpg'
      : out.dataUrl.startsWith('data:image/webp')
        ? 'webp'
        : 'png';
    a.download = `seamind_chart_${ctx.index + 1}.${ext}`;
    a.click();
  };
  return (
    <div key={ctx.index} className="codelab-image-wrap">
      <div className="codelab-image-toolbar">
        <button
          type="button"
          className="codelab-image-action-btn"
          onClick={() => ctx.onZoomImage(out.dataUrl)}
        >
          放大查看
        </button>
        <button
          type="button"
          className="codelab-image-action-btn"
          onClick={handleDownloadImage}
        >
          下载图片
        </button>
      </div>
      <img
        src={out.dataUrl}
        alt="实验绘图输出（点击放大）"
        title="点击放大查看图表"
        onClick={() => ctx.onZoomImage(out.dataUrl)}
      />
    </div>
  );
});

registerCodeLabOutputRenderer('image/svg+xml', (out, ctx) => (
  <SafeSvgOutput key={ctx.index} svg={out.svg} />
));

registerCodeLabOutputRenderer('text/html', (out, ctx) => (
  <SandboxedHtmlTableFrame key={ctx.index} html={out.html} theme={ctx.theme} />
));

registerCodeLabOutputRenderer('text/latex', (out, ctx) => (
  <KatexOutputBlock key={ctx.index} latex={out.latex} />
));

registerCodeLabOutputRenderer('table', (out, ctx) => (
  <QuantDataGrid
    key={ctx.index}
    table={out}
    isRunning={ctx.isRunning}
    onChangePage={
      ctx.onChangeSqlPage
        ? (nextPage) => ctx.onChangeSqlPage?.(ctx.cellId, nextPage)
        : undefined
    }
    onInspectBusVar={ctx.onInspectBusVar}
  />
));

registerCodeLabOutputRenderer('seamind/plot', (out, ctx) => (
  <CodeLabInteractivePlot key={ctx.index} spec={out.spec} />
));

registerCodeLabOutputRenderer('seamind/form', (out, ctx) => (
  <CodeLabParamForm
    key={ctx.index}
    spec={out.spec}
    cellParams={ctx.cellParams}
    isRunning={ctx.isRunning}
    onChangeParams={
      ctx.onChangeCellParams
        ? (nextParams, autoRun) =>
            ctx.onChangeCellParams?.(ctx.cellId, nextParams, autoRun)
        : undefined
    }
  />
));

registerCodeLabOutputRenderer('error', (out, ctx) => (
  <GuardedTextOutput
    key={ctx.index}
    text={out.message}
    className="codelab-error-out"
  />
));

export function renderCodeLabOutputItem(
  item: CodeLabOutputItem,
  ctx: OutputRenderContext,
): ReactNode {
  const fn = REGISTRY.get(item.kind);
  if (fn) {
    return fn(item, ctx);
  }
  return (
    <GuardedTextOutput
      key={ctx.index}
      text={`[Unsupported output MIME: ${(item as { kind: string }).kind}]`}
      className="codelab-text-out"
    />
  );
}
