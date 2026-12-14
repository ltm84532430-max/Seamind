import { useEffect, useRef } from 'react';
import * as echarts from 'echarts';
import type { Theme } from '../../app/app-storage';
import type {
  CalculusConfig,
  ProbabilityConfig,
} from '../domain/math-studio-types';
import type {
  CalculusResult,
  CltSimulationResult,
  ProbabilityResult,
} from '../solvers/math-solvers';
import type {
  CustomCurve2dData,
  MultiCurve2dScene,
} from '../solvers/formula-interpreter';
import type { MathProcessGeometryPayload } from '../step-through/math-process-types';

export type EChartsMathScenePayload =
  | {
      kind: 'calculus';
      config: CalculusConfig;
      result: CalculusResult;
    }
  | {
      kind: 'probability';
      config: ProbabilityConfig;
      result: ProbabilityResult;
    }
  | {
      kind: 'clt';
      result: CltSimulationResult;
    }
  | {
      kind: 'curve-2d';
      curve: CustomCurve2dData;
    }
  | {
      kind: 'multi-curve-2d';
      scene: MultiCurve2dScene;
    }
  | {
      kind: 'process-2d';
      geometry: Extract<
        MathProcessGeometryPayload,
        { kind: 'integral-2d' | 'taylor-2d' | 'gauss-2d' }
      >;
    };

interface EChartsMathViewportProps {
  theme: Theme;
  scene: EChartsMathScenePayload;
}

export function EChartsMathViewport({
  theme,
  scene,
}: EChartsMathViewportProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<echarts.ECharts | null>(null);
  const dark = theme !== 'light';

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const chart = echarts.init(host, undefined, { renderer: 'canvas' });
    chartRef.current = chart;
    const ro = new ResizeObserver(() => {
      chart.resize();
    });
    ro.observe(host);
    return () => {
      ro.disconnect();
      chart.dispose();
      chartRef.current = null;
    };
  }, []);

  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;

    const textColor = dark ? '#e5eaf0' : '#334155';
    const mutedColor = dark ? 'rgba(248, 250, 252, 0.78)' : '#64748b';
    const splitLineColor = dark
      ? 'rgba(248, 250, 252, 0.16)'
      : 'rgba(15, 23, 42, 0.08)';
    const tooltipBg = dark
      ? 'rgba(15, 23, 42, 0.94)'
      : 'rgba(255, 255, 255, 0.96)';

    if (scene.kind === 'process-2d') {
      const geo = scene.geometry;
      if (geo.kind === 'integral-2d') {
        const series: echarts.SeriesOption[] = [];
        if (geo.accumulatedRects.length > 0) {
          series.push({
            name: `已累积微元 (${geo.accumulatedRects.length})`,
            type: 'custom',
            renderItem: (_params, api) => {
              const x0 = api.value(0) as number;
              const x1 = api.value(1) as number;
              const h = api.value(2) as number;
              const topLeft = api.coord([x0, Math.max(0, h)]);
              const bottomRight = api.coord([x1, Math.min(0, h)]);
              return {
                type: 'rect',
                shape: {
                  x: topLeft[0]!,
                  y: topLeft[1]!,
                  width: Math.max(1, bottomRight[0]! - topLeft[0]!),
                  height: Math.max(1, bottomRight[1]! - topLeft[1]!),
                },
                style: {
                  fill:
                    h >= 0
                      ? 'rgba(56, 189, 248, 0.25)'
                      : 'rgba(244, 63, 94, 0.24)',
                  stroke:
                    h >= 0
                      ? 'rgba(56, 189, 248, 0.72)'
                      : 'rgba(244, 63, 94, 0.72)',
                  lineWidth: 1,
                },
              };
            },
            data: geo.accumulatedRects.map((r) => [r.x0, r.x1, r.height]),
            silent: true,
          });
        }
        if (geo.activeRect) {
          const ar = geo.activeRect;
          series.push({
            name: '当前步微元 ΔA',
            type: 'custom',
            renderItem: (_params, api) => {
              const x0 = api.value(0) as number;
              const x1 = api.value(1) as number;
              const h = api.value(2) as number;
              const topLeft = api.coord([x0, Math.max(0, h)]);
              const bottomRight = api.coord([x1, Math.min(0, h)]);
              return {
                type: 'rect',
                shape: {
                  x: topLeft[0]!,
                  y: topLeft[1]!,
                  width: Math.max(1.5, bottomRight[0]! - topLeft[0]!),
                  height: Math.max(1.5, bottomRight[1]! - topLeft[1]!),
                },
                style: {
                  fill: 'rgba(245, 158, 11, 0.42)',
                  stroke: '#f59e0b',
                  lineWidth: 2,
                },
              };
            },
            data: [[ar.x0, ar.x1, ar.height]],
            silent: true,
          });
          series.push({
            name: '微元采样点',
            type: 'scatter',
            symbolSize: 8,
            itemStyle: {
              color: '#f59e0b',
              borderColor: '#fff',
              borderWidth: 1.5,
            },
            data: [[ar.sampleX, ar.height]],
          });
        }

        series.push({
          name: '被积函数 f(x)',
          type: 'line',
          showSymbol: false,
          lineStyle: { width: 2.1, color: '#0ea5e9' },
          data: geo.curvePoints,
        });

        const showAnti = geo.antiderivativePoints.length >= 2;
        if (showAnti) {
          series.push({
            name: '累积面积 F(x)',
            type: 'line',
            yAxisIndex: 1,
            showSymbol: geo.antiderivativePoints.length <= 20,
            symbolSize: 5,
            lineStyle: { width: 2.0, type: 'dashed', color: '#10b981' },
            itemStyle: { color: '#10b981' },
            data: geo.antiderivativePoints,
          });
        }

        chart.setOption(
          {
            backgroundColor: 'transparent',
            animationDuration: 180,
            tooltip: {
              trigger: 'axis',
              backgroundColor: tooltipBg,
              borderColor: mutedColor,
              textStyle: { color: textColor, fontSize: 12 },
            },
            legend: {
              top: 10,
              textStyle: { color: textColor, fontSize: 11.5 },
            },
            grid: {
              left: 52,
              right: showAnti ? 54 : 24,
              top: 46,
              bottom: 38,
            },
            xAxis: {
              type: 'value',
              min: geo.xMin,
              max: geo.xMax,
              axisLabel: { color: textColor },
              axisLine: { lineStyle: { color: mutedColor } },
              splitLine: { lineStyle: { color: splitLineColor } },
            },
            yAxis: [
              {
                type: 'value',
                name: 'f(x)',
                nameTextStyle: { color: mutedColor, fontSize: 11 },
                axisLabel: { color: textColor },
                axisLine: { lineStyle: { color: mutedColor } },
                splitLine: { lineStyle: { color: splitLineColor } },
              },
              {
                type: 'value',
                show: showAnti,
                name: 'F(x)',
                nameTextStyle: { color: '#10b981', fontSize: 11 },
                axisLabel: { color: '#10b981' },
                splitLine: { show: false },
              },
            ],
            series,
          },
          true,
        );
        return;
      }

      if (geo.kind === 'taylor-2d') {
        let minY = Infinity;
        let maxY = -Infinity;
        for (const [, y] of geo.targetPoints) {
          if (y !== null && Number.isFinite(y)) {
            if (y < minY) minY = y;
            if (y > maxY) maxY = y;
          }
        }
        const spanY = Math.max(1.2, maxY - minY);
        const yMinBound = Number.isFinite(minY)
          ? Number((minY - spanY * 0.65).toFixed(2))
          : -4;
        const yMaxBound = Number.isFinite(maxY)
          ? Number((maxY + spanY * 0.65).toFixed(2))
          : 4;

        const series: echarts.SeriesOption[] = [
          {
            name: '目标函数 f(x)',
            type: 'line',
            showSymbol: false,
            lineStyle: { width: 2.1, color: '#0ea5e9' },
            data: geo.targetPoints,
          },
        ];
        if (geo.prevApproxPoints && geo.prevApproxPoints.length > 0) {
          series.push({
            name: '上一阶多项式',
            type: 'line',
            showSymbol: false,
            lineStyle: { width: 1.4, type: 'dashed', color: '#94a3b8' },
            data: geo.prevApproxPoints,
          });
        }
        series.push({
          name: `当前 ${geo.order} 阶泰勒 T_${geo.order}(x)`,
          type: 'line',
          showSymbol: false,
          lineStyle: { width: 2.3, color: '#f59e0b' },
          data: geo.currApproxPoints,
        });
        if (geo.centerPoint) {
          series.push({
            name: '展开中心 x₀',
            type: 'scatter',
            symbolSize: 8,
            itemStyle: {
              color: '#10b981',
              borderColor: '#fff',
              borderWidth: 1.5,
            },
            data: [[geo.centerPoint.x, geo.centerPoint.y]],
          });
        }

        chart.setOption(
          {
            backgroundColor: 'transparent',
            animationDuration: 180,
            tooltip: {
              trigger: 'axis',
              backgroundColor: tooltipBg,
              borderColor: mutedColor,
              textStyle: { color: textColor, fontSize: 12 },
            },
            legend: {
              top: 10,
              textStyle: { color: textColor, fontSize: 11.5 },
            },
            grid: { left: 52, right: 24, top: 46, bottom: 38 },
            xAxis: {
              type: 'value',
              min: geo.xMin,
              max: geo.xMax,
              axisLabel: { color: textColor },
              axisLine: { lineStyle: { color: mutedColor } },
              splitLine: { lineStyle: { color: splitLineColor } },
            },
            yAxis: {
              type: 'value',
              min: yMinBound,
              max: yMaxBound,
              axisLabel: { color: textColor },
              axisLine: { lineStyle: { color: mutedColor } },
              splitLine: { lineStyle: { color: splitLineColor } },
            },
            series,
          },
          true,
        );
        return;
      }

      // gauss-2d: invariant intersection lines
      const series: echarts.SeriesOption[] = geo.lines.map((ln) => ({
        name: ln.label,
        type: 'line',
        showSymbol: false,
        lineStyle: {
          width: ln.isActive ? 2.8 : 1.7,
          color: ln.color,
        },
        data: ln.points,
      }));
      if (geo.intersection) {
        series.push({
          name: `不变交点 (${geo.intersection.x.toFixed(2)}, ${geo.intersection.y.toFixed(2)})`,
          type: 'scatter',
          symbolSize: 10,
          itemStyle: {
            color: '#10b981',
            borderColor: '#fff',
            borderWidth: 1.8,
          },
          data: [[geo.intersection.x, geo.intersection.y]],
        });
      }
      chart.setOption(
        {
          backgroundColor: 'transparent',
          animationDuration: 220,
          tooltip: {
            trigger: 'axis',
            backgroundColor: tooltipBg,
            borderColor: mutedColor,
            textStyle: { color: textColor, fontSize: 12 },
          },
          legend: {
            top: 10,
            textStyle: { color: textColor, fontSize: 11.5 },
          },
          grid: { left: 52, right: 24, top: 46, bottom: 38 },
          xAxis: {
            type: 'value',
            min: geo.xMin,
            max: geo.xMax,
            axisLabel: { color: textColor },
            axisLine: { lineStyle: { color: mutedColor } },
            splitLine: { lineStyle: { color: splitLineColor } },
          },
          yAxis: {
            type: 'value',
            min: geo.xMin,
            max: geo.xMax,
            axisLabel: { color: textColor },
            axisLine: { lineStyle: { color: mutedColor } },
            splitLine: { lineStyle: { color: splitLineColor } },
          },
          series,
        },
        true,
      );
      return;
    }

    if (scene.kind === 'multi-curve-2d') {
      const { scene: multi } = scene;
      const series: echarts.SeriesOption[] = [];
      multi.curves.forEach((curve, idx) => {
        const color = curve.color ?? '#0ea5e9';
        if (curve.shadeArea) {
          series.push({
            name: `${curve.title} (积分面积)`,
            type: 'line',
            showSymbol: false,
            lineStyle: { width: 0 },
            areaStyle: { color, opacity: 0.24 },
            data: curve.shadeArea.points,
            silent: true,
          });
        }
        series.push({
          name: curve.title || `公式 #${idx + 1}`,
          type: 'line',
          showSymbol: false,
          connectNulls: false,
          lineStyle: {
            width: 1.9,
            type: curve.dashed ? 'dashed' : 'solid',
            color,
          },
          data: curve.points,
        });
        if (curve.highlightPoint) {
          series.push({
            name: curve.highlightPoint.label,
            type: 'scatter',
            symbolSize: 7,
            itemStyle: { color, borderColor: '#fff', borderWidth: 1.2 },
            data: [[curve.highlightPoint.x, curve.highlightPoint.y]],
          });
        }
      });

      chart.setOption(
        {
          backgroundColor: 'transparent',
          animationDuration: 150,
          tooltip: {
            trigger: 'axis',
            backgroundColor: tooltipBg,
            borderColor: mutedColor,
            textStyle: { color: textColor, fontSize: 12 },
          },
          legend: {
            top: 10,
            textStyle: { color: textColor, fontSize: 11.5 },
          },
          grid: { left: 52, right: 24, top: 46, bottom: 42 },
          xAxis: {
            type: 'value',
            min: multi.xMin,
            max: multi.xMax,
            axisLabel: { color: textColor },
            axisLine: { lineStyle: { color: mutedColor } },
            splitLine: { lineStyle: { color: splitLineColor } },
          },
          yAxis: {
            type: 'value',
            min: multi.aspectEqual ? multi.xMin : undefined,
            max: multi.aspectEqual ? multi.xMax : undefined,
            axisLabel: { color: textColor },
            axisLine: { lineStyle: { color: mutedColor } },
            splitLine: { lineStyle: { color: splitLineColor } },
          },
          series,
        },
        true,
      );
      return;
    }

    if (scene.kind === 'clt') {
      const { result } = scene;
      chart.setOption(
        {
          backgroundColor: 'transparent',
          animationDuration: 200,
          tooltip: {
            trigger: 'axis',
            backgroundColor: tooltipBg,
            borderColor: mutedColor,
            textStyle: { color: textColor, fontSize: 12 },
          },
          legend: {
            top: 10,
            textStyle: { color: textColor, fontSize: 12 },
          },
          grid: { left: 52, right: 24, top: 46, bottom: 42 },
          xAxis: {
            type: 'value',
            name: '样本均值 X̄ₙ',
            nameLocation: 'middle',
            nameGap: 26,
            nameTextStyle: { color: mutedColor, fontSize: 11 },
            axisLabel: { color: textColor },
            axisLine: { lineStyle: { color: mutedColor } },
            splitLine: { lineStyle: { color: splitLineColor } },
          },
          yAxis: {
            type: 'value',
            name: '密度',
            nameTextStyle: { color: mutedColor, fontSize: 11 },
            axisLabel: { color: textColor },
            axisLine: { lineStyle: { color: mutedColor } },
            splitLine: { lineStyle: { color: splitLineColor } },
          },
          series: [
            {
              name: `抽样均值分布 (n=${result.sampleSize}, ${result.draws}次)`,
              type: 'bar',
              barMaxWidth: 20,
              itemStyle: {
                color: 'rgba(56, 189, 248, 0.36)',
                borderColor: 'rgba(56, 189, 248, 0.8)',
                borderWidth: 1,
              },
              data: result.histogramBins.map((b) => [b.center, b.density]),
            },
            {
              name: `理论极限正态 N(μ, σ²/${result.sampleSize})`,
              type: 'line',
              showSymbol: false,
              lineStyle: { width: 2.1, color: '#f59e0b' },
              data: result.normalCurve,
            },
          ],
        },
        true,
      );
      return;
    }

    if (scene.kind === 'curve-2d') {
      const { curve } = scene;
      const series: echarts.SeriesOption[] = [
        {
          name: curve.title,
          type: 'line',
          showSymbol: false,
          lineStyle: { width: 1.9, color: '#0ea5e9' },
          data: curve.points,
        },
      ];
      if (curve.highlightPoint) {
        series.push({
          name: curve.highlightPoint.label,
          type: 'scatter',
          symbolSize: 7,
          itemStyle: {
            color: '#f59e0b',
            borderColor: '#fff',
            borderWidth: 1.2,
          },
          data: [[curve.highlightPoint.x, curve.highlightPoint.y]],
        });
      }
      chart.setOption(
        {
          backgroundColor: 'transparent',
          animationDuration: 180,
          tooltip: {
            trigger: 'axis',
            backgroundColor: tooltipBg,
            borderColor: mutedColor,
            textStyle: { color: textColor, fontSize: 12 },
          },
          legend: {
            top: 10,
            textStyle: { color: textColor, fontSize: 12 },
          },
          grid: { left: 52, right: 24, top: 46, bottom: 42 },
          xAxis: {
            type: 'value',
            min: curve.xMin,
            max: curve.xMax,
            axisLabel: { color: textColor },
            axisLine: { lineStyle: { color: mutedColor } },
            splitLine: { lineStyle: { color: splitLineColor } },
          },
          yAxis: {
            type: 'value',
            axisLabel: { color: textColor },
            axisLine: { lineStyle: { color: mutedColor } },
            splitLine: { lineStyle: { color: splitLineColor } },
          },
          series,
        },
        true,
      );
      return;
    }

    if (scene.kind === 'calculus') {
      const { config, result } = scene;
      if (!result.ok) {
        chart.clear();
        return;
      }

      if (config.mode === 'fourier') {
        chart.setOption(
          {
            backgroundColor: 'transparent',
            animationDuration: 220,
            tooltip: {
              trigger: 'axis',
              backgroundColor: tooltipBg,
              borderColor: mutedColor,
              textStyle: { color: textColor, fontSize: 12 },
            },
            legend: {
              top: 10,
              textStyle: { color: textColor, fontSize: 12 },
            },
            grid: { left: 52, right: 24, top: 46, bottom: 42 },
            xAxis: {
              type: 'value',
              min: config.xMin,
              max: config.xMax,
              axisLabel: { color: textColor },
              axisLine: { lineStyle: { color: mutedColor } },
              splitLine: { lineStyle: { color: splitLineColor } },
            },
            yAxis: {
              type: 'value',
              axisLabel: { color: textColor },
              axisLine: { lineStyle: { color: mutedColor } },
              splitLine: { lineStyle: { color: splitLineColor } },
            },
            series: [
              {
                name: '目标周期波',
                type: 'line',
                showSymbol: false,
                lineStyle: { width: 1.8, type: 'dashed', color: '#94a3b8' },
                data: result.fourierTarget,
              },
              {
                name: `傅里叶部分和 (N=${config.fourierTerms})`,
                type: 'line',
                showSymbol: false,
                lineStyle: { width: 2.0, color: '#38bdf8' },
                data: result.fourierApprox,
              },
            ],
          },
          true,
        );
        return;
      }

      const series: echarts.SeriesOption[] = [];
      if (config.mode === 'integral' && result.riemannRects.length > 0) {
        series.push({
          name: `黎曼矩形 (n=${config.riemannSteps})`,
          type: 'custom',
          renderItem: (_params, api) => {
            const x0 = api.value(0) as number;
            const x1 = api.value(1) as number;
            const h = api.value(2) as number;
            const topLeft = api.coord([x0, Math.max(0, h)]);
            const bottomRight = api.coord([x1, Math.min(0, h)]);
            const width = Math.max(1, bottomRight[0]! - topLeft[0]!);
            const height = Math.max(1, bottomRight[1]! - topLeft[1]!);
            return {
              type: 'rect',
              shape: {
                x: topLeft[0]!,
                y: topLeft[1]!,
                width,
                height,
              },
              style: {
                fill:
                  h >= 0
                    ? 'rgba(56, 189, 248, 0.28)'
                    : 'rgba(244, 63, 94, 0.26)',
                stroke:
                  h >= 0
                    ? 'rgba(56, 189, 248, 0.72)'
                    : 'rgba(244, 63, 94, 0.72)',
                lineWidth: 1,
              },
            };
          },
          data: result.riemannRects.map((r) => [r.x0, r.x1, r.height]),
          silent: true,
        });
      }

      series.push({
        name: 'f(x)',
        type: 'line',
        showSymbol: false,
        lineStyle: { width: 2.0, color: '#0ea5e9' },
        data: result.curvePoints,
      });

      if (config.mode === 'tangent') {
        series.push({
          name: "f'(x)",
          type: 'line',
          showSymbol: false,
          lineStyle: { width: 1.4, type: 'dashed', color: '#a855f7' },
          data: result.derivativePoints,
        });
        if (result.tangentLine.length === 2) {
          series.push({
            name: `切线 (x₀=${config.tangentX.toFixed(2)})`,
            type: 'line',
            showSymbol: false,
            lineStyle: { width: 1.8, color: '#f59e0b' },
            data: result.tangentLine,
          });
        }
        if (result.tangentPoint) {
          series.push({
            name: '切点',
            type: 'scatter',
            symbolSize: 7,
            itemStyle: {
              color: '#f59e0b',
              borderColor: '#fff',
              borderWidth: 1.2,
            },
            data: [[result.tangentPoint.x, result.tangentPoint.y]],
          });
        }
      }

      chart.setOption(
        {
          backgroundColor: 'transparent',
          animationDuration: 200,
          tooltip: {
            trigger: 'axis',
            backgroundColor: tooltipBg,
            borderColor: mutedColor,
            textStyle: { color: textColor, fontSize: 12 },
          },
          legend: {
            top: 10,
            textStyle: { color: textColor, fontSize: 12 },
          },
          grid: { left: 52, right: 24, top: 46, bottom: 42 },
          xAxis: {
            type: 'value',
            min: config.xMin,
            max: config.xMax,
            axisLabel: { color: textColor },
            axisLine: { lineStyle: { color: mutedColor } },
            splitLine: { lineStyle: { color: splitLineColor } },
          },
          yAxis: {
            type: 'value',
            axisLabel: { color: textColor },
            axisLine: { lineStyle: { color: mutedColor } },
            splitLine: { lineStyle: { color: splitLineColor } },
          },
          series,
        },
        true,
      );
      return;
    }

    // Probability scene
    const { config, result } = scene;
    const series: echarts.SeriesOption[] = [];

    if (result.histogramBins.length > 0 && config.monteCarloSamples > 0) {
      series.push({
        name: `蒙特卡洛抽样 (N=${config.monteCarloSamples})`,
        type: 'bar',
        barMaxWidth: result.discrete ? 18 : 22,
        itemStyle: {
          color: dark
            ? 'rgba(148, 163, 184, 0.28)'
            : 'rgba(100, 116, 139, 0.22)',
          borderColor: dark
            ? 'rgba(148, 163, 184, 0.48)'
            : 'rgba(100, 116, 139, 0.45)',
          borderWidth: 1,
        },
        data: result.histogramBins.map((b) => [b.center, b.density]),
      });
    }

    if (result.discrete) {
      series.push({
        name: 'PMF P(X=k)',
        type: 'bar',
        barMaxWidth: 14,
        itemStyle: {
          color: (params: { dataIndex: number }) => {
            const x = result.xs[params.dataIndex] ?? 0;
            const a = Math.min(config.rangeA, config.rangeB);
            const b = Math.max(config.rangeA, config.rangeB);
            return x >= a && x <= b ? '#f59e0b' : '#38bdf8';
          },
        },
        data: result.xs.map((x, i) => [x, result.pdf[i] ?? 0]),
      });
    } else {
      series.push({
        name: `区间概率阴影 (${(result.intervalProb * 100).toFixed(1)}%)`,
        type: 'line',
        showSymbol: false,
        lineStyle: { width: 0 },
        areaStyle: { color: 'rgba(245, 158, 11, 0.34)' },
        data: result.shadedXs.map((x, i) => [x, result.shadedPdf[i] ?? null]),
      });
      series.push({
        name: '理论 PDF f(x)',
        type: 'line',
        showSymbol: false,
        lineStyle: { width: 2.0, color: '#0ea5e9' },
        data: result.xs.map((x, i) => [x, result.pdf[i] ?? 0]),
      });
    }

    if (config.showCdf) {
      series.push({
        name: '累计分布 CDF F(x)',
        type: 'line',
        yAxisIndex: 1,
        showSymbol: false,
        lineStyle: { width: 2, type: 'dashed', color: '#10b981' },
        data: result.xs.map((x, i) => [x, result.cdf[i] ?? 0]),
      });
    }

    chart.setOption(
      {
        backgroundColor: 'transparent',
        animationDuration: 220,
        tooltip: {
          trigger: 'axis',
          backgroundColor: tooltipBg,
          borderColor: mutedColor,
          textStyle: { color: textColor, fontSize: 12 },
        },
        legend: {
          top: 10,
          textStyle: { color: textColor, fontSize: 12 },
        },
        grid: {
          left: 52,
          right: config.showCdf ? 52 : 24,
          top: 46,
          bottom: 42,
        },
        xAxis: {
          type: 'value',
          axisLabel: { color: textColor },
          axisLine: { lineStyle: { color: mutedColor } },
          splitLine: { lineStyle: { color: splitLineColor } },
        },
        yAxis: [
          {
            type: 'value',
            name: result.discrete ? '概率' : '密度',
            nameTextStyle: { color: mutedColor, fontSize: 11 },
            axisLabel: { color: textColor },
            axisLine: { lineStyle: { color: mutedColor } },
            splitLine: { lineStyle: { color: splitLineColor } },
          },
          {
            type: 'value',
            show: config.showCdf,
            min: 0,
            max: 1,
            name: 'CDF',
            nameTextStyle: { color: '#10b981', fontSize: 11 },
            axisLabel: { color: '#10b981' },
            splitLine: { show: false },
          },
        ],
        series,
      },
      true,
    );
  }, [scene, dark]);

  return (
    <div className="math-echarts-viewport">
      <div ref={hostRef} className="math-echarts-canvas" />
    </div>
  );
}
