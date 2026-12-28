import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  applyLogicChainUpdateProposal,
  applyPublishManifestUpdateProposal,
} from '../src/agent/mcp-proposal-applier';
import { readSeamindMcpResource } from '../src/agent/mcp-resources';
import {
  agentToolCatalog,
  agentToolCatalogForWorkspace,
  executeAgentTool,
  mcpToolSpecs,
} from '../src/agent/tools/registry';
import {
  applyMarkdownSectionPatch,
  parseMarkdownOutline,
} from '../src/agent/tools/markdown-section-patch';
import {
  computeProposedDocumentMarkdown,
  describeDocumentProposalMode,
  resolveInlineKnowledgeProposalPath,
} from '../src/workbench/mcp-inline-proposal';
import type { AgentCapabilities } from '../src/agent/tool-api';
import {
  createPublishProject,
  savePublishStore,
} from '../src/publish/publish-model';

const memoryStorage = new Map<string, string>();
const originalLocalStorage = globalThis.localStorage;
const originalWindow = globalThis.window;

beforeEach(() => {
  memoryStorage.clear();
  const storageStub: Storage = {
    get length() {
      return memoryStorage.size;
    },
    clear: () => memoryStorage.clear(),
    getItem: (key: string) => memoryStorage.get(key) ?? null,
    key: (index: number) => [...memoryStorage.keys()][index] ?? null,
    removeItem: (key: string) => {
      memoryStorage.delete(key);
    },
    setItem: (key: string, value: string) => {
      memoryStorage.set(key, String(value));
    },
  };
  Object.defineProperty(globalThis, 'localStorage', {
    value: storageStub,
    configurable: true,
    writable: true,
  });
  Object.defineProperty(globalThis, 'window', {
    value: {
      dispatchEvent: () => true,
      localStorage: storageStub,
    },
    configurable: true,
    writable: true,
  });
});

afterEach(() => {
  Object.defineProperty(globalThis, 'localStorage', {
    value: originalLocalStorage,
    configurable: true,
    writable: true,
  });
  Object.defineProperty(globalThis, 'window', {
    value: originalWindow,
    configurable: true,
    writable: true,
  });
});

const SAMPLE_MD = [
  '# For 循环详解',
  '',
  '这是开头简介。',
  '',
  '## 基本语法',
  '',
  '```python',
  '# 代码块里的注释不是标题',
  'for i in range(5):',
  '    print(i)',
  '```',
  '',
  '## 常见陷阱',
  '',
  '- 修改正在遍历的列表',
  '',
  '## 总结',
  '',
  '掌握迭代协议即可灵活使用。',
].join('\n');

function makeMockCapabilities(): AgentCapabilities {
  return {
    getWorkspaceState: () => ({
      activeWorkspace: 'knowledge',
      secondaryWorkspace: 'terminal',
      splitActive: true,
    }),
    getLibrarySnapshot: () => ({
      rootPath: 'C:\\Users\\demo\\books',
      documents: [
        {
          id: 'doc-1',
          relativePath: 'python技术积累/For循环.md',
          title: 'For循环',
          category: 'python技术积累',
          mapType: '文档',
          tags: ['python', '基础'],
          createdAt: 100,
          updatedAt: 200,
          kind: 'doc',
        },
        {
          id: 'doc-2',
          relativePath: '数学MATH/线性代数/SVD.md',
          title: 'SVD',
          category: '数学MATH/线性代数',
          mapType: '文档',
          tags: ['linalg'],
          createdAt: 100,
          updatedAt: 300,
          kind: 'doc',
        },
        {
          id: 'map-1',
          relativePath: '数学MATH/矩阵对角化.md',
          title: '矩阵对角化',
          category: '数学MATH',
          mapType: '知识导图',
          tags: ['linalg'],
          createdAt: 100,
          updatedAt: 250,
          kind: 'mindmap',
        },
      ],
      books: [],
      pdfs: [],
      plantuml: [],
      textDocuments: [],
      categories: ['python技术积累', '数学MATH', '数学MATH/线性代数'],
    }),
    readCurrentKnowledgeDocument: () => ({
      title: 'For循环',
      relativePath: 'python技术积累/For循环.md',
      category: 'python技术积累',
      kind: 'doc',
      markdown: SAMPLE_MD,
      dirty: false,
      openTabs: [
        {
          title: 'For循环',
          relativePath: 'python技术积累/For循环.md',
          active: true,
        },
      ],
    }),
    getCurrentMindmap: () => ({
      title: '矩阵对角化',
      revision: 3,
      relativePath: '数学MATH/矩阵对角化.md',
      nodeCount: 12,
      truncated: false,
      markdown: '# 矩阵对角化\n## 特征值\n',
      root: {
        path: '0',
        nodeId: 'root',
        label: '矩阵对角化',
        note: '',
        noteTruncated: false,
        allowedOperations: ['add_child'],
        editable: true,
        children: [],
      },
    }),
    searchLibrary: async () => [],
    readDocument: async (relativePath) => ({
      document: {
        id: 'doc-1',
        relativePath,
        title: 'For循环',
        category: 'python技术积累',
        mapType: '文档',
        tags: [],
        createdAt: 100,
        updatedAt: 200,
        kind: 'doc',
      },
      markdown: SAMPLE_MD,
    }),
    proposeNodeEdit: () => {
      throw new Error('unused');
    },
    proposeNodeBranch: () => {
      throw new Error('unused');
    },
  };
}

describe('Markdown outline & surgical section patching', () => {
  it('parses headings accurately while ignoring # inside fenced code blocks', () => {
    const outline = parseMarkdownOutline(SAMPLE_MD);
    expect(
      outline.headings.map((h) => [h.level, h.text, h.startLine, h.endLine]),
    ).toEqual([
      [1, 'For 循环详解', 1, 19],
      [2, '基本语法', 5, 11],
      [2, '常见陷阱', 13, 15],
      [2, '总结', 17, 19],
    ]);
  });

  it('replaces a single section cleanly without modifying sibling sections', () => {
    const res = applyMarkdownSectionPatch(SAMPLE_MD, {
      operation: 'replace_section',
      headingQuery: '常见陷阱',
      content: '## 常见陷阱\n\n- 避免边遍历边删除元素\n- 注意闭包延迟绑定变量',
    });
    expect(res.matchedHeading).toBe('常见陷阱');
    expect(res.nextMarkdown).toContain('注意闭包延迟绑定变量');
    expect(res.nextMarkdown).toContain('## 基本语法');
    expect(res.nextMarkdown).toContain('掌握迭代协议即可灵活使用。');
    expect(res.diffPreview).toContain('@@ L13 @@');
  });

  it('supports insert_after_heading (section end) and replace_lines', () => {
    const inserted = applyMarkdownSectionPatch(SAMPLE_MD, {
      operation: 'insert_after_heading',
      headingQuery: '基本语法',
      atSectionEnd: true,
      content: '> 提示：`enumerate()` 可同时获得索引与元素。',
    });
    expect(inserted.nextMarkdown).toContain('enumerate()');
    expect(inserted.nextMarkdown.indexOf('enumerate()')).toBeLessThan(
      inserted.nextMarkdown.indexOf('## 常见陷阱'),
    );

    const linePatched = applyMarkdownSectionPatch(SAMPLE_MD, {
      operation: 'replace_lines',
      startLine: 3,
      endLine: 3,
      content: '这是更新后的简介段落。',
    });
    expect(linePatched.nextMarkdown).toContain('这是更新后的简介段落。');
    expect(linePatched.nextMarkdown).not.toContain('这是开头简介。');
  });
});

describe('Aligned Seamind MCP tools, proposals & live resources', () => {
  it('registers all aligned tools cleanly within Rust MAX_MCP_TOOLS budget with zero duplicates', () => {
    const names = agentToolCatalog.map((t) => t.name);
    expect(new Set(names).size).toBe(names.length);
    const specs = mcpToolSpecs(agentToolCatalog);
    expect(specs.length).toBeGreaterThanOrEqual(45);
    expect(specs.length).toBeLessThanOrEqual(256);

    const kbTools = agentToolCatalogForWorkspace('knowledge') ?? [];
    expect(kbTools.map((t) => t.name)).toContain(
      'knowledge_propose_section_patch',
    );
    expect(kbTools.map((t) => t.name)).toContain('logic_chain_propose_update');
    const taskTools = agentToolCatalogForWorkspace('tasks') ?? [];
    expect(taskTools.map((t) => t.name)).toContain('tasks_list');
    expect(taskTools.map((t) => t.name)).toContain('tasks_propose_update');
  });

  it('executes workspace state, category browsing, outline and section patch proposals', async () => {
    const caps = makeMockCapabilities();

    const ws = await executeAgentTool(
      'seamind_get_workspace_state',
      '{}',
      caps,
    );
    expect(ws.result.activeWorkspace).toBe('knowledge');
    expect(
      (ws.result.knowledgeBase as Record<string, unknown>).totalDocuments,
    ).toBe(3);

    const cats = await executeAgentTool(
      'library_list_categories',
      JSON.stringify({ prefix: '数学MATH' }),
      caps,
    );
    expect(cats.result.totalCategories).toBe(2);

    const docs = await executeAgentTool(
      'library_list_documents',
      JSON.stringify({ kind: 'doc', category: 'python技术积累' }),
      caps,
    );
    expect(docs.result.total).toBe(1);

    const outline = await executeAgentTool(
      'knowledge_get_document_outline',
      '{}',
      caps,
    );
    expect((outline.result.headings as unknown[]).length).toBe(4);

    const patchRes = await executeAgentTool(
      'knowledge_propose_section_patch',
      JSON.stringify({
        operation: 'replace_section',
        headingQuery: '总结',
        content: '## 总结\n\n掌握迭代器协议与生成器表达式。',
        rationale: '补充生成器要点',
      }),
      caps,
    );
    expect(patchRes.permission).toBe('user_approval');
    expect(patchRes.knowledgeDocumentProposal?.mode).toBe('replace');
    expect(patchRes.knowledgeDocumentProposal?.diffPreview).toContain(
      '@@ L17 @@',
    );
  });

  it('supports logic chain & publish repo MCP read/propose/apply end-to-end', async () => {
    const caps = makeMockCapabilities();

    // Logic Chain: create -> add two nodes -> connect edge -> reject cycle
    const createChainRes = await executeAgentTool(
      'logic_chain_propose_update',
      JSON.stringify({
        action: 'create_chain',
        chainTitle: 'Python 核心语法线',
        direction: 'LR',
        rationale: '建立 Python 主线',
      }),
      caps,
    );
    expect(createChainRes.logicChainProposal).toBeDefined();
    const createdOutcome = applyLogicChainUpdateProposal(
      createChainRes.logicChainProposal!,
    );
    const chainId = String(createdOutcome.structuredContent.chainId);

    const n1Res = await executeAgentTool(
      'logic_chain_propose_update',
      JSON.stringify({
        action: 'add_doc_node',
        chainId,
        docPath: 'python技术积累/For循环.md',
        nodeTitle: 'For循环',
        rationale: '加入起点节点',
      }),
      caps,
    );
    const n1Id = String(
      applyLogicChainUpdateProposal(n1Res.logicChainProposal!).structuredContent
        .nodeId,
    );

    const n2Res = await executeAgentTool(
      'logic_chain_propose_update',
      JSON.stringify({
        action: 'add_concept_node',
        chainId,
        nodeTitle: '迭代器协议',
        takeaway: '__iter__ 与 __next__',
        rationale: '提炼底层结论',
      }),
      caps,
    );
    const n2Id = String(
      applyLogicChainUpdateProposal(n2Res.logicChainProposal!).structuredContent
        .nodeId,
    );

    const edgeRes = await executeAgentTool(
      'logic_chain_propose_update',
      JSON.stringify({
        action: 'connect_edge',
        chainId,
        fromId: n1Id,
        toId: n2Id,
        relation: 'derives',
        rationale: '推导关系',
      }),
      caps,
    );
    applyLogicChainUpdateProposal(edgeRes.logicChainProposal!);

    // Cycle should be rejected before approval
    await expect(
      executeAgentTool(
        'logic_chain_propose_update',
        JSON.stringify({
          action: 'connect_edge',
          chainId,
          fromId: n2Id,
          toId: n1Id,
          rationale: '非法闭环',
        }),
        caps,
      ),
    ).rejects.toThrow(/循环/);

    const chainDetail = await executeAgentTool(
      'logic_chain_get',
      JSON.stringify({ chainId }),
      caps,
    );
    expect((chainDetail.result.nodes as unknown[]).length).toBe(2);
    expect((chainDetail.result.edges as unknown[]).length).toBe(1);

    // Publish project: seed project -> create folder -> add custom file -> read project
    const proj = createPublishProject({
      name: '数据分析实战',
      folders: ['Python基本知识'],
    });
    savePublishStore({
      version: 2,
      activeProjectId: proj.id,
      projects: [proj],
    });

    const folderProp = await executeAgentTool(
      'publish_propose_manifest_update',
      JSON.stringify({
        action: 'create_folder',
        folderPath: 'Python基本知识/第一周',
        rationale: '新增周目录',
      }),
      caps,
    );
    applyPublishManifestUpdateProposal(folderProp.publishManifestProposal!);

    const fileProp = await executeAgentTool(
      'publish_propose_manifest_update',
      JSON.stringify({
        action: 'add_custom_file',
        folderPath: 'Python基本知识/第一周',
        title: '指南.md',
        content: '# 第一周学习指南',
        rationale: '补充周指南',
      }),
      caps,
    );
    applyPublishManifestUpdateProposal(fileProp.publishManifestProposal!);

    const projDetail = await executeAgentTool(
      'publish_get_project',
      '{}',
      caps,
    );
    expect((projDetail.result.items as unknown[]).length).toBe(1);
    expect(
      (projDetail.result.folders as Array<{ path: string }>).some(
        (f) => f.path === 'Python基本知识/第一周',
      ),
    ).toBe(true);
  });

  it('reads live seamind:// MCP resources accurately', async () => {
    const caps = makeMockCapabilities();
    const wsRes = await readSeamindMcpResource(
      'seamind://workspace/state',
      caps,
    );
    expect(wsRes.contents[0].mimeType).toBe('application/json');
    expect(wsRes.contents[0].text).toContain('"activeWorkspace": "knowledge"');

    const kbRes = await readSeamindMcpResource(
      'seamind://knowledge/current',
      caps,
    );
    expect(kbRes.contents[0].mimeType).toBe('text/markdown');
    expect(kbRes.contents[0].text).toContain('# For 循环详解');

    await expect(
      readSeamindMcpResource('seamind://unknown/resource', caps),
    ).rejects.toThrow(/未知/);
  });

  it('routes MCP document edits inline inside the open Knowledge document and falls back to modal for create_copy or hidden workspace', () => {
    const replaceProposal = {
      kind: 'knowledge-document' as const,
      requestId: 'req-1',
      proposal: {
        id: 'prop-1',
        mode: 'replace' as const,
        targetTitle: 'For循环',
        targetCategory: 'python技术积累',
        targetRelativePath: 'python技术积累\\For循环.md',
        content:
          '# For循环\n\n## range() 用法\n\n```python\nfor i in range(5): print(i)\n```',
        rationale: '补充 Python for 循环章节',
      },
    };

    expect(
      resolveInlineKnowledgeProposalPath(
        replaceProposal,
        true,
        ['python技术积累/For循环.md'],
        'python技术积累/For循环.md',
      ),
    ).toBe('python技术积累/For循环.md');

    // Hidden Knowledge workspace -> fall back to bounded global dialog
    expect(
      resolveInlineKnowledgeProposalPath(
        replaceProposal,
        false,
        ['python技术积累/For循环.md'],
        'python技术积累/For循环.md',
      ),
    ).toBeNull();

    // New document copy -> fall back to bounded global dialog
    expect(
      resolveInlineKnowledgeProposalPath(
        {
          ...replaceProposal,
          proposal: { ...replaceProposal.proposal, mode: 'create_copy' },
        },
        true,
        ['python技术积累/For循环.md'],
        'python技术积累/For循环.md',
      ),
    ).toBeNull();

    expect(
      computeProposedDocumentMarkdown('# 原文', {
        ...replaceProposal.proposal,
        mode: 'append',
        content: '## 新增章节',
      }),
    ).toBe('# 原文\n\n## 新增章节');

    expect(describeDocumentProposalMode(replaceProposal.proposal).badge).toBe(
      'MCP 扩写改写',
    );
  });
});
