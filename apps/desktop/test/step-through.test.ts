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
});
