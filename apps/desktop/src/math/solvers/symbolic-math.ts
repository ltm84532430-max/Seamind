/**
 * Zero-dependency AST Symbolic Differentiation & Algebraic Simplifier.
 * Provides instant client-side symbolic derivatives in LaTeX (e.g. d/dx(sin(x^2)) = 2x \cos(x^2))
 * without waiting for a Python SymPy roundtrip.
 */

type SymNode =
  | { kind: 'num'; value: number }
  | { kind: 'var'; name: string }
  | { kind: 'neg'; arg: SymNode }
  | { kind: 'add'; left: SymNode; right: SymNode }
  | { kind: 'sub'; left: SymNode; right: SymNode }
  | { kind: 'mul'; left: SymNode; right: SymNode }
  | { kind: 'div'; left: SymNode; right: SymNode }
  | { kind: 'pow'; base: SymNode; exp: SymNode }
  | { kind: 'fn'; name: string; arg: SymNode };

type Tok =
  | { t: 'num'; v: number }
  | { t: 'id'; v: string }
  | { t: 'op'; v: string }
  | { t: 'lp' }
  | { t: 'rp' };

const KNOWN_FUNCS = new Set([
  'sin',
  'cos',
  'tan',
  'exp',
  'ln',
  'log',
  'sqrt',
  'sinh',
  'cosh',
  'tanh',
  'asin',
  'acos',
  'atan',
  'abs',
]);

function tokenizeSym(raw: string): Tok[] {
  const s = raw
    .replace(/\*\*/g, '^')
    .replace(/π/g, 'pi')
    .replace(/×/g, '*')
    .replace(/÷/g, '/')
    .replace(/−/g, '-');
  const rawToks: Tok[] = [];
  let i = 0;
  while (i < s.length) {
    const ch = s[i]!;
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }
    if (/[0-9.]/.test(ch)) {
      let end = i;
      while (end < s.length && /[0-9.]/.test(s[end]!)) end += 1;
      const num = Number(s.slice(i, end));
      if (!Number.isFinite(num)) throw new Error('Invalid number');
      rawToks.push({ t: 'num', v: num });
      i = end;
      continue;
    }
    if (/[A-Za-z_]/.test(ch)) {
      let end = i;
      while (end < s.length && /[A-Za-z0-9_]/.test(s[end]!)) end += 1;
      rawToks.push({ t: 'id', v: s.slice(i, end) });
      i = end;
      continue;
    }
    if ('+-*/^'.includes(ch)) {
      rawToks.push({ t: 'op', v: ch });
      i += 1;
      continue;
    }
    if (ch === '(') {
      rawToks.push({ t: 'lp' });
      i += 1;
      continue;
    }
    if (ch === ')') {
      rawToks.push({ t: 'rp' });
      i += 1;
      continue;
    }
    throw new Error(`Unsupported token: ${ch}`);
  }

  // Insert implicit multiplication
  const out: Tok[] = [];
  for (const cur of rawToks) {
    const prev = out[out.length - 1];
    if (prev) {
      const prevVal =
        prev.t === 'num' ||
        prev.t === 'rp' ||
        (prev.t === 'id' && !KNOWN_FUNCS.has(prev.v.toLowerCase()));
      const curStart = cur.t === 'id' || cur.t === 'lp' || cur.t === 'num';
      if (prevVal && curStart) out.push({ t: 'op', v: '*' });
    }
    out.push(cur);
  }
  return out;
}

function parseSymExpr(expr: string): SymNode {
  const toks = tokenizeSym(expr);
  let pos = 0;
  const peek = () => toks[pos];
  const next = () => toks[pos++];

  const parseAdd = (): SymNode => {
    let node = parseMul();
    while (
      peek()?.t === 'op' &&
      ((peek() as { v: string }).v === '+' ||
        (peek() as { v: string }).v === '-')
    ) {
      const op = (next() as { v: string }).v;
      node =
        op === '+'
          ? { kind: 'add', left: node, right: parseMul() }
          : { kind: 'sub', left: node, right: parseMul() };
    }
    return node;
  };

  const parseMul = (): SymNode => {
    let node = parseUnary();
    while (
      peek()?.t === 'op' &&
      ((peek() as { v: string }).v === '*' ||
        (peek() as { v: string }).v === '/')
    ) {
      const op = (next() as { v: string }).v;
      node =
        op === '*'
          ? { kind: 'mul', left: node, right: parseUnary() }
          : { kind: 'div', left: node, right: parseUnary() };
    }
    return node;
  };

  const parseUnary = (): SymNode => {
    if (peek()?.t === 'op' && (peek() as { v: string }).v === '-') {
      next();
      return { kind: 'neg', arg: parseUnary() };
    }
    if (peek()?.t === 'op' && (peek() as { v: string }).v === '+') {
      next();
      return parseUnary();
    }
    return parsePow();
  };

  const parsePow = (): SymNode => {
    const base = parsePrimary();
    if (peek()?.t === 'op' && (peek() as { v: string }).v === '^') {
      next();
      return { kind: 'pow', base, exp: parseUnary() };
    }
    return base;
  };

  const parsePrimary = (): SymNode => {
    const tok = peek();
    if (!tok) throw new Error('Unexpected end of expression');
    if (tok.t === 'num') {
      next();
      return { kind: 'num', value: tok.v };
    }
    if (tok.t === 'lp') {
      next();
      const inner = parseAdd();
      if (peek()?.t !== 'rp') throw new Error('Missing )');
      next();
      return inner;
    }
    if (tok.t === 'id') {
      next();
      const lower = tok.v.toLowerCase();
      if (peek()?.t === 'lp' && KNOWN_FUNCS.has(lower)) {
        next();
        const arg = parseAdd();
        if (peek()?.t !== 'rp') throw new Error('Missing )');
        next();
        return { kind: 'fn', name: lower === 'log' ? 'ln' : lower, arg };
      }
      return { kind: 'var', name: tok.v };
    }
    throw new Error('Syntax error');
  };

  const ast = parseAdd();
  if (pos < toks.length) throw new Error('Trailing tokens');
  return ast;
}

const ZERO: SymNode = { kind: 'num', value: 0 };
const ONE: SymNode = { kind: 'num', value: 1 };

function containsVar(node: SymNode, v: string): boolean {
  switch (node.kind) {
    case 'num':
      return false;
    case 'var':
      return node.name === v;
    case 'neg':
    case 'fn':
      return containsVar(node.arg, v);
    case 'add':
    case 'sub':
    case 'mul':
    case 'div':
      return containsVar(node.left, v) || containsVar(node.right, v);
    case 'pow':
      return containsVar(node.base, v) || containsVar(node.exp, v);
  }
}

function diffNode(node: SymNode, v: string): SymNode {
  if (!containsVar(node, v)) return ZERO;
  switch (node.kind) {
    case 'num':
      return ZERO;
    case 'var':
      return node.name === v ? ONE : ZERO;
    case 'neg':
      return { kind: 'neg', arg: diffNode(node.arg, v) };
    case 'add':
      return {
        kind: 'add',
        left: diffNode(node.left, v),
        right: diffNode(node.right, v),
      };
    case 'sub':
      return {
        kind: 'sub',
        left: diffNode(node.left, v),
        right: diffNode(node.right, v),
      };
    case 'mul':
      return {
        kind: 'add',
        left: { kind: 'mul', left: diffNode(node.left, v), right: node.right },
        right: { kind: 'mul', left: node.left, right: diffNode(node.right, v) },
      };
    case 'div':
      return {
        kind: 'div',
        left: {
          kind: 'sub',
          left: {
            kind: 'mul',
            left: diffNode(node.left, v),
            right: node.right,
          },
          right: {
            kind: 'mul',
            left: node.left,
            right: diffNode(node.right, v),
          },
        },
        right: {
          kind: 'pow',
          base: node.right,
          exp: { kind: 'num', value: 2 },
        },
      };
    case 'pow': {
      const { base, exp } = node;
      if (!containsVar(exp, v)) {
        // Power rule: exp * base^(exp - 1) * d(base)
        return {
          kind: 'mul',
          left: {
            kind: 'mul',
            left: exp,
            right: {
              kind: 'pow',
              base,
              exp: { kind: 'sub', left: exp, right: ONE },
            },
          },
          right: diffNode(base, v),
        };
      }
      if (!containsVar(base, v)) {
        // Exponential rule: base^exp * ln(base) * d(exp)
        const lnBase: SymNode =
          base.kind === 'var' && base.name === 'e'
            ? ONE
            : { kind: 'fn', name: 'ln', arg: base };
        return {
          kind: 'mul',
          left: { kind: 'mul', left: node, right: lnBase },
          right: diffNode(exp, v),
        };
      }
      // General f(x)^g(x) = f^g * (g' ln f + g f'/f)
      return {
        kind: 'mul',
        left: node,
        right: {
          kind: 'add',
          left: {
            kind: 'mul',
            left: diffNode(exp, v),
            right: { kind: 'fn', name: 'ln', arg: base },
          },
          right: {
            kind: 'mul',
            left: exp,
            right: { kind: 'div', left: diffNode(base, v), right: base },
          },
        },
      };
    }
    case 'fn': {
      const u = node.arg;
      const du = diffNode(u, v);
      let outer: SymNode;
      switch (node.name) {
        case 'sin':
          outer = { kind: 'fn', name: 'cos', arg: u };
          break;
        case 'cos':
          outer = { kind: 'neg', arg: { kind: 'fn', name: 'sin', arg: u } };
          break;
        case 'tan':
          outer = {
            kind: 'div',
            left: ONE,
            right: {
              kind: 'pow',
              base: { kind: 'fn', name: 'cos', arg: u },
              exp: { kind: 'num', value: 2 },
            },
          };
          break;
        case 'exp':
          outer = { kind: 'fn', name: 'exp', arg: u };
          break;
        case 'ln':
          outer = { kind: 'div', left: ONE, right: u };
          break;
        case 'sqrt':
          outer = {
            kind: 'div',
            left: ONE,
            right: {
              kind: 'mul',
              left: { kind: 'num', value: 2 },
              right: { kind: 'fn', name: 'sqrt', arg: u },
            },
          };
          break;
        case 'sinh':
          outer = { kind: 'fn', name: 'cosh', arg: u };
          break;
        case 'cosh':
          outer = { kind: 'fn', name: 'sinh', arg: u };
          break;
        case 'atan':
          outer = {
            kind: 'div',
            left: ONE,
            right: {
              kind: 'add',
              left: ONE,
              right: { kind: 'pow', base: u, exp: { kind: 'num', value: 2 } },
            },
          };
          break;
        default:
          throw new Error(`Unsupported symbolic derivative for ${node.name}`);
      }
      return { kind: 'mul', left: outer, right: du };
    }
  }
}

function isNum(n: SymNode, val: number): boolean {
  return n.kind === 'num' && Math.abs(n.value - val) < 1e-12;
}

function simplify(node: SymNode): SymNode {
  switch (node.kind) {
    case 'num':
    case 'var':
      return node;
    case 'neg': {
      const a = simplify(node.arg);
      if (a.kind === 'num') return { kind: 'num', value: -a.value };
      if (a.kind === 'neg') return a.arg;
      return { kind: 'neg', arg: a };
    }
    case 'add': {
      const l = simplify(node.left);
      const r = simplify(node.right);
      if (isNum(l, 0)) return r;
      if (isNum(r, 0)) return l;
      if (l.kind === 'num' && r.kind === 'num') {
        return { kind: 'num', value: l.value + r.value };
      }
      if (r.kind === 'neg')
        return simplify({ kind: 'sub', left: l, right: r.arg });
      return { kind: 'add', left: l, right: r };
    }
    case 'sub': {
      const l = simplify(node.left);
      const r = simplify(node.right);
      if (isNum(r, 0)) return l;
      if (isNum(l, 0)) return simplify({ kind: 'neg', arg: r });
      if (l.kind === 'num' && r.kind === 'num') {
        return { kind: 'num', value: l.value - r.value };
      }
      if (r.kind === 'neg')
        return simplify({ kind: 'add', left: l, right: r.arg });
      return { kind: 'sub', left: l, right: r };
    }
    case 'mul': {
      const l = simplify(node.left);
      const r = simplify(node.right);
      if (isNum(l, 0) || isNum(r, 0)) return ZERO;
      if (isNum(l, 1)) return r;
      if (isNum(r, 1)) return l;
      if (isNum(l, -1)) return simplify({ kind: 'neg', arg: r });
      if (isNum(r, -1)) return simplify({ kind: 'neg', arg: l });
      if (l.kind === 'num' && r.kind === 'num') {
        return { kind: 'num', value: l.value * r.value };
      }
      if (l.kind === 'neg' && r.kind === 'neg') {
        return simplify({ kind: 'mul', left: l.arg, right: r.arg });
      }
      if (l.kind === 'neg') {
        return simplify({
          kind: 'neg',
          arg: { kind: 'mul', left: l.arg, right: r },
        });
      }
      if (r.kind === 'neg') {
        return simplify({
          kind: 'neg',
          arg: { kind: 'mul', left: l, right: r.arg },
        });
      }
      // Pull numeric coefficient to the left: (expr) * c -> c * (expr)
      if (r.kind === 'num' && l.kind !== 'num') {
        return simplify({ kind: 'mul', left: r, right: l });
      }
      // Merge constant factors: c1 * (c2 * u) -> (c1*c2) * u
      if (l.kind === 'num' && r.kind === 'mul' && r.left.kind === 'num') {
        return simplify({
          kind: 'mul',
          left: { kind: 'num', value: l.value * r.left.value },
          right: r.right,
        });
      }
      return { kind: 'mul', left: l, right: r };
    }
    case 'div': {
      const l = simplify(node.left);
      const r = simplify(node.right);
      if (isNum(l, 0)) return ZERO;
      if (isNum(r, 1)) return l;
      if (l.kind === 'num' && r.kind === 'num' && r.value !== 0) {
        return { kind: 'num', value: l.value / r.value };
      }
      return { kind: 'div', left: l, right: r };
    }
    case 'pow': {
      const b = simplify(node.base);
      const e = simplify(node.exp);
      if (isNum(e, 0)) return ONE;
      if (isNum(e, 1)) return b;
      if (isNum(b, 0)) return ZERO;
      if (isNum(b, 1)) return ONE;
      if (b.kind === 'num' && e.kind === 'num') {
        return { kind: 'num', value: Math.pow(b.value, e.value) };
      }
      return { kind: 'pow', base: b, exp: e };
    }
    case 'fn':
      return { kind: 'fn', name: node.name, arg: simplify(node.arg) };
  }
}

function fmtCoeff(v: number): string {
  const r = Math.round(v * 1e6) / 1e6;
  return Number.isInteger(r) ? String(r) : String(r);
}

function prec(n: SymNode): number {
  switch (n.kind) {
    case 'add':
    case 'sub':
      return 1;
    case 'mul':
    case 'div':
      return 2;
    case 'neg':
      return 3;
    case 'pow':
      return 4;
    default:
      return 5;
  }
}

function nodeToLatex(node: SymNode): string {
  const wrap = (child: SymNode, minPrec: number) => {
    const s = nodeToLatex(child);
    return prec(child) < minPrec ? `\\left(${s}\\right)` : s;
  };
  switch (node.kind) {
    case 'num':
      return fmtCoeff(node.value);
    case 'var':
      return node.name === 'pi' ? '\\pi' : node.name;
    case 'neg':
      return `-${wrap(node.arg, 3)}`;
    case 'add':
      return `${nodeToLatex(node.left)} + ${nodeToLatex(node.right)}`;
    case 'sub':
      return `${nodeToLatex(node.left)} - ${wrap(node.right, 2)}`;
    case 'mul': {
      const l = wrap(node.left, 2);
      const r = wrap(node.right, 2);
      const omitDot =
        node.left.kind === 'num' &&
        (node.right.kind === 'var' ||
          node.right.kind === 'fn' ||
          node.right.kind === 'pow');
      return omitDot ? `${l}${r}` : `${l} \\cdot ${r}`;
    }
    case 'div':
      return `\\frac{${nodeToLatex(node.left)}}{${nodeToLatex(node.right)}}`;
    case 'pow':
      return `${wrap(node.base, 5)}^{${nodeToLatex(node.exp)}}`;
    case 'fn':
      if (node.name === 'sqrt') return `\\sqrt{${nodeToLatex(node.arg)}}`;
      if (node.name === 'exp') return `e^{${nodeToLatex(node.arg)}}`;
      return `\\${node.name}\\left(${nodeToLatex(node.arg)}\\right)`;
  }
}

function nodeToDsl(node: SymNode): string {
  const wrap = (child: SymNode, minPrec: number) => {
    const s = nodeToDsl(child);
    return prec(child) < minPrec ? `(${s})` : s;
  };
  switch (node.kind) {
    case 'num':
      return fmtCoeff(node.value);
    case 'var':
      return node.name;
    case 'neg':
      return `-${wrap(node.arg, 3)}`;
    case 'add':
      return `${nodeToDsl(node.left)} + ${nodeToDsl(node.right)}`;
    case 'sub':
      return `${nodeToDsl(node.left)} - ${wrap(node.right, 2)}`;
    case 'mul':
      return `${wrap(node.left, 2)} * ${wrap(node.right, 2)}`;
    case 'div':
      return `${wrap(node.left, 3)} / ${wrap(node.right, 3)}`;
    case 'pow':
      return `${wrap(node.base, 5)}^${wrap(node.exp, 5)}`;
    case 'fn':
      return `${node.name}(${nodeToDsl(node.arg)})`;
  }
}

function evalSymNode(node: SymNode, vars: Record<string, number>): number {
  switch (node.kind) {
    case 'num':
      return node.value;
    case 'var': {
      if (node.name === 'pi') return Math.PI;
      if (node.name === 'e') return Math.E;
      if (node.name === 'tau') return Math.PI * 2;
      return vars[node.name] ?? NaN;
    }
    case 'neg':
      return -evalSymNode(node.arg, vars);
    case 'add':
      return evalSymNode(node.left, vars) + evalSymNode(node.right, vars);
    case 'sub':
      return evalSymNode(node.left, vars) - evalSymNode(node.right, vars);
    case 'mul':
      return evalSymNode(node.left, vars) * evalSymNode(node.right, vars);
    case 'div': {
      const r = evalSymNode(node.right, vars);
      return r === 0 ? NaN : evalSymNode(node.left, vars) / r;
    }
    case 'pow':
      return Math.pow(
        evalSymNode(node.base, vars),
        evalSymNode(node.exp, vars),
      );
    case 'fn': {
      const a = evalSymNode(node.arg, vars);
      switch (node.name) {
        case 'sin':
          return Math.sin(a);
        case 'cos':
          return Math.cos(a);
        case 'tan':
          return Math.tan(a);
        case 'exp':
          return Math.exp(a);
        case 'ln':
        case 'log':
          return Math.log(a);
        case 'sqrt':
          return Math.sqrt(a);
        case 'sinh':
          return Math.sinh(a);
        case 'cosh':
          return Math.cosh(a);
        case 'tanh':
          return Math.tanh(a);
        case 'asin':
          return Math.asin(a);
        case 'acos':
          return Math.acos(a);
        case 'atan':
          return Math.atan(a);
        case 'abs':
          return Math.abs(a);
        default:
          return NaN;
      }
    }
  }
}

export interface SymbolicDerivativeResult {
  ok: boolean;
  latex: string;
  dsl: string;
}

export interface SymbolicDerivativeChainItem {
  order: number;
  latex: string;
  dsl: string;
  evaluate: (vars: Record<string, number>) => number;
}

/**
 * Computes exact AST symbolic derivatives from order 0 up to maxOrder (0..10),
 * avoiding finite-difference floating-point cancellation at high orders.
 */
export function symbolicDifferentiateNth(
  expression: string,
  variable = 'x',
  maxOrder = 7,
): { ok: boolean; chain: SymbolicDerivativeChainItem[] } {
  try {
    const capped = Math.max(0, Math.min(10, Math.round(maxOrder)));
    let cur = simplify(parseSymExpr(expression));
    const chain: SymbolicDerivativeChainItem[] = [
      {
        order: 0,
        latex: nodeToLatex(cur),
        dsl: nodeToDsl(cur),
        evaluate: ((n) => (vars: Record<string, number>) => {
          const v = evalSymNode(n, vars);
          return Number.isFinite(v) ? v : NaN;
        })(cur),
      },
    ];
    for (let k = 1; k <= capped; k += 1) {
      cur = simplify(diffNode(cur, variable));
      const snap = cur;
      chain.push({
        order: k,
        latex: nodeToLatex(snap),
        dsl: nodeToDsl(snap),
        evaluate: (vars: Record<string, number>) => {
          const v = evalSymNode(snap, vars);
          return Number.isFinite(v) ? v : NaN;
        },
      });
    }
    return { ok: true, chain };
  } catch {
    return { ok: false, chain: [] };
  }
}

export function symbolicDifferentiate(
  expression: string,
  variable = 'x',
  order: 1 | 2 = 1,
): SymbolicDerivativeResult {
  try {
    const ast = parseSymExpr(expression);
    let derived = simplify(diffNode(ast, variable));
    if (order === 2) {
      derived = simplify(diffNode(derived, variable));
    }
    return {
      ok: true,
      latex: nodeToLatex(derived),
      dsl: nodeToDsl(derived),
    };
  } catch {
    return {
      ok: false,
      latex: '',
      dsl: '',
    };
  }
}
