import { WebviewWindow } from '@tauri-apps/api/webviewWindow';
import type { ActiveWorkspace, Theme } from './app-storage';
import type { WorkspaceNavEntry } from './workspace-registry';

export type DetachableWorkspaceKey = ActiveWorkspace | 'relations' | 'podcasts';

export interface StandaloneWorkspaceTarget {
  workspace: ActiveWorkspace;
  key: DetachableWorkspaceKey;
  knowledgeGraph: boolean;
  podcastSection?: boolean;
  label: string;
}

export interface DetachedWorkspaceEntry {
  key: DetachableWorkspaceKey;
  workspace: ActiveWorkspace;
  knowledgeGraph: boolean;
  podcastSection?: boolean;
  label: string;
  windowLabel: string;
  detachedAt: number;
}

export interface WorkspaceDetachBusMessage {
  type: 'reattach' | 'focus-main' | 'state-sync';
  key: DetachableWorkspaceKey;
  workspace: ActiveWorkspace;
  knowledgeGraph: boolean;
  podcastSection?: boolean;
  ts: number;
}

const VALID_WORKSPACES: readonly ActiveWorkspace[] = [
  'mindmap',
  'reader',
  'exams',
  'player',
  'knowledge',
  'literature',
  'tasks',
  'feed',
  'browser',
  'whiteboard',
  'editor',
  'lab',
  'math',
  'development',
  'agent',
  'terminal',
];

const WORKSPACE_LABELS: Record<DetachableWorkspaceKey, string> = {
  reader: '电子书',
  literature: '论文',
  feed: '订阅',
  podcasts: '播客',
  player: '播放器',
  browser: '浏览器',
  knowledge: '知识库',
  mindmap: '知识库·导图',
  relations: '关系图谱',
  whiteboard: '白板',
  exams: '试卷',
  tasks: '任务',
  editor: '编辑器',
  lab: 'Jupyter',
  math: 'Math 工坊',
  development: '开发',
  agent: 'Agent',
  terminal: '终端',
};

export const WORKSPACE_DETACH_CHANNEL = 'seamind:workspace-detach-bus:v1';
const WORKSPACE_DETACH_STORAGE_EVENT_KEY = 'seamind:workspace-detach-event:v1';

const activeDetachedWindows = new Map<
  DetachableWorkspaceKey,
  { label: string; win: WebviewWindow }
>();

export function resolveDetachableKey(
  entry: Pick<WorkspaceNavEntry, 'id' | 'knowledgePage' | 'feedSection'>,
): DetachableWorkspaceKey {
  if (entry.id === 'knowledge' && entry.knowledgePage === 'relations') {
    return 'relations';
  }
  if (entry.id === 'feed' && entry.feedSection === 'podcasts') {
    return 'podcasts';
  }
  return entry.id;
}

export function getDetachableWorkspaceLabel(
  key: DetachableWorkspaceKey,
): string {
  return WORKSPACE_LABELS[key] ?? '工作区';
}

export function parseStandaloneWorkspaceFromSearch(
  search?: string,
): StandaloneWorkspaceTarget | null {
  const raw =
    search ?? (typeof window !== 'undefined' ? window.location.search : '');
  if (!raw) return null;
  const params = new URLSearchParams(raw);
  if (params.get('window') !== 'workspace') return null;
  const wsParam = params.get('ws') as ActiveWorkspace | null;
  if (!wsParam || !VALID_WORKSPACES.includes(wsParam)) return null;
  const graph = params.get('graph') === '1';
  const podcast = params.get('podcast') === '1';
  const rawKey = params.get('key') as DetachableWorkspaceKey | null;
  const key: DetachableWorkspaceKey =
    rawKey === 'relations' || (wsParam === 'knowledge' && graph)
      ? 'relations'
      : rawKey === 'podcasts' || (wsParam === 'feed' && podcast)
        ? 'podcasts'
        : VALID_WORKSPACES.includes(rawKey as ActiveWorkspace)
          ? (rawKey as ActiveWorkspace)
          : wsParam;
  const isPodcastSection = podcast || key === 'podcasts';
  return {
    workspace: wsParam,
    key,
    knowledgeGraph: graph,
    ...(isPodcastSection ? { podcastSection: true } : {}),
    label: params.get('label') || getDetachableWorkspaceLabel(key),
  };
}

export function buildStandaloneWorkspaceUrl(options: {
  workspace: ActiveWorkspace;
  key: DetachableWorkspaceKey;
  knowledgeGraph?: boolean;
  podcastSection?: boolean;
  theme?: Theme;
  label?: string;
}): string {
  const base =
    typeof window !== 'undefined'
      ? `${window.location.origin}${window.location.pathname}`
      : '/';
  const params = new URLSearchParams();
  params.set('window', 'workspace');
  params.set('ws', options.workspace);
  params.set('key', options.key);
  if (options.knowledgeGraph) params.set('graph', '1');
  if (options.podcastSection) params.set('podcast', '1');
  if (options.theme) params.set('theme', options.theme);
  if (options.label) params.set('label', options.label);
  return `${base}?${params.toString()}`;
}

export function publishWorkspaceDetachEvent(
  msg: WorkspaceDetachBusMessage,
): void {
  if (typeof window === 'undefined') return;
  try {
    if (typeof BroadcastChannel !== 'undefined') {
      const ch = new BroadcastChannel(WORKSPACE_DETACH_CHANNEL);
      ch.postMessage(msg);
      ch.close();
    }
  } catch {
    // ignore broadcast failures
  }
  try {
    localStorage.setItem(
      WORKSPACE_DETACH_STORAGE_EVENT_KEY,
      JSON.stringify(msg),
    );
  } catch {
    // ignore storage failures
  }
}

export function subscribeWorkspaceDetachEvents(
  listener: (msg: WorkspaceDetachBusMessage) => void,
): () => void {
  if (typeof window === 'undefined') return () => undefined;
  let channel: BroadcastChannel | null = null;
  let lastSeenTs = 0;

  const dispatchOnce = (msg: WorkspaceDetachBusMessage | null | undefined) => {
    if (!msg || !msg.type || !msg.key) return;
    if (msg.ts && msg.ts <= lastSeenTs) return;
    if (msg.ts) lastSeenTs = msg.ts;
    listener(msg);
  };

  try {
    if (typeof BroadcastChannel !== 'undefined') {
      channel = new BroadcastChannel(WORKSPACE_DETACH_CHANNEL);
      channel.onmessage = (event) => {
        dispatchOnce(event.data as WorkspaceDetachBusMessage);
      };
    }
  } catch {
    channel = null;
  }

  const onStorage = (event: StorageEvent) => {
    if (event.key !== WORKSPACE_DETACH_STORAGE_EVENT_KEY || !event.newValue) {
      return;
    }
    try {
      dispatchOnce(JSON.parse(event.newValue) as WorkspaceDetachBusMessage);
    } catch {
      // ignore malformed payload
    }
  };
  window.addEventListener('storage', onStorage);

  return () => {
    channel?.close();
    window.removeEventListener('storage', onStorage);
  };
}

async function findLiveDetachedWindows(
  key: DetachableWorkspaceKey,
): Promise<WebviewWindow[]> {
  const prefix = `terminal-ws-${key}-`;
  const found: WebviewWindow[] = [];
  const seen = new Set<string>();
  const cached = activeDetachedWindows.get(key);
  if (cached) {
    found.push(cached.win);
    seen.add(cached.label);
  }
  try {
    const all = await WebviewWindow.getAll();
    for (const win of all) {
      if (win.label.startsWith(prefix) && !seen.has(win.label)) {
        found.push(win);
        seen.add(win.label);
      }
    }
  } catch {
    // ignore outside Tauri runtime
  }
  return found;
}

export async function focusDetachedWorkspaceWindow(
  key: DetachableWorkspaceKey,
): Promise<boolean> {
  const candidates = await findLiveDetachedWindows(key);
  for (const win of candidates) {
    try {
      await win.unminimize().catch(() => undefined);
      await win.setFocus();
      activeDetachedWindows.set(key, { label: win.label, win });
      return true;
    } catch {
      // try next candidate
    }
  }
  activeDetachedWindows.delete(key);
  return false;
}

export async function closeDetachedWorkspaceWindow(
  key: DetachableWorkspaceKey,
): Promise<boolean> {
  const candidates = await findLiveDetachedWindows(key);
  activeDetachedWindows.delete(key);
  if (candidates.length === 0) return false;
  let closedAny = false;
  for (const win of candidates) {
    try {
      await win.destroy();
      closedAny = true;
    } catch {
      try {
        await win.close();
        closedAny = true;
      } catch {
        // ignore if already destroyed
      }
    }
  }
  return closedAny;
}

export async function openStandaloneWorkspaceWindow(options: {
  workspace: ActiveWorkspace;
  key: DetachableWorkspaceKey;
  knowledgeGraph?: boolean;
  podcastSection?: boolean;
  label?: string;
  theme?: Theme;
  screenX?: number;
  screenY?: number;
  useDropPosition?: boolean;
  onDestroyed?: (key: DetachableWorkspaceKey) => void;
}): Promise<{ ok: boolean; windowLabel?: string; error?: string }> {
  const existingFocused = await focusDetachedWorkspaceWindow(options.key);
  if (existingFocused) {
    const cached = activeDetachedWindows.get(options.key);
    return { ok: true, windowLabel: cached?.label };
  }
  activeDetachedWindows.delete(options.key);

  // Note: Prefix with `terminal-` so existing `capabilities/default.json` ("terminal-*")
  // grants create/focus/close/ipc permissions immediately without requiring a Rust rebuild.
  const windowLabel = `terminal-ws-${options.key}-${Date.now().toString(36)}`;
  const titleLabel = options.label ?? getDetachableWorkspaceLabel(options.key);
  const url = buildStandaloneWorkspaceUrl({
    workspace: options.workspace,
    key: options.key,
    knowledgeGraph: options.knowledgeGraph,
    podcastSection: options.podcastSection,
    theme: options.theme,
    label: titleLabel,
  });

  const width = 1180;
  const height = 760;
  const hasDropPos =
    Boolean(options.useDropPosition) &&
    typeof options.screenX === 'number' &&
    typeof options.screenY === 'number' &&
    Number.isFinite(options.screenX) &&
    Number.isFinite(options.screenY);

  try {
    const win = new WebviewWindow(windowLabel, {
      url,
      title: `${titleLabel} · Seamind`,
      width,
      height,
      minWidth: 640,
      minHeight: 420,
      ...(hasDropPos
        ? {
            x: Math.max(0, Math.round(options.screenX! - 220)),
            y: Math.max(0, Math.round(options.screenY! - 36)),
          }
        : { center: true }),
    });

    activeDetachedWindows.set(options.key, { label: windowLabel, win });
    void win.once('tauri://destroyed', () => {
      const current = activeDetachedWindows.get(options.key);
      if (current?.label === windowLabel) {
        activeDetachedWindows.delete(options.key);
      }
      options.onDestroyed?.(options.key);
    });

    return await new Promise<{
      ok: boolean;
      windowLabel?: string;
      error?: string;
    }>((resolve) => {
      let settled = false;
      const done = (res: {
        ok: boolean;
        windowLabel?: string;
        error?: string;
      }) => {
        if (settled) return;
        settled = true;
        resolve(res);
      };
      void win.once('tauri://created', () => done({ ok: true, windowLabel }));
      void win.once('tauri://error', (event) => {
        activeDetachedWindows.delete(options.key);
        done({
          ok: false,
          error:
            typeof event.payload === 'string'
              ? event.payload
              : '创建独立工作区窗口失败。',
        });
      });
    });
  } catch (err) {
    activeDetachedWindows.delete(options.key);
    return {
      ok: false,
      error: err instanceof Error ? err.message : '无法启动独立工作区窗口。',
    };
  }
}
