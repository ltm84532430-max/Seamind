import { pythonLanguage } from '@codemirror/lang-python';
import {
  javascriptLanguage,
  typescriptLanguage,
  jsxLanguage,
  tsxLanguage,
} from '@codemirror/lang-javascript';
import type { FlowNodeKind, FlowNodeShape } from './fast-flow-engine';

export interface FlowNote {
  title: string;
  line: number;
  numbered: boolean;
}

export type ParsedStmt = {
  note?: FlowNote;
  /** Original statement (header only for compound statements). */
  text?: string;
  identifiers?: string[];
  calls?: string[];
} & (
  | {
      type: 'simple';
      kind: FlowNodeKind;
      shape: FlowNodeShape;
      label: string;
      detail?: string;
      startLine: number;
      endLine: number;
    }
  | {
      type: 'if';
      cond: string;
      exception?: boolean;
      startLine: number;
      endLine: number;
      thenBody: ParsedStmt[];
      elseBody: ParsedStmt[];
      elseStartLine?: number;
    }
  | {
      type: 'loop';
      header: string;
      startLine: number;
      endLine: number;
      body: ParsedStmt[];
    }
  | {
      type: 'func';
      kind: 'function' | 'class';
      title: string;
      doc?: string;
      startLine: number;
      endLine: number;
      body: ParsedStmt[];
    }
);

function truncateLabel(text: string, max = 34): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= max) return clean;
  return `${clean.slice(0, max - 1)}…`;
}

function stripComment(line: string, isHashComment: boolean): string {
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
    if (isHashComment && ch === '#') return line.slice(0, i);
    if (!isHashComment && ch === '/' && line[i + 1] === '/') {
      return line.slice(0, i);
    }
  }
  return line;
}

const DATA_IO_RE =
  /(?:\b(?:read_csv|read_excel|read_parquet|read_json|read_sql|to_csv|to_parquet|open|connect|cursor|fetch|SELECT|INSERT|UPDATE|DataFrame|load|save|torch\.load|pickle)\b|(?:^|[\s.(])(?:save|load|store|write|fetch|query|insert|update|persist)[A-Z_][A-Za-z0-9_]*\s*\()/i;
const OUTPUT_RE =
  /^(?:print|console\.(?:log|info|warn|error)|println!|print!|printf|std::cout|cout|cat|fmt\.Print|System\.out\.print)/;
const IMPORT_RE =
  /^(?:import\s|from\s+\S+\s+import\s|#include\b|using\s+namespace\b|use\s+[a-zA-Z_]|package\s|library\s*\(|require\s*\()/;

function classifySimpleStatement(
  text: string,
  lineNo: number,
): Extract<ParsedStmt, { type: 'simple' }> {
  const clean = text.replace(/;+$/, '').trim();
  if (/^(?:break|continue)\b/.test(clean)) {
    return {
      type: 'simple',
      kind: 'jump',
      shape: 'capsule',
      label: truncateLabel(clean, 24),
      startLine: lineNo,
      endLine: lineNo,
    };
  }
  if (/^(?:return|throw|raise)\b/.test(clean)) {
    return {
      type: 'simple',
      kind: 'return',
      shape: 'capsule',
      label: truncateLabel(clean, 30),
      startLine: lineNo,
      endLine: lineNo,
    };
  }
  if (OUTPUT_RE.test(clean)) {
    return {
      type: 'simple',
      kind: 'output',
      shape: 'capsule',
      label: truncateLabel(clean, 32),
      startLine: lineNo,
      endLine: lineNo,
    };
  }
  if (DATA_IO_RE.test(clean)) {
    return {
      type: 'simple',
      kind: 'data',
      shape: 'cylinder',
      label: truncateLabel(clean, 30),
      startLine: lineNo,
      endLine: lineNo,
    };
  }
  if (/(?:=|<-|\+=|-=|\*=|\/=)/.test(clean) && !/(?:==|!=|<=|>=)/.test(clean)) {
    return {
      type: 'simple',
      kind: 'assign',
      shape: 'card',
      label: truncateLabel(clean, 32),
      startLine: lineNo,
      endLine: lineNo,
    };
  }
  return {
    type: 'simple',
    kind: 'stmt',
    shape: 'card',
    label: truncateLabel(clean, 32),
    startLine: lineNo,
    endLine: lineNo,
  };
}

function readNote(text: string, line: number): FlowNote | undefined {
  const content = text.replace(/^(?:#+|\/[/*]+)\s*|\s*\*\/$/g, '').trim();
  const title = content.replace(
    /^(?:步骤\s*)?(?:\d+[.、):：．]|\(\d+\)|（\d+）|第\s*\d+\s*步[：:]?)\s*/,
    '',
  );
  if (!title || !/[\p{L}\d]/u.test(title) || content.startsWith('!')) return;
  return { title: truncateLabel(title, 64), line, numbered: title !== content };
}

type SyntaxNode = ReturnType<typeof pythonLanguage.parser.parse>['topNode'];

function children(node: SyntaxNode) {
  const items: SyntaxNode[] = [];
  for (let child = node.firstChild; child; child = child.nextSibling)
    items.push(child);
  return items;
}

function parseSyntax(
  source: string,
  language: typeof pythonLanguage,
): ParsedStmt[] {
  const python = language === pythonLanguage;
  const lineOffsets = [0];
  for (let i = 0; i < source.length; i++)
    if (source[i] === '\n') lineOffsets.push(i + 1);
  function lineAt(pos: number) {
    let lo = 0,
      hi = lineOffsets.length;
    while (lo + 1 < hi) {
      const mid = (lo + hi) >>> 1;
      if (lineOffsets[mid] <= pos) lo = mid;
      else hi = mid;
    }
    return lo + 1;
  }
  const read = (node: SyntaxNode) => source.slice(node.from, node.to);
  const end = (node: SyntaxNode) => lineAt(Math.max(node.from, node.to - 1));
  // Scan just the expression/header. Nested bodies are visited in their own scope.
  function facts(node: SyntaxNode, from = node.from, to = node.to) {
    const identifiers = new Set<string>();
    const calls = new Set<string>();
    const cursor = node.cursor();
    do {
      if (cursor.from >= to) break;
      if (cursor.to <= from) continue;
      if (cursor.name === 'CallExpression' || cursor.name === 'NewExpression') {
        const fn = cursor.node.firstChild;
        if (fn && fn.from >= from && fn.to <= to) {
          const name = read(fn.name === 'new' ? (fn.nextSibling ?? fn) : fn);
          if (/^[\p{L}_$][\p{L}\d_$]*(?:\.[\p{L}_$][\p{L}\d_$]*)*$/u.test(name))
            calls.add(name);
        }
      } else if (
        cursor.name === 'VariableName' ||
        cursor.name === 'VariableDefinition'
      ) {
        if (cursor.node.nextSibling?.name !== 'ArgList')
          identifiers.add(source.slice(cursor.from, cursor.to));
      }
    } while (cursor.next());
    return {
      text: source.slice(from, to).trim(),
      identifiers: [...identifiers],
      calls: [...calls],
    };
  }

  function block(node: SyntaxNode): ParsedStmt[] {
    if (!['Body', 'Block', 'ClassBody', 'Script'].includes(node.name))
      return parse(node);
    const result: ParsedStmt[] = [];
    let note: FlowNote | undefined;
    for (const child of children(node)) {
      if (child.name.endsWith('Comment')) {
        const line = lineAt(child.from);
        if (
          !source.slice(lineOffsets[line - 1], child.from).trim() &&
          !note?.numbered
        )
          note = readNote(read(child), line);
        continue;
      }
      if (
        [
          '{',
          '}',
          ':',
          ';',
          'ImportStatement',
          'ImportDeclaration',
          'PassStatement',
          'EmptyStatement',
          '⚠',
        ].includes(child.name)
      )
        continue;
      if (
        child.name === 'ExpressionStatement' &&
        child.firstChild?.name === 'String' &&
        !result.length
      )
        continue;
      const statements = parse(child);
      if (note && statements[0] && statements[0].startLine - note.line <= 2)
        statements[0].note = note;
      note = undefined;
      result.push(...statements);
    }
    return result;
  }

  function parse(node: SyntaxNode): ParsedStmt[] {
    const startLine = lineAt(node.from);
    const endLine = end(node);
    const parts = children(node);
    if (
      node.name === 'DecoratedStatement' ||
      node.name === 'ExportDeclaration'
    ) {
      const decl = parts.find((n) => /Definition$|Declaration$/.test(n.name));
      if (decl) return parse(decl);
    }
    const arrow =
      node.name === 'VariableDeclaration'
        ? node.getChild('ArrowFunction')
        : null;
    const expression = arrow?.lastChild;
    if (
      arrow &&
      expression &&
      expression.name !== 'Block' &&
      expression.name !== '⚠'
    ) {
      const title = source
        .slice(node.from, expression.from)
        .replace(/\s+/g, ' ')
        .trim();
      const line = lineAt(expression.from);
      const value = facts(expression);
      const stmt = classifySimpleStatement('return ' + value.text, line);
      return [
        {
          type: 'func',
          kind: 'function',
          title,
          startLine,
          endLine,
          body: [
            {
              ...stmt,
              ...value,
              text: 'return ' + value.text,
              endLine: end(expression),
            },
          ],
        },
      ];
    }
    const body =
      arrow?.getChild('Block') ??
      parts.find((n) => ['Body', 'Block', 'ClassBody'].includes(n.name));
    if (
      body &&
      (arrow ||
        /^(FunctionDefinition|ClassDefinition|FunctionDeclaration|ClassDeclaration|MethodDeclaration)$/.test(
          node.name,
        ))
    ) {
      const title = source
        .slice(node.from, body.from)
        .replace(/\s+/g, ' ')
        .trim();
      const first = children(body).find(
        (n) => ![':', 'Comment', '{'].includes(n.name),
      );
      const doc =
        python &&
        first?.name === 'ExpressionStatement' &&
        first.firstChild?.name === 'String'
          ? read(first.firstChild)
              .replace(/^[ru]*(?:"""|'''|"|')|(?:"""|'''|"|')$/gi, '')
              .trim()
              .split('\n')[0]
          : undefined;
      return [
        {
          type: 'func',
          kind: node.name.startsWith('Class') ? 'class' : 'function',
          title,
          doc,
          startLine,
          endLine,
          body: block(body),
        },
      ];
    }
    if (node.name === 'IfStatement') {
      if (!python) {
        const cond = parts.find((n) => n.name === 'ParenthesizedExpression');
        const yes = cond?.nextSibling;
        const otherwise = node.getChild('else');
        if (cond && yes)
          return [
            {
              type: 'if',
              ...facts(cond),
              cond: read(cond).slice(1, -1),
              startLine,
              endLine,
              thenBody: block(yes),
              elseBody: otherwise?.nextSibling
                ? block(otherwise.nextSibling)
                : [],
              elseStartLine: otherwise ? lineAt(otherwise.from) : undefined,
            },
          ];
      } else {
        let tail: ParsedStmt[] = [];
        let elseStartLine: number | undefined;
        for (let i = parts.length - 1; i >= 0; i--) {
          const keyword = parts[i];
          if (!['if', 'elif', 'else'].includes(keyword.name)) continue;
          const suite = parts.slice(i + 1).find((n) => n.name === 'Body');
          if (!suite) continue;
          const line = lineAt(keyword.from);
          tail =
            keyword.name === 'else'
              ? block(suite)
              : [
                  {
                    type: 'if',
                    ...facts(parts[i + 1], keyword.to, suite.from),
                    cond: source.slice(keyword.to, suite.from).trim(),
                    startLine: line,
                    endLine,
                    thenBody: block(suite),
                    elseBody: tail,
                    elseStartLine,
                  },
                ];
          elseStartLine = line;
        }
        if (tail.length) return tail;
      }
    }
    if (body && /^(For|While|ForIn|ForOf)Statement$/.test(node.name)) {
      const header = facts(node, node.from, body.from);
      return [
        {
          type: 'loop',
          ...header,
          header: header.text,
          startLine,
          endLine,
          body: block(body),
        },
      ];
    }
    if (body && node.name === 'TryStatement') {
      const normal = block(body);
      const handlers: ParsedStmt[] = [];
      const final: ParsedStmt[] = [];
      let elseStartLine: number | undefined;
      for (const part of parts) {
        if (part.name === 'CatchClause' || part.name === 'FinallyClause') {
          const b = part.getChild('Block');
          if (!b) continue;
          if (part.name === 'CatchClause') {
            elseStartLine = lineAt(part.from);
            handlers.push(...block(b));
          } else final.push(...block(b));
        }
        if (!['except', 'else', 'finally'].includes(part.name)) continue;
        let suite = part.nextSibling;
        while (suite && suite.name !== 'Body') suite = suite.nextSibling;
        if (!suite) continue;
        if (part.name === 'except') {
          elseStartLine ??= lineAt(part.from);
          handlers.push(...block(suite));
        } else if (part.name === 'else') normal.push(...block(suite));
        else final.push(...block(suite));
      }
      return [
        {
          type: 'if',
          exception: true,
          cond: '尝试执行',
          text: 'try',
          startLine,
          endLine: final.length
            ? Math.max(startLine, final[0].startLine - 1)
            : endLine,
          thenBody: normal,
          elseBody: handlers,
          elseStartLine,
        },
        ...final,
      ];
    }
    const raw = facts(node);
    if (!raw.text || /^[{}()[\],;:\s]+$/.test(raw.text)) return [];
    return [
      { ...classifySimpleStatement(raw.text, startLine), ...raw, endLine },
    ];
  }
  return block(language.parser.parse(source).topNode);
}

// ── Brace-Language Parser (C/C++/Rust/Java/Go/R) ──────────────────────

interface BraceLine {
  text: string;
  lineNo: number;
  endLine: number;
  note?: FlowNote;
}

function parseBraceLines(source: string, isR: boolean): ParsedStmt[] {
  const raw = source.split(/\r?\n/);
  const lines: BraceLine[] = [];
  let note: FlowNote | undefined;
  let balance = 0;
  const mask = (s: string) =>
    s.replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g, ' ');
  raw.forEach((r, idx) => {
    const trimmed = stripComment(r, isR).trim();
    if (!trimmed) {
      if (r.trim() && !balance && !note?.numbered)
        note = readNote(r.trim(), idx + 1);
      return;
    }
    if (IMPORT_RE.test(trimmed)) {
      note = undefined;
      return;
    }
    const previous = lines[lines.length - 1];
    if (
      previous &&
      (balance || (trimmed === '{' && previous.text.endsWith(')')))
    ) {
      previous.text += ' ' + trimmed;
      previous.endLine = idx + 1;
    } else {
      lines.push({ text: trimmed, lineNo: idx + 1, endLine: idx + 1, note });
      note = undefined;
    }
    const clean = mask(trimmed);
    for (let i = 0; i < clean.length; i++) {
      const ch = clean[i];
      if (
        '(['.includes(ch) ||
        (ch === '{' && (balance || /=\s*$/.test(clean.slice(0, i))))
      )
        balance++;
      else if (')]}'.includes(ch) && balance) balance--;
    }
  });

  const collectBlock = (
    arr: BraceLine[],
    startIdx: number,
  ): {
    body: BraceLine[];
    nextIdx: number;
    endLine: number;
    closeText: string;
  } => {
    let depth = 0;
    const body: BraceLine[] = [];
    for (let j = startIdx; j < arr.length; j++) {
      const s = mask(arr[j].text);
      if (j === startIdx) {
        // Start counting from the opening `{` (handles `} else {` cleanly)
        const openPos = s.indexOf('{');
        const slice = openPos >= 0 ? s.slice(openPos) : s;
        for (const ch of slice) {
          if (ch === '{') depth++;
          else if (ch === '}') depth--;
        }
        if (depth <= 0) {
          return { body, nextIdx: j + 1, endLine: arr[j].lineNo, closeText: s };
        }
        continue;
      }
      const prev = depth;
      let closedHere = false;
      for (const ch of s) {
        if (ch === '}') {
          depth--;
          if (depth <= 0 && prev > 0) {
            closedHere = true;
            break;
          }
        } else if (ch === '{') {
          depth++;
        }
      }
      if (closedHere) {
        return { body, nextIdx: j + 1, endLine: arr[j].lineNo, closeText: s };
      }
      body.push(arr[j]);
    }
    const last = arr[arr.length - 1];
    return {
      body,
      nextIdx: arr.length,
      endLine: last?.lineNo ?? 1,
      closeText: '}',
    };
  };

  const parseSeq = (arr: BraceLine[]): ParsedStmt[] => {
    const out: ParsedStmt[] = [];
    let i = 0;
    while (i < arr.length) {
      const cur = arr[i];
      if (cur.text === '{' || cur.text === '}' || cur.text === '};') {
        i++;
        continue;
      }

      // Loop: `while (...) {` or `for (...) {` or Rust `while cond {`
      const loopM = cur.text.match(/^(while|for)\s*(?:\((.+)\)|([^{]+))\s*\{$/);
      if (loopM) {
        const cond = (loopM[2] ?? loopM[3] ?? '').trim();
        const { body, nextIdx, endLine } = collectBlock(arr, i);
        out.push({
          type: 'loop',
          header: truncateLabel(`${loopM[1]} ${cond}`, 34),
          startLine: cur.lineNo,
          note: cur.note,
          text: cur.text,
          endLine,
          body: parseSeq(body),
        });
        i = nextIdx;
        continue;
      }

      // If / else
      const ifM = cur.text.match(/^if\s*(?:\((.+)\)|([^{]+))\s*\{$/);
      if (ifM) {
        const cond = (ifM[1] ?? ifM[2] ?? '').trim();
        const { body, nextIdx, endLine, closeText } = collectBlock(arr, i);
        let j = nextIdx;
        let fullEnd = endLine;
        const elseBody: ParsedStmt[] = [];
        let elseStartLine: number | undefined;

        if (/}\s*else\s*\{/.test(closeText)) {
          elseStartLine = endLine;
          const eRes = collectBlock(arr, nextIdx - 1);
          elseBody.push(...parseSeq(eRes.body));
          fullEnd = eRes.endLine;
          j = eRes.nextIdx;
        } else if (j < arr.length && /^else\s*\{/.test(arr[j].text)) {
          elseStartLine = arr[j].lineNo;
          const eRes = collectBlock(arr, j);
          elseBody.push(...parseSeq(eRes.body));
          fullEnd = eRes.endLine;
          j = eRes.nextIdx;
        }

        out.push({
          type: 'if',
          cond: truncateLabel(cond, 28),
          startLine: cur.lineNo,
          note: cur.note,
          text: cur.text,
          endLine: fullEnd,
          thenBody: parseSeq(body),
          elseBody,
          elseStartLine,
        });
        i = j;
        continue;
      }

      // Function / Class / Impl
      const fnM =
        cur.text.match(
          /^(?:export\s+)?(?:async\s+)?(function|fn|class|struct|impl)\s+([^{]+)\{$/,
        ) ??
        cur.text.match(/^([A-Za-z_]\w*)\s*<-\s*function\s*\(([^)]*)\)\s*\{$/) ??
        cur.text.match(
          /^(?:[A-Za-z_][\w:*&<>]*\s+)+([A-Za-z_]\w*\s*\([^)]*\))\s*\{$/,
        );
      if (fnM && !cur.text.startsWith('return ')) {
        const { body, nextIdx, endLine } = collectBlock(arr, i);
        const isCls =
          fnM[1] === 'class' || fnM[1] === 'struct' || fnM[1] === 'impl';
        const titleRaw =
          fnM.length >= 3 && fnM[2] !== undefined
            ? `${fnM[1]} ${fnM[2].trim()}`
            : fnM[1];
        out.push({
          type: 'func',
          kind: isCls ? 'class' : 'function',
          title: cur.text.includes('<-')
            ? cur.text.split('<-')[0].trim() + '(' + fnM[2] + ')'
            : titleRaw,
          startLine: cur.lineNo,
          note: cur.note,
          text: cur.text,
          endLine,
          body: parseSeq(body),
        });
        i = nextIdx;
        continue;
      }

      out.push({
        ...classifySimpleStatement(cur.text, cur.lineNo),
        note: cur.note,
        text: cur.text,
        endLine: cur.endLine,
      });
      i++;
    }
    return out;
  };

  return parseSeq(lines);
}

export function parseFlowStatements(
  source: string,
  language: string,
): ParsedStmt[] {
  switch (language.toLowerCase()) {
    case 'py':
    case 'python':
      return parseSyntax(source, pythonLanguage);
    case 'js':
    case 'javascript':
      return parseSyntax(source, javascriptLanguage);
    case 'ts':
    case 'typescript':
      return parseSyntax(source, typescriptLanguage);
    case 'jsx':
    case 'javascriptreact':
      return parseSyntax(source, jsxLanguage);
    case 'tsx':
    case 'typescriptreact':
      return parseSyntax(source, tsxLanguage);
    default:
      return parseBraceLines(source, language.toLowerCase() === 'r');
  }
}
