import { EditorState } from '@codemirror/state';
import { describe, expect, it } from 'vitest';
import { extractDocumentSymbols } from '../src/terminal/ide/completions/document-symbols';
import {
  computeLocalCompletions,
  createCodeLabCompletionExtension,
  createIdeCompletionExtension,
  mergeLspWithLocalCompletions,
} from '../src/terminal/ide/completions/engine';
import { lspSnippetToCodeMirrorTemplate } from '../src/terminal/ide/completions/types';
import { buildIdeLanguageExtension } from '../src/terminal/ide/ide-languages';
import {
  detectIdeLanguage,
  ideLanguageLabel,
} from '../src/terminal/ide/ide-model';
import type {
  IdeCompletionItem,
  IdeWorkspaceSymbol,
} from '../src/terminal/ide/ide-types';

describe('Multi-language IDE & Jupyter completion engine', () => {
  it('recognizes java and r files and builds grammar extensions for all languages', () => {
    expect(detectIdeLanguage('src/Main.java')).toBe('java');
    expect(ideLanguageLabel('java')).toBe('Java');
    expect(detectIdeLanguage('analysis/metrics.R')).toBe('r');
    expect(ideLanguageLabel('r')).toBe('R');

    for (const [lang, path] of [
      ['python', 'a.py'],
      ['c', 'a.c'],
      ['cpp', 'a.cpp'],
      ['java', 'Main.java'],
      ['javascript', 'app.jsx'],
      ['typescript', 'app.tsx'],
      ['html', 'index.html'],
      ['css', 'styles.css'],
      ['json', 'pkg.json'],
      ['sql', 'q.sql'],
      ['rust', 'lib.rs'],
      ['r', 'plot.R'],
      ['markdown', 'README.md'],
    ] as const) {
      expect(buildIdeLanguageExtension(lang, path)).toBeDefined();
    }
  });

  it('suggests print for Python "prin", infers DataFrame aliases, and extracts local defs', () => {
    const res = computeLocalCompletions({
      language: 'python',
      docText: 'prin',
      lineText: 'prin',
      col: 4,
      pos: 4,
      explicit: false,
    });
    expect(res).not.toBeNull();
    expect(res!.from).toBe(0);
    const printOpt = res!.options.find((o) => o.label === 'print');
    expect(printOpt).toBeDefined();
    expect(printOpt!.type).toBe('function');

    const pyDoc = [
      'import pandas as pd',
      'def calculate_sharpe(returns):',
      '    return returns.mean()',
      'trades_df = pd.read_csv("trades.csv")',
      'trades_df.he',
    ].join('\n');
    const dotRes = computeLocalCompletions({
      language: 'python',
      docText: pyDoc,
      lineText: 'trades_df.he',
      col: 12,
      pos: pyDoc.length,
      explicit: false,
    });
    expect(dotRes).not.toBeNull();
    expect(dotRes!.isMemberTrigger).toBe(true);
    expect(dotRes!.options.some((o) => o.label === 'head')).toBe(true);
    expect(dotRes!.options.some((o) => o.label === 'groupby')).toBe(true);

    const analysis = extractDocumentSymbols(pyDoc, 'python');
    expect(analysis.symbols.some((s) => s.label === 'calculate_sharpe')).toBe(
      true,
    );
    expect(analysis.memberAliases.get('trades_df')).toBe('df');
  });

  it('supports C/C++ printf, headers, std:: members, and suppresses comment popups', () => {
    const cRes = computeLocalCompletions({
      language: 'c',
      docText: 'pri',
      lineText: 'pri',
      col: 3,
      pos: 3,
      explicit: false,
    });
    expect(cRes?.options.some((o) => o.label === 'printf')).toBe(true);

    const incRes = computeLocalCompletions({
      language: 'c',
      docText: '#include <std',
      lineText: '#include <std',
      col: 13,
      pos: 13,
      explicit: false,
    });
    expect(incRes?.options.some((o) => o.label === 'stdio.h')).toBe(true);

    const stdRes = computeLocalCompletions({
      language: 'cpp',
      docText: 'std::vec',
      lineText: 'std::vec',
      col: 8,
      pos: 8,
      explicit: false,
    });
    expect(stdRes?.options.some((o) => o.label === 'vector')).toBe(true);

    const commentRes = computeLocalCompletions({
      language: 'c',
      docText: '// pri',
      lineText: '// pri',
      col: 6,
      pos: 6,
      explicit: false,
    });
    expect(commentRes).toBeNull();
  });

  it('supports Java sout/psvm shortcuts and System.out. members', () => {
    const soutRes = computeLocalCompletions({
      language: 'java',
      docText: 'sou',
      lineText: 'sou',
      col: 3,
      pos: 3,
      explicit: false,
    });
    expect(soutRes?.options.some((o) => o.label === 'sout')).toBe(true);

    const sysOutRes = computeLocalCompletions({
      language: 'java',
      docText: 'System.out.pr',
      lineText: 'System.out.pr',
      col: 13,
      pos: 13,
      explicit: false,
    });
    expect(sysOutRes?.options.some((o) => o.label === 'println')).toBe(true);
    expect(sysOutRes?.options.some((o) => o.label === 'printf')).toBe(true);
  });

  it('supports Frontend JS/TS, HTML tags/attributes, and CSS properties/values', () => {
    const jsRes = computeLocalCompletions({
      language: 'typescript',
      docText: 'console.l',
      lineText: 'console.l',
      col: 9,
      pos: 9,
      explicit: false,
    });
    expect(jsRes?.options.some((o) => o.label === 'log')).toBe(true);

    const htmlTag = computeLocalCompletions({
      language: 'html',
      docText: '<bu',
      lineText: '<bu',
      col: 3,
      pos: 3,
      explicit: false,
    });
    expect(htmlTag?.options.some((o) => o.label === 'button')).toBe(true);

    const htmlAttr = computeLocalCompletions({
      language: 'html',
      docText: '<div cl',
      lineText: '<div cl',
      col: 7,
      pos: 7,
      explicit: false,
    });
    expect(htmlAttr?.options.some((o) => o.label === 'class')).toBe(true);

    const cssProp = computeLocalCompletions({
      language: 'css',
      docText: '  disp',
      lineText: '  disp',
      col: 6,
      pos: 6,
      explicit: false,
    });
    expect(cssProp?.options.some((o) => o.label === 'display')).toBe(true);

    const cssVal = computeLocalCompletions({
      language: 'css',
      docText: '  display: fl',
      lineText: '  display: fl',
      col: 13,
      pos: 13,
      explicit: false,
    });
    expect(cssVal?.options.some((o) => o.label === 'flex')).toBe(true);
  });

  it('supports R print(), tidyverse pipe verbs, SQL, and Rust macros', () => {
    const rPrint = computeLocalCompletions({
      language: 'r',
      docText: 'prin',
      lineText: 'prin',
      col: 4,
      pos: 4,
      explicit: false,
    });
    expect(rPrint?.options.some((o) => o.label === 'print')).toBe(true);

    const rPipe = computeLocalCompletions({
      language: 'r',
      docText: 'df %>% fi',
      lineText: 'df %>% fi',
      col: 9,
      pos: 9,
      explicit: false,
    });
    expect(rPipe?.options.some((o) => o.label === 'filter')).toBe(true);

    const sqlRes = computeLocalCompletions({
      language: 'sql',
      docText: 'SEL',
      lineText: 'SEL',
      col: 3,
      pos: 3,
      explicit: false,
    });
    expect(sqlRes?.options.some((o) => o.label === 'SELECT')).toBe(true);

    const rustRes = computeLocalCompletions({
      language: 'rust',
      docText: 'prin',
      lineText: 'prin',
      col: 4,
      pos: 4,
      explicit: false,
    });
    expect(rustRes?.options.some((o) => o.label === 'println!')).toBe(true);
  });

  it('merges cross-file workspace symbols and Tier-3 LSP snippets without duplicates', () => {
    expect(lspSnippetToCodeMirrorTemplate('printf("${1:%s}", $2)$0')).toBe(
      'printf("${1:%s}", ${2:})${}',
    );
    expect(lspSnippetToCodeMirrorTemplate('mode(${1|read,write|})')).toBe(
      'mode(${1:read})',
    );

    const wsSymbols: IdeWorkspaceSymbol[] = [
      {
        name: 'run_portfolio_sim',
        kind: 'function',
        relativePath: 'quant/sim.py',
        line: 12,
      },
      {
        name: 'same_file_fn',
        kind: 'function',
        relativePath: 'quant/main.py',
        line: 4,
      },
    ];
    const local = computeLocalCompletions({
      language: 'python',
      docText: 'run_',
      lineText: 'run_',
      col: 4,
      pos: 4,
      explicit: false,
      workspaceSymbols: wsSymbols,
      currentRelativePath: 'quant/main.py',
    });
    expect(local?.options.some((o) => o.label === 'run_portfolio_sim')).toBe(
      true,
    );
    expect(local?.options.some((o) => o.label === 'same_file_fn')).toBe(false);

    // Defining a new function with `def run_` must NOT auto-popup cross-file call snippets
    const defDeclAuto = computeLocalCompletions({
      language: 'python',
      docText: 'def run_',
      lineText: 'def run_',
      col: 8,
      pos: 8,
      explicit: false,
      workspaceSymbols: wsSymbols,
      currentRelativePath: 'quant/main.py',
    });
    expect(defDeclAuto).toBeNull();

    // Explicit Ctrl+Space inside `def run_` still works if manually requested
    const defDeclExplicit = computeLocalCompletions({
      language: 'python',
      docText: 'def run_',
      lineText: 'def run_',
      col: 8,
      pos: 8,
      explicit: true,
      workspaceSymbols: wsSymbols,
      currentRelativePath: 'quant/main.py',
    });
    expect(
      defDeclExplicit?.options.some((o) => o.label === 'run_portfolio_sim'),
    ).toBe(true);

    const lspItems: IdeCompletionItem[] = [
      {
        label: 'print',
        kind: 'function',
        detail: '(*values) -> None',
        insertText: 'print($1)$0',
        insertTextFormat: 2,
      },
      {
        label: 'custom_lsp_symbol',
        kind: 'variable',
        detail: 'float',
      },
    ];
    const localPrint = computeLocalCompletions({
      language: 'python',
      docText: 'prin',
      lineText: 'prin',
      col: 4,
      pos: 4,
      explicit: false,
    })!;
    const merged = mergeLspWithLocalCompletions(localPrint.options, lspItems);
    const prints = merged.filter((o) => o.label === 'print');
    expect(prints.length).toBe(1);
    expect(prints[0].info).toBe('向标准输出打印内容');
    expect(merged.some((o) => o.label === 'custom_lsp_symbol')).toBe(true);
  });

  it('mounts both IDE and CodeLab completion extensions cleanly into CodeMirror EditorState', () => {
    const ideExt = createIdeCompletionExtension({
      projectRootRef: { current: undefined },
      relativePathRef: { current: 'demo.py' },
      languageRef: { current: 'python' },
      lspEnabledRef: { current: false },
      workspaceSymbolsRef: { current: [] },
    });
    const ideState = EditorState.create({
      doc: 'prin',
      extensions: [buildIdeLanguageExtension('python', 'demo.py'), ideExt],
    });
    expect(ideState.doc.toString()).toBe('prin');

    const labExt = createCodeLabCompletionExtension(
      { current: 'r' },
      { current: 'code' },
    );
    const labState = EditorState.create({
      doc: 'df %>% fi',
      extensions: [buildIdeLanguageExtension('r', 'script.R'), labExt],
    });
    expect(labState.doc.toString()).toBe('df %>% fi');
  });
});
