import { describe, expect, it } from 'vitest';
import {
  buildPublishExportPayloads,
  countAllPendingPublishItems,
  countPendingPublishItems,
  createDefaultAutoSyncConfig,
  createDefaultPublishManifest,
  createPublishProject,
  describeLocalImportFile,
  detectCustomFileLanguage,
  formatPublishCommitMessage,
  isRootConventionFilename,
  joinLocalFsPath,
  makePublishItemId,
  PUBLISH_CUSTOM_FILE_TEMPLATES,
  PUBLISH_PROJECT_TEMPLATES,
  PUBLISH_SITE_THEMES,
  sanitizeCustomRepoPath,
  serializeCodeLabToPublishBundle,
  slugifyPublishName,
  suggestGitHubRepoSlug,
} from '../src/publish/publish-model';
import type { CodeLabSavedFile } from '../src/terminal/terminal-codelab-model';

describe('Publish knowledge site model & serializers', () => {
  it('slugifies filenames cleanly across CJK and ASCII extensions', () => {
    expect(slugifyPublishName('Attention 机制.md')).toBe('Attention-机制');
    expect(slugifyPublishName('alpha_model.py')).toBe('alpha_model');
    expect(slugifyPublishName('///')).toBe('untitled');
  });

  it('joins local paths consistently for Windows and POSIX roots', () => {
    expect(joinLocalFsPath('C:\\Users\\demo\\vault\\', 'ml/note.md')).toBe(
      'C:\\Users\\demo\\vault\\ml\\note.md',
    );
    expect(joinLocalFsPath('/home/demo/vault/', 'ml/note.md')).toBe(
      '/home/demo/vault/ml/note.md',
    );
  });

  it('serializes a CodeLab Jupyter notebook into valid nbformat 4.5 ipynb, Markdown, and PNG assets', () => {
    const fakeNb: CodeLabSavedFile = {
      id: 'nb-1',
      title: 'Quant Signal Lab',
      folder: '量化实验',
      language: 'python',
      starred: false,
      createdAt: 1,
      updatedAt: 2,
      cells: [
        {
          id: 'c1',
          kind: 'markdown',
          language: 'python',
          source: '## Alpha 回测',
          stdinInput: '',
          executionCount: null,
          status: 'idle',
          outputs: [],
        },
        {
          id: 'c2',
          kind: 'code',
          language: 'python',
          source: 'print("sharpe:", 2.1)',
          stdinInput: '',
          executionCount: 1,
          status: 'success',
          outputs: [
            { kind: 'stream', name: 'stdout', text: 'sharpe: 2.1\n' },
            {
              kind: 'image/png',
              dataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==',
            },
            {
              kind: 'table',
              columns: [
                { name: 'ticker', type: 'str' },
                { name: 'ret', type: 'float' },
              ],
              rows: [['NVDA', 0.14]],
            },
          ],
        },
      ],
    };

    const bundle = serializeCodeLabToPublishBundle(fakeNb, 'pub-jup-123');
    const parsed = JSON.parse(bundle.ipynbJson) as {
      nbformat: number;
      cells: Array<{ cell_type: string; outputs?: unknown[] }>;
    };
    expect(parsed.nbformat).toBe(4);
    expect(parsed.cells).toHaveLength(2);
    expect(parsed.cells[0].cell_type).toBe('markdown');
    expect(parsed.cells[1].outputs).toHaveLength(3);
    expect(bundle.assets).toHaveLength(1);
    expect(bundle.assets[0].filename).toMatch(/^pubjup12-plot-1\.png$/);
    expect(bundle.markdown).toContain('## Alpha 回测');
    expect(bundle.markdown).toContain('```python');
    expect(bundle.markdown).toContain('| ticker | ret |');
    expect(bundle.markdown).toContain('![Output Chart 1](/assets/');

    const itemId = makePublishItemId('jupyter', fakeNb.id);
    const payloads = buildPublishExportPayloads(
      [
        {
          id: itemId,
          sourceKind: 'jupyter',
          folder: 'Jupyter 实验',
          title: fakeNb.title,
          slug: 'quant-signal-lab',
          notebookId: fakeNb.id,
          language: 'python',
          addedAt: 1,
        },
      ],
      [fakeNb],
    );
    expect(payloads[0].inlineAssets).toHaveLength(1);
    expect(payloads[0].inlineIpynbJson).toContain('"nbformat": 4');
  });

  it('tracks pending unsynced items accurately', () => {
    const manifest = createDefaultPublishManifest();
    manifest.items = [
      {
        id: 'a',
        sourceKind: 'knowledge',
        folder: '知识笔记',
        title: 'A',
        slug: 'a',
        addedAt: 1,
      },
      {
        id: 'b',
        sourceKind: 'code',
        folder: '开源代码',
        title: 'b.py',
        slug: 'b',
        addedAt: 2,
        lastSyncedHash: 'deadbeef',
      },
    ];
    expect(countPendingPublishItems(manifest)).toBe(1);
  });

  it('formats obsidian-git commit message templates with date and diff counters', () => {
    const fixedDate = new Date(2026, 11, 25, 9, 7);
    const msg = formatPublishCommitMessage(
      'vault backup {{date}} · {{count}} files (+{{added}} ~{{modified}} -{{removed}})',
      { added: 2, modified: 3, removed: 1 },
      fixedDate,
    );
    expect(msg).toBe('vault backup 2026-12-25 09:07 · 6 files (+2 ~3 -1)');

    const fallback = formatPublishCommitMessage(
      '   ',
      { added: 1, modified: 0, removed: 0 },
      fixedDate,
    );
    expect(fallback).toBe('publish: 2026-12-25 09:07 (+1 ~0 -0)');
  });

  it('provides Phase 2 auto-sync defaults and editorial site themes', () => {
    const autoSync = createDefaultAutoSyncConfig();
    expect(autoSync.enabled).toBe(false);
    expect(autoSync.intervalMinutes).toBeGreaterThan(0);
    expect(autoSync.idleDebounceMinutes).toBeGreaterThanOrEqual(0);
    expect(autoSync.commitTemplate).toContain('{{date}}');

    const manifest = createDefaultPublishManifest();
    expect(manifest.siteConfig.siteTheme).toBe('warm-paper');
    expect(manifest.siteConfig.enableMath).toBe(true);
    expect(manifest.siteConfig.enableSearch).toBe(true);
    expect(manifest.syncHistory).toEqual([]);
    expect(PUBLISH_SITE_THEMES.map((t) => t.id)).toEqual([
      'warm-paper',
      'editorial-ink',
      'swiss-slate',
      'forest-mint',
    ]);
  });

  it('suggests valid GitHub ASCII repo slugs from Chinese and mixed project titles', () => {
    expect(suggestGitHubRepoSlug('机器学习从0到1')).toBe('ml-from-0-to-1');
    expect(suggestGitHubRepoSlug('数据分析实战')).toBe(
      'data-analysis-practice',
    );
    expect(suggestGitHubRepoSlug('PyTorch 深度学习笔记')).toBe(
      'pytorch-deep-learning-notes',
    );
    expect(suggestGitHubRepoSlug('随意测试标题')).toMatch(
      /^seamind-project-[a-z0-9]+$/,
    );
  });

  it('keeps multiple independent open-source projects isolated with separate folders, items, and pending counts', () => {
    const ml = createPublishProject({
      name: '机器学习从0到1',
      templateId: 'ml',
    });
    const da = createPublishProject({
      name: '数据分析实战',
      templateId: 'data',
    });

    expect(ml.id).not.toBe(da.id);
    expect(ml.folders).toContain('经典算法');
    expect(da.folders).toContain('数据清洗');
    expect(ml.siteConfig.siteTitle).toBe('机器学习从0到1');
    expect(da.siteConfig.siteTitle).toBe('数据分析实战');
    expect(PUBLISH_PROJECT_TEMPLATES.length).toBe(4);

    ml.items.push(
      {
        id: 'ml-1',
        sourceKind: 'knowledge',
        folder: '经典算法',
        title: '梯度下降',
        slug: 'gradient-descent',
        addedAt: 1,
      },
      {
        id: 'ml-2',
        sourceKind: 'jupyter',
        folder: '实验 Notebook',
        title: 'Linear Regression',
        slug: 'linear-regression',
        addedAt: 2,
        lastSyncedHash: 'synced-ok',
      },
    );
    da.items.push({
      id: 'da-1',
      sourceKind: 'code',
      folder: 'SQL 与脚本',
      title: 'cohort.sql',
      slug: 'cohort',
      addedAt: 3,
    });

    expect(countPendingPublishItems(ml)).toBe(1);
    expect(countPendingPublishItems(da)).toBe(1);
    expect(
      countAllPendingPublishItems({
        version: 2,
        activeProjectId: ml.id,
        projects: [ml, da],
      }),
    ).toBe(2);
  });

  it('builds standalone custom file payloads including repo-root README.md and category docs', () => {
    expect(PUBLISH_CUSTOM_FILE_TEMPLATES.some((t) => t.id === 'readme')).toBe(
      true,
    );
    expect(isRootConventionFilename('README.md')).toBe(true);
    expect(isRootConventionFilename('LICENSE')).toBe(true);
    expect(isRootConventionFilename('学习路线.md')).toBe(false);
    expect(detectCustomFileLanguage('requirements.txt')).toBe('text');
    expect(detectCustomFileLanguage('README.md')).toBe('markdown');
    expect(detectCustomFileLanguage('scripts/train.py')).toBe('python');
    expect(sanitizeCustomRepoPath('/../evil/./README.md')).toBe(
      'evil/README.md',
    );

    const payloads = buildPublishExportPayloads([
      {
        id: 'pub-cus-readme',
        sourceKind: 'custom',
        folder: 'Python基本知识',
        title: 'README.md',
        slug: 'README',
        language: 'markdown',
        customTargetPath: 'README.md',
        inlineContent: '# 数据分析实战\n\n自定义首页说明。',
        addedAt: 1,
      },
      {
        id: 'pub-cus-guide',
        sourceKind: 'custom',
        folder: 'Python基本知识',
        title: '环境配置.md',
        slug: '环境配置',
        language: 'markdown',
        inlineContent: '# 环境配置\n\n安装 Python 3.11。',
        addedAt: 2,
      },
    ]);

    expect(payloads[0]).toMatchObject({
      sourceKind: 'custom',
      customTargetPath: 'README.md',
      inlineMarkdown: '# 数据分析实战\n\n自定义首页说明。',
    });
    expect(payloads[1]).toMatchObject({
      sourceKind: 'custom',
      customTargetPath: null,
      inlineMarkdown: '# 环境配置\n\n安装 Python 3.11。',
    });
  });

  it('describes local HTML and binary files and preserves customTargetPath in code export payloads', () => {
    const html = describeLocalImportFile('C:\\Users\\demo\\index.html');
    expect(html).toMatchObject({
      fileName: 'index.html',
      ext: 'html',
      badge: 'HTML',
      isHtml: true,
      isRootSuggested: true,
      language: 'html',
    });

    const viz = describeLocalImportFile('/tmp/demos/attention_viz.htm');
    expect(viz).toMatchObject({
      fileName: 'attention_viz.htm',
      badge: 'HTML',
      isHtml: true,
      isRootSuggested: false,
      language: 'html',
    });

    const png = describeLocalImportFile('C:\\Users\\demo\\chart.png');
    expect(png).toMatchObject({
      fileName: 'chart.png',
      badge: 'PNG',
      isHtml: false,
      language: 'binary',
    });

    const payloads = buildPublishExportPayloads([
      {
        id: 'pub-cod-html',
        sourceKind: 'code',
        folder: '网页演示',
        title: 'index.html',
        slug: 'index',
        sourcePath: 'C:\\Users\\demo\\index.html',
        language: 'html',
        customTargetPath: './index.html',
        addedAt: 1,
      },
    ]);
    expect(payloads[0]).toMatchObject({
      sourceKind: 'code',
      customTargetPath: 'index.html',
      language: 'html',
    });
  });
});
