import type { ActiveWorkspace } from '../app/app-storage';
import type { HabitSnapshot, TaskSnapshot } from '../tasks/types';
import type { AgentWorkspaceContextSnapshot } from '../terminal/terminal-types';
import type {
  DogDwellRecord,
  DogPendingHabitItem,
  DogUnfinishedTaskItem,
  DogWorkspaceDwellSummary,
} from './dog-pet-types';

const DOG_DWELL_STORAGE_KEY = 'seamind:dog-dwell:v1';
const STALLED_DOING_DAYS = 3;
const DAY_MS = 86_400_000;

export const WORKSPACE_LABEL_ZH: Record<ActiveWorkspace, string> = {
  knowledge: '知识库',
  mindmap: '思维导图',
  editor: '编辑器',
  lab: 'Jupyter',
  math: 'Math 工坊',
  development: '开发工作台',
  reader: '电子书',
  player: '视频课堂',
  exams: '试卷中心',
  literature: '论文库',
  feed: 'RSS 订阅',
  browser: '内置浏览器',
  whiteboard: '白板',
  tasks: '任务中心',
  agent: 'Agent 工作台',
  terminal: '终端',
};

export function localTodayDateString(now: Date = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function diffDaysYmd(earlierYmd: string, laterYmd: string): number {
  const [y1, m1, d1] = earlierYmd.split('-').map(Number);
  const [y2, m2, d2] = laterYmd.split('-').map(Number);
  if (!y1 || !m1 || !d1 || !y2 || !m2 || !d2) return 0;
  const t1 = Date.UTC(y1, m1 - 1, d1);
  const t2 = Date.UTC(y2, m2 - 1, d2);
  return Math.round((t2 - t1) / DAY_MS);
}

/**
 * Extracts and ranks active unfinished tasks by real urgency:
 * overdue > due today > stalled 'doing' > active 'doing' > high-priority 'todo' > other 'todo'.
 */
export function analyzeUnfinishedTasks(
  snapshot: TaskSnapshot | null,
  todayDate: string,
  nowMs: number = Date.now(),
): {
  unfinishedTasks: DogUnfinishedTaskItem[];
  overdueCount: number;
  dueTodayCount: number;
  stalledCount: number;
  completedTaskCount: number;
} {
  if (!snapshot) {
    return {
      unfinishedTasks: [],
      overdueCount: 0,
      dueTodayCount: 0,
      stalledCount: 0,
      completedTaskCount: 0,
    };
  }

  let completedTaskCount = 0;
  let overdueCount = 0;
  let dueTodayCount = 0;
  let stalledCount = 0;
  const items: DogUnfinishedTaskItem[] = [];

  for (const task of snapshot.tasks) {
    if (task.archivedAt !== null) continue;
    if (task.status === 'done') {
      completedTaskCount += 1;
      continue;
    }
    if (task.status !== 'todo' && task.status !== 'doing') continue;

    const daysOverdue =
      task.dueDate && task.dueDate < todayDate
        ? Math.max(1, diffDaysYmd(task.dueDate, todayDate))
        : 0;
    const isDueToday = task.dueDate === todayDate;
    const updatedMs =
      task.updatedAt > 1e11 ? task.updatedAt : task.updatedAt * 1000;
    const daysStalled =
      task.status === 'doing' && updatedMs > 0
        ? Math.max(0, Math.floor((nowMs - updatedMs) / DAY_MS))
        : 0;

    let urgency: DogUnfinishedTaskItem['urgency'] =
      task.status === 'doing' ? 'doing' : 'todo';
    let urgencyLabel = task.status === 'doing' ? '进行中' : '待办';

    if (daysOverdue > 0) {
      urgency = 'overdue';
      urgencyLabel = `已超期 ${daysOverdue} 天`;
      overdueCount += 1;
    } else if (isDueToday) {
      urgency = 'due_today';
      urgencyLabel = '今日到期';
      dueTodayCount += 1;
    } else if (task.status === 'doing' && daysStalled >= STALLED_DOING_DAYS) {
      urgency = 'stalled';
      urgencyLabel = `停滞 ${daysStalled} 天`;
      stalledCount += 1;
    }

    items.push({
      id: task.id,
      title: task.title.trim() || '未命名任务',
      status: task.status,
      priority: task.priority,
      dueDate: task.dueDate,
      urgency,
      urgencyLabel,
      daysOverdue,
      daysStalled,
      primaryResource: task.resources[0] ?? null,
    });
  }

  const urgencyRank: Record<DogUnfinishedTaskItem['urgency'], number> = {
    overdue: 0,
    due_today: 1,
    stalled: 2,
    doing: 3,
    todo: 4,
  };

  items.sort((a, b) => {
    const rankDiff = urgencyRank[a.urgency] - urgencyRank[b.urgency];
    if (rankDiff !== 0) return rankDiff;
    if (b.daysOverdue !== a.daysOverdue) return b.daysOverdue - a.daysOverdue;
    if (b.priority !== a.priority) return b.priority - a.priority;
    return b.daysStalled - a.daysStalled;
  });

  return {
    unfinishedTasks: items,
    overdueCount,
    dueTodayCount,
    stalledCount,
    completedTaskCount,
  };
}

export function analyzePendingHabits(
  snapshot: HabitSnapshot | null,
  todayDate: string,
): {
  pendingHabits: DogPendingHabitItem[];
  completedHabitCount: number;
} {
  if (!snapshot) {
    return { pendingHabits: [], completedHabitCount: 0 };
  }

  const resolvedToday = new Set<string>();
  let completedHabitCount = 0;
  for (const occ of snapshot.occurrences) {
    if (occ.dueDate === todayDate) {
      resolvedToday.add(occ.habitId);
      if (occ.status === 'done') completedHabitCount += 1;
    }
  }

  const pendingHabits: DogPendingHabitItem[] = [];
  for (const habit of snapshot.habits) {
    if (!habit.active) continue;
    if (habit.startDate && habit.startDate > todayDate) continue;
    if (resolvedToday.has(habit.id)) continue;
    pendingHabits.push({
      id: habit.id,
      title: habit.title.trim() || '日常习惯',
      intervalDays: habit.intervalDays,
    });
  }

  return { pendingHabits, completedHabitCount };
}

/**
 * Derives a stable page/document key and readable Chinese title from the live workspace snapshot.
 */
export function resolveActivePageIdentity(ctx: AgentWorkspaceContextSnapshot): {
  key: string;
  workspace: ActiveWorkspace;
  label: string;
} {
  const ws = ctx.targetWorkspace ?? ctx.primaryWorkspace;
  const sub = ctx.targetSubView;

  if (ws === 'knowledge' && sub === 'doc' && ctx.activeKnowledgeDoc?.title) {
    const docId =
      ctx.activeKnowledgeDoc.relativePath || ctx.activeKnowledgeDoc.title;
    return {
      key: `knowledge:doc:${docId}`,
      workspace: 'knowledge',
      label: `文档《${ctx.activeKnowledgeDoc.title}》`,
    };
  }
  if (ws === 'reader' && ctx.activeBook?.title) {
    const chapter = ctx.activeBook.chapterLabel
      ? ` · ${ctx.activeBook.chapterLabel}`
      : '';
    return {
      key: `reader:${ctx.activeBook.kind}:${ctx.activeBook.title}`,
      workspace: 'reader',
      label: `电子书《${ctx.activeBook.title}》${chapter}`,
    };
  }
  if (ws === 'lab' && ctx.activeLab) {
    const modeLabel = ctx.activeLab.mode === 'er' ? 'ER 数据库图' : 'Code Lab';
    const suffix = ctx.activeLab.title ? ` · ${ctx.activeLab.title}` : '';
    return {
      key: `lab:${ctx.activeLab.mode}:${ctx.activeLab.title || ctx.activeLab.erConnectionId || 'default'}`,
      workspace: 'lab',
      label: `${modeLabel}${suffix}`,
    };
  }
  if (ws === 'mindmap' && ctx.activeMindmap?.title) {
    return {
      key: `mindmap:${ctx.activeMindmap.relativePath || ctx.activeMindmap.title}`,
      workspace: 'mindmap',
      label: `导图《${ctx.activeMindmap.title}》`,
    };
  }
  return {
    key: `${ws}:${sub}`,
    workspace: ws,
    label: WORKSPACE_LABEL_ZH[ws] ?? ws,
  };
}

interface StoredDwellDay {
  date: string;
  records: Record<string, DogDwellRecord>;
}

export class DogDwellTracker {
  private date: string;
  private records: Record<string, DogDwellRecord> = {};
  private lastPersistAt = 0;

  constructor(todayDate: string = localTodayDateString()) {
    this.date = todayDate;
    this.load(todayDate);
  }

  private load(todayDate: string): void {
    try {
      const raw = localStorage.getItem(DOG_DWELL_STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as Partial<StoredDwellDay>;
      if (parsed.date === todayDate && parsed.records) {
        this.records = parsed.records;
      }
    } catch {
      this.records = {};
    }
  }

  private persist(nowMs: number, force = false): void {
    if (!force && nowMs - this.lastPersistAt < 15_000) return;
    this.lastPersistAt = nowMs;
    try {
      const payload: StoredDwellDay = {
        date: this.date,
        records: this.records,
      };
      localStorage.setItem(DOG_DWELL_STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // ignore quota errors
    }
  }

  /**
   * Advances active dwell time by `deltaSeconds` if the window is visible and user was active recently.
   */
  tick(
    page: { key: string; workspace: ActiveWorkspace; label: string },
    deltaSeconds: number,
    options: {
      nowMs: number;
      todayDate?: string;
      isHidden: boolean;
      lastActivityMs: number;
      idleTimeoutMs?: number;
    },
  ): number {
    const today =
      options.todayDate ?? localTodayDateString(new Date(options.nowMs));
    if (today !== this.date) {
      this.date = today;
      this.records = {};
    }

    const idleTimeout = options.idleTimeoutMs ?? 120_000;
    const isActive =
      !options.isHidden &&
      options.nowMs - options.lastActivityMs <= idleTimeout;

    const existing = this.records[page.key];
    if (!isActive) {
      return existing?.activeSeconds ?? 0;
    }

    const nextSeconds =
      (existing?.activeSeconds ?? 0) + Math.max(0, deltaSeconds);
    this.records[page.key] = {
      key: page.key,
      workspace: page.workspace,
      label: page.label,
      activeSeconds: nextSeconds,
      lastActiveAt: options.nowMs,
    };
    this.persist(options.nowMs);
    return nextSeconds;
  }

  getPageDwellSeconds(key: string): number {
    return Math.floor(this.records[key]?.activeSeconds ?? 0);
  }

  getTodayTotalSeconds(): number {
    let total = 0;
    for (const rec of Object.values(this.records)) {
      total += rec.activeSeconds;
    }
    return Math.floor(total);
  }

  getWorkspaceBreakdown(): DogWorkspaceDwellSummary[] {
    const byWs = new Map<ActiveWorkspace, number>();
    let total = 0;
    for (const rec of Object.values(this.records)) {
      const prev = byWs.get(rec.workspace) ?? 0;
      byWs.set(rec.workspace, prev + rec.activeSeconds);
      total += rec.activeSeconds;
    }
    const out: DogWorkspaceDwellSummary[] = [];
    for (const [workspace, secs] of byWs.entries()) {
      if (secs < 1) continue;
      out.push({
        workspace,
        label: WORKSPACE_LABEL_ZH[workspace] ?? workspace,
        activeSeconds: Math.floor(secs),
        share: total > 0 ? secs / total : 0,
      });
    }
    out.sort((a, b) => b.activeSeconds - a.activeSeconds);
    return out;
  }

  flush(nowMs: number = Date.now()): void {
    this.persist(nowMs, true);
  }
}

export function formatDwellDurationZh(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hours > 0) return `${hours}h ${mins}m`;
  if (mins > 0) return `${mins} 分钟`;
  return `${secs} 秒`;
}
