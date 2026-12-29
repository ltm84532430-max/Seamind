import { focusedWorkspaceState } from './workspace-focus';
import { getLogicChainVaultSnapshot } from '../knowledge/logic-chain-store';
import {
  countPendingPublishItems,
  loadPublishStore,
} from '../publish/publish-model';
import { taskApi } from '../tasks/task-api';
import {
  loadRecentIdeProjects,
  readStoredIdeEditorMode,
} from '../terminal/ide/ide-model';
import {
  formatTestDuration,
  loadIdeTestRecords,
} from '../terminal/ide/ide-testing-model';
import { analyzePlanArchitecture } from '../terminal/engineering-studio/model';
import { readStudioDraftsLive } from '../terminal/engineering-studio/studio-runtime';
import { buildCs408CatalogSnapshot } from '../cs408/cs408-runtime';
import type { AgentCapabilities } from './tool-api';

export interface McpResourceContent {
  uri: string;
  mimeType: string;
  text: string;
}

// MCP resources must observe the same scope as their read tools.
const resourceTools = new Map([
  ['seamind://workspace/state', 'seamind_get_workspace_state'],
  ['seamind://knowledge/current', 'knowledge_get_current_document'],
  ['seamind://mindmap/current', 'mindmap_get_current'],
  ['seamind://logic-chains/index', 'logic_chain_list'],
  ['seamind://publish/projects', 'publish_list_projects'],
  ['seamind://tasks/overview', 'tasks_list'],
  ['seamind://ide/state', 'ide_get_workspace_state'],
  ['seamind://engineering/current', 'engineering_get_plan'],
  ['seamind://cs408/catalog', 'cs408_open_lab'],
]);

export function resourceReadTool(uri: string) {
  const name = resourceTools.get(uri.trim());
  if (!name) throw new Error('未识别的 MCP 资源。');
  return name;
}

/**
 * Resolves live `seamind://...` MCP resource URIs requested by external CLI clients
 * (Antigravity CLI `agy`, Claude Code, Codex, Gemini CLI) via `resources/read`.
 */
export async function readSeamindMcpResource(
  uri: string,
  capabilities: AgentCapabilities,
): Promise<{ contents: McpResourceContent[] }> {
  const cleanUri = uri.trim();

  if (cleanUri === 'seamind://workspace/state') {
    const state = capabilities.getWorkspaceState?.() ?? {};
    const focused = focusedWorkspaceState(state);
    if (focused)
      return {
        contents: [
          {
            uri: cleanUri,
            mimeType: 'application/json',
            text: JSON.stringify(focused),
          },
        ],
      };
    const snapshot = capabilities.getLibrarySnapshot?.() ?? null;
    const currentDoc = capabilities.readCurrentKnowledgeDocument?.() ?? null;
    const payload = {
      ...state,
      knowledgeRoot: snapshot?.rootPath ?? null,
      documentCount: snapshot?.documents.length ?? 0,
      currentDocument: currentDoc
        ? {
            title: currentDoc.title,
            relativePath: currentDoc.relativePath,
            category: currentDoc.category,
            dirty: Boolean(currentDoc.dirty),
          }
        : null,
      recentIdeProject: loadRecentIdeProjects()[0] ?? null,
      publishProjectsCount: loadPublishStore().projects.length,
    };
    return {
      contents: [
        {
          uri: cleanUri,
          mimeType: 'application/json',
          text: JSON.stringify(payload, null, 2),
        },
      ],
    };
  }

  if (cleanUri === 'seamind://knowledge/current') {
    const visible = capabilities.getWorkspaceState?.()?.visibleWorkspaces;
    if (Array.isArray(visible) && !visible.includes('knowledge'))
      throw new Error('请求的页面当前不可见。');
    const currentDoc = capabilities.readCurrentKnowledgeDocument?.() ?? null;
    if (!currentDoc) {
      throw new Error('当前知识库尚未打开任何 Markdown 文档。');
    }
    const header = [
      `<!-- title: ${currentDoc.title} -->`,
      `<!-- path: ${currentDoc.relativePath ?? ''} -->`,
      `<!-- category: ${currentDoc.category} -->`,
      '',
    ].join('\n');
    return {
      contents: [
        {
          uri: cleanUri,
          mimeType: 'text/markdown',
          text: `${header}${currentDoc.markdown}`,
        },
      ],
    };
  }

  if (cleanUri === 'seamind://mindmap/current') {
    const visible = capabilities.getWorkspaceState?.()?.visibleWorkspaces;
    if (Array.isArray(visible) && !visible.includes('mindmap'))
      throw new Error('请求的页面当前不可见。');
    const mm = capabilities.getCurrentMindmap();
    const header = `<!-- title: ${mm.title} | revision: ${mm.revision} | nodes: ${mm.nodeCount} -->\n\n`;
    return {
      contents: [
        {
          uri: cleanUri,
          mimeType: 'text/markdown',
          text: `${header}${mm.markdown}`,
        },
      ],
    };
  }

  if (cleanUri === 'seamind://logic-chains/index') {
    const rootPath = capabilities.getLibrarySnapshot?.()?.rootPath ?? '';
    const vault = getLogicChainVaultSnapshot(rootPath);
    const payload = {
      vaultRoot: rootPath || 'default',
      activeChainId: vault.activeChainId,
      chains: vault.chains.map((c) => ({
        id: c.id,
        title: c.title,
        direction: c.direction,
        nodeCount: c.nodes.length,
        edgeCount: c.edges.length,
        pinned: Boolean(c.pinned),
      })),
    };
    return {
      contents: [
        {
          uri: cleanUri,
          mimeType: 'application/json',
          text: JSON.stringify(payload, null, 2),
        },
      ],
    };
  }

  if (cleanUri === 'seamind://publish/projects') {
    const store = loadPublishStore();
    const payload = {
      activeProjectId: store.activeProjectId,
      projects: store.projects.map((p) => ({
        id: p.id,
        name: p.name,
        repo:
          p.siteConfig.owner && p.siteConfig.repo
            ? `${p.siteConfig.owner}/${p.siteConfig.repo}`
            : null,
        folderCount: p.folders.length,
        itemCount: p.items.length,
        pendingCount: countPendingPublishItems(p),
        lastCommitHash: p.lastCommitHash,
      })),
    };
    return {
      contents: [
        {
          uri: cleanUri,
          mimeType: 'application/json',
          text: JSON.stringify(payload, null, 2),
        },
      ],
    };
  }

  if (cleanUri === 'seamind://tasks/overview') {
    const snapshot = await taskApi.snapshot();
    const active = snapshot.tasks.filter((t) => !t.archivedAt);
    const open = active.filter(
      (t) => t.status === 'todo' || t.status === 'doing',
    );
    const payload = {
      planCount: snapshot.plans.length,
      openCount: open.length,
      doneCount: active.filter((t) => t.status === 'done').length,
      openTasks: open.slice(0, 30).map((t) => ({
        id: t.id,
        title: t.title,
        status: t.status,
        priority: t.priority,
        dueDate: t.dueDate,
      })),
    };
    return {
      contents: [
        {
          uri: cleanUri,
          mimeType: 'application/json',
          text: JSON.stringify(payload, null, 2),
        },
      ],
    };
  }

  if (cleanUri === 'seamind://ide/state') {
    const recentProjects = loadRecentIdeProjects();
    const records = loadIdeTestRecords().slice(0, 10);
    const payload = {
      activeOrRecentRoot: recentProjects[0] ?? null,
      recentProjects,
      editorMode: readStoredIdeEditorMode(),
      recentTests: records.map((r) =>
        r.kind === 'code-run'
          ? {
              kind: 'code-run',
              language: r.result.language,
              file: r.result.targetPath ?? r.result.title,
              status: r.result.status,
              duration: formatTestDuration(r.result.totalMs),
            }
          : {
              kind: 'static-check',
              language: r.result.language,
              file: r.result.target,
              status: r.result.passed ? 'passed' : 'failed',
              duration: formatTestDuration(r.result.durationMs),
            },
      ),
    };
    return {
      contents: [
        {
          uri: cleanUri,
          mimeType: 'application/json',
          text: JSON.stringify(payload, null, 2),
        },
      ],
    };
  }

  if (cleanUri === 'seamind://engineering/current') {
    const live = await readStudioDraftsLive();
    const issues = analyzePlanArchitecture(live.plan);
    const payload = {
      root: live.root || '@scratch',
      mounted: live.mounted,
      planId: live.plan.id,
      name: live.plan.name,
      goal: live.plan.goal,
      constraints: live.plan.constraints,
      profile: live.plan.profile ?? null,
      decisions: live.plan.decisions,
      skipped: live.plan.skipped ?? [],
      nodeCount: live.plan.nodes.length,
      edgeCount: live.plan.edges.length,
      groupCount: (live.plan.groups ?? []).length,
      nodes: live.plan.nodes,
      edges: live.plan.edges,
      groups: live.plan.groups ?? [],
      healthIssues: issues,
    };
    return {
      contents: [
        {
          uri: cleanUri,
          mimeType: 'application/json',
          text: JSON.stringify(payload, null, 2),
        },
      ],
    };
  }

  if (cleanUri === 'seamind://cs408/catalog') {
    return {
      contents: [
        {
          uri: cleanUri,
          mimeType: 'application/json',
          text: JSON.stringify(buildCs408CatalogSnapshot(), null, 2),
        },
      ],
    };
  }

  throw new Error(`未知的 Seamind MCP 资源 URI：${cleanUri}`);
}
