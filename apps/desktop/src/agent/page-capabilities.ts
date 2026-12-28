import { terminalApi } from '../terminal/terminal-api';
import type { TerminalWorkspaceBridge } from '../terminal/terminal-types';
import {
  readCrossWorkspacePaneText,
  shellPaneId,
  type PaneTextSnapshot,
} from '../terminal/workspace-cross-bus';
import { withCliScope } from './cli-scope';
import type { AgentCapabilities } from './tool-api';
import { createFallbackTerminalCapabilities } from './tools/terminal-bridge';
import type { AgentToolDefinition } from './types';

export const readShellPane: NonNullable<
  AgentCapabilities['readTerminalPane']
> = async ({ paneIndex = 1, maxLines = 80 } = {}) => {
  const snap = readCrossWorkspacePaneText(paneIndex, maxLines, 'terminal');
  if (!snap) throw new Error('该终端窗格不可用。');
  return { ...snap };
};

// Agent tabs and both pet surfaces must use the same live page and CLI scope.
export function createPageAgentCapabilities(
  bridge: TerminalWorkspaceBridge | undefined,
  tools: readonly AgentToolDefinition[],
  readLocalPane?: (
    paneNumber: number,
    maxLines?: number,
  ) => PaneTextSnapshot | null,
): AgentCapabilities {
  const base =
    bridge?.capabilities ??
    createFallbackTerminalCapabilities(bridge?.activeMindmapTitle);
  return {
    ...base,
    getWorkspaceState:
      base.getWorkspaceState ??
      (bridge?.workspaceContext
        ? () => ({ ...bridge.workspaceContext })
        : undefined),
    readTerminalPane:
      base.readTerminalPane ??
      (readLocalPane
        ? async ({ paneIndex = 1, maxLines = 80 } = {}) => {
            const snap = readLocalPane(paneIndex, maxLines);
            if (!snap) throw new Error('该终端窗格不可用。');
            return { ...snap };
          }
        : readShellPane),
    proposeTerminalCommand: async ({ command, paneIndex }) => {
      const paneId = shellPaneId(paneIndex);
      if (
        !paneId &&
        (paneIndex !== 1 ||
          bridge?.workspaceContext?.targetWorkspace === 'terminal')
      )
        throw new Error('指定的终端窗格不可用。');
      return { queued: true, command, paneIndex, paneId };
    },
    delegateCliAgent: async ({ engine, prompt, attachMcp, model }) => {
      const runId = 'subcli-' + crypto.randomUUID();
      const result = await withCliScope(
        runId,
        tools.map((tool) => tool.function.name),
        bridge?.workspaceContext,
        (mcpTools) =>
          terminalApi.runCliAgent({
            runId,
            engine,
            prompt,
            attachMcp: attachMcp !== false,
            model: model ?? null,
            mcpTools,
          }),
      );
      return {
        engine: result.engine,
        success: result.success,
        exitCode: result.exitCode ?? null,
        durationMs: result.durationMs,
        usedMcp: result.usedMcp,
        reply: result.reply.slice(0, 12000),
        stderr: result.stderr.slice(0, 3000),
      };
    },
  };
}
