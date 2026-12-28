import type { AgentWorkspaceContextSnapshot } from '../terminal/terminal-types';
import { assertWorkspaceFocus, workspaceFocusKey } from './workspace-focus';
import { catalogEntriesNamed, mcpToolSpecs } from './tools/registry';

const runs = new Map<
  string,
  { names: ReadonlySet<string>; focus: string | null }
>();

export function bridgeToolNames(names: readonly string[]) {
  // Native development evidence is local-model only. A child CLI must not
  // delegate again. Shell writes need the in-app confirmation UI.
  return names.filter(
    (name) =>
      !name.startsWith('development_') &&
      name !== 'cli_delegate' &&
      name !== 'terminal_send_command',
  );
}

export async function withCliScope<T>(
  runId: string,
  names: readonly string[],
  context: AgentWorkspaceContextSnapshot | null | undefined,
  launch: (tools: ReturnType<typeof mcpToolSpecs>) => Promise<T>,
) {
  if (runs.has(runId)) throw new Error('CLI 会话标识重复。');
  const allowed = bridgeToolNames(names);
  const scope = { names: new Set(allowed), focus: workspaceFocusKey(context) };
  runs.set(runId, scope);
  try {
    return await launch(mcpToolSpecs(catalogEntriesNamed(allowed)));
  } finally {
    runs.delete(runId);
  }
}

export function assertBridgeAccess(
  name: string,
  runId: string | null | undefined,
  defaults: ReadonlySet<string>,
  current?: Record<string, unknown>,
) {
  const scope = runId != null ? runs.get(runId) : undefined;
  if (runId != null && !scope) throw new Error('CLI 会话已结束。');
  if (!(scope?.names ?? defaults).has(name))
    throw new Error('此工具不在当前页面的工具范围内。');
  if (scope) assertWorkspaceFocus(scope.focus, current);
}
