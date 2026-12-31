import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import katex from 'katex';
import markdownItKatex from '@vscode/markdown-it-katex';
import { Transformer } from 'markmap-lib';
import { pluginFrontmatter } from 'markmap-lib/plugins';
import type { PureNode } from 'markmap-lib';
import { Markmap, type Markmap as MarkmapInstance } from 'markmap-view';
import type { Theme } from '../../../app/app-storage';
import { markdownBody, markdownForMindmap } from '../../../mindmap/commands';
import { mindmapBranchOptions } from '../../../mindmap/map-style-colors';
import {
  observeMindmapViewport,
  openMindmapViewport,
} from '../../../mindmap/mindmap-viewport';

let sharedTransformer: Transformer | null = null;

function getSplitMindmapTransformer(): Transformer {
  if (!sharedTransformer) {
    const inst = new Transformer([pluginFrontmatter]);
    inst.md.set({ html: false });
    const katexPlugin: unknown = markdownItKatex;
    inst.md.use(
      typeof katexPlugin === 'function'
        ? (katexPlugin as Parameters<typeof inst.md.use>[0])
        : (katexPlugin as { default: Parameters<typeof inst.md.use>[0] })
            .default,
      { katex, throwOnError: false },
    );
    sharedTransformer = inst;
  }
  return sharedTransformer;
}

function normalizeMindmapMarkdown(markdown: string, title: string): string {
  const prepared = markdownForMindmap(markdown);
  const body = markdownBody(prepared).trim();
  if (!body) return `# ${title || '未命名导图'}\n`;
  if (/^#{1,6}\s/m.test(body)) return body;
  // Convert plain lines/paragraphs into a clean bullet tree under the document title
  const lines = body
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => (/^[-*+]\s|^\d+\.\s/.test(l) ? l : `- ${l}`));
  return `# ${title || '未命名导图'}\n\n${lines.join('\n')}`;
}

function applyFoldDepth(node: PureNode, maxDepth: number, depth = 0): void {
  if (!node.payload) node.payload = {};
  node.payload.fold =
    depth >= maxDepth && (node.children?.length ?? 0) > 0 ? 1 : 0;
  if (node.children) {
    for (const child of node.children) {
      applyFoldDepth(child, maxDepth, depth + 1);
    }
  }
}

export interface IdeSplitMindmapCanvasProps {
  markdown: string;
  title: string;
  theme: Theme;
}

export const IdeSplitMindmapCanvas = memo(function IdeSplitMindmapCanvas({
  markdown,
  title,
  theme,
}: IdeSplitMindmapCanvasProps) {
  const svgRef = useRef<SVGSVGElement>(null);
  const mapRef = useRef<MarkmapInstance | null>(null);
  const rootRef = useRef<PureNode | null>(null);
  const [renderError, setRenderError] = useState<string | null>(null);

  const normalizedMd = useMemo(
    () => normalizeMindmapMarkdown(markdown, title),
    [markdown, title],
  );

  // Unified Markmap lifecycle: create -> await setData -> frame viewport -> recover if hidden/zero-sized
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    let cancelled = false;
    let recoveryTimer: number | null = null;

    svg.innerHTML = '';
    const map = Markmap.create(svg, {
      autoFit: false,
      duration: 200,
      direction: 'both',
      ...mindmapBranchOptions('cards', theme),
      maxWidth: 320,
      spacingHorizontal: 64,
      spacingVertical: 8,
      fitRatio: 0.9,
      pan: true,
      zoom: true,
    });
    mapRef.current = map;
    const stopObservingViewport = observeMindmapViewport(map, svg);

    void (async () => {
      try {
        const { root } = getSplitMindmapTransformer().transform(normalizedMd);
        if (cancelled) return;
        rootRef.current = root;
        setRenderError(null);
        await map.setData(root, { initialExpandLevel: -1 });
        if (cancelled || mapRef.current !== map) return;
        openMindmapViewport(map, svg);

        // Post-layout visibility check in case flex container measured 0px on initial frame
        recoveryTimer = window.setTimeout(() => {
          if (cancelled || mapRef.current !== map) return;
          const vp = svg.getBoundingClientRect();
          if (vp.width < 10 || vp.height < 10) return;
          const nodes = [
            ...svg.querySelectorAll<SVGGElement>('g.markmap-node'),
          ];
          const hasVisible = nodes.some((node) => {
            const b = node.getBoundingClientRect();
            return (
              b.width > 0 &&
              b.height > 0 &&
              b.right > vp.left &&
              b.left < vp.right &&
              b.bottom > vp.top &&
              b.top < vp.bottom
            );
          });
          if (!nodes.length || !hasVisible) {
            void map.setData(undefined, undefined, {}).then(() => {
              if (!cancelled && mapRef.current === map) {
                openMindmapViewport(map, svg);
              }
            });
          }
        }, 200);
      } catch (err: unknown) {
        if (!cancelled) {
          setRenderError(
            err instanceof Error ? err.message : '思维导图渲染失败',
          );
        }
      }
    })();

    return () => {
      cancelled = true;
      if (recoveryTimer !== null) window.clearTimeout(recoveryTimer);
      stopObservingViewport();
      map.destroy();
      if (mapRef.current === map) mapRef.current = null;
    };
  }, [normalizedMd, theme]);

  const handleFit = useCallback(() => {
    const map = mapRef.current;
    const svg = svgRef.current;
    if (map && svg) openMindmapViewport(map, svg);
  }, []);

  const handleZoom = useCallback((factor: number) => {
    void mapRef.current?.rescale(factor);
  }, []);

  const handleSetFoldLevel = useCallback((maxDepth: number) => {
    const map = mapRef.current;
    const root = rootRef.current;
    const svg = svgRef.current;
    if (!map || !root || !svg) return;
    applyFoldDepth(root, maxDepth);
    void map.setData(root).then(() => {
      if (mapRef.current === map) openMindmapViewport(map, svg);
    });
  }, []);

  return (
    <div className="iks-mindmap-stage" data-theme={theme}>
      <svg
        ref={svgRef}
        className="iks-mindmap-svg"
        role="img"
        aria-label={`思维导图：${title}`}
      />
      {renderError && (
        <div className="iks-mindmap-error" role="alert">
          {renderError}
        </div>
      )}
      <div
        className="iks-mindmap-hud"
        role="toolbar"
        aria-label="思维导图工具栏"
      >
        <button
          type="button"
          className="iks-hud-btn"
          title="缩小"
          onClick={() => handleZoom(0.84)}
        >
          −
        </button>
        <button
          type="button"
          className="iks-hud-btn"
          title="放大"
          onClick={() => handleZoom(1.18)}
        >
          +
        </button>
        <span className="iks-hud-sep" aria-hidden="true" />
        <button
          type="button"
          className="iks-hud-btn"
          title="自适应画布"
          onClick={handleFit}
        >
          适应
        </button>
        <button
          type="button"
          className="iks-hud-btn"
          title="展开全部节点"
          onClick={() => handleSetFoldLevel(99)}
        >
          展开
        </button>
        <button
          type="button"
          className="iks-hud-btn"
          title="仅展开至二级分支"
          onClick={() => handleSetFoldLevel(2)}
        >
          二级
        </button>
      </div>
    </div>
  );
});
