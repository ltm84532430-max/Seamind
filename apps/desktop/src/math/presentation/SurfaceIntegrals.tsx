import { useState } from 'react';
import type { AnalysisRequest } from '../engines/surface-analysis.worker';
import type { SurfaceSpec } from '../solvers/surface-analysis';
import type {
  IntegralQuery,
  IntegralResult,
  Vec3Strings,
} from '../solvers/surface-integrals';
import { BoundsEditor, fmt, useAnalysis } from './surface-tools';

const modes = {
  double: '二重积分',
  triple: '三重积分',
  surface: '曲面积分',
  flux: '通量',
};
export function SurfaceIntegrals({
  spec,
  vector,
}: {
  spec: SurfaceSpec;
  vector: Vec3Strings;
}) {
  const [q, setQ] = useState<IntegralQuery>({
    kind: 'surface',
    density: '1',
    bounds: spec.kind === 'parametric' ? [-1, 1, -1, 1, -1, 1] : spec.bounds,
    region: 'box',
    n: 48,
    vector,
    reverse: false,
  });
  const [request, submit] = useState<AnalysisRequest | null>(null);
  const reply = useAnalysis<IntegralResult>(request);
  const edit = (patch: Partial<IntegralQuery>) => {
    setQ((prev) => ({ ...prev, ...patch }));
    submit(null);
  };
  const planar = q.kind === 'double',
    volume = q.kind === 'triple',
    flux = q.kind === 'flux';
  const orientation =
    spec.kind === 'graph'
      ? '朝上'
      : spec.kind === 'parametric'
        ? 'rᵤ × rᵥ'
        : '朝 F 增大的方向';
  const valid =
    request &&
    request.spec === spec &&
    (!flux || request.query?.vector === vector);
  return (
    <div className="msa-group">
      <div className="msa-tabs">
        {(Object.keys(modes) as IntegralQuery['kind'][]).map((k) => (
          <button
            type="button"
            key={k}
            aria-pressed={q.kind === k}
            onClick={() =>
              edit({
                kind: k,
                region:
                  k === 'double' && spec.disk
                    ? 'disk'
                    : k === 'triple' && spec.kind === 'implicit'
                      ? 'inside'
                      : 'box',
              })
            }
          >
            {modes[k]}
          </button>
        ))}
      </div>
      {!flux ? (
        <label className="msa-row">
          {planar ? 'g(x,y)' : 'ρ(x,y,z)'}
          <input
            value={q.density}
            onChange={(e) => edit({ density: e.target.value })}
          />
        </label>
      ) : (
        <label>
          <input
            type="checkbox"
            checked={q.reverse}
            onChange={(e) => edit({ reverse: e.target.checked })}
          />{' '}
          反向 · 默认法向{orientation}
        </label>
      )}
      {planar || volume ? (
        <>
          <div className="msa-row">
            <select
              aria-label="积分区域"
              value={q.region}
              onChange={(e) =>
                edit({ region: e.target.value as IntegralQuery['region'] })
              }
            >
              <option value="box">{planar ? '矩形' : '长方体'}</option>
              {planar && <option value="disk">原点圆盘</option>}
              {volume && spec.kind === 'implicit' && (
                <option value="inside">框内 F ≤ 0</option>
              )}
            </select>
            <select
              aria-label="每轴分段"
              value={q.n}
              onChange={(e) => edit({ n: +e.target.value })}
            >
              {[24, 48, 96].map((n) => (
                <option key={n} value={n}>
                  {n} 段 / 轴
                </option>
              ))}
            </select>
          </div>
          {q.region === 'disk' ? (
            <label className="msa-row">
              半径
              <input
                type="number"
                step="any"
                value={q.bounds[1]}
                onChange={(e) => {
                  const r = +e.target.value;
                  edit({ bounds: [-r, r, -r, r, -1, 1] });
                }}
              />
            </label>
          ) : (
            <BoundsEditor
              labels={planar ? 'xy' : 'xyz'}
              bounds={q.bounds}
              onChange={(bounds) => edit({ bounds })}
            />
          )}
          <small>
            复合中点法 · Δ 是与半分辨率结果之差，不能判断奇异积分是否收敛。
          </small>
        </>
      ) : (
        <small>
          {flux ? '∬ V · n dS' : '∬ ρ dS'} ·
          原曲面的有效三角面片按重心求积，结果受网格和截取范围影响。
        </small>
      )}
      <button
        className="msa-primary"
        type="button"
        onClick={() =>
          valid && !reply
            ? submit(null)
            : submit({ spec, layer: 'value', query: { ...q, vector } })
        }
      >
        {valid && !reply ? '取消计算' : '计算' + modes[q.kind]}
      </button>
      {valid && reply?.error && <div role="alert">{reply.error}</div>}
      {valid && reply?.result && (
        <output>
          ≈ {fmt(reply.result.value)}
          <small>
            {reply.result.area == null
              ? 'Δ ' + fmt(reply.result.delta)
              : '面积 ' + fmt(reply.result.area)}{' '}
            · {reply.result.count} 个样本
          </small>
        </output>
      )}
    </div>
  );
}
