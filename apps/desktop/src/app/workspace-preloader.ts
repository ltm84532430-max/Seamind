import { memo, type ComponentType } from 'react';
import type { ActiveWorkspace } from './app-storage';
import type { WorkspaceNavIconId } from './workspace-registry';

export type WorkspaceChunkId =
  | 'reader'
  | 'epub'
  | 'pdf'
  | 'exams'
  | 'knowledge'
  | 'player'
  | 'tasks'
  | 'literature'
  | 'feed'
  | 'browser'
  | 'development'
  | 'whiteboard'
  | 'math'
  | 'editor'
  | 'lab'
  | 'agent'
  | 'terminal';

export type WorkspaceSkeletonKind = 'shelf' | 'split-ide' | 'canvas';

export interface WorkspaceLoadingDescriptor {
  id: WorkspaceChunkId;
  title: string;
  icon: WorkspaceNavIconId;
  skeleton: WorkspaceSkeletonKind;
  stages: readonly [string, string, string];
}

export const WORKSPACE_LOADING_DESCRIPTORS: Record<
  WorkspaceChunkId,
  WorkspaceLoadingDescriptor
> = {
  reader: {
    id: 'reader',
    title: '电子书',
    icon: 'reader',
    skeleton: 'shelf',
    stages: ['载入书架与书目索引', '初始化阅读渲染引擎', '整理最近阅读进度'],
  },
  epub: {
    id: 'epub',
    title: 'EPUB 阅读器',
    icon: 'reader',
    skeleton: 'canvas',
    stages: ['载入 EPUB 排版引擎', '解析章节目录与批注', '即将展开正文页面'],
  },
  pdf: {
    id: 'pdf',
    title: 'PDF 阅读器',
    icon: 'literature',
    skeleton: 'canvas',
    stages: ['载入 PDF 渲染内核', '建立页面纹理与大纲', '即将展开文档视图'],
  },
  exams: {
    id: 'exams',
    title: '试卷与复习',
    icon: 'exams',
    skeleton: 'split-ide',
    stages: ['载入题库与复习调度器', '同步错题与遗忘曲线', '即将进入试卷中心'],
  },
  knowledge: {
    id: 'knowledge',
    title: '知识库',
    icon: 'knowledge',
    skeleton: 'split-ide',
    stages: [
      '载入双链编辑器与目录树',
      '建立笔记反向引用索引',
      '即将进入知识库',
    ],
  },
  literature: {
    id: 'literature',
    title: '论文工作台',
    icon: 'literature',
    skeleton: 'shelf',
    stages: ['载入文献管理模块', '挂载批注与公式解析', '即将进入论文工作区'],
  },
  feed: {
    id: 'feed',
    title: '订阅与播客',
    icon: 'feed',
    skeleton: 'shelf',
    stages: ['载入订阅阅读器模块', '同步频道与最新文章', '即将呈现信息流'],
  },
  player: {
    id: 'player',
    title: '视频播放器',
    icon: 'player',
    skeleton: 'canvas',
    stages: ['载入媒体播放与字幕引擎', '恢复学习路径与时间轴', '即将就绪'],
  },
  browser: {
    id: 'browser',
    title: '研究浏览器',
    icon: 'browser',
    skeleton: 'canvas',
    stages: ['载入内置浏览组件', '准备剪藏与笔记桥接', '即将进入浏览视图'],
  },
  whiteboard: {
    id: 'whiteboard',
    title: '无限白板',
    icon: 'whiteboard',
    skeleton: 'canvas',
    stages: ['载入矢量画布引擎', '初始化节点连线与图层', '即将呈现白板空间'],
  },
  tasks: {
    id: 'tasks',
    title: '任务工作台',
    icon: 'tasks',
    skeleton: 'split-ide',
    stages: ['载入任务与习惯视图', '汇总待办与关联资源', '即将进入工作台'],
  },
  editor: {
    id: 'editor',
    title: '代码编辑器',
    icon: 'lab',
    skeleton: 'split-ide',
    stages: [
      '载入 CodeMirror 与语法树',
      '挂载工程文件与运行器',
      '即将进入编码界面',
    ],
  },
  lab: {
    id: 'lab',
    title: 'Jupyter 实验本',
    icon: 'jupyter',
    skeleton: 'split-ide',
    stages: [
      '载入 Notebook 单元格引擎',
      '连接内核与数据画布',
      '即将呈现实验本',
    ],
  },
  math: {
    id: 'math',
    title: 'Math 工坊',
    icon: 'math',
    skeleton: 'canvas',
    stages: [
      '载入函数绘图与符号引擎',
      '初始化交互实验画布',
      '即将进入 Math 工坊',
    ],
  },
  development: {
    id: 'development',
    title: '开发工作区',
    icon: 'development',
    skeleton: 'split-ide',
    stages: ['载入研发分析组件', '同步本地仓库与运行指标', '即将呈现开发面板'],
  },
  agent: {
    id: 'agent',
    title: 'Seamind Agent',
    icon: 'agent',
    skeleton: 'split-ide',
    stages: ['载入智能协同引擎', '准备上下文与工具通道', '即将就绪'],
  },
  terminal: {
    id: 'terminal',
    title: '系统终端',
    icon: 'terminal',
    skeleton: 'split-ide',
    stages: ['载入终端仿真引擎', '准备本地 Shell 会话桥接', '即将打开终端'],
  },
};

export interface WorkspaceGlobalProgressSnapshot {
  /** Number of currently visible loading stages */
  activeSuspenses: number;
  /** Latest active chunk label */
  activeLabel: string;
  /** Timestamp when current loading burst started */
  startedAt: number;
  /** Monotonic burst counter so topbar restarts cleanly on consecutive loads */
  burstId: number;
}

type ProgressListener = () => void;

// Direct resolved-component registry: bypasses React 19 Suspense RetryLane
// starvation (RetryLane has computeExpirationTime === -1 and gets preempted
// indefinitely by background DefaultLane updates such as pet animations or
// progress timers).
const loadedComponents = new Map<WorkspaceChunkId, ComponentType<any>>();
const chunkStatus = new Map<WorkspaceChunkId, 'idle' | 'loading' | 'loaded'>();
const chunkPromises = new Map<WorkspaceChunkId, Promise<ComponentType<any>>>();
const hoverTimers = new Map<WorkspaceChunkId, number>();
let activeBackgroundWarmup: WorkspaceChunkId | null = null;
let idleWarmupStarted = false;

const activeFallbackTokens = new Map<string, string>();
let progressSnapshot: WorkspaceGlobalProgressSnapshot = {
  activeSuspenses: 0,
  activeLabel: '',
  startedAt: 0,
  burstId: 0,
};
const listeners = new Set<ProgressListener>();

function emitProgressChange() {
  for (const listener of listeners) {
    listener();
  }
}

export function subscribeWorkspaceProgress(
  listener: ProgressListener,
): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getWorkspaceProgressSnapshot(): WorkspaceGlobalProgressSnapshot {
  return progressSnapshot;
}

/**
 * Registers a mounted workspace loading stage so the global 2px top progress
 * bar mirrors the lifecycle and performs a crisp 100% completion sweep on mount.
 */
export function registerWorkspaceSuspenseFallback(
  token: string,
  label: string,
): () => void {
  const wasIdle = activeFallbackTokens.size === 0;
  activeFallbackTokens.set(token, label);
  progressSnapshot = {
    activeSuspenses: activeFallbackTokens.size,
    activeLabel: label,
    startedAt: wasIdle ? Date.now() : progressSnapshot.startedAt,
    burstId: wasIdle ? progressSnapshot.burstId + 1 : progressSnapshot.burstId,
  };
  emitProgressChange();

  return () => {
    activeFallbackTokens.delete(token);
    const remainingLabels = Array.from(activeFallbackTokens.values());
    progressSnapshot = {
      activeSuspenses: activeFallbackTokens.size,
      activeLabel: remainingLabels[remainingLabels.length - 1] ?? '',
      startedAt: activeFallbackTokens.size > 0 ? progressSnapshot.startedAt : 0,
      burstId: progressSnapshot.burstId,
    };
    emitProgressChange();
  };
}

/**
 * Deterministic asymptotic progress curve tuned for perceived snappiness:
 * - Immediate responsive takeoff: 14% -> 54% within 260ms
 * - Smooth mid-stage advance: 54% -> 84% up to 1.3s
 * - Gentle asymptotic glide toward 94% on heavy cold loads (never hits 100% until resolved)
 */
export function computeAsymptoticProgress(
  elapsedMs: number,
  settled: boolean,
): number {
  if (settled) return 100;
  const t = Math.max(0, elapsedMs);
  if (t <= 260) {
    const ratio = t / 260;
    const eased = 1 - Math.pow(1 - ratio, 2.2);
    return Math.round(14 + eased * 40);
  }
  if (t <= 1300) {
    const ratio = (t - 260) / 1040;
    const eased = 1 - Math.pow(1 - ratio, 1.8);
    return Math.round(54 + eased * 30);
  }
  const tail = 1 - Math.exp(-(t - 1300) / 2600);
  return Math.min(94, Math.round(84 + tail * 10));
}

export function resolveWorkspaceStageText(
  descriptor: WorkspaceLoadingDescriptor,
  elapsedMs: number,
): string {
  if (elapsedMs < 360) return descriptor.stages[0];
  if (elapsedMs < 1150) return descriptor.stages[1];
  return descriptor.stages[2];
}

function createDirectLoader(
  id: WorkspaceChunkId,
  rawImport: () => Promise<ComponentType<any>>,
  options?: { memoize?: boolean },
): () => Promise<ComponentType<any>> {
  return () => {
    const cached = loadedComponents.get(id);
    if (cached) return Promise.resolve(cached);

    const existing = chunkPromises.get(id);
    if (existing) return existing;

    chunkStatus.set(id, 'loading');
    const pending = rawImport()
      .then((Comp) => {
        if (!Comp) {
          throw new Error(
            `Workspace chunk "${id}" resolved to an empty module`,
          );
        }
        const finalComp = options?.memoize ? memo(Comp) : Comp;
        loadedComponents.set(id, finalComp);
        chunkStatus.set(id, 'loaded');
        return finalComp;
      })
      .catch((err) => {
        chunkStatus.set(id, 'idle');
        chunkPromises.delete(id);
        throw err;
      });
    chunkPromises.set(id, pending);
    return pending;
  };
}

const CHUNK_LOADERS: Record<
  WorkspaceChunkId,
  () => Promise<ComponentType<any>>
> = {
  reader: createDirectLoader('reader', () =>
    import('../ebook/EbookWorkspace').then((m) => m.default),
  ),
  epub: createDirectLoader('epub', () =>
    import('../ebook/EpubReader').then((m) => m.default),
  ),
  pdf: createDirectLoader('pdf', () =>
    import('../literature/PaperPdfReader').then((m) => m.default),
  ),
  exams: createDirectLoader(
    'exams',
    () => import('../exams/ExamCenterWorkspace').then((m) => m.default),
    { memoize: true },
  ),
  knowledge: createDirectLoader(
    'knowledge',
    () => import('../knowledge/KnowledgeWorkspace').then((m) => m.default),
    { memoize: true },
  ),
  player: createDirectLoader('player', () =>
    import('../player/PlayerWorkspace').then((m) => m.default),
  ),
  tasks: createDirectLoader(
    'tasks',
    () => import('../tasks/TaskWorkspace').then((m) => m.default),
    { memoize: true },
  ),
  literature: createDirectLoader('literature', () =>
    import('../literature/LiteratureWorkspace').then((m) => m.default),
  ),
  feed: createDirectLoader(
    'feed',
    () => import('../feed/FeedWorkspace').then((m) => m.default),
    { memoize: true },
  ),
  browser: createDirectLoader('browser', () =>
    import('../browser/BrowserWorkspace').then((m) => m.default),
  ),
  development: createDirectLoader(
    'development',
    () => import('../development/DevelopmentWorkspace').then((m) => m.default),
    { memoize: true },
  ),
  whiteboard: createDirectLoader(
    'whiteboard',
    () => import('../whiteboard/WhiteboardWorkspace').then((m) => m.default),
    { memoize: true },
  ),
  math: createDirectLoader(
    'math',
    () =>
      import('../math/presentation/MathStudioWorkspace').then((m) => m.default),
    { memoize: true },
  ),
  editor: createDirectLoader('editor', () =>
    import('../terminal/ide/ProjectIdeWorkspace').then(
      (m) => m.ProjectIdeWorkspace,
    ),
  ),
  lab: createDirectLoader('lab', async () => {
    const [mod] = await Promise.all([
      import('../terminal/FocusedWorkspaces'),
      import('../terminal/codelab-storage-engine').then((s) =>
        s.hydrateCodeLabStorage().catch(() => undefined),
      ),
    ]);
    return mod.LabWorkspace;
  }),
  agent: createDirectLoader('agent', () =>
    import('../terminal/FocusedWorkspaces').then((m) => m.AgentWorkspace),
  ),
  terminal: createDirectLoader('terminal', () =>
    import('../terminal/FocusedWorkspaces').then((m) => m.ShellWorkspace),
  ),
};

export function getLoadedWorkspaceComponent<P = any>(
  id: WorkspaceChunkId,
): ComponentType<P> | null {
  return (loadedComponents.get(id) as ComponentType<P> | undefined) ?? null;
}

export function loadWorkspaceComponent<P = any>(
  id: WorkspaceChunkId,
): Promise<ComponentType<P>> {
  const loader = CHUNK_LOADERS[id];
  return loader() as Promise<ComponentType<P>>;
}

export function mapActiveWorkspaceToChunkId(
  workspace: ActiveWorkspace,
): WorkspaceChunkId | null {
  switch (workspace) {
    case 'reader':
    case 'exams':
    case 'knowledge':
    case 'player':
    case 'tasks':
    case 'literature':
    case 'feed':
    case 'browser':
    case 'development':
    case 'whiteboard':
    case 'math':
    case 'editor':
    case 'lab':
    case 'agent':
    case 'terminal':
      return workspace;
    default:
      return null;
  }
}

export function isWorkspaceChunkLoaded(id: WorkspaceChunkId): boolean {
  return chunkStatus.get(id) === 'loaded' || loadedComponents.has(id);
}

/**
 * Preloads a workspace chunk. When `background` is true, enforces single-flight
 * gating so hover/idle warmups never saturate the browser's 6-connection
 * HTTP/1.1 pool or starve a user-clicked workspace.
 */
export function preloadWorkspaceChunk(
  id: WorkspaceChunkId,
  options?: { background?: boolean },
): void {
  if (chunkStatus.get(id) === 'loaded' || chunkStatus.get(id) === 'loading') {
    return;
  }
  if (options?.background) {
    if (activeFallbackTokens.size > 0 || activeBackgroundWarmup !== null) {
      return;
    }
    activeBackgroundWarmup = id;
  }
  const loader = CHUNK_LOADERS[id];
  if (!loader) {
    if (activeBackgroundWarmup === id) activeBackgroundWarmup = null;
    return;
  }
  void loader()
    .catch(() => undefined)
    .finally(() => {
      if (activeBackgroundWarmup === id) {
        activeBackgroundWarmup = null;
      }
    });
}

function clearAllHoverTimers(): void {
  if (typeof window === 'undefined') {
    hoverTimers.clear();
    return;
  }
  for (const timerId of hoverTimers.values()) {
    window.clearTimeout(timerId);
  }
  hoverTimers.clear();
}

/**
 * Single-flight debounced hover preload (220ms). Casually sweeping across the
 * navigation rail cancels prior timers and never launches parallel multi-hundred
 * file waterfalls that compete with the workspace you click.
 */
export function scheduleWorkspaceHoverPreload(
  workspace: ActiveWorkspace,
  delayMs = 220,
): void {
  const chunkId = mapActiveWorkspaceToChunkId(workspace);
  if (!chunkId) return;
  if (
    chunkStatus.get(chunkId) === 'loaded' ||
    chunkStatus.get(chunkId) === 'loading'
  ) {
    return;
  }
  if (typeof window === 'undefined') return;
  clearAllHoverTimers();
  const timerId = window.setTimeout(() => {
    hoverTimers.delete(chunkId);
    preloadWorkspaceChunk(chunkId, { background: true });
  }, delayMs);
  hoverTimers.set(chunkId, timerId);
}

export function cancelWorkspaceHoverPreload(workspace: ActiveWorkspace): void {
  const chunkId = mapActiveWorkspaceToChunkId(workspace);
  if (!chunkId) return;
  const timerId = hoverTimers.get(chunkId);
  if (timerId !== undefined && typeof window !== 'undefined') {
    window.clearTimeout(timerId);
    hoverTimers.delete(chunkId);
  }
}

export function preloadWorkspaceImmediately(workspace: ActiveWorkspace): void {
  clearAllHoverTimers();
  const chunkId = mapActiveWorkspaceToChunkId(workspace);
  if (!chunkId) return;
  preloadWorkspaceChunk(chunkId, { background: false });
}

const IDLE_WARMUP_ORDER: readonly WorkspaceChunkId[] = [
  'knowledge',
  'reader',
  'feed',
  'literature',
  'tasks',
  'exams',
  'whiteboard',
  'player',
];

/**
 * Sequentially pre-warms high-frequency workspaces during browser idle time
 * after initial startup settles, one at a time, yielding immediately whenever
 * the user is actively loading a workspace.
 */
export function startIdleWorkspaceWarmup(): () => void {
  if (idleWarmupStarted || typeof window === 'undefined') {
    return () => undefined;
  }
  idleWarmupStarted = true;
  let cancelled = false;
  let cursor = 0;
  let timerId: number | null = null;
  let idleId: number | null = null;

  const scheduleNext = (delayMs: number) => {
    if (cancelled || cursor >= IDLE_WARMUP_ORDER.length) return;
    timerId = window.setTimeout(() => {
      timerId = null;
      if (cancelled) return;
      const run = () => {
        idleId = null;
        if (cancelled) return;
        if (
          document.hidden ||
          activeFallbackTokens.size > 0 ||
          activeBackgroundWarmup !== null
        ) {
          scheduleNext(1500);
          return;
        }
        while (
          cursor < IDLE_WARMUP_ORDER.length &&
          isWorkspaceChunkLoaded(IDLE_WARMUP_ORDER[cursor])
        ) {
          cursor += 1;
        }
        if (cursor >= IDLE_WARMUP_ORDER.length) return;
        const target = IDLE_WARMUP_ORDER[cursor];
        cursor += 1;
        activeBackgroundWarmup = target;
        void CHUNK_LOADERS[target]()
          .catch(() => undefined)
          .finally(() => {
            if (activeBackgroundWarmup === target) {
              activeBackgroundWarmup = null;
            }
            scheduleNext(900);
          });
      };

      const ric = (
        window as Window & {
          requestIdleCallback?: (
            cb: () => void,
            opts?: { timeout: number },
          ) => number;
        }
      ).requestIdleCallback;
      if (typeof ric === 'function') {
        idleId = ric(run, { timeout: 2000 });
      } else {
        run();
      }
    }, delayMs);
  };

  // Start warming 2.4s after shell mount so initial render & library load get 100% priority
  scheduleNext(2400);

  return () => {
    cancelled = true;
    if (timerId !== null) window.clearTimeout(timerId);
    const cic = (
      window as Window & { cancelIdleCallback?: (id: number) => void }
    ).cancelIdleCallback;
    if (idleId !== null && typeof cic === 'function') {
      cic(idleId);
    }
  };
}
