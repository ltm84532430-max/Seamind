import { useState, useEffect } from 'react';
import type { AnalysisJob } from '../engines/surface-analysis.worker';
import type {
  Bounds,
  SectionPoint,
  SurfaceSpec,
} from '../solvers/surface-analysis';
import type { Vec3 } from '../solvers/multivariable';

export function fmt(n: number | null | undefined) {
  if (n == null || !Number.isFinite(n)) return '—';
  return String(Number(n.toPrecision(6)));
}
export const triplet = (p: Vec3 | null) =>
  p ? '(' + p.map(fmt).join(', ') + ')' : '—';

export function useAnalysis<T>(request: AnalysisJob | null) {
  const [reply, setReply] = useState<{
    request: AnalysisJob;
    result?: T;
    error?: string;
  }>();
  useEffect(() => {
    if (!request) return;
    // Each job owns its buffers. Replacing a job stops even an in-flight volume scan.
    const worker = new Worker(
      new URL('../engines/surface-analysis.worker.ts', import.meta.url),
      { type: 'module' },
    );
    worker.onmessage = (e) => {
      setReply({ request, ...e.data });
      worker.terminate();
    };
    worker.onerror = (e) => {
      setReply({ request, error: e.message || '后台计算失败' });
      worker.terminate();
    };
    worker.postMessage(request);
    return () => worker.terminate();
  }, [request]);
  return reply?.request === request ? reply : undefined;
}

function graph(formula: string, r = 3): SurfaceSpec {
  return {
    kind: 'graph',
    formulas: [formula],
    bounds: [-r, r, -r, r, -1, 1],
    samples: 96,
    disk: true,
    params: {},
  };
}
export const examples: Record<string, SurfaceSpec> = {
  抛物面: graph('x^2 + y^2'),
  鞍面: graph('x^2 - y^2'),
  混合项: graph('x*y'),
  波纹面: graph('sin(x)*cos(y)', 5),
  四次函数: graph('x^4 + y^4', 2),
  Rosenbrock: { ...graph('(1-x)^2+100*(y-x^2)^2', 2), disk: false },
  有理函数: graph('1/(x-0.03)^2 + y', 1),
  参数球面: {
    kind: 'parametric',
    formulas: ['cos(u)*cos(v)', 'sin(u)*cos(v)', 'sin(v)'],
    bounds: [0, Math.PI * 2, -Math.PI / 2, Math.PI / 2, -1, 1],
    samples: 96,
    disk: false,
    params: {},
  },
  环面: {
    kind: 'parametric',
    formulas: ['(2+cos(v))*cos(u)', '(2+cos(v))*sin(u)', 'sin(v)'],
    bounds: [0, Math.PI * 2, 0, Math.PI * 2, -1, 1],
    samples: 96,
    disk: false,
    params: {},
  },
  隐式单位球: {
    kind: 'implicit',
    formulas: ['x^2+y^2+z^2-1'],
    bounds: [-1.2, 1.2, -1.2, 1.2, -1.2, 1.2],
    samples: 32,
    disk: false,
    params: {},
  },
  隐式环面: {
    kind: 'implicit',
    formulas: ['(x^2+y^2+z^2+3)^2-16*(x^2+y^2)'],
    bounds: [-3.2, 3.2, -3.2, 3.2, -1.2, 1.2],
    samples: 40,
    disk: false,
    params: {},
  },
};
export function BoundsEditor({
  bounds,
  onChange,
  labels,
}: {
  bounds: Bounds;
  onChange: (next: Bounds) => void;
  labels: string;
}) {
  return (
    <>
      {Array.from(labels, (axis, i) => (
        <div key={axis} className="msa-row">
          <span>{axis} ∈</span>
          {[2 * i, 2 * i + 1].map((j, index) => (
            <input
              type="number"
              key={j}
              aria-label={axis + (index ? ' 上限' : ' 下限')}
              step="any"
              required
              value={Number.isFinite(bounds[j]) ? bounds[j] : ''}
              onChange={(e) => {
                const next: Bounds = [...bounds];
                next[j] = e.currentTarget.valueAsNumber;
                onChange(next);
              }}
            />
          ))}
        </div>
      ))}
    </>
  );
}

export function Profile({
  points,
  slope,
  onPick,
  name,
  color,
}: {
  points: SectionPoint[];
  slope: boolean;
  onPick: (p: Vec3) => void;
  name: string;
  color: string;
}) {
  const values = points.map((d) => (slope ? d.slope : (d.point?.[2] ?? null)));
  const finite = values.filter(
    (v): v is number => v !== null && Number.isFinite(v),
  );
  if (!finite.length) return <small>{name} · 无有效样本</small>;
  const lo = Math.min(...finite),
    hi = Math.max(...finite);
  const y = (v: number) => (hi === lo ? 34 : 62 - ((v - lo) * 56) / (hi - lo));
  const x = (i: number) => (i * 300) / (values.length - 1);
  const marker = (300 * -points[0].t) / (points.at(-1)!.t - points[0].t || 1);
  const path = values
    .map((v, i) =>
      v === null
        ? ''
        : (points[i].gap || values[i - 1] == null ? 'M' : 'L') +
          x(i) +
          ' ' +
          y(v),
    )
    .join(' ');
  return (
    <div className="msa-profile">
      <div>
        <strong>{name}</strong>
        <small>
          {fmt(lo)} … {fmt(hi)}
        </small>
      </div>
      <svg
        viewBox="0 0 300 68"
        preserveAspectRatio="none"
        aria-label={name}
        role="img"
        onClick={(e) => {
          const box = e.currentTarget.getBoundingClientRect();
          const sample =
            points[
              Math.round(
                ((e.clientX - box.left) / box.width) * (points.length - 1),
              )
            ];
          if (sample?.point) onPick(sample.point);
        }}
      >
        {lo <= 0 && hi >= 0 && (
          <path d={'M0 ' + y(0) + 'H300'} stroke="var(--ms-line)" />
        )}
        <path
          d={'M' + marker + ' 0V68'}
          stroke="currentColor"
          strokeDasharray="3 3"
        />
        <path fill="none" stroke={color} strokeWidth="2" d={path} />
      </svg>
    </div>
  );
}
