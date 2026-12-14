/* ==========================================================================
   Lightweight Recursive-Descent C & C++ Parser for Step-Through Tracing
   Zero external dependencies. Preserves exact 1-based line numbers across
   structs/classes, templates (vector/map/set/stack/queue/priority_queue),
   pointers, C++ references, arrays, functions, and control flow.
   ========================================================================== */

export interface CppTypeSpec {
  readonly base: string; // e.g. 'int', 'vector', 'unordered_map', 'ListNode', 'auto'
  readonly templateArgs: readonly CppTypeSpec[];
  readonly pointerDepth: number;
  readonly isRef: boolean;
  readonly raw: string;
}

export type CppExpr =
  | { readonly kind: 'int'; readonly value: number; readonly line: number }
  | { readonly kind: 'float'; readonly value: number; readonly line: number }
  | { readonly kind: 'str'; readonly value: string; readonly line: number }
  | { readonly kind: 'char'; readonly value: string; readonly line: number }
  | { readonly kind: 'bool'; readonly value: boolean; readonly line: number }
  | {
      readonly kind: 'null';
      readonly label: 'NULL' | 'nullptr';
      readonly line: number;
    }
  | { readonly kind: 'ident'; readonly name: string; readonly line: number }
  | {
      readonly kind: 'init-list';
      readonly elements: readonly CppExpr[];
      readonly line: number;
    }
  | {
      readonly kind: 'unary';
      readonly op: string;
      readonly operand: CppExpr;
      readonly line: number;
    }
  | {
      readonly kind: 'update';
      readonly op: '++' | '--';
      readonly prefix: boolean;
      readonly operand: CppExpr;
      readonly line: number;
    }
  | {
      readonly kind: 'binary';
      readonly op: string;
      readonly left: CppExpr;
      readonly right: CppExpr;
      readonly line: number;
    }
  | {
      readonly kind: 'assign';
      readonly op: string;
      readonly left: CppExpr;
      readonly right: CppExpr;
      readonly line: number;
    }
  | {
      readonly kind: 'ternary';
      readonly test: CppExpr;
      readonly consequent: CppExpr;
      readonly alternate: CppExpr;
      readonly line: number;
    }
  | {
      readonly kind: 'index';
      readonly object: CppExpr;
      readonly index: CppExpr;
      readonly line: number;
    }
  | {
      readonly kind: 'member';
      readonly object: CppExpr;
      readonly property: string;
      readonly arrow: boolean;
      readonly line: number;
    }
  | {
      readonly kind: 'call';
      readonly callee: CppExpr;
      readonly args: readonly CppExpr[];
      readonly line: number;
    }
  | {
      readonly kind: 'new';
      readonly typeName: string;
      readonly args: readonly CppExpr[];
      readonly line: number;
    }
  | {
      readonly kind: 'cast';
      readonly targetType: CppTypeSpec;
      readonly expr: CppExpr;
      readonly line: number;
    };

export interface CppVarDeclarator {
  readonly name: string;
  readonly type: CppTypeSpec;
  readonly arrayDims: readonly (CppExpr | null)[];
  readonly init?: CppExpr;
  readonly ctorArgs?: readonly CppExpr[];
}

export interface CppParam {
  readonly name: string;
  readonly type: CppTypeSpec;
}

export type CppStmt =
  | {
      readonly kind: 'block';
      readonly body: readonly CppStmt[];
      readonly line: number;
    }
  | {
      readonly kind: 'var-decl';
      readonly decls: readonly CppVarDeclarator[];
      readonly line: number;
    }
  | { readonly kind: 'expr'; readonly expr: CppExpr; readonly line: number }
  | {
      readonly kind: 'if';
      readonly test: CppExpr;
      readonly consequent: CppStmt;
      readonly alternate?: CppStmt;
      readonly line: number;
    }
  | {
      readonly kind: 'while';
      readonly test: CppExpr;
      readonly body: CppStmt;
      readonly line: number;
    }
  | {
      readonly kind: 'do-while';
      readonly body: CppStmt;
      readonly test: CppExpr;
      readonly line: number;
    }
  | {
      readonly kind: 'for';
      readonly init?: CppStmt;
      readonly test?: CppExpr;
      readonly update?: CppExpr;
      readonly body: CppStmt;
      readonly line: number;
    }
  | {
      readonly kind: 'range-for';
      readonly varName: string;
      readonly varType: CppTypeSpec;
      readonly iterable: CppExpr;
      readonly body: CppStmt;
      readonly line: number;
    }
  | { readonly kind: 'return'; readonly value?: CppExpr; readonly line: number }
  | { readonly kind: 'break'; readonly line: number }
  | { readonly kind: 'continue'; readonly line: number }
  | { readonly kind: 'empty'; readonly line: number };

export interface CppFuncDecl {
  readonly kind: 'func-decl';
  readonly name: string;
  readonly returnType: CppTypeSpec;
  readonly params: readonly CppParam[];
  readonly body: readonly CppStmt[];
  readonly line: number;
  readonly endLine: number;
}

export interface CppStructField {
  readonly name: string;
  readonly type: CppTypeSpec;
  readonly defaultInit?: CppExpr;
}

export interface CppStructDecl {
  readonly kind: 'struct-decl';
  readonly name: string;
  readonly fields: readonly CppStructField[];
  readonly methods: readonly CppFuncDecl[];
  readonly line: number;
}

export interface CppProgram {
  readonly structs: readonly CppStructDecl[];
  readonly functions: readonly CppFuncDecl[];
  readonly topStmts: readonly CppStmt[];
}

interface Tok {
  kind: 'ident' | 'int' | 'float' | 'str' | 'char' | 'punct' | 'eof';
  value: string;
  line: number;
}

function decodeEscapes(raw: string): string {
  return raw
    .replace(/\\n/g, '\n')
    .replace(/\\t/g, '\t')
    .replace(/\\r/g, '\r')
    .replace(/\\'/g, "'")
    .replace(/\\"/g, '"')
    .replace(/\\\\/g, '\\');
}

export function tokenizeCCpp(source: string): Tok[] {
  const tokens: Tok[] = [];
  let i = 0;
  let line = 1;
  const n = source.length;

  while (i < n) {
    const ch = source[i];
    if (ch === '\n') {
      line += 1;
      i += 1;
      continue;
    }
    if (ch === ' ' || ch === '\t' || ch === '\r') {
      i += 1;
      continue;
    }

    // Preprocessor lines (#include, #pragma, #define) skipped without altering line numbers
    if (ch === '#') {
      while (i < n && source[i] !== '\n') i += 1;
      continue;
    }

    // Comments
    if (ch === '/' && source[i + 1] === '/') {
      while (i < n && source[i] !== '\n') i += 1;
      continue;
    }
    if (ch === '/' && source[i + 1] === '*') {
      i += 2;
      while (i < n && !(source[i] === '*' && source[i + 1] === '/')) {
        if (source[i] === '\n') line += 1;
        i += 1;
      }
      i = Math.min(n, i + 2);
      continue;
    }

    // String literal
    if (ch === '"') {
      const startLine = line;
      i += 1;
      let raw = '';
      while (i < n && source[i] !== '"') {
        if (source[i] === '\\' && i + 1 < n) {
          raw += source[i] + source[i + 1];
          i += 2;
          continue;
        }
        if (source[i] === '\n') line += 1;
        raw += source[i];
        i += 1;
      }
      if (i < n && source[i] === '"') i += 1;
      tokens.push({ kind: 'str', value: decodeEscapes(raw), line: startLine });
      continue;
    }

    // Char literal
    if (ch === "'") {
      const startLine = line;
      i += 1;
      let raw = '';
      while (i < n && source[i] !== "'") {
        if (source[i] === '\\' && i + 1 < n) {
          raw += source[i] + source[i + 1];
          i += 2;
          continue;
        }
        raw += source[i];
        i += 1;
      }
      if (i < n && source[i] === "'") i += 1;
      tokens.push({ kind: 'char', value: decodeEscapes(raw), line: startLine });
      continue;
    }

    // Number
    if (/[0-9]/.test(ch)) {
      const start = i;
      let isFloat = false;
      while (i < n && /[0-9]/.test(source[i])) i += 1;
      if (i < n && source[i] === '.' && /[0-9]/.test(source[i + 1] ?? '')) {
        isFloat = true;
        i += 1;
        while (i < n && /[0-9]/.test(source[i])) i += 1;
      }
      // Strip optional C/C++ suffixes like LL, UL, f
      while (i < n && /[uUlLfF]/.test(source[i])) i += 1;
      tokens.push({
        kind: isFloat ? 'float' : 'int',
        value: source.slice(start, i).replace(/[uUlLfF]+$/, ''),
        line,
      });
      continue;
    }

    // Identifier
    if (/[a-zA-Z_]/.test(ch)) {
      const start = i;
      while (i < n && /[a-zA-Z0-9_]/.test(source[i])) i += 1;
      tokens.push({ kind: 'ident', value: source.slice(start, i), line });
      continue;
    }

    // Multi-char punctuation
    const two = source.slice(i, i + 2);
    if (
      two === '->' ||
      two === '::' ||
      two === '<<' ||
      two === '>>' ||
      two === '<=' ||
      two === '>=' ||
      two === '==' ||
      two === '!=' ||
      two === '&&' ||
      two === '||' ||
      two === '++' ||
      two === '--' ||
      two === '+=' ||
      two === '-=' ||
      two === '*=' ||
      two === '/=' ||
      two === '%='
    ) {
      tokens.push({ kind: 'punct', value: two, line });
      i += 2;
      continue;
    }

    tokens.push({ kind: 'punct', value: ch, line });
    i += 1;
  }

  tokens.push({ kind: 'eof', value: '', line });
  return tokens;
}

const TYPE_KEYWORDS = new Set([
  'void',
  'bool',
  'char',
  'short',
  'int',
  'long',
  'float',
  'double',
  'unsigned',
  'signed',
  'size_t',
  'auto',
  'string',
  'vector',
  'unordered_map',
  'map',
  'unordered_set',
  'set',
  'stack',
  'queue',
  'deque',
  'priority_queue',
  'pair',
  'ListNode',
  'TreeNode',
]);

const TEMPLATE_ONLY_TYPES = new Set([
  'vector',
  'unordered_map',
  'map',
  'unordered_set',
  'set',
  'stack',
  'queue',
  'deque',
  'priority_queue',
  'pair',
]);

const STORAGE_QUALIFIERS = new Set([
  'const',
  'static',
  'inline',
  'constexpr',
  'volatile',
  'extern',
  'struct',
  'typename',
]);

export function parseCCppProgram(source: string): CppProgram {
  const tokens = tokenizeCCpp(source);
  const knownTypes = new Set<string>(TYPE_KEYWORDS);
  let pos = 0;

  // Pre-scan struct/class names so user-defined types are recognized anywhere
  for (let i = 0; i < tokens.length - 1; i += 1) {
    if (
      tokens[i].kind === 'ident' &&
      (tokens[i].value === 'struct' || tokens[i].value === 'class') &&
      tokens[i + 1].kind === 'ident'
    ) {
      knownTypes.add(tokens[i + 1].value);
    }
  }

  const peek = (offset = 0): Tok =>
    tokens[Math.min(tokens.length - 1, pos + offset)];
  const next = (): Tok => {
    const t = peek();
    if (pos < tokens.length - 1) pos += 1;
    return t;
  };
  const isPunct = (val: string, offset = 0): boolean => {
    const t = peek(offset);
    return t.kind === 'punct' && t.value === val;
  };
  const matchPunct = (val: string): boolean => {
    if (isPunct(val)) {
      next();
      return true;
    }
    return false;
  };
  const matchIdent = (val: string): boolean => {
    if (peek().kind === 'ident' && peek().value === val) {
      next();
      return true;
    }
    return false;
  };
  const expectPunct = (val: string) => {
    const t = peek();
    if (t.kind === 'punct' && t.value === val) {
      next();
      return;
    }
    throw new SyntaxError(
      `第 ${t.line} 行语法错误：期望 '${val}'，实际遇到 '${t.value || 'EOF'}'`,
    );
  };

  function isTypeStart(offset = 0): boolean {
    let k = offset;
    while (peek(k).kind === 'ident' && STORAGE_QUALIFIERS.has(peek(k).value)) {
      k += 1;
    }
    if (
      peek(k).kind === 'ident' &&
      peek(k).value === 'std' &&
      peek(k + 1).value === '::'
    ) {
      k += 2;
    }
    const t = peek(k);
    if (t.kind !== 'ident') return false;
    if (TEMPLATE_ONLY_TYPES.has(t.value)) {
      return isPunct('<', k + 1);
    }
    return knownTypes.has(t.value);
  }

  function parseTypeSpec(): CppTypeSpec {
    const startPos = pos;
    while (peek().kind === 'ident' && STORAGE_QUALIFIERS.has(peek().value)) {
      next();
    }
    if (
      peek().kind === 'ident' &&
      peek().value === 'std' &&
      peek(1).value === '::'
    ) {
      next();
      next();
    }
    let base = next().value;
    // Handle multi-word C types like `unsigned int`, `long long`
    while (
      peek().kind === 'ident' &&
      (peek().value === 'int' ||
        peek().value === 'long' ||
        peek().value === 'double' ||
        peek().value === 'char')
    ) {
      base = `${base} ${next().value}`;
    }

    const templateArgs: CppTypeSpec[] = [];
    if (matchPunct('<')) {
      while (peek().kind !== 'eof' && !isPunct('>') && !isPunct('>>')) {
        templateArgs.push(parseTypeSpec());
        matchPunct(',');
      }
      // Split `>>` permanently into two `>` tokens so lookahead backtracking stays idempotent
      if (isPunct('>>')) {
        const gtLine = peek().line;
        tokens.splice(
          pos,
          1,
          { kind: 'punct', value: '>', line: gtLine },
          { kind: 'punct', value: '>', line: gtLine },
        );
      }
      expectPunct('>');
    }

    let pointerDepth = 0;
    let isRef = false;
    while (
      peek().kind === 'punct' &&
      (peek().value === '*' || peek().value === '&')
    ) {
      if (next().value === '*') pointerDepth += 1;
      else isRef = true;
    }
    // Optional trailing const
    if (peek().kind === 'ident' && peek().value === 'const') next();

    const raw = tokens
      .slice(startPos, pos)
      .map((t) => t.value)
      .join(' ')
      .replace(/\s*<\s*/g, '<')
      .replace(/\s*>\s*/g, '>')
      .replace(/\s*,\s*/g, ', ')
      .replace(/\s*\*/g, '*')
      .replace(/\s*&/g, '&');

    return {
      base: base.replace(/^(unsigned|signed)\s+/, '').trim() || 'int',
      templateArgs,
      pointerDepth,
      isRef,
      raw,
    };
  }

  function isLikelyVarDecl(): boolean {
    if (!isTypeStart(0)) return false;
    const saved = pos;
    try {
      parseTypeSpec();
      const afterType = peek();
      const ok =
        afterType.kind === 'ident' &&
        (peek(1).value !== '(' ||
          peek(2).kind !== 'ident' ||
          !knownTypes.has(peek(2).value));
      pos = saved;
      return ok;
    } catch {
      pos = saved;
      return false;
    }
  }

  function parseStructOrClass(): CppStructDecl {
    const startLine = next().line; // struct / class
    const name = next().value;
    knownTypes.add(name);
    expectPunct('{');

    const fields: CppStructField[] = [];
    const methods: CppFuncDecl[] = [];

    while (peek().kind !== 'eof' && peek().value !== '}') {
      if (
        peek().kind === 'ident' &&
        (peek().value === 'public' ||
          peek().value === 'private' ||
          peek().value === 'protected') &&
        peek(1).value === ':'
      ) {
        next();
        next();
        continue;
      }

      // Constructor: ClassName(...) [: initList] { ... }
      if (
        peek().kind === 'ident' &&
        peek().value === name &&
        peek(1).value === '('
      ) {
        const mLine = next().line;
        const params = parseParamList();
        const ctorInits: CppStmt[] = [];
        if (matchPunct(':')) {
          while (peek().kind !== 'eof' && peek().value !== '{') {
            const fieldName = next().value;
            expectPunct('(');
            const valExpr = parseExpr();
            expectPunct(')');
            ctorInits.push({
              kind: 'expr',
              line: mLine,
              expr: {
                kind: 'assign',
                op: '=',
                line: mLine,
                left: {
                  kind: 'member',
                  arrow: true,
                  line: mLine,
                  object: { kind: 'ident', name: 'this', line: mLine },
                  property: fieldName,
                },
                right: valExpr,
              },
            });
            matchPunct(',');
          }
        }
        const bodyBlock = parseBlock();
        methods.push({
          kind: 'func-decl',
          name: 'constructor',
          returnType: {
            base: name,
            templateArgs: [],
            pointerDepth: 0,
            isRef: false,
            raw: name,
          },
          params,
          body: [...ctorInits, ...bodyBlock.body],
          line: mLine,
          endLine: bodyBlock.line,
        });
        continue;
      }

      const memberType = parseTypeSpec();
      const memberName = next().value;
      if (peek().value === '(') {
        const mLine = peek().line;
        const params = parseParamList();
        if (peek().kind === 'ident' && peek().value === 'const') next();
        const bodyBlock = parseBlock();
        methods.push({
          kind: 'func-decl',
          name: memberName,
          returnType: memberType,
          params,
          body: bodyBlock.body,
          line: mLine,
          endLine: bodyBlock.line,
        });
      } else {
        let defaultInit: CppExpr | undefined;
        if (matchPunct('=')) {
          defaultInit = parseExpr();
        }
        fields.push({ name: memberName, type: memberType, defaultInit });
        matchPunct(';');
      }
    }

    expectPunct('}');
    matchPunct(';');
    return { kind: 'struct-decl', name, fields, methods, line: startLine };
  }

  function parseParamList(): CppParam[] {
    expectPunct('(');
    const params: CppParam[] = [];
    while (peek().kind !== 'eof' && peek().value !== ')') {
      if (
        peek().kind === 'ident' &&
        peek().value === 'void' &&
        peek(1).value === ')'
      ) {
        next();
        break;
      }
      const pType = parseTypeSpec();
      let pName = `arg${params.length}`;
      if (peek().kind === 'ident') {
        pName = next().value;
      }
      // Handle array param syntax `int nums[]`
      while (matchPunct('[')) {
        if (peek().value !== ']') parseExpr();
        expectPunct(']');
      }
      // Optional default param `= 0`
      if (matchPunct('=')) {
        parseAssignExpr();
      }
      params.push({ name: pName, type: pType });
      if (!matchPunct(',')) break;
    }
    expectPunct(')');
    return params;
  }

  function parseBlock(): { kind: 'block'; body: CppStmt[]; line: number } {
    const startLine = peek().line;
    expectPunct('{');
    const body: CppStmt[] = [];
    while (peek().kind !== 'eof' && !isPunct('}')) {
      body.push(parseStmt());
    }
    const endLine = peek().line;
    expectPunct('}');
    return { kind: 'block', body, line: endLine || startLine };
  }

  function parseVarDecl(expectSemi = true): CppStmt {
    const line = peek().line;
    const baseType = parseTypeSpec();
    const decls: CppVarDeclarator[] = [];

    while (peek().kind !== 'eof') {
      let ptrExtra = 0;
      let refExtra = false;
      while (
        peek().kind === 'punct' &&
        (peek().value === '*' || peek().value === '&')
      ) {
        if (next().value === '*') ptrExtra += 1;
        else refExtra = true;
      }
      const name = next().value;
      const declType: CppTypeSpec =
        ptrExtra > 0 || refExtra
          ? {
              ...baseType,
              pointerDepth: baseType.pointerDepth + ptrExtra,
              isRef: baseType.isRef || refExtra,
            }
          : baseType;

      const arrayDims: (CppExpr | null)[] = [];
      while (matchPunct('[')) {
        if (peek().value === ']') {
          arrayDims.push(null);
        } else {
          arrayDims.push(parseExpr());
        }
        expectPunct(']');
      }

      let init: CppExpr | undefined;
      let ctorArgs: CppExpr[] | undefined;
      if (matchPunct('=')) {
        init = parseAssignExpr();
      } else if (peek().value === '(') {
        next();
        ctorArgs = [];
        while (peek().kind !== 'eof' && peek().value !== ')') {
          ctorArgs.push(parseAssignExpr());
          if (!matchPunct(',')) break;
        }
        expectPunct(')');
      } else if (peek().value === '{') {
        init = parseInitList();
      }

      decls.push({ name, type: declType, arrayDims, init, ctorArgs });
      if (!matchPunct(',')) break;
    }

    if (expectSemi) matchPunct(';');
    return { kind: 'var-decl', decls, line };
  }

  function parseStmt(): CppStmt {
    const t = peek();
    if (t.value === ';') {
      next();
      return { kind: 'empty', line: t.line };
    }
    if (t.value === '{') {
      return parseBlock();
    }
    if (matchIdent('if')) {
      expectPunct('(');
      const test = parseExpr();
      expectPunct(')');
      const consequent = parseStmt();
      let alternate: CppStmt | undefined;
      if (matchIdent('else')) {
        alternate = parseStmt();
      }
      return { kind: 'if', test, consequent, alternate, line: t.line };
    }
    if (matchIdent('while')) {
      expectPunct('(');
      const test = parseExpr();
      expectPunct(')');
      const body = parseStmt();
      return { kind: 'while', test, body, line: t.line };
    }
    if (matchIdent('do')) {
      const body = parseStmt();
      matchIdent('while');
      expectPunct('(');
      const test = parseExpr();
      expectPunct(')');
      matchPunct(';');
      return { kind: 'do-while', body, test, line: t.line };
    }
    if (matchIdent('for')) {
      expectPunct('(');
      // Detect C++ range-based for: `for (int x : vec)`
      if (isTypeStart(0)) {
        const saved = pos;
        const vType = parseTypeSpec();
        if (peek().kind === 'ident' && peek(1).value === ':') {
          const varName = next().value;
          expectPunct(':');
          const iterable = parseExpr();
          expectPunct(')');
          const body = parseStmt();
          return {
            kind: 'range-for',
            varName,
            varType: vType,
            iterable,
            body,
            line: t.line,
          };
        }
        pos = saved;
      }

      let init: CppStmt | undefined;
      if (peek().value !== ';') {
        init = isLikelyVarDecl()
          ? parseVarDecl(false)
          : { kind: 'expr', expr: parseExpr(), line: peek().line };
      }
      expectPunct(';');
      const test = peek().value !== ';' ? parseExpr() : undefined;
      expectPunct(';');
      const update = peek().value !== ')' ? parseExpr() : undefined;
      expectPunct(')');
      const body = parseStmt();
      return { kind: 'for', init, test, update, body, line: t.line };
    }
    if (matchIdent('return')) {
      if (matchPunct(';')) {
        return { kind: 'return', line: t.line };
      }
      const value = parseExpr();
      matchPunct(';');
      return { kind: 'return', value, line: t.line };
    }
    if (matchIdent('break')) {
      matchPunct(';');
      return { kind: 'break', line: t.line };
    }
    if (matchIdent('continue')) {
      matchPunct(';');
      return { kind: 'continue', line: t.line };
    }
    if (isLikelyVarDecl()) {
      return parseVarDecl(true);
    }
    const expr = parseExpr();
    matchPunct(';');
    return { kind: 'expr', expr, line: t.line };
  }

  function parseExpr(): CppExpr {
    return parseAssignExpr();
  }

  function parseAssignExpr(): CppExpr {
    const left = parseTernaryExpr();
    const t = peek();
    if (
      t.kind === 'punct' &&
      (t.value === '=' ||
        t.value === '+=' ||
        t.value === '-=' ||
        t.value === '*=' ||
        t.value === '/=' ||
        t.value === '%=')
    ) {
      next();
      const right = parseAssignExpr();
      return { kind: 'assign', op: t.value, left, right, line: t.line };
    }
    return left;
  }

  function parseTernaryExpr(): CppExpr {
    const test = parseLogicalOr();
    if (matchPunct('?')) {
      const line = test.line;
      const consequent = parseExpr();
      expectPunct(':');
      const alternate = parseTernaryExpr();
      return { kind: 'ternary', test, consequent, alternate, line };
    }
    return test;
  }

  function parseBinaryLeft(
    nextLevel: () => CppExpr,
    ops: readonly string[],
  ): CppExpr {
    let left = nextLevel();
    while (peek().kind === 'punct' && ops.includes(peek().value)) {
      const opTok = next();
      const right = nextLevel();
      left = { kind: 'binary', op: opTok.value, left, right, line: opTok.line };
    }
    return left;
  }

  const parseLogicalOr = () => parseBinaryLeft(parseLogicalAnd, ['||']);
  const parseLogicalAnd = () => parseBinaryLeft(parseBitOr, ['&&']);
  const parseBitOr = () => parseBinaryLeft(parseBitXor, ['|']);
  const parseBitXor = () => parseBinaryLeft(parseBitAnd, ['^']);
  const parseBitAnd = () => parseBinaryLeft(parseEquality, ['&']);
  const parseEquality = () => parseBinaryLeft(parseRelational, ['==', '!=']);
  const parseRelational = () =>
    parseBinaryLeft(parseShift, ['<', '<=', '>', '>=']);
  const parseShift = () => parseBinaryLeft(parseAdditive, ['<<', '>>']);
  const parseAdditive = () => parseBinaryLeft(parseMultiplicative, ['+', '-']);
  const parseMultiplicative = () =>
    parseBinaryLeft(parseUnary, ['*', '/', '%']);

  function parseUnary(): CppExpr {
    const t = peek();
    if (t.kind === 'punct' && (t.value === '++' || t.value === '--')) {
      next();
      return {
        kind: 'update',
        op: t.value,
        prefix: true,
        operand: parseUnary(),
        line: t.line,
      };
    }
    if (
      t.kind === 'punct' &&
      (t.value === '!' ||
        t.value === '~' ||
        t.value === '-' ||
        t.value === '+' ||
        t.value === '*' ||
        t.value === '&')
    ) {
      next();
      return {
        kind: 'unary',
        op: t.value,
        operand: parseUnary(),
        line: t.line,
      };
    }
    if (matchIdent('new')) {
      const typeSpec = parseTypeSpec();
      const args: CppExpr[] = [];
      if (matchPunct('(')) {
        while (peek().kind !== 'eof' && peek().value !== ')') {
          args.push(parseAssignExpr());
          if (!matchPunct(',')) break;
        }
        expectPunct(')');
      }
      return { kind: 'new', typeName: typeSpec.base, args, line: t.line };
    }
    if (matchIdent('sizeof')) {
      expectPunct('(');
      if (isTypeStart(0)) {
        parseTypeSpec();
      } else {
        parseExpr();
      }
      expectPunct(')');
      return { kind: 'int', value: 4, line: t.line };
    }
    // C-style cast `(int)x`
    if (t.value === '(' && isTypeStart(1)) {
      const saved = pos;
      next();
      try {
        const targetType = parseTypeSpec();
        if (matchPunct(')')) {
          return { kind: 'cast', targetType, expr: parseUnary(), line: t.line };
        }
      } catch {
        // backtrack to parenthesized expression
      }
      pos = saved;
    }
    return parsePostfix();
  }

  function parsePostfix(): CppExpr {
    let expr = parsePrimary();
    while (peek().kind !== 'eof') {
      const t = peek();
      if (matchPunct('[')) {
        const index = parseExpr();
        expectPunct(']');
        expr = { kind: 'index', object: expr, index, line: t.line };
      } else if (matchPunct('(')) {
        const args: CppExpr[] = [];
        while (peek().kind !== 'eof' && peek().value !== ')') {
          args.push(parseAssignExpr());
          if (!matchPunct(',')) break;
        }
        expectPunct(')');
        expr = { kind: 'call', callee: expr, args, line: t.line };
      } else if (t.value === '.' || t.value === '->') {
        const arrow = next().value === '->';
        const property = next().value;
        expr = { kind: 'member', object: expr, property, arrow, line: t.line };
      } else if (t.value === '++' || t.value === '--') {
        const op = next().value as '++' | '--';
        expr = {
          kind: 'update',
          op,
          prefix: false,
          operand: expr,
          line: t.line,
        };
      } else {
        break;
      }
    }
    return expr;
  }

  function parseInitList(): CppExpr {
    const line = peek().line;
    expectPunct('{');
    const elements: CppExpr[] = [];
    while (peek().kind !== 'eof' && !isPunct('}')) {
      elements.push(parseAssignExpr());
      if (!matchPunct(',')) break;
    }
    expectPunct('}');
    return { kind: 'init-list', elements, line };
  }

  function parsePrimary(): CppExpr {
    const t = peek();
    if (t.kind === 'int') {
      next();
      return { kind: 'int', value: Number.parseInt(t.value, 10), line: t.line };
    }
    if (t.kind === 'float') {
      next();
      return { kind: 'float', value: Number.parseFloat(t.value), line: t.line };
    }
    if (t.kind === 'str') {
      next();
      return { kind: 'str', value: t.value, line: t.line };
    }
    if (t.kind === 'char') {
      next();
      return { kind: 'char', value: t.value, line: t.line };
    }
    if (t.kind === 'ident') {
      if (t.value === 'true' || t.value === 'false') {
        next();
        return { kind: 'bool', value: t.value === 'true', line: t.line };
      }
      if (t.value === 'nullptr' || t.value === 'NULL') {
        next();
        return {
          kind: 'null',
          label: t.value === 'NULL' ? 'NULL' : 'nullptr',
          line: t.line,
        };
      }
      // Handle `std::cout`, `std::max`, etc.
      if (t.value === 'std' && peek(1).value === '::') {
        next();
        next();
        const inner = next();
        return { kind: 'ident', name: inner.value, line: t.line };
      }
      next();
      return { kind: 'ident', name: t.value, line: t.line };
    }
    if (t.value === '{') {
      return parseInitList();
    }
    if (matchPunct('(')) {
      const inner = parseExpr();
      expectPunct(')');
      return inner;
    }
    throw new SyntaxError(
      `第 ${t.line} 行无法解析的表达式标记 '${t.value || 'EOF'}'`,
    );
  }

  const structs: CppStructDecl[] = [];
  const functions: CppFuncDecl[] = [];
  const topStmts: CppStmt[] = [];

  while (peek().kind !== 'eof') {
    // Skip `using namespace std;`
    if (peek().kind === 'ident' && peek().value === 'using') {
      while (peek().kind !== 'eof' && peek().value !== ';') next();
      matchPunct(';');
      continue;
    }
    if (
      peek().kind === 'ident' &&
      (peek().value === 'struct' || peek().value === 'class') &&
      peek(1).kind === 'ident' &&
      peek(2).value === '{'
    ) {
      structs.push(parseStructOrClass());
      continue;
    }

    // Check for top-level function declaration: `<type> <name>(...) { ... }`
    if (isTypeStart(0)) {
      const saved = pos;
      const startLine = peek().line;
      try {
        const retType = parseTypeSpec();
        if (peek().kind === 'ident' && peek(1).value === '(') {
          const fnName = next().value;
          const params = parseParamList();
          if (peek().value === '{') {
            const bodyBlock = parseBlock();
            functions.push({
              kind: 'func-decl',
              name: fnName,
              returnType: retType,
              params,
              body: bodyBlock.body,
              line: startLine,
              endLine: bodyBlock.line,
            });
            continue;
          }
          if (matchPunct(';')) {
            // Forward prototype declaration
            continue;
          }
        }
      } catch {
        // fall through to statement
      }
      pos = saved;
    }

    topStmts.push(parseStmt());
  }

  return { structs, functions, topStmts };
}
