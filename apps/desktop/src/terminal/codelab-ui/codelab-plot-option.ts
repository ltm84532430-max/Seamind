import type { EChartsCoreOption } from 'echarts';
import type { CodeLabPlotSpec } from '../terminal-api';

export interface PlotThemeTokens {
  surfaceBg: string;
  tooltipBg: string;
  ink: string;
  inkMuted: string;
  border: string;
  gridLine: string;
  accent: string;
  upColor: string;
  downColor: string;
  palette: string[];
}

export const DEFAULT_LIGHT_PLOT_TOKENS: PlotThemeTokens = {
  surfaceBg: '#ffffff',
  tooltipBg: '#ffffff',
  ink: '#0f172a',
  inkMuted: '#64748b',
  border: 'rgba(15, 23, 42, 0.14)',
  gridLine: 'rgba(15, 23, 42, 0.08)',
  accent: '#2f5d62',
  upColor: '#16a34a',
  downColor: '#dc2626',
  palette: [
    '#2f5d62',
    '#2563eb',
    '#d97706',
    '#dc2626',
    '#7c3aed',
    '#0891b2',
    '#16a34a',
    '#db2777',
  ],
};

export function readPlotThemeTokensFromDom(
  anchor?: HTMLElement | null,
): PlotThemeTokens {
  if (typeof window === 'undefined' || typeof getComputedStyle !== 'function') {
    return DEFAULT_LIGHT_PLOT_TOKENS;
  }
  const el = anchor ?? document.documentElement;
  const style = getComputedStyle(el);
  const pick = (names: readonly string[], fallback: string): string => {
    for (const name of names) {
      const val = style.getPropertyValue(name).trim();
      if (val) return val;
    }
    return fallback;
  };
  const accent = pick(
    ['--cl-accent', '--ui-accent-primary', '--accent'],
    DEFAULT_LIGHT_PLOT_TOKENS.accent,
  );
  const upColor = pick(
    ['--cl-success', '--ui-semantic-success'],
    DEFAULT_LIGHT_PLOT_TOKENS.upColor,
  );
  const downColor = pick(
    ['--cl-danger', '--ui-semantic-danger'],
    DEFAULT_LIGHT_PLOT_TOKENS.downColor,
  );
  return {
    surfaceBg: pick(
      ['--cl-sheet', '--ui-surface-card'],
      DEFAULT_LIGHT_PLOT_TOKENS.surfaceBg,
    ),
    tooltipBg: pick(
      ['--cl-chrome-elev', '--ui-surface-elevated', '--cl-sheet'],
      DEFAULT_LIGHT_PLOT_TOKENS.tooltipBg,
    ),
    ink: pick(['--cl-ink', '--ui-ink-primary'], DEFAULT_LIGHT_PLOT_TOKENS.ink),
    inkMuted: pick(
      ['--cl-muted', '--ui-ink-muted'],
      DEFAULT_LIGHT_PLOT_TOKENS.inkMuted,
    ),
    border: pick(
      ['--cl-border', '--ui-border-subtle'],
      DEFAULT_LIGHT_PLOT_TOKENS.border,
    ),
    gridLine: pick(
      ['--cl-hairline', '--ui-border-subtle'],
      DEFAULT_LIGHT_PLOT_TOKENS.gridLine,
    ),
    accent,
    upColor,
    downColor,
    palette: [
      accent,
      '#2563eb',
      '#d97706',
      downColor,
      '#7c3aed',
      '#0891b2',
      upColor,
      '#db2777',
    ],
  };
}

export function buildEChartsOptionFromPlotSpec(
  spec: CodeLabPlotSpec,
  tokens: PlotThemeTokens,
): EChartsCoreOption {
  const baseTextStyle = {
    color: tokens.ink,
    fontFamily:
      "'JetBrains Mono', 'Cascadia Mono', ui-monospace, Consolas, sans-serif",
    fontSize: 11,
  };

  if (spec.chartType === 'heatmap') {
    const xLabels = spec.xLabels ?? [];
    const yLabels = spec.yLabels ?? [];
    const matrix = spec.matrix ?? [];
    const minVal = typeof spec.minVal === 'number' ? spec.minVal : -1;
    const maxVal = typeof spec.maxVal === 'number' ? spec.maxVal : 1;
    const showCellLabel = xLabels.length <= 14 && yLabels.length <= 14;
    const isDiverging = minVal < 0 && maxVal > 0;

    return {
      backgroundColor: 'transparent',
      animationDuration: 220,
      textStyle: baseTextStyle,
      tooltip: {
        position: 'top',
        backgroundColor: tokens.tooltipBg,
        borderColor: tokens.border,
        textStyle: { color: tokens.ink, fontSize: 11 },
      },
      grid: {
        top: 16,
        right: 64,
        bottom: 42,
        left: 72,
        containLabel: true,
      },
      xAxis: {
        type: 'category',
        data: xLabels,
        axisLine: { lineStyle: { color: tokens.border } },
        axisLabel: {
          color: tokens.inkMuted,
          fontSize: 10.5,
          rotate: xLabels.length > 8 ? 30 : 0,
        },
        splitArea: { show: false },
      },
      yAxis: {
        type: 'category',
        data: yLabels,
        axisLine: { lineStyle: { color: tokens.border } },
        axisLabel: { color: tokens.inkMuted, fontSize: 10.5 },
        splitArea: { show: false },
      },
      visualMap: {
        min: minVal,
        max: maxVal,
        calculable: true,
        orient: 'vertical',
        right: 8,
        top: 'center',
        itemHeight: 140,
        itemWidth: 10,
        textStyle: { color: tokens.inkMuted, fontSize: 10 },
        inRange: {
          color: isDiverging
            ? [tokens.downColor, tokens.surfaceBg, tokens.upColor]
            : ['#e2e8f0', tokens.accent],
        },
      },
      series: [
        {
          name: spec.title || 'Matrix',
          type: 'heatmap',
          data: matrix,
          label: {
            show: showCellLabel,
            fontSize: 10,
            color: tokens.ink,
          },
          emphasis: {
            itemStyle: {
              shadowBlur: 6,
              shadowColor: 'rgba(0, 0, 0, 0.25)',
            },
          },
        },
      ],
    };
  }

  if (spec.chartType === 'candlestick') {
    const xData = (spec.x ?? []).map((v) => (v == null ? '' : String(v)));
    const ohlc = spec.ohlc ?? [];
    const hasVol =
      Array.isArray(spec.volume) && spec.volume.length === ohlc.length;
    const enableZoom = xData.length > 24;

    return {
      backgroundColor: 'transparent',
      animationDuration: 220,
      textStyle: baseTextStyle,
      tooltip: {
        trigger: 'axis',
        axisPointer: {
          type: 'cross',
          lineStyle: { color: tokens.inkMuted, width: 1 },
          crossStyle: { color: tokens.inkMuted, width: 1 },
        },
        backgroundColor: tokens.tooltipBg,
        borderColor: tokens.border,
        textStyle: { color: tokens.ink, fontSize: 11 },
      },
      axisPointer: {
        link: [{ xAxisIndex: 'all' }],
      },
      grid: hasVol
        ? [
            { left: 54, right: 20, top: 16, height: '56%' },
            { left: 54, right: 20, top: '76%', height: '14%' },
          ]
        : [{ left: 54, right: 20, top: 16, bottom: enableZoom ? 44 : 28 }],
      xAxis: hasVol
        ? [
            {
              type: 'category',
              data: xData,
              boundaryGap: true,
              axisLine: { lineStyle: { color: tokens.border } },
              axisLabel: { color: tokens.inkMuted, fontSize: 10 },
              splitLine: { show: false },
            },
            {
              type: 'category',
              gridIndex: 1,
              data: xData,
              boundaryGap: true,
              axisLine: { lineStyle: { color: tokens.border } },
              axisLabel: { show: false },
              axisTick: { show: false },
              splitLine: { show: false },
            },
          ]
        : [
            {
              type: 'category',
              data: xData,
              boundaryGap: true,
              axisLine: { lineStyle: { color: tokens.border } },
              axisLabel: { color: tokens.inkMuted, fontSize: 10 },
            },
          ],
      yAxis: hasVol
        ? [
            {
              scale: true,
              axisLine: { show: false },
              axisLabel: { color: tokens.inkMuted, fontSize: 10 },
              splitLine: { lineStyle: { color: tokens.gridLine } },
            },
            {
              scale: true,
              gridIndex: 1,
              splitNumber: 2,
              axisLine: { show: false },
              axisLabel: { show: false },
              splitLine: { show: false },
            },
          ]
        : [
            {
              scale: true,
              axisLine: { show: false },
              axisLabel: { color: tokens.inkMuted, fontSize: 10 },
              splitLine: { lineStyle: { color: tokens.gridLine } },
            },
          ],
      dataZoom: enableZoom
        ? [
            {
              type: 'inside',
              xAxisIndex: hasVol ? [0, 1] : [0],
            },
            {
              type: 'slider',
              xAxisIndex: hasVol ? [0, 1] : [0],
              height: 16,
              bottom: 6,
              borderColor: tokens.border,
              textStyle: { color: tokens.inkMuted, fontSize: 9.5 },
            },
          ]
        : [],
      series: [
        {
          name: 'OHLC',
          type: 'candlestick',
          data: ohlc,
          itemStyle: {
            color: tokens.upColor,
            color0: tokens.downColor,
            borderColor: tokens.upColor,
            borderColor0: tokens.downColor,
          },
        },
        ...(hasVol
          ? [
              {
                name: 'Volume',
                type: 'bar',
                xAxisIndex: 1,
                yAxisIndex: 1,
                data: spec.volume,
                itemStyle: {
                  color: tokens.accent,
                  opacity: 0.45,
                },
              },
            ]
          : []),
      ],
    };
  }

  // Standard 2D Cartesian: line / area / bar / scatter
  const xData = (spec.x ?? []).map((v) => (v == null ? '' : String(v)));
  const seriesSpecs = spec.series ?? [];
  const hasSecondAxis =
    Boolean(spec.dualAxis) || seriesSpecs.some((s) => s.yAxisIndex === 1);
  const enableZoom = xData.length > 28;
  const isArea = spec.chartType === 'area';
  const baseType = isArea ? 'line' : spec.chartType;

  return {
    backgroundColor: 'transparent',
    color: tokens.palette,
    animationDuration: 220,
    textStyle: baseTextStyle,
    tooltip: {
      trigger: spec.chartType === 'scatter' ? 'item' : 'axis',
      axisPointer: {
        type: 'cross',
        lineStyle: { color: tokens.inkMuted, width: 1 },
      },
      backgroundColor: tokens.tooltipBg,
      borderColor: tokens.border,
      textStyle: { color: tokens.ink, fontSize: 11 },
    },
    legend:
      seriesSpecs.length > 1
        ? {
            top: 4,
            right: 12,
            type: 'scroll',
            textStyle: { color: tokens.inkMuted, fontSize: 10.5 },
            itemWidth: 12,
            itemHeight: 8,
          }
        : undefined,
    grid: {
      left: 52,
      right: hasSecondAxis ? 52 : 18,
      top: seriesSpecs.length > 1 ? 30 : 16,
      bottom: enableZoom ? 44 : 28,
      containLabel: false,
    },
    xAxis: {
      type: 'category',
      name: spec.xLabel || undefined,
      nameTextStyle: { color: tokens.inkMuted, fontSize: 10 },
      data: xData,
      boundaryGap: baseType === 'bar',
      axisLine: { lineStyle: { color: tokens.border } },
      axisLabel: { color: tokens.inkMuted, fontSize: 10 },
    },
    yAxis: hasSecondAxis
      ? [
          {
            type: 'value',
            scale: true,
            name: spec.yLabel || undefined,
            nameTextStyle: { color: tokens.inkMuted, fontSize: 10 },
            axisLine: { show: false },
            axisLabel: { color: tokens.inkMuted, fontSize: 10 },
            splitLine: { lineStyle: { color: tokens.gridLine } },
          },
          {
            type: 'value',
            scale: true,
            axisLine: { show: false },
            axisLabel: { color: tokens.inkMuted, fontSize: 10 },
            splitLine: { show: false },
          },
        ]
      : {
          type: 'value',
          scale: true,
          name: spec.yLabel || undefined,
          nameTextStyle: { color: tokens.inkMuted, fontSize: 10 },
          axisLine: { show: false },
          axisLabel: { color: tokens.inkMuted, fontSize: 10 },
          splitLine: { lineStyle: { color: tokens.gridLine } },
        },
    dataZoom: enableZoom
      ? [
          { type: 'inside' },
          {
            type: 'slider',
            height: 16,
            bottom: 6,
            borderColor: tokens.border,
            textStyle: { color: tokens.inkMuted, fontSize: 9.5 },
          },
        ]
      : [],
    series: seriesSpecs.map((s) => ({
      name: s.name,
      type: s.type ?? baseType,
      yAxisIndex: hasSecondAxis ? (s.yAxisIndex ?? 0) : 0,
      data: s.data,
      smooth: baseType === 'line' && xData.length <= 200 ? 0.15 : false,
      showSymbol: baseType === 'scatter' || xData.length <= 28,
      symbolSize: baseType === 'scatter' ? 6 : 4,
      stack: spec.stacked ? 'total' : undefined,
      areaStyle: isArea ? { opacity: 0.18 } : undefined,
      lineStyle: baseType === 'line' ? { width: 1.8 } : undefined,
      barMaxWidth: 28,
    })),
  };
}
