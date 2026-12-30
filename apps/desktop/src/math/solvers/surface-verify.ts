import type { VmAstNode } from '../engines/math-bytecode-vm';
import type { Vec3 } from './multivariable';
import { fieldsFor, type SurfaceSpec } from './surface-analysis';

const functions: Record<string, string> = {
  sin: 'sin',
  cos: 'cos',
  tan: 'tan',
  asin: 'asin',
  acos: 'acos',
  atan: 'atan',
  atan2: 'atan2',
  sinh: 'sinh',
  cosh: 'cosh',
  tanh: 'tanh',
  exp: 'exp',
  ln: 'log',
  log: 'log',
  sqrt: 'sqrt',
  abs: 'Abs',
  min: 'Min',
  max: 'Max',
  floor: 'floor',
  ceil: 'ceiling',
  sign: 'sign',
};
// Only emit operators selected by the parser and finite numeric literals.
// No user expression strings or parameter names are interpolated into Python.
export function verificationCode(spec: SurfaceSpec, p: Vec3) {
  const vars =
    spec.kind === 'graph'
      ? ['x', 'y']
      : spec.kind === 'parametric'
        ? ['u', 'v']
        : ['x', 'y', 'z'];
  const params = Object.keys(spec.params)
    .filter((k) => !vars.includes(k.toLowerCase()))
    .map((k) => spec.params[k]);
  const number = (v: number) => {
    if (!Number.isFinite(v)) throw new Error('复核坐标或参数无效');
    return '(' + v.toString() + ')';
  };
  function emit(n: VmAstNode): string {
    switch (n.kind) {
      case 'num':
        return number(n.value);
      case 'var':
        return vars[n.index] ?? number(params[n.index - vars.length]);
      case 'neg':
        return '(-' + emit(n.arg) + ')';
      case 'postfix': {
        const arg = emit(n.arg);
        return n.op === '!'
          ? 'sp.factorial(' + arg + ')'
          : '(' + arg + (n.op === '%' ? '/100' : '*sp.pi/180') + ')';
      }
      case 'bin':
        return (
          '(' +
          emit(n.left) +
          (n.op === '^' ? '**' : n.op) +
          emit(n.right) +
          ')'
        );
      case 'call': {
        const args = n.args.map(emit);
        if (n.fn === 'pow') return '(' + args[0] + '**' + args[1] + ')';
        if (n.fn === 'log10' || n.fn === 'log2')
          return 'sp.log(' + args[0] + ',' + n.fn.slice(3) + ')';
        if (n.fn === 'relu') return 'sp.Max(0,' + args[0] + ')';
        if (n.fn === 'sigmoid') return '(1/(1+sp.exp(-' + args[0] + ')))';
        if (!functions[n.fn]) throw new Error('SymPy 复核暂不支持 ' + n.fn);
        return 'sp.' + functions[n.fn] + '(' + args.join(',') + ')';
      }
    }
  }
  const expr = fieldsFor(spec).map((f) => emit(f.ast));
  return [
    'import sympy as sp',
    'def _check_surface():',
    '    ' +
      vars.join(', ') +
      ' = sp.symbols("' +
      vars.join(' ') +
      '", real=True)',
    '    axes = (' + vars.join(', ') + ')',
    '    point = dict(zip(axes, [' +
      p.slice(0, vars.length).map(number).join(', ') +
      ']))',
    '    f = sp.Matrix([' + expr.join(', ') + '])',
    '    J = f.jacobian(axes)',
    '    print("值", f.subs(point).evalf())',
    '    print("Jacobian", J.subs(point).evalf())',
    spec.kind === 'parametric'
      ? '    print("法向", J[:,0].cross(J[:,1]).subs(point).evalf())'
      : '    print("Hessian", sp.hessian(f[0], axes).subs(point).evalf())',
    '_check_surface()',
  ].join('\n');
}
