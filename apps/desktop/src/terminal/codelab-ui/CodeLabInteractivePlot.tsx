import * as echarts from 'echarts';
import { memo, useEffect, useMemo, useRef, useState } from 'react';
import type { CodeLabPlotSpec } from '../terminal-api';
import { LabDownloadIcon } from '../CodeLabIcons';
import {
  buildEChartsOptionFromPlotSpec,
  readPlotThemeTokensFromDom,
} from './codelab-plot-option';

export interface CodeLabInteractivePlotProps {
  spec: CodeLabPlotSpec;
  compact?: boolean;
}

const CHART_BADGE: Record<CodeLabPlotSpec['chartType'], string> = {
  line: 'LINE',
  area: 'AREA',
  bar: 'BAR',
  scatter: 'SCATTER',
  candlestick: 'OHLC',
  heatmap: 'HEATMAP',
};

export const CodeLabInteractivePlot = memo(function CodeLabInteractivePlot({
  spec,
  compact = false,
}: CodeLabInteractivePlotProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<echarts.ECharts | null>(null);
  const [themeRevision, setThemeRevision] = useState(0);

  // Watch live Theme Engine mutations (data-theme & inline CSS token updates)
  useEffect(() => {
    if (typeof MutationObserver === 'undefined') return;
    const bump = () => setThemeRevision((n) => n + 1);
    const observer = new MutationObserver(bump);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['style', 'data-theme', 'class'],
    });
    const shell = document.querySelector('.app-shell');
    if (shell) {
      observer.observe(shell, {
        attributes: true,
        attributeFilter: ['data-theme', 'style', 'class'],
      });
    }
    return () => observer.disconnect();
  }, []);

  const heightPx = Math.max(
    compact ? 210 : 240,
    Math.min(720, spec.height ?? (compact ? 236 : 320)),
  );

  const metaSummary = useMemo(() => {
    if (spec.chartType === 'heatmap') {
      return `${spec.yLabels?.length ?? 0} × ${spec.xLabels?.length ?? 0}`;
    }
    if (spec.chartType === 'candlestick') {
      return `${spec.ohlc?.length ?? 0} K线`;
    }
    const pts = spec.x?.length ?? 0;
    const sCount = spec.series?.length ?? 0;
    return `${sCount} 序列 · ${pts} 点`;
  }, [spec]);

  useEffect(() => {
    const el = hostRef.current;
    if (!el) return;
    const chart = echarts.getInstanceByDom(el) ?? echarts.init(el);
    chartRef.current = chart;
    const tokens = readPlotThemeTokensFromDom(el);
    const option = buildEChartsOptionFromPlotSpec(spec, tokens);
    chart.setOption(option, true);

    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(() => {
        chart.resize();
      });
      ro.observe(el);
    }

    return () => {
      ro?.disconnect();
    };
  }, [spec, themeRevision]);

  useEffect(() => {
    return () => {
      chartRef.current?.dispose();
      chartRef.current = null;
    };
  }, []);

  const handleResetZoom = () => {
    chartRef.current?.dispatchAction({
      type: 'dataZoom',
      start: 0,
      end: 100,
    });
  };

  const handleExportPng = () => {
    const chart = chartRef.current;
    if (!chart) return;
    const tokens = readPlotThemeTokensFromDom(hostRef.current);
    const url = chart.getDataURL({
      type: 'png',
      pixelRatio: 2,
      backgroundColor: tokens.surfaceBg,
    });
    const a = document.createElement('a');
    a.href = url;
    const safeName = (spec.title || spec.chartType)
      .replace(/[^\w\u4e00-\u9fa5-]+/g, '_')
      .slice(0, 32);
    a.download = `seamind_${safeName || 'plot'}.png`;
    a.click();
  };

  return (
    <div className={`cl-iplot-card${compact ? ' is-compact' : ''}`}>
      <div className="cl-iplot-head">
        <div className="cl-iplot-meta">
          <span className="cl-iplot-badge">{CHART_BADGE[spec.chartType]}</span>
          {spec.title && <span className="cl-iplot-title">{spec.title}</span>}
          <span className="cl-iplot-stats">{metaSummary}</span>
        </div>
        <div className="cl-iplot-actions">
          <button
            type="button"
            className="cl-iplot-btn"
            onClick={handleResetZoom}
            title="重置缩放视图"
          >
            重置缩放
          </button>
          <button
            type="button"
            className="cl-iplot-btn"
            onClick={handleExportPng}
            title="导出高清 PNG"
          >
            <LabDownloadIcon size={10.5} />
            <span>PNG</span>
          </button>
        </div>
      </div>
      <div
        ref={hostRef}
        className="cl-iplot-canvas"
        style={{ height: `${heightPx}px` }}
      />
    </div>
  );
});
