import { pythonLanguage } from '@codemirror/lang-python';
import type { CodeLabCell } from '../terminal-codelab-model';

interface Symbols {
  reads: Set<string>;
  writes: Set<string>;
  simple: boolean;
}
type Node = ReturnType<typeof pythonLanguage.parser.parse>['topNode'];
const scalarNodes = new Set([
  'Script',
  'AssignStatement',
  'AssignOp',
  'VariableName',
  'BinaryExpression',
  'ParenthesizedExpression',
  'UnaryExpression',
  '(',
  ')',
  'ArithOp',
  '*',
  'Number',
]);

// Strings, comments and attribute names don't create variable dependencies.
function pythonSymbols(source: string, symbols: Symbols) {
  const root = pythonLanguage.parser.parse(source).topNode;
  const text = (node: Node) => source.slice(node.from, node.to);
  const read = (name: string) => {
    if (!symbols.writes.has(name)) symbols.reads.add(name);
  };
  const write = (name: string) => symbols.writes.add(name);
  let safe =
    source.length <= 256 && root.getChildren('AssignStatement').length === 1;
  const cursor = root.cursor();
  do {
    const n = cursor.node;
    if (!scalarNodes.has(n.name) || n.type.isError) safe = false;
    if (n.name === 'ArithOp' && !['+', '-', '*', '/'].includes(text(n)))
      safe = false;
    if (n.name === 'Number' && !/^\d{1,10}(\.\d{1,10})?$/.test(text(n)))
      safe = false;
  } while (cursor.next());
  const references = (n: Node) => {
    const it = n.cursor();
    do {
      const v = it.node;
      if (
        v.name === 'VariableName' &&
        !(v.parent?.name === 'ArgList' && v.nextSibling?.name === 'AssignOp')
      )
        read(text(v));
      if (v.name === 'CallExpression') {
        const match = /^(sm_save|sm_load)\s*\(\s*['"]([^'"]+)['"]/.exec(
          text(v),
        );
        if (match) (match[1] === 'sm_load' ? read : write)('bus:' + match[2]);
      }
    } while (it.next() && it.from < n.to);
  };
  for (let s = root.firstChild; s; s = s.nextSibling) {
    if (s.name === 'Comment') continue;
    if (s.name === 'ImportStatement') {
      const parts =
        text(s)
          .split(/\bimport\s+/)
          .at(-1)
          ?.replace(/[()]/g, '')
          .split(',') ?? [];
      for (const part of parts) {
        const name = part
          .trim()
          .split(/\s+as\s+/)
          .at(-1)
          ?.split('.')[0];
        if (name) write(name);
      }
    } else if (s.name === 'AssignStatement' || s.name === 'UpdateStatement') {
      const op = s.getChild('AssignOp') ?? s.getChild('UpdateOp');
      if (!op) {
        safe = false;
        references(s);
        continue;
      }
      const names: string[] = [];
      for (let n = s.firstChild; n; n = n.nextSibling) {
        if (n.to <= op.from && n.name === 'VariableName') {
          names.push(text(n));
          if (s.name === 'UpdateStatement') read(text(n));
        } else {
          references(n);
          if (
            n.to <= op.from &&
            n.name === 'MemberExpression' &&
            n.firstChild?.name === 'VariableName'
          )
            names.push(text(n.firstChild));
        }
      }
      names.forEach(write);
    } else if (s.name === 'WithStatement') {
      // A with block does not introduce a new scope. This includes the DuckDB
      // context manager used in the explorer's generated analysis cell.
      const body = s.getChild('Body');
      for (let n = s.firstChild; n && n.name !== 'Body'; n = n.nextSibling) {
        if (n.name === 'VariableName' && n.prevSibling?.name === 'as')
          write(text(n));
        else references(n);
      }
      for (let n = body?.firstChild; n; n = n.nextSibling) {
        if (
          n.name === 'AssignStatement' &&
          n.firstChild?.name === 'VariableName'
        ) {
          const op = n.getChild('AssignOp');
          for (let v = op?.nextSibling; v; v = v.nextSibling) references(v);
          write(text(n.firstChild));
        } else references(n);
      }
    } else if (
      s.name === 'FunctionDefinition' ||
      s.name === 'ClassDefinition'
    ) {
      const name = s.getChild('VariableName');
      if (name) write(text(name));
      references(s);
    } else {
      references(s);
      const inplace = /^(\w+)\.\w+\([\s\S]*\binplace\s*=\s*True/.exec(text(s));
      if (inplace) write(inplace[1]);
    }
  }
  symbols.simple =
    safe &&
    symbols.writes.size === 1 &&
    /^[a-zA-Z]\w*\s*=(?!=)[\s\dA-Za-z_().+*/-]+$/.test(source.trim()) &&
    !source.includes('**') &&
    !source.includes('//') &&
    !source.includes('\n') &&
    Array.from(symbols.reads).every((n) => !symbols.writes.has(n));
}
function analyze(cell: CodeLabCell) {
  const result: Symbols = {
    reads: new Set(),
    writes: new Set(),
    simple: false,
  };
  const src = cell.source;
  if (cell.language === 'python') pythonSymbols(src, result);
  if (cell.language === 'sql') {
    for (const m of src.matchAll(/\b(?:from|join)\s+["\x60]?([\w\p{L}]+)/giu))
      result.reads.add('bus:' + m[1]);
    if (cell.sqlResultVar?.trim()) {
      result.writes.add('bus:' + cell.sqlResultVar.trim());
      result.writes.add(cell.sqlResultVar.trim());
    }
  }
  if (cell.language === 'r') {
    for (const match of src.matchAll(
      /\bsm_(load|save)\s*\(\s*['"]([^'"]+)['"]/g,
    )) {
      (match[1] === 'load' ? result.reads : result.writes).add(
        'bus:' + match[2],
      );
    }
    for (const match of src.matchAll(
      /^[ \t]*([a-zA-Z][\w.]*)\s*(?:<-|=(?!=))/gm,
    ))
      result.writes.add('r:' + match[1]);
    for (const match of src.matchAll(/\b[a-zA-Z][\w.]*/g))
      result.reads.add('r:' + match[0]);
  }
  return result;
}

export interface DependencyNode {
  cell: CodeLabCell;
  index: number;
  parents: DependencyNode[];
  outputs: string[];
  stale: boolean;
  automatic: boolean;
}
export function createDependencyAnalyzer() {
  const cache = new Map<
    string,
    { signature: string; symbols: Symbols; last?: string; prior?: Set<string> }
  >();
  return (cells: CodeLabCell[]) => {
    const producers = new Map<string, DependencyNode>();
    const removed = new Set<string>();
    const nodes: DependencyNode[] = [];
    const ids = new Set(cells.map((c) => c.id));
    for (const id of cache.keys()) if (!ids.has(id)) cache.delete(id);
    cells.forEach((cell, index) => {
      if (cell.kind !== 'code') return;
      const signature =
        cell.language + '\0' + cell.sqlResultVar + '\0' + cell.source;
      let item = cache.get(cell.id);
      if (!item || item.signature !== signature) {
        item = { ...item, signature, symbols: analyze(cell) };
        cache.set(cell.id, item);
      }
      if (cell.lastExecutedSource && cell.lastExecutedSource !== cell.source) {
        if (item.last !== cell.lastExecutedSource) {
          item.last = cell.lastExecutedSource;
          item.prior = analyze({
            ...cell,
            source: cell.lastExecutedSource,
          }).writes;
        }
        for (const name of item.prior ?? []) removed.add(name);
      }
      if (!cell.source.trim()) return;
      const { reads, writes, simple } = item.symbols;
      const parents = new Set<DependencyNode>();
      let automatic = simple;
      for (const name of reads) {
        const p = producers.get(name);
        if (p) parents.add(p);
        if (!p?.automatic) automatic = false;
      }
      const node: DependencyNode = {
        cell,
        index,
        parents: [...parents],
        outputs: [...writes],
        automatic,
        stale:
          [...reads].some((name) => removed.has(name)) ||
          cell.status !== 'success' ||
          cell.lastExecutedSource !== cell.source ||
          [...parents].some(
            (p) =>
              p.stale ||
              (p.cell.executionCount ?? 0) > (cell.executionCount ?? 0),
          ),
      };
      nodes.push(node);
      for (const name of writes) {
        removed.delete(name);
        producers.set(name, node);
      }
    });
    return nodes;
  };
}

export function affected(nodes: DependencyNode[], roots: Set<string>) {
  // Edges always point from a preceding definition to a later consumer.
  const subset = new Set<DependencyNode>();
  for (const node of nodes)
    if (roots.has(node.cell.id) || node.parents.some((p) => subset.has(p)))
      subset.add(node);
  for (let i = nodes.length - 1; i >= 0; i--) {
    const n = nodes[i];
    if (subset.has(n)) for (const p of n.parents) if (p.stale) subset.add(p);
  }
  return nodes.filter((n) => subset.has(n));
}

// Recreate all scalar inputs rather than relying on live variables, which may
// have been reassigned to arbitrary objects by a later cell in this kernel.
export function automaticQueue(nodes: DependencyNode[], edits: Set<string>) {
  const selected = new Set<DependencyNode>();
  for (const n of nodes) {
    if (
      n.automatic &&
      ((edits.has(n.cell.id) && n.stale) ||
        n.parents.some((p) => selected.has(p)))
    )
      selected.add(n);
  }
  for (let i = nodes.length - 1; i >= 0; i--) {
    if (selected.has(nodes[i]))
      for (const p of nodes[i].parents) selected.add(p);
  }
  return nodes.filter((n) => selected.has(n));
}
