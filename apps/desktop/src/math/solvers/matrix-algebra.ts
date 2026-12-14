/* ==========================================================================
   Arbitrary-Dimension Matrix Algebra Engine (Desmos Matrix Calculator Core)
   - Supports named matrices A..H of size 1×1 through 6×6
   - Cell expressions evaluated via the Math Bytecode VM (sqrt, fractions, pi, etc.)
   - Operations: +, -, *, scalar *, /, unary -, A^n (incl. A^0, A^-1), A^T,
     rref(M), det(M), trace(M), inv(M), transpose(M)
   ========================================================================== */

import { compileMathExpression } from './math-solvers';

export const MATRIX_NAMES = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'] as const;
export type MatrixName = (typeof MATRIX_NAMES)[number];

export const MAX_MATRIX_DIM = 6;
export const MIN_MATRIX_DIM = 1;

export type NumericMatrix = number[][];

export interface ParsedNamedMatrixDef {
  name: MatrixName;
  cells: string[][];
}

export type MatrixEvalValue =
  { kind: 'matrix'; value: NumericMatrix } | { kind: 'scalar'; value: number };

const MATRIX_NAME_SET = new Set<string>(MATRIX_NAMES);

function cleanZero(v: number): number {
  if (!Number.isFinite(v)) return v;
  if (Math.abs(v) < 1e-10) return 0;
  const nearestInt = Math.round(v);
  if (Math.abs(v - nearestInt) < 1e-10) return nearestInt;
  return v;
}

export function formatMatrixNumber(v: number, digits = 4): string {
  if (!Number.isFinite(v)) return 'NaN';
  const cleaned = cleanZero(v);
  if (Number.isInteger(cleaned)) return String(cleaned);
  return Number(cleaned.toFixed(digits)).toString();
}

export function matrixToLatex(mat: NumericMatrix, digits = 4): string {
  const rowsTex = mat
    .map((row) => row.map((v) => formatMatrixNumber(v, digits)).join(' & '))
    .join(' \\\\ ');
  return `\\begin{bmatrix} ${rowsTex} \\end{bmatrix}`;
}

export function splitTopLevelByComma(inner: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < inner.length; i += 1) {
    const ch = inner[i];
    if (ch === '(' || ch === '[' || ch === '{') depth += 1;
    else if (ch === ')' || ch === ']' || ch === '}') depth -= 1;
    else if (ch === ',' && depth === 0) {
      out.push(inner.slice(start, i).trim());
      start = i + 1;
    }
  }
  out.push(inner.slice(start).trim());
  return out;
}

/**
 * Parses a Desmos-style named matrix definition: `A = [[1, 2], [3, 4]]`.
 * Preserves raw cell text (including empty cells during live editing).
 */
export function parseNamedMatrixDef(raw: string): ParsedNamedMatrixDef | null {
  const trimmed = raw.trim();
  const match = trimmed.match(/^([A-H])\s*=\s*\[([\s\S]*)\]$/);
  if (!match) return null;
  const name = match[1] as MatrixName;
  const body = match[2]!.trim();
  if (!body.startsWith('[')) return null;

  const rowChunks = splitTopLevelByComma(body);
  const cells: string[][] = [];
  for (const chunk of rowChunks) {
    const c = chunk.trim();
    if (!c.startsWith('[') || !c.endsWith(']')) return null;
    const rowInner = c.slice(1, -1);
    const items = splitTopLevelByComma(rowInner);
    if (items.length === 0) return null;
    cells.push(items);
  }
  if (cells.length === 0) return null;
  const cols = cells[0]!.length;
  if (cols === 0) return null;
  const normalized = cells.map((row) => {
    const next = row.slice(0, cols);
    while (next.length < cols) next.push('0');
    return next;
  });
  return { name, cells: normalized };
}

export function serializeNamedMatrixDef(
  name: MatrixName,
  cells: readonly (readonly string[])[],
): string {
  const rowsStr = cells.map((row) => `[${row.join(', ')}]`).join(', ');
  return `${name} = [${rowsStr}]`;
}

export function resizeMatrixCells(
  cells: readonly (readonly string[])[],
  nextRows: number,
  nextCols: number,
): string[][] {
  const rCount = Math.max(MIN_MATRIX_DIM, Math.min(MAX_MATRIX_DIM, nextRows));
  const cCount = Math.max(MIN_MATRIX_DIM, Math.min(MAX_MATRIX_DIM, nextCols));
  const out: string[][] = [];
  for (let r = 0; r < rCount; r += 1) {
    const row: string[] = [];
    for (let c = 0; c < cCount; c += 1) {
      row.push(cells[r]?.[c] ?? '0');
    }
    out.push(row);
  }
  return out;
}

export function pickNextAvailableMatrixName(
  usedNames: ReadonlySet<string>,
): MatrixName {
  for (const candidate of MATRIX_NAMES) {
    if (!usedNames.has(candidate)) return candidate;
  }
  return 'A';
}

export function evaluateMatrixCells(
  cells: readonly (readonly string[])[],
  params: Record<string, number> = {},
): NumericMatrix {
  const paramNames = Object.keys(params);
  return cells.map((row) =>
    row.map((cellRaw) => {
      const cleaned = cellRaw.trim();
      if (!cleaned) return 0;
      const num = Number(cleaned);
      if (Number.isFinite(num)) return cleanZero(num);
      const fn = compileMathExpression(cleaned, paramNames);
      const val = fn(params);
      if (!Number.isFinite(val)) {
        throw new Error(`矩阵元素 "${cleaned}" 无效`);
      }
      return cleanZero(val);
    }),
  );
}

/* ==========================================================================
   Core Linear Algebra Operations (arbitrary m×n and square n×n)
   ========================================================================== */

export function matRows(m: NumericMatrix): number {
  return m.length;
}

export function matCols(m: NumericMatrix): number {
  return m[0]?.length ?? 0;
}

export function matIdentity(n: number): NumericMatrix {
  return Array.from({ length: n }, (_, r) =>
    Array.from({ length: n }, (_, c) => (r === c ? 1 : 0)),
  );
}

export function matTranspose(m: NumericMatrix): NumericMatrix {
  const rows = matRows(m);
  const cols = matCols(m);
  return Array.from({ length: cols }, (_, c) =>
    Array.from({ length: rows }, (_, r) => cleanZero(m[r]![c]!)),
  );
}

export function matScale(m: NumericMatrix, k: number): NumericMatrix {
  return m.map((row) => row.map((v) => cleanZero(v * k)));
}

export function matAdd(
  a: NumericMatrix,
  b: NumericMatrix,
  sign: 1 | -1 = 1,
): NumericMatrix {
  const ra = matRows(a);
  const ca = matCols(a);
  const rb = matRows(b);
  const cb = matCols(b);
  if (ra !== rb || ca !== cb) {
    throw new Error(
      `矩阵维度不匹配：(${ra}×${ca}) 与 (${rb}×${cb}) 无法相加减`,
    );
  }
  return a.map((row, r) => row.map((v, c) => cleanZero(v + sign * b[r]![c]!)));
}

export function matMul(a: NumericMatrix, b: NumericMatrix): NumericMatrix {
  const ra = matRows(a);
  const ca = matCols(a);
  const rb = matRows(b);
  const cb = matCols(b);
  if (ca !== rb) {
    throw new Error(
      `矩阵乘法维度不匹配：(${ra}×${ca}) × (${rb}×${cb}) 要求左列等于右行`,
    );
  }
  const out: NumericMatrix = Array.from({ length: ra }, () =>
    new Array<number>(cb).fill(0),
  );
  for (let r = 0; r < ra; r += 1) {
    for (let c = 0; c < cb; c += 1) {
      let sum = 0;
      for (let k = 0; k < ca; k += 1) {
        sum += a[r]![k]! * b[k]![c]!;
      }
      out[r]![c] = cleanZero(sum);
    }
  }
  return out;
}

export function matTrace(m: NumericMatrix): number {
  const r = matRows(m);
  const c = matCols(m);
  if (r !== c) {
    throw new Error(`trace 仅适用于方阵，当前为 ${r}×${c}`);
  }
  let sum = 0;
  for (let i = 0; i < r; i += 1) sum += m[i]![i]!;
  return cleanZero(sum);
}

export function matDet(m: NumericMatrix): number {
  const n = matRows(m);
  const c = matCols(m);
  if (n !== c) {
    throw new Error(`det 仅适用于方阵，当前为 ${n}×${c}`);
  }
  const a = m.map((row) => [...row]);
  let det = 1;
  for (let col = 0; col < n; col += 1) {
    let pivotRow = col;
    let best = Math.abs(a[col]![col]!);
    for (let r = col + 1; r < n; r += 1) {
      const cand = Math.abs(a[r]![col]!);
      if (cand > best) {
        best = cand;
        pivotRow = r;
      }
    }
    if (best < 1e-12) return 0;
    if (pivotRow !== col) {
      const tmp = a[col]!;
      a[col] = a[pivotRow]!;
      a[pivotRow] = tmp;
      det = -det;
    }
    const pivot = a[col]![col]!;
    det *= pivot;
    for (let r = col + 1; r < n; r += 1) {
      const factor = a[r]![col]! / pivot;
      for (let k = col; k < n; k += 1) {
        a[r]![k] = a[r]![k]! - factor * a[col]![k]!;
      }
    }
  }
  return cleanZero(det);
}

export function matRref(m: NumericMatrix): {
  rref: NumericMatrix;
  rank: number;
} {
  const rows = matRows(m);
  const cols = matCols(m);
  const a = m.map((row) => [...row]);
  let lead = 0;
  let rank = 0;

  for (let r = 0; r < rows && lead < cols; r += 1) {
    let pivotRow = r;
    let best = Math.abs(a[r]![lead]!);
    for (let i = r + 1; i < rows; i += 1) {
      const cand = Math.abs(a[i]![lead]!);
      if (cand > best) {
        best = cand;
        pivotRow = i;
      }
    }
    while (best < 1e-10) {
      lead += 1;
      if (lead >= cols) break;
      pivotRow = r;
      best = Math.abs(a[r]![lead]!);
      for (let i = r + 1; i < rows; i += 1) {
        const cand = Math.abs(a[i]![lead]!);
        if (cand > best) {
          best = cand;
          pivotRow = i;
        }
      }
    }
    if (lead >= cols) break;

    if (pivotRow !== r) {
      const tmp = a[r]!;
      a[r] = a[pivotRow]!;
      a[pivotRow] = tmp;
    }
    const pivot = a[r]![lead]!;
    for (let c = 0; c < cols; c += 1) {
      a[r]![c] = cleanZero(a[r]![c]! / pivot);
    }
    for (let i = 0; i < rows; i += 1) {
      if (i === r) continue;
      const factor = a[i]![lead]!;
      if (Math.abs(factor) < 1e-12) continue;
      for (let c = 0; c < cols; c += 1) {
        a[i]![c] = cleanZero(a[i]![c]! - factor * a[r]![c]!);
      }
    }
    rank += 1;
    lead += 1;
  }

  return {
    rref: a.map((row) => row.map((v) => cleanZero(v))),
    rank,
  };
}

export function matInverse(m: NumericMatrix): NumericMatrix {
  const n = matRows(m);
  const c = matCols(m);
  if (n !== c) {
    throw new Error(`逆矩阵仅适用于方阵，当前为 ${n}×${c}`);
  }
  const aug: number[][] = m.map((row, r) => [
    ...row,
    ...Array.from({ length: n }, (_, j) => (r === j ? 1 : 0)),
  ]);

  for (let col = 0; col < n; col += 1) {
    let pivotRow = col;
    let best = Math.abs(aug[col]![col]!);
    for (let r = col + 1; r < n; r += 1) {
      const cand = Math.abs(aug[r]![col]!);
      if (cand > best) {
        best = cand;
        pivotRow = r;
      }
    }
    if (best < 1e-11) {
      throw new Error('矩阵奇异（det = 0），不存在逆矩阵');
    }
    if (pivotRow !== col) {
      const tmp = aug[col]!;
      aug[col] = aug[pivotRow]!;
      aug[pivotRow] = tmp;
    }
    const pivot = aug[col]![col]!;
    for (let k = 0; k < 2 * n; k += 1) {
      aug[col]![k] = aug[col]![k]! / pivot;
    }
    for (let r = 0; r < n; r += 1) {
      if (r === col) continue;
      const factor = aug[r]![col]!;
      if (Math.abs(factor) < 1e-12) continue;
      for (let k = 0; k < 2 * n; k += 1) {
        aug[r]![k] = aug[r]![k]! - factor * aug[col]![k]!;
      }
    }
  }

  return aug.map((row) => row.slice(n).map((v) => cleanZero(v)));
}

export function matPow(m: NumericMatrix, exp: number): NumericMatrix {
  const n = matRows(m);
  const c = matCols(m);
  if (n !== c) {
    throw new Error(`矩阵幂运算仅适用于方阵，当前为 ${n}×${c}`);
  }
  if (!Number.isFinite(exp) || Math.abs(exp - Math.round(exp)) > 1e-9) {
    throw new Error('矩阵幂指数需为整数（或使用 ^T 转置）');
  }
  const intExp = Math.round(exp);
  if (Math.abs(intExp) > 64) {
    throw new Error('矩阵幂指数绝对值请控制在 64 以内');
  }
  if (intExp === 0) return matIdentity(n);

  let base = intExp < 0 ? matInverse(m) : m;
  let power = Math.abs(intExp);
  let acc = matIdentity(n);
  while (power > 0) {
    if (power % 2 === 1) acc = matMul(acc, base);
    power = Math.floor(power / 2);
    if (power > 0) base = matMul(base, base);
  }
  return acc;
}

/* ==========================================================================
   Matrix Expression Parser & Evaluator (e.g. A * B, A^-1, A^T + 2B, rref(A), det(A))
   ========================================================================== */

type MatTok =
  | { type: 'num'; value: number }
  | { type: 'id'; value: string }
  | { type: 'op'; value: '+' | '-' | '*' | '/' | '^' }
  | { type: 'lparen' }
  | { type: 'rparen' };

const MATRIX_FUNCS = new Set([
  'rref',
  'det',
  'trace',
  'tr',
  'inv',
  'transpose',
  'sqrt',
  'abs',
]);

/**
 * Returns true if an expression references any defined matrix A..H or uses
 * matrix-specific operators/functions (`rref`, `det`, `trace`, `^T`).
 */
export function isMatrixAlgebraExpression(
  raw: string,
  definedMatrices: Readonly<Record<string, NumericMatrix>>,
): boolean {
  const s = raw.trim();
  if (!s) return false;
  if (parseNamedMatrixDef(s)) return false;
  if (/\b(?:rref|det|trace|inv|transpose)\s*\(/i.test(s)) return true;
  if (/\^\s*T\b/.test(s)) return true;

  const definedNames = Object.keys(definedMatrices);
  if (definedNames.length === 0) return false;
  // Detect uppercase single-letter matrix references A..H not part of longer words
  const tokens = s.match(/\b[A-H]\b/g);
  if (tokens && tokens.some((tok) => tok in definedMatrices)) return true;
  // Also support implicit juxtaposition like AB or 2A
  for (let i = 0; i < s.length; i += 1) {
    const ch = s[i]!;
    if (!MATRIX_NAME_SET.has(ch) || !(ch in definedMatrices)) continue;
    const prev = i > 0 ? s[i - 1]! : '';
    const next = i + 1 < s.length ? s[i + 1]! : '';
    const prevOk = !prev || !/[a-z_]/.test(prev);
    const nextOk = !next || !/[a-z0-9_]/.test(next);
    if (prevOk && nextOk) return true;
  }
  return false;
}

function tokenizeMatrixExpr(
  input: string,
  definedMatrices: Readonly<Record<string, NumericMatrix>>,
): MatTok[] {
  const normalized = input
    .replace(/\*\*/g, '^')
    .replace(/×/g, '*')
    .replace(/÷/g, '/')
    .replace(/−/g, '-')
    .replace(/π/g, 'pi');

  const raw: MatTok[] = [];
  let i = 0;
  while (i < normalized.length) {
    const ch = normalized[i]!;
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }
    if (/[0-9.]/.test(ch)) {
      let end = i;
      while (end < normalized.length && /[0-9.]/.test(normalized[end]!)) {
        end += 1;
      }
      const num = Number(normalized.slice(i, end));
      if (!Number.isFinite(num)) {
        throw new Error(`无效数字：${normalized.slice(i, end)}`);
      }
      raw.push({ type: 'num', value: num });
      i = end;
      continue;
    }
    if (/[A-Za-z_]/.test(ch)) {
      let end = i;
      while (end < normalized.length && /[A-Za-z0-9_]/.test(normalized[end]!)) {
        end += 1;
      }
      const word = normalized.slice(i, end);
      // Split juxtaposed uppercase matrix names like `AB` or `ABC` into `A`, `B`, `C`
      if (
        word.length > 1 &&
        /^[A-H]+$/.test(word) &&
        Array.from(word).every((c) => c in definedMatrices)
      ) {
        for (const c of word) {
          raw.push({ type: 'id', value: c });
        }
      } else {
        raw.push({ type: 'id', value: word });
      }
      i = end;
      continue;
    }
    if (ch === '+' || ch === '-' || ch === '*' || ch === '/' || ch === '^') {
      raw.push({ type: 'op', value: ch });
      i += 1;
      continue;
    }
    if (ch === '(') {
      raw.push({ type: 'lparen' });
      i += 1;
      continue;
    }
    if (ch === ')') {
      raw.push({ type: 'rparen' });
      i += 1;
      continue;
    }
    throw new Error(`矩阵表达式不支持字符：${ch}`);
  }

  // Insert implicit `*` (e.g. `2A`, `AB`, `A(B+C)`, `(A)(B)`)
  const out: MatTok[] = [];
  for (let idx = 0; idx < raw.length; idx += 1) {
    const cur = raw[idx]!;
    const prev = out[out.length - 1];
    if (prev) {
      const prevIsFunc =
        prev.type === 'id' && MATRIX_FUNCS.has(prev.value.toLowerCase());
      const prevIsValue =
        prev.type === 'num' ||
        prev.type === 'rparen' ||
        (prev.type === 'id' && !prevIsFunc);
      const curStartsFactor =
        cur.type === 'id' || cur.type === 'lparen' || cur.type === 'num';
      if (prevIsValue && curStartsFactor) {
        out.push({ type: 'op', value: '*' });
      }
    }
    out.push(cur);
  }
  return out;
}

export function evaluateMatrixExpression(
  expression: string,
  definedMatrices: Readonly<Record<string, NumericMatrix>>,
  params: Record<string, number> = {},
): MatrixEvalValue {
  const tokens = tokenizeMatrixExpr(expression, definedMatrices);
  if (tokens.length === 0) throw new Error('矩阵表达式不能为空');
  let pos = 0;

  const peek = () => tokens[pos];
  const consume = () => tokens[pos++];

  const parseAddSub = (): MatrixEvalValue => {
    let left = parseMulDiv();
    while (
      peek()?.type === 'op' &&
      ((peek() as { type: 'op'; value: string }).value === '+' ||
        (peek() as { type: 'op'; value: string }).value === '-')
    ) {
      const op = (consume() as { type: 'op'; value: '+' | '-' }).value;
      const right = parseMulDiv();
      if (left.kind === 'scalar' && right.kind === 'scalar') {
        left = {
          kind: 'scalar',
          value: cleanZero(
            op === '+' ? left.value + right.value : left.value - right.value,
          ),
        };
      } else if (left.kind === 'matrix' && right.kind === 'matrix') {
        left = {
          kind: 'matrix',
          value: matAdd(left.value, right.value, op === '+' ? 1 : -1),
        };
      } else {
        throw new Error('标量与矩阵不能直接相加减');
      }
    }
    return left;
  };

  const parseMulDiv = (): MatrixEvalValue => {
    let left = parseUnary();
    while (
      peek()?.type === 'op' &&
      ((peek() as { type: 'op'; value: string }).value === '*' ||
        (peek() as { type: 'op'; value: string }).value === '/')
    ) {
      const op = (consume() as { type: 'op'; value: '*' | '/' }).value;
      const right = parseUnary();
      if (op === '*') {
        if (left.kind === 'scalar' && right.kind === 'scalar') {
          left = { kind: 'scalar', value: cleanZero(left.value * right.value) };
        } else if (left.kind === 'scalar' && right.kind === 'matrix') {
          left = { kind: 'matrix', value: matScale(right.value, left.value) };
        } else if (left.kind === 'matrix' && right.kind === 'scalar') {
          left = { kind: 'matrix', value: matScale(left.value, right.value) };
        } else {
          left = {
            kind: 'matrix',
            value: matMul(
              (left as { kind: 'matrix'; value: NumericMatrix }).value,
              (right as { kind: 'matrix'; value: NumericMatrix }).value,
            ),
          };
        }
      } else {
        if (left.kind === 'scalar' && right.kind === 'scalar') {
          if (Math.abs(right.value) < 1e-12) throw new Error('除数不能为 0');
          left = { kind: 'scalar', value: cleanZero(left.value / right.value) };
        } else if (left.kind === 'matrix' && right.kind === 'scalar') {
          if (Math.abs(right.value) < 1e-12) throw new Error('除数不能为 0');
          left = {
            kind: 'matrix',
            value: matScale(left.value, 1 / right.value),
          };
        } else {
          throw new Error('请使用 A * B^(-1) 表示矩阵右除');
        }
      }
    }
    return left;
  };

  const parseUnary = (): MatrixEvalValue => {
    const tok = peek();
    if (tok?.type === 'op' && (tok.value === '+' || tok.value === '-')) {
      consume();
      const inner = parseUnary();
      if (tok.value === '+') return inner;
      return inner.kind === 'scalar'
        ? { kind: 'scalar', value: cleanZero(-inner.value) }
        : { kind: 'matrix', value: matScale(inner.value, -1) };
    }
    return parsePower();
  };

  const parsePower = (): MatrixEvalValue => {
    let base = parsePrimary();
    while (
      peek()?.type === 'op' &&
      (peek() as { type: 'op'; value: string }).value === '^'
    ) {
      consume();
      const nextTok = peek();
      if (
        nextTok?.type === 'id' &&
        (nextTok.value === 'T' || nextTok.value === 't')
      ) {
        consume();
        if (base.kind !== 'matrix') {
          throw new Error('^T 转置仅适用于矩阵');
        }
        base = { kind: 'matrix', value: matTranspose(base.value) };
        continue;
      }
      const exp = parseUnary();
      if (exp.kind !== 'scalar') {
        throw new Error('指数必须为标量');
      }
      if (base.kind === 'scalar') {
        base = {
          kind: 'scalar',
          value: cleanZero(Math.pow(base.value, exp.value)),
        };
      } else {
        base = { kind: 'matrix', value: matPow(base.value, exp.value) };
      }
    }
    return base;
  };

  const parsePrimary = (): MatrixEvalValue => {
    const tok = peek();
    if (!tok) throw new Error('矩阵表达式意外结束');
    if (tok.type === 'num') {
      consume();
      return { kind: 'scalar', value: tok.value };
    }
    if (tok.type === 'lparen') {
      consume();
      const inner = parseAddSub();
      if (peek()?.type !== 'rparen') throw new Error('缺少右括号 ")"');
      consume();
      return inner;
    }
    if (tok.type === 'id') {
      consume();
      const rawName = tok.value;
      const low = rawName.toLowerCase();

      if (peek()?.type === 'lparen') {
        consume();
        const arg = parseAddSub();
        if (peek()?.type !== 'rparen') {
          throw new Error(`函数 ${rawName} 缺少右括号 ")"`);
        }
        consume();
        if (low === 'rref') {
          if (arg.kind !== 'matrix') throw new Error('rref 仅适用于矩阵');
          return { kind: 'matrix', value: matRref(arg.value).rref };
        }
        if (low === 'det') {
          if (arg.kind !== 'matrix') throw new Error('det 仅适用于方阵');
          return { kind: 'scalar', value: matDet(arg.value) };
        }
        if (low === 'trace' || low === 'tr') {
          if (arg.kind !== 'matrix') throw new Error('trace 仅适用于方阵');
          return { kind: 'scalar', value: matTrace(arg.value) };
        }
        if (low === 'inv') {
          if (arg.kind !== 'matrix') throw new Error('inv 仅适用于方阵');
          return { kind: 'matrix', value: matInverse(arg.value) };
        }
        if (low === 'transpose') {
          if (arg.kind !== 'matrix') throw new Error('transpose 仅适用于矩阵');
          return { kind: 'matrix', value: matTranspose(arg.value) };
        }
        if (low === 'sqrt') {
          if (arg.kind !== 'scalar') throw new Error('sqrt 仅适用于标量');
          return { kind: 'scalar', value: cleanZero(Math.sqrt(arg.value)) };
        }
        if (low === 'abs') {
          if (arg.kind !== 'scalar') throw new Error('abs 仅适用于标量');
          return { kind: 'scalar', value: cleanZero(Math.abs(arg.value)) };
        }
        throw new Error(`未知矩阵函数：${rawName}()`);
      }

      if (rawName in definedMatrices) {
        return { kind: 'matrix', value: definedMatrices[rawName]! };
      }
      if (MATRIX_NAME_SET.has(rawName)) {
        throw new Error(`矩阵 ${rawName} 尚未定义，请先点击「新矩阵」创建`);
      }
      if (low === 'pi') return { kind: 'scalar', value: Math.PI };
      if (low === 'e') return { kind: 'scalar', value: Math.E };
      if (low in params) return { kind: 'scalar', value: params[low]! };
      throw new Error(`未知矩阵或变量：${rawName}`);
    }
    throw new Error('矩阵表达式语法错误');
  };

  const result = parseAddSub();
  if (pos < tokens.length) {
    throw new Error('矩阵表达式尾部存在多余符号');
  }
  return result;
}
