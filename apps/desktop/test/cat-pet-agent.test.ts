import { describe, expect, it } from 'vitest';
import { agentToolCatalog } from '../src/agent/capabilities';
import { agentToolDefinitionsFor } from '../src/agent/tools/registry';
import {
  createInitialCatPhysicsState,
  setCatAgentStatus,
  stepCatPhysics,
} from '../src/pet/cat-physics';
import type { ColliderScene } from '../src/pet/cat-pet-types';
import {
  getCatQuickActionsForWorkspace,
  selectCatAgentToolDefinitions,
} from '../src/pet/cat-quick-actions';
import type { AgentWorkspaceContextSnapshot } from '../src/terminal/terminal-types';

function makeContext(
  overrides?: Partial<AgentWorkspaceContextSnapshot>,
): AgentWorkspaceContextSnapshot {
  return {
    primaryWorkspace: 'knowledge',
    secondaryWorkspace: null,
    splitActive: false,
    visibleWorkspaces: ['knowledge'],
    targetWorkspace: 'knowledge',
    targetPosition: 'main',
    targetSubView: 'doc',
    activeKnowledgeDoc: {
      title: 'MIT Series Ep 2 How Big Banks Measure Risk',
      relativePath: '视频笔记/MIT Series Ep 2.md',
      category: '视频笔记',
      charCount: 98027,
      lineCount: 631,
      openTabs: [
        {
          title: 'MIT Series Ep 2 How Big Banks Measure Risk',
          relativePath: '视频笔记/MIT Series Ep 2.md',
          active: true,
        },
      ],
    },
    activeMindmap: null,
    activeLab: null,
    activeBook: null,
    ...overrides,
  };
}

describe('cat pet Agent capability integration', () => {
  it('provides page-tailored quick actions and context chips across workspaces', () => {
    const kbDoc = getCatQuickActionsForWorkspace(makeContext());
    expect(kbDoc.actions.map((a) => a.id)).toContain('kb-translate');
    expect(kbDoc.contextChips.map((c) => c.token)).toContain('#doc');
    expect(kbDoc.placeholder).toContain('MIT Series Ep 2');

    const erLab = getCatQuickActionsForWorkspace(
      makeContext({
        primaryWorkspace: 'lab',
        visibleWorkspaces: ['lab'],
        targetWorkspace: 'lab',
        targetSubView: 'er',
        activeLab: { mode: 'er', title: 'ER · us_market' },
      }),
    );
    expect(erLab.actions.map((a) => a.id)).toEqual([
      'er-audit',
      'er-annotate',
      'er-sql',
    ]);
    expect(erLab.contextChips.map((c) => c.token)).toContain('#data');

    const nbLab = getCatQuickActionsForWorkspace(
      makeContext({
        primaryWorkspace: 'lab',
        visibleWorkspaces: ['lab'],
        targetWorkspace: 'lab',
        targetSubView: 'notebook',
        activeLab: { mode: 'notebook', title: '因子分析.ipynb' },
      }),
    );
    expect(nbLab.actions.map((a) => a.id)).toContain('lab-explain');

    const reader = getCatQuickActionsForWorkspace(
      makeContext({
        primaryWorkspace: 'reader',
        visibleWorkspaces: ['reader'],
        targetWorkspace: 'reader',
        targetSubView: 'epub',
        activeBook: { title: 'CSAPP', kind: 'epub', chapterLabel: '第3章' },
      }),
    );
    expect(reader.actions.map((a) => a.id)).toContain('book-chapter');
    expect(reader.contextChips.map((c) => c.token)).toContain('#chapter');
  });

  it('scopes Cat Agent tool definitions to the visible primary page in focused mode and unlocks all in all mode', () => {
    const kbCtx = makeContext();
    const kbFocused = selectCatAgentToolDefinitions(null, '帮我总结这篇文档', {
      workspaceContext: kbCtx,
      scopeMode: 'focused',
    });
    expect(kbFocused.map((t) => t.function.name)).toEqual([
      'knowledge_get_current_document',
      'knowledge_get_document_outline',
      'knowledge_propose_section_patch',
      'knowledge_propose_document_edit',
      'knowledge_propose_create_document',
      'library_list_categories',
      'library_list_documents',
      'library_search',
      'library_read_document',
      'logic_chain_list',
      'logic_chain_get',
      'logic_chain_propose_update',
      'seamind_get_workspace_state',
    ]);

    const erFocused = selectCatAgentToolDefinitions(null, '检查外键', {
      workspaceContext: makeContext({
        primaryWorkspace: 'lab',
        visibleWorkspaces: ['lab'],
        targetWorkspace: 'lab',
        targetSubView: 'er',
      }),
      scopeMode: 'focused',
    });
    expect(erFocused.slice(0, 2).map((t) => t.function.name)).toEqual([
      'datalab_er_get_diagram',
      'datalab_er_annotate',
    ]);

    const allMode = selectCatAgentToolDefinitions(null, '跨模块分析', {
      workspaceContext: kbCtx,
      scopeMode: 'all',
    });
    const studyTools = new Set(
      agentToolDefinitionsFor('document-study').map(
        (tool) => tool.function.name,
      ),
    );
    expect(new Set(allMode.map((tool) => tool.function.name))).toEqual(
      new Set(
        agentToolCatalog
          .map((tool) => tool.name)
          .filter((name) => !studyTools.has(name)),
      ),
    );
  });

  it('synchronizes cat physical state with working, approval, and background completion events', () => {
    const scene: ColliderScene = {
      width: 1200,
      height: 800,
      topInset: 40,
      walls: [],
      ledges: [
        {
          id: 'viewport-floor',
          left: 0,
          right: 1200,
          y: 797,
          label: '窗口底边',
          kind: 'floor',
        },
      ],
    };
    const state = createInitialCatPhysicsState(scene, 0.5, () => 0.5);
    state.behavior = 'walk';
    state.vx = 100;

    // Entering working state halts walking and holds poised
    setCatAgentStatus(state, 'working', { whisper: '正在读取文档…' });
    expect(state.behavior).toBe('working');
    expect(state.vx).toBe(0);
    const xBefore = state.x;
    stepCatPhysics(state, scene, 0.04, {
      mood: 'playful',
      allowWallJump: true,
      bubbleOpen: false,
    });
    expect(state.behavior).toBe('working');
    expect(state.x).toBe(xBefore);

    // Pausing for approval switches to alert with badge whisper
    setCatAgentStatus(state, 'approval', { bubbleOpen: false });
    expect(state.behavior).toBe('alert');
    expect(state.whisper).toContain('确认');

    // Completing while bubble is closed keeps alert; completing while open celebrates briefly
    setCatAgentStatus(state, 'done', { bubbleOpen: false });
    expect(state.behavior).toBe('alert');
    setCatAgentStatus(state, 'done', { bubbleOpen: true });
    expect(state.behavior).toBe('petted');

    // Idle relaxes back to sit
    setCatAgentStatus(state, 'alert' === state.behavior ? 'idle' : 'idle');
    state.behavior = 'alert';
    setCatAgentStatus(state, 'idle');
    expect(state.behavior).toBe('sit');
  });
});
