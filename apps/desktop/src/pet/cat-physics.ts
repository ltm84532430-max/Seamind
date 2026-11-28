import type {
  CatMoodMode,
  CatPhysicsState,
  CatTemperament,
  ColliderLedge,
  ColliderScene,
  ColliderWall,
} from './cat-pet-types';

export const CAT_BODY_WIDTH = 64;
export const CAT_BODY_HEIGHT = 52;
export const CAT_HALF_WIDTH = 26;
export const CAT_GRAVITY = 1520;
export const CAT_EDGE_MARGIN = 34;

export interface CatDimensions {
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

export function getCatDimensions(bodyScale = 1): CatDimensions {
  const s = Math.max(0.5, Math.min(1.25, bodyScale));
  return {
    bodyWidth: Math.round(CAT_BODY_WIDTH * s),
    bodyHeight: Math.round(CAT_BODY_HEIGHT * s),
    spriteWidth: Math.round(68 * s),
    spriteHeight: Math.round(56 * s),
    halfWidth: Math.round(CAT_HALF_WIDTH * s),
    edgeMargin: Math.round(CAT_EDGE_MARGIN * s),
    shadowWidth: Math.round(44 * s),
    headOffsetX: Math.round(12 * s),
    headOffsetY: Math.round(30 * s),
  };
}

export interface CatStepOptions {
  mood: CatMoodMode;
  allowWallJump: boolean;
  bubbleOpen: boolean;
  isUserTyping?: boolean;
  bodyScale?: number;
  rng?: () => number;
}

const BLOCKED_WHISPERS = [
  (label: string) => `被${label}挡住啦`,
  (label: string) => `拍拍${label}…过不去喵`,
  (label: string) => `${label}好结实`,
];

const JUMP_WALL_WHISPERS = [
  (label: string) => `跳过${label}！`,
  (label: string) => `轻盈翻过${label}~`,
  (label: string) => `咻——跨过${label}`,
];

const LEDGE_WHISPERS = [
  (label: string) => `跳上${label}巡视~`,
  (label: string) => `${label}视野不错喵`,
];

const PET_WHISPERS = [
  '呼噜呼噜~',
  '蹭蹭手心 🐾',
  '好舒服喵~',
  '随时帮你看这页',
];

function randRange(min: number, max: number, rng: () => number): number {
  return min + (max - min) * rng();
}

function pick<T>(items: readonly T[], rng: () => number): T {
  return items[Math.min(items.length - 1, Math.floor(rng() * items.length))];
}

function clampX(
  x: number,
  width: number,
  edgeMargin = CAT_EDGE_MARGIN,
): number {
  const margin = Math.min(edgeMargin, width * 0.2);
  return Math.max(margin, Math.min(width - margin, x));
}

export function getFloorLedge(scene: ColliderScene): ColliderLedge {
  return (
    scene.ledges.find((l) => l.kind === 'floor') ?? {
      id: 'viewport-floor',
      left: 0,
      right: scene.width,
      y: Math.max(scene.topInset + 80, scene.height - 3),
      label: '窗口底边',
      kind: 'floor',
    }
  );
}

/** Finds the highest ledge directly beneath `(x, y)` (closest surface below feet). */
export function findLedgeBelow(
  scene: ColliderScene,
  x: number,
  y: number,
  toleranceAbove = 6,
): ColliderLedge {
  let best: ColliderLedge | null = null;
  for (const ledge of scene.ledges) {
    if (x < ledge.left + 12 || x > ledge.right - 12) continue;
    if (ledge.y < y - toleranceAbove) continue;
    if (!best || ledge.y < best.y) {
      best = ledge;
    }
  }
  return best ?? getFloorLedge(scene);
}

/** Finds a ledge the cat is currently standing on (exact y match within tolerance). */
export function findSupportingLedge(
  scene: ColliderScene,
  x: number,
  y: number,
  tolerance = 8,
): ColliderLedge | null {
  let best: ColliderLedge | null = null;
  for (const ledge of scene.ledges) {
    if (x < ledge.left + 10 || x > ledge.right - 10) continue;
    if (Math.abs(ledge.y - y) <= tolerance) {
      if (!best || Math.abs(ledge.y - y) < Math.abs(best.y - y)) {
        best = ledge;
      }
    }
  }
  return best;
}

/** Checks if a vertical wall overlaps the cat's vertical body band. */
export function isWallInVerticalBand(
  wall: ColliderWall,
  feetY: number,
  bodyHeight = CAT_BODY_HEIGHT,
): boolean {
  const headY = feetY - bodyHeight + 6;
  return wall.top < feetY - 6 && wall.bottom > headY;
}

/** Finds the nearest vertical wall strictly ahead of `x` along `dir` up to `nextX`. */
export function findBlockingWallAlongStep(
  scene: ColliderScene,
  fromX: number,
  toX: number,
  feetY: number,
  dir: 1 | -1,
  halfWidth = CAT_HALF_WIDTH,
  bodyHeight = CAT_BODY_HEIGHT,
): ColliderWall | null {
  let matched: ColliderWall | null = null;
  for (const wall of scene.walls) {
    if (!isWallInVerticalBand(wall, feetY, bodyHeight)) continue;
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

/** Computes parabolic launch velocity `(vx, vy)` from `(x0, y0)` to `(x1, y1)` with desired arc apex clearance. */
export function computeParabolicLaunch(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  extraArcHeight = 76,
): { vx: number; vy: number } {
  const apexY = Math.min(y0, y1) - Math.max(36, extraArcHeight);
  const rise = Math.max(24, y0 - apexY);
  const fall = Math.max(12, y1 - apexY);
  const vy = -Math.sqrt(2 * CAT_GRAVITY * rise);
  const tUp = Math.abs(vy) / CAT_GRAVITY;
  const tDown = Math.sqrt((2 * fall) / CAT_GRAVITY);
  const totalTime = Math.max(0.26, tUp + tDown);
  const vx = (x1 - x0) / totalTime;
  return { vx, vy };
}

function setWhisper(
  state: CatPhysicsState,
  text: string | null,
  duration = 2.4,
): void {
  state.whisper = text;
  state.whisperTimer = text ? duration : 0;
}

function resolveEffectiveTemperament(
  state: CatPhysicsState,
  mood: CatMoodMode,
): CatTemperament {
  if (mood === 'playful') return 'lively';
  if (mood === 'calm' || mood === 'nap') return 'serene';
  return state.temperament;
}

export function createInitialCatPhysicsState(
  scene: ColliderScene,
  xRatio = 0.78,
  rng: () => number = Math.random,
): CatPhysicsState {
  const floor = getFloorLedge(scene);
  const startX = clampX(scene.width * xRatio, scene.width);
  const support = findLedgeBelow(scene, startX, floor.y - 4);
  return {
    x: startX,
    y: support.y,
    vx: 0,
    vy: 0,
    facing: startX > scene.width * 0.5 ? -1 : 1,
    behavior: 'sit',
    stateTimer: randRange(3.2, 6.4, rng),
    stateElapsed: 0,
    temperament: rng() < 0.52 ? 'lively' : 'serene',
    temperamentTimer: randRange(24, 46, rng),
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
  };
}

function startJumpToPlan(
  state: CatPhysicsState,
  scene: ColliderScene,
  dims: CatDimensions = getCatDimensions(1),
): void {
  const plan = state.pendingJump;
  state.pendingJump = null;
  if (!plan) {
    state.behavior = 'sit';
    state.stateTimer = 2.5;
    state.stateElapsed = 0;
    return;
  }
  const targetX = clampX(plan.targetX, scene.width, dims.edgeMargin);
  const targetY = Math.max(scene.topInset + dims.bodyHeight + 4, plan.targetY);
  const arcClearance = plan.clearWallLabel ? 86 : 64;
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
  state.scaleX = 0.9;
  state.scaleY = 1.12;
  if (plan.clearWallLabel) {
    setWhisper(
      state,
      pick(JUMP_WALL_WHISPERS, Math.random)(plan.clearWallLabel),
      2.2,
    );
  } else if (plan.targetLedgeLabel) {
    setWhisper(
      state,
      pick(LEDGE_WHISPERS, Math.random)(plan.targetLedgeLabel),
      2.2,
    );
  }
}

function chooseReachableOverheadLedge(
  state: CatPhysicsState,
  scene: ColliderScene,
  rng: () => number,
  dims: CatDimensions = getCatDimensions(1),
): ColliderLedge | null {
  const candidates = scene.ledges.filter((ledge) => {
    if (ledge.id === state.currentLedgeId || ledge.kind === 'floor')
      return false;
    const verticalDiff = state.y - ledge.y;
    if (verticalDiff < 48 || verticalDiff > 190) return false;
    const clampedTargetX = Math.max(
      ledge.left + dims.halfWidth + 8,
      Math.min(ledge.right - dims.halfWidth - 8, state.x + state.facing * 75),
    );
    if (clampedTargetX < ledge.left + 16 || clampedTargetX > ledge.right - 16) {
      return false;
    }
    return Math.abs(clampedTargetX - state.x) <= 220;
  });
  if (candidates.length === 0) return null;
  return pick(candidates, rng);
}

function beginWalk(
  state: CatPhysicsState,
  scene: ColliderScene,
  temperament: CatTemperament,
  rng: () => number,
  forcedDir?: 1 | -1,
): void {
  const dir: 1 | -1 =
    forcedDir ??
    (state.x < 110
      ? 1
      : state.x > scene.width - 110
        ? -1
        : rng() < 0.5
          ? 1
          : -1);
  const speed =
    temperament === 'lively' ? randRange(92, 128, rng) : randRange(48, 68, rng);
  state.facing = dir;
  state.vx = dir * speed;
  state.vy = 0;
  state.behavior = 'walk';
  state.stateElapsed = 0;
  state.stateTimer =
    temperament === 'lively'
      ? randRange(2.4, 5.2, rng)
      : randRange(1.8, 3.6, rng);
  state.blockedWall = null;
}

function beginCrouchForWall(
  state: CatPhysicsState,
  wall: ColliderWall,
  scene: ColliderScene,
  dims: CatDimensions = getCatDimensions(1),
): void {
  const dir: 1 | -1 = state.facing;
  const landingX = clampX(
    wall.x + dir * (dims.halfWidth + 46),
    scene.width,
    dims.edgeMargin,
  );
  const landingLedge = findLedgeBelow(scene, landingX, state.y - 8);
  state.vx = 0;
  state.vy = 0;
  state.behavior = 'crouch';
  state.stateElapsed = 0;
  state.stateTimer = 0.24;
  state.scaleX = 1.14;
  state.scaleY = 0.84;
  state.blockedWall = null;
  state.lastCrossedWallId = wall.id;
  state.wallCooldown = 0.9;
  state.pendingJump = {
    targetX: landingX,
    targetY: landingLedge.y,
    clearWallLabel: wall.label,
  };
}

function beginBlockedAtWall(
  state: CatPhysicsState,
  wall: ColliderWall,
  rng: () => number,
  dims: CatDimensions = getCatDimensions(1),
): void {
  state.x = wall.x - state.facing * dims.halfWidth;
  state.vx = 0;
  state.vy = 0;
  state.behavior = 'blocked';
  state.stateElapsed = 0;
  state.stateTimer = randRange(1.05, 1.65, rng);
  state.blockedWall = wall;
  state.scaleX = 0.94;
  state.scaleY = 1.05;
  setWhisper(state, pick(BLOCKED_WHISPERS, rng)(wall.label), 2.1);
}

/**
 * Advances the cat physics and AI state machine by `dt` seconds (clamped <= 0.05s).
 */
export function stepCatPhysics(
  state: CatPhysicsState,
  scene: ColliderScene,
  rawDt: number,
  options: CatStepOptions,
): CatPhysicsState {
  const dt = Math.min(0.05, Math.max(0.001, rawDt));
  const rng = options.rng ?? Math.random;
  const dims = getCatDimensions(options.bodyScale ?? 1);

  state.stateElapsed += dt;
  if (state.wallCooldown > 0) {
    state.wallCooldown = Math.max(0, state.wallCooldown - dt);
  }
  if (state.whisperTimer > 0) {
    state.whisperTimer = Math.max(0, state.whisperTimer - dt);
    if (state.whisperTimer === 0) state.whisper = null;
  }

  // Smoothly relax squash/stretch back toward (1, 1) except during active crouch
  if (state.behavior !== 'crouch') {
    const relax = Math.min(1, dt * 11);
    state.scaleX += (1 - state.scaleX) * relax;
    state.scaleY += (1 - state.scaleY) * relax;
  }

  // Organic lively <-> serene temperament cycling in 'adaptive' mode
  if (options.mood === 'adaptive') {
    state.temperamentTimer -= dt;
    if (state.temperamentTimer <= 0) {
      state.temperament = state.temperament === 'lively' ? 'serene' : 'lively';
      state.temperamentTimer =
        state.temperament === 'lively'
          ? randRange(18, 34, rng)
          : randRange(24, 48, rng);
    }
  }
  const temperament = options.isUserTyping
    ? 'serene'
    : resolveEffectiveTemperament(state, options.mood);

  // Held by user drag: only damp tilt slightly if stationary
  if (state.behavior === 'held') {
    state.dragTiltDeg *= Math.max(0, 1 - dt * 8);
    return state;
  }

  // Actively running Agent tools or waiting for approval/unread reply: stay poised in place
  if (state.behavior === 'working' || state.behavior === 'alert') {
    state.vx = 0;
    state.quietSeconds = 0;
    return state;
  }

  // When bubble popover is open, cat settles politely in 'sit', 'loaf', or 'petted'
  if (
    options.bubbleOpen &&
    state.behavior !== 'jump' &&
    state.behavior !== 'fall' &&
    state.behavior !== 'land' &&
    state.behavior !== 'petted' &&
    state.behavior !== 'chase_tail'
  ) {
    state.vx = 0;
    state.behavior = 'sit';
    state.stateTimer = 2;
    return state;
  }

  // Forced nap mode: settle into sleep smoothly
  if (
    options.mood === 'nap' &&
    state.behavior !== 'sleep' &&
    state.behavior !== 'jump' &&
    state.behavior !== 'fall' &&
    state.behavior !== 'land'
  ) {
    state.vx = 0;
    state.behavior = 'sleep';
    state.stateElapsed = 0;
    state.stateTimer = 999;
    return state;
  }

  // Airborne physics (jump & fall)
  if (state.behavior === 'jump' || state.behavior === 'fall') {
    const prevY = state.y;
    const prevX = state.x;
    state.vy += CAT_GRAVITY * dt;
    let nextX = state.x + state.vx * dt;
    const nextY = state.y + state.vy * dt;

    // Bounce gently off viewport horizontal boundaries
    if (nextX < dims.edgeMargin) {
      nextX = dims.edgeMargin;
      state.vx = Math.abs(state.vx) * 0.45;
      state.facing = 1;
    } else if (nextX > scene.width - dims.edgeMargin) {
      nextX = scene.width - dims.edgeMargin;
      state.vx = -Math.abs(state.vx) * 0.45;
      state.facing = -1;
    }

    // If wall jumping is disabled and cat is tossed/falling into a tall wall, bonk gently off it
    if (!options.allowWallJump && Math.abs(state.vx) > 10) {
      const dir: 1 | -1 = state.vx > 0 ? 1 : -1;
      const hitWall = findBlockingWallAlongStep(
        scene,
        prevX,
        nextX,
        Math.min(prevY, nextY),
        dir,
        dims.halfWidth,
        dims.bodyHeight,
      );
      if (hitWall) {
        nextX = hitWall.x - dir * dims.halfWidth;
        state.vx = -state.vx * 0.35;
        setWhisper(state, `咚！撞到${hitWall.label}`, 1.8);
      }
    }

    state.x = nextX;
    state.y = Math.max(scene.topInset + dims.bodyHeight * 0.65, nextY);

    // Check landing on any ledge crossed while descending
    if (state.vy >= 0) {
      let landed: ColliderLedge | null = null;
      for (const ledge of scene.ledges) {
        if (state.x < ledge.left + 10 || state.x > ledge.right - 10) continue;
        if (prevY <= ledge.y + 8 && state.y >= ledge.y) {
          if (!landed || ledge.y < landed.y) {
            landed = ledge;
          }
        }
      }
      const floor = getFloorLedge(scene);
      if (!landed && state.y >= floor.y) {
        landed = floor;
      }
      if (landed) {
        state.y = landed.y;
        state.vx = 0;
        state.vy = 0;
        state.currentLedgeId = landed.id;
        state.behavior = 'land';
        state.stateElapsed = 0;
        state.stateTimer = 0.14;
        state.scaleX = 1.16;
        state.scaleY = 0.84;
      }
    }
    return state;
  }

  // Landing squash recovery -> occasional knead when perching on an elevated card!
  if (state.behavior === 'land') {
    state.stateTimer -= dt;
    if (state.stateTimer <= 0) {
      const onCard =
        state.currentLedgeId !== null &&
        state.currentLedgeId !== 'viewport-floor';
      state.behavior = onCard && rng() < 0.38 ? 'knead' : 'sit';
      state.stateElapsed = 0;
      state.stateTimer =
        state.behavior === 'knead'
          ? randRange(2.2, 3.4, rng)
          : temperament === 'lively'
            ? randRange(1.4, 3.2, rng)
            : randRange(4.0, 8.0, rng);
    }
    return state;
  }

  // Crouch anticipation before launch
  if (state.behavior === 'crouch') {
    state.stateTimer -= dt;
    if (state.stateTimer <= 0) {
      startJumpToPlan(state, scene, dims);
    }
    return state;
  }

  // Playful pounce-stalk wiggle -> nimble forward micro-hop!
  if (state.behavior === 'pounce_stalk') {
    state.vx = 0;
    state.stateTimer -= dt;
    if (state.stateTimer <= 0) {
      const pounceTargetX = clampX(
        state.x + state.facing * randRange(52, 86, rng),
        scene.width,
        dims.edgeMargin,
      );
      const landing = findLedgeBelow(scene, pounceTargetX, state.y - 8);
      state.pendingJump = { targetX: pounceTargetX, targetY: landing.y };
      startJumpToPlan(state, scene, dims);
    }
    return state;
  }

  // Organic transitional micro-actions: stretch, yawn, head_tilt, knead, chase_tail, petted
  if (
    state.behavior === 'petted' ||
    state.behavior === 'stretch' ||
    state.behavior === 'yawn' ||
    state.behavior === 'head_tilt' ||
    state.behavior === 'knead' ||
    state.behavior === 'chase_tail'
  ) {
    state.vx = 0;
    state.stateTimer -= dt;
    if (state.stateTimer <= 0) {
      if (state.behavior === 'yawn') {
        // Yawn flows organically into cozy loaf or sleep
        state.behavior = rng() < 0.6 ? 'sleep' : 'loaf';
        state.stateElapsed = 0;
        state.stateTimer =
          state.behavior === 'sleep'
            ? randRange(16, 32, rng)
            : randRange(8, 16, rng);
      } else if (state.behavior === 'petted' && rng() < 0.35) {
        // Happy purring flows into gentle paw kneading
        state.behavior = 'knead';
        state.stateElapsed = 0;
        state.stateTimer = randRange(2.0, 3.2, rng);
      } else if (state.behavior === 'stretch') {
        state.behavior = 'sit';
        state.stateElapsed = 0;
        state.stateTimer = randRange(1.4, 2.8, rng);
        state.quietSeconds = 0;
      } else {
        state.behavior = options.isUserTyping ? 'loaf' : 'sit';
        state.stateElapsed = 0;
        state.stateTimer = randRange(2.6, 5.4, rng);
      }
    }
    return state;
  }

  // Blocked at CSS wall: paws gently at border, then either turns back or decides to vault over!
  if (state.behavior === 'blocked') {
    state.stateTimer -= dt;
    if (state.stateTimer <= 0) {
      const wall = state.blockedWall;
      const retryJumpChance =
        options.allowWallJump && wall
          ? temperament === 'lively'
            ? 0.45
            : 0.2
          : 0;
      if (wall && rng() < retryJumpChance) {
        beginCrouchForWall(state, wall, scene, dims);
      } else {
        const reverseDir: 1 | -1 = state.facing === 1 ? -1 : 1;
        beginWalk(state, scene, temperament, rng, reverseDir);
      }
    }
    return state;
  }

  // Walking along current ledge/floor
  if (state.behavior === 'walk') {
    state.quietSeconds = 0;
    const prevX = state.x;
    const nextX = state.x + state.vx * dt;
    const dir: 1 | -1 = state.vx >= 0 ? 1 : -1;
    state.facing = dir;
    state.walkPhase += dt * (Math.abs(state.vx) * 0.14);

    // 1. Check viewport horizontal edge
    if (nextX <= dims.edgeMargin || nextX >= scene.width - dims.edgeMargin) {
      state.x = clampX(nextX, scene.width, dims.edgeMargin);
      state.facing = dir === 1 ? -1 : 1;
      state.vx = 0;
      state.behavior = 'sit';
      state.stateElapsed = 0;
      state.stateTimer =
        temperament === 'lively'
          ? randRange(1.5, 3.5, rng)
          : randRange(4.0, 8.5, rng);
      return state;
    }

    // 2. Check vertical CSS wall barrier!
    const blockingWall = findBlockingWallAlongStep(
      scene,
      prevX,
      nextX,
      state.y,
      dir,
      dims.halfWidth,
      dims.bodyHeight,
    );
    if (
      blockingWall &&
      !(state.wallCooldown > 0 && state.lastCrossedWallId === blockingWall.id)
    ) {
      const jumpProb = !options.allowWallJump
        ? 0
        : temperament === 'lively'
          ? 0.58
          : 0.28;
      if (rng() < jumpProb) {
        state.x = blockingWall.x - dir * (dims.halfWidth + 6);
        beginCrouchForWall(state, blockingWall, scene, dims);
      } else {
        beginBlockedAtWall(state, blockingWall, rng, dims);
      }
      return state;
    }

    state.x = nextX;

    // 3. Check if walked off an elevated ledge -> natural gravity drop!
    const support = findSupportingLedge(scene, state.x, state.y);
    if (!support) {
      state.currentLedgeId = null;
      state.behavior = 'fall';
      state.vx *= 0.65;
      state.vy = 20;
      state.stateElapsed = 0;
      return state;
    }
    state.y = support.y;
    state.currentLedgeId = support.id;

    // 4. End of walk segment -> settle into diverse idle poses, pounce-stalk, or leap onto an overhead card
    state.stateTimer -= dt;
    if (state.stateTimer <= 0) {
      const overheadLedge =
        temperament === 'lively' && options.allowWallJump && rng() < 0.34
          ? chooseReachableOverheadLedge(state, scene, rng, dims)
          : null;
      if (overheadLedge) {
        const targetX = Math.max(
          overheadLedge.left + dims.halfWidth + 10,
          Math.min(
            overheadLedge.right - dims.halfWidth - 10,
            state.x + state.facing * 56,
          ),
        );
        state.vx = 0;
        state.behavior = 'crouch';
        state.stateElapsed = 0;
        state.stateTimer = 0.24;
        state.scaleX = 1.14;
        state.scaleY = 0.84;
        state.pendingJump = {
          targetX,
          targetY: overheadLedge.y,
          targetLedgeLabel: overheadLedge.label,
        };
      } else {
        state.vx = 0;
        const postRoll = rng();
        if (options.isUserTyping) {
          state.behavior = 'loaf';
          state.stateTimer = randRange(7.0, 14.0, rng);
        } else if (temperament === 'lively' && postRoll < 0.18) {
          state.behavior = 'pounce_stalk';
          state.stateTimer = randRange(0.9, 1.3, rng);
        } else if (postRoll < 0.36) {
          state.behavior = 'groom';
          state.stateTimer = randRange(2.4, 4.6, rng);
        } else if (postRoll < 0.5) {
          state.behavior = 'head_tilt';
          state.stateTimer = randRange(1.8, 3.0, rng);
        } else if (postRoll < 0.64) {
          state.behavior = 'loaf';
          state.stateTimer = randRange(4.0, 8.5, rng);
        } else {
          state.behavior = 'sit';
          state.stateTimer =
            temperament === 'lively'
              ? randRange(2.2, 4.6, rng)
              : randRange(5.0, 10.5, rng);
        }
        state.stateElapsed = 0;
      }
    }
    return state;
  }

  // Quiet idle states: 'sit', 'loaf', 'groom', 'sleep'
  state.quietSeconds += dt;
  state.stateTimer -= dt;

  // Gently tuck into ultra-compact cat-loaf while the user is actively typing
  if (
    options.isUserTyping &&
    state.behavior !== 'loaf' &&
    state.behavior !== 'sleep' &&
    state.stateTimer <= 0
  ) {
    state.vx = 0;
    state.behavior = 'loaf';
    state.stateElapsed = 0;
    state.stateTimer = randRange(8.0, 14.0, rng);
    return state;
  }

  if (state.behavior === 'sleep') {
    if (temperament === 'lively' && state.stateTimer <= 0) {
      // Organic wake-up chain: sleep -> big cat yoga stretch -> sit!
      state.behavior = 'stretch';
      state.stateElapsed = 0;
      state.stateTimer = 1.75;
      state.quietSeconds = 0;
    }
    return state;
  }

  if (state.stateTimer <= 0) {
    // Organic sleep transition: serene quiet -> yawn -> loaf/sleep
    if (temperament === 'serene' && state.quietSeconds > 22 && rng() < 0.55) {
      state.behavior = 'yawn';
      state.stateElapsed = 0;
      state.stateTimer = 1.5;
      return state;
    }
    const walkChance = options.isUserTyping
      ? 0
      : temperament === 'lively'
        ? 0.62
        : 0.34;
    const roll = rng();
    if (roll < walkChance) {
      if (state.behavior === 'loaf' && rng() < 0.5) {
        state.behavior = 'stretch';
        state.stateElapsed = 0;
        state.stateTimer = 1.6;
      } else {
        beginWalk(state, scene, temperament, rng);
      }
    } else if (temperament === 'lively' && roll < walkChance + 0.1) {
      state.behavior = 'chase_tail';
      state.stateElapsed = 0;
      state.stateTimer = randRange(1.5, 2.3, rng);
    } else if (roll < walkChance + 0.24) {
      state.behavior = 'loaf';
      state.stateElapsed = 0;
      state.stateTimer = randRange(5.0, 10.5, rng);
    } else if (roll < walkChance + 0.34) {
      state.behavior = 'knead';
      state.stateElapsed = 0;
      state.stateTimer = randRange(2.2, 3.6, rng);
    } else {
      state.behavior = state.behavior === 'groom' ? 'sit' : 'groom';
      state.stateElapsed = 0;
      state.stateTimer =
        temperament === 'lively'
          ? randRange(2.0, 4.2, rng)
          : randRange(4.5, 9.5, rng);
    }
  }

  return state;
}

/**
 * Reacts naturally when the user switches workspace or resizes CSS panels:
 * - If a new CSS wall appeared right on top of the cat -> either get blocked against it or leap across!
 * - If the ledge beneath the cat disappeared -> gracefully drop to the next surface below.
 */
export function reactCatToSceneChange(
  state: CatPhysicsState,
  scene: ColliderScene,
  options: {
    allowWallJump: boolean;
    workspaceSwitched?: boolean;
    bodyScale?: number;
    rng?: () => number;
  },
): CatPhysicsState {
  const rng = options.rng ?? Math.random;
  const dims = getCatDimensions(options.bodyScale ?? 1);
  if (state.behavior === 'held') return state;

  state.x = clampX(state.x, scene.width, dims.edgeMargin);

  // Check if standing on an active ledge; if not, fall cleanly onto one below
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

  // Check if a newly rendered CSS wall intersects the cat's body
  const collidingWall = scene.walls.find(
    (wall) =>
      isWallInVerticalBand(wall, state.y, dims.bodyHeight) &&
      Math.abs(wall.x - state.x) < dims.halfWidth + 6,
  );
  if (collidingWall) {
    const pushDir: 1 | -1 = state.x <= collidingWall.x ? -1 : 1;
    state.facing = pushDir === -1 ? 1 : -1;
    state.x = clampX(
      collidingWall.x + pushDir * (dims.halfWidth + 2),
      scene.width,
      dims.edgeMargin,
    );
    if (options.allowWallJump && rng() < 0.5) {
      beginCrouchForWall(state, collidingWall, scene, dims);
    } else {
      beginBlockedAtWall(state, collidingWall, rng, dims);
    }
    return state;
  }

  // When switching workspaces while awake, occasionally do a subtle acknowledgement stroll/head-tilt
  if (
    options.workspaceSwitched &&
    state.behavior !== 'sleep' &&
    state.behavior !== 'working' &&
    state.behavior !== 'alert' &&
    state.behavior !== 'jump' &&
    state.behavior !== 'fall'
  ) {
    if (state.temperament === 'lively' && rng() < 0.5) {
      beginWalk(state, scene, 'lively', rng);
    } else if (rng() < 0.45) {
      state.vx = 0;
      state.behavior = 'head_tilt';
      state.stateElapsed = 0;
      state.stateTimer = 2.0;
    }
  }

  return state;
}

/** Synchronizes the cat's physical posture & whisper with the live Agent session lifecycle. */
export function setCatAgentStatus(
  state: CatPhysicsState,
  status: 'idle' | 'working' | 'approval' | 'done' | 'error',
  options?: { bubbleOpen?: boolean; whisper?: string },
): void {
  if (state.behavior === 'held') return;
  const bubbleOpen = Boolean(options?.bubbleOpen);

  if (status === 'working') {
    state.vx = 0;
    state.blockedWall = null;
    state.pendingJump = null;
    state.behavior = 'working';
    state.stateElapsed = 0;
    state.quietSeconds = 0;
    setWhisper(state, options?.whisper ?? '正在分析当前页面…', 4.5);
    return;
  }

  if (status === 'approval') {
    state.vx = 0;
    state.behavior = 'alert';
    state.stateElapsed = 0;
    state.scaleX = 0.94;
    state.scaleY = 1.08;
    setWhisper(state, options?.whisper ?? '有写入提案等你确认喵~', 4.2);
    return;
  }

  if (status === 'done') {
    state.vx = 0;
    if (bubbleOpen) {
      state.behavior = 'petted';
      state.stateElapsed = 0;
      state.stateTimer = 1.2;
      setWhisper(state, options?.whisper ?? '分析完成啦~', 2.0);
    } else {
      state.behavior = 'alert';
      state.stateElapsed = 0;
      state.scaleX = 0.94;
      state.scaleY = 1.08;
      setWhisper(state, options?.whisper ?? '分析完成啦，点我查看~', 5.0);
    }
    return;
  }

  if (status === 'error') {
    state.vx = 0;
    state.behavior = bubbleOpen ? 'sit' : 'alert';
    state.stateElapsed = 0;
    state.stateTimer = 2.6;
    setWhisper(state, options?.whisper ?? '刚刚遇到点异常喵', 3.4);
    return;
  }

  // status === 'idle' (clear working/alert when user opens bubble or dismisses)
  if (state.behavior === 'working' || state.behavior === 'alert') {
    state.behavior = 'sit';
    state.stateElapsed = 0;
    state.stateTimer = 3.2;
  }
}

/** User grabs the cat by the scruff */
export function beginCatDrag(state: CatPhysicsState): void {
  state.behavior = 'held';
  state.vx = 0;
  state.vy = 0;
  state.currentLedgeId = null;
  state.blockedWall = null;
  state.pendingJump = null;
  state.stateElapsed = 0;
  state.quietSeconds = 0;
  state.scaleX = 0.94;
  state.scaleY = 1.08;
  setWhisper(state, '喵呜~ 拎高高啦', 1.6);
}

/** Updates held cat position & spring sway angle while dragging */
export function moveCatDrag(
  state: CatPhysicsState,
  x: number,
  y: number,
  dx: number,
  dt: number,
  scene: ColliderScene,
  bodyScale = 1,
): void {
  const dims = getCatDimensions(bodyScale);
  const safeDt = Math.max(0.008, dt);
  const instVx = dx / safeDt;
  state.vx = state.vx * 0.55 + instVx * 0.45;
  state.x = clampX(x, scene.width, dims.edgeMargin);
  state.y = Math.max(
    scene.topInset + dims.bodyHeight,
    Math.min(scene.height - 2, y),
  );
  if (Math.abs(dx) > 1.5) {
    state.facing = dx > 0 ? 1 : -1;
  }
  const targetTilt = Math.max(-24, Math.min(24, -state.vx * 0.028));
  state.dragTiltDeg = state.dragTiltDeg * 0.6 + targetTilt * 0.4;
}

/** Releases dragged cat into natural gravity arc */
export function releaseCatDrag(
  state: CatPhysicsState,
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
    state.stateTimer = 0.14;
    state.scaleX = 1.14;
    state.scaleY = 0.86;
    return;
  }
  state.vx = Math.max(-360, Math.min(360, state.vx * 0.35));
  state.vy = state.y >= floor.y - 6 ? -180 : -60;
  state.behavior = 'fall';
  state.currentLedgeId = null;
  state.stateElapsed = 0;
}

/** Triggers a delighted pet/purr reaction */
export function triggerCatPet(
  state: CatPhysicsState,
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
  state.behavior = 'petted';
  state.stateElapsed = 0;
  state.stateTimer = 1.7;
  state.quietSeconds = 0;
  state.scaleX = 1.07;
  state.scaleY = 0.94;
  setWhisper(state, pick(PET_WHISPERS, rng), 2.2);
}

export function triggerCatAction(
  state: CatPhysicsState,
  action:
    | 'stretch'
    | 'loaf'
    | 'yawn'
    | 'head_tilt'
    | 'pounce_stalk'
    | 'knead'
    | 'chase_tail',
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
  if (action === 'stretch') {
    state.stateTimer = 1.85;
    setWhisper(state, '伸个大懒腰喵~', 2.0);
  } else if (action === 'loaf') {
    state.stateTimer = 12.0;
    setWhisper(state, '揣好小手手安静陪你~', 2.2);
  } else if (action === 'yawn') {
    state.stateTimer = 1.6;
    setWhisper(state, '哈欠…有点困喵', 1.9);
  } else if (action === 'head_tilt') {
    state.stateTimer = 2.4;
    setWhisper(state, '歪头看看你在写什么~', 2.1);
  } else if (action === 'pounce_stalk') {
    state.stateTimer = 1.1;
    setWhisper(state, '扭屁股蓄力轻扑！', 2.0);
  } else if (action === 'knead') {
    state.stateTimer = 3.2;
    setWhisper(state, '踩踩奶，心情超好♪', 2.2);
  } else {
    state.stateTimer = 2.1;
    setWhisper(state, '转圈圈追尾巴喵！', 2.2);
  }
}

/** Immediately performs a playful wall vault or overhead ledge jump (great for testing physics feel!) */
export function triggerCatPlayfulLeap(
  state: CatPhysicsState,
  scene: ColliderScene,
  allowWallJump: boolean,
  rng: () => number = Math.random,
  bodyScale = 1,
): void {
  const dims = getCatDimensions(bodyScale);
  if (
    state.behavior === 'held' ||
    state.behavior === 'jump' ||
    state.behavior === 'fall'
  ) {
    return;
  }
  state.quietSeconds = 0;

  // Prefer vaulting the nearest visible CSS wall if present
  if (allowWallJump && scene.walls.length > 0) {
    const nearestWall = [...scene.walls]
      .filter((w) => isWallInVerticalBand(w, state.y, dims.bodyHeight))
      .sort((a, b) => Math.abs(a.x - state.x) - Math.abs(b.x - state.x))[0];
    if (nearestWall && Math.abs(nearestWall.x - state.x) < 280) {
      state.facing = nearestWall.x >= state.x ? 1 : -1;
      beginCrouchForWall(state, nearestWall, scene, dims);
      return;
    }
  }

  // Otherwise try hopping onto a nearby elevated ledge
  const ledge = chooseReachableOverheadLedge(state, scene, rng, dims);
  if (ledge) {
    const targetX = Math.max(
      ledge.left + dims.halfWidth + 10,
      Math.min(ledge.right - dims.halfWidth - 10, state.x + state.facing * 70),
    );
    state.facing = targetX >= state.x ? 1 : -1;
    state.vx = 0;
    state.behavior = 'crouch';
    state.stateElapsed = 0;
    state.stateTimer = 0.22;
    state.scaleX = 1.15;
    state.scaleY = 0.84;
    state.pendingJump = {
      targetX,
      targetY: ledge.y,
      targetLedgeLabel: ledge.label,
    };
    return;
  }

  // Fallback: cheerful horizontal hop
  const hopDir: 1 | -1 =
    state.x > scene.width * 0.72
      ? -1
      : state.x < scene.width * 0.28
        ? 1
        : state.facing;
  const targetX = clampX(state.x + hopDir * 130, scene.width, dims.edgeMargin);
  const landing = findLedgeBelow(scene, targetX, state.y - 10);
  state.facing = hopDir;
  state.vx = 0;
  state.behavior = 'crouch';
  state.stateElapsed = 0;
  state.stateTimer = 0.2;
  state.scaleX = 1.14;
  state.scaleY = 0.85;
  state.pendingJump = { targetX, targetY: landing.y };
}

/**
 * Dual-pet social hook: when Haji-Wang dashes toward Haji-Mi during a playful chase,
 * the cat gets playfully startled and prefers escaping onto a higher ledge or vaulting a CSS wall.
 */
export function triggerCatFleeFromDog(
  state: CatPhysicsState,
  dogX: number,
  scene: ColliderScene,
  allowWallJump: boolean,
  rng: () => number = Math.random,
  bodyScale = 1,
): 'ledge' | 'wall' | 'sprint' | 'busy' {
  const dims = getCatDimensions(bodyScale);
  if (
    state.behavior === 'held' ||
    state.behavior === 'jump' ||
    state.behavior === 'fall' ||
    state.behavior === 'working' ||
    state.behavior === 'alert'
  ) {
    return 'busy';
  }
  state.quietSeconds = 0;
  const awayDir: 1 | -1 = state.x >= dogX ? 1 : -1;

  // 1. Prefer hopping onto an elevated card/ledge where the dog can't easily follow!
  const highLedge = chooseReachableOverheadLedge(state, scene, rng, dims);
  if (highLedge) {
    const targetX = Math.max(
      highLedge.left + dims.halfWidth + 10,
      Math.min(highLedge.right - dims.halfWidth - 10, state.x + awayDir * 60),
    );
    state.facing = targetX >= state.x ? 1 : -1;
    state.vx = 0;
    state.behavior = 'crouch';
    state.stateElapsed = 0;
    state.stateTimer = 0.14;
    state.scaleX = 1.18;
    state.scaleY = 0.82;
    state.pendingJump = {
      targetX,
      targetY: highLedge.y,
      targetLedgeLabel: highLedge.label,
    };
    setWhisper(state, '咻——上高台躲哈吉汪喵！', 2.4);
    return 'ledge';
  }

  // 2. Otherwise try vaulting over a nearby CSS wall in the escape direction
  if (allowWallJump && scene.walls.length > 0) {
    const escapeWall = scene.walls
      .filter(
        (w) =>
          isWallInVerticalBand(w, state.y, dims.bodyHeight) &&
          (w.x - state.x) * awayDir > 12 &&
          Math.abs(w.x - state.x) < 220,
      )
      .sort((a, b) => Math.abs(a.x - state.x) - Math.abs(b.x - state.x))[0];
    if (escapeWall) {
      state.facing = awayDir;
      beginCrouchForWall(state, escapeWall, scene, dims);
      state.stateTimer = 0.15;
      setWhisper(state, '喵呀！翻墙甩开哈吉汪~', 2.4);
      return 'wall';
    }
  }

  // 3. Fallback: nimble sprint away from the dog
  const sprintDir: 1 | -1 =
    (awayDir === 1 && state.x > scene.width - dims.edgeMargin - 80) ||
    (awayDir === -1 && state.x < dims.edgeMargin + 80)
      ? awayDir === 1
        ? -1
        : 1
      : awayDir;
  state.facing = sprintDir;
  state.vx = sprintDir * 196;
  state.behavior = 'walk';
  state.stateElapsed = 0;
  state.stateTimer = randRange(1.4, 2.2, rng);
  state.scaleX = 1.08;
  state.scaleY = 0.92;
  setWhisper(state, '哈吉汪别追啦喵！', 2.2);
  return 'sprint';
}

export function setCatSocialWhisper(
  state: CatPhysicsState,
  text: string,
  duration = 2.6,
): void {
  setWhisper(state, text, duration);
}
