import { describe, expect, it } from 'vitest';
import {
  createPartitionSectionCells,
  createStarterIdeNotebookJson,
  isIpynbPath,
  mapPythonEvalToOutputs,
  notebookStemTitle,
  parseIdeNotebookBuffer,
} from '../src/terminal/ide/ide-notebook-model';
import { buildNotebookRenderItems } from '../src/terminal/terminal-codelab-model';

describe('ide-notebook-model', () => {
  it('detects .ipynb paths case-insensitively and extracts stem titles', () => {
    expect(isIpynbPath('线性代数基础/01. 基础数学对象/标量和向量.ipynb')).toBe(
      true,
    );
    expect(isIpynbPath('DEMO.IPYNB')).toBe(true);
    expect(isIpynbPath('main.py')).toBe(false);
    expect(
      notebookStemTitle('线性代数基础/01. 基础数学对象/标量和向量.ipynb'),
    ).toBe('标量和向量');
  });

  it('initializes empty .ipynb files with a partitioned starter section (Markdown + Code)', () => {
    const parsed = parseIdeNotebookBuffer('', '标量和向量.ipynb');
    expect(parsed.wasEmpty).toBe(true);
    expect(parsed.parseFallback).toBe(false);
    expect(parsed.title).toBe('标量和向量');
    expect(parsed.cells).toHaveLength(2);
    expect(parsed.cells[0].kind).toBe('markdown');
    expect(parsed.cells[1].kind).toBe('code');
    expect(parsed.cells[0].groupId).toBeTruthy();
    expect(parsed.cells[0].groupId).toBe(parsed.cells[1].groupId);

    const renderItems = buildNotebookRenderItems(parsed.cells);
    expect(renderItems).toHaveLength(1);
    expect(renderItems[0].kind).toBe('group');
  });

  it('round-trips starter JSON and partition sections through nbformat 4.5', () => {
    const starterJson = createStarterIdeNotebookJson('标量和向量.ipynb');
    const parsed = parseIdeNotebookBuffer(starterJson, '标量和向量.ipynb');
    expect(parsed.wasEmpty).toBe(false);
    expect(parsed.parseFallback).toBe(false);
    expect(parsed.cells).toHaveLength(2);
    expect(parsed.cells[0].groupTitle).toContain('标量和向量');

    const extraSection = createPartitionSectionCells(
      '向量点积与投影',
      'python',
    );
    expect(extraSection).toHaveLength(2);
    expect(extraSection[0].groupId).toBe(extraSection[1].groupId);
    expect(extraSection[0].groupTitle).toBe('向量点积与投影');
  });

  it('falls back safely without losing text when an .ipynb file contains raw non-JSON text', () => {
    const parsed = parseIdeNotebookBuffer('print("hello")', 'scratch.ipynb');
    expect(parsed.parseFallback).toBe(true);
    expect(parsed.cells).toHaveLength(1);
    expect(parsed.cells[0].source).toBe('print("hello")');
  });

  it('maps Python kernel eval results (stdout, PNG image, DataFrame table, error) to cell outputs', () => {
    const outputs = mapPythonEvalToOutputs({
      ok: true,
      stdout: 'norm = 5.0\n',
      stderr: '',
      resultText: '5.0',
      images: ['data:image/png;base64,abc'],
      savedImages: [],
      svgs: [],
      htmls: [],
      latexes: ['\\|v\\|_2 = 5'],
      tables: [
        {
          columns: [{ name: 'dim', dataType: 'int64' }],
          rows: [[3]],
          totalRows: 1,
          truncated: false,
          engine: 'pandas',
        },
      ],
      variables: [],
      durationMs: 12,
    });
    expect(outputs.some((o) => o.kind === 'stream')).toBe(true);
    expect(outputs.some((o) => o.kind === 'image/png')).toBe(true);
    expect(outputs.some((o) => o.kind === 'text/latex')).toBe(true);
    expect(outputs.some((o) => o.kind === 'table')).toBe(true);
  });
});
