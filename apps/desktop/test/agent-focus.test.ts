import { describe, expect, it, vi } from 'vitest';
import { agentApi } from '../src/agent/agent-api';
import { withCliScope, assertBridgeAccess } from '../src/agent/cli-scope';
import {
  readSeamindMcpResource,
  resourceReadTool,
} from '../src/agent/mcp-resources';
import { createPageAgentCapabilities } from '../src/agent/page-capabilities';
import { agentProfiles } from '../src/agent/profiles';
import { runAgentSession } from '../src/agent/session';
import {
  agentToolDefinitionsNamed,
  executeAgentTool,
} from '../src/agent/tools/registry';
import { createFallbackTerminalCapabilities } from '../src/agent/tools/terminal-bridge';
import {
  buildWorkspaceContextPrompt,
  formatWorkspaceFocusBadge,
  resolveWorkspaceToolNames,
  selectTerminalAgentToolNames,
} from '../src/agent/tools/workspace-routing';
import {
  assertWorkspaceFocus,
  resolveAgentFocus,
  workspaceFocusKey,
} from '../src/agent/workspace-focus';
import { getCatQuickActionsForWorkspace } from '../src/pet/cat-quick-actions';
import { useWorkspaceStore } from '../src/stores/use-workspace-store';
import type { AgentWorkspaceContextSnapshot } from '../src/terminal/terminal-types';
import {
  registerShellRuntimeProvider,
  shellProposalMatches,
  registerLabRuntimeProvider,
  readCrossWorkspaceLastError,
  readCrossWorkspacePaneText,
} from '../src/terminal/workspace-cross-bus';

const stateTool = 'seamind_get_workspace_state';
function context(
  overrides: Partial<AgentWorkspaceContextSnapshot> = {},
): AgentWorkspaceContextSnapshot {
  return {
    ...resolveAgentFocus({
      primary: 'agent',
      secondary: 'terminal',
      focusedSlot: 'primary',
    }),
    targetSubView: 'shell',
    activePage: { label: '终端', paneIndex: 2, id: 'terminal-2' },
    ...overrides,
  };
}
const pdf = context({
  ...resolveAgentFocus({
    primary: 'agent',
    secondary: 'reader',
    focusedSlot: 'primary',
  }),
  targetSubView: 'pdf',
  activePage: null,
  activeBook: { title: '导论', relativePath: '数学/导论.pdf', kind: 'pdf' },
});

describe('Agent focus in a split window', () => {
  it('keeps the business side when typing on either side in Agent', () => {
    expect(
      resolveAgentFocus({
        primary: 'agent',
        secondary: 'feed',
        focusedSlot: 'primary',
      }),
    ).toMatchObject({
      targetWorkspace: 'feed',
      targetPosition: 'right',
      visibleWorkspaces: ['feed'],
    });
    expect(
      resolveAgentFocus({
        primary: 'reader',
        secondary: 'agent',
        focusedSlot: 'secondary',
      }),
    ).toMatchObject({ targetWorkspace: 'reader', targetPosition: 'left' });
    expect(
      resolveAgentFocus({
        primary: 'agent',
        secondary: null,
        focusedSlot: 'primary',
      }).targetWorkspace,
    ).toBeNull();
  });

  it('follows the active business pane and ignores detached workspaces', () => {
    const layout = {
      primary: 'tasks',
      secondary: 'reader',
      focusedSlot: 'secondary',
    } as const;
    expect(resolveAgentFocus(layout).targetWorkspace).toBe('reader');
    expect(
      resolveAgentFocus({ ...layout, isVisible: (ws) => ws !== 'reader' }),
    ).toMatchObject({ targetWorkspace: 'tasks', visibleWorkspaces: ['tasks'] });
    expect(
      resolveAgentFocus({ ...layout, focusedSlot: 'primary' }).targetWorkspace,
    ).toBe('tasks');
  });

  it('opens Agent next to the right-hand page without replacing it', () => {
    const original = useWorkspaceStore.getState();
    try {
      useWorkspaceStore.setState({
        activeWorkspace: 'knowledge',
        secondaryWorkspace: 'editor',
        universalSplitOpen: true,
        focusedSplitSlot: 'secondary',
      });
      original.openInSecondaryPane('agent');
      expect(useWorkspaceStore.getState()).toMatchObject({
        activeWorkspace: 'agent',
        secondaryWorkspace: 'editor',
        universalSplitOpen: true,
      });
    } finally {
      useWorkspaceStore.setState(original, true);
    }
  });

  it('tracks notes and maps inside the reader, and clears stale dock focus', () => {
    const reader = {
      primary: 'reader',
      secondary: null,
      focusedSlot: 'primary',
    } as const;
    for (const page of ['knowledge', 'mindmap'] as const) {
      expect(
        resolveAgentFocus({
          ...reader,
          readerCompanions: [page],
          readerFocus: page,
        }),
      ).toMatchObject({
        targetWorkspace: page,
        targetPosition: 'right',
        visibleWorkspaces: ['reader', page],
      });
      expect(
        resolveAgentFocus({ ...reader, readerFocus: page }).targetWorkspace,
      ).toBe('reader');
    }
  });

  it('shares a page identity across prompt, badge, quick actions and tools', () => {
    expect(formatWorkspaceFocusBadge(pdf).shortLabel).toContain('右侧 · PDF');
    expect(buildWorkspaceContextPrompt(pdf)).toContain('数学/导论.pdf');
    expect(
      getCatQuickActionsForWorkspace(pdf).contextChips.map((c) => c.token),
    ).not.toContain('#chapter');
    const tools = selectTerminalAgentToolNames(null, '这本书', {
      workspaceContext: pdf,
      mentions: [{ tag: '#chapter' }],
    });
    expect(tools).toContain(stateTool);
    expect(tools).not.toContain('epub_get_current_chapter');
    expect(
      getCatQuickActionsForWorkspace(context()).contextChips.map(
        (c) => c.token,
      ),
    ).toContain('#pane:2');
  });

  it('limits automatic tools to the selected subview, and only widens scope on request', () => {
    const workspaceContext = context({
      ...resolveAgentFocus({
        primary: 'knowledge',
        secondary: 'lab',
        focusedSlot: 'primary',
      }),
      activePage: null,
      targetSubView: 'overview',
      visibleSubViews: { knowledge: 'overview', lab: 'er' },
    });
    const names = selectTerminalAgentToolNames(null, '梳理这里', {
      workspaceContext,
    });
    expect(names).not.toContain('knowledge_propose_document_edit');
    expect(names).not.toContain('datalab_query_sql');
    const explicit = selectTerminalAgentToolNames(null, '对照右侧', {
      workspaceContext,
    });
    expect(explicit).toContain('datalab_er_get_diagram');
    expect(explicit).not.toContain('datalab_update_cell');
    const tagged = selectTerminalAgentToolNames(null, '#pane', {
      workspaceContext,
      mentions: [{ tag: '#pane' }],
    });
    expect(tagged).toContain('terminal_read_pane');
    expect(tagged).not.toContain('terminal_send_command');
    expect(resolveWorkspaceToolNames('editor', 'code')).not.toContain(
      'codelab_get_logic_graph',
    );
    expect(resolveWorkspaceToolNames('editor', 'data')).toContain(
      'datalab_inspect_file',
    );
    expect(resolveWorkspaceToolNames('browser')).toEqual([stateTool]);
    expect(resolveWorkspaceToolNames('whiteboard')).toEqual([stateTool]);
  });

  it('does not redirect pane or error reads to another mounted runtime', async () => {
    const shell = registerShellRuntimeProvider({
      readPaneText: () => null,
      readLastError: () => '',
      sendToShell: vi.fn(),
    });
    const lab = registerLabRuntimeProvider({
      readPaneText: () => ({ title: 'lab', text: 'lab', cwd: '' }),
      readLastError: () => 'lab',
      pushToCodeLab: vi.fn(),
    });
    try {
      expect(readCrossWorkspacePaneText(1, 40, 'terminal')).toBeNull();
      expect(readCrossWorkspaceLastError('terminal')).toBe('');
      expect(readCrossWorkspaceLastError('lab')).toBe('lab');
      expect(readCrossWorkspacePaneText(1, 40, 'reader')).toBeNull();
    } finally {
      shell();
      lab();
    }
    const readTerminalPane = vi.fn(async () => ({ text: 'example' }));
    const caps = {
      ...createFallbackTerminalCapabilities(),
      getWorkspaceState: () => ({ ...context() }),
      readTerminalPane,
    };
    await executeAgentTool('terminal_read_pane', '{}', caps);
    expect(readTerminalPane).toHaveBeenCalledWith({
      paneIndex: 2,
      maxLines: 80,
    });
    await expect(
      executeAgentTool('terminal_read_pane', '{"paneIndex":0}', caps),
    ).rejects.toThrow('编号');
    expect(readTerminalPane).toHaveBeenCalledTimes(1);
  });

  it('distinguishes same-title documents, but keeps the same turn through edits', () => {
    const doc = {
      title: '导论',
      relativePath: 'A/导论.md',
      category: 'A',
      lineCount: 1,
      charCount: 2,
      openTabs: [],
    };
    const state = {
      ...context(),
      targetWorkspace: 'knowledge',
      targetSubView: 'doc',
      activePage: null,
      activeKnowledgeDoc: doc,
    };
    const key = workspaceFocusKey(state);
    expect(() =>
      assertWorkspaceFocus(key, {
        ...state,
        activeKnowledgeDoc: { ...doc, charCount: 30 },
      }),
    ).not.toThrow();
    expect(() =>
      assertWorkspaceFocus(key, {
        ...state,
        activeKnowledgeDoc: { ...doc, relativePath: 'B/导论.md' },
      }),
    ).toThrow('已切换');
    expect(() =>
      assertWorkspaceFocus(workspaceFocusKey(pdf), {
        ...pdf,
        activeBook: { ...pdf.activeBook, relativePath: '物理/导论.pdf' },
      }),
    ).toThrow('已切换');
  });

  it('serves identical scoped state over MCP and direct tools without fetching unrelated data', async () => {
    const getLibrarySnapshot = vi.fn(() => null);
    const caps = {
      ...createFallbackTerminalCapabilities(),
      getWorkspaceState: () => ({ ...pdf }),
      getLibrarySnapshot,
    };
    const resource = await readSeamindMcpResource(
      'seamind://workspace/state',
      caps,
    );
    const tool = await executeAgentTool(stateTool, '{}', caps);
    expect(JSON.parse(resource.contents[0].text)).toEqual(tool.result);
    expect(tool.result.targetWorkspace).toBe('reader');
    expect(getLibrarySnapshot).not.toHaveBeenCalled();
  });

  it('isolates overlapping CLI runs, checks the current selection and revokes access on completion', async () => {
    const defaults = new Set([stateTool]);
    const current = { ...context() };
    const terminal = 'terminal_read_pane';
    await withCliScope(
      'first',
      [terminal, 'terminal_send_command', 'cli_delegate'],
      current,
      async (first) => {
        expect(first.map((t) => t.name)).toEqual([terminal]);
        await withCliScope('second', [stateTool], pdf, async () => {
          expect(() =>
            assertBridgeAccess(terminal, 'first', defaults, current),
          ).not.toThrow();
          expect(() =>
            assertBridgeAccess(terminal, 'second', defaults, current),
          ).toThrow('范围');
          expect(() =>
            assertBridgeAccess(
              resourceReadTool('seamind://workspace/state'),
              'first',
              defaults,
              current,
            ),
          ).toThrow('范围');
          expect(() =>
            assertBridgeAccess(terminal, 'first', defaults, { ...pdf }),
          ).toThrow('已切换');
        });
        expect(() =>
          assertBridgeAccess(stateTool, 'second', defaults, { ...pdf }),
        ).toThrow('结束');
      },
    );
    expect(() =>
      assertBridgeAccess(terminal, 'first', defaults, current),
    ).toThrow('结束');
    expect(() => assertBridgeAccess(terminal, null, defaults, current)).toThrow(
      '范围',
    );
  });

  it.each([false, true])(
    'rejects an unauthorized tool before it reads a pane (changed page: %s)',
    async (changed) => {
      const complete = vi
        .spyOn(agentApi, 'complete')
        .mockResolvedValueOnce({
          role: 'assistant',
          content: null,
          tool_calls: [
            {
              id: 'bad',
              type: 'function',
              function: { name: 'terminal_read_pane', arguments: '{}' },
            },
          ],
        })
        .mockResolvedValueOnce({ role: 'assistant', content: 'done' });
      const readTerminalPane = vi.fn(async () => ({ text: 'never' }));
      try {
        const result = await runAgentSession({
          profile: agentProfiles['terminal-agent'],
          prompt: '当前页面',
          provider: { model: 'test', baseUrl: 'http://localhost' },
          focusContext: context(),
          customTools: agentToolDefinitionsNamed([
            changed ? 'terminal_read_pane' : stateTool,
          ]),
          capabilities: {
            ...createFallbackTerminalCapabilities(),
            getWorkspaceState: () => ({ ...(changed ? pdf : context()) }),
            readTerminalPane,
          },
        });
        expect(
          result.history.find((m) => m.role === 'tool')?.content,
        ).toContain(changed ? '已切换' : '授权范围');
        expect(readTerminalPane).not.toHaveBeenCalled();
      } finally {
        complete.mockRestore();
      }
    },
  );
});

describe('live page capabilities', () => {
  it('does not let a standalone request follow a new workspace', () => {
    const key = workspaceFocusKey({ targetWorkspace: null });
    expect(() => assertWorkspaceFocus(key, { ...pdf })).toThrow(/切换/);
    expect(() =>
      assertWorkspaceFocus(key, { targetWorkspace: null }),
    ).not.toThrow();
  });

  it('reads unsaved text in chunks only for the focused editor buffer', async () => {
    const file = {
      id: 'p1/src/a.ts',
      relativePath: 'src/a.ts',
      language: 'ts',
      cursorLine: 3,
      dirty: true,
      content: 'abcdef',
    };
    const readCurrentEditorFile = vi.fn(() => file);
    const getWorkspaceState = () => ({
      targetWorkspace: 'editor',
      targetSubView: 'code',
      activePage: { label: '编辑器', id: 'p1/src/a.ts' },
    });
    const caps = {
      ...createFallbackTerminalCapabilities(),
      getWorkspaceState,
      readCurrentEditorFile,
    };
    const read = (input: string) =>
      executeAgentTool('ide_read_current_file', input, caps);
    const result = await read('{"offset":1,"limit":2}');
    expect(result.result).toMatchObject({
      content: 'bc',
      nextOffset: 3,
      dirty: true,
    });
    await expect(read('{"path":"a.ts"}')).rejects.toThrow();
    await expect(read('{"offset":-1}')).rejects.toThrow();
    await expect(
      executeAgentTool('ide_read_current_file', '{}', {
        ...caps,
        getWorkspaceState: () => ({ ...pdf }),
      }),
    ).rejects.toThrow(/聚焦/);
    expect(readCurrentEditorFile).toHaveBeenCalledTimes(1);
    file.id = 'p2/src/a.ts';
    await expect(read('{}')).rejects.toThrow(/切换/);
  });

  it('binds a command proposal to the original shell tab even if the pane is reused', async () => {
    let id = 'a';
    const dispose = registerShellRuntimeProvider({
      getPaneId: () => id,
      readPaneText: () => null,
      readLastError: () => '',
      sendToShell: vi.fn(),
    });
    try {
      const caps = createPageAgentCapabilities(
        { workspaceContext: context() },
        [],
      );
      const { terminalCommandProposal } = await executeAgentTool(
        'terminal_send_command',
        '{"command":"pwd"}',
        caps,
      );
      expect(terminalCommandProposal?.paneIndex).toBe(2);
      expect(shellProposalMatches(terminalCommandProposal!)).toBe(true);
      id = 'b';
      expect(shellProposalMatches(terminalCommandProposal!)).toBe(false);
    } finally {
      dispose();
    }
  });
});
