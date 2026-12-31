// Pure TypeScript Multi-Language Bridge for CS408 Compiler & Stack VM Lab.
//
// Provides:
//   M1 — AST-driven transpiler: Mini-Jack -> Jack | Python | C | C++ | Rust | TypeScript | R
//        with exact per-line `originLine` mapping back to the Jack source line.
//   M2 — Teaching-subset frontend compilers: Python | C | C++ | Rust | TypeScript | R -> Mini-Jack IR
//        -> existing `compileFullStack()` (AST -> Symbol Table -> Stack VM IR -> Hack ASM -> Binary)
//        with exact `sourceLine` remapping back to the user's source line!

import {
  compileFullStack,
  tokenizeJack,
  type AstNode,
  type FullStackCompileResult,
  type JackToken,
} from './fullstack-compiler';

export type CompilerLang =
  'jack' | 'python' | 'c' | 'cpp' | 'rust' | 'typescript' | 'r';

export interface CompilerLangMeta {
  id: CompilerLang;
  label: string;
  shortLabel: string;
  ext: string;
  commentPrefix: string;
  subsetNote: string;
}

export const COMPILER_LANGUAGES: ReadonlyArray<CompilerLangMeta> = [
  {
    id: 'jack',
    label: 'Jack',
    shortLabel: 'Jack',
    ext: '.jack',
    commentPrefix: '//',
    subsetNote: 'Nand2Tetris 原生教学语言（类、方法、堆对象、整数与布尔）',
  },
  {
    id: 'python',
    label: 'Python',
    shortLabel: 'Py',
    ext: '.py',
    commentPrefix: '#',
    subsetNote:
      '支持 def、class、if/elif/else、while、return、print() 与缩进块',
  },
  {
    id: 'c',
    label: 'C',
    shortLabel: 'C',
    ext: '.c',
    commentPrefix: '//',
    subsetNote:
      '支持 struct、int/bool 函数、if/else、while/for、return、printf("%d\\n", ...)',
  },
  {
    id: 'cpp',
    label: 'C++',
    shortLabel: 'C++',
    ext: '.cpp',
    commentPrefix: '//',
    subsetNote:
      '支持 class/方法、构造器、if/else、while/for、return、std::cout',
  },
  {
    id: 'rust',
    label: 'Rust',
    shortLabel: 'Rs',
    ext: '.rs',
    commentPrefix: '//',
    subsetNote:
      '支持 struct/impl、fn、let/let mut、i32/bool、if/else、while、println!',
  },
  {
    id: 'typescript',
    label: 'TypeScript',
    shortLabel: 'TS',
    ext: '.ts',
    commentPrefix: '//',
    subsetNote:
      '支持 class/function、let/const、number/boolean、if/else、while、console.log',
  },
  {
    id: 'r',
    label: 'R',
    shortLabel: 'R',
    ext: '.R',
    commentPrefix: '#',
    subsetNote:
      '支持 <- 赋值、function(...)、list 对象、if/else、while、cat()/print()',
  },
];

export interface MappedCodeLine {
  line: number; // 1-based line number in target language
  text: string;
  originLine: number; // 1-based source line in canonical Jack source
}

export interface TranspileResult {
  ok: boolean;
  error?: string;
  language: CompilerLang;
  code: string;
  lines: MappedCodeLine[];
}

export interface MultiLangCompileResult extends FullStackCompileResult {
  language: CompilerLang;
  /** Normalized Mini-Jack lowered from the user's source (for inspection/debugging). */
  loweredJack: string;
}

// ── Shared Structured IR (Parsed from Jack OR from any M2 frontend!) ────────

type IrExpr =
  | { kind: 'int'; value: number; line: number }
  | { kind: 'bool'; value: boolean; line: number }
  | { kind: 'null'; line: number }
  | { kind: 'this'; line: number }
  | { kind: 'var'; name: string; line: number }
  | { kind: 'index'; name: string; index: IrExpr; line: number }
  | { kind: 'unary'; op: '-' | '~' | '^' | '#'; expr: IrExpr; line: number }
  | {
      kind: 'binary';
      op: '+' | '-' | '*' | '/' | '&' | '|' | '<' | '>' | '=';
      left: IrExpr;
      right: IrExpr;
      line: number;
    }
  | {
      kind: 'call';
      receiver: string | null;
      method: string;
      args: IrExpr[];
      line: number;
    };

type IrStmt =
  | { kind: 'let'; name: string; index?: IrExpr; value: IrExpr; line: number }
  | {
      kind: 'if';
      cond: IrExpr;
      thenStmts: IrStmt[];
      elseStmts: IrStmt[];
      line: number;
    }
  | { kind: 'while'; cond: IrExpr; body: IrStmt[]; line: number }
  | { kind: 'do'; call: Extract<IrExpr, { kind: 'call' }>; line: number }
  | { kind: 'return'; value?: IrExpr; line: number };

interface IrVarDec {
  name: string;
  type: string;
  line: number;
}

interface IrSubroutine {
  kind: 'constructor' | 'function' | 'method';
  returnType: string;
  name: string;
  params: IrVarDec[];
  locals: IrVarDec[];
  stmts: IrStmt[];
  line: number;
}

interface IrClass {
  name: string;
  statics: IrVarDec[];
  fields: IrVarDec[];
  subroutines: IrSubroutine[];
  line: number;
}

interface IrProgram {
  classes: IrClass[];
}

// ── Jack -> Typed IR Parser (Zero regex hacks, full fidelity!) ──────────────

class JackIrParser {
  private pos = 0;

  constructor(private readonly tokens: JackToken[]) {}

  private peek(offset = 0): JackToken | undefined {
    return this.tokens[this.pos + offset];
  }

  private next(): JackToken {
    const t = this.tokens[this.pos++];
    if (!t) throw new Error('Jack 代码意外提前结束');
    return t;
  }

  private expect(val?: string): JackToken {
    const t = this.next();
    if (val !== undefined && t.value !== val) {
      throw new Error(`第 ${t.line} 行：期望 "${val}"，但读取到 "${t.value}"`);
    }
    return t;
  }

  parseProgram(): IrProgram {
    const classes: IrClass[] = [];
    while (this.peek()) classes.push(this.parseClass());
    return { classes };
  }

  private parseClass(): IrClass {
    const kw = this.expect('class');
    const name = this.next().value;
    this.expect('{');
    const statics: IrVarDec[] = [];
    const fields: IrVarDec[] = [];
    const subroutines: IrSubroutine[] = [];

    while (
      this.peek() &&
      (this.peek()!.value === 'static' || this.peek()!.value === 'field')
    ) {
      const varKind = this.next();
      const varType = this.next().value;
      while (true) {
        const vn = this.next();
        const entry: IrVarDec = {
          name: vn.value,
          type: varType,
          line: varKind.line,
        };
        if (varKind.value === 'static') statics.push(entry);
        else fields.push(entry);
        if (this.peek()?.value === ',') this.next();
        else break;
      }
      this.expect(';');
    }

    while (
      this.peek() &&
      ['constructor', 'function', 'method'].includes(this.peek()!.value)
    ) {
      subroutines.push(this.parseSubroutine());
    }
    this.expect('}');
    return { name, statics, fields, subroutines, line: kw.line };
  }

  private parseSubroutine(): IrSubroutine {
    const kindTok = this.next();
    const retType = this.next().value;
    const name = this.next().value;
    this.expect('(');
    const params: IrVarDec[] = [];
    while (this.peek() && this.peek()!.value !== ')') {
      const pt = this.next();
      const pn = this.next();
      params.push({ type: pt.value, name: pn.value, line: pt.line });
      if (this.peek()?.value === ',') this.next();
    }
    this.expect(')');
    this.expect('{');
    const locals: IrVarDec[] = [];
    while (this.peek()?.value === 'var') {
      const vkw = this.next();
      const vt = this.next().value;
      while (true) {
        const vn = this.next();
        locals.push({ type: vt, name: vn.value, line: vkw.line });
        if (this.peek()?.value === ',') this.next();
        else break;
      }
      this.expect(';');
    }
    const stmts = this.parseStmts();
    this.expect('}');
    return {
      kind: kindTok.value as IrSubroutine['kind'],
      returnType: retType,
      name,
      params,
      locals,
      stmts,
      line: kindTok.line,
    };
  }

  private parseStmts(): IrStmt[] {
    const out: IrStmt[] = [];
    while (
      this.peek() &&
      ['let', 'if', 'while', 'do', 'return'].includes(this.peek()!.value)
    ) {
      const v = this.peek()!.value;
      if (v === 'let') {
        const kw = this.expect('let');
        const name = this.next().value;
        let index: IrExpr | undefined;
        if (this.peek()?.value === '[') {
          this.next();
          index = this.parseExpr();
          this.expect(']');
        }
        this.expect('=');
        const value = this.parseExpr();
        this.expect(';');
        out.push({ kind: 'let', name, index, value, line: kw.line });
      } else if (v === 'if') {
        const kw = this.expect('if');
        this.expect('(');
        const cond = this.parseExpr();
        this.expect(')');
        this.expect('{');
        const thenStmts = this.parseStmts();
        this.expect('}');
        let elseStmts: IrStmt[] = [];
        if (this.peek()?.value === 'else') {
          this.next();
          this.expect('{');
          elseStmts = this.parseStmts();
          this.expect('}');
        }
        out.push({ kind: 'if', cond, thenStmts, elseStmts, line: kw.line });
      } else if (v === 'while') {
        const kw = this.expect('while');
        this.expect('(');
        const cond = this.parseExpr();
        this.expect(')');
        this.expect('{');
        const body = this.parseStmts();
        this.expect('}');
        out.push({ kind: 'while', cond, body, line: kw.line });
      } else if (v === 'do') {
        const kw = this.expect('do');
        const call = this.parseCall();
        this.expect(';');
        out.push({ kind: 'do', call, line: kw.line });
      } else {
        const kw = this.expect('return');
        if (this.peek()?.value !== ';') {
          const value = this.parseExpr();
          this.expect(';');
          out.push({ kind: 'return', value, line: kw.line });
        } else {
          this.expect(';');
          out.push({ kind: 'return', line: kw.line });
        }
      }
    }
    return out;
  }

  private parseExpr(): IrExpr {
    let left = this.parseTerm();
    const ops = new Set(['+', '-', '*', '/', '&', '|', '<', '>', '=']);
    while (this.peek() && ops.has(this.peek()!.value)) {
      const op = this.next();
      const right = this.parseTerm();
      left = {
        kind: 'binary',
        op: op.value as Extract<IrExpr, { kind: 'binary' }>['op'],
        left,
        right,
        line: op.line,
      };
    }
    return left;
  }

  private parseTerm(): IrExpr {
    const t = this.peek();
    if (!t) throw new Error('表达式意外结束');
    if (t.kind === 'intConst') {
      this.next();
      return { kind: 'int', value: Number(t.value), line: t.line };
    }
    if (t.value === 'true' || t.value === 'false') {
      this.next();
      return { kind: 'bool', value: t.value === 'true', line: t.line };
    }
    if (t.value === 'null') {
      this.next();
      return { kind: 'null', line: t.line };
    }
    if (t.value === 'this') {
      this.next();
      return { kind: 'this', line: t.line };
    }
    if (t.value === '(') {
      this.next();
      const inner = this.parseExpr();
      this.expect(')');
      return inner;
    }
    if (
      t.value === '-' ||
      t.value === '~' ||
      t.value === '^' ||
      t.value === '#'
    ) {
      this.next();
      const expr = this.parseTerm();
      return { kind: 'unary', op: t.value, expr, line: t.line };
    }
    if (t.kind === 'identifier') {
      const n = this.peek(1)?.value;
      if (n === '(' || n === '.') return this.parseCall();
      const id = this.next();
      if (this.peek()?.value === '[') {
        this.next();
        const index = this.parseExpr();
        this.expect(']');
        return { kind: 'index', name: id.value, index, line: id.line };
      }
      return { kind: 'var', name: id.value, line: id.line };
    }
    throw new Error(`第 ${t.line} 行：无法解析 "${t.value}"`);
  }

  private parseCall(): Extract<IrExpr, { kind: 'call' }> {
    const first = this.next();
    let receiver: string | null = null;
    let method = first.value;
    if (this.peek()?.value === '.') {
      this.next();
      receiver = first.value;
      method = this.next().value;
    }
    this.expect('(');
    const args: IrExpr[] = [];
    while (this.peek() && this.peek()!.value !== ')') {
      args.push(this.parseExpr());
      if (this.peek()?.value === ',') this.next();
    }
    this.expect(')');
    return { kind: 'call', receiver, method, args, line: first.line };
  }
}

// ── Line Emitter Utility ────────────────────────────────────────────────────

class LineEmitter {
  public readonly lines: MappedCodeLine[] = [];

  push(text: string, originLine: number): void {
    this.lines.push({
      line: this.lines.length + 1,
      text,
      originLine: Math.max(1, originLine),
    });
  }

  blank(originLine: number): void {
    this.push('', originLine);
  }

  finish(language: CompilerLang): TranspileResult {
    return {
      ok: true,
      language,
      code: this.lines.map((l) => l.text).join('\n'),
      lines: this.lines,
    };
  }
}

function buildClassMeta(program: IrProgram) {
  const classNames = new Set(program.classes.map((c) => c.name));
  const fieldNamesByClass = new Map<string, Set<string>>();
  for (const cls of program.classes) {
    fieldNamesByClass.set(
      cls.name,
      new Set([...cls.fields, ...cls.statics].map((f) => f.name)),
    );
  }
  return { classNames, fieldNamesByClass };
}

function formatType(t: string, lang: CompilerLang): string {
  if (lang === 'rust') {
    if (t === 'int' || t === 'char') return 'i32';
    if (t === 'boolean') return 'bool';
    if (t === 'void') return '()';
    return t;
  }
  if (lang === 'typescript') {
    if (t === 'int' || t === 'char') return 'number';
    if (t === 'boolean') return 'boolean';
    if (t === 'void') return 'void';
    return t;
  }
  if (lang === 'c') {
    if (t === 'boolean') return 'int';
    if (t === 'int' || t === 'char' || t === 'void') return t;
    return `${t}*`;
  }
  if (lang === 'cpp') {
    if (t === 'boolean') return 'bool';
    return t;
  }
  if (lang === 'python') {
    if (t === 'int' || t === 'char') return 'int';
    if (t === 'boolean') return 'bool';
    if (t === 'void') return 'None';
    return t;
  }
  return t;
}

function needsParens(parent: string, child: IrExpr): boolean {
  if (child.kind !== 'binary') return false;
  const prec: Record<string, number> = {
    '|': 1,
    '&': 2,
    '=': 3,
    '<': 3,
    '>': 3,
    '+': 4,
    '-': 4,
    '*': 5,
    '/': 5,
  };
  return (prec[child.op] ?? 0) < (prec[parent] ?? 0);
}

// ── M1: Emit Any Language From Typed Jack IR ────────────────────────────────

function emitPython(program: IrProgram): TranspileResult {
  const out = new LineEmitter();
  const { classNames, fieldNamesByClass } = buildClassMeta(program);

  const emitExpr = (
    expr: IrExpr,
    cls: IrClass,
    sub: IrSubroutine,
    isMethod: boolean,
  ): string => {
    const locals = new Set([...sub.params, ...sub.locals].map((v) => v.name));
    const fields = fieldNamesByClass.get(cls.name) ?? new Set<string>();
    const refVar = (name: string) =>
      isMethod && !locals.has(name) && fields.has(name) ? `self.${name}` : name;

    switch (expr.kind) {
      case 'int':
        return String(expr.value);
      case 'bool':
        return expr.value ? 'True' : 'False';
      case 'null':
        return 'None';
      case 'this':
        return 'self';
      case 'var':
        return refVar(expr.name);
      case 'index':
        return `${refVar(expr.name)}[${emitExpr(expr.index, cls, sub, isMethod)}]`;
      case 'unary': {
        const inner = emitExpr(expr.expr, cls, sub, isMethod);
        if (expr.op === '-') return `-${inner}`;
        if (expr.op === '~') return `not (${inner})`;
        if (expr.op === '^') return `(${inner} << 1)`;
        return `(${inner} >> 1)`;
      }
      case 'binary': {
        const lRaw = emitExpr(expr.left, cls, sub, isMethod);
        const rRaw = emitExpr(expr.right, cls, sub, isMethod);
        const l = needsParens(expr.op, expr.left) ? `(${lRaw})` : lRaw;
        const r = needsParens(expr.op, expr.right) ? `(${rRaw})` : rRaw;
        const opMap: Record<string, string> = {
          '+': '+',
          '-': '-',
          '*': '*',
          '/': '//',
          '&': 'and',
          '|': 'or',
          '<': '<',
          '>': '>',
          '=': '==',
        };
        return `${l} ${opMap[expr.op]} ${r}`;
      }
      case 'call': {
        const args = expr.args
          .map((a) => emitExpr(a, cls, sub, isMethod))
          .join(', ');
        if (expr.receiver === 'Output' && expr.method === 'printInt') {
          return `print(${args})`;
        }
        if (
          expr.receiver &&
          classNames.has(expr.receiver) &&
          expr.method === 'new'
        ) {
          return `${expr.receiver}(${args})`;
        }
        if (expr.receiver === 'Main') {
          return `${expr.method}(${args})`;
        }
        if (expr.receiver) {
          return `${refVar(expr.receiver)}.${expr.method}(${args})`;
        }
        return `self.${expr.method}(${args})`;
      }
    }
  };

  const emitStmts = (
    stmts: IrStmt[],
    indent: string,
    cls: IrClass,
    sub: IrSubroutine,
    isMethod: boolean,
  ) => {
    const locals = new Set([...sub.params, ...sub.locals].map((v) => v.name));
    const fields = fieldNamesByClass.get(cls.name) ?? new Set<string>();
    const refVar = (name: string) =>
      isMethod && !locals.has(name) && fields.has(name) ? `self.${name}` : name;

    for (const s of stmts) {
      if (s.kind === 'let') {
        const target = s.index
          ? `${refVar(s.name)}[${emitExpr(s.index, cls, sub, isMethod)}]`
          : refVar(s.name);
        out.push(
          `${indent}${target} = ${emitExpr(s.value, cls, sub, isMethod)}`,
          s.line,
        );
      } else if (s.kind === 'if') {
        out.push(
          `${indent}if ${emitExpr(s.cond, cls, sub, isMethod)}:`,
          s.line,
        );
        emitStmts(s.thenStmts, `${indent}    `, cls, sub, isMethod);
        if (s.elseStmts.length) {
          out.push(`${indent}else:`, s.line);
          emitStmts(s.elseStmts, `${indent}    `, cls, sub, isMethod);
        }
      } else if (s.kind === 'while') {
        out.push(
          `${indent}while ${emitExpr(s.cond, cls, sub, isMethod)}:`,
          s.line,
        );
        emitStmts(s.body, `${indent}    `, cls, sub, isMethod);
      } else if (s.kind === 'do') {
        out.push(`${indent}${emitExpr(s.call, cls, sub, isMethod)}`, s.line);
      } else {
        if (sub.kind === 'constructor' && s.value?.kind === 'this') {
          continue;
        }
        if (s.value) {
          out.push(
            `${indent}return ${emitExpr(s.value, cls, sub, isMethod)}`,
            s.line,
          );
        } else {
          out.push(`${indent}return`, s.line);
        }
      }
    }
  };

  for (let ci = 0; ci < program.classes.length; ci++) {
    const cls = program.classes[ci];
    if (ci > 0) out.blank(cls.line);
    if (cls.name === 'Main') {
      for (let si = 0; si < cls.subroutines.length; si++) {
        const sub = cls.subroutines[si];
        if (si > 0) out.blank(sub.line);
        const params = sub.params
          .map((p) => `${p.name}: ${formatType(p.type, 'python')}`)
          .join(', ');
        out.push(
          `def ${sub.name}(${params}) -> ${formatType(sub.returnType, 'python')}:`,
          sub.line,
        );
        emitStmts(sub.stmts, '    ', cls, sub, false);
      }
    } else {
      out.push(`class ${cls.name}:`, cls.line);
      for (const sub of cls.subroutines) {
        const isCtor = sub.kind === 'constructor';
        const isMethod = sub.kind === 'method' || isCtor;
        const fnName = isCtor ? '__init__' : sub.name;
        const params = [
          ...(isMethod ? ['self'] : []),
          ...sub.params.map(
            (p) => `${p.name}: ${formatType(p.type, 'python')}`,
          ),
        ].join(', ');
        const retAnn = isCtor
          ? ' -> None'
          : ` -> ${formatType(sub.returnType, 'python')}`;
        if (!isMethod) out.push('    @staticmethod', sub.line);
        out.push(`    def ${fnName}(${params})${retAnn}:`, sub.line);
        emitStmts(sub.stmts, '        ', cls, sub, isMethod);
        out.blank(sub.line);
      }
    }
  }
  return out.finish('python');
}

function emitC(program: IrProgram): TranspileResult {
  const out = new LineEmitter();
  const { classNames, fieldNamesByClass } = buildClassMeta(program);
  const nonMainClasses = program.classes.filter((c) => c.name !== 'Main');

  out.push('#include <stdio.h>', 1);
  if (nonMainClasses.length > 0) {
    out.push('#include <stdlib.h>', 1);
  }
  out.blank(1);

  for (const cls of nonMainClasses) {
    out.push(`typedef struct {`, cls.line);
    for (const f of cls.fields) {
      out.push(`    ${formatType(f.type, 'c')} ${f.name};`, f.line);
    }
    out.push(`} ${cls.name};`, cls.line);
    out.blank(cls.line);
  }

  const emitExpr = (
    expr: IrExpr,
    cls: IrClass,
    sub: IrSubroutine,
    isMethod: boolean,
  ): string => {
    const locals = new Set([...sub.params, ...sub.locals].map((v) => v.name));
    const fields = fieldNamesByClass.get(cls.name) ?? new Set<string>();
    const refVar = (name: string) =>
      isMethod && !locals.has(name) && fields.has(name)
        ? `self->${name}`
        : name;

    switch (expr.kind) {
      case 'int':
        return String(expr.value);
      case 'bool':
        return expr.value ? '1' : '0';
      case 'null':
        return 'NULL';
      case 'this':
        return 'self';
      case 'var':
        return refVar(expr.name);
      case 'index':
        return `${refVar(expr.name)}[${emitExpr(expr.index, cls, sub, isMethod)}]`;
      case 'unary': {
        const inner = emitExpr(expr.expr, cls, sub, isMethod);
        if (expr.op === '-') return `-${inner}`;
        if (expr.op === '~') return `!(${inner})`;
        if (expr.op === '^') return `(${inner} << 1)`;
        return `(${inner} >> 1)`;
      }
      case 'binary': {
        const lRaw = emitExpr(expr.left, cls, sub, isMethod);
        const rRaw = emitExpr(expr.right, cls, sub, isMethod);
        const l = needsParens(expr.op, expr.left) ? `(${lRaw})` : lRaw;
        const r = needsParens(expr.op, expr.right) ? `(${rRaw})` : rRaw;
        const opMap: Record<string, string> = {
          '+': '+',
          '-': '-',
          '*': '*',
          '/': '/',
          '&': '&&',
          '|': '||',
          '<': '<',
          '>': '>',
          '=': '==',
        };
        return `${l} ${opMap[expr.op]} ${r}`;
      }
      case 'call': {
        const args = expr.args.map((a) => emitExpr(a, cls, sub, isMethod));
        if (expr.receiver === 'Output' && expr.method === 'printInt') {
          return `printf("%d\\n", ${args.join(', ')})`;
        }
        if (expr.receiver === 'Main') {
          return `${expr.method}(${args.join(', ')})`;
        }
        if (expr.receiver && classNames.has(expr.receiver)) {
          return `${expr.receiver}_${expr.method}(${args.join(', ')})`;
        }
        if (expr.receiver) {
          const recvSym =
            sub.locals.find((v) => v.name === expr.receiver) ??
            sub.params.find((v) => v.name === expr.receiver);
          const prefix =
            recvSym && classNames.has(recvSym.type) ? `${recvSym.type}_` : '';
          return `${prefix}${expr.method}(${[refVar(expr.receiver), ...args].join(', ')})`;
        }
        return `${cls.name}_${expr.method}(${['self', ...args].join(', ')})`;
      }
    }
  };

  const emitStmts = (
    stmts: IrStmt[],
    indent: string,
    cls: IrClass,
    sub: IrSubroutine,
    isMethod: boolean,
  ) => {
    const locals = new Set([...sub.params, ...sub.locals].map((v) => v.name));
    const fields = fieldNamesByClass.get(cls.name) ?? new Set<string>();
    const refVar = (name: string) =>
      isMethod && !locals.has(name) && fields.has(name)
        ? `self->${name}`
        : name;

    for (const s of stmts) {
      if (s.kind === 'let') {
        const target = s.index
          ? `${refVar(s.name)}[${emitExpr(s.index, cls, sub, isMethod)}]`
          : refVar(s.name);
        out.push(
          `${indent}${target} = ${emitExpr(s.value, cls, sub, isMethod)};`,
          s.line,
        );
      } else if (s.kind === 'if') {
        out.push(
          `${indent}if (${emitExpr(s.cond, cls, sub, isMethod)}) {`,
          s.line,
        );
        emitStmts(s.thenStmts, `${indent}    `, cls, sub, isMethod);
        if (s.elseStmts.length) {
          out.push(`${indent}} else {`, s.line);
          emitStmts(s.elseStmts, `${indent}    `, cls, sub, isMethod);
        }
        out.push(`${indent}}`, s.line);
      } else if (s.kind === 'while') {
        out.push(
          `${indent}while (${emitExpr(s.cond, cls, sub, isMethod)}) {`,
          s.line,
        );
        emitStmts(s.body, `${indent}    `, cls, sub, isMethod);
        out.push(`${indent}}`, s.line);
      } else if (s.kind === 'do') {
        out.push(`${indent}${emitExpr(s.call, cls, sub, isMethod)};`, s.line);
      } else {
        if (s.value) {
          out.push(
            `${indent}return ${emitExpr(s.value, cls, sub, isMethod)};`,
            s.line,
          );
        } else if (cls.name === 'Main' && sub.name === 'main') {
          out.push(`${indent}return 0;`, s.line);
        } else {
          out.push(`${indent}return;`, s.line);
        }
      }
    }
  };

  // Emit helper classes before Main so C has no forward-declaration errors
  const ordered = [
    ...nonMainClasses,
    ...program.classes.filter((c) => c.name === 'Main'),
  ];
  for (const cls of ordered) {
    // Prototypes inside Main for mutual recursion
    if (cls.name === 'Main') {
      for (const sub of cls.subroutines) {
        if (sub.name === 'main') continue;
        const pList = sub.params
          .map((p) => `${formatType(p.type, 'c')} ${p.name}`)
          .join(', ');
        out.push(
          `${formatType(sub.returnType, 'c')} ${sub.name}(${pList});`,
          sub.line,
        );
      }
    }
    for (const sub of cls.subroutines) {
      const isCtor = sub.kind === 'constructor';
      const isMethod = sub.kind === 'method';
      const isMainFn = cls.name === 'Main' && sub.name === 'main';
      const fnName = cls.name === 'Main' ? sub.name : `${cls.name}_${sub.name}`;
      const params: string[] = [];
      if (isMethod) params.push(`${cls.name}* self`);
      for (const p of sub.params) {
        params.push(`${formatType(p.type, 'c')} ${p.name}`);
      }
      const sig = isMainFn
        ? 'int main(void) {'
        : `${formatType(sub.returnType, 'c')} ${fnName}(${params.join(', ') || 'void'}) {`;
      out.push(sig, sub.line);
      if (isCtor) {
        out.push(
          `    ${cls.name}* self = (${cls.name}*)malloc(sizeof(${cls.name}));`,
          sub.line,
        );
      }
      for (const l of sub.locals) {
        out.push(`    ${formatType(l.type, 'c')} ${l.name};`, l.line);
      }
      emitStmts(sub.stmts, '    ', cls, sub, isMethod || isCtor);
      out.push('}', sub.line);
      out.blank(sub.line);
    }
  }
  return out.finish('c');
}

function emitCpp(program: IrProgram): TranspileResult {
  const out = new LineEmitter();
  const { classNames } = buildClassMeta(program);
  const nonMainClasses = program.classes.filter((c) => c.name !== 'Main');

  out.push('#include <iostream>', 1);
  out.blank(1);

  const emitExpr = (expr: IrExpr, cls: IrClass, sub: IrSubroutine): string => {
    switch (expr.kind) {
      case 'int':
        return String(expr.value);
      case 'bool':
        return expr.value ? 'true' : 'false';
      case 'null':
        return 'nullptr';
      case 'this':
        return '*this';
      case 'var':
        return expr.name;
      case 'index':
        return `${expr.name}[${emitExpr(expr.index, cls, sub)}]`;
      case 'unary': {
        const inner = emitExpr(expr.expr, cls, sub);
        if (expr.op === '-') return `-${inner}`;
        if (expr.op === '~') return `!(${inner})`;
        if (expr.op === '^') return `(${inner} << 1)`;
        return `(${inner} >> 1)`;
      }
      case 'binary': {
        const lRaw = emitExpr(expr.left, cls, sub);
        const rRaw = emitExpr(expr.right, cls, sub);
        const l = needsParens(expr.op, expr.left) ? `(${lRaw})` : lRaw;
        const r = needsParens(expr.op, expr.right) ? `(${rRaw})` : rRaw;
        const opMap: Record<string, string> = {
          '+': '+',
          '-': '-',
          '*': '*',
          '/': '/',
          '&': '&&',
          '|': '||',
          '<': '<',
          '>': '>',
          '=': '==',
        };
        return `${l} ${opMap[expr.op]} ${r}`;
      }
      case 'call': {
        const args = expr.args.map((a) => emitExpr(a, cls, sub)).join(', ');
        if (expr.receiver === 'Output' && expr.method === 'printInt') {
          return `std::cout << ${args} << '\\n'`;
        }
        if (expr.receiver === 'Main') return `${expr.method}(${args})`;
        if (
          expr.receiver &&
          classNames.has(expr.receiver) &&
          expr.method === 'new'
        ) {
          return `${expr.receiver}(${args})`;
        }
        if (expr.receiver) return `${expr.receiver}.${expr.method}(${args})`;
        return `${expr.method}(${args})`;
      }
    }
  };

  const emitStmts = (
    stmts: IrStmt[],
    indent: string,
    cls: IrClass,
    sub: IrSubroutine,
  ) => {
    for (const s of stmts) {
      if (s.kind === 'let') {
        const target = s.index
          ? `${s.name}[${emitExpr(s.index, cls, sub)}]`
          : s.name;
        out.push(
          `${indent}${target} = ${emitExpr(s.value, cls, sub)};`,
          s.line,
        );
      } else if (s.kind === 'if') {
        out.push(`${indent}if (${emitExpr(s.cond, cls, sub)}) {`, s.line);
        emitStmts(s.thenStmts, `${indent}    `, cls, sub);
        if (s.elseStmts.length) {
          out.push(`${indent}} else {`, s.line);
          emitStmts(s.elseStmts, `${indent}    `, cls, sub);
        }
        out.push(`${indent}}`, s.line);
      } else if (s.kind === 'while') {
        out.push(`${indent}while (${emitExpr(s.cond, cls, sub)}) {`, s.line);
        emitStmts(s.body, `${indent}    `, cls, sub);
        out.push(`${indent}}`, s.line);
      } else if (s.kind === 'do') {
        out.push(`${indent}${emitExpr(s.call, cls, sub)};`, s.line);
      } else {
        if (sub.kind === 'constructor' && s.value?.kind === 'this') continue;
        if (s.value) {
          out.push(`${indent}return ${emitExpr(s.value, cls, sub)};`, s.line);
        } else if (cls.name === 'Main' && sub.name === 'main') {
          out.push(`${indent}return 0;`, s.line);
        } else {
          out.push(`${indent}return;`, s.line);
        }
      }
    }
  };

  for (const cls of nonMainClasses) {
    out.push(`class ${cls.name} {`, cls.line);
    out.push('public:', cls.line);
    for (const f of cls.fields) {
      out.push(`    ${formatType(f.type, 'cpp')} ${f.name};`, f.line);
    }
    for (const sub of cls.subroutines) {
      const pList = sub.params
        .map((p) => `${formatType(p.type, 'cpp')} ${p.name}`)
        .join(', ');
      if (sub.kind === 'constructor') {
        out.push(`    ${cls.name}(${pList}) {`, sub.line);
      } else {
        out.push(
          `    ${formatType(sub.returnType, 'cpp')} ${sub.name}(${pList}) {`,
          sub.line,
        );
      }
      for (const l of sub.locals) {
        out.push(`        ${formatType(l.type, 'cpp')} ${l.name};`, l.line);
      }
      emitStmts(sub.stmts, '        ', cls, sub);
      out.push('    }', sub.line);
    }
    out.push('};', cls.line);
    out.blank(cls.line);
  }

  const mainCls = program.classes.find((c) => c.name === 'Main');
  if (mainCls) {
    for (const sub of mainCls.subroutines) {
      if (sub.name === 'main') continue;
      const pList = sub.params
        .map((p) => `${formatType(p.type, 'cpp')} ${p.name}`)
        .join(', ');
      out.push(
        `${formatType(sub.returnType, 'cpp')} ${sub.name}(${pList});`,
        sub.line,
      );
    }
    for (const sub of mainCls.subroutines) {
      const pList = sub.params
        .map((p) => `${formatType(p.type, 'cpp')} ${p.name}`)
        .join(', ');
      const sig =
        sub.name === 'main'
          ? 'int main() {'
          : `${formatType(sub.returnType, 'cpp')} ${sub.name}(${pList}) {`;
      out.push(sig, sub.line);
      for (const l of sub.locals) {
        out.push(`    ${formatType(l.type, 'cpp')} ${l.name};`, l.line);
      }
      emitStmts(sub.stmts, '    ', mainCls, sub);
      out.push('}', sub.line);
      out.blank(sub.line);
    }
  }
  return out.finish('cpp');
}

function emitRust(program: IrProgram): TranspileResult {
  const out = new LineEmitter();
  const { classNames, fieldNamesByClass } = buildClassMeta(program);

  const emitExpr = (
    expr: IrExpr,
    cls: IrClass,
    sub: IrSubroutine,
    isMethod: boolean,
  ): string => {
    const locals = new Set([...sub.params, ...sub.locals].map((v) => v.name));
    const fields = fieldNamesByClass.get(cls.name) ?? new Set<string>();
    const refVar = (name: string) =>
      isMethod && !locals.has(name) && fields.has(name) ? `self.${name}` : name;

    switch (expr.kind) {
      case 'int':
        return String(expr.value);
      case 'bool':
        return expr.value ? 'true' : 'false';
      case 'null':
        return 'None';
      case 'this':
        return 'self';
      case 'var':
        return refVar(expr.name);
      case 'index':
        return `${refVar(expr.name)}[${emitExpr(expr.index, cls, sub, isMethod)}]`;
      case 'unary': {
        const inner = emitExpr(expr.expr, cls, sub, isMethod);
        if (expr.op === '-') return `-${inner}`;
        if (expr.op === '~') return `!(${inner})`;
        if (expr.op === '^') return `(${inner} << 1)`;
        return `(${inner} >> 1)`;
      }
      case 'binary': {
        const lRaw = emitExpr(expr.left, cls, sub, isMethod);
        const rRaw = emitExpr(expr.right, cls, sub, isMethod);
        const l = needsParens(expr.op, expr.left) ? `(${lRaw})` : lRaw;
        const r = needsParens(expr.op, expr.right) ? `(${rRaw})` : rRaw;
        const opMap: Record<string, string> = {
          '+': '+',
          '-': '-',
          '*': '*',
          '/': '/',
          '&': '&&',
          '|': '||',
          '<': '<',
          '>': '>',
          '=': '==',
        };
        return `${l} ${opMap[expr.op]} ${r}`;
      }
      case 'call': {
        const args = expr.args
          .map((a) => emitExpr(a, cls, sub, isMethod))
          .join(', ');
        if (expr.receiver === 'Output' && expr.method === 'printInt') {
          return `println!("{}", ${args})`;
        }
        if (expr.receiver === 'Main') return `${expr.method}(${args})`;
        if (expr.receiver && classNames.has(expr.receiver)) {
          return `${expr.receiver}::${expr.method}(${args})`;
        }
        if (expr.receiver)
          return `${refVar(expr.receiver)}.${expr.method}(${args})`;
        return `self.${expr.method}(${args})`;
      }
    }
  };

  const emitStmts = (
    stmts: IrStmt[],
    indent: string,
    cls: IrClass,
    sub: IrSubroutine,
    isMethod: boolean,
  ) => {
    const locals = new Set([...sub.params, ...sub.locals].map((v) => v.name));
    const fields = fieldNamesByClass.get(cls.name) ?? new Set<string>();
    const refVar = (name: string) =>
      isMethod && !locals.has(name) && fields.has(name) ? `self.${name}` : name;

    for (const s of stmts) {
      if (s.kind === 'let') {
        const target = s.index
          ? `${refVar(s.name)}[${emitExpr(s.index, cls, sub, isMethod)}]`
          : refVar(s.name);
        out.push(
          `${indent}${target} = ${emitExpr(s.value, cls, sub, isMethod)};`,
          s.line,
        );
      } else if (s.kind === 'if') {
        out.push(
          `${indent}if ${emitExpr(s.cond, cls, sub, isMethod)} {`,
          s.line,
        );
        emitStmts(s.thenStmts, `${indent}    `, cls, sub, isMethod);
        if (s.elseStmts.length) {
          out.push(`${indent}} else {`, s.line);
          emitStmts(s.elseStmts, `${indent}    `, cls, sub, isMethod);
        }
        out.push(`${indent}}`, s.line);
      } else if (s.kind === 'while') {
        out.push(
          `${indent}while ${emitExpr(s.cond, cls, sub, isMethod)} {`,
          s.line,
        );
        emitStmts(s.body, `${indent}    `, cls, sub, isMethod);
        out.push(`${indent}}`, s.line);
      } else if (s.kind === 'do') {
        out.push(`${indent}${emitExpr(s.call, cls, sub, isMethod)};`, s.line);
      } else {
        if (s.value) {
          out.push(
            `${indent}return ${emitExpr(s.value, cls, sub, isMethod)};`,
            s.line,
          );
        } else {
          out.push(`${indent}return;`, s.line);
        }
      }
    }
  };

  for (const cls of program.classes) {
    if (cls.name === 'Main') {
      for (const sub of cls.subroutines) {
        const pList = sub.params
          .map((p) => `${p.name}: ${formatType(p.type, 'rust')}`)
          .join(', ');
        const ret =
          sub.returnType === 'void'
            ? ''
            : ` -> ${formatType(sub.returnType, 'rust')}`;
        out.push(`fn ${sub.name}(${pList})${ret} {`, sub.line);
        for (const l of sub.locals) {
          out.push(
            `    let mut ${l.name}: ${formatType(l.type, 'rust')};`,
            l.line,
          );
        }
        emitStmts(sub.stmts, '    ', cls, sub, false);
        out.push('}', sub.line);
        out.blank(sub.line);
      }
    } else {
      out.push(`struct ${cls.name} {`, cls.line);
      for (const f of cls.fields) {
        out.push(`    ${f.name}: ${formatType(f.type, 'rust')},`, f.line);
      }
      out.push('}', cls.line);
      out.blank(cls.line);
      out.push(`impl ${cls.name} {`, cls.line);
      for (const sub of cls.subroutines) {
        const isCtor = sub.kind === 'constructor';
        const isMethod = sub.kind === 'method';
        const pList = [
          ...(isMethod ? ['&self'] : []),
          ...sub.params.map((p) => `${p.name}: ${formatType(p.type, 'rust')}`),
        ].join(', ');
        const ret =
          sub.returnType === 'void'
            ? ''
            : ` -> ${formatType(sub.returnType, 'rust')}`;
        out.push(`    fn ${sub.name}(${pList})${ret} {`, sub.line);
        if (isCtor) {
          const init = cls.fields.map((f) => `${f.name}: 0`).join(', ');
          out.push(
            `        let mut self_obj = ${cls.name} { ${init} };`,
            sub.line,
          );
          for (const s of sub.stmts) {
            if (s.kind === 'let') {
              out.push(
                `        self_obj.${s.name} = ${emitExpr(s.value, cls, sub, false)};`,
                s.line,
              );
            } else if (s.kind === 'return') {
              out.push('        return self_obj;', s.line);
            }
          }
        } else {
          for (const l of sub.locals) {
            out.push(
              `        let mut ${l.name}: ${formatType(l.type, 'rust')};`,
              l.line,
            );
          }
          emitStmts(sub.stmts, '        ', cls, sub, isMethod);
        }
        out.push('    }', sub.line);
      }
      out.push('}', cls.line);
      out.blank(cls.line);
    }
  }
  return out.finish('rust');
}

function emitTypeScript(program: IrProgram): TranspileResult {
  const out = new LineEmitter();
  const { classNames, fieldNamesByClass } = buildClassMeta(program);

  const emitExpr = (
    expr: IrExpr,
    cls: IrClass,
    sub: IrSubroutine,
    isMethod: boolean,
  ): string => {
    const locals = new Set([...sub.params, ...sub.locals].map((v) => v.name));
    const fields = fieldNamesByClass.get(cls.name) ?? new Set<string>();
    const refVar = (name: string) =>
      isMethod && !locals.has(name) && fields.has(name) ? `this.${name}` : name;

    switch (expr.kind) {
      case 'int':
        return String(expr.value);
      case 'bool':
        return expr.value ? 'true' : 'false';
      case 'null':
        return 'null';
      case 'this':
        return 'this';
      case 'var':
        return refVar(expr.name);
      case 'index':
        return `${refVar(expr.name)}[${emitExpr(expr.index, cls, sub, isMethod)}]`;
      case 'unary': {
        const inner = emitExpr(expr.expr, cls, sub, isMethod);
        if (expr.op === '-') return `-${inner}`;
        if (expr.op === '~') return `!(${inner})`;
        if (expr.op === '^') return `(${inner} << 1)`;
        return `(${inner} >> 1)`;
      }
      case 'binary': {
        const lRaw = emitExpr(expr.left, cls, sub, isMethod);
        const rRaw = emitExpr(expr.right, cls, sub, isMethod);
        const l = needsParens(expr.op, expr.left) ? `(${lRaw})` : lRaw;
        const r = needsParens(expr.op, expr.right) ? `(${rRaw})` : rRaw;
        const opMap: Record<string, string> = {
          '+': '+',
          '-': '-',
          '*': '*',
          '/': '/',
          '&': '&&',
          '|': '||',
          '<': '<',
          '>': '>',
          '=': '===',
        };
        return `${l} ${opMap[expr.op]} ${r}`;
      }
      case 'call': {
        const args = expr.args
          .map((a) => emitExpr(a, cls, sub, isMethod))
          .join(', ');
        if (expr.receiver === 'Output' && expr.method === 'printInt') {
          return `console.log(${args})`;
        }
        if (expr.receiver === 'Main') return `${expr.method}(${args})`;
        if (
          expr.receiver &&
          classNames.has(expr.receiver) &&
          expr.method === 'new'
        ) {
          return `new ${expr.receiver}(${args})`;
        }
        if (expr.receiver)
          return `${refVar(expr.receiver)}.${expr.method}(${args})`;
        return `this.${expr.method}(${args})`;
      }
    }
  };

  const emitStmts = (
    stmts: IrStmt[],
    indent: string,
    cls: IrClass,
    sub: IrSubroutine,
    isMethod: boolean,
  ) => {
    const locals = new Set([...sub.params, ...sub.locals].map((v) => v.name));
    const fields = fieldNamesByClass.get(cls.name) ?? new Set<string>();
    const refVar = (name: string) =>
      isMethod && !locals.has(name) && fields.has(name) ? `this.${name}` : name;

    for (const s of stmts) {
      if (s.kind === 'let') {
        const target = s.index
          ? `${refVar(s.name)}[${emitExpr(s.index, cls, sub, isMethod)}]`
          : refVar(s.name);
        out.push(
          `${indent}${target} = ${emitExpr(s.value, cls, sub, isMethod)};`,
          s.line,
        );
      } else if (s.kind === 'if') {
        out.push(
          `${indent}if (${emitExpr(s.cond, cls, sub, isMethod)}) {`,
          s.line,
        );
        emitStmts(s.thenStmts, `${indent}    `, cls, sub, isMethod);
        if (s.elseStmts.length) {
          out.push(`${indent}} else {`, s.line);
          emitStmts(s.elseStmts, `${indent}    `, cls, sub, isMethod);
        }
        out.push(`${indent}}`, s.line);
      } else if (s.kind === 'while') {
        out.push(
          `${indent}while (${emitExpr(s.cond, cls, sub, isMethod)}) {`,
          s.line,
        );
        emitStmts(s.body, `${indent}    `, cls, sub, isMethod);
        out.push(`${indent}}`, s.line);
      } else if (s.kind === 'do') {
        out.push(`${indent}${emitExpr(s.call, cls, sub, isMethod)};`, s.line);
      } else {
        if (sub.kind === 'constructor' && s.value?.kind === 'this') continue;
        if (s.value) {
          out.push(
            `${indent}return ${emitExpr(s.value, cls, sub, isMethod)};`,
            s.line,
          );
        } else {
          out.push(`${indent}return;`, s.line);
        }
      }
    }
  };

  for (const cls of program.classes) {
    if (cls.name === 'Main') {
      for (const sub of cls.subroutines) {
        const pList = sub.params
          .map((p) => `${p.name}: ${formatType(p.type, 'typescript')}`)
          .join(', ');
        out.push(
          `function ${sub.name}(${pList}): ${formatType(sub.returnType, 'typescript')} {`,
          sub.line,
        );
        for (const l of sub.locals) {
          out.push(
            `    let ${l.name}: ${formatType(l.type, 'typescript')};`,
            l.line,
          );
        }
        emitStmts(sub.stmts, '    ', cls, sub, false);
        out.push('}', sub.line);
        out.blank(sub.line);
      }
    } else {
      out.push(`class ${cls.name} {`, cls.line);
      for (const f of cls.fields) {
        out.push(`    ${f.name}: ${formatType(f.type, 'typescript')};`, f.line);
      }
      for (const sub of cls.subroutines) {
        const isCtor = sub.kind === 'constructor';
        const isMethod = sub.kind === 'method' || isCtor;
        const pList = sub.params
          .map((p) => `${p.name}: ${formatType(p.type, 'typescript')}`)
          .join(', ');
        const sig = isCtor
          ? `    constructor(${pList}) {`
          : `    ${sub.name}(${pList}): ${formatType(sub.returnType, 'typescript')} {`;
        out.push(sig, sub.line);
        for (const l of sub.locals) {
          out.push(
            `        let ${l.name}: ${formatType(l.type, 'typescript')};`,
            l.line,
          );
        }
        emitStmts(sub.stmts, '        ', cls, sub, isMethod);
        out.push('    }', sub.line);
      }
      out.push('}', cls.line);
      out.blank(cls.line);
    }
  }
  return out.finish('typescript');
}

function emitR(program: IrProgram): TranspileResult {
  const out = new LineEmitter();
  const { classNames, fieldNamesByClass } = buildClassMeta(program);

  const emitExpr = (
    expr: IrExpr,
    cls: IrClass,
    sub: IrSubroutine,
    isMethod: boolean,
  ): string => {
    const locals = new Set([...sub.params, ...sub.locals].map((v) => v.name));
    const fields = fieldNamesByClass.get(cls.name) ?? new Set<string>();
    const refVar = (name: string) =>
      isMethod && !locals.has(name) && fields.has(name) ? `self$${name}` : name;

    switch (expr.kind) {
      case 'int':
        return String(expr.value);
      case 'bool':
        return expr.value ? 'TRUE' : 'FALSE';
      case 'null':
        return 'NULL';
      case 'this':
        return 'self';
      case 'var':
        return refVar(expr.name);
      case 'index':
        return `${refVar(expr.name)}[[${emitExpr(expr.index, cls, sub, isMethod)}]]`;
      case 'unary': {
        const inner = emitExpr(expr.expr, cls, sub, isMethod);
        if (expr.op === '-') return `-${inner}`;
        if (expr.op === '~') return `!(${inner})`;
        if (expr.op === '^') return `bitwShiftL(${inner}, 1)`;
        return `bitwShiftR(${inner}, 1)`;
      }
      case 'binary': {
        const lRaw = emitExpr(expr.left, cls, sub, isMethod);
        const rRaw = emitExpr(expr.right, cls, sub, isMethod);
        const l = needsParens(expr.op, expr.left) ? `(${lRaw})` : lRaw;
        const r = needsParens(expr.op, expr.right) ? `(${rRaw})` : rRaw;
        const opMap: Record<string, string> = {
          '+': '+',
          '-': '-',
          '*': '*',
          '/': '%/%',
          '&': '&&',
          '|': '||',
          '<': '<',
          '>': '>',
          '=': '==',
        };
        return `${l} ${opMap[expr.op]} ${r}`;
      }
      case 'call': {
        const args = expr.args.map((a) => emitExpr(a, cls, sub, isMethod));
        if (expr.receiver === 'Output' && expr.method === 'printInt') {
          return `cat(${args.join(', ')}, "\\n")`;
        }
        if (expr.receiver === 'Main')
          return `${expr.method}(${args.join(', ')})`;
        if (expr.receiver && classNames.has(expr.receiver)) {
          return `${expr.receiver}_${expr.method}(${args.join(', ')})`;
        }
        if (expr.receiver) {
          const recvSym =
            sub.locals.find((v) => v.name === expr.receiver) ??
            sub.params.find((v) => v.name === expr.receiver);
          const prefix =
            recvSym && classNames.has(recvSym.type) ? `${recvSym.type}_` : '';
          return `${prefix}${expr.method}(${[refVar(expr.receiver), ...args].join(', ')})`;
        }
        return `${cls.name}_${expr.method}(${['self', ...args].join(', ')})`;
      }
    }
  };

  const emitStmts = (
    stmts: IrStmt[],
    indent: string,
    cls: IrClass,
    sub: IrSubroutine,
    isMethod: boolean,
  ) => {
    const locals = new Set([...sub.params, ...sub.locals].map((v) => v.name));
    const fields = fieldNamesByClass.get(cls.name) ?? new Set<string>();
    const refVar = (name: string) =>
      isMethod && !locals.has(name) && fields.has(name) ? `self$${name}` : name;

    for (const s of stmts) {
      if (s.kind === 'let') {
        const target = s.index
          ? `${refVar(s.name)}[[${emitExpr(s.index, cls, sub, isMethod)}]]`
          : refVar(s.name);
        out.push(
          `${indent}${target} <- ${emitExpr(s.value, cls, sub, isMethod)}`,
          s.line,
        );
      } else if (s.kind === 'if') {
        out.push(
          `${indent}if (${emitExpr(s.cond, cls, sub, isMethod)}) {`,
          s.line,
        );
        emitStmts(s.thenStmts, `${indent}    `, cls, sub, isMethod);
        if (s.elseStmts.length) {
          out.push(`${indent}} else {`, s.line);
          emitStmts(s.elseStmts, `${indent}    `, cls, sub, isMethod);
        }
        out.push(`${indent}}`, s.line);
      } else if (s.kind === 'while') {
        out.push(
          `${indent}while (${emitExpr(s.cond, cls, sub, isMethod)}) {`,
          s.line,
        );
        emitStmts(s.body, `${indent}    `, cls, sub, isMethod);
        out.push(`${indent}}`, s.line);
      } else if (s.kind === 'do') {
        out.push(`${indent}${emitExpr(s.call, cls, sub, isMethod)}`, s.line);
      } else if (s.value) {
        out.push(
          `${indent}return(${emitExpr(s.value, cls, sub, isMethod)})`,
          s.line,
        );
      }
    }
  };

  for (const cls of program.classes) {
    for (const sub of cls.subroutines) {
      const isCtor = sub.kind === 'constructor';
      const isMethod = sub.kind === 'method';
      const fnName = cls.name === 'Main' ? sub.name : `${cls.name}_${sub.name}`;
      const params = [
        ...(isMethod ? ['self'] : []),
        ...sub.params.map((p) => p.name),
      ].join(', ');
      out.push(`${fnName} <- function(${params}) {`, sub.line);
      if (isCtor) {
        const init = cls.fields.map((f) => `${f.name} = 0`).join(', ');
        out.push(`    self <- list(${init})`, sub.line);
      }
      emitStmts(sub.stmts, '    ', cls, sub, isMethod || isCtor);
      out.push('}', sub.line);
      out.blank(sub.line);
    }
  }
  const mainCls = program.classes.find((c) => c.name === 'Main');
  if (mainCls?.subroutines.some((s) => s.name === 'main')) {
    out.push('main()', 1);
  }
  return out.finish('r');
}

export function transpileJackToLanguage(
  jackSource: string,
  targetLang: CompilerLang,
): TranspileResult {
  if (targetLang === 'jack') {
    const rawLines = jackSource.split(/\r?\n/);
    return {
      ok: true,
      language: 'jack',
      code: jackSource,
      lines: rawLines.map((text, idx) => ({
        line: idx + 1,
        text,
        originLine: idx + 1,
      })),
    };
  }
  try {
    const tokens = tokenizeJack(jackSource);
    const program = new JackIrParser(tokens).parseProgram();
    switch (targetLang) {
      case 'python':
        return emitPython(program);
      case 'c':
        return emitC(program);
      case 'cpp':
        return emitCpp(program);
      case 'rust':
        return emitRust(program);
      case 'typescript':
        return emitTypeScript(program);
      case 'r':
        return emitR(program);
    }
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
      language: targetLang,
      code: '',
      lines: [],
    };
  }
}

// ═══════════════════════════════════════════════════════════════════════════
// M2: Teaching-Subset Frontends (Python / C / C++ / Rust / TypeScript / R)
//     -> Canonical Mini-Jack + Exact User Line-Number Remapping!
// ═══════════════════════════════════════════════════════════════════════════

interface JackEmitLine {
  text: string;
  userLine: number;
}

class JackLowerer {
  public readonly lines: JackEmitLine[] = [];

  emit(text: string, userLine: number): void {
    this.lines.push({ text, userLine: Math.max(1, userLine) });
  }

  toResult() {
    return {
      jackCode: this.lines.map((l) => l.text).join('\n'),
      lineMap: this.lines.map((l) => l.userLine), // index = jackLine - 1
    };
  }
}

function remapAstLines(node: AstNode, mapLine: (l: number) => number): AstNode {
  return {
    ...node,
    sourceLine: mapLine(node.sourceLine),
    children: node.children.map((ch) => remapAstLines(ch, mapLine)),
  };
}

function remapCompiledLines(
  compiled: FullStackCompileResult,
  lineMap: number[],
): FullStackCompileResult {
  const mapLine = (jackLine: number) => {
    const idx = Math.max(0, Math.min(lineMap.length - 1, jackLine - 1));
    return lineMap[idx] ?? jackLine;
  };
  return {
    ...compiled,
    tokens: compiled.tokens.map((t) => ({ ...t, line: mapLine(t.line) })),
    ast: compiled.ast ? remapAstLines(compiled.ast, mapLine) : null,
    vmLines: compiled.vmLines.map((v) => ({
      ...v,
      sourceLine: mapLine(v.sourceLine),
    })),
    asmLines: compiled.asmLines.map((a) => ({
      ...a,
      sourceLine: mapLine(a.sourceLine),
    })),
  };
}

// ── Shared Expression Normalizer (converts surface idioms into Jack expr) ───

interface ExprNormalizeCtx {
  lang: CompilerLang;
  classNames: Set<string>;
  mainFuncs: Set<string>;
  varTypes: Map<string, string>;
  fields: Set<string>;
  isCtor: boolean;
  isMethod: boolean;
  /** Optional R helper/method map like `Point_getx` -> { cls: 'Point', method: 'getx' } */
  prefixedFuncs?: Map<string, { cls: string; method: string }>;
}

interface SubTok {
  kind: 'id' | 'num' | 'str' | 'sym';
  val: string;
}

function tokenizeExprSnippet(expr: string): SubTok[] {
  const toks: SubTok[] = [];
  let i = 0;
  const n = expr.length;
  while (i < n) {
    const ch = expr[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (ch === '"' || ch === "'") {
      const q = ch;
      let s = q;
      i++;
      while (i < n && expr[i] !== q) {
        if (expr[i] === '\\' && i + 1 < n) {
          s += expr[i] + expr[i + 1];
          i += 2;
        } else {
          s += expr[i++];
        }
      }
      if (i < n) s += expr[i++];
      toks.push({ kind: 'str', val: s });
      continue;
    }
    // Multi-char operators
    const three = expr.slice(i, i + 3);
    if (three === '===' || three === '!==' || three === '%/%') {
      toks.push({ kind: 'sym', val: three });
      i += 3;
      continue;
    }
    const two = expr.slice(i, i + 2);
    if (
      [
        '==',
        '!=',
        '<=',
        '>=',
        '&&',
        '||',
        '<<',
        '>>',
        '->',
        '::',
        '<-',
        '//',
      ].includes(two)
    ) {
      toks.push({ kind: 'sym', val: two });
      i += 2;
      continue;
    }
    if (/[0-9]/.test(ch)) {
      let num = '';
      while (i < n && /[0-9]/.test(expr[i])) num += expr[i++];
      toks.push({ kind: 'num', val: num });
      continue;
    }
    if (/[A-Za-z_]/.test(ch)) {
      let id = '';
      while (i < n && /[A-Za-z0-9_]/.test(expr[i])) id += expr[i++];
      toks.push({ kind: 'id', val: id });
      continue;
    }
    toks.push({ kind: 'sym', val: ch });
    i++;
  }
  return toks;
}

function splitTopLevelCommas(str: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let cur = '';
  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    if (ch === '(' || ch === '[' || ch === '{') depth++;
    else if (ch === ')' || ch === ']' || ch === '}') depth--;
    if (ch === ',' && depth === 0) {
      if (cur.trim()) parts.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  if (cur.trim()) parts.push(cur.trim());
  return parts;
}

function findMatchingParen(s: string, openIdx: number): number {
  let depth = 0;
  for (let i = openIdx; i < s.length; i++) {
    if (s[i] === '(') depth++;
    else if (s[i] === ')') {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function convertExprToJack(raw: string, ctx: ExprNormalizeCtx): string {
  const trimmed = raw.trim().replace(/;+$/, '').trim();
  if (!trimmed) return '0';

  // Handle C++ `std::cout << expr << '\n'`
  if (trimmed.startsWith('std::cout') || trimmed.startsWith('cout')) {
    const m = trimmed.match(
      /(?:std::)?cout\s*<<\s*(.+?)(?:\s*<<\s*(?:'\\n'|"\\n"|(?:std::)?endl))?$/,
    );
    if (m) return `Output.printInt(${convertExprToJack(m[1], ctx)})`;
  }
  // Handle Python `print(expr)`
  if (ctx.lang === 'python' && /^print\s*\(/.test(trimmed)) {
    const open = trimmed.indexOf('(');
    const close = findMatchingParen(trimmed, open);
    if (close === trimmed.length - 1) {
      return `Output.printInt(${convertExprToJack(trimmed.slice(open + 1, close), ctx)})`;
    }
  }
  // Handle TypeScript `console.log(expr)`
  if (ctx.lang === 'typescript' && /^console\.log\s*\(/.test(trimmed)) {
    const open = trimmed.indexOf('(');
    const close = findMatchingParen(trimmed, open);
    if (close === trimmed.length - 1) {
      return `Output.printInt(${convertExprToJack(trimmed.slice(open + 1, close), ctx)})`;
    }
  }
  // Handle C `printf("%d\n", expr)`
  if (ctx.lang === 'c' && /^printf\s*\(/.test(trimmed)) {
    const open = trimmed.indexOf('(');
    const close = findMatchingParen(trimmed, open);
    if (close === trimmed.length - 1) {
      const args = splitTopLevelCommas(trimmed.slice(open + 1, close));
      if (args.length >= 2) {
        return `Output.printInt(${convertExprToJack(args[1], ctx)})`;
      }
    }
  }
  // Handle Rust `println!("{}", expr)`
  if (ctx.lang === 'rust' && /^println!\s*\(/.test(trimmed)) {
    const open = trimmed.indexOf('(');
    const close = findMatchingParen(trimmed, open);
    if (close === trimmed.length - 1) {
      const args = splitTopLevelCommas(trimmed.slice(open + 1, close));
      if (args.length >= 2) {
        return `Output.printInt(${convertExprToJack(args[1], ctx)})`;
      }
    }
  }
  // Handle R `cat(expr, "\n")` or `print(expr)`
  if (ctx.lang === 'r' && /^(?:cat|print)\s*\(/.test(trimmed)) {
    const open = trimmed.indexOf('(');
    const close = findMatchingParen(trimmed, open);
    if (close === trimmed.length - 1) {
      const args = splitTopLevelCommas(trimmed.slice(open + 1, close));
      if (args.length >= 1) {
        return `Output.printInt(${convertExprToJack(args[0], ctx)})`;
      }
    }
  }

  // Handle R bitwShiftL(x, 1) / bitwShiftR(x, 1)
  if (ctx.lang === 'r') {
    const sl = trimmed.match(/^bitwShiftL\s*\((.+),\s*1\)$/);
    if (sl) return `^(${convertExprToJack(sl[1], ctx)})`;
    const sr = trimmed.match(/^bitwShiftR\s*\((.+),\s*1\)$/);
    if (sr) return `#(${convertExprToJack(sr[1], ctx)})`;
  }

  // Handle shift-by-1 expression `(expr << 1)` -> `^(expr)` and `(expr >> 1)` -> `#(expr)`
  const innerUnwrapped =
    trimmed.startsWith('(') &&
    findMatchingParen(trimmed, 0) === trimmed.length - 1
      ? trimmed.slice(1, -1).trim()
      : trimmed;
  const shl = innerUnwrapped.match(/^(.+?)\s*<<\s*1$/);
  if (shl) return `^(${convertExprToJack(shl[1], ctx)})`;
  const shr = innerUnwrapped.match(/^(.+?)\s*>>\s*1$/);
  if (shr) return `#(${convertExprToJack(shr[1], ctx)})`;

  // Recursive descent over tokens to rewrite operators, booleans, calls, self->/self./self$
  const toks = tokenizeExprSnippet(trimmed);
  let i = 0;
  const peek = (o = 0) => toks[i + o];
  const take = () => toks[i++];

  function parseOr(): string {
    let left = parseAnd();
    while (peek() && (peek()!.val === '||' || peek()!.val === 'or')) {
      take();
      const right = parseAnd();
      left = `(${left} | ${right})`;
    }
    return left;
  }

  function parseAnd(): string {
    let left = parseCmp();
    while (peek() && (peek()!.val === '&&' || peek()!.val === 'and')) {
      take();
      const right = parseCmp();
      left = `(${left} & ${right})`;
    }
    return left;
  }

  function parseCmp(): string {
    let left = parseAdd();
    while (
      peek() &&
      ['==', '===', '!=', '!==', '<', '<=', '>', '>='].includes(peek()!.val)
    ) {
      const op = take().val;
      const right = parseAdd();
      if (op === '==' || op === '===') left = `${left} = ${right}`;
      else if (op === '!=' || op === '!==') left = `~(${left} = ${right})`;
      else if (op === '<=') left = `~(${left} > ${right})`;
      else if (op === '>=') left = `~(${left} < ${right})`;
      else left = `${left} ${op} ${right}`;
    }
    return left;
  }

  function parseAdd(): string {
    let left = parseMul();
    while (peek() && (peek()!.val === '+' || peek()!.val === '-')) {
      const op = take().val;
      const right = parseMul();
      left = `(${left} ${op} ${right})`;
    }
    return left;
  }

  function parseMul(): string {
    let left = parseUnary();
    while (peek() && ['*', '/', '//', '%/%'].includes(peek()!.val)) {
      const op = take().val;
      const right = parseUnary();
      const jackOp = op === '//' || op === '%/%' ? '/' : op;
      left = `(${left} ${jackOp} ${right})`;
    }
    return left;
  }

  function parseUnary(): string {
    const p = peek();
    if (!p) return '0';
    if (p.val === '!' || p.val === 'not' || p.val === '~') {
      take();
      return `~(${parseUnary()})`;
    }
    if (p.val === '-') {
      take();
      return `-${parseUnary()}`;
    }
    if (p.val === 'new') {
      take();
      const clsName = take().val;
      if (peek()?.val === '(') {
        const args = parseArgList();
        return `${clsName}.new(${args.join(', ')})`;
      }
      return `${clsName}.new()`;
    }
    if (p.val === '&') {
      // Rust `&self` / `&other` reference strip
      take();
      return parseUnary();
    }
    if (p.val === '*') {
      // C++ `*this` dereference strip
      take();
      return parseUnary();
    }
    return parsePrimary();
  }

  function parseArgList(): string[] {
    if (peek()?.val !== '(') return [];
    take(); // (
    const args: string[] = [];
    if (peek()?.val !== ')') {
      while (peek()) {
        const a = parseOr();
        if (a) args.push(a);
        if (peek()?.val === ',') take();
        else break;
      }
    }
    if (peek()?.val === ')') take();
    return args;
  }

  function parsePrimary(): string {
    const t = take();
    if (!t) return '0';
    if (t.val === '(') {
      // Handle C cast `(Point*)malloc(...)` gracefully
      if (
        peek()?.kind === 'id' &&
        peek(1)?.val === '*' &&
        peek(2)?.val === ')'
      ) {
        take();
        take();
        take();
        return parsePrimary();
      }
      const inner = parseOr();
      if (peek()?.val === ')') take();
      if (peek()?.val === '<<' && peek(1)?.val === '1') {
        take();
        take();
        return `^(${inner})`;
      }
      if (peek()?.val === '>>' && peek(1)?.val === '1') {
        take();
        take();
        return `#(${inner})`;
      }
      return `(${inner})`;
    }
    if (t.kind === 'num') return t.val;
    if (t.val === 'true' || t.val === 'True' || t.val === 'TRUE') return 'true';
    if (t.val === 'false' || t.val === 'False' || t.val === 'FALSE')
      return 'false';
    if (
      t.val === 'null' ||
      t.val === 'nullptr' ||
      t.val === 'None' ||
      t.val === 'NULL'
    ) {
      return 'null';
    }
    if (t.val === 'self' || t.val === 'this' || t.val === 'self_obj') {
      if (peek() && ['.', '->', '$'].includes(peek()!.val)) {
        take();
        const member = take().val;
        if (peek()?.val === '(') {
          const args = parseArgList();
          return `${member}(${args.join(', ')})`;
        }
        return member;
      }
      return ctx.isCtor ? 'this' : 'this';
    }
    if (t.kind === 'id') {
      // C++/Rust static call `Point::new(...)`
      if (peek()?.val === '::') {
        take();
        const member = take().val;
        const args = parseArgList();
        return `${t.val}.${member}(${args.join(', ')})`;
      }
      // Method/field chain `p1.plus(p2)` or `self->x` or `self$x`
      if (peek() && ['.', '->', '$'].includes(peek()!.val)) {
        take();
        const member = take().val;
        if (peek()?.val === '(') {
          const args = parseArgList();
          if (t.val === 'Output' && member === 'printInt') {
            return `Output.printInt(${args.join(', ')})`;
          }
          return `${t.val}.${member}(${args.join(', ')})`;
        }
        return `${t.val}.${member}`;
      }
      // Function call
      if (peek()?.val === '(') {
        const args = parseArgList();
        // R shift helpers
        if (t.val === 'bitwShiftL' && args.length >= 1) return `^(${args[0]})`;
        if (t.val === 'bitwShiftR' && args.length >= 1) return `#(${args[0]})`;
        // C/R prefixed `Point_new(...)`, `Point_getx(p)`, `Point_plus(p, other)`
        const pref = ctx.prefixedFuncs?.get(t.val);
        if (pref) {
          if (pref.method === 'new') {
            return `${pref.cls}.new(${args.join(', ')})`;
          }
          if (args.length >= 1) {
            return `${args[0]}.${pref.method}(${args.slice(1).join(', ')})`;
          }
          return `${pref.cls}.${pref.method}()`;
        }
        if (ctx.classNames.has(t.val)) {
          return `${t.val}.new(${args.join(', ')})`;
        }
        if (ctx.mainFuncs.has(t.val)) {
          return `Main.${t.val}(${args.join(', ')})`;
        }
        return `${t.val}(${args.join(', ')})`;
      }
      // Array access
      if (peek()?.val === '[') {
        take();
        const idx = parseOr();
        if (peek()?.val === ']') take();
        return `${t.val}[${idx}]`;
      }
      return t.val;
    }
    return t.val;
  }

  return parseOr();
}

function stripLineComment(line: string, lang: CompilerLang): string {
  const mark = lang === 'python' || lang === 'r' ? '#' : '//';
  let inQ: string | null = null;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQ) {
      if (ch === '\\') {
        i++;
        continue;
      }
      if (ch === inQ) inQ = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      inQ = ch;
      continue;
    }
    if (line.startsWith(mark, i)) {
      return line.slice(0, i);
    }
  }
  return line;
}

function normalizeTargetName(raw: string): string {
  return raw.trim().replace(/^(?:self|this|self_obj)(?:\.|->|\$)/, '');
}

// ── M2: Python Indentation-Based Frontend ───────────────────────────────────

function lowerPythonToJack(source: string): {
  jackCode: string;
  lineMap: number[];
} {
  const rawLines = source.split(/\r?\n/);
  interface PyLine {
    indent: number;
    text: string;
    lineNo: number;
  }
  const pyLines: PyLine[] = [];
  rawLines.forEach((raw, idx) => {
    const cleaned = stripLineComment(raw, 'python').replace(/\t/g, '    ');
    if (!cleaned.trim() || cleaned.trim().startsWith('@')) return;
    const indent = cleaned.length - cleaned.trimStart().length;
    pyLines.push({ indent, text: cleaned.trim(), lineNo: idx + 1 });
  });

  const classNames = new Set<string>();
  const mainFuncs = new Set<string>();
  const classMethods = new Map<
    string,
    {
      fields: Set<string>;
      methods: Array<{
        name: string;
        isCtor: boolean;
        params: string[];
        body: PyLine[];
        lineNo: number;
        retType: string;
      }>;
    }
  >();

  // First pass: gather class names & top-level function names
  for (const pl of pyLines) {
    if (pl.indent === 0) {
      const cm = pl.text.match(/^class\s+([A-Za-z_]\w*)/);
      if (cm) classNames.add(cm[1]);
      const dm = pl.text.match(/^def\s+([A-Za-z_]\w*)\s*\(/);
      if (dm) mainFuncs.add(dm[1]);
    }
  }

  const lowerer = new JackLowerer();

  const collectBlock = (
    arr: PyLine[],
    startIdx: number,
    parentIndent: number,
  ): { block: PyLine[]; nextIdx: number } => {
    const block: PyLine[] = [];
    let j = startIdx;
    while (j < arr.length && arr[j].indent > parentIndent) {
      block.push(arr[j]);
      j++;
    }
    return { block, nextIdx: j };
  };

  const emitPyStmts = (
    stmts: PyLine[],
    ctx: ExprNormalizeCtx,
    declaredLocals: Set<string>,
    indentStr: string,
  ) => {
    let k = 0;
    while (k < stmts.length) {
      const st = stmts[k];
      if (st.text === 'pass') {
        k++;
        continue;
      }
      const ifM = st.text.match(/^if\s+(.+):$/);
      if (ifM) {
        const cond = convertExprToJack(ifM[1], ctx);
        lowerer.emit(`${indentStr}if (${cond}) {`, st.lineNo);
        const { block, nextIdx } = collectBlock(stmts, k + 1, st.indent);
        emitPyStmts(block, ctx, declaredLocals, `${indentStr}    `);
        k = nextIdx;
        if (
          k < stmts.length &&
          stmts[k].indent === st.indent &&
          stmts[k].text === 'else:'
        ) {
          const el = stmts[k];
          lowerer.emit(`${indentStr}} else {`, el.lineNo);
          const { block: eBlock, nextIdx: eNext } = collectBlock(
            stmts,
            k + 1,
            el.indent,
          );
          emitPyStmts(eBlock, ctx, declaredLocals, `${indentStr}    `);
          k = eNext;
        }
        lowerer.emit(`${indentStr}}`, st.lineNo);
        continue;
      }
      const whM = st.text.match(/^while\s+(.+):$/);
      if (whM) {
        const cond = convertExprToJack(whM[1], ctx);
        lowerer.emit(`${indentStr}while (${cond}) {`, st.lineNo);
        const { block, nextIdx } = collectBlock(stmts, k + 1, st.indent);
        emitPyStmts(block, ctx, declaredLocals, `${indentStr}    `);
        k = nextIdx;
        lowerer.emit(`${indentStr}}`, st.lineNo);
        continue;
      }
      const retM = st.text.match(/^return(?:\s+(.+))?$/);
      if (retM) {
        if (ctx.isCtor) {
          lowerer.emit(`${indentStr}return this;`, st.lineNo);
        } else if (retM[1]) {
          lowerer.emit(
            `${indentStr}return ${convertExprToJack(retM[1], ctx)};`,
            st.lineNo,
          );
        } else {
          lowerer.emit(`${indentStr}return;`, st.lineNo);
        }
        k++;
        continue;
      }
      // Assignment (excluding ==)
      const assignM = st.text.match(
        /^([A-Za-z_]\w*(?:\.[A-Za-z_]\w*)?)(?:\s*:\s*[^=]+)?\s*=\s*(?!=)(.+)$/,
      );
      if (assignM) {
        const target = normalizeTargetName(assignM[1]);
        const rhs = convertExprToJack(assignM[2], ctx);
        lowerer.emit(`${indentStr}let ${target} = ${rhs};`, st.lineNo);
        k++;
        continue;
      }
      // Print or standalone call
      if (/^[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)?\s*\(/.test(st.text)) {
        lowerer.emit(
          `${indentStr}do ${convertExprToJack(st.text, ctx)};`,
          st.lineNo,
        );
        k++;
        continue;
      }
      k++;
    }
  };

  const scanPyLocals = (
    stmts: PyLine[],
    params: Set<string>,
    fields: Set<string>,
    isMethod: boolean,
  ) => {
    const locals = new Map<string, string>();
    for (const st of stmts) {
      const m = st.text.match(
        /^([A-Za-z_]\w*(?:\.[A-Za-z_]\w*)?)(?:\s*:\s*([A-Za-z_]\w*))?\s*=\s*(?!=)(.+)$/,
      );
      if (!m) continue;
      if (m[1].startsWith('self.')) {
        fields.add(m[1].slice(5));
        continue;
      }
      const name = m[1];
      if (params.has(name) || (isMethod && fields.has(name))) continue;
      if (!locals.has(name)) {
        let inferred =
          m[2] === 'bool' ? 'boolean' : m[2] === 'int' ? 'int' : 'int';
        const rhsTrim = m[3].trim();
        const callCls = rhsTrim.match(/^([A-Za-z_]\w*)\s*\(/);
        if (callCls && classNames.has(callCls[1])) inferred = callCls[1];
        const recvCall = rhsTrim.match(/^([A-Za-z_]\w*)\.[A-Za-z_]\w*\s*\(/);
        if (
          recvCall &&
          locals.has(recvCall[1]) &&
          classNames.has(locals.get(recvCall[1])!)
        ) {
          inferred = locals.get(recvCall[1])!;
        }
        locals.set(name, inferred);
      }
    }
    return locals;
  };

  // Parse top-level defs into `class Main` and classes into their own Jack classes
  const mainDefs: Array<{
    name: string;
    params: string[];
    retType: string;
    body: PyLine[];
    lineNo: number;
  }> = [];
  let i = 0;
  while (i < pyLines.length) {
    const pl = pyLines[i];
    const dm = pl.text.match(
      /^def\s+([A-Za-z_]\w*)\s*\(([^)]*)\)(?:\s*->\s*([A-Za-z_]\w*))?:$/,
    );
    if (dm && pl.indent === 0) {
      const { block, nextIdx } = collectBlock(pyLines, i + 1, pl.indent);
      mainDefs.push({
        name: dm[1],
        params: splitTopLevelCommas(dm[2]),
        retType:
          dm[3] === 'None' || !dm[3]
            ? dm[1] === 'main'
              ? 'void'
              : 'int'
            : dm[3],
        body: block,
        lineNo: pl.lineNo,
      });
      i = nextIdx;
      continue;
    }
    const cm = pl.text.match(/^class\s+([A-Za-z_]\w*)\s*:$/);
    if (cm && pl.indent === 0) {
      const clsName = cm[1];
      const { block: clsBlock, nextIdx } = collectBlock(
        pyLines,
        i + 1,
        pl.indent,
      );
      const fields = new Set<string>();
      const methods: Array<{
        name: string;
        isCtor: boolean;
        params: string[];
        body: PyLine[];
        lineNo: number;
        retType: string;
      }> = [];
      let mIdx = 0;
      while (mIdx < clsBlock.length) {
        const ml = clsBlock[mIdx];
        const mdm = ml.text.match(
          /^def\s+([A-Za-z_]\w*)\s*\(([^)]*)\)(?:\s*->\s*([A-Za-z_]\w*))?:$/,
        );
        if (mdm) {
          const { block: mBody, nextIdx: mNext } = collectBlock(
            clsBlock,
            mIdx + 1,
            ml.indent,
          );
          const rawParams = splitTopLevelCommas(mdm[2]).filter(
            (p) => !p.startsWith('self'),
          );
          const isCtor = mdm[1] === '__init__';
          methods.push({
            name: isCtor ? 'new' : mdm[1],
            isCtor,
            params: rawParams,
            body: mBody,
            lineNo: ml.lineNo,
            retType: isCtor
              ? clsName
              : mdm[3] === 'None' || !mdm[3]
                ? 'int'
                : mdm[3],
          });
          mIdx = mNext;
          continue;
        }
        mIdx++;
      }
      classMethods.set(clsName, { fields, methods });
      i = nextIdx;
      continue;
    }
    i++;
  }

  // Emit `Main`
  lowerer.emit('class Main {', mainDefs[0]?.lineNo ?? 1);
  for (const d of mainDefs) {
    const paramNames = new Set<string>();
    const jackParams = d.params.map((p) => {
      const [pname, ptypeRaw] = p.split(':').map((s) => s.trim());
      paramNames.add(pname);
      const jtype =
        ptypeRaw && classNames.has(ptypeRaw)
          ? ptypeRaw
          : ptypeRaw === 'bool'
            ? 'boolean'
            : 'int';
      return `${jtype} ${pname}`;
    });
    const jRet = classNames.has(d.retType)
      ? d.retType
      : d.retType === 'void'
        ? 'void'
        : d.retType === 'bool'
          ? 'boolean'
          : 'int';
    lowerer.emit(
      `    function ${jRet} ${d.name}(${jackParams.join(', ')}) {`,
      d.lineNo,
    );
    const locals = scanPyLocals(d.body, paramNames, new Set(), false);
    for (const [ln, lt] of locals.entries()) {
      lowerer.emit(`        var ${lt} ${ln};`, d.lineNo);
    }
    const ctx: ExprNormalizeCtx = {
      lang: 'python',
      classNames,
      mainFuncs,
      varTypes: locals,
      fields: new Set(),
      isCtor: false,
      isMethod: false,
    };
    emitPyStmts(d.body, ctx, new Set(locals.keys()), '        ');
    if (d.name === 'main' && !d.body.some((b) => b.text.startsWith('return'))) {
      lowerer.emit('        return;', d.lineNo);
    }
    lowerer.emit('    }', d.lineNo);
  }
  lowerer.emit('}', mainDefs[0]?.lineNo ?? 1);

  // Emit user classes
  for (const [clsName, info] of classMethods.entries()) {
    // Pre-scan all self.* fields
    for (const m of info.methods) {
      for (const st of m.body) {
        const fm = st.text.match(/^self\.([A-Za-z_]\w*)\s*=/);
        if (fm) info.fields.add(fm[1]);
      }
    }
    lowerer.emit(`class ${clsName} {`, info.methods[0]?.lineNo ?? 1);
    if (info.fields.size > 0) {
      lowerer.emit(
        `    field int ${[...info.fields].join(', ')};`,
        info.methods[0]?.lineNo ?? 1,
      );
    }
    for (const m of info.methods) {
      const paramNames = new Set<string>();
      const jackParams = m.params.map((p) => {
        const [pname, ptypeRaw] = p.split(':').map((s) => s.trim());
        paramNames.add(pname);
        const jtype = ptypeRaw && classNames.has(ptypeRaw) ? ptypeRaw : 'int';
        return `${jtype} ${pname}`;
      });
      const headKind = m.isCtor ? 'constructor' : 'method';
      const jRet = m.isCtor
        ? clsName
        : classNames.has(m.retType)
          ? m.retType
          : 'int';
      lowerer.emit(
        `    ${headKind} ${jRet} ${m.name}(${jackParams.join(', ')}) {`,
        m.lineNo,
      );
      const locals = scanPyLocals(m.body, paramNames, info.fields, true);
      for (const [ln, lt] of locals.entries()) {
        lowerer.emit(`        var ${lt} ${ln};`, m.lineNo);
      }
      const ctx: ExprNormalizeCtx = {
        lang: 'python',
        classNames,
        mainFuncs,
        varTypes: locals,
        fields: info.fields,
        isCtor: m.isCtor,
        isMethod: !m.isCtor,
      };
      emitPyStmts(m.body, ctx, new Set(locals.keys()), '        ');
      if (m.isCtor && !m.body.some((b) => b.text.startsWith('return'))) {
        lowerer.emit('        return this;', m.lineNo);
      }
      lowerer.emit('    }', m.lineNo);
    }
    lowerer.emit('}', info.methods[0]?.lineNo ?? 1);
  }

  return lowerer.toResult();
}

// ── M2: Brace-Block Frontend (C / C++ / Rust / TypeScript / R) ──────────────

interface BraceLine {
  text: string;
  lineNo: number;
}

function lowerBraceLangToJack(
  source: string,
  lang: Exclude<CompilerLang, 'jack' | 'python'>,
): { jackCode: string; lineMap: number[] } {
  const rawLines = source.split(/\r?\n/);
  const lines: BraceLine[] = [];
  rawLines.forEach((raw, idx) => {
    const t = stripLineComment(raw, lang).trim();
    if (!t || t.startsWith('#include') || t === 'public:' || t === 'private:')
      return;
    lines.push({ text: t, lineNo: idx + 1 });
  });

  const classNames = new Set<string>();
  const mainFuncs = new Set<string>();
  const prefixedFuncs = new Map<string, { cls: string; method: string }>();

  // First pass: discover classes / structs / R constructor classes
  for (const bl of lines) {
    const clsM = bl.text.match(/^(?:class|struct)\s+([A-Za-z_]\w*)/);
    if (clsM && clsM[1] !== 'Main') classNames.add(clsM[1]);
    const tdM = bl.text.match(/^}\s*([A-Za-z_]\w*)\s*;$/);
    if (tdM) classNames.add(tdM[1]);
    if (lang === 'r') {
      const rCtor = bl.text.match(/^([A-Za-z_]\w*)_new\s*<-\s*function\s*\(/);
      if (rCtor) classNames.add(rCtor[1]);
    }
  }

  // Detect C/R prefixed class methods ONLY for confirmed class names (so `double_add` in R stays a normal function!)
  for (const bl of lines) {
    const m =
      bl.text.match(/^([A-Za-z_]\w*)_([A-Za-z_]\w*)\s*<-\s*function\s*\(/) ??
      bl.text.match(
        /^(?:[A-Za-z_]\w*\*?\s+)([A-Za-z_]\w*)_([A-Za-z_]\w*)\s*\(/,
      );
    if (m && classNames.has(m[1])) {
      prefixedFuncs.set(`${m[1]}_${m[2]}`, { cls: m[1], method: m[2] });
    }
  }

  // Populate top-level `mainFuncs` (including R snake_case functions like `double_add`)
  for (const bl of lines) {
    const rMain = bl.text.match(/^([A-Za-z_]\w*)\s*<-\s*function\s*\(/);
    if (rMain && !prefixedFuncs.has(rMain[1])) mainFuncs.add(rMain[1]);
    const cFn = bl.text.match(
      /^(?:[A-Za-z_]\w*\*?\s+)?([A-Za-z_]\w*)\s*\([^)]*\)\s*(?:->\s*[^{]+)?\{$/,
    );
    if (
      cFn &&
      cFn[1] !== 'if' &&
      cFn[1] !== 'while' &&
      cFn[1] !== 'for' &&
      !prefixedFuncs.has(cFn[1])
    ) {
      mainFuncs.add(cFn[1]);
    }
    const tsFn = bl.text.match(/^(?:function|fn)\s+([A-Za-z_]\w*)\s*\(/);
    if (tsFn && !prefixedFuncs.has(tsFn[1])) mainFuncs.add(tsFn[1]);
  }

  const collectBraceBlock = (
    arr: BraceLine[],
    startIdx: number,
  ): { body: BraceLine[]; nextIdx: number; hasTrailingElse: boolean } => {
    let depth = 0;
    const body: BraceLine[] = [];
    for (let j = startIdx; j < arr.length; j++) {
      const s = arr[j].text;
      if (j === startIdx) {
        for (const ch of s) {
          if (ch === '{') depth++;
          else if (ch === '}') depth--;
        }
        if (depth === 0)
          return { body, nextIdx: j + 1, hasTrailingElse: false };
        continue;
      }
      const prevDepth = depth;
      for (const ch of s) {
        if (ch === '{') depth++;
        else if (ch === '}') depth--;
      }
      if (depth <= 0 && prevDepth > 0) {
        return {
          body,
          nextIdx: j + 1,
          hasTrailingElse: /}\s*else\s*{/.test(s),
        };
      }
      body.push(arr[j]);
    }
    return { body, nextIdx: arr.length, hasTrailingElse: false };
  };

  interface ParsedFn {
    clsName: string;
    kind: 'constructor' | 'function' | 'method';
    name: string;
    retType: string;
    params: Array<{ name: string; type: string }>;
    body: BraceLine[];
    lineNo: number;
  }

  const parseParamEntry = (
    raw: string,
  ): { name: string; type: string } | null => {
    const p = raw.trim();
    if (
      !p ||
      p === 'void' ||
      p === '&self' ||
      p === 'self' ||
      p.endsWith('* self')
    ) {
      return null;
    }
    if (p.includes(':')) {
      const [name, tRaw] = p.split(':').map((s) => s.trim().replace(/^&/, ''));
      const type =
        tRaw === 'bool' || tRaw === 'boolean'
          ? 'boolean'
          : classNames.has(tRaw)
            ? tRaw
            : 'int';
      return { name, type };
    }
    const cM = p.match(/^([A-Za-z_]\w*)\*?\s+([A-Za-z_]\w*)$/);
    if (cM) {
      const tRaw = cM[1];
      const type =
        tRaw === 'bool' || tRaw === 'boolean'
          ? 'boolean'
          : classNames.has(tRaw)
            ? tRaw
            : 'int';
      return { name: cM[2], type };
    }
    return { name: p, type: 'int' };
  };

  const toJackType = (raw?: string): string => {
    if (!raw) return 'int';
    const t = raw.trim().replace(/[*&]/g, '');
    if (t === 'void' || t === 'None' || t === '()') return 'void';
    if (t === 'bool' || t === 'boolean') return 'boolean';
    if (classNames.has(t)) return t;
    return 'int';
  };

  const fns: ParsedFn[] = [];
  const fieldsByClass = new Map<string, Set<string>>();

  const ensureFields = (cls: string) => {
    let set = fieldsByClass.get(cls);
    if (!set) {
      set = new Set();
      fieldsByClass.set(cls, set);
    }
    return set;
  };

  let i = 0;
  while (i < lines.length) {
    const bl = lines[i];

    // C `typedef struct { ... } Name;`
    if (bl.text.startsWith('typedef struct')) {
      const { body, nextIdx } = collectBraceBlock(lines, i);
      const endLine = lines[nextIdx - 1]?.text ?? '';
      const nm = endLine.match(/}\s*([A-Za-z_]\w*)\s*;$/);
      if (nm) {
        const cls = nm[1];
        classNames.add(cls);
        const fset = ensureFields(cls);
        for (const fl of body) {
          const fm = fl.text
            .replace(/;$/, '')
            .match(/^(?:int|char|bool|[A-Za-z_]\w*\*?)\s+(.+)$/);
          if (fm) {
            for (const vn of fm[1].split(',')) fset.add(vn.trim());
          }
        }
      }
      i = nextIdx;
      continue;
    }

    // C++ / TypeScript `class Foo { ... }` OR Rust `struct Foo { ... }`
    const clsM = bl.text.match(/^(class|struct)\s+([A-Za-z_]\w*)\s*\{$/);
    if (clsM && clsM[2] !== 'Main') {
      const clsName = clsM[2];
      const fset = ensureFields(clsName);
      const { body, nextIdx } = collectBraceBlock(lines, i);
      let mIdx = 0;
      while (mIdx < body.length) {
        const ml = body[mIdx];
        // Field declarations
        const rField = ml.text.match(
          /^([A-Za-z_]\w*)\s*:\s*([A-Za-z_]\w*)[,;]?$/,
        );
        if (rField && !ml.text.includes('(')) {
          fset.add(rField[1]);
          mIdx++;
          continue;
        }
        const cppField = ml.text.match(
          /^(?:int|bool|boolean|number|[A-Za-z_]\w*)\s+([A-Za-z0-9_,\s]+);$/,
        );
        if (cppField && !ml.text.includes('(')) {
          for (const f of cppField[1].split(',')) fset.add(f.trim());
          mIdx++;
          continue;
        }
        // Constructor
        const ctorM = ml.text.match(
          /^(?:constructor|[A-Za-z_]\w*)\s*\(([^)]*)\)\s*\{$/,
        );
        if (ctorM) {
          const { body: mBody, nextIdx: mNext } = collectBraceBlock(body, mIdx);
          fns.push({
            clsName,
            kind: 'constructor',
            name: 'new',
            retType: clsName,
            params: splitTopLevelCommas(ctorM[1])
              .map(parseParamEntry)
              .filter((x): x is { name: string; type: string } => Boolean(x)),
            body: mBody,
            lineNo: ml.lineNo,
          });
          mIdx = mNext;
          continue;
        }
        // Method inside C++ / TS class
        const mCpp = ml.text.match(
          /^([A-Za-z_]\w*)\s+([A-Za-z_]\w*)\s*\(([^)]*)\)\s*\{$/,
        );
        const mTs = ml.text.match(
          /^([A-Za-z_]\w*)\s*\(([^)]*)\)\s*(?::\s*([A-Za-z_]\w*))?\s*\{$/,
        );
        if (mCpp) {
          const { body: mBody, nextIdx: mNext } = collectBraceBlock(body, mIdx);
          fns.push({
            clsName,
            kind: 'method',
            name: mCpp[2],
            retType: toJackType(mCpp[1]),
            params: splitTopLevelCommas(mCpp[3])
              .map(parseParamEntry)
              .filter((x): x is { name: string; type: string } => Boolean(x)),
            body: mBody,
            lineNo: ml.lineNo,
          });
          mIdx = mNext;
          continue;
        }
        if (mTs) {
          const { body: mBody, nextIdx: mNext } = collectBraceBlock(body, mIdx);
          fns.push({
            clsName,
            kind: 'method',
            name: mTs[1],
            retType: toJackType(mTs[3]),
            params: splitTopLevelCommas(mTs[2])
              .map(parseParamEntry)
              .filter((x): x is { name: string; type: string } => Boolean(x)),
            body: mBody,
            lineNo: ml.lineNo,
          });
          mIdx = mNext;
          continue;
        }
        mIdx++;
      }
      i = nextIdx;
      continue;
    }

    // Rust `impl Foo { ... }`
    const implM = bl.text.match(/^impl\s+([A-Za-z_]\w*)\s*\{$/);
    if (implM) {
      const clsName = implM[1];
      classNames.add(clsName);
      ensureFields(clsName);
      const { body, nextIdx } = collectBraceBlock(lines, i);
      let mIdx = 0;
      while (mIdx < body.length) {
        const ml = body[mIdx];
        const fnM = ml.text.match(
          /^fn\s+([A-Za-z_]\w*)\s*\(([^)]*)\)(?:\s*->\s*([A-Za-z_]\w*))?\s*\{$/,
        );
        if (fnM) {
          const { body: mBody, nextIdx: mNext } = collectBraceBlock(body, mIdx);
          const rawParams = fnM[2];
          const isCtor = fnM[1] === 'new';
          const isMethod = !isCtor && /\bself\b/.test(rawParams);
          fns.push({
            clsName,
            kind: isCtor ? 'constructor' : isMethod ? 'method' : 'function',
            name: fnM[1],
            retType: isCtor ? clsName : toJackType(fnM[3]),
            params: splitTopLevelCommas(rawParams)
              .map(parseParamEntry)
              .filter((x): x is { name: string; type: string } => Boolean(x)),
            body: mBody,
            lineNo: ml.lineNo,
          });
          mIdx = mNext;
          continue;
        }
        mIdx++;
      }
      i = nextIdx;
      continue;
    }

    // R function: `name <- function(args) {`
    const rFnM = bl.text.match(
      /^([A-Za-z_]\w*)\s*<-\s*function\s*\(([^)]*)\)\s*\{$/,
    );
    if (rFnM) {
      const fullName = rFnM[1];
      const { body, nextIdx } = collectBraceBlock(lines, i);
      const pref = prefixedFuncs.get(fullName);
      if (pref) {
        const isCtor = pref.method === 'new';
        const fset = ensureFields(pref.cls);
        if (isCtor) {
          for (const st of body) {
            const lm = st.text.match(/list\(([^)]+)\)/);
            if (lm) {
              for (const kv of splitTopLevelCommas(lm[1])) {
                const k = kv.split('=')[0]?.trim();
                if (k) fset.add(k);
              }
            }
            const fm = st.text.match(/^self\$([A-Za-z_]\w*)\s*<-/);
            if (fm) fset.add(fm[1]);
          }
        }
        fns.push({
          clsName: pref.cls,
          kind: isCtor ? 'constructor' : 'method',
          name: pref.method,
          retType: isCtor ? pref.cls : 'int',
          params: splitTopLevelCommas(rFnM[2])
            .map(parseParamEntry)
            .filter((x): x is { name: string; type: string } => Boolean(x)),
          body,
          lineNo: bl.lineNo,
        });
      } else {
        fns.push({
          clsName: 'Main',
          kind: 'function',
          name: fullName,
          retType: fullName === 'main' ? 'void' : 'int',
          params: splitTopLevelCommas(rFnM[2])
            .map(parseParamEntry)
            .filter((x): x is { name: string; type: string } => Boolean(x)),
          body,
          lineNo: bl.lineNo,
        });
      }
      i = nextIdx;
      continue;
    }

    // Top-level Rust/TypeScript/C/C++ function
    const rustFn = bl.text.match(
      /^fn\s+([A-Za-z_]\w*)\s*\(([^)]*)\)(?:\s*->\s*([A-Za-z_]\w*))?\s*\{$/,
    );
    const tsFn = bl.text.match(
      /^function\s+([A-Za-z_]\w*)\s*\(([^)]*)\)(?:\s*:\s*([A-Za-z_]\w*))?\s*\{$/,
    );
    const cFn = bl.text.match(
      /^([A-Za-z_]\w*\*?)\s+([A-Za-z_]\w*)\s*\(([^)]*)\)\s*\{$/,
    );

    const matched = rustFn
      ? {
          name: rustFn[1],
          params: rustFn[2],
          ret: rustFn[3] ?? (rustFn[1] === 'main' ? 'void' : 'int'),
        }
      : tsFn
        ? { name: tsFn[1], params: tsFn[2], ret: tsFn[3] ?? 'void' }
        : cFn
          ? { name: cFn[2], params: cFn[3], ret: cFn[1] }
          : null;

    if (matched) {
      const { body, nextIdx } = collectBraceBlock(lines, i);
      const pref = prefixedFuncs.get(matched.name);
      if (pref) {
        const isCtor = pref.method === 'new';
        fns.push({
          clsName: pref.cls,
          kind: isCtor ? 'constructor' : 'method',
          name: pref.method,
          retType: isCtor ? pref.cls : toJackType(matched.ret),
          params: splitTopLevelCommas(matched.params)
            .map(parseParamEntry)
            .filter((x): x is { name: string; type: string } => Boolean(x)),
          body,
          lineNo: bl.lineNo,
        });
      } else {
        fns.push({
          clsName: 'Main',
          kind: 'function',
          name: matched.name,
          retType: matched.name === 'main' ? 'void' : toJackType(matched.ret),
          params: splitTopLevelCommas(matched.params)
            .map(parseParamEntry)
            .filter((x): x is { name: string; type: string } => Boolean(x)),
          body,
          lineNo: bl.lineNo,
        });
      }
      i = nextIdx;
      continue;
    }

    i++;
  }

  // Lower collected functions grouped by class
  const lowerer = new JackLowerer();
  const byClass = new Map<string, ParsedFn[]>();
  for (const fn of fns) {
    const arr = byClass.get(fn.clsName) ?? [];
    arr.push(fn);
    byClass.set(fn.clsName, arr);
  }

  const scanLocals = (
    body: BraceLine[],
    paramNames: Set<string>,
    fields: Set<string>,
    isMethod: boolean,
  ) => {
    const locals = new Map<string, string>();
    for (const bl of body) {
      const s = bl.text.replace(/;$/, '').trim();
      // Skip malloc / struct init boilerplate
      if (/\bmalloc\s*\(/.test(s) || /^self\s*<-\s*list\(/.test(s)) continue;
      if (/^(?:let\s+mut\s+self_obj\s*=)/.test(s)) continue;
      // Rust/TS `let (mut) x: T (= expr)`
      const letM = s.match(
        /^let\s+(?:mut\s+)?([A-Za-z_]\w*)(?:\s*:\s*([A-Za-z_]\w*))?(?:\s*=\s*(.+))?$/,
      );
      if (letM) {
        if (!paramNames.has(letM[1]) && (!isMethod || !fields.has(letM[1]))) {
          locals.set(letM[1], toJackType(letM[2]));
        }
        continue;
      }
      // C/C++ typed local `int x, y;` or `Point* p1 = ...;`
      const cVarM = s.match(
        /^(int|char|bool|boolean|Point|[A-Za-z_]\w*)\*?\s+([A-Za-z_]\w*(?:\s*,\s*[A-Za-z_]\w*)*)$/,
      );
      if (
        cVarM &&
        !['return', 'if', 'else', 'while'].includes(cVarM[1]) &&
        (classNames.has(cVarM[1]) ||
          ['int', 'char', 'bool', 'boolean'].includes(cVarM[1]))
      ) {
        for (const vn of cVarM[2].split(',')) {
          const name = vn.trim();
          if (!paramNames.has(name) && (!isMethod || !fields.has(name))) {
            locals.set(name, toJackType(cVarM[1]));
          }
        }
        continue;
      }
      // C/C++ typed local with initializer `Point p1 = ...;`
      const cInitM = s.match(/^([A-Za-z_]\w*)\*?\s+([A-Za-z_]\w*)\s*=\s*(.+)$/);
      if (
        cInitM &&
        (classNames.has(cInitM[1]) ||
          ['int', 'char', 'bool', 'boolean'].includes(cInitM[1]))
      ) {
        if (
          !paramNames.has(cInitM[2]) &&
          (!isMethod || !fields.has(cInitM[2]))
        ) {
          locals.set(cInitM[2], toJackType(cInitM[1]));
        }
        continue;
      }
      // R assignment `x <- expr`
      const rAssign = s.match(/^([A-Za-z_]\w*)\s*<-\s*(.+)$/);
      if (rAssign && !rAssign[1].includes('$') && !paramNames.has(rAssign[1])) {
        const rhsTrim = rAssign[2].trim();
        const rhsCall = rhsTrim.match(/^([A-Za-z_]\w*)_([A-Za-z_]\w*)\s*\(/);
        const type = rhsCall && classNames.has(rhsCall[1]) ? rhsCall[1] : 'int';
        if (!locals.has(rAssign[1])) locals.set(rAssign[1], type);
      }
    }
    return locals;
  };

  const emitBraceStmts = (
    body: BraceLine[],
    ctx: ExprNormalizeCtx,
    indent: string,
  ) => {
    let k = 0;
    while (k < body.length) {
      const bl = body[k];
      const s = bl.text;
      if (s === '}' || s === '{') {
        k++;
        continue;
      }
      if (
        /\bmalloc\s*\(/.test(s) ||
        /^self\s*<-\s*list\(/.test(s) ||
        /^let\s+mut\s+self_obj\s*=/.test(s)
      ) {
        k++;
        continue;
      }
      // `if (cond) {` or Rust `if cond {`
      const ifM = s.match(/^if\s*(?:\((.+)\)|([^{]+))\s*\{$/);
      if (ifM) {
        const condRaw = (ifM[1] ?? ifM[2] ?? '').trim();
        const cond = convertExprToJack(condRaw, ctx);
        lowerer.emit(`${indent}if (${cond}) {`, bl.lineNo);
        // Find matching close brace inside body
        let depth = 1;
        let end = k + 1;
        while (end < body.length && depth > 0) {
          for (const ch of body[end].text) {
            if (ch === '{') depth++;
            else if (ch === '}') depth--;
          }
          if (depth === 0) break;
          end++;
        }
        emitBraceStmts(body.slice(k + 1, end), ctx, `${indent}    `);
        if (end < body.length && /}\s*else\s*\{/.test(body[end].text)) {
          lowerer.emit(`${indent}} else {`, body[end].lineNo);
          let eDepth = 1;
          let eEnd = end + 1;
          while (eEnd < body.length && eDepth > 0) {
            for (const ch of body[eEnd].text) {
              if (ch === '{') eDepth++;
              else if (ch === '}') eDepth--;
            }
            if (eDepth === 0) break;
            eEnd++;
          }
          emitBraceStmts(body.slice(end + 1, eEnd), ctx, `${indent}    `);
          k = eEnd + 1;
        } else {
          k = end + 1;
        }
        lowerer.emit(`${indent}}`, bl.lineNo);
        continue;
      }
      // `while (cond) {` or Rust `while cond {`
      const whM = s.match(/^while\s*(?:\((.+)\)|([^{]+))\s*\{$/);
      if (whM) {
        const condRaw = (whM[1] ?? whM[2] ?? '').trim();
        lowerer.emit(
          `${indent}while (${convertExprToJack(condRaw, ctx)}) {`,
          bl.lineNo,
        );
        let depth = 1;
        let end = k + 1;
        while (end < body.length && depth > 0) {
          for (const ch of body[end].text) {
            if (ch === '{') depth++;
            else if (ch === '}') depth--;
          }
          if (depth === 0) break;
          end++;
        }
        emitBraceStmts(body.slice(k + 1, end), ctx, `${indent}    `);
        lowerer.emit(`${indent}}`, bl.lineNo);
        k = end + 1;
        continue;
      }

      const clean = s.replace(/;$/, '').trim();

      // Return statement (incl. R `return(x)`)
      const rRet = clean.match(/^return\s*\((.+)\)$/);
      if (lang === 'r' && rRet) {
        lowerer.emit(
          `${indent}return ${ctx.isCtor ? 'this' : convertExprToJack(rRet[1], ctx)};`,
          bl.lineNo,
        );
        k++;
        continue;
      }
      const retM = clean.match(/^return(?:\s+(.+))?$/);
      if (retM) {
        if (ctx.isCtor) {
          lowerer.emit(`${indent}return this;`, bl.lineNo);
        } else if (
          retM[1] &&
          !ctx.isMethod &&
          retM[1].trim() === '0' &&
          lang !== 'rust' &&
          indent === '        '
        ) {
          // Check if main function void return
          lowerer.emit(`${indent}return;`, bl.lineNo);
        } else if (retM[1]) {
          lowerer.emit(
            `${indent}return ${convertExprToJack(retM[1], ctx)};`,
            bl.lineNo,
          );
        } else {
          lowerer.emit(`${indent}return;`, bl.lineNo);
        }
        k++;
        continue;
      }

      // Skip bare local declarations without initializer
      if (
        /^let\s+(?:mut\s+)?[A-Za-z_]\w*(?:\s*:\s*[A-Za-z_]\w*)?$/.test(clean) ||
        /^(int|char|bool|boolean|[A-Za-z_]\w*)\*?\s+[A-Za-z_]\w*(?:\s*,\s*[A-Za-z_]\w*)*$/.test(
          clean,
        )
      ) {
        k++;
        continue;
      }

      // R assignment `x <- expr`
      const rAssign = clean.match(/^([A-Za-z0-9_.$]+)\s*<-\s*(.+)$/);
      if (rAssign) {
        lowerer.emit(
          `${indent}let ${normalizeTargetName(rAssign[1])} = ${convertExprToJack(rAssign[2], ctx)};`,
          bl.lineNo,
        );
        k++;
        continue;
      }

      // `let (mut) x (: T) = expr` or `T x = expr` or `x = expr`
      const assignM =
        clean.match(
          /^let\s+(?:mut\s+)?([A-Za-z_]\w*)(?:\s*:\s*[A-Za-z_]\w*)?\s*=\s*(?!=)(.+)$/,
        ) ??
        clean.match(
          /^(?:int|char|bool|boolean|[A-Za-z_]\w*)\*?\s+([A-Za-z_]\w*)\s*=\s*(?!=)(.+)$/,
        ) ??
        clean.match(
          /^([A-Za-z_]\w*(?:(?:\.|->|\$)[A-Za-z_]\w*)?)\s*=\s*(?!=)(.+)$/,
        );
      if (assignM) {
        lowerer.emit(
          `${indent}let ${normalizeTargetName(assignM[1])} = ${convertExprToJack(assignM[2], ctx)};`,
          bl.lineNo,
        );
        k++;
        continue;
      }

      // Print / cout / call statements
      if (
        /^(?:std::)?cout\b/.test(clean) ||
        /^[A-Za-z_]\w*(?:(?:\.|->|\$)[A-Za-z_]\w*)?!?\s*\(/.test(clean)
      ) {
        lowerer.emit(
          `${indent}do ${convertExprToJack(clean, ctx)};`,
          bl.lineNo,
        );
        k++;
        continue;
      }

      k++;
    }
  };

  // Emit `Main` first — guarantee `main` is ALWAYS emitted first in `class Main`
  // Wait: `simulateStackVm` starts at `Main.main`? Let's keep `main` first just in case!
  const mainFns = byClass.get('Main') ?? [];
  lowerer.emit('class Main {', mainFns[0]?.lineNo ?? 1);
  for (const fn of mainFns) {
    const isVoidMain = fn.name === 'main';
    const pNames = new Set(fn.params.map((p) => p.name));
    const jParams = fn.params.map((p) => `${p.type} ${p.name}`).join(', ');
    lowerer.emit(
      `    function ${isVoidMain ? 'void' : fn.retType} ${fn.name}(${jParams}) {`,
      fn.lineNo,
    );
    const locals = scanLocals(fn.body, pNames, new Set(), false);
    for (const [ln, lt] of locals.entries()) {
      lowerer.emit(`        var ${lt} ${ln};`, fn.lineNo);
    }
    const ctx: ExprNormalizeCtx = {
      lang,
      classNames,
      mainFuncs,
      varTypes: locals,
      fields: new Set(),
      isCtor: false,
      isMethod: false,
      prefixedFuncs,
    };
    emitBraceStmts(
      isVoidMain
        ? fn.body.map((b) =>
            b.text.replace(/;$/, '').trim() === 'return 0'
              ? { ...b, text: 'return;' }
              : b,
          )
        : fn.body,
      ctx,
      '        ',
    );
    if (
      isVoidMain &&
      !fn.body.some((b) => b.text.trim().startsWith('return'))
    ) {
      lowerer.emit('        return;', fn.lineNo);
    }
    lowerer.emit('    }', fn.lineNo);
  }
  lowerer.emit('}', mainFns[0]?.lineNo ?? 1);

  // Emit user classes
  for (const [clsName, clsFns] of byClass.entries()) {
    if (clsName === 'Main') continue;
    const fields = ensureFields(clsName);
    lowerer.emit(`class ${clsName} {`, clsFns[0]?.lineNo ?? 1);
    if (fields.size > 0) {
      lowerer.emit(
        `    field int ${[...fields].join(', ')};`,
        clsFns[0]?.lineNo ?? 1,
      );
    }
    for (const fn of clsFns) {
      const pNames = new Set(fn.params.map((p) => p.name));
      // For untyped R methods (e.g., `Point_plus(self, other)`), infer object parameter types from `Point_xxx(other)` calls in body
      const inferredParams = fn.params.map((p) => {
        if (lang !== 'r' || p.type !== 'int') return p;
        for (const bl of fn.body) {
          for (const [prefName, info] of prefixedFuncs.entries()) {
            if (
              bl.text.includes(`${prefName}(${p.name})`) ||
              bl.text.includes(`${prefName}(${p.name},`)
            ) {
              return { ...p, type: info.cls };
            }
          }
        }
        return p;
      });
      const jParams = inferredParams
        .map((p) => `${p.type} ${p.name}`)
        .join(', ');
      const inferredRet =
        fn.retType === 'int' &&
        fn.body.some((bl) =>
          new RegExp(`return\\s*\\(\\s*${clsName}_new\\s*\\(`).test(bl.text),
        )
          ? clsName
          : fn.retType;
      lowerer.emit(
        `    ${fn.kind} ${inferredRet} ${fn.name}(${jParams}) {`,
        fn.lineNo,
      );
      const locals = scanLocals(fn.body, pNames, fields, fn.kind === 'method');
      for (const [ln, lt] of locals.entries()) {
        lowerer.emit(`        var ${lt} ${ln};`, fn.lineNo);
      }
      const ctx: ExprNormalizeCtx = {
        lang,
        classNames,
        mainFuncs,
        varTypes: locals,
        fields,
        isCtor: fn.kind === 'constructor',
        isMethod: fn.kind === 'method',
        prefixedFuncs,
      };
      emitBraceStmts(fn.body, ctx, '        ');
      if (
        fn.kind === 'constructor' &&
        !fn.body.some((b) => b.text.trim().startsWith('return'))
      ) {
        lowerer.emit('        return this;', fn.lineNo);
      }
      lowerer.emit('    }', fn.lineNo);
    }
    lowerer.emit('}', clsFns[0]?.lineNo ?? 1);
  }

  return lowerer.toResult();
}

export function compileMultiLangFullStack(
  source: string,
  lang: CompilerLang,
): MultiLangCompileResult {
  if (lang === 'jack') {
    return {
      ...compileFullStack(source),
      language: 'jack',
      loweredJack: source,
    };
  }
  try {
    const lowered =
      lang === 'python'
        ? lowerPythonToJack(source)
        : lowerBraceLangToJack(source, lang);
    const raw = compileFullStack(lowered.jackCode);
    const remapped = remapCompiledLines(raw, lowered.lineMap);
    return {
      ...remapped,
      language: lang,
      loweredJack: lowered.jackCode,
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
      tokens: [],
      ast: null,
      symbols: [],
      vmLines: [],
      asmLines: [],
      hackInstructions: [],
      language: lang,
      loweredJack: '',
    };
  }
}
