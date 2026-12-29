// Pure TypeScript Full-Stack Compiler (Mini-Jack -> Tokens -> Recursive-Descent AST -> Symbol Tables
// -> Stack VM IR -> Hack Assembly -> 16-bit Binary) + Interactive Stack-Frame VM Runtime.

import { assembleHack, type HackDecodedInstruction } from './hack-cpu';

export type JackTokenKind = 'keyword' | 'symbol' | 'intConst' | 'identifier';

export interface JackToken {
  kind: JackTokenKind;
  value: string;
  line: number;
}

export interface AstNode {
  id: string;
  kind: string;
  label: string;
  sourceLine: number;
  children: AstNode[];
}

export interface SymbolEntry {
  scope: string;
  name: string;
  type: string;
  kind: 'static' | 'field' | 'argument' | 'local';
  index: number;
}

export interface VmInstruction {
  index: number;
  text: string;
  op: string;
  arg1?: string;
  arg2?: number;
  sourceLine: number;
  comment?: string;
}

export interface AsmMappedLine {
  asmIndex: number;
  romPc: number | null; // null for (LABEL) or comments
  text: string;
  binary: string | null;
  vmIndex: number;
  sourceLine: number;
}

export interface FullStackCompileResult {
  ok: boolean;
  error?: string;
  tokens: JackToken[];
  ast: AstNode | null;
  symbols: SymbolEntry[];
  vmLines: VmInstruction[];
  asmLines: AsmMappedLine[];
  hackInstructions: HackDecodedInstruction[];
}

export interface VmCallFrame {
  funcName: string;
  returnAddr: number;
  savedLcl: number;
  savedArg: number;
  savedThis: number;
  savedThat: number;
  argCount: number;
  localCount: number;
}

export interface StackVmStepSnapshot {
  step: number;
  vmIndex: number;
  vmText: string;
  sourceLine: number;
  sp: number;
  lcl: number;
  arg: number;
  thisPtr: number;
  thatPtr: number;
  stack: Array<{ addr: number; value: number; tag?: string }>;
  locals: Array<{ idx: number; value: number }>;
  args: Array<{ idx: number; value: number }>;
  statics: Array<{ idx: number; value: number }>;
  heap: Array<{ addr: number; value: number }>;
  frames: VmCallFrame[];
  outputs: string[];
  note: string;
}

export interface FullStackPreset {
  id: string;
  title: string;
  badge: string;
  description: string;
  code: string;
}

const KEYWORDS = new Set([
  'class',
  'constructor',
  'function',
  'method',
  'field',
  'static',
  'var',
  'int',
  'char',
  'boolean',
  'void',
  'true',
  'false',
  'null',
  'this',
  'let',
  'do',
  'if',
  'else',
  'while',
  'return',
]);

const SYMBOLS = new Set([
  '{',
  '}',
  '(',
  ')',
  '[',
  ']',
  '.',
  ',',
  ';',
  '+',
  '-',
  '*',
  '/',
  '&',
  '|',
  '<',
  '>',
  '=',
  '~',
  '^',
  '#',
]);

export function tokenizeJack(source: string): JackToken[] {
  const tokens: JackToken[] = [];
  let i = 0;
  let line = 1;
  const n = source.length;

  while (i < n) {
    const ch = source[i];
    if (ch === '\n') {
      line++;
      i++;
      continue;
    }
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    // Line comment
    if (ch === '/' && source[i + 1] === '/') {
      while (i < n && source[i] !== '\n') i++;
      continue;
    }
    // Block comment
    if (ch === '/' && source[i + 1] === '*') {
      i += 2;
      while (i < n && !(source[i] === '*' && source[i + 1] === '/')) {
        if (source[i] === '\n') line++;
        i++;
      }
      i += 2;
      continue;
    }
    if (SYMBOLS.has(ch)) {
      tokens.push({ kind: 'symbol', value: ch, line });
      i++;
      continue;
    }
    if (/[0-9]/.test(ch)) {
      let num = '';
      while (i < n && /[0-9]/.test(source[i])) num += source[i++];
      tokens.push({ kind: 'intConst', value: num, line });
      continue;
    }
    if (/[A-Za-z_]/.test(ch)) {
      let id = '';
      while (i < n && /[A-Za-z0-9_]/.test(source[i])) id += source[i++];
      tokens.push({
        kind: KEYWORDS.has(id) ? 'keyword' : 'identifier',
        value: id,
        line,
      });
      continue;
    }
    throw new Error(`第 ${line} 行：无法识别的字符 "${ch}"`);
  }
  return tokens;
}

class JackCompilerCore {
  private pos = 0;
  private nodeSeq = 0;
  private labelSeq = 0;
  private currentClass = 'Main';
  private classSym = new Map<string, SymbolEntry>();
  private subSym = new Map<string, SymbolEntry>();
  public readonly allSymbols: SymbolEntry[] = [];
  public readonly vmLines: VmInstruction[] = [];

  constructor(private readonly tokens: JackToken[]) {}

  private peek(offset = 0): JackToken | undefined {
    return this.tokens[this.pos + offset];
  }

  private next(): JackToken {
    const t = this.tokens[this.pos++];
    if (!t) throw new Error('代码意外提前结束');
    return t;
  }

  private expect(val?: string, kind?: JackTokenKind): JackToken {
    const t = this.next();
    if (val !== undefined && t.value !== val) {
      throw new Error(`第 ${t.line} 行：期望 "${val}"，但读取到 "${t.value}"`);
    }
    if (kind !== undefined && t.kind !== kind) {
      throw new Error(`第 ${t.line} 行：期望 ${kind}，但读取到 "${t.value}"`);
    }
    return t;
  }

  private mkNode(
    kind: string,
    label: string,
    sourceLine: number,
    children: AstNode[] = [],
  ): AstNode {
    return { id: `n${++this.nodeSeq}`, kind, label, sourceLine, children };
  }

  private emit(
    op: string,
    sourceLine: number,
    arg1?: string,
    arg2?: number,
    comment?: string,
  ) {
    const text =
      arg1 !== undefined && arg2 !== undefined
        ? `${op} ${arg1} ${arg2}`
        : arg1 !== undefined
          ? `${op} ${arg1}`
          : op;
    this.vmLines.push({
      index: this.vmLines.length,
      text,
      op,
      arg1,
      arg2,
      sourceLine,
      comment,
    });
  }

  private defineSymbol(
    scope: string,
    name: string,
    type: string,
    kind: SymbolEntry['kind'],
  ) {
    const map =
      kind === 'static' || kind === 'field' ? this.classSym : this.subSym;
    let index = 0;
    for (const e of map.values()) {
      if (e.kind === kind) index++;
    }
    const entry: SymbolEntry = { scope, name, type, kind, index };
    map.set(name, entry);
    this.allSymbols.push(entry);
  }

  private lookup(name: string): SymbolEntry | undefined {
    return this.subSym.get(name) ?? this.classSym.get(name);
  }

  private segOf(kind: SymbolEntry['kind']): string {
    return kind === 'field' ? 'this' : kind;
  }

  public compileProgram(): AstNode {
    const classes: AstNode[] = [];
    while (this.peek()) {
      classes.push(this.compileClass());
    }
    return this.mkNode(
      'Program',
      `Program (${classes.length} classes)`,
      1,
      classes,
    );
  }

  private compileClass(): AstNode {
    const kw = this.expect('class');
    const nameTok = this.expect(undefined, 'identifier');
    this.currentClass = nameTok.value;
    this.classSym.clear();
    this.expect('{');

    const children: AstNode[] = [];
    while (
      this.peek() &&
      (this.peek()!.value === 'static' || this.peek()!.value === 'field')
    ) {
      children.push(this.compileClassVarDec());
    }
    while (
      this.peek() &&
      ['constructor', 'function', 'method'].includes(this.peek()!.value)
    ) {
      children.push(this.compileSubroutine());
    }
    this.expect('}');
    return this.mkNode('Class', `class ${nameTok.value}`, kw.line, children);
  }

  private compileClassVarDec(): AstNode {
    const kindTok = this.next();
    const typeTok = this.next();
    const names: string[] = [];
    while (true) {
      const id = this.expect(undefined, 'identifier');
      names.push(id.value);
      this.defineSymbol(
        this.currentClass,
        id.value,
        typeTok.value,
        kindTok.value as 'static' | 'field',
      );
      if (this.peek()?.value === ',') this.next();
      else break;
    }
    this.expect(';');
    return this.mkNode(
      'ClassVar',
      `${kindTok.value} ${typeTok.value} ${names.join(', ')}`,
      kindTok.line,
    );
  }

  private compileSubroutine(): AstNode {
    const kindTok = this.next(); // constructor | function | method
    const retTok = this.next();
    const nameTok = this.expect(undefined, 'identifier');
    const fullName = `${this.currentClass}.${nameTok.value}`;
    this.subSym.clear();

    if (kindTok.value === 'method') {
      this.defineSymbol(fullName, 'this', this.currentClass, 'argument');
    }

    this.expect('(');
    const paramLabels: string[] = [];
    while (this.peek() && this.peek()!.value !== ')') {
      const pType = this.next();
      const pName = this.expect(undefined, 'identifier');
      this.defineSymbol(fullName, pName.value, pType.value, 'argument');
      paramLabels.push(`${pType.value} ${pName.value}`);
      if (this.peek()?.value === ',') this.next();
    }
    this.expect(')');
    this.expect('{');

    const varNodes: AstNode[] = [];
    while (this.peek()?.value === 'var') {
      const vKw = this.next();
      const vType = this.next();
      const vNames: string[] = [];
      while (true) {
        const vn = this.expect(undefined, 'identifier');
        vNames.push(vn.value);
        this.defineSymbol(fullName, vn.value, vType.value, 'local');
        if (this.peek()?.value === ',') this.next();
        else break;
      }
      this.expect(';');
      varNodes.push(
        this.mkNode(
          'VarDec',
          `var ${vType.value} ${vNames.join(', ')}`,
          vKw.line,
        ),
      );
    }

    const nLocals = [...this.subSym.values()].filter(
      (e) => e.kind === 'local',
    ).length;
    this.emit(
      'function',
      kindTok.line,
      fullName,
      nLocals,
      `${kindTok.value} ${fullName}`,
    );

    if (kindTok.value === 'constructor') {
      const nFields = [...this.classSym.values()].filter(
        (e) => e.kind === 'field',
      ).length;
      this.emit(
        'push',
        kindTok.line,
        'constant',
        Math.max(1, nFields),
        '分配对象字段空间',
      );
      this.emit('call', kindTok.line, 'Memory.alloc', 1);
      this.emit('pop', kindTok.line, 'pointer', 0, '设置 this 指向新对象');
    } else if (kindTok.value === 'method') {
      this.emit('push', kindTok.line, 'argument', 0, '加载隐式 this');
      this.emit('pop', kindTok.line, 'pointer', 0);
    }

    const stmts = this.compileStatements();
    this.expect('}');

    return this.mkNode(
      'Subroutine',
      `${kindTok.value} ${retTok.value} ${nameTok.value}(${paramLabels.join(', ')})`,
      kindTok.line,
      [...varNodes, ...stmts],
    );
  }

  private compileStatements(): AstNode[] {
    const out: AstNode[] = [];
    while (
      this.peek() &&
      ['let', 'if', 'while', 'do', 'return'].includes(this.peek()!.value)
    ) {
      const v = this.peek()!.value;
      if (v === 'let') out.push(this.compileLet());
      else if (v === 'if') out.push(this.compileIf());
      else if (v === 'while') out.push(this.compileWhile());
      else if (v === 'do') out.push(this.compileDo());
      else if (v === 'return') out.push(this.compileReturn());
    }
    return out;
  }

  private compileLet(): AstNode {
    const kw = this.expect('let');
    const id = this.expect(undefined, 'identifier');
    const sym = this.lookup(id.value);
    if (!sym) throw new Error(`第 ${id.line} 行：未声明变量 "${id.value}"`);

    const children: AstNode[] = [];
    let isArr = false;
    if (this.peek()?.value === '[') {
      isArr = true;
      this.next();
      this.emit('push', kw.line, this.segOf(sym.kind), sym.index);
      children.push(this.compileExpression());
      this.expect(']');
      this.emit('add', kw.line);
    }
    this.expect('=');
    const rhs = this.compileExpression();
    children.push(rhs);
    this.expect(';');

    if (isArr) {
      this.emit('pop', kw.line, 'temp', 0);
      this.emit('pop', kw.line, 'pointer', 1);
      this.emit('push', kw.line, 'temp', 0);
      this.emit('pop', kw.line, 'that', 0);
    } else {
      this.emit(
        'pop',
        kw.line,
        this.segOf(sym.kind),
        sym.index,
        `写入 ${id.value}`,
      );
    }
    return this.mkNode(
      'LetStmt',
      `let ${id.value}${isArr ? '[...]' : ''} = ...`,
      kw.line,
      children,
    );
  }

  private compileIf(): AstNode {
    const kw = this.expect('if');
    const id = ++this.labelSeq;
    const lblElse = `IF_FALSE_${id}`;
    const lblEnd = `IF_END_${id}`;

    this.expect('(');
    const cond = this.compileExpression();
    this.expect(')');
    this.emit('not', kw.line);
    this.emit('if-goto', kw.line, lblElse);

    this.expect('{');
    const thenStmts = this.compileStatements();
    this.expect('}');

    const children = [
      this.mkNode('Cond', 'condition', cond.sourceLine, [cond]),
      this.mkNode('Then', 'then', kw.line, thenStmts),
    ];

    if (this.peek()?.value === 'else') {
      const eKw = this.next();
      this.emit('goto', eKw.line, lblEnd);
      this.emit('label', eKw.line, lblElse);
      this.expect('{');
      const elseStmts = this.compileStatements();
      this.expect('}');
      this.emit('label', eKw.line, lblEnd);
      children.push(this.mkNode('Else', 'else', eKw.line, elseStmts));
    } else {
      this.emit('label', kw.line, lblElse);
    }
    return this.mkNode('IfStmt', 'if (...)', kw.line, children);
  }

  private compileWhile(): AstNode {
    const kw = this.expect('while');
    const id = ++this.labelSeq;
    const lblExp = `WHILE_EXP_${id}`;
    const lblEnd = `WHILE_END_${id}`;

    this.emit('label', kw.line, lblExp);
    this.expect('(');
    const cond = this.compileExpression();
    this.expect(')');
    this.emit('not', kw.line);
    this.emit('if-goto', kw.line, lblEnd);

    this.expect('{');
    const body = this.compileStatements();
    this.expect('}');
    this.emit('goto', kw.line, lblExp);
    this.emit('label', kw.line, lblEnd);

    return this.mkNode('WhileStmt', 'while (...)', kw.line, [
      this.mkNode('Cond', 'condition', cond.sourceLine, [cond]),
      ...body,
    ]);
  }

  private compileDo(): AstNode {
    const kw = this.expect('do');
    const call = this.compileSubroutineCall();
    this.expect(';');
    this.emit('pop', kw.line, 'temp', 0, '丢弃 void 返回值');
    return this.mkNode('DoStmt', `do ${call.label}`, kw.line, [call]);
  }

  private compileReturn(): AstNode {
    const kw = this.expect('return');
    const children: AstNode[] = [];
    if (this.peek()?.value !== ';') {
      children.push(this.compileExpression());
    } else {
      this.emit('push', kw.line, 'constant', 0);
    }
    this.expect(';');
    this.emit('return', kw.line);
    return this.mkNode('ReturnStmt', 'return', kw.line, children);
  }

  private compileExpression(): AstNode {
    let left = this.compileTerm();
    const binOps: Record<string, string> = {
      '+': 'add',
      '-': 'sub',
      '&': 'and',
      '|': 'or',
      '<': 'lt',
      '>': 'gt',
      '=': 'eq',
      '*': 'call Math.multiply 2',
      '/': 'call Math.divide 2',
    };
    while (this.peek() && this.peek()!.value in binOps) {
      const op = this.next();
      const right = this.compileTerm();
      const vmCmd = binOps[op.value];
      if (vmCmd.startsWith('call ')) {
        const [, fn, n] = vmCmd.split(' ');
        this.emit('call', op.line, fn, Number(n));
      } else {
        this.emit(vmCmd, op.line);
      }
      left = this.mkNode('BinaryOp', `(${op.value})`, op.line, [left, right]);
    }
    return left;
  }

  private compileTerm(): AstNode {
    const t = this.peek();
    if (!t) throw new Error('表达式意外结束');

    if (t.kind === 'intConst') {
      this.next();
      this.emit('push', t.line, 'constant', Number(t.value));
      return this.mkNode('IntConst', t.value, t.line);
    }
    if (t.value === 'true' || t.value === 'false' || t.value === 'null') {
      this.next();
      this.emit('push', t.line, 'constant', 0);
      if (t.value === 'true') this.emit('not', t.line);
      return this.mkNode('KeywordConst', t.value, t.line);
    }
    if (t.value === 'this') {
      this.next();
      this.emit('push', t.line, 'pointer', 0);
      return this.mkNode('KeywordConst', 'this', t.line);
    }
    if (t.value === '(') {
      this.next();
      const inner = this.compileExpression();
      this.expect(')');
      return inner;
    }
    if (['-', '~', '^', '#'].includes(t.value)) {
      this.next();
      const sub = this.compileTerm();
      const map: Record<string, string> = {
        '-': 'neg',
        '~': 'not',
        '^': 'shiftleft',
        '#': 'shiftright',
      };
      this.emit(map[t.value], t.line);
      return this.mkNode('UnaryOp', t.value, t.line, [sub]);
    }
    if (t.kind === 'identifier') {
      const nextVal = this.peek(1)?.value;
      if (nextVal === '(' || nextVal === '.') {
        return this.compileSubroutineCall();
      }
      const id = this.next();
      const sym = this.lookup(id.value);
      if (!sym) throw new Error(`第 ${id.line} 行：未声明标识符 "${id.value}"`);
      if (this.peek()?.value === '[') {
        this.next();
        this.emit('push', id.line, this.segOf(sym.kind), sym.index);
        const idxExpr = this.compileExpression();
        this.expect(']');
        this.emit('add', id.line);
        this.emit('pop', id.line, 'pointer', 1);
        this.emit('push', id.line, 'that', 0);
        return this.mkNode('ArrayAccess', `${id.value}[...]`, id.line, [
          idxExpr,
        ]);
      }
      this.emit('push', id.line, this.segOf(sym.kind), sym.index);
      return this.mkNode(
        'VarRef',
        `${id.value} (${sym.kind}#${sym.index})`,
        id.line,
      );
    }
    throw new Error(`第 ${t.line} 行：无法解析表达式项 "${t.value}"`);
  }

  private compileSubroutineCall(): AstNode {
    const first = this.expect(undefined, 'identifier');
    let targetName = first.value;
    let nArgs = 0;

    if (this.peek()?.value === '.') {
      this.next();
      const methodTok = this.expect(undefined, 'identifier');
      const sym = this.lookup(first.value);
      if (sym) {
        // Object method call: push object pointer as arg 0
        this.emit(
          'push',
          first.line,
          this.segOf(sym.kind),
          sym.index,
          `对象 ${first.value}`,
        );
        targetName = `${sym.type}.${methodTok.value}`;
        nArgs = 1;
      } else {
        targetName = `${first.value}.${methodTok.value}`;
      }
    } else {
      // Implicit this.method()
      this.emit('push', first.line, 'pointer', 0);
      targetName = `${this.currentClass}.${first.value}`;
      nArgs = 1;
    }

    this.expect('(');
    const argNodes: AstNode[] = [];
    while (this.peek() && this.peek()!.value !== ')') {
      argNodes.push(this.compileExpression());
      nArgs++;
      if (this.peek()?.value === ',') this.next();
    }
    this.expect(')');
    this.emit('call', first.line, targetName, nArgs);
    return this.mkNode(
      'Call',
      `${targetName}(${nArgs} args)`,
      first.line,
      argNodes,
    );
  }
}

// ── VM IR -> Hack Assembly Translator (Project 07 + 08) ──────────────────────

function translateVmToHackAsm(vmLines: VmInstruction[]): {
  asmLines: AsmMappedLine[];
  rawAsmSource: string;
} {
  const raw: Array<{ text: string; vmIndex: number; sourceLine: number }> = [];
  let cmpId = 0;
  let retId = 0;

  const pushAsm = (vmIdx: number, srcLine: number, lines: string[]) => {
    for (const l of lines)
      raw.push({ text: l, vmIndex: vmIdx, sourceLine: srcLine });
  };

  const pushD = ['@SP', 'A=M', 'M=D', '@SP', 'M=M+1'];
  const popToD = ['@SP', 'AM=M-1', 'D=M'];

  const segBase: Record<string, string> = {
    local: 'LCL',
    argument: 'ARG',
    this: 'THIS',
    that: 'THAT',
  };

  for (const v of vmLines) {
    const i = v.index;
    const ln = v.sourceLine;
    if (v.op === 'push' && v.arg1 !== undefined && v.arg2 !== undefined) {
      if (v.arg1 === 'constant') {
        pushAsm(i, ln, [`@${v.arg2}`, 'D=A', ...pushD]);
      } else if (v.arg1 in segBase) {
        pushAsm(i, ln, [
          `@${v.arg2}`,
          'D=A',
          `@${segBase[v.arg1]}`,
          'A=D+M',
          'D=M',
          ...pushD,
        ]);
      } else if (v.arg1 === 'temp') {
        pushAsm(i, ln, [`@R${5 + v.arg2}`, 'D=M', ...pushD]);
      } else if (v.arg1 === 'pointer') {
        pushAsm(i, ln, [`@${v.arg2 === 0 ? 'THIS' : 'THAT'}`, 'D=M', ...pushD]);
      } else if (v.arg1 === 'static') {
        pushAsm(i, ln, [`@STATIC.${v.arg2}`, 'D=M', ...pushD]);
      }
    } else if (v.op === 'pop' && v.arg1 !== undefined && v.arg2 !== undefined) {
      if (v.arg1 in segBase) {
        pushAsm(i, ln, [
          `@${v.arg2}`,
          'D=A',
          `@${segBase[v.arg1]}`,
          'D=D+M',
          '@R13',
          'M=D',
          ...popToD,
          '@R13',
          'A=M',
          'M=D',
        ]);
      } else if (v.arg1 === 'temp') {
        pushAsm(i, ln, [...popToD, `@R${5 + v.arg2}`, 'M=D']);
      } else if (v.arg1 === 'pointer') {
        pushAsm(i, ln, [
          ...popToD,
          `@${v.arg2 === 0 ? 'THIS' : 'THAT'}`,
          'M=D',
        ]);
      } else if (v.arg1 === 'static') {
        pushAsm(i, ln, [...popToD, `@STATIC.${v.arg2}`, 'M=D']);
      }
    } else if (
      v.op === 'add' ||
      v.op === 'sub' ||
      v.op === 'and' ||
      v.op === 'or'
    ) {
      const sym =
        v.op === 'add'
          ? 'M+D'
          : v.op === 'sub'
            ? 'M-D'
            : v.op === 'and'
              ? 'D&M'
              : 'D|M';
      pushAsm(i, ln, [...popToD, 'A=A-1', `M=${sym}`]);
    } else if (v.op === 'neg' || v.op === 'not') {
      pushAsm(i, ln, ['@SP', 'A=M-1', v.op === 'neg' ? 'M=-M' : 'M=!M']);
    } else if (v.op === 'shiftleft' || v.op === 'shiftright') {
      pushAsm(i, ln, [
        '@SP',
        'A=M-1',
        v.op === 'shiftleft' ? 'M=M<<' : 'M=M>>',
      ]);
    } else if (v.op === 'eq' || v.op === 'gt' || v.op === 'lt') {
      const id = ++cmpId;
      const jmp = v.op === 'eq' ? 'JEQ' : v.op === 'gt' ? 'JGT' : 'JLT';
      pushAsm(i, ln, [
        ...popToD,
        'A=A-1',
        'D=M-D',
        `@CMP_T_${id}`,
        `D;${jmp}`,
        '@SP',
        'A=M-1',
        'M=0',
        `@CMP_E_${id}`,
        '0;JMP',
        `(CMP_T_${id})`,
        '@SP',
        'A=M-1',
        'M=-1',
        `(CMP_E_${id})`,
      ]);
    } else if (v.op === 'label' && v.arg1) {
      pushAsm(i, ln, [`(${v.arg1})`]);
    } else if (v.op === 'goto' && v.arg1) {
      pushAsm(i, ln, [`@${v.arg1}`, '0;JMP']);
    } else if (v.op === 'if-goto' && v.arg1) {
      pushAsm(i, ln, [...popToD, `@${v.arg1}`, 'D;JNE']);
    } else if (v.op === 'function' && v.arg1) {
      const initLocals: string[] = [`(${v.arg1})`];
      for (let k = 0; k < (v.arg2 ?? 0); k++) {
        initLocals.push('@0', 'D=A', ...pushD);
      }
      pushAsm(i, ln, initLocals);
    } else if (v.op === 'call' && v.arg1) {
      const rLbl = `RET_${v.arg1}_${++retId}`;
      const nArgs = v.arg2 ?? 0;
      pushAsm(i, ln, [
        `@${rLbl}`,
        'D=A',
        ...pushD,
        '@LCL',
        'D=M',
        ...pushD,
        '@ARG',
        'D=M',
        ...pushD,
        '@THIS',
        'D=M',
        ...pushD,
        '@THAT',
        'D=M',
        ...pushD,
        '@SP',
        'D=M',
        `@${nArgs + 5}`,
        'D=D-A',
        '@ARG',
        'M=D',
        '@SP',
        'D=M',
        '@LCL',
        'M=D',
        `@${v.arg1}`,
        '0;JMP',
        `(${rLbl})`,
      ]);
    } else if (v.op === 'return') {
      pushAsm(i, ln, [
        '@LCL',
        'D=M',
        '@R13',
        'M=D',
        '@5',
        'A=D-A',
        'D=M',
        '@R14',
        'M=D',
        ...popToD,
        '@ARG',
        'A=M',
        'M=D',
        '@ARG',
        'D=M+1',
        '@SP',
        'M=D',
        '@R13',
        'AM=M-1',
        'D=M',
        '@THAT',
        'M=D',
        '@R13',
        'AM=M-1',
        'D=M',
        '@THIS',
        'M=D',
        '@R13',
        'AM=M-1',
        'D=M',
        '@ARG',
        'M=D',
        '@R13',
        'AM=M-1',
        'D=M',
        '@LCL',
        'M=D',
        '@R14',
        'A=M',
        '0;JMP',
      ]);
    }
  }

  const rawAsmSource = raw.map((r) => r.text).join('\n');
  const assembled = assembleHack(rawAsmSource);
  let romCursor = 0;
  const asmLines: AsmMappedLine[] = raw.map((r, idx) => {
    const isLabel = /^\([^)]+\)$/.test(r.text);
    if (isLabel) {
      return {
        asmIndex: idx,
        romPc: null,
        text: r.text,
        binary: null,
        vmIndex: r.vmIndex,
        sourceLine: r.sourceLine,
      };
    }
    const hackInst = assembled.ok
      ? assembled.instructions[romCursor]
      : undefined;
    const pcVal = romCursor++;
    return {
      asmIndex: idx,
      romPc: pcVal,
      text: r.text,
      binary: hackInst?.binary ?? null,
      vmIndex: r.vmIndex,
      sourceLine: r.sourceLine,
    };
  });

  return { asmLines, rawAsmSource };
}

export function compileFullStack(source: string): FullStackCompileResult {
  try {
    const tokens = tokenizeJack(source);
    const compiler = new JackCompilerCore(tokens);
    const ast = compiler.compileProgram();
    const { asmLines, rawAsmSource } = translateVmToHackAsm(compiler.vmLines);
    const assembled = assembleHack(rawAsmSource);
    return {
      ok: true,
      tokens,
      ast,
      symbols: compiler.allSymbols,
      vmLines: compiler.vmLines,
      asmLines,
      hackInstructions: assembled.ok ? assembled.instructions : [],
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
    };
  }
}

// ── Interactive Stack VM Runtime Simulator ───────────────────────────────────

export function simulateStackVm(
  vmLines: VmInstruction[],
  maxSteps = 220,
): StackVmStepSnapshot[] {
  if (vmLines.length === 0) return [];
  const labelMap = new Map<string, number>();
  const funcMap = new Map<string, number>();
  vmLines.forEach((v, idx) => {
    if (v.op === 'label' && v.arg1) labelMap.set(v.arg1, idx);
    if (v.op === 'function' && v.arg1) funcMap.set(v.arg1, idx);
  });

  const entryIdx = funcMap.get('Main.main') ?? 0;
  const mem = new Int32Array(4096);
  let sp = 256;
  let lcl = 256;
  let arg = 256;
  let thisPtr = 0;
  let thatPtr = 0;
  let heapNext = 2048;
  const statics = new Int32Array(32);
  const temp = new Int32Array(8);
  const outputs: string[] = [];
  const frames: VmCallFrame[] = [
    {
      funcName: vmLines[entryIdx]?.arg1 ?? 'Main.main',
      returnAddr: -1,
      savedLcl: 256,
      savedArg: 256,
      savedThis: 0,
      savedThat: 0,
      argCount: 0,
      localCount: vmLines[entryIdx]?.arg2 ?? 0,
    },
  ];

  // Allocate locals for entry function
  const entryLocals = vmLines[entryIdx]?.arg2 ?? 0;
  for (let k = 0; k < entryLocals; k++) mem[sp++] = 0;

  let ip = entryIdx + 1;
  const snapshots: StackVmStepSnapshot[] = [];

  const capture = (step: number, vmIdx: number, note: string) => {
    const v = vmLines[vmIdx];
    const stack: StackVmStepSnapshot['stack'] = [];
    for (let addr = 256; addr < sp; addr++) {
      let tag: string | undefined;
      if (addr === lcl) tag = 'LCL';
      else if (addr === arg) tag = 'ARG';
      stack.push({ addr, value: mem[addr], tag });
    }
    const curFrame = frames[frames.length - 1];
    const locals: Array<{ idx: number; value: number }> = [];
    for (let i = 0; i < (curFrame?.localCount ?? 0); i++) {
      locals.push({ idx: i, value: mem[lcl + i] });
    }
    const args: Array<{ idx: number; value: number }> = [];
    for (let i = 0; i < (curFrame?.argCount ?? 0); i++) {
      args.push({ idx: i, value: mem[arg + i] });
    }
    const heap: Array<{ addr: number; value: number }> = [];
    for (let a = 2048; a < heapNext && heap.length < 24; a++) {
      heap.push({ addr: a, value: mem[a] });
    }
    snapshots.push({
      step,
      vmIndex: vmIdx,
      vmText: v?.text ?? 'HALT',
      sourceLine: v?.sourceLine ?? 1,
      sp,
      lcl,
      arg,
      thisPtr,
      thatPtr,
      stack,
      locals,
      args,
      statics: Array.from(statics.slice(0, 6), (value, idx) => ({
        idx,
        value,
      })),
      heap,
      frames: frames.map((f) => ({ ...f })),
      outputs: [...outputs],
      note,
    });
  };

  for (
    let step = 0;
    step < maxSteps && ip >= 0 && ip < vmLines.length;
    step++
  ) {
    const v = vmLines[ip];
    let nextIp = ip + 1;
    let note = v.comment ?? v.text;

    const pop = () => (sp > 256 ? mem[--sp] : 0);
    const push = (val: number) => {
      mem[sp++] = (val << 16) >> 16;
    };

    if (v.op === 'push' && v.arg1 !== undefined && v.arg2 !== undefined) {
      if (v.arg1 === 'constant') push(v.arg2);
      else if (v.arg1 === 'local') push(mem[lcl + v.arg2]);
      else if (v.arg1 === 'argument') push(mem[arg + v.arg2]);
      else if (v.arg1 === 'this') push(mem[thisPtr + v.arg2]);
      else if (v.arg1 === 'that') push(mem[thatPtr + v.arg2]);
      else if (v.arg1 === 'temp') push(temp[v.arg2] ?? 0);
      else if (v.arg1 === 'pointer') push(v.arg2 === 0 ? thisPtr : thatPtr);
      else if (v.arg1 === 'static') push(statics[v.arg2] ?? 0);
      note = `压栈 ${v.arg1}[${v.arg2}] = ${mem[sp - 1]}`;
    } else if (v.op === 'pop' && v.arg1 !== undefined && v.arg2 !== undefined) {
      const val = pop();
      if (v.arg1 === 'local') mem[lcl + v.arg2] = val;
      else if (v.arg1 === 'argument') mem[arg + v.arg2] = val;
      else if (v.arg1 === 'this') mem[thisPtr + v.arg2] = val;
      else if (v.arg1 === 'that') mem[thatPtr + v.arg2] = val;
      else if (v.arg1 === 'temp') temp[v.arg2] = val;
      else if (v.arg1 === 'pointer') {
        if (v.arg2 === 0) thisPtr = val;
        else thatPtr = val;
      } else if (v.arg1 === 'static') statics[v.arg2] = val;
      note = `弹栈写入 ${v.arg1}[${v.arg2}] ← ${val}`;
    } else if (v.op === 'add') {
      const b = pop();
      const a = pop();
      push(a + b);
      note = `栈顶加法 ${a} + ${b} = ${a + b}`;
    } else if (v.op === 'sub') {
      const b = pop();
      const a = pop();
      push(a - b);
      note = `栈顶减法 ${a} - ${b} = ${a - b}`;
    } else if (v.op === 'neg') {
      const a = pop();
      push(-a);
    } else if (v.op === 'not') {
      const a = pop();
      push(~a);
    } else if (v.op === 'and') {
      const b = pop();
      const a = pop();
      push(a & b);
    } else if (v.op === 'or') {
      const b = pop();
      const a = pop();
      push(a | b);
    } else if (v.op === 'eq' || v.op === 'lt' || v.op === 'gt') {
      const b = pop();
      const a = pop();
      const ok = v.op === 'eq' ? a === b : v.op === 'lt' ? a < b : a > b;
      push(ok ? -1 : 0);
      note = `比较 ${a} ${v.op} ${b} → ${ok ? 'true (-1)' : 'false (0)'}`;
    } else if (v.op === 'shiftleft') {
      const a = pop();
      push(a << 1);
    } else if (v.op === 'shiftright') {
      const a = pop();
      push(a >> 1);
    } else if (v.op === 'goto' && v.arg1) {
      nextIp = labelMap.get(v.arg1) ?? nextIp;
      note = `无条件跳转 → ${v.arg1}`;
    } else if (v.op === 'if-goto' && v.arg1) {
      const cond = pop();
      if (cond !== 0) {
        nextIp = labelMap.get(v.arg1) ?? nextIp;
        note = `条件成立 (${cond}) → 跳转 ${v.arg1}`;
      } else {
        note = `条件为 0，继续顺序执行`;
      }
    } else if (v.op === 'call' && v.arg1) {
      const nArgs = v.arg2 ?? 0;
      // Built-in OS Runtime Stubs
      if (v.arg1 === 'Memory.alloc') {
        const size = Math.max(1, pop());
        const base = heapNext;
        heapNext += size;
        push(base);
        note = `OS Memory.alloc(${size}) → 堆地址 ${base}`;
      } else if (v.arg1 === 'Math.multiply') {
        const b = pop();
        const a = pop();
        push(a * b);
        note = `OS Math.multiply(${a}, ${b}) = ${a * b}`;
      } else if (v.arg1 === 'Math.divide') {
        const b = pop();
        const a = pop();
        push(b === 0 ? 0 : Math.trunc(a / b));
        note = `OS Math.divide(${a}, ${b})`;
      } else if (v.arg1 === 'Output.printInt') {
        const val = pop();
        outputs.push(String(val));
        push(0);
        note = `OS Output.printInt(${val})`;
      } else {
        const targetIdx = funcMap.get(v.arg1);
        if (targetIdx === undefined) {
          note = `未定义函数 ${v.arg1}，返回 0`;
          for (let k = 0; k < nArgs; k++) pop();
          push(0);
        } else {
          const targetLocals = vmLines[targetIdx]?.arg2 ?? 0;
          const newArg = sp - nArgs;
          // Standard Nand2Tetris 5-word Call Frame Protocol
          push(nextIp); // return address
          push(lcl);
          push(arg);
          push(thisPtr);
          push(thatPtr);
          const frame: VmCallFrame = {
            funcName: v.arg1,
            returnAddr: nextIp,
            savedLcl: lcl,
            savedArg: arg,
            savedThis: thisPtr,
            savedThat: thatPtr,
            argCount: nArgs,
            localCount: targetLocals,
          };
          frames.push(frame);
          arg = newArg;
          lcl = sp;
          for (let k = 0; k < targetLocals; k++) push(0);
          nextIp = targetIdx + 1;
          note = `建立栈帧 call ${v.arg1} (保存 RET/LCL/ARG/THIS/THAT)`;
        }
      }
    } else if (v.op === 'return') {
      const retVal = pop();
      const popped = frames.pop();
      if (!popped || popped.returnAddr < 0) {
        push(retVal);
        capture(step, ip, `Main.main 结束，返回值 = ${retVal}`);
        break;
      }
      mem[arg] = retVal;
      sp = arg + 1;
      lcl = popped.savedLcl;
      arg = popped.savedArg;
      thisPtr = popped.savedThis;
      thatPtr = popped.savedThat;
      nextIp = popped.returnAddr;
      note = `销毁栈帧 return ${retVal}，恢复调用者 LCL/ARG/THIS/THAT`;
    }

    capture(step, ip, note);
    ip = nextIp;
  }

  return snapshots;
}

export const FULLSTACK_PRESETS: ReadonlyArray<FullStackPreset> = [
  {
    id: 'point-oop',
    title: 'OOP 对象与方法 (Point)',
    badge: '图 1 经典案例',
    description:
      '完美复现 Nand2Tetris 图 1：构造对象 Point.new(9,5)、调用 p1.plus(p2) 堆分配与 this 指针传递，并追踪全四层代码映射。',
    code: `class Main {
    function void main() {
        var Point p1, p2, p3;
        let p1 = Point.new(9, 5);
        let p2 = Point.new(3, 7);
        let p3 = p1.plus(p2);
        do Output.printInt(p3.getx());
        do Output.printInt(p3.gety());
        return;
    }
}

class Point {
    field int x, y;

    constructor Point new(int ax, int ay) {
        let x = ax;
        let y = ay;
        return this;
    }

    method int getx() {
        return x;
    }

    method int gety() {
        return y;
    }

    method Point plus(Point other) {
        return Point.new(x + other.getx(), y + other.gety());
    }
}`,
  },
  {
    id: 'fib-recursion',
    title: '递归调用栈帧 (Fib)',
    badge: '栈帧压栈/出栈',
    description:
      '计算 fib(5) = 5：单步执行可清晰观测每次递归调用压入 5 字帧头（RET/LCL/ARG/THIS/THAT）及回溯释放全过程。',
    code: `class Main {
    function void main() {
        var int ans;
        let ans = Main.fib(5);
        do Output.printInt(ans);
        return;
    }

    function int fib(int n) {
        if (n < 2) {
            return n;
        }
        return Main.fib(n - 1) + Main.fib(n - 2);
    }
}`,
  },
  {
    id: 'while-loop',
    title: '控制流与移位运算 (Loop)',
    badge: 'label / if-goto',
    description:
      '累加 1..6 并演示希伯来大学扩展移位符 ^（左移乘 2），展示 while/if 如何编译为底层标签与条件跳转。',
    code: `class Main {
    function void main() {
        var int i, sum, doubled;
        let i = 1;
        let sum = 0;
        while (i < 7) {
            let sum = sum + i;
            let i = i + 1;
        }
        let doubled = ^sum;
        do Output.printInt(sum);
        do Output.printInt(doubled);
        return;
    }
}`,
  },
];
