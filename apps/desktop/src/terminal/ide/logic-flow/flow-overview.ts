import { parseFlowStatements, type ParsedStmt } from './flow-statements';

export interface FlowRange {
  startLine: number;
  endLine: number;
}

export interface FlowScope extends FlowRange {
  id: string;
  name: string;
  signature: string;
  description: string;
  kind: 'file' | 'function' | 'class';
  body: ParsedStmt[];
  parentId?: string;
}

export interface FlowStateChange extends FlowRange {
  target: string;
  operation: string;
  text: string;
}

export interface FlowStep extends FlowRange {
  title: string;
  summary: string;
  statements: ParsedStmt[];
  reads: string[];
  writes: string[];
  changes: FlowStateChange[];
  exits: {
    condition: string;
    result: string;
    line: number;
    body: ParsedStmt[];
  }[];
  terminal: boolean;
}

export interface FlowCall extends FlowRange {
  from: FlowScope;
  to: FlowScope;
}

export function rangeLabel(range: FlowRange) {
  return (
    'L' +
    range.startLine +
    (range.endLine > range.startLine ? '–' + range.endLine : '')
  );
}

export function includesLine(range: FlowRange, line: number | null) {
  return line !== null && range.startLine <= line && range.endLine >= line;
}

export function scopeAtLine(scopes: FlowScope[], line: number | null) {
  let match = scopes[0];
  for (const scope of scopes) {
    if (
      includesLine(scope, line) &&
      scope.startLine >= match.startLine &&
      scope.endLine <= match.endLine
    )
      match = scope;
  }
  return match;
}

function visit(body: ParsedStmt[], fn: (st: ParsedStmt) => void) {
  for (const st of body) {
    fn(st);
    if (st.type === 'loop') visit(st.body, fn);
    if (st.type === 'if') {
      visit(st.thenBody, fn);
      visit(st.elseBody, fn);
    }
  }
}

const namePattern = /[\p{L}_$][\p{L}\p{N}_$]*/u;
const namesPattern = /[\p{L}_$][\p{L}\p{N}_$]*/gu;
function signatureName(signature: string) {
  const prefix = signature.split(/[=(]/)[0].replace(/<[^<>]*>\s*$/, '');
  return prefix.match(namesPattern)?.at(-1) ?? signature;
}

function fallbackTokens(text: string) {
  return text.replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g, ' ');
}

// Keep declarations in their own scope, even when nested inside control flow.
// Only resolve direct lexical calls. Dispatch through arbitrary receivers is unknown.
export function analyzeFlow(
  source: string,
  language: string,
  fileName: string,
) {
  const root: FlowScope = {
    id: 'file',
    name: fileName,
    signature: fileName,
    description: '文件主流程',
    kind: 'file',
    startLine: 1,
    endLine: source.split('\n').length,
    body: parseFlowStatements(source, language),
  };
  const scopes = [root];
  const byId = new Map([[root.id, root]]);
  const definitions = new Map<string, FlowScope[]>();
  const sites: { from: FlowScope; name: string; statement: ParsedStmt }[] = [];
  function collect(scope: FlowScope) {
    visit(scope.body, (st) => {
      if (st.type === 'func') {
        const name = signatureName(st.title);
        const key = scope.id + '/' + name;
        const siblings = definitions.get(key) ?? [];
        const child: FlowScope = {
          id: key + '#' + siblings.length,
          parentId: scope.id,
          name,
          signature: st.title,
          description: st.doc || st.note?.title || '',
          kind: st.kind,
          body: st.body,
          startLine: st.startLine,
          endLine: st.endLine,
        };
        siblings.push(child);
        definitions.set(key, siblings);
        scopes.push(child);
        byId.set(child.id, child);
        collect(child);
        return;
      }
      const names =
        st.calls ??
        Array.from(
          fallbackTokens(st.text ?? '').matchAll(
            /(?<![\w.])([A-Za-z_]\w*)\s*\(/g,
          ),
          (m) => m[1],
        );
      for (const name of names)
        sites.push({ from: scope, name, statement: st });
    });
  }
  collect(root);
  const calls: FlowCall[] = [];
  for (const site of sites) {
    let owner: FlowScope | undefined = site.from;
    let name = site.name;
    if (name.includes('.')) {
      if (!/^(self|this)\.[^.]+$/.test(name)) continue;
      name = name.split('.')[1];
      while (owner && owner.kind !== 'class')
        owner = byId.get(owner.parentId ?? '');
    }
    while (owner) {
      const targets = definitions.get(owner.id + '/' + name);
      if (targets) {
        if (targets.length === 1)
          calls.push({
            from: site.from,
            to: targets[0],
            startLine: site.statement.startLine,
            endLine:
              site.statement.type === 'simple'
                ? site.statement.endLine
                : site.statement.startLine,
          });
        break;
      }
      owner = byId.get(owner.parentId ?? '');
    }
  }
  return { root, scopes, calls };
}

function changeOf(st: ParsedStmt): FlowStateChange | undefined {
  if (st.type !== 'simple' || st.kind === 'output' || st.kind === 'return')
    return;
  const text = st.text ?? st.label;
  const assign = text.match(
    /^(?:(?:const|var|let|mut|int|float|double|bool|auto|long|char|String)\s+)*([\p{L}_$][\p{L}\p{N}_$]*(?:(?:\.[\w$]+)|(?:\[[^\]\n]+\]))*)\s*(?::\s*[\w<>, [\]|]+)?\s*(=(?!=|>)|[-+*/%&|^]=|:=|<-|\+\+|--)/u,
  );
  const mutation = text.match(
    /^([\w$]+(?:\.[\w$]+|\[[^\]\n]+\])*)\.(append|extend|update|add|insert|remove|clear|pop|push|set|delete|splice|sort|reverse)\s*\(/,
  );
  const del = text.match(/^del\s+([^\s,]+)/);
  const target = assign?.[1] ?? mutation?.[1] ?? del?.[1];
  if (!target) return;
  return {
    target,
    operation: assign?.[2] ?? mutation?.[2] ?? 'del',
    text,
    startLine: st.startLine,
    endLine: st.endLine,
  };
}

function loopBindings(st: ParsedStmt): string[] {
  if (st.type !== 'loop') return [];
  const head = st.header.match(
    /^for\s*(?:\(\s*)?(?:(?:const|let|var)\s+)?([\p{L}\p{N}_$,\s]+?)\s+(?:of|in)\b/u,
  );
  return head?.[1].match(namesPattern) ?? [];
}

function dataFor(group: ParsedStmt[]) {
  const reads = new Set<string>(),
    writes = new Set<string>();
  const changes: FlowStateChange[] = [];
  visit(group, (st) => {
    if (st.type === 'func') return;
    const bindings = loopBindings(st);
    for (const name of bindings) writes.add(name);
    const change = changeOf(st);
    const base = change?.target.match(namePattern)?.[0];
    if (change && base) {
      changes.push(change);
      writes.add(base);
    }
    const tokens =
      st.identifiers ?? fallbackTokens(st.text ?? '').match(namesPattern) ?? [];
    for (const token of tokens) {
      if (bindings.includes(token)) continue;
      if (
        !st.identifiers &&
        /^(if|else|while|for|in|return|throw|let|mut|int|const|true|false|var|double|float)$/.test(
          token,
        )
      )
        continue;
      if (
        change &&
        token === change.target &&
        /^(=|:=|<-)$/.test(change.operation)
      ) {
        const rhs = change.text.slice(
          change.text.indexOf(change.operation) + change.operation.length,
        );
        if (!fallbackTokens(rhs).match(namesPattern)?.includes(token)) continue;
      }
      reads.add(token);
    }
  });
  return { reads: [...reads], writes: [...writes], changes };
}

function earlyExit(st: ParsedStmt) {
  if (st.type !== 'if' || st.exception || st.elseBody.length) return [];
  const last = st.thenBody.at(-1);
  if (last?.type !== 'simple' || last.kind !== 'return') return [];
  const output = st.thenBody.find(
    (s) => s.type === 'simple' && s.kind === 'output',
  );
  const message = output?.text?.match(/["']([^"'\n{]+)/)?.[1]?.trim();
  return [
    {
      condition: st.cond,
      result: message ? message + ' · ' + last.label : last.label,
      line: last.startLine,
      body: st.thenBody,
    },
  ];
}

function summarize(group: ParsedStmt[], terminal: boolean): FlowStep {
  const first = group[0],
    last = group[group.length - 1];
  const data = dataFor(group);
  const exits = group.flatMap(earlyExit);
  const head =
    group.find((st) => st.type === 'if' || st.type === 'loop') ?? first;
  const names =
    data.writes.slice(0, 3).join('、') + (data.writes.length > 3 ? ' 等' : '');
  let title = '',
    summary = '';
  if (terminal && last.type === 'simple') {
    title = last.label;
    summary = group.length > 1 ? '输出结果并结束' : '结束当前路径';
  } else if (head.type === 'if') {
    title = head.exception
      ? '处理异常'
      : exits.length
        ? '校验条件'
        : /^__name__\s*==/.test(head.cond)
          ? '程序入口'
          : '条件分支';
    summary = head.exception
      ? '尝试执行与异常处理'
      : head.cond.replace(/\s+/g, ' ');
  } else if (head.type === 'loop') {
    title = /^for\b/.test(head.header) ? '遍历处理' : '循环处理';
    summary = head.header;
  } else if (head.type === 'simple') {
    const action = head.calls?.[0];
    title =
      head.kind === 'output'
        ? '输出信息'
        : head.kind === 'data'
          ? '读写数据'
          : action && !names
            ? '调用 ' + action + '()'
            : names
              ? (data.changes.some(
                  (c) =>
                    !['=', '<-', ':='].includes(c.operation) ||
                    /[.[]/.test(c.target),
                )
                  ? '更新 '
                  : '设置 ') + names
              : head.label;
    summary =
      group.length === 1
        ? head.label
        : group.length + ' 条语句 · ' + head.label;
  }
  if (first.note && !terminal) {
    if (data.changes.length && head.type === 'simple')
      summary = data.changes
        .slice(0, 3)
        .map(
          (c) =>
            c.target +
            (/^\w+$/.test(c.operation) ? '.' + c.operation + '()' : ''),
        )
        .join(' · ');
    title = first.note.title;
  }
  if (summary === title) summary = '';
  return {
    title,
    summary,
    ...data,
    statements: group,
    exits,
    terminal,
    startLine: first.note?.line ?? first.startLine,
    endLine: last.endLine,
  };
}

// A numbered comment describes a whole phase. Unnumbered notes inside that
// phase annotate the implementation, not a new step. Never merge declarations.
export function buildFlowSteps(scope: FlowScope): FlowStep[] {
  const steps: FlowStep[] = [];
  let current: ParsedStmt[] = [];
  function flush(terminal = false) {
    if (current.length) steps.push(summarize(current, terminal));
    current = [];
  }
  for (const [i, st] of scope.body.entries()) {
    if (st.type === 'func') {
      flush();
      continue;
    }
    const prev = current.at(-1);
    const numbered = current[0]?.note?.numbered;
    if (st.type === 'simple' && st.kind === 'return') {
      if (
        prev?.type !== 'simple' ||
        prev.kind !== 'output' ||
        current.length > 1
      )
        flush();
      current.push(st);
      flush(true);
      continue;
    }
    const next = scope.body[i + 1];
    const outputBeforeReturn =
      st.type === 'simple' &&
      st.kind === 'output' &&
      next?.type === 'simple' &&
      next.kind === 'return';
    if (st.note?.numbered || outputBeforeReturn) flush();
    else if (!numbered && prev) {
      const adjacent = prev.endLine + 1 === st.startLine && !st.note;
      const related =
        prev.type === 'simple' &&
        ((st.type === 'simple' &&
          st.kind === prev.kind &&
          ['assign', 'output', 'data'].includes(st.kind)) ||
          (prev.kind === 'assign' && earlyExit(st).length > 0));
      if (!adjacent || !related || current.length >= 8) flush();
    }
    current.push(st);
  }
  flush();
  return steps;
}

// ── P1/P3 Semantic Extensions: L3 Sub-Algorithm, Data Flow & Replay Mapping ──

export interface FlowModel {
  root: FlowScope;
  scopes: FlowScope[];
  calls: FlowCall[];
}

export interface StepSubBranch {
  label: string;
  tone: 'normal' | 'exit' | 'alt';
  items: StepSubItem[];
}

export interface StepSubItem extends FlowRange {
  kind: 'action' | 'decision' | 'loop' | 'exit' | 'output' | 'try';
  title: string;
  detail: string;
  branches?: StepSubBranch[];
}

export interface DataFlowLink {
  variable: string;
  fromStepIndex: number | null;
  toStepIndex: number;
  kind: 'param' | 'external' | 'derived';
}

export interface DataFlowVariableSummary {
  name: string;
  origin: 'param' | 'external' | 'local';
  producedBy: number[];
  consumedBy: number[];
  mutatedBy: number[];
  targets: string[];
}

export interface ScopeDataFlow {
  params: string[];
  externalReads: string[];
  localVars: string[];
  mutatedTargets: Array<{
    target: string;
    operation: string;
    stepIndex: number;
    startLine: number;
    endLine: number;
  }>;
  links: DataFlowLink[];
  variables: DataFlowVariableSummary[];
}

export interface StepReplayMetrics {
  hitCount: number;
  firstTraceIndex: number;
  lastTraceIndex: number;
  isCurrent: boolean;
}

const BUILTIN_IGNORE = new Set([
  'print',
  'len',
  'range',
  'int',
  'float',
  'str',
  'bool',
  'dict',
  'list',
  'set',
  'tuple',
  'sum',
  'min',
  'max',
  'abs',
  'round',
  'enumerate',
  'zip',
  'sorted',
  'isinstance',
  'type',
  'input',
  'open',
  'True',
  'False',
  'None',
  'self',
  'cls',
  'this',
  'console',
  'Math',
  'Object',
  'Array',
  'Number',
  'String',
  'Boolean',
  'undefined',
  'null',
]);

/**
 * Extracts parameter identifiers from a function signature (Python/JS/TS/Rust/C/R).
 */
export function extractScopeParameters(signature: string): string[] {
  const bareArrow = signature.match(
    /=\s*(?:async\s+)?([\p{L}_$][\p{L}\p{N}_$]*)\s*=>$/u,
  );
  if (bareArrow) return [bareArrow[1]];
  const open = signature.indexOf('(');
  const close = signature.lastIndexOf(')');
  if (open < 0 || close <= open + 1) return [];
  const raw = signature.slice(open + 1, close);
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i];
    if (ch === '(' || ch === '[' || ch === '{' || ch === '<') depth += 1;
    else if (ch === ')' || ch === ']' || ch === '}' || ch === '>') {
      depth = Math.max(0, depth - 1);
    } else if (ch === ',' && depth === 0) {
      parts.push(raw.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(raw.slice(start));

  const params: string[] = [];
  for (const part of parts) {
    const clean = part
      .split('=')[0]
      .split(':')[0]
      .replace(/^\s*(?:const|let|var|mut|ref|\*{1,2}|\.{3})\s*/g, '')
      .trim();
    if (!clean) continue;
    const match = clean.match(namesPattern);
    const id = match?.at(-1);
    if (id && !BUILTIN_IGNORE.has(id) && !params.includes(id)) {
      params.push(id);
    }
  }
  return params;
}

/**
 * Decomposes a single L2 FlowStep into L3 micro-algorithm items (inline expansion).
 * Keeps every sub-item anchored to exact source lines.
 */
export function buildStepSubItems(step: FlowStep): StepSubItem[] {
  const convert = (stmts: ParsedStmt[], depth = 0): StepSubItem[] => {
    if (depth > 2 && stmts.length) {
      return [
        {
          kind: 'action',
          title: '查看嵌套代码 · ' + stmts.length + ' 条语句',
          detail: '',
          startLine: stmts[0].startLine,
          endLine: stmts[stmts.length - 1].endLine,
        },
      ];
    }
    const items: StepSubItem[] = [];
    for (const st of stmts) {
      if (st.type === 'func') continue;
      if (st.type === 'simple') {
        const kind: StepSubItem['kind'] =
          st.kind === 'return' || st.kind === 'jump'
            ? 'exit'
            : st.kind === 'output'
              ? 'output'
              : 'action';
        const subNote =
          st.note && !st.note.numbered && st.note.title !== step.title
            ? st.note.title
            : '';
        const multiline = st.endLine > st.startLine && st.text;
        const call = st.calls?.[0];
        const title =
          multiline && call && multiline.startsWith(call + '(')
            ? call + '()'
            : multiline
              ? (changeOf(st)?.target ?? '多行语句')
              : st.label;
        items.push({
          kind,
          title: subNote || title,
          detail:
            multiline || (subNote && subNote !== st.label ? st.label : ''),
          startLine: st.startLine,
          endLine: st.endLine,
        });
      } else if (st.type === 'if') {
        const exits = earlyExit(st);
        const thenItems = convert(st.thenBody, depth + 1);
        const elseItems = convert(st.elseBody, depth + 1);
        const branches: StepSubBranch[] = [];
        if (st.exception) {
          branches.push({
            label: '正常执行',
            tone: 'normal',
            items: thenItems,
          });
          if (elseItems.length) {
            branches.push({
              label: '捕获异常',
              tone: 'exit',
              items: elseItems,
            });
          }
        } else if (exits.length > 0) {
          branches.push({
            label: '满足条件 → 提前退出',
            tone: 'exit',
            items: thenItems,
          });
          branches.push({
            label: '否则 → 继续下一步',
            tone: 'normal',
            items: [],
          });
        } else {
          branches.push({
            label: '是',
            tone: 'normal',
            items: thenItems,
          });
          if (elseItems.length) {
            branches.push({
              label: '否',
              tone: 'alt',
              items: elseItems,
            });
          }
        }
        items.push({
          kind: st.exception ? 'try' : 'decision',
          title: st.exception ? '尝试执行并捕获异常' : `${st.cond} ?`,
          detail: exits[0]?.result ?? '',
          startLine: st.startLine,
          endLine: st.endLine,
          branches,
        });
      } else if (st.type === 'loop') {
        const bodyItems = convert(st.body, depth + 1);
        items.push({
          kind: 'loop',
          title: st.note?.title || st.header,
          detail: st.note?.title ? st.header : `${st.body.length} 条循环体语句`,
          startLine: st.startLine,
          endLine: st.endLine,
          branches: bodyItems.length
            ? [{ label: '循环体', tone: 'normal', items: bodyItems }]
            : undefined,
        });
      }
    }
    return items;
  };
  return convert(step.statements);
}

/**
 * Returns true when an L2 step holds richer inner structure worth expanding to L3.
 */
export function canExpandFlowStep(step: FlowStep): boolean {
  if (step.statements.length > 1) return true;
  const only = step.statements[0];
  if (!only) return false;
  return (
    only.endLine > only.startLine || only.type === 'if' || only.type === 'loop'
  );
}

/**
 * Computes producer -> consumer data lineage and state mutations across a scope's steps.
 */
export function buildScopeDataFlow(
  scope: FlowScope,
  steps: readonly FlowStep[],
): ScopeDataFlow {
  const params =
    scope.kind === 'function' ? extractScopeParameters(scope.signature) : [];
  const paramSet = new Set(params);
  const declaredFunctions = new Set<string>();
  visit(scope.body, (st) => {
    if (st.type === 'func') declaredFunctions.add(signatureName(st.title));
  });

  const lastProducer = new Map<string, number>();
  const externalSet = new Set<string>();
  const localSet = new Set<string>();
  const links: DataFlowLink[] = [];
  const varMap = new Map<string, DataFlowVariableSummary>();
  const mutatedTargets: ScopeDataFlow['mutatedTargets'] = [];

  const getVar = (
    name: string,
    defaultOrigin: DataFlowVariableSummary['origin'],
  ): DataFlowVariableSummary => {
    let entry = varMap.get(name);
    if (!entry) {
      entry = {
        name,
        origin: paramSet.has(name) ? 'param' : defaultOrigin,
        producedBy: [],
        consumedBy: [],
        mutatedBy: [],
        targets: [],
      };
      varMap.set(name, entry);
    }
    return entry;
  };

  for (const p of params) {
    getVar(p, 'param');
  }

  for (let i = 0; i < steps.length; i += 1) {
    const step = steps[i];
    const seenLinkKey = new Set<string>();
    const definedInThisStep = new Set<string>();

    // Walk statements in exact execution order inside step i so intra-step
    // definitions (`price = ...; cost = price * quantity`) classify as locals
    // rather than bogus external reads.
    const processStmt = (st: ParsedStmt) => {
      if (st.type === 'func') return;
      for (const name of loopBindings(st)) {
        definedInThisStep.add(name);
        if (!paramSet.has(name)) localSet.add(name);
        lastProducer.set(name, i);
        const variable = getVar(name, 'local');
        if (!variable.producedBy.includes(i)) variable.producedBy.push(i);
      }
      const change = changeOf(st);
      const changeBase = change?.target.match(namePattern)?.[0];
      const isPureDef =
        Boolean(change && changeBase) &&
        ['=', '<-', ':='].includes(change!.operation) &&
        !/[.[]/.test(change!.target);

      const tokens =
        st.identifiers ??
        fallbackTokens(st.text ?? '').match(namesPattern) ??
        [];
      for (const rawName of tokens) {
        if (BUILTIN_IGNORE.has(rawName) || declaredFunctions.has(rawName)) {
          continue;
        }
        if (
          !st.identifiers &&
          /^(if|else|while|for|in|return|throw|let|mut|int|const|true|false|var|double|float)$/.test(
            rawName,
          )
        ) {
          continue;
        }
        if (isPureDef && rawName === change!.target) {
          const opPos = change!.text.indexOf(change!.operation);
          const rhs =
            opPos >= 0
              ? change!.text.slice(opPos + change!.operation.length)
              : '';
          if (!fallbackTokens(rhs).match(namesPattern)?.includes(rawName)) {
            continue;
          }
        }

        // Intra-step read of a variable just defined earlier in this same step
        if (definedInThisStep.has(rawName)) {
          const v = getVar(rawName, 'local');
          if (!v.consumedBy.includes(i)) v.consumedBy.push(i);
          continue;
        }

        const producerIdx = lastProducer.get(rawName);
        const isParam = paramSet.has(rawName);
        let kind: DataFlowLink['kind'];
        let fromStepIndex: number | null;
        if (producerIdx !== undefined && producerIdx !== i) {
          kind = 'derived';
          fromStepIndex = producerIdx;
        } else if (isParam) {
          kind = 'param';
          fromStepIndex = null;
        } else {
          kind = 'external';
          fromStepIndex = null;
          if (!localSet.has(rawName)) externalSet.add(rawName);
        }

        const v = getVar(rawName, kind === 'derived' ? 'local' : kind);
        if (!v.consumedBy.includes(i)) v.consumedBy.push(i);
        const lk = `${rawName}:${fromStepIndex ?? 'in'}->${i}`;
        if (!seenLinkKey.has(lk)) {
          seenLinkKey.add(lk);
          links.push({
            variable: rawName,
            fromStepIndex,
            toStepIndex: i,
            kind,
          });
        }
      }

      if (change && changeBase && !BUILTIN_IGNORE.has(changeBase)) {
        const isMutation = !isPureDef;
        if (isMutation) {
          mutatedTargets.push({
            target: change.target,
            operation: change.operation,
            stepIndex: i,
            startLine: change.startLine,
            endLine: change.endLine,
          });
        }
        const origin: DataFlowVariableSummary['origin'] = paramSet.has(
          changeBase,
        )
          ? 'param'
          : externalSet.has(changeBase) ||
              (isMutation && !localSet.has(changeBase))
            ? 'external'
            : 'local';
        if (origin === 'local') {
          localSet.add(changeBase);
          definedInThisStep.add(changeBase);
        }
        const v = getVar(changeBase, origin);
        if (!v.producedBy.includes(i)) v.producedBy.push(i);
        if (isMutation && !v.mutatedBy.includes(i)) v.mutatedBy.push(i);
        if (!v.targets.includes(change.target)) v.targets.push(change.target);
        lastProducer.set(changeBase, i);
      }

      if (st.type === 'loop') {
        for (const child of st.body) processStmt(child);
      } else if (st.type === 'if') {
        for (const child of st.thenBody) processStmt(child);
        for (const child of st.elseBody) processStmt(child);
      }
    };

    for (const st of step.statements) {
      processStmt(st);
    }
  }

  return {
    params,
    externalReads: [...externalSet],
    localVars: [...localSet],
    mutatedTargets,
    links,
    variables: [...varMap.values()].filter(
      (v) =>
        v.consumedBy.length > 0 ||
        v.producedBy.length > 0 ||
        v.mutatedBy.length > 0,
    ),
  };
}

/**
 * Maps real Step-Through execution trace lines onto L2 FlowSteps.
 */
export function buildStepReplayMap(
  steps: readonly FlowStep[],
  traceSteps: readonly { line: number }[] | undefined,
  currentTraceIndex: number,
  userLineCount: number,
): Map<number, StepReplayMetrics> {
  const map = new Map<number, StepReplayMetrics>();
  if (!traceSteps || traceSteps.length === 0) return map;

  // Steps are in source order. Repeated loop visits share the same lookup.
  const byLine = new Map<number, number>();
  for (let t = 0; t <= currentTraceIndex && t < traceSteps.length; t += 1) {
    const line = traceSteps[t].line;
    if (line <= 0 || line > userLineCount) continue;
    let stepIdx = byLine.get(line);
    if (stepIdx === undefined) {
      let lo = 0,
        hi = steps.length;
      while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (steps[mid].endLine < line) lo = mid + 1;
        else hi = mid;
      }
      stepIdx = lo < steps.length && includesLine(steps[lo], line) ? lo : -1;
      byLine.set(line, stepIdx);
    }
    if (stepIdx < 0) continue;
    const existing = map.get(stepIdx);
    if (!existing) {
      map.set(stepIdx, {
        hitCount: 1,
        firstTraceIndex: t,
        lastTraceIndex: t,
        isCurrent: t === currentTraceIndex,
      });
    } else {
      existing.hitCount += 1;
      existing.lastTraceIndex = t;
      if (t === currentTraceIndex) existing.isCurrent = true;
    }
  }
  return map;
}

/**
 * Produces a concise, 100% factual local explanation for a step (strictly separated from AI).
 */
export function buildLocalStepInsight(
  step: FlowStep,
  stepNumber: number,
): string {
  const parts: string[] = [];
  parts.push(`第 ${stepNumber} 步（${rangeLabel(step)}）`);
  if (step.exits.length > 0) {
    parts.push(
      `前置校验：若 ${step.exits[0].condition} 则提前退出（${step.exits[0].result}）`,
    );
  }
  if (step.changes.length > 0) {
    const changed = step.changes
      .slice(0, 3)
      .map((c) =>
        /^\w+$/.test(c.operation)
          ? `${c.target}.${c.operation}()`
          : ['=', ':=', '<-'].includes(c.operation)
            ? c.target
            : `${c.target} ${c.operation}`,
      )
      .join('、');
    parts.push(`更新 ${changed}`);
  }
  const cleanReads = step.reads.filter((r) => !BUILTIN_IGNORE.has(r));
  if (
    cleanReads.length > 0 &&
    step.changes.length === 0 &&
    step.exits.length === 0
  ) {
    parts.push(`读取 ${cleanReads.slice(0, 4).join('、')}`);
  }
  if (step.statements.length > 1) {
    parts.push(`共聚合 ${step.statements.length} 条语句，双击可展开局部算法`);
  }
  return parts.join(' · ');
}
