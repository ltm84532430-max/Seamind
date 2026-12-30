import { describe, it, expect } from 'vitest';
import { createDefaultGradient3dConfig } from '../src/math/domain/math-studio-types';
import { solveGradient3d } from '../src/math/solvers/math-solvers';
import { symbolicDifferentiateNth } from '../src/math/solvers/symbolic-math';
import {
  classify,
  compileField,
  directional,
  taylor,
} from '../src/math/solvers/multivariable';
import {
  buildMesh,
  fieldsFor,
  implicitProbe,
  paramProbe,
  planeSection,
  section,
  vertex,
  xyz,
  type SurfaceSpec,
} from '../src/math/solvers/surface-analysis';
import {
  integrate,
  vectorAt,
  type IntegralQuery,
} from '../src/math/solvers/surface-integrals';
import { verificationCode } from '../src/math/solvers/surface-verify';

const graph: SurfaceSpec = {
  kind: 'graph',
  formulas: ['x^2+y^2'],
  bounds: [-1, 1, -1, 1, -1, 1],
  samples: 32,
  disk: false,
  params: {},
};
const sphere: SurfaceSpec = {
  ...graph,
  kind: 'implicit',
  formulas: ['x^2+y^2+z^2-1'],
  bounds: [-1.2, 1.2, -1.2, 1.2, -1.2, 1.2],
  samples: 24,
};
const torus: SurfaceSpec = {
  ...graph,
  kind: 'parametric',
  formulas: ['(2+cos(v))*cos(u)', '(2+cos(v))*sin(u)', 'sin(v)'],
  bounds: [0, 2 * Math.PI, 0, 2 * Math.PI, -1, 1],
  samples: 96,
};
const query: IntegralQuery = {
  kind: 'surface',
  bounds: graph.bounds,
  n: 48,
  vector: ['x', 'y', 'z'],
  density: '1',
  region: 'box',
  reverse: false,
};

describe('surface calculus', () => {
  it('uses the same grammar and retains holes after simplification', () => {
    expect(
      symbolicDifferentiateNth('1e8*x', 'x', 1).chain[1].evaluate({ x: 3 }),
    ).toBe(1e8);
    expect(symbolicDifferentiateNth('floor(x)', 'x', 1).ok).toBe(false);
    expect(
      symbolicDifferentiateNth('x/x', 'x', 1).chain[1].evaluate({ x: 0 }),
    ).toBeNaN();
    expect(() => compileField('sin(x,y)')).toThrow();
    expect(
      symbolicDifferentiateNth('1e-14*x', 'x', 1).chain[1].evaluate({ x: 3 }),
    ).toBe(1e-14);
    expect(compileField('tan(x)').at(Math.PI / 2, 0).value).toBeNull();
    expect(compileField('1/(x^0)').at(0, 0).value).toBe(1);
    for (const expr of ['tan(x)', 'tanh(x)', 'asin(x)', 'acos(x)']) {
      const d = compileField(expr).at(0.3, 0);
      expect(
        symbolicDifferentiateNth(expr, 'x', 1).chain[1].evaluate({ x: 0.3 }),
      ).toBeCloseTo(d.dx!, 10);
    }
  });
  it('keeps large values and real slopes, stops at a pole or cusp', () => {
    const solve = (expression: string) =>
      solveGradient3d({
        ...createDefaultGradient3dConfig(),
        expression,
        startX: 0,
        startY: 0,
      });
    const r = solve('20000+100*x+y');
    expect(r.zMin).toBeGreaterThan(10000);
    expect(r.trajectories.adam[0]).toMatchObject({ gx: 100, gy: 1, z: 20000 });
    for (const expr of ['1/x+y', 'abs(x)+y', 'sqrt(x)']) {
      expect(solve(expr).trajectories.sgd).toHaveLength(0);
      expect(solve(expr).warning).toContain('停止');
    }
    const cusp = compileField('abs(x)+y^2').at(0, 2);
    expect(cusp).toMatchObject({ dx: null, hessian: null });
    expect(cusp.dy).toBeCloseTo(4, 8);
    const edge = compileField('sqrt(x)+y').at(0, 2);
    expect(edge).toMatchObject({ dx: null, status: '定义域边界' });
    expect(edge.dy).toBeCloseTo(1, 8);
  });
  it('respects the orientation of a section even beside a cusp', () => {
    const f = compileField('abs(x)+y^2');
    const angle = 1.5 * Math.PI;
    expect(directional(f.at(0, 2), angle).first).toBeCloseTo(-4, 8);
    expect(section(f, graph.bounds, false, [0, 0], angle)[0].slope).toBeCloseTo(
      -2,
      8,
    );
    expect(
      section(compileField('x'), graph.bounds, false, [0, 0], Math.PI)[0].slope,
    ).toBe(-1);
  });
  it('does not bridge even-order poles in the mesh or the section', () => {
    const s = { ...graph, formulas: ['1/(x-0.03)^2'] };
    const mesh = buildMesh(s);
    let bridges = 0;
    for (let i = 0; i < mesh.indices.length; i += 3) {
      const xs = [0, 1, 2].map((j) => vertex(mesh, mesh.indices[i + j])[0]);
      if (Math.min(...xs) < 0.03 && Math.max(...xs) > 0.03) bridges++;
    }
    expect(bridges).toBe(0);
    expect(
      section(fieldsFor(s)[0], s.bounds, false, [0, 0], 0).filter((v) => v.gap),
    ).toHaveLength(2);
  });
  it('clips directional sections to the analytic disk, evaluates slopes in math units', () => {
    const f = compileField('a*x^2+y^2', ['x', 'y'], { a: 2 });
    const line = section(f, graph.bounds, true, [0, 0.6], 0);
    expect(line[0].point?.[0]).toBeCloseTo(-0.8);
    expect(line.at(-1)?.slope).toBeCloseTo(3.2);
    const dy = buildMesh(graph, 'dy');
    expect(vertex(dy, dy.indices[0])[2]).toBe(-2);
  });
  it('distinguishes mixed derivatives, stationary types, and a second-order Taylor polynomial', () => {
    const mixed = compileField('x*y').at(0, 0);
    expect(directional(mixed, Math.PI / 4).second).toBeCloseTo(1);
    expect(directional(mixed, (Math.PI * 3) / 4).second).toBeCloseTo(-1);
    expect(classify(mixed)).toBe('鞍点');
    expect(classify(compileField('x^4+y^4').at(0, 0))).toContain('无结论');
    expect(classify(compileField('x^2+y^2').at(0, 0))).toBe('局部极小');
    const p = compileField('3*x^2+4*x*y+2*y^2').at(1, 2);
    expect(p.hessian).toEqual([6, 4, 4]);
    expect(taylor(p, 1, 1)).toBeCloseTo(54);
    expect(compileField('exp(sin(x*y))').at(0, 0).hessian?.[1]).toBe(1);
  });
  it('resolves the equator without inventing a finite z derivative', () => {
    const f = fieldsFor(sphere)[0];
    expect(implicitProbe(f, [1, 0, 0])).toMatchObject({
      normal: [1, 0, 0],
      dx: null,
      dy: null,
    });
    expect(
      implicitProbe(compileField('x^2+y^2-z^2', xyz), [0, 0, 0])?.normal,
    ).toBeNull();
    const mesh = buildMesh(sphere);
    expect(mesh.residual).toBeLessThan(1e-6);
    const ring = planeSection(mesh, [0, 0, 1], 0);
    expect(ring.length).toBeGreaterThan(30);
    expect(
      Math.max(...ring.map((p) => Math.abs(Math.hypot(...p) - 1))),
    ).toBeLessThan(1e-5);
    const flux = integrate({ ...query, kind: 'flux' }, {}, mesh);
    expect(flux.value).toBeCloseTo(4 * Math.PI, 1);
    expect(
      integrate({ ...query, kind: 'flux', reverse: true }, {}, mesh).value,
    ).toBeCloseTo(-flux.value);
  });
  it('orients a torus by ru × rv and integrates on both sides of its seam', () => {
    const probe = paramProbe(fieldsFor(torus), 0, 0);
    expect(probe.normal?.[0]).toBeCloseTo(1);
    const mesh = buildMesh(torus);
    expect(integrate(query, {}, mesh).value / (8 * Math.PI ** 2)).toBeCloseTo(
      1,
      2,
    );
    expect(
      integrate({ ...query, kind: 'flux', vector: ['1', '0', '0'] }, {}, mesh)
        .value,
    ).toBeCloseTo(0, 5);
  });
  it('integrates rectangles, disks, boxes and implicit solids', () => {
    expect(
      integrate({ ...query, kind: 'double', density: 'x^2+y^2' }, {}).value,
    ).toBeCloseTo(8 / 3, 2);
    expect(
      integrate({ ...query, kind: 'double', region: 'disk' }, {}).value,
    ).toBeCloseTo(Math.PI);
    expect(integrate({ ...query, kind: 'triple' }, {}).value).toBeCloseTo(8);
    expect(
      integrate(
        { ...query, kind: 'triple', region: 'inside' },
        {},
        undefined,
        fieldsFor(sphere)[0],
      ).value,
    ).toBeCloseTo((4 * Math.PI) / 3, 1);
  });
  it('computes divergence and curl in 3D coordinates', () => {
    expect(
      vectorAt(
        ['-y', 'x', 'z^2'].map((v) => compileField(v, xyz)),
        [0, 0, 3],
      ),
    ).toMatchObject({ divergence: 6, curl: [0, 0, 2] });
  });
  it('generates SymPy from parsed expressions only', () => {
    const source = verificationCode(
      { ...graph, formulas: ['x^2+a*y'], params: { a: 2 } },
      [1, 2, 0],
    );
    expect(source).toContain('sp.hessian');
    expect(source).toContain('**');
    expect(() =>
      verificationCode({ ...graph, formulas: ['x;print(1)'] }, [0, 0, 0]),
    ).toThrow();
  });
});
