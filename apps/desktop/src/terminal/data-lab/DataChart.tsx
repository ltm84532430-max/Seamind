import * as echarts from 'echarts';
import { useEffect, useRef, useState } from 'react';
import type { Chart, Value } from './analysis';

function SpatialPlot({ rows, surface }: { rows: Value[][]; surface: boolean }) {
  const [angle, setAngle] = useState(-0.65);
  const [tilt, setTilt] = useState(0.56);
  const pts = rows
    .map((row) => row.map(Number))
    .filter((r) => r.every(Number.isFinite));
  if (!pts.length) return <p>没有可用的数值坐标。</p>;
  const axes = [0, 1, 2].map((i) => {
    const a = pts.map((p) => p[i]);
    const low = Math.min(...a);
    return {
      low,
      span: Math.max(...a) - low || 1,
      values: [...new Set(a)].sort((a, b) => a - b),
    };
  });
  const positions = pts.map((row) => {
    const [x, y, z] = row.map(
      (v, i) => ((v - axes[i].low) / axes[i].span - 0.5) * 245,
    );
    const d = x * Math.sin(angle) + y * Math.cos(angle);
    return {
      row,
      depth: d * Math.cos(tilt) + z * Math.sin(tilt),
      x: 250 + x * Math.cos(angle) - y * Math.sin(angle),
      y: 215 + d * Math.sin(tilt) - z * Math.cos(tilt),
      fill:
        'hsl(' + (205 - (z + 123) * 0.25) + ' 63% ' + (45 + z * 0.09) + '%)',
    };
  });
  const points = new Map(positions.map((p) => [p.row.slice(0, 2).join(), p]));
  const faces = positions.flatMap((p) => {
    const [x, y] = p.row,
      xs = axes[0].values,
      ys = axes[1].values,
      nx = xs[xs.indexOf(x) + 1],
      ny = ys[ys.indexOf(y) + 1];
    const corners = [
      points.get([nx, y].join()),
      points.get([nx, ny].join()),
      points.get([x, ny].join()),
    ];
    return corners.every(Boolean)
      ? [
          {
            ...p,
            polygon: [p, ...corners].map((q) => q!.x + ',' + q!.y).join(' '),
          },
        ]
      : [];
  });
  return (
    <>
      <svg
        viewBox="0 0 500 430"
        className="dl-spatial"
        onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
        onPointerMove={(e) => {
          if (e.currentTarget.hasPointerCapture(e.pointerId)) {
            setAngle((a) => a + e.movementX * 0.012);
            setTilt((t) =>
              Math.max(0.04, Math.min(1.53, t + e.movementY * 0.01)),
            );
          }
        }}
      >
        {surface &&
          faces
            .sort((a, b) => a.depth - b.depth)
            .map((p, i) => (
              <polygon
                key={i}
                points={p.polygon}
                fill={p.fill}
                stroke="currentColor"
                strokeWidth=".25"
              />
            ))}
        {positions
          .sort((a, b) => a.depth - b.depth)
          .map((p, i) => (
            <circle
              key={i}
              cx={p.x}
              cy={p.y}
              r={surface && faces.length ? 1.6 : 4}
              fill={p.fill}
            >
              <title>{p.row.join(', ')}</title>
            </circle>
          ))}
      </svg>
      <small>
        拖动旋转 · 悬停查看坐标
        {surface && !faces.length ? ' · 无相邻网格，已显示散点' : ''}
      </small>
    </>
  );
}

export default function DataChart({
  rows,
  chart,
  onPoint,
}: {
  rows: Value[][];
  chart: Chart;
  onPoint: (row: Value[]) => void;
}) {
  const point = useRef(onPoint);
  point.current = onPoint;
  const host = useRef<HTMLDivElement>(null);
  const space = chart.kind === 'scatter3d' || chart.kind === 'surface';
  useEffect(() => {
    const el = host.current;
    if (!el || !rows.length || space) return;
    const view = echarts.init(el);
    const color = getComputedStyle(el).color;
    const { kind, x, y, z } = chart;
    const labels = rows.map((r) => String(r[0]));
    const col = (i: number) => rows.map((r) => r[i]);
    const axis = {
      axisLabel: { color, hideOverlap: true },
      nameTextStyle: { color },
      splitLine: { lineStyle: { color: '#879cb533' } },
    };
    const option: echarts.EChartsOption = {
      animation: false,
      textStyle: { color },
      color: ['#347cca', '#139684', '#d08729'],
      tooltip: { trigger: 'axis', renderMode: 'richText' },
      grid: { left: 12, top: 48, right: 28, bottom: 48, containLabel: true },
      legend: { top: 6, type: 'scroll', textStyle: { color } },
      xAxis: { ...axis, type: 'category', data: labels },
      yAxis: { ...axis, type: 'value' },
      dataZoom: [{ type: 'inside' }, { type: 'slider', height: 16, bottom: 6 }],
    };
    if (kind === 'heat') {
      const xs = [...new Set(labels)],
        ys = [...new Set(col(1).map(String))],
        nums = col(2).map(Number);
      option.xAxis = { ...axis, type: 'category', data: xs };
      option.yAxis = { ...axis, type: 'category', data: ys };
      option.visualMap = {
        min: Math.min(...nums),
        max: Math.max(...nums),
        show: false,
        inRange: { color: ['#dceef9', '#076fa8'] },
      };
      option.series = [
        {
          name: z,
          type: 'heatmap',
          data: rows.map((r) => [
            xs.indexOf(String(r[0])),
            ys.indexOf(String(r[1])),
            Number(r[2]),
          ]),
        },
      ];
      option.tooltip = { trigger: 'item', renderMode: 'richText' };
    } else if (kind === 'scatter') {
      option.xAxis = { ...axis, type: 'value', name: x };
      option.tooltip = { trigger: 'item', renderMode: 'richText' };
      option.series = [
        {
          type: 'scatter',
          name: y,
          data: rows.map((r) => r.map(Number)),
          symbolSize: 7,
        },
      ];
    } else if (kind === 'box') {
      option.series = [
        {
          type: 'boxplot',
          name: y,
          data: rows.map((r) => r.slice(1).map(Number)),
        },
      ];
    } else if (kind === 'candle') {
      option.series = [
        {
          name: '价格',
          type: 'candlestick',
          data: rows.map((r) => r.slice(1, 5).map(Number)),
        },
      ];
      if (chart.volume) {
        option.yAxis = [
          { ...axis, type: 'value', scale: true },
          { ...axis, type: 'value', position: 'right' },
        ];
        option.series.push({
          type: 'bar',
          name: '成交量',
          yAxisIndex: 1,
          data: col(5).map(Number),
          itemStyle: { opacity: 0.2 },
        });
      }
    } else if (kind === 'hist' || kind === 'density') {
      const density = kind === 'density';
      const width = rows.length > 1 ? Number(labels[1]) - Number(labels[0]) : 1;
      const n = col(1).reduce<number>((sum, v) => sum + Number(v), 0);
      option.xAxis = {
        ...axis,
        type: 'category',
        data: labels.map((l) => String(+Number(l).toPrecision(5))),
      };
      option.series = [
        {
          name: density ? '密度' : '频数',
          type: density ? 'line' : 'bar',
          data: col(1).map((v) =>
            density ? Number(v) / n / width : Number(v),
          ),
        },
      ];
    } else {
      option.series = (z ? [y, z] : [y]).map((name, i) => ({
        name,
        type: kind === 'bar' ? 'bar' : 'line',
        showSymbol: true,
        symbolSize: 6,
        data: col(i + 1).map((v) => (v == null ? '-' : Number(v))),
      }));
    }
    view.setOption(option);
    if (kind !== 'hist' && kind !== 'density')
      view.on('click', (e) => {
        if (e.componentType === 'series' && rows[e.dataIndex])
          point.current(rows[e.dataIndex]);
      });
    const observer = new ResizeObserver(() => view.resize());
    observer.observe(el);
    return () => {
      observer.disconnect();
      view.dispose();
    };
  }, [rows, chart, space]);
  if (!rows.length) return <p>当前范围没有可绘制的数据。</p>;
  return space ? (
    <SpatialPlot rows={rows} surface={chart.kind === 'surface'} />
  ) : (
    <div ref={host} style={{ height: '100%', minHeight: 230 }} />
  );
}
