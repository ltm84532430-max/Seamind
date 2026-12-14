import { describe, expect, it } from 'vitest';
import { detectStepStructures } from '../src/terminal/step-through/detectors/structure-detector';
import {
  computeStepDiff,
  evaluateGuessAnswer,
  extractGuessChallenge,
} from '../src/terminal/step-through/domain/diff-engine';
import {
  findNextBreakpointIndex,
  findStepOutIndex,
  findStepOverIndex,
} from '../src/terminal/step-through/domain/navigation';
import {
  getStepThroughExample,
  STEP_THROUGH_EXAMPLES,
} from '../src/terminal/step-through/tracers/examples';
import { runCCppStepTrace } from '../src/terminal/step-through/tracers/c-cpp-tracer';
import { runJavaScriptStepTrace } from '../src/terminal/step-through/tracers/js-tracer';
import {
  buildPythonTracerScript,
  parsePythonTraceOutput,
  PY_TRACE_END_MARKER,
  PY_TRACE_START_MARKER,
} from '../src/terminal/step-through/tracers/python-tracer';

describe('Step-Through Runtime Visualizer (Python + JavaScript + 8 Structure Views + Guess Mode)', () => {
  it('traces JavaScript aliasing with exact WeakMap heap identity and stdout deltas', () => {
    const ex = getStepThroughExample('aliasing', 'javascript')!;
    const trace = runJavaScriptStepTrace({ source: ex.code });

    expect(trace.error).toBeUndefined();
    expect(trace.steps.length).toBeGreaterThanOrEqual(6);

    const last = trace.steps[trace.steps.length - 1];
    const globals = last.frames[0];
    const aRef = globals.locals.a;
    const bRef = globals.locals.b;
    const cRef = globals.locals.c;
    expect(aRef?.kind).toBe('ref');
    expect(bRef?.kind).toBe('ref');
    expect(cRef?.kind).toBe('ref');
    if (aRef?.kind === 'ref' && bRef?.kind === 'ref' && cRef?.kind === 'ref') {
      expect(aRef.heapId).toBe(bRef.heapId);
      expect(aRef.heapId).not.toBe(cRef.heapId);
      expect(last.heap[aRef.heapId].items?.length).toBe(4);
      expect(last.heap[cRef.heapId].items?.length).toBe(4);
    }
    expect(last.stdoutAll).toContain('[1,2,3,4]');
    expect(last.stdoutAll).toContain('[1,2,3,99]');
  });

  it('builds a progressive Call Tree for recursive Fibonacci and supports Step Over / Step Out / Breakpoints', () => {
    const ex = getStepThroughExample('fibonacci', 'javascript')!;
    const trace = runJavaScriptStepTrace({ source: ex.code });

    expect(trace.error).toBeUndefined();
    expect(trace.callTree.totalCalls).toBe(9);

    // Find first call step at depth >= 1
    const firstCallIdx = trace.steps.findIndex((s) => s.stackDepth === 1);
    expect(firstCallIdx).toBeGreaterThan(0);

    const stepOutIdx = findStepOutIndex(trace.steps, firstCallIdx);
    expect(trace.steps[stepOutIdx].stackDepth).toBe(0);

    const overIdx = findStepOverIndex(trace.steps, 0);
    expect(overIdx).toBeGreaterThan(0);

    const bpIdx = findNextBreakpointIndex(trace.steps, 0, new Set([3]));
    expect(bpIdx).not.toBeNull();
    if (bpIdx !== null) {
      expect(trace.steps[bpIdx].line).toBe(3);
    }
  });

  it('preserves prior steps on runtime exception and caps infinite loops safely', () => {
    const errTrace = runJavaScriptStepTrace({
      source: 'let x = 10;\nlet y = 20;\nthrow new Error("boom");\n',
    });
    expect(errTrace.error?.message).toBe('boom');
    expect(errTrace.steps.length).toBeGreaterThanOrEqual(3);
    expect(errTrace.steps[errTrace.steps.length - 1].event).toBe('exception');

    const loopTrace = runJavaScriptStepTrace({
      source: 'let i = 0;\nwhile (true) {\n  i += 1;\n}\n',
      maxSteps: 80,
    });
    expect(loopTrace.truncated).toBe(true);
    expect(loopTrace.steps.length).toBe(80);
  });

  it('executes all 13 curated JavaScript DSA examples cleanly and auto-detects all 8 data structure views', () => {
    const detectedKinds = new Set<string>();

    for (const ex of STEP_THROUGH_EXAMPLES) {
      const trace = runJavaScriptStepTrace({
        source: ex.javascript.code,
        harness: ex.javascript.harness,
        stdin: ex.javascript.stdin,
      });
      expect(trace.error, `Example ${ex.id} failed`).toBeUndefined();
      expect(trace.steps.length, `Example ${ex.id} empty`).toBeGreaterThan(2);

      for (const step of trace.steps) {
        const structs = detectStepStructures(step, trace.combinedSource);
        for (const info of Object.values(structs)) {
          if (info.suggestedKind !== 'memory') {
            detectedKinds.add(info.suggestedKind);
          }
        }
      }
    }

    expect(detectedKinds.has('array')).toBe(true);
    expect(detectedKinds.has('grid')).toBe(true);
    expect(detectedKinds.has('linked-list')).toBe(true);
    expect(detectedKinds.has('tree')).toBe(true);
    expect(detectedKinds.has('graph')).toBe(true);
    expect(detectedKinds.has('heap')).toBe(true);
    expect(detectedKinds.has('queue')).toBe(true);
    expect(detectedKinds.has('stack')).toBe(true);
  });

  it('computes coral step diffs and generates & validates Guess Mode challenges', () => {
    const trace = runJavaScriptStepTrace({
      source: 'let k = 1;\nk = k + 2;\nlet label = "ok";\n',
    });

    const diffStep1 = computeStepDiff(trace.steps[0], trace.steps[1]);
    expect(diffStep1.changedLocals.size).toBeGreaterThan(0);

    const challenges = trace.steps
      .map((_, i) => extractGuessChallenge(trace, i))
      .filter((c) => c !== null);
    expect(challenges.length).toBeGreaterThanOrEqual(2);

    const kUpdate = challenges.find(
      (c) => c.varName === 'k' && c.expectedDisplay === '3',
    );
    expect(kUpdate).toBeDefined();
    if (kUpdate) {
      expect(
        evaluateGuessAnswer('3', kUpdate.expectedValue, 'javascript'),
      ).toBe(true);
      expect(
        evaluateGuessAnswer('99', kUpdate.expectedValue, 'javascript'),
      ).toBe(false);
    }

    const strChallenge = challenges.find((c) => c.varName === 'label');
    expect(strChallenge).toBeDefined();
    if (strChallenge) {
      expect(
        evaluateGuessAnswer('ok', strChallenge.expectedValue, 'javascript'),
      ).toBe(true);
      expect(
        evaluateGuessAnswer('"ok"', strChallenge.expectedValue, 'javascript'),
      ).toBe(true);
    }
  });

  it('generates valid Python sys.settrace harness script and parses marker-framed JSON traces', () => {
    const script = buildPythonTracerScript({
      combinedSource: 'a = [1, 2]\nb = a\n',
      stdin: '42\n',
      maxSteps: 500,
    });
    expect(script).toContain('sys.settrace(__tracer)');
    expect(script).toContain('class ListNode:');
    expect(script).toContain('class TreeNode:');
    expect(script).toContain('def build_list(vals):');
    expect(script).toContain('def build_tree(vals):');

    const fakeStdout = [
      PY_TRACE_START_MARKER,
      JSON.stringify({
        steps: [
          {
            index: 0,
            event: 'step',
            line: 1,
            funcName: 'Globals',
            callId: 'root',
            stackDepth: 0,
            frames: [
              {
                id: 'root',
                callId: 'root',
                name: 'Globals',
                depth: 0,
                isActive: true,
                locals: { x: { kind: 'int', value: 7 } },
                localOrder: ['x'],
              },
            ],
            heap: {},
            stdoutDelta: '',
            stdoutAll: '',
          },
        ],
        truncated: false,
        error: null,
      }),
      PY_TRACE_END_MARKER,
    ].join('\n');

    const parsed = parsePythonTraceOutput(fakeStdout, {
      source: 'x = 7',
      harness: '',
      combinedSource: 'x = 7',
      userLineCount: 1,
      maxSteps: 500,
      durationMs: 12,
    });
    expect(parsed.language).toBe('python');
    expect(parsed.steps.length).toBe(1);
    expect(parsed.steps[0].frames[0].locals.x).toEqual({
      kind: 'int',
      value: 7,
    });
  });

  it('traces C pointers (&x, *p), arrays, printf output, and all 13 C examples cleanly', () => {
    const ptrEx = getStepThroughExample('aliasing', 'c')!;
    const ptrTrace = runCCppStepTrace({ language: 'c', source: ptrEx.code });
    expect(ptrTrace.error).toBeUndefined();
    const last = ptrTrace.steps[ptrTrace.steps.length - 1];
    expect(last.stdoutAll).toContain('x=42 nums[3]=42');

    for (const ex of STEP_THROUGH_EXAMPLES) {
      const trace = runCCppStepTrace({
        language: 'c',
        source: ex.c.code,
        harness: ex.c.harness,
        stdin: ex.c.stdin,
      });
      expect(trace.error, `C example ${ex.id} failed`).toBeUndefined();
      expect(trace.steps.length, `C example ${ex.id} empty`).toBeGreaterThan(2);
    }

    const fibTrace = runCCppStepTrace({
      language: 'c',
      source: getStepThroughExample('fibonacci', 'c')!.code,
    });
    // main() + 9 fib() calls = 10 total calls
    expect(fibTrace.callTree.totalCalls).toBe(10);
    expect(fibTrace.steps[fibTrace.steps.length - 1].stdoutAll).toContain(
      'fib(4) = 3',
    );
  });

  it('traces C++ references (&) vs copies, STL containers, snippet cells, and auto-detects all 8 structure views', () => {
    // 1. C++ reference aliasing vs value copy
    const refEx = getStepThroughExample('aliasing', 'cpp')!;
    const refTrace = runCCppStepTrace({ language: 'cpp', source: refEx.code });
    expect(refTrace.error).toBeUndefined();
    const returnStep = refTrace.steps.find(
      (s) => s.event === 'return' && s.funcName === 'main',
    );
    expect(returnStep).toBeDefined();
    const mainFrame = returnStep!.frames.find((f) => f.name === 'main');
    const aRef = mainFrame?.locals.a;
    const bRef = mainFrame?.locals.b;
    const cRef = mainFrame?.locals.c;
    expect(aRef?.kind).toBe('ref');
    expect(bRef?.kind).toBe('ref');
    expect(cRef?.kind).toBe('ref');
    if (aRef?.kind === 'ref' && bRef?.kind === 'ref' && cRef?.kind === 'ref') {
      expect(aRef.heapId).toBe(bRef.heapId);
      expect(aRef.heapId).not.toBe(cRef.heapId);
      expect(returnStep!.heap[aRef.heapId].items?.length).toBe(4);
      expect(returnStep!.heap[cRef.heapId].items?.length).toBe(4);
    }
    expect(returnStep!.stdoutAll).toContain('a.size=4 c[3]=99');

    // 2. All 13 C++ examples run cleanly & trigger all 8 auto-detected data structure views
    const detectedKinds = new Set<string>();
    for (const ex of STEP_THROUGH_EXAMPLES) {
      const trace = runCCppStepTrace({
        language: 'cpp',
        source: ex.cpp.code,
        harness: ex.cpp.harness,
        stdin: ex.cpp.stdin,
      });
      expect(trace.error, `C++ example ${ex.id} failed`).toBeUndefined();
      expect(trace.steps.length, `C++ example ${ex.id} empty`).toBeGreaterThan(
        2,
      );

      for (const step of trace.steps) {
        const structs = detectStepStructures(step, trace.combinedSource);
        for (const info of Object.values(structs)) {
          if (info.suggestedKind !== 'memory') {
            detectedKinds.add(info.suggestedKind);
          }
        }
      }
    }

    expect(detectedKinds.has('array')).toBe(true);
    expect(detectedKinds.has('grid')).toBe(true);
    expect(detectedKinds.has('linked-list')).toBe(true);
    expect(detectedKinds.has('tree')).toBe(true);
    expect(detectedKinds.has('graph')).toBe(true);
    expect(detectedKinds.has('heap')).toBe(true);
    expect(detectedKinds.has('queue')).toBe(true);
    expect(detectedKinds.has('stack')).toBe(true);

    // 3. CodeLab snippet-only C++ cell (no main()) + sort()
    const snippetTrace = runCCppStepTrace({
      language: 'cpp',
      source: [
        'vector<int> nums = {5, 2, 9, 1, 7};',
        'sort(nums.begin(), nums.end());',
        'for (int x : nums) cout << x << " ";',
      ].join('\n'),
    });
    expect(snippetTrace.error).toBeUndefined();
    expect(
      snippetTrace.steps[snippetTrace.steps.length - 1].stdoutAll.trim(),
    ).toBe('1 2 5 7 9');

    // 4. Runtime division by zero & infinite loop guard
    const divErr = runCCppStepTrace({
      language: 'c',
      source: 'int main() {\n  int a = 5;\n  int b = a / 0;\n  return b;\n}\n',
    });
    expect(divErr.error?.type).toBe('DivisionByZeroError');
    expect(divErr.steps.length).toBeGreaterThanOrEqual(3);

    const infLoop = runCCppStepTrace({
      language: 'cpp',
      source: 'int main() { int i = 0; while (true) { i++; } }',
      maxSteps: 60,
    });
    expect(infLoop.truncated).toBe(true);
    expect(infLoop.steps.length).toBe(60);
  });
});
