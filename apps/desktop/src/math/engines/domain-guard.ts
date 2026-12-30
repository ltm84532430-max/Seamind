import {
  compileVmAst,
  runBytecodeFast,
  type VmAstNode,
} from './math-bytecode-vm';

// Test factors separately. The sign of the final expression alone misses
// even-order poles, removable holes and vertical asymptotes with offsets.
export function domainGuard(ast: VmAstNode, names: readonly string[]) {
  const tests: VmAstNode[] = [];
  const tangentPoles = new Set<VmAstNode>();
  function factor(n: VmAstNode) {
    if (n.kind === 'num') return;
    if (n.kind === 'bin' && n.op === '*') {
      factor(n.left);
      factor(n.right);
      return;
    }
    if (n.kind === 'bin' && n.op === '^') {
      if (n.right.kind !== 'num' || n.right.value !== 0) factor(n.left);
      return;
    }
    if (n.kind === 'call' && ['pow', 'abs', 'sqrt', 'cbrt'].includes(n.fn)) {
      factor(n.args[0]);
      return;
    }
    tests.push(n);
  }
  function visit(n: VmAstNode) {
    if (n.kind === 'bin') {
      if (n.op === '/') factor(n.right);
      if (n.op === '^' && n.right.kind === 'neg') factor(n.left);
      visit(n.left);
      visit(n.right);
    } else if (n.kind === 'call') {
      if (n.fn === 'tan') {
        const cos = { ...n, fn: 'cos' };
        tests.push(cos);
        tangentPoles.add(cos);
      }
      if (n.fn === 'pow' && n.args[1].kind === 'neg') factor(n.args[0]);
      n.args.forEach(visit);
    } else if (n.kind === 'neg' || n.kind === 'postfix') visit(n.arg);
  }
  visit(ast);
  const programs = tests.map((t) => ({
    program: compileVmAst(t, names),
    epsilon: tangentPoles.has(t) ? Number.EPSILON : 0,
  }));
  if (!programs.length) return null;
  return (a: Float64Array, b: Float64Array) => {
    for (const { program: p, epsilon } of programs) {
      const left = runBytecodeFast(p, a),
        right = a === b ? left : runBytecodeFast(p, b);
      if (
        !Number.isFinite(left) ||
        !Number.isFinite(right) ||
        Math.abs(left) <= epsilon ||
        Math.abs(right) <= epsilon ||
        left < 0 !== right < 0
      )
        return false;
    }
    return true;
  };
}
