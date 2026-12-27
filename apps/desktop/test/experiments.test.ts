import { describe, expect, it } from 'vitest';
import {
  comparable,
  controlCode,
  defaults,
  problem,
  report,
  type Experiment,
} from '../src/terminal/data-lab/experiments';
const fields = ['date', 'x', 'y'].map((name) => ({
  name,
  numeric: name !== 'date',
  type: name === 'date' ? 'DATE' : 'DOUBLE',
}));
const versions = {
  duckdb: '1',
  pandas: '2',
  numpy: '2',
  'scikit-learn': '1',
  statsmodels: '1',
};
const config = defaults(fields);
const run: Experiment = {
  status: {
    id: 'initial',
    state: 'done',
    folder: 'folder',
    progress: {},
    message: '',
    request: {
      source: { name: '交易', kind: 'variable' },
      config,
      actions: [],
      versions,
    },
  },
  summary: {
    counts: [70, 15, 15],
    dropped: 0,
    seconds: 1,
    version: 'abc',
    evaluation: 'same',
    models: [{ key: 'linear', metrics: { MAE: 3 }, test: { MAE: 4 } }],
  },
};
describe('model lab', () => {
  it('separates target, time and factors', () => {
    expect(config.features).toEqual(['x']);
    const s = defaults(fields, 'series');
    expect(s.order).toBe('date');
    expect(s.features).toEqual([]);
    expect(problem(s, fields, [], versions)).toBe('');
    expect(
      problem(
        { ...config, models: ['arima'], features: [], order: 'date' },
        fields,
        [],
        versions,
      ),
    ).toBe('');
  });
  it('blocks leakage, missing packages and undated sequence models', () => {
    expect(
      problem(
        config,
        fields,
        [{ op: 'mean', field: 'x', value: '' }],
        versions,
      ),
    ).toMatch('全表');
    expect(
      problem({ ...config, models: ['xgb'] }, fields, [], versions),
    ).toMatch('xgboost');
    expect(
      problem({ ...config, models: ['lstm'] }, fields, [], versions),
    ).toMatch('时间');
  });
  it('checks comparison scope and keeps raw rows out of reports', () => {
    expect(comparable(run, run)).toBe(true);
    expect(
      comparable(run, {
        ...run,
        summary: { ...run.summary, evaluation: 'other' },
      }),
    ).toBe(false);
    expect(
      comparable(run, {
        ...run,
        summary: { ...run.summary, version: 'other' },
      }),
    ).toBe(false);
    const text = report(
      run,
      {
        key: 'linear',
        examples: [
          { row: 1, actual: 1, predicted: 2, inputs: { x: 'secret' } },
        ],
      },
      '讲解',
    );
    expect(text).not.toContain('secret');
    expect(text).toContain('MAE 4');
  });
  it('keeps the embedded launch and polling scripts within the kernel limit', () => {
    const bytes = (code: string) => new TextEncoder().encode(code).length;
    const launch = controlCode({ op: 'start', ...run.status.request });
    expect(bytes(launch)).toBeLessThan(120000);
    expect(launch).toContain('train_batch');
    expect(bytes(controlCode({ op: 'status', id: 'abc' }))).toBeLessThan(20000);
  });
});
