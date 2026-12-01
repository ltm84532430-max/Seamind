import { describe, expect, it } from 'vitest';
import {
  buildEChartsOptionFromPlotSpec,
  DEFAULT_LIGHT_PLOT_TOKENS,
} from '../src/terminal/codelab-ui/codelab-plot-option';
import {
  getRegisteredCodeLabOutputKinds,
  hasCodeLabOutputRenderer,
} from '../src/terminal/codelab-ui/CodeLabOutputRegistry';
import {
  mergeFormParamValues,
  resetFormParamValues,
} from '../src/terminal/codelab-ui/CodeLabParamForm';

describe('CodeLab MIME Registry, Interactive Plots, and Param Forms', () => {
  it('registers all standard and Seamind BeakerX MIME renderers', () => {
    const kinds = getRegisteredCodeLabOutputKinds();
    expect(kinds).toContain('table');
    expect(kinds).toContain('seamind/plot');
    expect(kinds).toContain('seamind/form');
    expect(hasCodeLabOutputRenderer('image/png')).toBe(true);
    expect(hasCodeLabOutputRenderer('text/latex')).toBe(true);
  });

  it('builds ECharts options for dual-axis line, candlestick+volume, and heatmap', () => {
    const lineOpt = buildEChartsOptionFromPlotSpec(
      {
        chartType: 'line',
        title: 'Yield vs Rate',
        dualAxis: true,
        x: ['2026-01', '2026-02', '2026-03'],
        series: [
          { name: 'fed_funds', data: [5.25, 5.0, 4.75], yAxisIndex: 0 },
          { name: 'unrate', data: [3.8, 3.9, 4.0], yAxisIndex: 1 },
        ],
      },
      DEFAULT_LIGHT_PLOT_TOKENS,
    );
    expect(Array.isArray(lineOpt.yAxis)).toBe(true);
    expect(Array.isArray(lineOpt.series)).toBe(true);

    const klineOpt = buildEChartsOptionFromPlotSpec(
      {
        chartType: 'candlestick',
        title: 'IM Futures',
        x: ['09:30', '09:31'],
        ohlc: [
          [6000, 6012, 5995, 6018],
          [6012, 6005, 6001, 6020],
        ],
        volume: [120, 95],
      },
      DEFAULT_LIGHT_PLOT_TOKENS,
    );
    expect(
      (klineOpt.series as Array<{ type: string }>).map((s) => s.type),
    ).toEqual(['candlestick', 'bar']);

    const heatOpt = buildEChartsOptionFromPlotSpec(
      {
        chartType: 'heatmap',
        title: 'Factor Corr',
        xLabels: ['a', 'b'],
        yLabels: ['a', 'b'],
        matrix: [
          [0, 0, 1],
          [1, 0, -0.4],
          [0, 1, -0.4],
          [1, 1, 1],
        ],
        minVal: -1,
        maxVal: 1,
      },
      DEFAULT_LIGHT_PLOT_TOKENS,
    );
    expect((heatOpt.series as Array<{ type: string }>)[0]?.type).toBe(
      'heatmap',
    );
  });

  it('merges live param overrides and resets back to declared defaults', () => {
    const spec = {
      title: 'Backtest Controls',
      fields: [
        {
          name: 'window',
          label: '均线窗口',
          kind: 'slider' as const,
          value: 20,
          defaultValue: 20,
          min: 5,
          max: 120,
          step: 5,
        },
        {
          name: 'mode',
          label: '模式',
          kind: 'select' as const,
          value: 'EMA',
          defaultValue: 'SMA',
          options: ['SMA', 'EMA'],
        },
      ],
    };

    expect(mergeFormParamValues(spec, { window: 60 })).toEqual({
      window: 60,
      mode: 'EMA',
    });
    expect(resetFormParamValues(spec)).toEqual({
      window: 20,
      mode: 'SMA',
    });
  });
});
