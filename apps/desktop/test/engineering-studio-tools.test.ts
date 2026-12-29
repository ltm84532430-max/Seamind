import { afterEach, describe, expect, it } from 'vitest';
import {
  blankPlan,
  newDrafts,
  projectKey,
  type Drafts,
  type EngineeringPlan,
} from '../src/terminal/engineering-studio/model';
import {
  registerStudioRuntime,
  type StudioRuntimeController,
} from '../src/terminal/engineering-studio/studio-runtime';
import { computeLayeredBlueprintLayout } from '../src/terminal/engineering-studio/studio-layout';
import type { ChangeProposal } from '../src/terminal/engineering-studio/proposals';
import type { StudioHost } from '../src/terminal/engineering-studio/bridge';
import { ENGINEERING_STUDIO_TOOL_NAMES } from '../src/agent/tools/engineering-studio-tools';
import {
  agentToolCatalog,
  agentToolDefinitionsNamed,
  executeAgentTool,
  mcpToolSpecs,
} from '../src/agent/tools/registry';
import { agentProfiles } from '../src/agent/profiles';
import {
  assertBridgeAccess,
  bridgeToolNames,
  withCliScope,
} from '../src/agent/cli-scope';
import {
  readSeamindMcpResource,
  resourceReadTool,
} from '../src/agent/mcp-resources';
import {
  resolveWorkspaceToolNames,
  selectTerminalAgentToolNames,
} from '../src/agent/tools/workspace-routing';
import { createFallbackTerminalCapabilities } from '../src/agent/tools/terminal-bridge';

function createMemoryStudioHarness(root = 'C:/work/demo-app') {
  let drafts: Drafts = newDrafts();
  const past: EngineeringPlan[] = [];
  let selectedNodeId = '';
  let lastCanvasMode = 'closed';
  let fitCount = 0;
  let lastLayout: { direction: string; algorithm: string } | null = null;
  let lastProposals: { summary: string; files: ChangeProposal[] } | null = null;

  const files: StudioHost['files'] = {
    'src/main.py': {
      relativePath: 'src/main.py',
      name: 'main.py',
      language: 'python',
      content: 'def run():\n    return 1\n',
      savedContent: 'def run():\n    return 1\n',
      isBinary: false,
      truncated: false,
      sizeBytes: 24,
      symbols: [],
    },
    '.env': {
      relativePath: '.env',
      name: '.env',
      language: 'plaintext',
      content: 'API_KEY=sk-secret1234567890abcdef\n',
      savedContent: 'API_KEY=sk-secret1234567890abcdef\n',
      isBinary: false,
      truncated: false,
      sizeBytes: 34,
      symbols: [],
    },
  };

  const host: StudioHost = {
    root,
    activePath: 'src/main.py',
    files,
    views: new Map(),
    open: () => {},
    created: () => {},
    update: () => {},
    current: () => ({ root, files }),
  };

  const ctrl: StudioRuntimeController = {
    projectKey: projectKey(root),
    root,
    getState: () => drafts,
    getPlan: () => drafts.plans.find((p) => p.id === drafts.current),
    getSelectedNodeId: () => selectedNodeId,
    changePlan: (fn) => {
      const cur = drafts.plans.find((p) => p.id === drafts.current)!;
      const next = fn(cur);
      if (next === cur) return cur;
      past.push(cur);
      drafts = {
        ...drafts,
        plans: drafts.plans.map((p) => (p === cur ? next : p)),
      };
      return next;
    },
    selectPlan: (id, add, remove) => {
      const plans = add
        ? [...drafts.plans, add]
        : drafts.plans.filter((p) => p.id !== remove);
      if (!plans.length) plans.push(blankPlan());
      drafts = { ...drafts, plans, current: id || plans[0].id };
    },
    undo: () => {
      const prev = past.pop();
      if (!prev) return;
      const cur = drafts.plans.find((p) => p.id === drafts.current)!;
      drafts = {
        ...drafts,
        plans: drafts.plans.map((p) => (p === cur ? prev : p)),
      };
    },
    canUndo: () => past.length > 0,
    openCanvas: (mode) => {
      lastCanvasMode = mode;
    },
    requestLayout: (direction, algorithm) => {
      lastLayout = { direction, algorithm };
    },
    requestFit: () => {
      fitCount += 1;
    },
    focusNode: (id) => {
      selectedNodeId = id;
    },
    getHost: () => host,
    submitCodeProposals: (proposals, summary) => {
      lastProposals = { summary, files: proposals };
    },
  };

  const unregister = registerStudioRuntime(ctrl);
  return {
    ctrl,
    unregister,
    getDrafts: () => drafts,
    getPlan: () => ctrl.getPlan()!,
    getSelectedNodeId: () => selectedNodeId,
    getCanvasMode: () => lastCanvasMode,
    getFitCount: () => fitCount,
    getLastLayout: () => lastLayout,
    getLastProposals: () => lastProposals,
  };
}

let cleanup: (() => void) | null = null;

afterEach(() => {
  cleanup?.();
  cleanup = null;
});

describe('Engineering Studio Agent, CLI & MCP Control Layer', () => {
  const caps = createFallbackTerminalCapabilities();

  it('registers all 12 tools in registry, profile, workspace routing, and CLI scope', async () => {
    expect(ENGINEERING_STUDIO_TOOL_NAMES).toHaveLength(12);
    const defs = agentToolDefinitionsNamed(ENGINEERING_STUDIO_TOOL_NAMES);
    expect(defs).toHaveLength(12);
    expect(agentProfiles['engineering-studio'].surface).toBe('engineering');

    const editorTools = resolveWorkspaceToolNames('editor', 'code');
    for (const name of ENGINEERING_STUDIO_TOOL_NAMES) {
      expect(editorTools).toContain(name);
    }

    const slashTools = selectTerminalAgentToolNames('/studio', '画一个架构图');
    for (const name of ENGINEERING_STUDIO_TOOL_NAMES) {
      expect(slashTools).toContain(name);
    }

    const mentionTools = selectTerminalAgentToolNames(null, '结合 #studio', {
      mentions: [{ tag: '#studio' }],
    });
    expect(mentionTools).toContain('engineering_apply_blueprint');

    // Verify CLI scope permits all 12 engineering tools and blocks unrelated ones
    const bridged = bridgeToolNames(ENGINEERING_STUDIO_TOOL_NAMES);
    expect(bridged).toEqual([...ENGINEERING_STUDIO_TOOL_NAMES]);

    await withCliScope(
      'test-studio-run',
      ENGINEERING_STUDIO_TOOL_NAMES,
      null,
      async (specs) => {
        expect(specs).toHaveLength(12);
        const codeTool = specs.find(
          (s) => s.name === 'engineering_propose_code_changes',
        );
        expect(codeTool?.annotations.destructiveHint).toBe(true);
        expect(codeTool?._meta['seamind/permission']).toBe('user_approval');
        expect(() =>
          assertBridgeAccess(
            'engineering_apply_blueprint',
            'test-studio-run',
            new Set(),
          ),
        ).not.toThrow();
        expect(() =>
          assertBridgeAccess(
            'mindmap_get_current',
            'test-studio-run',
            new Set(),
          ),
        ).toThrow();
      },
    );

    const catalogNames = new Set(agentToolCatalog.map((t) => t.name));
    expect(mcpToolSpecs(agentToolCatalog).length).toBe(catalogNames.size);
  });

  it('executes one-shot blueprint architecture creation with layered layout, tight groups, and 1-step undo', async () => {
    const harness = createMemoryStudioHarness();
    cleanup = harness.unregister;

    const blueprintRes = await executeAgentTool(
      'engineering_apply_blueprint',
      JSON.stringify({
        mode: 'replace',
        planName: '高可用负载均衡架构',
        goal: '支撑公网高并发 HTTP 流量分发与零停机扩容',
        profile: {
          scale: 'large',
          users: 'public',
          realtime: 'near-realtime',
          surface: 'web',
        },
        decisions: {
          负载均衡: {
            choice: 'Nginx + Keepalived',
            reason: '双机 VIP 漂移与七层健康检查',
          },
        },
        nodes: [
          {
            ref: 'dns',
            title: 'DNS / CDN 边缘',
            group: '接入层',
            icon: 'cdn',
            note: 'GeoDNS + 静态缓存',
          },
          {
            ref: 'lb',
            title: 'Nginx L7 负载均衡',
            group: '接入层',
            icon: 'gateway',
            note: '反向代理与健康探针',
          },
          {
            ref: 'api1',
            title: 'API 服务集群',
            group: '应用层',
            icon: 'service',
            note: '无状态水平扩容',
          },
          {
            ref: 'redis',
            title: 'Redis 缓存哨兵',
            group: '存储层',
            icon: 'redis',
            note: '共享会话与限流',
          },
          {
            ref: 'pg',
            title: 'PostgreSQL 主从',
            group: '存储层',
            icon: 'postgresql',
            note: '事务写主读从',
          },
          {
            ref: 'test',
            title: '压测与监控探针',
            group: '工程交付',
            icon: 'testing',
            note: 'Prometheus + k6',
          },
        ],
        edges: [
          { from: 'dns', to: 'lb', kind: '调用' },
          { from: 'lb', to: 'api1', kind: '调用' },
          { from: 'api1', to: 'redis', kind: '数据流' },
          { from: 'api1', to: 'pg', kind: '数据流' },
          { from: 'test', to: 'lb', kind: '依赖' },
        ],
        groups: [
          {
            title: '流量接入与负载均衡',
            tone: 'sapphire',
            memberRefs: ['dns', 'lb'],
          },
          {
            title: '数据持久化与缓存',
            tone: 'emerald',
            memberRefs: ['redis', 'pg'],
          },
        ],
        direction: 'RIGHT',
        autoLayout: true,
        openCanvas: 'full',
      }),
      caps,
    );

    expect(blueprintRes.result.ok).toBe(true);
    expect(blueprintRes.result.addedNodes).toBe(6);
    expect(blueprintRes.result.addedEdges).toBe(5);
    expect(blueprintRes.result.addedGroups).toBe(2);
    expect((blueprintRes.result.health as { healthy: boolean }).healthy).toBe(
      true,
    );
    expect(harness.getCanvasMode()).toBe('full');
    expect(harness.getFitCount()).toBe(1);

    const plan = harness.getPlan();
    expect(plan.name).toBe('高可用负载均衡架构');
    expect(plan.decisions['负载均衡']?.choice).toBe('Nginx + Keepalived');
    expect(plan.edges.every((e) => e.fromSide && e.toSide)).toBe(true);
    expect(plan.groups).toHaveLength(2);

    // Every pair of nodes should be non-overlapping after layered layout
    for (let i = 0; i < plan.nodes.length; i += 1) {
      for (let j = i + 1; j < plan.nodes.length; j += 1) {
        const a = plan.nodes[i]!;
        const b = plan.nodes[j]!;
        const overlaps = Math.abs(a.x - b.x) < 164 && Math.abs(a.y - b.y) < 56;
        expect(overlaps).toBe(false);
      }
    }

    // One-step Ctrl+Z undoes the entire blueprint cleanly
    expect(harness.ctrl.canUndo()).toBe(true);
    harness.ctrl.undo();
    expect(harness.getPlan().nodes).toHaveLength(0);
  });

  it('mutates nodes, edges, groups, plans, layout and reads seamind://engineering/current MCP resource', async () => {
    const harness = createMemoryStudioHarness();
    cleanup = harness.unregister;

    await executeAgentTool(
      'engineering_manage_plan',
      JSON.stringify({
        action: 'update_requirements',
        name: 'R 统计分析流水线',
        goal: '使用 R 读取 CSV、拟合 lm 模型并做 testthat 验证',
      }),
      caps,
    );

    const addNodesRes = await executeAgentTool(
      'engineering_mutate_nodes',
      JSON.stringify({
        add: [
          {
            title: '向量与数据框',
            group: 'R',
            icon: 'datatype',
            note: 'readr + data.frame',
          },
          { title: 'lm 回归拟合', group: 'R', icon: 'func', note: 'stats::lm' },
          {
            title: 'testthat 单元测试',
            group: 'R',
            icon: 'testing',
            note: '回归校验',
          },
        ],
      }),
      caps,
    );
    const addedIds = addNodesRes.result.addedIds as string[];
    expect(addedIds).toHaveLength(3);

    await executeAgentTool(
      'engineering_mutate_edges',
      JSON.stringify({
        connect: [
          {
            from: addedIds[0],
            to: addedIds[1],
            kind: '数据流',
            fromSide: 'right',
            toSide: 'left',
          },
          {
            from: addedIds[1],
            to: addedIds[2],
            kind: '调用',
            fromSide: 'right',
            toSide: 'left',
          },
        ],
      }),
      caps,
    );

    const grpRes = await executeAgentTool(
      'engineering_mutate_groups',
      JSON.stringify({
        create: [
          {
            title: 'R 核心脚本区',
            tone: 'violet',
            nodeIds: [addedIds[0], addedIds[1]],
          },
        ],
      }),
      caps,
    );
    const groupId = (grpRes.result.createdIds as string[])[0]!;
    expect(harness.getPlan().groups).toHaveLength(1);

    // Delete group frame with includeMembers=false keeps member cards intact
    await executeAgentTool(
      'engineering_mutate_groups',
      JSON.stringify({
        delete: [{ id: groupId, includeMembers: false }],
      }),
      caps,
    );
    expect(harness.getPlan().groups).toBeUndefined();
    expect(harness.getPlan().nodes).toHaveLength(3);

    await executeAgentTool(
      'engineering_layout_canvas',
      JSON.stringify({
        direction: 'DOWN',
        algorithm: 'layered',
        focusNodeId: addedIds[1],
      }),
      caps,
    );
    expect(harness.getSelectedNodeId()).toBe(addedIds[1]);

    // Read MCP resource
    expect(resourceReadTool('seamind://engineering/current')).toBe(
      'engineering_get_plan',
    );
    const resource = await readSeamindMcpResource(
      'seamind://engineering/current',
      caps,
    );
    expect(resource.contents[0].mimeType).toBe('application/json');
    const parsedResource = JSON.parse(resource.contents[0].text);
    expect(parsedResource.name).toBe('R 统计分析流水线');
    expect(parsedResource.nodeCount).toBe(3);
    expect(parsedResource.edgeCount).toBe(2);

    // Query knowledge & R templates
    const knowledgeRes = await executeAgentTool(
      'engineering_query_knowledge',
      JSON.stringify({ mode: 'templates', language: 'r', includeCode: true }),
      caps,
    );
    const rTemplates = knowledgeRes.result.templates as Array<{
      id: string;
      preview?: string;
    }>;
    expect(rTemplates.length).toBeGreaterThanOrEqual(10);
    expect(rTemplates[0].preview).toBeTruthy();

    const analysisRes = await executeAgentTool(
      'engineering_analyze_architecture',
      '{}',
      caps,
    );
    expect(analysisRes.result.healthy).toBe(true);
  });

  it('guards project file reads against secrets and queues verified code diffs without mutating disk', async () => {
    const harness = createMemoryStudioHarness();
    cleanup = harness.unregister;

    // Listing omits .env
    const listRes = await executeAgentTool(
      'engineering_read_project_file',
      '{}',
      caps,
    );
    const openFiles = listRes.result.openFiles as Array<{ path: string }>;
    expect(openFiles.map((f) => f.path)).toEqual(['src/main.py']);

    // Direct attempt to read .env is blocked
    await expect(
      executeAgentTool(
        'engineering_read_project_file',
        JSON.stringify({ path: '.env' }),
        caps,
      ),
    ).rejects.toThrow(/白名单/);

    // Safe read returns live buffer
    const readRes = await executeAgentTool(
      'engineering_read_project_file',
      JSON.stringify({ path: 'src/main.py' }),
      caps,
    );
    expect(readRes.result.content).toContain('return 1');

    // Propose code changes queues verified diff in Studio without modifying buffer directly
    const propRes = await executeAgentTool(
      'engineering_propose_code_changes',
      JSON.stringify({
        summary: '更新返回值并新增工具脚本',
        files: [
          {
            path: 'src/main.py',
            edits: [{ before: 'return 1', after: 'return 42' }],
          },
          {
            path: 'src/helper.R',
            create: true,
            content: 'scale_vec <- function(x) x * 2\n',
          },
        ],
      }),
      caps,
    );
    expect(propRes.permission).toBe('user_approval');
    expect(propRes.result.status).toBe('pending_user_review');
    expect(harness.getLastProposals()?.files).toHaveLength(2);
    // Original buffer remains untouched until explicit user acceptance
    expect(harness.ctrl.getHost().files['src/main.py'].content).toContain(
      'return 1',
    );

    // Pure layout helper smoke test
    const laidOut = computeLayeredBlueprintLayout(
      harness.getPlan().nodes,
      harness.getPlan().edges,
      [],
      'RIGHT',
    );
    expect(laidOut.nodes).toEqual([]);
  });
});
