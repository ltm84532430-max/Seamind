import type { ActiveWorkspace } from '../app/app-storage';
import type { TaskResource } from '../tasks/types';
import type {
  CatTemperament,
  CatToolStep,
  ColliderWall,
  PetSizePreset,
} from './cat-pet-types';

export type DogSkinId = 'shiba' | 'border' | 'corgi' | 'sketch';

export type DogMoodMode = 'adaptive' | 'calm' | 'playful' | 'nap';

export type DogProactiveLevel = 'silent' | 'light' | 'companion' | 'strict';

export type DogMentorPersona = 'gentle' | 'interviewer' | 'socratic';

export type DogBehaviorState =
  | 'sit'
  | 'lie_quiet'
  | 'sleep'
  | 'trot'
  | 'sniff_ground'
  | 'head_tilt'
  | 'stretch_bow'
  | 'shake_off'
  | 'roll_belly'
  | 'dig_excited'
  | 'spin_happy'
  | 'blocked_bark'
  | 'crouch'
  | 'jump'
  | 'fall'
  | 'land'
  | 'held'
  | 'petted'
  | 'play_bow'
  | 'chase'
  | 'look_up'
  | 'nap_together'
  | 'reading'
  | 'grading'
  | 'mistake_alert'
  | 'praise';

export interface DogPetPrefs {
  enabled: boolean;
  skin: DogSkinId;
  sizePreset: PetSizePreset;
  mood: DogMoodMode;
  proactiveLevel: DogProactiveLevel;
  persona: DogMentorPersona;
  /** Active dwell minutes on one page before offering a gentle quiz check-in */
  dwellQuizMinutes: number;
  /** Active dwell minutes on one page before offering a break/recap nudge */
  dwellBreakMinutes: number;
  allowChaseCat: boolean;
  allowWallJump: boolean;
  showWhispers: boolean;
  lastXRatio: number;
}

export interface DogJumpPlan {
  targetX: number;
  targetY: number;
  clearWallLabel?: string;
  targetLedgeLabel?: string;
}

export interface DogPhysicsState {
  /** Horizontal center in viewport px */
  x: number;
  /** Vertical feet contact point in viewport px */
  y: number;
  vx: number;
  vy: number;
  facing: 1 | -1;
  behavior: DogBehaviorState;
  stateTimer: number;
  stateElapsed: number;
  temperament: CatTemperament;
  temperamentTimer: number;
  quietSeconds: number;
  currentLedgeId: string | null;
  blockedWall: ColliderWall | null;
  pendingJump: DogJumpPlan | null;
  dragTiltDeg: number;
  scaleX: number;
  scaleY: number;
  walkPhase: number;
  whisper: string | null;
  whisperTimer: number;
  wallCooldown: number;
  lastCrossedWallId: string | null;
  /** Target horizontal coordinate during chase or quiet-approach */
  targetX: number | null;
}

export type DogTaskUrgency =
  'overdue' | 'due_today' | 'stalled' | 'doing' | 'todo';

export interface DogUnfinishedTaskItem {
  id: string;
  title: string;
  status: 'todo' | 'doing';
  priority: number;
  dueDate: string | null;
  urgency: DogTaskUrgency;
  urgencyLabel: string;
  daysOverdue: number;
  daysStalled: number;
  primaryResource: TaskResource | null;
}

export interface DogPendingHabitItem {
  id: string;
  title: string;
  intervalDays: number;
}

export interface DogDwellRecord {
  key: string;
  workspace: ActiveWorkspace;
  label: string;
  activeSeconds: number;
  lastActiveAt: number;
}

export interface DogWorkspaceDwellSummary {
  workspace: ActiveWorkspace;
  label: string;
  activeSeconds: number;
  share: number;
}

export interface DogSensorSnapshot {
  todayDate: string;
  unfinishedTasks: DogUnfinishedTaskItem[];
  overdueCount: number;
  dueTodayCount: number;
  stalledCount: number;
  completedTaskCount: number;
  pendingHabits: DogPendingHabitItem[];
  completedHabitCount: number;
  currentPageKey: string;
  currentPageLabel: string;
  currentPageWorkspace: ActiveWorkspace;
  currentPageDwellSeconds: number;
  todayTotalDwellSeconds: number;
  workspaceBreakdown: DogWorkspaceDwellSummary[];
  lastRefreshedAt: number;
}

export type DogAlertKind =
  | 'dwell_break'
  | 'dwell_quiz'
  | 'task_overdue'
  | 'task_pending'
  | 'habit_pending';

export interface DogProactiveAlert {
  id: string;
  kind: DogAlertKind;
  title: string;
  body: string;
  whisper: string;
  createdAt: number;
  primaryActionLabel: string;
  /** Optional linked task for direct jump */
  taskId?: string;
  taskResource?: TaskResource | null;
  /** Optional pre-filled mentor quiz prompt */
  quizPrompt?: string;
}

export interface DogMentorTurn {
  id: string;
  userText: string;
  status: 'running' | 'completed' | 'cancelled' | 'failed';
  steps: CatToolStep[];
  reply: string;
  error?: string;
  startedAt: number;
  finishedAt?: number;
  durationMs?: number;
}

export const DOG_SKIN_OPTIONS: ReadonlyArray<{
  id: DogSkinId;
  label: string;
  swatch: string;
}> = [
  { id: 'shiba', label: '柴犬', swatch: '#d98a3c' },
  { id: 'border', label: '边牧', swatch: '#2c3340' },
  { id: 'corgi', label: '柯基', swatch: '#df9148' },
  { id: 'sketch', label: '线稿', swatch: '#9aa4b2' },
];

export const DOG_MOOD_OPTIONS: ReadonlyArray<{
  id: DogMoodMode;
  label: string;
  desc: string;
}> = [
  { id: 'adaptive', label: '时动时静', desc: '偶尔撒欢追猫，写代码时安静趴守' },
  { id: 'calm', label: '安静伴守', desc: '乖乖趴在页脚守护，不打扰视线' },
  { id: 'playful', label: '活泼追猫', desc: '爱巡逻、爱和哈吉米互动嬉戏' },
  { id: 'nap', label: '原地打盹', desc: '卷成一团安心打盹休息' },
];

export const DOG_PROACTIVE_OPTIONS: ReadonlyArray<{
  id: DogProactiveLevel;
  label: string;
  desc: string;
}> = [
  { id: 'silent', label: '静默伴守', desc: '只记录数据，绝不主动弹窗提醒' },
  { id: 'light', label: '轻度提醒', desc: '仅超期任务或长时间沉浸时轻声提示' },
  { id: 'companion', label: '伴学标准', desc: '温和督导任务、适度抽查提问' },
  { id: 'strict', label: '严师特训', desc: '更积极追踪待办与页面理解检验' },
];

export const DOG_PERSONA_OPTIONS: ReadonlyArray<{
  id: DogMentorPersona;
  label: string;
  desc: string;
}> = [
  { id: 'gentle', label: '温柔引导', desc: '鼓励为主，循序渐进给提示' },
  {
    id: 'interviewer',
    label: '大厂面试官',
    desc: '深挖复杂度、边界与工程细节',
  },
  { id: 'socratic', label: '苏格拉底狗', desc: '绝不直接剧透答案，反问促思考' },
];
