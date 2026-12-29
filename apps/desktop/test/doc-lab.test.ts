import { listen } from '@tauri-apps/api/event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { agentApi } from '../src/agent/agent-api';
import { terminalApi } from '../src/terminal/terminal-api';
import {
  branchExample,
  isPythonForDocument,
  localForLab,
  loopScene,
  nextQuestion,
  otherTarget,
  parseDocLab,
  parseLabScene,
  parseSequence,
  stepContext,
  usesLab,
} from '../src/workbench/doc-visual/doc-lab-model';
import { createLabPreview } from '../src/workbench/doc-visual/lab-preview';
import {
  explainLabStep,
  startDocVisualGeneration,
} from '../src/workbench/doc-visual/doc-visual-runner';
import { DEFAULT_DOC_VISUAL_PREFS } from '../src/workbench/doc-visual/doc-visual-types';
import { matchingAnchor } from '../src/workbench/doc-visual/useLabLinks';

vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn() }));
vi.mock('../src/agent/agent-api', () => ({
  agentApi: { complete: vi.fn(), cancelCompletion: vi.fn(async () => {}) },
}));
vi.mock('../src/app/app-storage', () => ({
  readProviderSettings: () => ({
    baseUrl: 'https://example.invalid',
    model: 'demo',
  }),
}));
vi.mock('../src/terminal/terminal-api', () => ({
  terminalApi: { runCliAgent: vi.fn(), cancelCliAgent: vi.fn(async () => {}) },
}));

const example = localForLab();
const miss = loopScene(example.numbers, 20, false);
const hit = loopScene(example.numbers, 25, false);
const trace = { title: '查找', kind: 'trace', scenes: [miss, hit] };
const input = {
  ...DEFAULT_DOC_VISUAL_PREFS,
  providerKind: 'api' as const,
  docTitle: '查找',
  corpus: '正文',
  sourceHash: 'v123',
  instruction: '',
};

describe('Python for laboratory', () => {
  it('only suggests a local exercise on relevant documents', () => {
    expect(isPythonForDocument('For循环', '# Python For 循环详解')).toBe(true);
    expect(isPythonForDocument('Python', 'for x in items:')).toBe(true);
    expect(isPythonForDocument('Python', 'format(x)')).toBe(false);
    expect(isPythonForDocument('JavaScript', 'for 循环')).toBe(false);
  });
  it('distinguishes exhaustion from break and retains the last binding', () => {
    expect(miss.steps).toHaveLength(11);
    expect(miss.steps.at(-1)).toMatchObject({
      line: 8,
      output: '未找到 20',
      vars: { x: '31', 未取元素: '0' },
    });
    expect(hit.steps).toHaveLength(9);
    expect(hit.steps.at(-1)).toMatchObject({
      line: 6,
      anchor: 'break',
      cursor: 2,
      output: '找到了 25',
      vars: { 未取元素: '1' },
    });
    expect(hit.steps.some((s) => s.anchor === 'else')).toBe(false);
    expect(loopScene([1, 1, 1], 1, false).steps.at(-1)?.cursor).toBe(0);
  });
  it('skips only elements strictly below the threshold', () => {
    const scene = loopScene(example.numbers, 18, true);
    expect(
      scene.steps.filter((step) => step.anchor === 'continue'),
    ).toHaveLength(1);
    expect(scene.steps.at(-1)?.output).toBe('18\n25\n31');
    expect(loopScene([-2, -1], 0, true).steps.at(-1)?.output).toBe('');
  });
  it('can reach a missing branch without overwriting the existing sequence', () => {
    const original = [999, 999];
    for (const key of ['break', 'else', 'continue', 'print']) {
      const change = branchExample(key, original, key === 'break' ? 0 : 999)!;
      const scene = loopScene(
        change.numbers,
        change.target,
        change.scene === 1,
      );
      expect(scene.steps[change.index].anchor).toBe(key);
    }
    expect(original).toEqual([999, 999]);
  });
  it('checks input bounds and proposes a distinct counterexample', () => {
    expect(parseSequence(' -3， +0,999 ')).toEqual([-3, 0, 999]);
    for (const bad of [
      '',
      '4,',
      '1,,3',
      '1e2',
      '1000',
      '2.5',
      Array(13).fill(1).join(','),
    ])
      expect(parseSequence(bad)).toBeNull();
    expect(otherTarget(example.numbers, 20)).toBe(25);
    expect(otherTarget(example.numbers, 20, true)).toBe(12);
    expect(otherTarget([20, 21], 20)).toBe(22);
  });
  it('derives answers and localized context from the current trace', () => {
    const question = nextQuestion(hit, 7)!;
    expect(question.answer).toContain('break');
    expect(question.options.filter((o) => o === question.answer)).toHaveLength(
      1,
    );
    expect(nextQuestion(hit, 8)).toBeNull();
    const context = stepContext(miss, 1);
    expect(context.code).toHaveLength(6);
    expect(context.changes).toContainEqual(['x', '未绑定', '12']);
    expect(context.output).toBe('');
  });
  it('matches complete terms and headings without prefix collisions', () => {
    expect(matchingAnchor('2.1 break 中断', ['break'])).toBe('break');
    expect(matchingAnchor('iter()', ['iter'])).toBe('iter');
    expect(matchingAnchor('iterator', ['iter'])).toBeUndefined();
  });
});

describe('component-based scenes', () => {
  it('validates widget IDs, numeric bars, snapshot positions and table size', () => {
    const scene = {
      ...hit,
      language: 'python',
      widgets: ['sequence', 'bars'],
      steps: [{ ...hit.steps[0], items: [-1, 0, 3], cursor: 2 }, hit.steps[1]],
    };
    expect(parseLabScene(scene).steps[0].items).toEqual(['-1', '0', '3']);
    for (const widgets of [
      ['flow', 'stack'],
      ['linked', 'table'],
    ])
      expect(parseLabScene({ ...scene, widgets }).widgets).toEqual(widgets);
    for (const widgets of [
      [],
      ['unknown'],
      ['constructor'],
      ['bars', 'bars'],
      ['sequence', 'bars', 'table'],
    ])
      expect(() => parseLabScene({ ...scene, widgets })).toThrow();
    for (const items of [
      [1, 2],
      [0, '', '3'],
      ['a', 0, 1],
      [0, 1, 'Infinity'],
    ])
      expect(() =>
        parseLabScene({
          ...scene,
          steps: [{ ...scene.steps[0], items }, hit.steps[1]],
        }),
      ).toThrow();
    const steps = Array.from({ length: 25 }, (_, i) => ({
      ...hit.steps[0],
      vars: { ['n' + i]: i },
    }));
    expect(() =>
      parseLabScene({ ...hit, widgets: ['table'], steps }),
    ).toThrow();
    expect(() =>
      parseDocLab(JSON.stringify({ ...trace, initialScene: 2 })),
    ).toThrow();
  });
  it('emits only complete validated scenes as escaped strings arrive across chunks', () => {
    const receive = vi.fn();
    const append = createLabPreview(receive);
    const first = {
      ...miss,
      name: '右括号 } ] " 中文',
      code: ['"{ \\ }"', ...miss.code.slice(1)],
    };
    const raw = JSON.stringify({
      title: 'scenes',
      metadata: { scenes: [miss] },
      scenes: [first, hit],
    });
    const end = raw.lastIndexOf(JSON.stringify(hit));
    for (const char of raw.slice(0, end)) append(char);
    expect(receive).toHaveBeenCalledTimes(1);
    expect(receive).toHaveBeenCalledWith([first]);
    append(raw.slice(end));
    expect(receive).toHaveBeenLastCalledWith([first, hit]);
    receive.mockClear();
    createLabPreview(receive)(
      JSON.stringify({ scenes: [{ ...hit, widgets: ['nope'] }, miss] }),
    );
    expect(receive).not.toHaveBeenCalled();
  });
});

describe('native and legacy visual versions', () => {
  beforeEach(() => vi.clearAllMocks());
  it('validates saved lab data and normalizes fenced model responses', () => {
    const fence = String.fromCharCode(96).repeat(3);
    expect(
      parseDocLab(fence + 'json\n' + JSON.stringify(trace) + '\n' + fence),
    ).toEqual(trace);
    expect(parseDocLab(JSON.stringify(example))).toEqual(example);
    expect(() => parseDocLab('<script>')).toThrow();
    expect(() =>
      parseDocLab(JSON.stringify({ ...example, numbers: [] })),
    ).toThrow();
    for (const patch of [
      { line: 0 },
      { line: 9 },
      { cursor: 4 },
      { vars: { x: {} } },
      { anchor: '' },
    ]) {
      const bad = {
        ...miss,
        steps: [{ ...miss.steps[0], ...patch }, miss.steps[1]],
      };
      expect(() =>
        parseDocLab(JSON.stringify({ ...trace, scenes: [bad, hit] })),
      ).toThrow();
    }
  });
  it('keeps legacy refinements, diagrams and simulators in the sandbox', () => {
    expect(usesLab('stepper', 'sandbox-html')).toBe(false);
    expect(usesLab('diagram')).toBe(false);
    expect(usesLab('simulator', 'lab-v1')).toBe(false);
    expect(usesLab('compare', 'lab-v1')).toBe(true);
    expect(usesLab('quiz')).toBe(true);
    expect(usesLab('auto')).toBe(true);
  });
  it('does not call any provider for a local example', async () => {
    const result = await startDocVisualGeneration({
      ...input,
      localLab: example,
    }).promise;
    expect(result.engine).toBe('lab-v1');
    expect(parseDocLab(result.html)).toEqual({
      ...example,
      sourceHash: input.sourceHash,
    });
    expect(agentApi.complete).not.toHaveBeenCalled();
    expect(terminalApi.runCliAgent).not.toHaveBeenCalled();
  });
  it('allows a single retry and pins the actual source hash', async () => {
    const complete = vi.mocked(agentApi.complete, { partial: true });
    complete.mockResolvedValueOnce({ content: '{}' }).mockResolvedValueOnce({
      content: JSON.stringify({ ...trace, sourceHash: 'fake' }),
    });
    const result = await startDocVisualGeneration(input).promise;
    expect(complete).toHaveBeenCalledTimes(2);
    expect(result.engine).toBe('lab-v1');
    expect(parseDocLab(result.html)).toEqual({ ...trace, sourceHash: 'v123' });
  });
  it('rebuilds just the requested scene and selects it in the new version', async () => {
    const complete = vi.mocked(agentApi.complete, { partial: true });
    const updated = { ...hit, name: '命中', widgets: ['flow'] };
    complete.mockResolvedValueOnce({
      content: JSON.stringify({ scenes: [updated] }),
    });
    const onPreview = vi.fn();
    const result = await startDocVisualGeneration({
      ...input,
      previousHtml: JSON.stringify(trace),
      previousEngine: 'lab-v1',
      sceneIndex: 1,
      onPreview,
    }).promise;
    expect(
      JSON.parse(String(complete.mock.calls[0][0].messages[1].content))
        .previous,
    ).toEqual(hit);
    expect(parseDocLab(result.html)).toEqual({
      ...trace,
      sourceHash: input.sourceHash,
      initialScene: 1,
      scenes: [miss, updated],
    });
    expect(onPreview).toHaveBeenCalledWith([updated]);
  });
  it('rejects a stale or missing scene before contacting the provider', async () => {
    for (const [sourceHash, sceneIndex] of [
      ['old', 0],
      [input.sourceHash, 2],
    ] as const) {
      const run = startDocVisualGeneration({
        ...input,
        previousEngine: 'lab-v1',
        previousHtml: JSON.stringify({ ...trace, sourceHash }),
        sceneIndex,
      });
      await expect(run.promise).rejects.toThrow('已变更');
    }
    expect(agentApi.complete).not.toHaveBeenCalled();
  });
  it('submits just the question and step context to a tool-free tutor', async () => {
    const complete = vi.mocked(agentApi.complete, { partial: true });
    complete.mockResolvedValueOnce({ content: '说明' });
    const context = stepContext(hit, 1);
    expect(await explainLabStep(input, context, '为何？').promise).toBe('说明');
    const call = complete.mock.calls[0][0];
    expect(call.tools).toEqual([]);
    expect(JSON.parse(String(call.messages[1].content))).toEqual({
      question: '为何？',
      context,
    });
  });
  it('also supports the configured CLI without attaching MCP', async () => {
    const cli = vi.mocked(terminalApi.runCliAgent, { partial: true });
    cli.mockResolvedValueOnce({ success: true, reply: '继续本轮' });
    const reply = await explainLabStep(
      DEFAULT_DOC_VISUAL_PREFS,
      stepContext(miss, 0),
      '当前状态',
    ).promise;
    expect(reply).toBe('继续本轮');
    expect(cli).toHaveBeenCalledWith(
      expect.objectContaining({
        engine: 'agy',
        attachMcp: false,
        mcpTools: [],
      }),
    );
    expect(agentApi.complete).not.toHaveBeenCalled();
  });
  it('streams completed CLI scenes only for the current request and stops on cancel', async () => {
    const unsubscribe = vi.fn();
    vi.mocked(listen).mockResolvedValueOnce(unsubscribe);
    const cli = vi.mocked(terminalApi.runCliAgent, { partial: true });
    let finish!: () => void;
    cli.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = () =>
            resolve({ success: true, reply: JSON.stringify(trace) });
        }),
    );
    const onPreview = vi.fn();
    const run = startDocVisualGeneration({
      ...input,
      providerKind: 'cli',
      onPreview,
    });
    await vi.waitFor(() => expect(cli).toHaveBeenCalledOnce());
    const runId = cli.mock.calls[0][0].runId;
    const emit = (text: string, id = runId, kind = 'delta') =>
      vi.mocked(listen).mock.calls[0][1]({
        event: 'seamind-cli-agent-event',
        id: 1,
        payload: { runId: id, kind, text },
      });
    emit(JSON.stringify(trace), 'unrelated');
    emit(JSON.stringify(trace), runId, 'thinking');
    emit('{"scenes":[');
    expect(onPreview).not.toHaveBeenCalled();
    emit(JSON.stringify(miss), runId, 'text');
    expect(onPreview).toHaveBeenCalledWith([miss]);
    run.cancel();
    emit(',' + JSON.stringify(hit) + ']}');
    finish();
    await expect(run.promise).rejects.toThrow('已取消生成');
    expect(unsubscribe).toHaveBeenCalledOnce();
    expect(onPreview).toHaveBeenCalledOnce();
    expect(terminalApi.cancelCliAgent).toHaveBeenCalledWith({ runId });
  });
  it('cancels the in-flight request and ignores delayed completions', async () => {
    const complete = vi.mocked(agentApi.complete, { partial: true });
    complete.mockResolvedValueOnce({ content: JSON.stringify(trace) });
    const run = startDocVisualGeneration(input);
    run.cancel();
    run.cancel();
    await expect(run.promise).rejects.toThrow('已取消生成');
    expect(agentApi.cancelCompletion).toHaveBeenCalledTimes(1);
    expect(agentApi.cancelCompletion).toHaveBeenCalledWith({
      requestId: complete.mock.calls[0][0].requestId,
    });
    expect(complete).toHaveBeenCalledTimes(1);
  });
});
