import {
  computeParabolicLaunch,
  findLedgeBelow,
  findSupportingLedge,
  getFloorLedge,
} from './cat-physics';
import type {
  CatTemperament,
  ColliderLedge,
  ColliderScene,
  ColliderWall,
} from './cat-pet-types';
import type { DogMoodMode, DogPhysicsState } from './dog-pet-types';

export const DOG_BODY_WIDTH = 72;
export const DOG_BODY_HEIGHT = 58;
export const DOG_HALF_WIDTH = 29;
export const DOG_GRAVITY = 1580;
export const DOG_EDGE_MARGIN = 38;

export interface DogDimensions {
  bodyWidth: number;
  bodyHeight: number;
  spriteWidth: number;
  spriteHeight: number;
  halfWidth: number;
  edgeMargin: number;
  shadowWidth: number;
  headOffsetX: number;
  headOffsetY: number;
}

export function getDogDimensions(bodyScale = 1): DogDimensions {
  const s = Math.max(0.5, Math.min(1.25, bodyScale));
  return {
    bodyWidth: Math.round(DOG_BODY_WIDTH * s),
    bodyHeight: Math.round(DOG_BODY_HEIGHT * s),
    spriteWidth: Math.round(74 * s),
    spriteHeight: Math.round(60 * s),
    halfWidth: Math.round(DOG_HALF_WIDTH * s),
    edgeMargin: Math.round(DOG_EDGE_MARGIN * s),
    shadowWidth: Math.round(50 * s),
    headOffsetX: Math.round(13 * s),
    headOffsetY: Math.round(32 * s),
  };
}

export interface DogStepOptions {
  mood: DogMoodMode;
  allowWallJump: boolean;
  bubbleOpen: boolean;
  isUserTyping?: boolean;
  bodyScale?: number;
  rng?: () => number;
}

const BLOCKED_WHISPERS = [
  (label: string) => `汪！被${label}拦住啦`,
  (label: string) => `${label}好高，过不去汪`,
  (label: string) => `蹭蹭${label}，绕道走~`,
];

const JUMP_WALL_WHISPERS = [
  (label: string) => `冲呀！跨过${label}！`,
  (label: string) => `小短腿起跳翻${label}~`,
];

const PET_WHISPERS = [
  '汪呜~ 好开心！',
  '尾巴摇成螺旋桨啦 🐾',
  '随时帮你看代码和任务！',
  '蹭蹭手心，今天也要加油汪~',
];

const PRAISE_WHISPERS = [
  '太棒啦！任务推进 +1 汪！',
  '漂亮！给你贴一朵小红花 🌟',
  '这波效率拉满，哈吉汪点赞！',
];

function randRange(min: number, max: number, rng: () => number): number {
  return min + (max - min) * rng();
}

function pick<T>(items: readonly T[], rng: () => number): T {
  return items[Math.min(items.length - 1, Math.floor(rng() * items.length))];
}

function clampDogX(
  x: number,
  width: number,
  edgeMargin = DOG_EDGE_MARGIN,
): number {
  const margin = Math.min(edgeMargin, width * 0.2);
  return Math.max(margin, Math.min(width - margin, x));
}

export function isWallInDogVerticalBand(
  wall: ColliderWall,
  feetY: number,
  bodyHeight = DOG_BODY_HEIGHT,
): boolean {
  const headY = feetY - bodyHeight + 6;
  return wall.top < feetY - 6 && wall.bottom > headY;
}

export function findDogBlockingWallAlongStep(
  scene: ColliderScene,
  fromX: number,
  toX: number,
  feetY: number,
  dir: 1 | -1,
  halfWidth = DOG_HALF_WIDTH,
  bodyHeight = DOG_BODY_HEIGHT,
): ColliderWall | null {
  let matched: ColliderWall | null = null;
  for (const wall of scene.walls) {
    if (!isWallInDogVerticalBand(wall, feetY, bodyHeight)) continue;
    const stopX = wall.x - dir * halfWidth;
    if (dir === 1) {
      if (fromX <= stopX + 4 && toX >= stopX) {
        if (!matched || wall.x < matched.x) matched = wall;
      }
    } else if (fromX >= stopX - 4 && toX <= stopX) {
      if (!matched || wall.x > matched.x) matched = wall;
    }
  }
  return matched;
}

export function setDogWhisper(
  state: DogPhysicsState,
  text: string | null,
  duration = 2.6,
): void {
  state.whisper = text;
  state.whisperTimer = text ? duration : 0;
}

function resolveEffectiveTemperament(
  state: DogPhysicsState,
  mood: DogMoodMode,
  isUserTyping?: boolean,
): CatTemperament {
  if (mood === 'playful') return 'lively';
  if (mood === 'calm' || mood === 'nap') return 'serene';
  if (isUserTyping) return 'serene';
  return state.temperament;
}

export function createInitialDogPhysicsState(
  scene: ColliderScene,
  xRatio = 0.24,
  rng: () => number = Math.random,
): DogPhysicsState {
  const floor = getFloorLedge(scene);
  const startX = clampDogX(scene.width * xRatio, scene.width);
  const support = findLedgeBelow(scene, startX, floor.y - 4);
  return {
    x: startX,
    y: support.y,
    vx: 0,
    vy: 0,
    facing: startX < scene.width * 0.5 ? 1 : -1,
    behavior: 'sit',
    stateTimer: randRange(3.6, 7.2, rng),
    stateElapsed: 0,
    temperament: rng() < 0.45 ? 'lively' : 'serene',
    temperamentTimer: randRange(30, 56, rng),
    quietSeconds: 0,
    currentLedgeId: support.id,
    blockedWall: null,
    pendingJump: null,
    dragTiltDeg: 0,
    scaleX: 1,
    scaleY: 1,
    walkPhase: 0,
    whisper: null,
    whisperTimer: 0,
    wallCooldown: 0,
    lastCrossedWallId: null,
    targetX: null,
  };
}

function beginDogCrouchForWall(
  state: DogPhysicsState,
  wall: ColliderWall,
  scene: ColliderScene,
  dims: DogDimensions = getDogDimensions(1),
): void {
  const dir: 1 | -1 = wall.x >= state.x ? 1 : -1;
  const landingX = clampDogX(
    wall.x + dir * (dims.halfWidth + 30),
    scene.width,
    dims.edgeMargin,
  );
  const landing = findLedgeBelow(scene, landingX, state.y - 12);
  state.facing = dir;
  state.vx = 0;
  state.behavior = 'crouch';
  state.stateElapsed = 0;
  state.stateTimer = 0.28;
  state.blockedWall = wall;
  state.scaleX = 1.16;
  state.scaleY = 0.84;
  state.pendingJump = {
    targetX: landingX,
    targetY: landing.y,
    clearWallLabel: wall.label,
  };
  state.lastCrossedWallId = wall.id;
}

function beginDogBlockedAtWall(
  state: DogPhysicsState,
  wall: ColliderWall,
  rng: () => number,
): void {
  state.vx = 0;
  state.behavior = 'blocked_bark';
  state.stateElapsed = 0;
  state.stateTimer = randRange(1.25, 2.0, rng);
  state.blockedWall = wall;
  state.targetX = null;
  state.scaleX = 0.93;
  state.scaleY = 1.07;
  setDogWhisper(state, pick(BLOCKED_WHISPERS, rng)(wall.label), 2.3);
}

function startDogJumpToPlan(
  state: DogPhysicsState,
  scene: ColliderScene,
  dims: DogDimensions = getDogDimensions(1),
): void {
  const plan = state.pendingJump;
  state.pendingJump = null;
  if (!plan) {
    state.behavior = 'sit';
    state.stateTimer = 2.6;
    state.stateElapsed = 0;
    return;
  }
  const targetX = clampDogX(plan.targetX, scene.width, dims.edgeMargin);
  const targetY = Math.max(scene.topInset + dims.bodyHeight + 6, plan.targetY);
  // Dogs have a slightly lower arc than cats — great physical contrast!
  const arcClearance = plan.clearWallLabel ? 64 : 46;
  const { vx, vy } = computeParabolicLaunch(
    state.x,
    state.y,
    targetX,
    targetY,
    arcClearance,
  );
  state.vx = vx;
  state.vy = vy;
  state.facing = targetX >= state.x ? 1 : -1;
  state.behavior = 'jump';
  state.stateElapsed = 0;
  state.stateTimer = 0;
  state.currentLedgeId = null;
  state.blockedWall = null;
  state.scaleX = 0.92;
  state.scaleY = 1.1;
  if (plan.clearWallLabel) {
    setDogWhisper(
      state,
      pick(JUMP_WALL_WHISPERS, Math.random)(plan.clearWallLabel),
      2.1,
    );
  }
}

/** Dogs only jump onto low ledges (<= 112px above), leaving tall cards/ER tables for the cat! */
function chooseDogReachableLedge(
  state: DogPhysicsState,
  scene: ColliderScene,
  rng: () => number,
  dims: DogDimensions = getDogDimensions(1),
): ColliderLedge | null {
  const candidates = scene.ledges.filter((ledge) => {
    if (ledge.kind === 'floor' || ledge.id === state.currentLedgeId) {
      return false;
    }
    const deltaY = state.y - ledge.y;
    if (deltaY < 24 || deltaY > 112) return false;
    const width = ledge.right - ledge.left;
    if (width < 110) return false;
    const clampedTargetX = Math.max(
      ledge.left + dims.halfWidth + 8,
      Math.min(ledge.right - dims.halfWidth - 8, state.x),
    );
    return Math.abs(clampedTargetX - state.x) <= 180;
  });
  if (candidates.length === 0) return null;
  return pick(candidates, rng);
}

function beginDogTrot(
  state: DogPhysicsState,
  scene: ColliderScene,
  temperament: CatTemperament,
  rng: () => number,
  preferredDir?: 1 | -1,
  dims: DogDimensions = getDogDimensions(1),
): void {
  let dir: 1 | -1 = preferredDir ?? (rng() < 0.5 ? 1 : -1);
  if (state.x < dims.edgeMargin + 70) dir = 1;
  if (state.x > scene.width - dims.edgeMargin - 70) dir = -1;
  const speed =
    temperament === 'lively' ? randRange(84, 114, rng) : randRange(48, 68, rng);
  state.facing = dir;
  state.vx = dir * speed;
  state.behavior = 'trot';
  state.stateElapsed = 0;
  state.stateTimer =
    temperament === 'lively'
      ? randRange(2.4, 5.2, rng)
      : randRange(1.5, 3.0, rng);
  state.blockedWall = null;
}

function chooseNextDogGroundedBehavior(
  state: DogPhysicsState,
  scene: ColliderScene,
  options: DogStepOptions,
  rng: () => number,
): void {
  const { mood, allowWallJump, bubbleOpen, isUserTyping } = options;
  const dims = getDogDimensions(options.bodyScale ?? 1);

  if (
    state.behavior === 'reading' ||
    state.behavior === 'grading' ||
    state.behavior === 'mistake_alert'
  ) {
    return;
  }

  // Organic wake-up chain: sleep / nap_together -> stretch_bow -> shake_off -> active!
  if (
    (state.behavior === 'sleep' || state.behavior === 'nap_together') &&
    mood !== 'nap'
  ) {
    state.vx = 0;
    state.behavior = 'stretch_bow';
    state.stateElapsed = 0;
    state.stateTimer = 1.6;
    state.quietSeconds = 0;
    return;
  }

  if (state.behavior === 'stretch_bow') {
    state.vx = 0;
    state.behavior = 'shake_off';
    state.stateElapsed = 0;
    state.stateTimer = 0.72;
    return;
  }

  if (state.behavior === 'land' && rng() < 0.28) {
    state.vx = 0;
    state.behavior = 'shake_off';
    state.stateElapsed = 0;
    state.stateTimer = 0.65;
    return;
  }

  if (mood === 'nap') {
    state.vx = 0;
    state.behavior = 'sleep';
    state.stateElapsed = 0;
    state.stateTimer = randRange(12, 24, rng);
    return;
  }

  if (bubbleOpen) {
    state.vx = 0;
    state.behavior = 'sit';
    state.stateElapsed = 0;
    state.stateTimer = 4.0;
    return;
  }

  const eff = resolveEffectiveTemperament(state, mood, isUserTyping);

  if (eff === 'serene') {
    const roll = rng();
    if (state.quietSeconds > 24 && roll < 0.44) {
      state.vx = 0;
      state.behavior = 'sleep';
      state.stateElapsed = 0;
      state.stateTimer = randRange(10, 20, rng);
      return;
    }
    if (roll < 0.68) {
      state.vx = 0;
      state.behavior = rng() < 0.65 ? 'lie_quiet' : 'sit';
      state.stateElapsed = 0;
      state.stateTimer = randRange(5.5, 11.5, rng);
      return;
    }
    if (roll < 0.8 && !isUserTyping) {
      state.vx = 0;
      state.behavior = 'head_tilt';
      state.stateElapsed = 0;
      state.stateTimer = randRange(2.2, 3.4, rng);
      return;
    }
    if (!isUserTyping) {
      beginDogTrot(state, scene, 'serene', rng, undefined, dims);
      return;
    }
    state.vx = 0;
    state.behavior = 'lie_quiet';
    state.stateElapsed = 0;
    state.stateTimer = 6.0;
    return;
  }

  // Lively phase: trotting patrol, sniffing exploration, curious head-tilt, excited digging, occasional hop
  const roll = rng();
  if (allowWallJump && roll < 0.12) {
    const ledge = chooseDogReachableLedge(state, scene, rng, dims);
    if (ledge) {
      const targetX = Math.max(
        ledge.left + dims.halfWidth + 10,
        Math.min(
          ledge.right - dims.halfWidth - 10,
          state.x + state.facing * 50,
        ),
      );
      state.facing = targetX >= state.x ? 1 : -1;
      state.vx = 0;
      state.behavior = 'crouch';
      state.stateElapsed = 0;
      state.stateTimer = 0.25;
      state.scaleX = 1.15;
      state.scaleY = 0.85;
      state.pendingJump = {
        targetX,
        targetY: ledge.y,
        targetLedgeLabel: ledge.label,
      };
      return;
    }
  }
  if (roll < 0.52) {
    beginDogTrot(state, scene, 'lively', rng, undefined, dims);
  } else if (roll < 0.68) {
    state.vx = 0;
    state.behavior = 'sniff_ground';
    state.stateElapsed = 0;
    state.stateTimer = randRange(2.0, 3.2, rng);
  } else if (roll < 0.78) {
    state.vx = 0;
    state.behavior = 'head_tilt';
    state.stateElapsed = 0;
    state.stateTimer = randRange(1.8, 3.0, rng);
  } else if (roll < 0.85) {
    state.vx = 0;
    state.behavior = 'dig_excited';
    state.stateElapsed = 0;
    state.stateTimer = randRange(1.4, 2.1, rng);
  } else if (roll < 0.93) {
    state.vx = 0;
    state.behavior = 'sit';
    state.stateElapsed = 0;
    state.stateTimer = randRange(2.4, 4.4, rng);
  } else {
    state.vx = 0;
    state.behavior = 'lie_quiet';
    state.stateElapsed = 0;
    state.stateTimer = randRange(3.2, 5.8, rng);
  }
}

export function stepDogPhysics(
  state: DogPhysicsState,
  scene: ColliderScene,
  dt: number,
  options: DogStepOptions,
): DogPhysicsState {
  const rng = options.rng ?? Math.random;
  const clampedDt = Math.min(0.05, Math.max(0.001, dt));
  const dims = getDogDimensions(options.bodyScale ?? 1);

  state.stateElapsed += clampedDt;
  if (state.wallCooldown > 0) {
    state.wallCooldown = Math.max(0, state.wallCooldown - clampedDt);
  }
  if (state.whisperTimer > 0) {
    state.whisperTimer = Math.max(0, state.whisperTimer - clampedDt);
    if (state.whisperTimer === 0) state.whisper = null;
  }

  // Smooth spring recovery for squash & stretch
  const settle = Math.min(1, clampedDt * 12);
  state.scaleX += (1 - state.scaleX) * settle;
  state.scaleY += (1 - state.scaleY) * settle;

  // Temperament oscillation (adaptive alternates lively / serene)
  if (options.mood === 'adaptive') {
    state.temperamentTimer -= clampedDt;
    if (state.temperamentTimer <= 0) {
      state.temperament = state.temperament === 'lively' ? 'serene' : 'lively';
      state.temperamentTimer =
        state.temperament === 'lively'
          ? randRange(22, 38, rng)
          : randRange(36, 62, rng);
    }
  }

  if (state.behavior === 'held') {
    state.dragTiltDeg *= Math.max(0, 1 - clampedDt * 7);
    return state;
  }

  // Mentor active postures stay poised in place
  if (
    state.behavior === 'reading' ||
    state.behavior === 'grading' ||
    state.behavior === 'mistake_alert'
  ) {
    state.vx = 0;
    state.quietSeconds = 0;
    const support = findSupportingLedge(scene, state.x, state.y, 12);
    if (support) {
      state.y = support.y;
      state.currentLedgeId = support.id;
    } else {
      state.currentLedgeId = null;
      state.behavior = 'fall';
      state.vy = 20;
      state.stateElapsed = 0;
    }
    return state;
  }

  // Airborne physics (jump / fall)
  if (state.behavior === 'jump' || state.behavior === 'fall') {
    const prevY = state.y;
    state.vy += DOG_GRAVITY * clampedDt;
    let nextX = state.x + state.vx * clampedDt;
    const nextY = state.y + state.vy * clampedDt;

    if (nextX < dims.edgeMargin) {
      nextX = dims.edgeMargin;
      state.vx = Math.abs(state.vx) * 0.45;
      state.facing = 1;
    } else if (nextX > scene.width - dims.edgeMargin) {
      nextX = scene.width - dims.edgeMargin;
      state.vx = -Math.abs(state.vx) * 0.45;
      state.facing = -1;
    }

    if (state.vy > 0) {
      state.behavior = 'fall';
      let landed: ColliderLedge | null = null;
      for (const ledge of scene.ledges) {
        if (nextX < ledge.left + 14 || nextX > ledge.right - 14) continue;
        if (prevY <= ledge.y + 8 && nextY >= ledge.y) {
          if (!landed || ledge.y < landed.y) landed = ledge;
        }
      }
      if (landed) {
        state.x = nextX;
        state.y = landed.y;
        state.vx = 0;
        state.vy = 0;
        state.currentLedgeId = landed.id;
        state.behavior = 'land';
        state.stateElapsed = 0;
        state.stateTimer = 0.16;
        state.scaleX = 1.18;
        state.scaleY = 0.82;
        state.wallCooldown = 0.65;
        return state;
      }
    }

    const floor = getFloorLedge(scene);
    if (nextY >= floor.y) {
      state.x = clampDogX(nextX, scene.width, dims.edgeMargin);
      state.y = floor.y;
      state.vx = 0;
      state.vy = 0;
      state.currentLedgeId = floor.id;
      state.behavior = 'land';
      state.stateElapsed = 0;
      state.stateTimer = 0.16;
      state.scaleX = 1.18;
      state.scaleY = 0.82;
      return state;
    }

    state.x = nextX;
    state.y = Math.max(scene.topInset + dims.bodyHeight, nextY);
    return state;
  }

  // Crouch -> launch jump
  if (state.behavior === 'crouch') {
    state.stateTimer -= clampedDt;
    if (state.stateTimer <= 0) {
      startDogJumpToPlan(state, scene, dims);
    }
    return state;
  }

  // Play bow -> managed by pet-social, but has safe fallback timer
  if (state.behavior === 'play_bow') {
    state.vx = 0;
    state.stateTimer -= clampedDt;
    if (state.stateTimer <= 0) {
      state.behavior = 'sit';
      state.stateTimer = 2.0;
      state.stateElapsed = 0;
    }
    return state;
  }

  // Look up / blocked bark
  if (state.behavior === 'blocked_bark') {
    state.stateTimer -= clampedDt;
    if (state.stateTimer <= 0) {
      const wall = state.blockedWall;
      const eff = resolveEffectiveTemperament(
        state,
        options.mood,
        options.isUserTyping,
      );
      const jumpChance = !options.allowWallJump
        ? 0
        : eff === 'lively'
          ? 0.36
          : 0.14;
      if (wall && rng() < jumpChance) {
        beginDogCrouchForWall(state, wall, scene, dims);
      } else {
        const awayDir: 1 | -1 = wall && wall.x >= state.x ? -1 : 1;
        state.blockedWall = null;
        state.wallCooldown = 1.2;
        beginDogTrot(state, scene, eff, rng, awayDir, dims);
      }
    }
    return state;
  }

  if (state.behavior === 'look_up') {
    state.vx = 0;
    state.stateTimer -= clampedDt;
    if (state.stateTimer <= 0) {
      chooseNextDogGroundedBehavior(state, scene, options, rng);
    }
    return state;
  }

  // Grounded motion: trot or chase
  if (state.behavior === 'trot' || state.behavior === 'chase') {
    const isChase = state.behavior === 'chase';
    state.quietSeconds = 0;
    state.walkPhase += clampedDt * Math.abs(state.vx) * (isChase ? 0.17 : 0.14);

    if (isChase && state.targetX !== null) {
      const dx = state.targetX - state.x;
      if (Math.abs(dx) > 10) {
        state.facing = dx >= 0 ? 1 : -1;
        state.vx = state.facing * 208;
      }
    }

    const dir: 1 | -1 = state.vx >= 0 ? 1 : -1;
    state.facing = dir;
    const nextX = state.x + state.vx * clampedDt;

    if (nextX <= dims.edgeMargin || nextX >= scene.width - dims.edgeMargin) {
      state.x = clampDogX(nextX, scene.width, dims.edgeMargin);
      state.facing = nextX <= dims.edgeMargin ? 1 : -1;
      if (isChase) {
        state.vx = 0;
        state.behavior = 'look_up';
        state.stateTimer = 1.4;
        state.stateElapsed = 0;
      } else {
        state.vx = state.facing * Math.abs(state.vx);
      }
      return state;
    }

    // Check vertical CSS walls
    if (state.wallCooldown <= 0) {
      const hitWall = findDogBlockingWallAlongStep(
        scene,
        state.x,
        nextX,
        state.y,
        dir,
        dims.halfWidth,
        dims.bodyHeight,
      );
      if (hitWall) {
        state.x = clampDogX(
          hitWall.x - dir * (dims.halfWidth + 1),
          scene.width,
          dims.edgeMargin,
        );
        if (isChase) {
          // Chasing dog brakes at CSS wall and looks across/up!
          state.vx = 0;
          state.blockedWall = hitWall;
          state.behavior = 'look_up';
          state.stateElapsed = 0;
          state.stateTimer = 2.0;
          state.scaleX = 0.92;
          state.scaleY = 1.08;
          setDogWhisper(state, `汪！被${hitWall.label}拦住追不上啦`, 2.4);
          return state;
        }
        const eff = resolveEffectiveTemperament(
          state,
          options.mood,
          options.isUserTyping,
        );
        const directJumpProb = !options.allowWallJump
          ? 0
          : eff === 'lively'
            ? 0.28
            : 0.1;
        if (rng() < directJumpProb) {
          beginDogCrouchForWall(state, hitWall, scene, dims);
        } else {
          beginDogBlockedAtWall(state, hitWall, rng);
        }
        return state;
      }
    }

    // Check supporting ledge continuity
    const currentLedge = scene.ledges.find(
      (l) => l.id === state.currentLedgeId,
    );
    if (
      currentLedge &&
      currentLedge.kind !== 'floor' &&
      (nextX < currentLedge.left + 16 || nextX > currentLedge.right - 16)
    ) {
      if (isChase || rng() < 0.35) {
        state.x = nextX;
        state.currentLedgeId = null;
        state.behavior = 'fall';
        state.vy = -50;
        state.stateElapsed = 0;
        return state;
      }
      state.facing = dir === 1 ? -1 : 1;
      state.vx = state.facing * Math.abs(state.vx);
      return state;
    }

    state.x = nextX;
    state.stateTimer -= clampedDt;
    if (state.stateTimer <= 0) {
      state.targetX = null;
      chooseNextDogGroundedBehavior(state, scene, options, rng);
    }
    return state;
  }

  // Stationary grounded states: sit, lie_quiet, sleep, nap_together, land, petted, praise
  state.vx = 0;
  if (
    state.behavior === 'sit' ||
    state.behavior === 'lie_quiet' ||
    state.behavior === 'sleep' ||
    state.behavior === 'nap_together'
  ) {
    state.quietSeconds += clampedDt;
  }

  // Keep grounded on active ledge
  const support = findSupportingLedge(scene, state.x, state.y, 10);
  if (support) {
    state.y = support.y;
    state.currentLedgeId = support.id;
  } else {
    state.currentLedgeId = null;
    state.behavior = 'fall';
    state.vy = 20;
    state.stateElapsed = 0;
    return state;
  }

  state.stateTimer -= clampedDt;
  if (state.stateTimer <= 0) {
    chooseNextDogGroundedBehavior(state, scene, options, rng);
  }
  return state;
}

export function reactDogToSceneChange(
  state: DogPhysicsState,
  scene: ColliderScene,
  options: {
    allowWallJump: boolean;
    workspaceSwitched?: boolean;
    isUserTyping?: boolean;
    bodyScale?: number;
    rng?: () => number;
  },
): DogPhysicsState {
  const rng = options.rng ?? Math.random;
  const dims = getDogDimensions(options.bodyScale ?? 1);
  if (state.behavior === 'held') return state;

  state.x = clampDogX(state.x, scene.width, dims.edgeMargin);

  if (state.behavior !== 'jump' && state.behavior !== 'fall') {
    const support = findSupportingLedge(scene, state.x, state.y, 12);
    if (support) {
      state.y = support.y;
      state.currentLedgeId = support.id;
    } else {
      state.currentLedgeId = null;
      state.behavior = 'fall';
      state.vx = 0;
      state.vy = 20;
      state.stateElapsed = 0;
      return state;
    }
  }

  const collidingWall = scene.walls.find(
    (wall) =>
      isWallInDogVerticalBand(wall, state.y, dims.bodyHeight) &&
      Math.abs(wall.x - state.x) < dims.halfWidth + 6,
  );
  if (collidingWall) {
    const pushDir: 1 | -1 = state.x <= collidingWall.x ? -1 : 1;
    state.facing = pushDir === -1 ? 1 : -1;
    state.x = clampDogX(
      collidingWall.x + pushDir * (dims.halfWidth + 2),
      scene.width,
      dims.edgeMargin,
    );
    if (options.allowWallJump && rng() < 0.35) {
      beginDogCrouchForWall(state, collidingWall, scene, dims);
    } else {
      beginDogBlockedAtWall(state, collidingWall, rng);
    }
    return state;
  }

  if (
    options.workspaceSwitched &&
    !options.isUserTyping &&
    state.behavior !== 'sleep' &&
    state.behavior !== 'nap_together' &&
    state.behavior !== 'reading' &&
    state.behavior !== 'grading' &&
    state.behavior !== 'mistake_alert' &&
    state.behavior !== 'jump' &&
    state.behavior !== 'fall'
  ) {
    if (state.temperament === 'lively' && rng() < 0.45) {
      beginDogTrot(state, scene, 'lively', rng, undefined, dims);
    } else if (rng() < 0.4) {
      state.vx = 0;
      state.behavior = 'head_tilt';
      state.stateElapsed = 0;
      state.stateTimer = 2.0;
    }
  }

  return state;
}

export function setDogMentorStatus(
  state: DogPhysicsState,
  status: 'idle' | 'reading' | 'grading' | 'alert' | 'praise',
  options?: { bubbleOpen?: boolean; whisper?: string },
): void {
  if (state.behavior === 'held') return;
  if (status === 'reading') {
    state.vx = 0;
    state.behavior = 'reading';
    state.stateElapsed = 0;
    state.quietSeconds = 0;
    setDogWhisper(state, options?.whisper ?? '正在备课读这一页…', 4.5);
    return;
  }
  if (status === 'grading') {
    state.vx = 0;
    state.behavior = 'grading';
    state.stateElapsed = 0;
    state.quietSeconds = 0;
    setDogWhisper(state, options?.whisper ?? '老师正在仔细看你的答案…', 4.5);
    return;
  }
  if (status === 'alert') {
    state.vx = 0;
    state.behavior = 'mistake_alert';
    state.stateElapsed = 0;
    state.scaleX = 0.94;
    state.scaleY = 1.09;
    setDogWhisper(state, options?.whisper ?? '汪！有条学习提醒等你看看~', 5.2);
    return;
  }
  if (status === 'praise') {
    state.vx = 0;
    state.behavior = 'praise';
    state.stateElapsed = 0;
    state.stateTimer = 2.6;
    state.scaleX = 1.08;
    state.scaleY = 0.94;
    setDogWhisper(
      state,
      options?.whisper ?? pick(PRAISE_WHISPERS, Math.random),
      3.4,
    );
    return;
  }
  if (
    state.behavior === 'reading' ||
    state.behavior === 'grading' ||
    state.behavior === 'mistake_alert'
  ) {
    state.behavior = options?.bubbleOpen ? 'sit' : 'lie_quiet';
    state.stateElapsed = 0;
    state.stateTimer = 3.5;
  }
}

export function beginDogDrag(state: DogPhysicsState): void {
  state.behavior = 'held';
  state.vx = 0;
  state.vy = 0;
  state.currentLedgeId = null;
  state.blockedWall = null;
  state.pendingJump = null;
  state.targetX = null;
  state.stateElapsed = 0;
  state.quietSeconds = 0;
  state.scaleX = 0.94;
  state.scaleY = 1.08;
  setDogWhisper(state, '汪呜~ 悬空划水中！', 1.8);
}

export function moveDogDrag(
  state: DogPhysicsState,
  x: number,
  y: number,
  dx: number,
  dt: number,
  scene: ColliderScene,
  bodyScale = 1,
): void {
  const dims = getDogDimensions(bodyScale);
  const safeDt = Math.max(0.008, dt);
  const instVx = dx / safeDt;
  state.vx = state.vx * 0.55 + instVx * 0.45;
  state.x = clampDogX(x, scene.width, dims.edgeMargin);
  state.y = Math.max(
    scene.topInset + dims.bodyHeight,
    Math.min(scene.height - 2, y),
  );
  if (Math.abs(dx) > 1.5) {
    state.facing = dx > 0 ? 1 : -1;
  }
  const targetTilt = Math.max(-22, Math.min(22, -state.vx * 0.026));
  state.dragTiltDeg = state.dragTiltDeg * 0.6 + targetTilt * 0.4;
}

export function releaseDogDrag(
  state: DogPhysicsState,
  scene: ColliderScene,
): void {
  const floor = getFloorLedge(scene);
  const support = findSupportingLedge(scene, state.x, state.y, 10);
  state.dragTiltDeg = 0;
  if (support && Math.abs(state.vx) < 90) {
    state.y = support.y;
    state.vx = 0;
    state.vy = 0;
    state.currentLedgeId = support.id;
    state.behavior = 'land';
    state.stateElapsed = 0;
    state.stateTimer = 0.16;
    state.scaleX = 1.16;
    state.scaleY = 0.84;
    return;
  }
  state.vx = Math.max(-320, Math.min(320, state.vx * 0.32));
  state.vy = state.y >= floor.y - 6 ? -150 : -45;
  state.behavior = 'fall';
  state.currentLedgeId = null;
  state.stateElapsed = 0;
}

export function triggerDogPet(
  state: DogPhysicsState,
  rng: () => number = Math.random,
): void {
  if (
    state.behavior === 'held' ||
    state.behavior === 'jump' ||
    state.behavior === 'fall'
  ) {
    return;
  }
  state.vx = 0;
  const shouldBellyRoll = state.behavior === 'petted' || rng() < 0.35;
  state.behavior = shouldBellyRoll ? 'roll_belly' : 'petted';
  state.stateElapsed = 0;
  state.stateTimer = shouldBellyRoll ? 2.8 : 2.0;
  state.quietSeconds = 0;
  state.scaleX = 1.07;
  state.scaleY = 0.94;
  setDogWhisper(
    state,
    shouldBellyRoll ? '翻肚皮求挠挠汪~ 🐾' : pick(PET_WHISPERS, rng),
    2.5,
  );
}

export function triggerDogAction(
  state: DogPhysicsState,
  action:
    | 'sniff_ground'
    | 'head_tilt'
    | 'stretch_bow'
    | 'shake_off'
    | 'roll_belly'
    | 'dig_excited'
    | 'spin_happy',
): void {
  if (
    state.behavior === 'held' ||
    state.behavior === 'jump' ||
    state.behavior === 'fall'
  ) {
    return;
  }
  state.vx = 0;
  state.behavior = action;
  state.stateElapsed = 0;
  state.quietSeconds = 0;
  if (action === 'sniff_ground') {
    state.stateTimer = 2.8;
    setDogWhisper(state, '嗅嗅…这里有没有藏 bug 汪？', 2.4);
  } else if (action === 'head_tilt') {
    state.stateTimer = 2.6;
    setDogWhisper(state, '歪头认真听讲中汪~', 2.2);
  } else if (action === 'stretch_bow') {
    state.stateTimer = 1.7;
    setDogWhisper(state, '伸个大懒腰继续带学！', 2.1);
  } else if (action === 'shake_off') {
    state.stateTimer = 0.85;
    setDogWhisper(state, '呼噜呼噜抖抖毛！', 1.8);
  } else if (action === 'roll_belly') {
    state.stateTimer = 3.0;
    setDogWhisper(state, '翻肚皮求摸摸汪~ 🐾', 2.6);
  } else if (action === 'dig_excited') {
    state.stateTimer = 2.0;
    setDogWhisper(state, '小碎步预备！冲呀汪！', 2.1);
  } else {
    state.stateTimer = 2.4;
    setDogWhisper(state, '开心转圈圈撒花 🌟', 2.4);
  }
}

export function triggerDogPraise(
  state: DogPhysicsState,
  whisper?: string,
): void {
  setDogMentorStatus(state, 'praise', { whisper });
}

export function triggerDogPlayfulHop(
  state: DogPhysicsState,
  scene: ColliderScene,
  allowWallJump: boolean,
  bodyScale = 1,
): void {
  const dims = getDogDimensions(bodyScale);
  if (
    state.behavior === 'held' ||
    state.behavior === 'jump' ||
    state.behavior === 'fall'
  ) {
    return;
  }
  state.quietSeconds = 0;
  if (allowWallJump && scene.walls.length > 0) {
    const nearestWall = [...scene.walls]
      .filter((w) => isWallInDogVerticalBand(w, state.y, dims.bodyHeight))
      .sort((a, b) => Math.abs(a.x - state.x) - Math.abs(b.x - state.x))[0];
    if (nearestWall && Math.abs(nearestWall.x - state.x) < 220) {
      state.facing = nearestWall.x >= state.x ? 1 : -1;
      beginDogCrouchForWall(state, nearestWall, scene, dims);
      return;
    }
  }
  const hopDir: 1 | -1 =
    state.x > scene.width * 0.72
      ? -1
      : state.x < scene.width * 0.28
        ? 1
        : state.facing;
  const targetX = clampDogX(
    state.x + hopDir * 110,
    scene.width,
    dims.edgeMargin,
  );
  const landing = findLedgeBelow(scene, targetX, state.y - 10);
  state.facing = hopDir;
  state.vx = 0;
  state.behavior = 'crouch';
  state.stateElapsed = 0;
  state.stateTimer = 0.22;
  state.scaleX = 1.15;
  state.scaleY = 0.85;
  state.pendingJump = { targetX, targetY: landing.y };
}
