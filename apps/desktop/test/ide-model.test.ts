import { beforeEach, describe, expect, it } from 'vitest';
import {
  detectIdeLanguage,
  detectInteractiveCells,
  extractInteractiveCellAtLine,
  extractInteractiveCellsUpToLine,
  formatParamCount,
  fuzzyFilterPaths,
  ideLanguageBadge,
  loadRecentIdeProjects,
  parseTensorProbeStdout,
  projectFolderName,
  resolveActiveSymbolChain,
  saveRecentIdeProject,
  TENSOR_PROBE_SENTINEL,
  tokenizeMinimapLine,
} from '../src/terminal/ide/ide-model';

describe('VSRustium-aligned IDE model', () => {
  beforeEach(() => {
    if (typeof localStorage !== 'undefined') {
      localStorage.clear();
    }
  });

  it('detects ML/DL and engineering languages accurately', () => {
    expect(detectIdeLanguage('models/attention.py')).toBe('python');
    expect(detectIdeLanguage('kernels/flash_attn.cu')).toBe('cuda');
    expect(detectIdeLanguage('src/ide/search.rs')).toBe('rust');
    expect(detectIdeLanguage('configs/train_lora.yaml')).toBe('yaml');
    expect(detectIdeLanguage('Dockerfile')).toBe('shell');
    expect(ideLanguageBadge('cuda')).toBe('CU');
    expect(ideLanguageBadge('python')).toBe('PY');
  });

  it('ranks fuzzy file matches for Ctrl+P Quick Open with filename priority', () => {
    const files = [
      'docs/attention_notes.md',
      'src/models/multi_head_attention.py',
      'src/models/attention.py',
      'tests/test_attn_mask.py',
    ];
    const hits = fuzzyFilterPaths(files, 'attn');
    expect(hits.length).toBeGreaterThanOrEqual(3);
    // Filename boundary/exact matches rank cleanly at top
    expect(hits[0].fileName).toMatch(/attention|attn/);

    const exact = fuzzyFilterPaths(files, 'attention.py');
    expect(exact[0].path).toBe('src/models/attention.py');
  });

  it('resolves enclosing AST symbol chain for breadcrumbs', () => {
    const symbols = [
      {
        name: 'MultiHeadAttention',
        kind: 'class',
        line: 10,
        endLine: 65,
        parent: null,
      },
      {
        name: '__init__',
        kind: 'method',
        line: 12,
        endLine: 28,
        parent: 'MultiHeadAttention',
      },
      {
        name: 'forward',
        kind: 'method',
        line: 30,
        endLine: 64,
        parent: 'MultiHeadAttention',
      },
      {
        name: 'train_step',
        kind: 'function',
        line: 70,
        endLine: 95,
        parent: null,
      },
    ];
    const chain = resolveActiveSymbolChain(symbols, 42);
    expect(chain.map((s) => s.name)).toEqual(['MultiHeadAttention', 'forward']);

    const topFn = resolveActiveSymbolChain(symbols, 80);
    expect(topFn.map((s) => s.name)).toEqual(['train_step']);
  });

  it('detects # %% interactive script blocks inside standard Python files', () => {
    const src = `# %% Load dataset
import torch
x = torch.randn(4, 8)

# %% Forward pass
y = x @ x.T
print(y.shape)
`;
    const cells = detectInteractiveCells(src);
    expect(cells).toHaveLength(2);
    expect(cells[0]).toMatchObject({
      title: 'Load dataset',
      startLine: 1,
      endLine: 4,
    });
    expect(cells[1]).toMatchObject({
      title: 'Forward pass',
      startLine: 5,
      endLine: 8,
    });
  });

  it('persists recent project folders without duplicates', () => {
    saveRecentIdeProject('C:\\ml\\transformer-lab');
    saveRecentIdeProject('C:\\ml\\diffusion-lab');
    const next = saveRecentIdeProject('C:\\ml\\transformer-lab');
    expect(next).toEqual(['C:\\ml\\transformer-lab', 'C:\\ml\\diffusion-lab']);
    expect(loadRecentIdeProjects()).toEqual(next);
    expect(projectFolderName('C:\\ml\\transformer-lab\\')).toBe(
      'transformer-lab',
    );
  });

  it('extracts enclosing # %% cell code and parses ML tensor probe output', () => {
    const src = `# %% Prepare
import torch
x = torch.randn(4, 8)

# %% Train step
loss = (x ** 2).mean()
loss.backward()
`;
    const cell2 = extractInteractiveCellAtLine(src, 6);
    expect(cell2.title).toBe('Train step');
    expect(cell2.code).toContain('loss = (x ** 2).mean()');
    expect(cell2.code).not.toContain('import torch');

    const upTo2 = extractInteractiveCellsUpToLine(src, 6);
    expect(upTo2.code).toContain('import torch');
    expect(upTo2.code).toContain('loss.backward()');

    const probeStdout = `noise\n${TENSOR_PROBE_SENTINEL}${JSON.stringify([
      {
        name: 'attn_weights',
        category: 'tensor',
        typeName: 'torch.Tensor',
        shape: '[8, 12, 128, 128]',
        dtype: 'bfloat16',
        device: 'cuda:0',
        nanCount: 2,
        infCount: 0,
        mean: 0.012,
        std: 0.145,
      },
    ])}\n`;
    const vars = parseTensorProbeStdout(probeStdout);
    expect(vars).toHaveLength(1);
    expect(vars[0].name).toBe('attn_weights');
    expect(vars[0].nanCount).toBe(2);
    expect(formatParamCount(7_240_000_000)).toBe('7.24B');
    expect(formatParamCount(12_450_000)).toBe('12.45M');
  });

  it('tokenizes source lines into syntax-colored minimap segments preserving indentation', () => {
    const tokens = tokenizeMinimapLine(
      '    const score = computeLoss("ce", 0.05) // check',
    );
    expect(tokens.find((t) => t.kind === 'keyword')?.start).toBe(4);
    expect(tokens.some((t) => t.kind === 'function')).toBe(true);
    expect(tokens.some((t) => t.kind === 'string')).toBe(true);
    expect(tokens.some((t) => t.kind === 'number')).toBe(true);
    expect(tokens[tokens.length - 1].kind).toBe('comment');
  });
});
