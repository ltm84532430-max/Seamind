import type { AgentToolScopeMode } from '../terminal/terminal-types';
import type {
  KnowledgeDocumentProposalState,
  TerminalCommandProposalState,
  WorkspaceProposalHint,
} from '../terminal/agent/agent-workbench-types';

export type CatSkinId = 'obsidian' | 'tuxedo' | 'ginger' | 'sketch';

export type PetSizePreset = 'mini' | 'compact' | 'classic';

export type CatMoodMode = 'adaptive' | 'calm' | 'playful' | 'nap';

export type CatTemperament = 'lively' | 'serene';

export type CatBehaviorState =
  | 'sit'
  | 'loaf'
  | 'groom'
  | 'stretch'
  | 'yawn'
  | 'head_tilt'
  | 'pounce_stalk'
  | 'knead'
  | 'chase_tail'
  | 'sleep'
  | 'walk'
  | 'blocked'
  | 'crouch'
  | 'jump'
  | 'fall'
  | 'land'
  | 'held'
  | 'petted'
  | 'working'
  | 'alert';

export interface CatToolStep {
  id: string;
  label: string;
  name?: string;
  status: 'running' | 'done' | 'failed' | 'approval';
  summary?: string;
  durationMs?: number;
}

export interface CatAgentTurn {
  id: string;
  userText: string;
  status: 'running' | 'completed' | 'paused' | 'cancelled' | 'failed';
  attachedContexts: string[];
  steps: CatToolStep[];
  reply: string;
  error?: string;
  startedAt: number;
  finishedAt?: number;
  durationMs?: number;
  terminalProposal?: TerminalCommandProposalState;
  knowledgeDocumentProposal?: KnowledgeDocumentProposalState;
  workspaceProposal?: WorkspaceProposalHint;
}

export interface ColliderWall {
  id: string;
  x: number;
  top: number;
  bottom: number;
  label: string;
  kind: 'sidebar' | 'outline' | 'split' | 'panel';
}

export interface ColliderLedge {
  id: string;
  left: number;
  right: number;
  y: number;
  label: string;
  kind: 'floor' | 'statusbar' | 'card' | 'header';
}

export interface ColliderScene {
  width: number;
  height: number;
  topInset: number;
  walls: ColliderWall[];
  ledges: ColliderLedge[];
}

export interface CatPetPrefs {
  enabled: boolean;
  skin: CatSkinId;
  sizePreset: PetSizePreset;
  mood: CatMoodMode;
  toolScopeMode: AgentToolScopeMode;
  allowWallJump: boolean;
  showWhispers: boolean;
  showColliderDebug: boolean;
  lastXRatio: number;
}

export interface CatJumpPlan {
  targetX: number;
  targetY: number;
  clearWallLabel?: string;
  targetLedgeLabel?: string;
}

export interface CatPhysicsState {
  /** Horizontal center in viewport px */
  x: number;
  /** Vertical feet contact point in viewport px */
  y: number;
  vx: number;
  vy: number;
  facing: 1 | -1;
  behavior: CatBehaviorState;
  /** Seconds remaining in current timed behavior state */
  stateTimer: number;
  /** Total elapsed time in current behavior (for animation phase) */
  stateElapsed: number;
  /** Organic temperament phase: oscillates between lively and serene in adaptive mode */
  temperament: CatTemperament;
  temperamentTimer: number;
  /** Seconds since last user interaction or movement */
  quietSeconds: number;
  /** ID of the ledge currently standing on (null when airborne/held) */
  currentLedgeId: string | null;
  /** Active wall blocking the cat while in 'blocked' state */
  blockedWall: ColliderWall | null;
  /** Pending jump destination prepared during 'crouch' */
  pendingJump: CatJumpPlan | null;
  /** Smoothly damped horizontal drag velocity for dangle tilt */
  dragTiltDeg: number;
  /** Dynamic squash/stretch scale factors */
  scaleX: number;
  scaleY: number;
  /** Walk animation cycle counter (radians) */
  walkPhase: number;
  /** Short floating speech whisper */
  whisper: string | null;
  whisperTimer: number;
  /** Cooldown before re-triggering wall encounter on same wall */
  wallCooldown: number;
  lastCrossedWallId: string | null;
}

export const CAT_SKIN_OPTIONS: ReadonlyArray<{
  id: CatSkinId;
  label: string;
  swatch: string;
}> = [
  { id: 'obsidian', label: '玄墨', swatch: '#22262e' },
  { id: 'tuxedo', label: '奶牛', swatch: '#303642' },
  { id: 'ginger', label: '暖橘', swatch: '#d98643' },
  { id: 'sketch', label: '线稿', swatch: '#9aa4b2' },
];

export const PET_SIZE_OPTIONS: ReadonlyArray<{
  id: PetSizePreset;
  label: string;
  scale: number;
  desc: string;
}> = [
  { id: 'mini', label: '精致小巧', scale: 0.7, desc: '48–52px 轻巧不挡代码' },
  { id: 'compact', label: '紧凑', scale: 0.84, desc: '57–62px 均衡清晰' },
  { id: 'classic', label: '经典', scale: 1, desc: '68–74px 经典大尺寸' },
];

export function getPetSizeScale(preset?: PetSizePreset): number {
  if (preset === 'classic') return 1;
  if (preset === 'compact') return 0.84;
  return 0.7;
}

export const CAT_MOOD_OPTIONS: ReadonlyArray<{
  id: CatMoodMode;
  label: string;
  desc: string;
}> = [
  { id: 'adaptive', label: '时动时静', desc: '自然交替活泼探索与安静陪伴' },
  { id: 'calm', label: '安静伴读', desc: '以揣手面包卷、静坐和趴睡为主' },
  {
    id: 'playful',
    label: '活泼巡逻',
    desc: '频繁散步、轻扑、翻越边框与跳高台',
  },
  { id: 'nap', label: '原地休眠', desc: '乖乖蜷缩在原地打盹不乱跑' },
];
