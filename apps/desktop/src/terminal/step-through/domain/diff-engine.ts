/* ==========================================================================
   Step-Through Diff Engine, Natural-Language Narration & Guess Mode Engine
   Pure deterministic functions (zero React / DOM dependencies).
   ========================================================================== */

import {
  formatTraceValueForLang,
  isScalarTraceValue,
  traceValuesEqual,
  type GuessChallenge,
  type HeapObject,
  type StepDiffSummary,
  type StepThroughLanguage,
  type StepThroughTrace,
  type TraceStep,
  type TraceValue,
} from './types';

function diffHeapObjects(
  prevObj: HeapObject | undefined,
  currObj: HeapObject,
  changedHeapIds: Set<string>,
  changedHeapCells: Set<string>,
): void {
  if (!prevObj) {
    changedHeapIds.add(currObj.id);
    if (currObj.items) {
      for (let i = 0; i < currObj.items.length; i += 1) {
        changedHeapCells.add(`${currObj.id}::${i}`);
      }
    }
    if (currObj.entries) {
      for (const e of currObj.entries) {
        changedHeapCells.add(`${currObj.id}::${e.key}`);
      }
    }
    if (currObj.fields) {
      for (const f of currObj.fields) {
        changedHeapCells.add(`${currObj.id}::${f.name}`);
      }
    }
    return;
  }

  let mutated = false;
  if (currObj.items) {
    const prevItems = prevObj.items ?? [];
    if (prevItems.length !== currObj.items.length) mutated = true;
    for (let i = 0; i < currObj.items.length; i += 1) {
      if (!traceValuesEqual(prevItems[i], currObj.items[i])) {
        mutated = true;
        changedHeapCells.add(`${currObj.id}::${i}`);
      }
    }
  }

  if (currObj.entries) {
    const prevMap = new Map(
      (prevObj.entries ?? []).map((e) => [e.key, e.value] as const),
    );
    if (prevMap.size !== currObj.entries.length) mutated = true;
    for (const entry of currObj.entries) {
      if (!traceValuesEqual(prevMap.get(entry.key), entry.value)) {
        mutated = true;
        changedHeapCells.add(`${currObj.id}::${entry.key}`);
      }
    }
  }

  if (currObj.fields) {
    const prevFields = new Map(
      (prevObj.fields ?? []).map((f) => [f.name, f.value] as const),
    );
    if (prevFields.size !== currObj.fields.length) mutated = true;
    for (const field of currObj.fields) {
      if (!traceValuesEqual(prevFields.get(field.name), field.value)) {
        mutated = true;
        changedHeapCells.add(`${currObj.id}::${field.name}`);
      }
    }
  }

  if (mutated) {
    changedHeapIds.add(currObj.id);
  }
}

/**
 * Compares step[t] against step[t - 1] to drive Coral mutation highlights across
 * Stack variables, Heap objects/cells, and console stdout.
 */
export function computeStepDiff(
  prevStep: TraceStep | undefined,
  currStep: TraceStep | undefined,
): StepDiffSummary {
  const changedLocals = new Set<string>();
  const changedHeapIds = new Set<string>();
  const changedHeapCells = new Set<string>();
  const newFrameIds = new Set<string>();

  if (!currStep) {
    return {
      changedLocals,
      changedHeapIds,
      changedHeapCells,
      stdoutChanged: false,
      newFrameIds,
    };
  }

  const prevFrameMap = new Map(
    (prevStep?.frames ?? []).map((f) => [f.id, f] as const),
  );

  for (const frame of currStep.frames) {
    const prevFrame = prevFrameMap.get(frame.id);
    if (!prevFrame) {
      if (prevStep) newFrameIds.add(frame.id);
      for (const name of frame.localOrder) {
        if (prevStep) changedLocals.add(`${frame.id}::${name}`);
      }
      continue;
    }
    for (const name of frame.localOrder) {
      if (!traceValuesEqual(prevFrame.locals[name], frame.locals[name])) {
        changedLocals.add(`${frame.id}::${name}`);
      }
    }
    if (
      frame.returnValue &&
      !traceValuesEqual(prevFrame.returnValue, frame.returnValue)
    ) {
      changedLocals.add(`${frame.id}::__return__`);
    }
  }

  if (prevStep) {
    for (const heapObj of Object.values(currStep.heap)) {
      diffHeapObjects(
        prevStep.heap[heapObj.id],
        heapObj,
        changedHeapIds,
        changedHeapCells,
      );
    }
  }

  return {
    changedLocals,
    changedHeapIds,
    changedHeapCells,
    stdoutChanged: Boolean(currStep.stdoutDelta),
    newFrameIds,
  };
}

/**
 * Guess Mode Lookahead:
 * Inspects step[i] -> step[i + 1] to find if executing the current line assigns
 * or mutates a scalar variable in the active frame. Non-scalar heap mutations
 * are skipped cleanly so Guess Mode stays focused and never nags.
 */
export function extractGuessChallenge(
  trace: StepThroughTrace,
  stepIndex: number,
): GuessChallenge | null {
  const curr = trace.steps[stepIndex];
  const next = trace.steps[stepIndex + 1];
  if (!curr || !next) return null;
  if (curr.event === 'finish' || curr.event === 'exception') return null;

  const currActive = curr.frames.find((f) => f.isActive);
  const nextActive = next.frames.find((f) => f.id === currActive?.id);
  if (!currActive || !nextActive) return null;

  // Prefer newly assigned or modified scalar variables in declaration order
  for (const varName of nextActive.localOrder) {
    if (varName.startsWith('__')) continue;
    const before = currActive.locals[varName];
    const after = nextActive.locals[varName];
    if (!isScalarTraceValue(after)) continue;
    if (traceValuesEqual(before, after)) continue;
    const expectedDisplay = formatTraceValueForLang(after, trace.language);
    return {
      stepIndex,
      line: curr.line,
      frameName: currActive.name,
      varName,
      expectedValue: after,
      expectedDisplay,
      prompt: `即将执行第 ${curr.line} 行，预测变量 ${varName} 的新值：`,
    };
  }

  // Also allow predicting a scalar return value when stepping onto a return event
  if (
    next.event === 'return' &&
    nextActive.returnValue &&
    isScalarTraceValue(nextActive.returnValue) &&
    !currActive.returnValue
  ) {
    const expectedDisplay = formatTraceValueForLang(
      nextActive.returnValue,
      trace.language,
    );
    return {
      stepIndex,
      line: curr.line,
      frameName: currActive.name,
      varName: `${currActive.name} 返回值`,
      expectedValue: nextActive.returnValue,
      expectedDisplay,
      prompt: `即将执行第 ${curr.line} 行，预测 ${currActive.name} 的返回值：`,
    };
  }

  return null;
}

/**
 * Evaluates a user's Guess Mode text answer against the ground-truth TraceValue.
 */
export function evaluateGuessAnswer(
  rawInput: string,
  expected: TraceValue,
  language: StepThroughLanguage,
): boolean {
  const trimmed = rawInput.trim();
  if (!trimmed) return false;

  switch (expected.kind) {
    case 'int':
    case 'float': {
      const parsed = Number(trimmed);
      return (
        Number.isFinite(parsed) && Math.abs(parsed - expected.value) < 1e-6
      );
    }
    case 'bool': {
      const low = trimmed.toLowerCase();
      if (expected.value) return low === 'true' || low === '1';
      return low === 'false' || low === '0';
    }
    case 'null': {
      const low = trimmed.toLowerCase();
      return (
        low === 'none' ||
        low === 'null' ||
        low === 'nullptr' ||
        low === 'undefined'
      );
    }
    case 'str': {
      if (trimmed === expected.value) return true;
      if (
        (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
        (trimmed.startsWith("'") && trimmed.endsWith("'"))
      ) {
        return trimmed.slice(1, -1) === expected.value;
      }
      return trimmed === formatTraceValueForLang(expected, language);
    }
    default:
      return trimmed === formatTraceValueForLang(expected, language);
  }
}

/**
 * Generates concise, natural Chinese narration for the active trace step.
 */
export function buildStepNarration(
  step: TraceStep | undefined,
  language: StepThroughLanguage,
): string {
  if (!step) return '点击「运行追踪」开始逐行步进可视化';
  if (step.event === 'exception' && step.error) {
    return `第 ${step.error.line} 行抛出 ${step.error.type}：${step.error.message}`;
  }
  if (step.event === 'finish') {
    return '程序执行完毕 — 所有历史步骤均可自由拖动回放。';
  }
  const activeFrame = step.frames.find((f) => f.isActive);
  const scopeDesc =
    !activeFrame || activeFrame.depth === 0
      ? '全局作用域'
      : `${activeFrame.name}() 第 ${activeFrame.depth} 层栈帧`;

  if (step.event === 'call') {
    const sig = step.argsSummary
      ? `${step.funcName}(${step.argsSummary})`
      : `${step.funcName}()`;
    return `调用 ${sig} — 压入第 ${step.stackDepth} 层栈帧，准备执行第 ${step.line} 行。`;
  }
  if (step.event === 'return' && activeFrame?.returnValue) {
    const ret = formatTraceValueForLang(activeFrame.returnValue, language);
    return `${step.funcName}() 返回 ${ret} — 下一步将弹出当前栈帧并交还调用方。`;
  }
  return `即将执行第 ${step.line} 行 — 位于${scopeDesc}。`;
}
