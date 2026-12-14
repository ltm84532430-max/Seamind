/* ==========================================================================
   JavaScript In-Browser Step-Through Tracer (Zero External Dependencies)
   - Tokenizes & instruments ES6+ JavaScript at statement & function boundaries
   - Preserves real JS execution semantics (Array, Object, Map, Set, Classes,
     Closures, Recursion, Destructuring, Exceptions) + WeakMap heap aliasing!
   - Built-in ListNode, TreeNode, buildList, buildTree, console.log & prompt().
   ========================================================================== */

import { buildCallTreeFromSteps } from '../domain/navigation';
import {
  formatTraceValueForLang,
  type HeapDictEntry,
  type HeapFieldEntry,
  type HeapObject,
  type StackFrame,
  type StepThroughTrace,
  type TraceRuntimeError,
  type TraceStep,
  type TraceValue,
} from '../domain/types';

export const JS_DEFAULT_MAX_STEPS = 3000;

interface JsToken {
  kind: 'ident' | 'str' | 'num' | 'punct' | 'comment';
  value: string;
  start: number;
  end: number;
  line: number;
}

class StepLimitExceededError extends Error {
  constructor() {
    super('Step limit exceeded');
    this.name = 'StepLimitExceededError';
  }
}

function tokenizeJs(src: string): JsToken[] {
  const tokens: JsToken[] = [];
  let i = 0;
  let line = 1;
  const n = src.length;

  while (i < n) {
    const ch = src[i];
    if (ch === '\n') {
      line += 1;
      i += 1;
      continue;
    }
    if (ch === ' ' || ch === '\t' || ch === '\r') {
      i += 1;
      continue;
    }

    // Line comment
    if (ch === '/' && src[i + 1] === '/') {
      const start = i;
      const startLine = line;
      while (i < n && src[i] !== '\n') i += 1;
      tokens.push({
        kind: 'comment',
        value: src.slice(start, i),
        start,
        end: i,
        line: startLine,
      });
      continue;
    }

    // Block comment
    if (ch === '/' && src[i + 1] === '*') {
      const start = i;
      const startLine = line;
      i += 2;
      while (i < n && !(src[i] === '*' && src[i + 1] === '/')) {
        if (src[i] === '\n') line += 1;
        i += 1;
      }
      i = Math.min(n, i + 2);
      tokens.push({
        kind: 'comment',
        value: src.slice(start, i),
        start,
        end: i,
        line: startLine,
      });
      continue;
    }

    // String or template literal
    if (ch === '"' || ch === "'" || ch === '`') {
      const quote = ch;
      const start = i;
      const startLine = line;
      i += 1;
      while (i < n) {
        if (src[i] === '\\') {
          i += 2;
          continue;
        }
        if (src[i] === '\n') line += 1;
        if (src[i] === quote) {
          i += 1;
          break;
        }
        i += 1;
      }
      tokens.push({
        kind: 'str',
        value: src.slice(start, i),
        start,
        end: i,
        line: startLine,
      });
      continue;
    }

    // Number
    if (/[0-9]/.test(ch)) {
      const start = i;
      while (i < n && /[0-9.eE_xXa-fA-F]/.test(src[i])) i += 1;
      tokens.push({
        kind: 'num',
        value: src.slice(start, i),
        start,
        end: i,
        line,
      });
      continue;
    }

    // Identifier
    if (/[a-zA-Z_$]/.test(ch)) {
      const start = i;
      while (i < n && /[a-zA-Z0-9_$]/.test(src[i])) i += 1;
      tokens.push({
        kind: 'ident',
        value: src.slice(start, i),
        start,
        end: i,
        line,
      });
      continue;
    }

    // Punctuation (multi-char operators first)
    const two = src.slice(i, i + 2);
    const three = src.slice(i, i + 3);
    if (three === '===' || three === '!==' || three === '...') {
      tokens.push({ kind: 'punct', value: three, start: i, end: i + 3, line });
      i += 3;
      continue;
    }
    if (
      two === '=>' ||
      two === '==' ||
      two === '!=' ||
      two === '<=' ||
      two === '>=' ||
      two === '&&' ||
      two === '||' ||
      two === '??' ||
      two === '++' ||
      two === '--' ||
      two === '+=' ||
      two === '-=' ||
      two === '*=' ||
      two === '/='
    ) {
      tokens.push({ kind: 'punct', value: two, start: i, end: i + 2, line });
      i += 2;
      continue;
    }

    tokens.push({ kind: 'punct', value: ch, start: i, end: i + 1, line });
    i += 1;
  }

  return tokens.filter((t) => t.kind !== 'comment');
}

function findMatchingDelim(
  tokens: readonly JsToken[],
  openIdx: number,
  openChar: string,
  closeChar: string,
): number {
  let depth = 0;
  for (let i = openIdx; i < tokens.length; i += 1) {
    if (tokens[i].value === openChar) depth += 1;
    else if (tokens[i].value === closeChar) {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return tokens.length - 1;
}

function extractBindingNames(
  tokens: readonly JsToken[],
  fromIdx: number,
  toIdx: number,
): string[] {
  const names: string[] = [];
  let i = fromIdx;
  while (i <= toIdx) {
    const t = tokens[i];
    if (
      t.kind === 'ident' &&
      t.value !== 'true' &&
      t.value !== 'false' &&
      t.value !== 'null'
    ) {
      // Skip default value expressions after '='
      names.push(t.value);
      i += 1;
      if (i <= toIdx && tokens[i].value === '=') {
        let pDepth = 0;
        let bDepth = 0;
        let cDepth = 0;
        i += 1;
        while (i <= toIdx) {
          const v = tokens[i].value;
          if (v === '(') pDepth += 1;
          else if (v === ')') pDepth -= 1;
          else if (v === '[') bDepth += 1;
          else if (v === ']') bDepth -= 1;
          else if (v === '{') cDepth += 1;
          else if (v === '}') cDepth -= 1;
          else if (v === ',' && pDepth === 0 && bDepth === 0 && cDepth === 0)
            break;
          i += 1;
        }
      }
      continue;
    }
    i += 1;
  }
  return names;
}

function collectScopeVariables(
  tokens: readonly JsToken[],
  fromIdx: number,
  toIdx: number,
): string[] {
  const vars = new Set<string>();
  let i = fromIdx;
  while (i <= toIdx) {
    const t = tokens[i];
    // Do not descend into nested function/class bodies
    if (t.kind === 'ident' && t.value === 'function') {
      if (i + 1 <= toIdx && tokens[i + 1].kind === 'ident') {
        vars.add(tokens[i + 1].value);
      }
      const pOpen = tokens.findIndex(
        (tok, idx) => idx > i && idx <= toIdx && tok.value === '(',
      );
      if (pOpen >= 0) {
        const pClose = findMatchingDelim(tokens, pOpen, '(', ')');
        if (pClose + 1 <= toIdx && tokens[pClose + 1].value === '{') {
          i = findMatchingDelim(tokens, pClose + 1, '{', '}') + 1;
          continue;
        }
      }
    }
    if (t.kind === 'ident' && t.value === 'class') {
      if (i + 1 <= toIdx && tokens[i + 1].kind === 'ident') {
        vars.add(tokens[i + 1].value);
      }
      const bOpen = tokens.findIndex(
        (tok, idx) => idx > i && idx <= toIdx && tok.value === '{',
      );
      if (bOpen >= 0) {
        i = findMatchingDelim(tokens, bOpen, '{', '}') + 1;
        continue;
      }
    }
    if (
      t.kind === 'ident' &&
      (t.value === 'let' || t.value === 'const' || t.value === 'var')
    ) {
      let j = i + 1;
      while (j <= toIdx) {
        const cur = tokens[j];
        if (cur.value === ';' || cur.value === 'in' || cur.value === 'of')
          break;
        if (cur.kind === 'ident') {
          vars.add(cur.value);
          j += 1;
          if (j <= toIdx && tokens[j].value === '=') {
            let p = 0;
            let b = 0;
            let c = 0;
            j += 1;
            while (j <= toIdx) {
              const v = tokens[j].value;
              if (v === '(') p += 1;
              else if (v === ')') p -= 1;
              else if (v === '[') b += 1;
              else if (v === ']') b -= 1;
              else if (v === '{') c += 1;
              else if (v === '}') c -= 1;
              else if (
                (v === ',' || v === ';') &&
                p === 0 &&
                b === 0 &&
                c === 0
              )
                break;
              j += 1;
            }
          }
          if (j <= toIdx && tokens[j].value === ',') {
            j += 1;
            continue;
          }
          break;
        }
        if (cur.value === '[' || cur.value === '{') {
          const closeChar = cur.value === '[' ? ']' : '}';
          const closeIdx = findMatchingDelim(tokens, j, cur.value, closeChar);
          for (const bn of extractBindingNames(tokens, j + 1, closeIdx - 1)) {
            vars.add(bn);
          }
          j = closeIdx + 1;
          break;
        }
        j += 1;
      }
      i = j;
      continue;
    }
    i += 1;
  }
  return Array.from(vars);
}

function buildCaptureClosure(varNames: readonly string[]): string {
  if (varNames.length === 0) return '() => ({})';
  const entries = varNames
    .map((v) => `try { __o[${JSON.stringify(v)}] = ${v}; } catch {}`)
    .join(' ');
  return `() => { const __o = {}; ${entries} return __o; }`;
}

/**
 * Instruments JavaScript source code with `__st.step`, `__st.enter`, `__st.leave`,
 * and `__st.ret` hooks while preserving exact 1-based source line numbers.
 */
export function instrumentJavaScript(source: string): string {
  const tokens = tokenizeJs(source);
  if (tokens.length === 0) return '';

  function instrumentBlock(
    fromIdx: number,
    toIdx: number,
    scopeVars: readonly string[],
  ): string {
    const out: string[] = [];
    const cap = buildCaptureClosure(scopeVars);
    let i = fromIdx;

    while (i <= toIdx) {
      const t = tokens[i];

      // Class declaration: instrument each method body inside
      if (t.kind === 'ident' && t.value === 'class') {
        const className =
          i + 1 <= toIdx && tokens[i + 1].kind === 'ident'
            ? tokens[i + 1].value
            : 'Class';
        const braceOpen = tokens.findIndex(
          (tok, idx) => idx > i && idx <= toIdx && tok.value === '{',
        );
        if (braceOpen < 0) {
          out.push(source.slice(t.start, tokens[toIdx].end));
          break;
        }
        const braceClose = findMatchingDelim(tokens, braceOpen, '{', '}');
        out.push(`__st.step(${t.line}, ${cap});`);
        const header = source.slice(t.start, tokens[braceOpen].end);
        const body = instrumentClassBody(
          braceOpen + 1,
          braceClose - 1,
          className,
        );
        out.push(`${header}\n${body}\n}`);
        i = braceClose + 1;
        continue;
      }

      // Function declaration: instrument body with enter/leave + params
      if (t.kind === 'ident' && t.value === 'function') {
        const fnName =
          i + 1 <= toIdx && tokens[i + 1].kind === 'ident'
            ? tokens[i + 1].value
            : 'anonymous';
        const pOpen = tokens.findIndex(
          (tok, idx) => idx > i && idx <= toIdx && tok.value === '(',
        );
        if (pOpen >= 0) {
          const pClose = findMatchingDelim(tokens, pOpen, '(', ')');
          if (pClose + 1 <= toIdx && tokens[pClose + 1].value === '{') {
            const bOpen = pClose + 1;
            const bClose = findMatchingDelim(tokens, bOpen, '{', '}');
            const params = extractBindingNames(tokens, pOpen + 1, pClose - 1);
            const innerVars = Array.from(
              new Set([
                ...params,
                ...collectScopeVariables(tokens, bOpen + 1, bClose - 1),
              ]),
            );
            const paramCap = buildCaptureClosure(params);
            const innerBody = instrumentBlock(bOpen + 1, bClose - 1, innerVars);
            const fnSig = source.slice(t.start, tokens[bOpen].end);
            out.push(
              `${fnSig}\n__st.enter(${JSON.stringify(fnName)}, ${t.line}, ${paramCap}, ${JSON.stringify(params)});\ntry {\n${innerBody}\n} finally {\n__st.leave(${tokens[bClose].line});\n}\n}`,
            );
            i = bClose + 1;
            continue;
          }
        }
      }

      // Control flow: if / else if / else / while / for
      if (
        t.kind === 'ident' &&
        (t.value === 'if' || t.value === 'while' || t.value === 'for')
      ) {
        const pOpen = i + 1;
        if (pOpen <= toIdx && tokens[pOpen].value === '(') {
          const pClose = findMatchingDelim(tokens, pOpen, '(', ')');
          const loopHeadVars =
            t.value === 'for'
              ? collectScopeVariables(tokens, pOpen + 1, pClose - 1)
              : [];
          const nextVars = Array.from(new Set([...scopeVars, ...loopHeadVars]));
          const nextCap = buildCaptureClosure(nextVars);
          const headText = source.slice(t.start, tokens[pClose].end);

          if (pClose + 1 <= toIdx && tokens[pClose + 1].value === '{') {
            const bOpen = pClose + 1;
            const bClose = findMatchingDelim(tokens, bOpen, '{', '}');
            const innerBody = instrumentBlock(bOpen + 1, bClose - 1, nextVars);
            if (t.value === 'while' || t.value === 'for') {
              out.push(
                `__st.step(${t.line}, ${cap});\n${headText} {\n__st.step(${t.line}, ${nextCap});\n${innerBody}\n}`,
              );
            } else {
              out.push(
                `__st.step(${t.line}, ${cap});\n${headText} {\n${innerBody}\n}`,
              );
            }
            i = bClose + 1;
            continue;
          }
        }
      }

      if (t.kind === 'ident' && t.value === 'else') {
        if (i + 1 <= toIdx && tokens[i + 1].value === 'if') {
          const ifTok = tokens[i + 1];
          const pOpen = i + 2;
          if (pOpen <= toIdx && tokens[pOpen].value === '(') {
            const pClose = findMatchingDelim(tokens, pOpen, '(', ')');
            if (pClose + 1 <= toIdx && tokens[pClose + 1].value === '{') {
              const bOpen = pClose + 1;
              const bClose = findMatchingDelim(tokens, bOpen, '{', '}');
              const headText = source.slice(ifTok.start, tokens[pClose].end);
              const innerBody = instrumentBlock(
                bOpen + 1,
                bClose - 1,
                scopeVars,
              );
              out.push(`else ${headText} {\n${innerBody}\n}`);
              i = bClose + 1;
              continue;
            }
          }
        }
        if (i + 1 <= toIdx && tokens[i + 1].value === '{') {
          const bOpen = i + 1;
          const bClose = findMatchingDelim(tokens, bOpen, '{', '}');
          const innerBody = instrumentBlock(bOpen + 1, bClose - 1, scopeVars);
          out.push(`else {\n${innerBody}\n}`);
          i = bClose + 1;
          continue;
        }
      }

      // Return statement
      if (t.kind === 'ident' && t.value === 'return') {
        const stmtEnd = findStatementEnd(tokens, i, toIdx);
        const exprText =
          stmtEnd > i
            ? source
                .slice(tokens[i + 1].start, tokens[stmtEnd].end)
                .replace(/;\s*$/, '')
                .trim()
            : '';
        if (exprText) {
          out.push(
            `__st.step(${t.line}, ${cap});\nreturn __st.ret(${t.line}, (${exprText}), ${cap});`,
          );
        } else {
          out.push(
            `__st.step(${t.line}, ${cap});\nreturn __st.ret(${t.line}, undefined, ${cap});`,
          );
        }
        i = stmtEnd + 1;
        continue;
      }

      // Regular statement (assignment, var decl, call, break, continue, etc.)
      const stmtEnd = findStatementEnd(tokens, i, toIdx);
      const rawStmt = source.slice(t.start, tokens[stmtEnd].end);
      const safeStmt = rawStmt.trim().endsWith(';') ? rawStmt : `${rawStmt};`;
      out.push(`__st.step(${t.line}, ${cap});\n${safeStmt}`);
      i = stmtEnd + 1;
    }

    return out.join('\n');
  }

  function instrumentClassBody(
    fromIdx: number,
    toIdx: number,
    className: string,
  ): string {
    const out: string[] = [];
    let i = fromIdx;
    while (i <= toIdx) {
      const t = tokens[i];
      if (t.kind === 'ident' && i + 1 <= toIdx && tokens[i + 1].value === '(') {
        const methodName = t.value;
        const pOpen = i + 1;
        const pClose = findMatchingDelim(tokens, pOpen, '(', ')');
        if (pClose + 1 <= toIdx && tokens[pClose + 1].value === '{') {
          const bOpen = pClose + 1;
          const bClose = findMatchingDelim(tokens, bOpen, '{', '}');
          const params = extractBindingNames(tokens, pOpen + 1, pClose - 1);
          const innerVars = Array.from(
            new Set([
              ...params,
              ...collectScopeVariables(tokens, bOpen + 1, bClose - 1),
            ]),
          );
          const paramCap = buildCaptureClosure(params);
          const innerBody = instrumentBlock(bOpen + 1, bClose - 1, innerVars);
          const sig = source.slice(t.start, tokens[bOpen].end);
          const fullName =
            methodName === 'constructor'
              ? `${className}.constructor`
              : `${className}.${methodName}`;
          out.push(
            `${sig}\n__st.enter(${JSON.stringify(fullName)}, ${t.line}, ${paramCap}, ${JSON.stringify(params)});\ntry {\n${innerBody}\n} finally {\n__st.leave(${tokens[bClose].line});\n}\n}`,
          );
          i = bClose + 1;
          continue;
        }
      }
      out.push(t.value);
      i += 1;
    }
    return out.join('\n');
  }

  const topVars = collectScopeVariables(tokens, 0, tokens.length - 1);
  return instrumentBlock(0, tokens.length - 1, topVars);
}

function findStatementEnd(
  tokens: readonly JsToken[],
  startIdx: number,
  maxIdx: number,
): number {
  let p = 0;
  let b = 0;
  let c = 0;
  for (let i = startIdx; i <= maxIdx; i += 1) {
    const v = tokens[i].value;
    if (v === '(') p += 1;
    else if (v === ')') p -= 1;
    else if (v === '[') b += 1;
    else if (v === ']') b -= 1;
    else if (v === '{') c += 1;
    else if (v === '}') c -= 1;
    else if (v === ';' && p === 0 && b === 0 && c === 0) {
      return i;
    }
    // ASI line-break statement boundary when brackets are balanced
    if (
      p === 0 &&
      b === 0 &&
      c === 0 &&
      i < maxIdx &&
      tokens[i + 1].line > tokens[i].line &&
      v !== '=' &&
      v !== '+' &&
      v !== '-' &&
      v !== '*' &&
      v !== '/' &&
      v !== '&&' &&
      v !== '||' &&
      v !== '?' &&
      v !== ':' &&
      v !== ',' &&
      v !== '.' &&
      tokens[i + 1].value !== '.' &&
      tokens[i + 1].value !== '?' &&
      tokens[i + 1].value !== ':' &&
      tokens[i + 1].value !== '&&' &&
      tokens[i + 1].value !== '||'
    ) {
      return i;
    }
  }
  return maxIdx;
}

/**
 * Executes JavaScript code in an isolated runtime harness and records a full
 * StepThroughTrace with Stack frames, WeakMap-aliased Heap objects, Call Tree,
 * stdout deltas, and runtime exceptions.
 */
export function runJavaScriptStepTrace(args: {
  source: string;
  harness?: string;
  stdin?: string;
  maxSteps?: number;
}): StepThroughTrace {
  const startedAt = performance.now();
  const source = args.source ?? '';
  const harness = (args.harness ?? '').trim();
  const userLineCount = source.split('\n').length;
  const combinedSource = harness ? `${source}\n${harness}` : source;
  const maxSteps = Math.max(
    50,
    Math.min(5000, args.maxSteps ?? JS_DEFAULT_MAX_STEPS),
  );
  const stdinLines = (args.stdin ?? '').split(/\r?\n/);
  let stdinIdx = 0;

  // Built-in LeetCode-style helpers (same ergonomics as stepthrough.online)
  class ListNode {
    val: unknown;
    next: ListNode | null;
    constructor(val: unknown = 0, next: ListNode | null = null) {
      this.val = val;
      this.next = next;
    }
  }

  class TreeNode {
    val: unknown;
    left: TreeNode | null;
    right: TreeNode | null;
    constructor(
      val: unknown = 0,
      left: TreeNode | null = null,
      right: TreeNode | null = null,
    ) {
      this.val = val;
      this.left = left;
      this.right = right;
    }
  }

  function buildList(vals: unknown[]): ListNode | null {
    const dummy = new ListNode(0);
    let cur = dummy;
    for (const v of vals) {
      cur.next = new ListNode(v);
      cur = cur.next;
    }
    return dummy.next;
  }

  function buildTree(vals: unknown[]): TreeNode | null {
    if (!vals || vals.length === 0) return null;
    const nodes = vals.map((v) =>
      v === null || v === undefined ? null : new TreeNode(v),
    );
    for (let i = 0; i < nodes.length; i += 1) {
      const node = nodes[i];
      if (!node) continue;
      const li = 2 * i + 1;
      const ri = 2 * i + 2;
      if (li < nodes.length) node.left = nodes[li];
      if (ri < nodes.length) node.right = nodes[ri];
    }
    return nodes[0];
  }

  const heapIds = new WeakMap<object, string>();
  let heapCounter = 0;
  function getHeapId(obj: object): string {
    let id = heapIds.get(obj);
    if (!id) {
      heapCounter += 1;
      id = `h${heapCounter}`;
      heapIds.set(obj, id);
    }
    return id;
  }

  function serializeValue(
    val: unknown,
    heap: Record<string, HeapObject>,
    depth = 0,
  ): TraceValue {
    if (val === null) return { kind: 'null', label: 'null' };
    if (val === undefined) return { kind: 'null', label: 'undefined' };
    if (typeof val === 'boolean') return { kind: 'bool', value: val };
    if (typeof val === 'number') {
      if (!Number.isFinite(val)) return { kind: 'other', repr: String(val) };
      return Number.isInteger(val)
        ? { kind: 'int', value: val }
        : { kind: 'float', value: val };
    }
    if (typeof val === 'string')
      return { kind: 'str', value: val.slice(0, 120) };
    if (typeof val === 'function') {
      const isClass = /^\s*class\s+/.test(
        Function.prototype.toString.call(val),
      );
      const name = val.name || 'fn';
      return isClass
        ? { kind: 'class', name }
        : { kind: 'fn', name: `${name}()` };
    }
    if (typeof val !== 'object') {
      return { kind: 'other', repr: String(val).slice(0, 60) };
    }
    if (depth > 6) {
      return { kind: 'other', repr: Object.prototype.toString.call(val) };
    }

    const obj = val as object;
    const hid = getHeapId(obj);
    if (!heap[hid]) {
      // Reserve slot before recursion for cycle safety
      heap[hid] = { id: hid, kind: 'object', typeName: 'Object' };

      if (Array.isArray(obj)) {
        const items: TraceValue[] = obj
          .slice(0, 48)
          .map((item) => serializeValue(item, heap, depth + 1));
        heap[hid] = {
          id: hid,
          kind: 'list',
          typeName: 'Array',
          items,
          totalLength: obj.length,
        };
      } else if (obj instanceof Set) {
        const arr = Array.from(obj);
        const items: TraceValue[] = arr
          .slice(0, 48)
          .map((item) => serializeValue(item, heap, depth + 1));
        heap[hid] = {
          id: hid,
          kind: 'set',
          typeName: 'Set',
          items,
          totalLength: obj.size,
        };
      } else if (obj instanceof Map) {
        const entries: HeapDictEntry[] = [];
        let c = 0;
        for (const [k, v] of obj.entries()) {
          if (c >= 48) break;
          entries.push({
            key: String(k),
            keyRepr: typeof k === 'string' ? JSON.stringify(k) : String(k),
            value: serializeValue(v, heap, depth + 1),
          });
          c += 1;
        }
        heap[hid] = {
          id: hid,
          kind: 'dict',
          typeName: 'Map',
          entries,
          totalLength: obj.size,
        };
      } else {
        const ctorName = obj.constructor?.name || 'Object';
        const keys = Object.keys(obj as Record<string, unknown>).slice(0, 40);
        if (ctorName === 'Object') {
          const entries: HeapDictEntry[] = keys.map((k) => ({
            key: k,
            keyRepr: JSON.stringify(k),
            value: serializeValue(
              (obj as Record<string, unknown>)[k],
              heap,
              depth + 1,
            ),
          }));
          heap[hid] = {
            id: hid,
            kind: 'dict',
            typeName: 'Object',
            entries,
            totalLength: keys.length,
          };
        } else {
          const fields: HeapFieldEntry[] = keys.map((k) => ({
            name: k,
            value: serializeValue(
              (obj as Record<string, unknown>)[k],
              heap,
              depth + 1,
            ),
          }));
          heap[hid] = {
            id: hid,
            kind: 'object',
            typeName: `${ctorName} object`,
            fields,
          };
        }
      }
    }
    return { kind: 'ref', heapId: hid };
  }

  interface LiveFrame {
    id: string;
    name: string;
    depth: number;
    capture: () => Record<string, unknown>;
    lastSnapshot: Record<string, unknown>;
    hasReturned: boolean;
  }

  const liveFrames: LiveFrame[] = [
    {
      id: 'root',
      name: 'Globals',
      depth: 0,
      capture: () => ({}),
      lastSnapshot: {},
      hasReturned: false,
    },
  ];
  const steps: TraceStep[] = [];
  let callCounter = 0;
  let prevLine: number | undefined;
  let stdoutAll = '';
  let lastStdoutLen = 0;
  let truncated = false;
  let runtimeError: TraceRuntimeError | undefined;
  let lastLine = 1;

  function formatConsoleArg(arg: unknown): string {
    if (typeof arg === 'string') return arg;
    try {
      return JSON.stringify(arg);
    } catch {
      return String(arg);
    }
  }

  const mockConsole = {
    log: (...logArgs: unknown[]) => {
      stdoutAll += `${logArgs.map(formatConsoleArg).join(' ')}\n`;
    },
    warn: (...logArgs: unknown[]) => {
      stdoutAll += `${logArgs.map(formatConsoleArg).join(' ')}\n`;
    },
    error: (...logArgs: unknown[]) => {
      stdoutAll += `${logArgs.map(formatConsoleArg).join(' ')}\n`;
    },
  };

  const mockPrompt = (): string => {
    if (stdinIdx < stdinLines.length) {
      const line = stdinLines[stdinIdx];
      stdinIdx += 1;
      return line;
    }
    return '';
  };

  function recordStep(
    event: TraceStep['event'],
    line: number,
    captureActive?: () => Record<string, unknown>,
    opts?: {
      returnVal?: unknown;
      hasReturn?: boolean;
      argsSummary?: string;
      error?: TraceRuntimeError;
    },
  ) {
    if (steps.length >= maxSteps) {
      truncated = true;
      throw new StepLimitExceededError();
    }
    lastLine = line;
    const active = liveFrames[liveFrames.length - 1];
    if (captureActive && active) {
      active.capture = captureActive;
      active.lastSnapshot = captureActive();
    }

    const heap: Record<string, HeapObject> = {};
    const framesOut: StackFrame[] = liveFrames.map((lf, idx) => {
      const snap =
        idx === liveFrames.length - 1 ? lf.lastSnapshot : lf.lastSnapshot;
      const locals: Record<string, TraceValue> = {};
      const localOrder: string[] = [];
      for (const [k, v] of Object.entries(snap)) {
        locals[k] = serializeValue(v, heap, 0);
        localOrder.push(k);
      }
      const isAct = idx === liveFrames.length - 1;
      return {
        id: lf.id,
        callId: lf.id,
        name: lf.name,
        depth: idx,
        isActive: isAct,
        locals,
        localOrder,
        returnValue:
          isAct && opts?.hasReturn
            ? serializeValue(opts.returnVal, heap, 0)
            : undefined,
      };
    });

    const stdoutDelta = stdoutAll.slice(lastStdoutLen);
    lastStdoutLen = stdoutAll.length;
    const parentFrame =
      liveFrames.length >= 2 ? liveFrames[liveFrames.length - 2] : undefined;

    steps.push({
      index: steps.length,
      event,
      line,
      prevLine,
      funcName: active?.name ?? 'Globals',
      callId: active?.id ?? 'root',
      parentCallId: parentFrame?.id,
      argsSummary: opts?.argsSummary,
      stackDepth: Math.max(0, liveFrames.length - 1),
      frames: framesOut,
      heap,
      stdoutDelta,
      stdoutAll,
      error: opts?.error,
    });
    prevLine = line;
  }

  const __st = {
    step(line: number, capture: () => Record<string, unknown>) {
      recordStep('step', line, capture);
    },
    enter(
      name: string,
      line: number,
      captureParams: () => Record<string, unknown>,
      paramNames: string[],
    ) {
      callCounter += 1;
      const snap = captureParams();
      const argsSummary = paramNames
        .map((p) => {
          const val = snap[p];
          let repr = '';
          try {
            repr =
              typeof val === 'object' && val !== null
                ? val.constructor?.name || 'obj'
                : JSON.stringify(val);
          } catch {
            repr = String(val);
          }
          if (repr && repr.length > 20) repr = `${repr.slice(0, 17)}...`;
          return `${p}=${repr}`;
        })
        .join(', ');
      liveFrames.push({
        id: `c${callCounter}`,
        name,
        depth: liveFrames.length,
        capture: captureParams,
        lastSnapshot: snap,
        hasReturned: false,
      });
      recordStep('call', line, captureParams, { argsSummary });
    },
    ret<T>(line: number, value: T, capture: () => Record<string, unknown>): T {
      const active = liveFrames[liveFrames.length - 1];
      if (active) active.hasReturned = true;
      recordStep('return', line, capture, {
        returnVal: value,
        hasReturn: true,
      });
      return value;
    },
    leave(line: number) {
      if (liveFrames.length > 1) {
        const active = liveFrames[liveFrames.length - 1];
        if (!active.hasReturned) {
          recordStep('return', line, active.capture, {
            returnVal: undefined,
            hasReturn: true,
          });
        }
        liveFrames.pop();
      }
    },
  };

  try {
    const instrumented = instrumentJavaScript(combinedSource);
    const runner = new Function(
      '__st',
      'console',
      'prompt',
      'ListNode',
      'TreeNode',
      'buildList',
      'buildTree',
      `${instrumented}\n`,
    );
    runner(
      __st,
      mockConsole,
      mockPrompt,
      ListNode,
      TreeNode,
      buildList,
      buildTree,
    );
    const rootFrame = liveFrames[0];
    recordStep('finish', lastLine, rootFrame?.capture);
  } catch (err) {
    if (!(err instanceof StepLimitExceededError)) {
      const e = err instanceof Error ? err : new Error(String(err));
      runtimeError = {
        type: e.name || 'Error',
        message: e.message || String(err),
        line: lastLine,
      };
      recordStep('exception', lastLine, undefined, { error: runtimeError });
    }
  }

  const callTree = buildCallTreeFromSteps(steps, (step) => {
    const active = step.frames.find((f) => f.isActive);
    return active?.returnValue
      ? formatTraceValueForLang(active.returnValue, 'javascript')
      : undefined;
  });

  return {
    language: 'javascript',
    source,
    harness,
    combinedSource,
    userLineCount,
    steps,
    callTree,
    truncated,
    maxSteps,
    error: runtimeError,
    durationMs: Math.round(performance.now() - startedAt),
  };
}
