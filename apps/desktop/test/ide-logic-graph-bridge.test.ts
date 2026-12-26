import { describe, expect, it } from 'vitest';
import {
  buildIdeLogicGraphCells,
  extractErrorLineFromRun,
  IDE_LOGIC_CELL_ID,
  isIdeLogicOwnerId,
  makeIdeLogicOwnerId,
  mapIdeLanguageToLogicLanguage,
} from '../src/terminal/ide/ide-logic-graph-bridge';
import type {
  IdeInteractiveRunEntry,
  IdeTensorInspectItem,
} from '../src/terminal/ide/ide-types';

const BASE_RUN: IdeInteractiveRunEntry = {
  id: 'run-1',
  runIndex: 1,
  cellTitle: 'cell',
  sourceFile: 'train.py',
  codePreview: 'x = 1',
  ok: true,
  stdout: '',
  stderr: '',
  resultText: '',
  images: [],
  durationMs: 42,
  timestamp: 1,
};

describe('ide-logic-graph-bridge', () => {
  it('isolates IDE logic graph owner keys from Jupyter notebooks', () => {
    const id = makeIdeLogicOwnerId('C:\\work\\repo\\', '/src/train.py');
    expect(id).toBe('ide::C:/work/repo::src/train.py');
    expect(isIdeLogicOwnerId(id)).toBe(true);
    expect(isIdeLogicOwnerId('nb-123')).toBe(false);
  });

  it('maps IDE languages to supported logic graph analyzers', () => {
    expect(mapIdeLanguageToLogicLanguage('python')).toBe('python');
    expect(mapIdeLanguageToLogicLanguage('sql')).toBe('sql');
    expect(mapIdeLanguageToLogicLanguage('r')).toBe('r');
    expect(mapIdeLanguageToLogicLanguage('c')).toBe('c');
    expect(mapIdeLanguageToLogicLanguage('cpp')).toBe('cpp');
    expect(mapIdeLanguageToLogicLanguage('rust')).toBe('cpp');
    expect(mapIdeLanguageToLogicLanguage('typescript')).toBe('cpp');
  });

  it('extracts error lines from Python tracebacks and compiler messages', () => {
    expect(
      extractErrorLineFromRun({
        ...BASE_RUN,
        ok: false,
        stderr:
          '  File "train.py", line 14, in <module>\n  File "train.py", line 27, in step',
      }),
    ).toBe(27);
    expect(
      extractErrorLineFromRun({
        ...BASE_RUN,
        ok: false,
        stderr: 'main.cpp:19:5: error: expected ;',
      }),
    ).toBe(19);
    expect(extractErrorLineFromRun(BASE_RUN)).toBeNull();
  });

  it('builds live cell telemetry from IDE execution status and inspected tensors', () => {
    const vars: IdeTensorInspectItem[] = [
      {
        name: 'loss',
        category: 'tensor',
        typeName: 'torch.Tensor',
        shape: '[1]',
        dtype: 'float32',
        nanCount: 0,
        preview: '0.421',
      },
    ];
    const cells = buildIdeLogicGraphCells(
      {
        relativePath: 'train.py',
        language: 'python',
        content: 'x = 1\nprint(x)',
      },
      {
        kernelState: 'ready',
        runs: [
          { ...BASE_RUN, ok: false, stderr: 'line 2: Boom', durationMs: 120 },
        ],
        inspectedVars: vars,
      },
    );
    expect(cells).toHaveLength(1);
    expect(cells[0].id).toBe(IDE_LOGIC_CELL_ID);
    expect(cells[0].status).toBe('error');
    expect(cells[0].durationMs).toBe(120);
    expect(cells[0].runtimeTelemetry?.errorLine).toBe(2);
    expect(cells[0].runtimeTelemetry?.varSnapshots[0]).toMatchObject({
      name: 'loss',
      shape: '[1]',
      dtype: 'float32',
      nullCount: 0,
    });
  });
});
