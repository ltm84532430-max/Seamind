import { describe, expect, it } from 'vitest';
import {
  solveField,
  fieldExample,
  type FieldProblem,
} from '../src/math/solvers/field-equations';
import { fieldGrid } from '../src/math/solvers/field-grid';

describe('field equations on the surface grid', () => {
  it.each(['heat', 'wave', 'poisson', 'laplace'] as const)(
    'matches the %s reference and refines on a finer grid',
    (mode) => {
      const p = fieldExample(mode);
      const coarse = solveField({ ...p, segments: 16 });
      const fine = solveField({ ...p, segments: 48 });
      const max = Math.max(...fine.errors);
      expect(max).toBeLessThan(0.003);
      if (mode !== 'laplace')
        expect(max).toBeLessThan(Math.max(...coarse.errors) * 0.45);
      if (mode === 'laplace' || mode === 'poisson') {
        expect(fine.residual).toBeLessThanOrEqual(1e-7);
        expect(fine.converged).toBe(true);
        expect(fine.frames).toHaveLength(1);
      } else {
        expect(fine.frames).toHaveLength(73);
        expect(fine.steps * fine.dt).toBeCloseTo(p.endTime, 11);
        expect(fine.axis.at(-1)).toBeCloseTo(p.endTime, 11);
        expect(fine.frames[0][1200]).toBeCloseTo(1, 11);
      }
    },
  );
  it('preserves a uniform state on reflected boundaries and accounts for damping', () => {
    const p = {
      ...fieldExample('heat'),
      segments: 16,
      initial: '4',
      insulated: true,
      reference: '',
      damping: 0.2,
    };
    const h = solveField(p);
    expect(h.frames.at(-1)![0]).toBeCloseTo(
      4 * (1 - 0.2 * h.dt) ** h.steps,
      10,
    );
    const w = solveField({ ...p, mode: 'wave', velocity: '2', damping: 0 });
    expect(w.frames.at(-1)![0]).toBeCloseTo(6, 9);
    expect(w.frames.at(-1)![144]).toBeCloseTo(6, 9);
  });
  it('uses a time-dependent source, wave initial velocity and prescribed edges', () => {
    const w = solveField({
      ...fieldExample('wave'),
      segments: 16,
      initial: 'x+y',
      velocity: '1',
      source: '6*t',
      boundary: 'x+y+t+t^3',
      reference: 'x+y+t+t^3',
    });
    expect(Math.max(...w.errors)).toBeLessThan(0.002);
    expect(w.frames.at(-1)![0]).toBeCloseTo(10);
  });
  it('uses both upwind directions on non-square domains', () => {
    const p: FieldProblem = {
      ...fieldExample('heat'),
      segments: 16,
      bounds: [-1, 1, 0, 1, -1, 1],
      initial: '2*x+y',
      boundary: '2*x+y-3*t',
      reference: '2*x+y-3*t',
      drift: [2, -1],
    };
    const s = solveField(p);
    expect(Math.max(...s.errors)).toBeLessThan(1e-10);
    expect(s.initialMismatch).toBe(0);
    expect(() => solveField({ ...p, insulated: true })).toThrow(/平流/);
  });
  it('takes slices, computes physical slopes and reuses mesh topology', () => {
    const p = {
      ...fieldExample('slice'),
      segments: 16,
      source: 'a*x+2*y-z',
      params: { a: 3 },
    };
    const result = solveField(p),
      g = fieldGrid(p, result);
    expect(g.nearest(100, -100)).toEqual([16, 0]);
    expect(g.nearest(0.01, -0.24)).toEqual([8, 7]);
    const d = g.probe(36, [8, 7]);
    expect(d.point).toEqual([0, -0.25, -0.5]);
    expect(d.gradient).toEqual([3, 2]);
    expect(d.history[0].point?.[2]).toBeCloseTo(1.5);
    expect(g.probe(0, [0, 7]).gradient[0]).toBeNull();
    const a = g.mesh(0),
      b = g.mesh(72);
    expect(a.indices).toBe(b.indices);
    expect(a.indices).toHaveLength(16 * 16 * 6);
    expect(a.rangeZ).toEqual([-12, 12]);
    expect(b.rangeZ).toEqual(a.rangeZ);
    expect(g.csv(36, 'z').split('\n')).toHaveLength(290);
  });
  it('checks stability costs, domain errors, grid size and unsupported inputs', () => {
    const p = fieldExample('heat');
    expect(() => solveField({ ...p, segments: 128, endTime: 10000 })).toThrow(
      /计算量/,
    );
    expect(() => solveField({ ...p, initial: '1/(x-0.5)' })).toThrow(/初值/);
    expect(() => solveField({ ...p, source: 'tan(pi*x)' })).toThrow(/源项/);
    expect(() => solveField({ ...fieldExample('wave'), damping: 1e9 })).toThrow(
      /计算量/,
    );
    expect(() => solveField({ ...p, source: 'process.exit()' })).toThrow(
      /源项/,
    );
    expect(() => solveField({ ...p, segments: 12.5 })).toThrow(/分段/);
    expect(() => solveField({ ...p, coefficient: 0 })).toThrow(/系数/);
    expect(() => solveField({ ...p, bounds: [0, 1, 0, 0, -1, 1] })).toThrow(
      /下限/,
    );
  });
});
