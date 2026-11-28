import { describe, expect, it } from 'vitest';
import {
  beginCatDrag,
  CAT_HALF_WIDTH,
  computeParabolicLaunch,
  createInitialCatPhysicsState,
  getCatDimensions,
  moveCatDrag,
  reactCatToSceneChange,
  releaseCatDrag,
  stepCatPhysics,
  triggerCatAction,
  triggerCatPet,
  triggerCatPlayfulLeap,
} from '../src/pet/cat-physics';
import type { ColliderScene } from '../src/pet/cat-pet-types';
import {
  normalizeColliderLedges,
  normalizeColliderWalls,
} from '../src/pet/dom-collider';

function makeTestScene(overrides?: Partial<ColliderScene>): ColliderScene {
  return {
    width: 1280,
    height: 800,
    topInset: 40,
    walls: [
      {
        id: 'wall-sidebar',
        x: 300,
        top: 40,
        bottom: 800,
        label: '知识库边栏',
        kind: 'sidebar',
      },
      {
        id: 'wall-outline',
        x: 980,
        top: 40,
        bottom: 800,
        label: '目录边界',
        kind: 'outline',
      },
    ],
    ledges: [
      {
        id: 'viewport-floor',
        left: 0,
        right: 1280,
        y: 797,
        label: '窗口底边',
        kind: 'floor',
      },
      {
        id: 'ledge-card',
        left: 480,
        right: 760,
        y: 660,
        label: 'ER 数据表',
        kind: 'card',
      },
    ],
    ...overrides,
  };
}

describe('cat pet 2D physics & CSS boundary interactions', () => {
  it('blocks the cat cleanly at a CSS wall when allowWallJump is false, then reverses', () => {
    const scene = makeTestScene();
    const state = createInitialCatPhysicsState(scene, 0.4, () => 0.5);
    state.x = 340;
    state.y = 797;
    state.behavior = 'walk';
    state.facing = -1;
    state.vx = -120;
    state.stateTimer = 4;

    // Step until reaching wall at x=300 (stop point = 300 + CAT_HALF_WIDTH = 326)
    for (let i = 0; i < 15; i += 1) {
      stepCatPhysics(state, scene, 0.03, {
        mood: 'playful',
        allowWallJump: false,
        bubbleOpen: false,
        rng: () => 0.2,
      });
    }

    expect(state.behavior).toBe('blocked');
    expect(state.x).toBe(300 + CAT_HALF_WIDTH);
    expect(state.whisper).toContain('知识库边栏');

    // After blocked pause ends, cat turns around and walks right (+1)
    for (let i = 0; i < 60; i += 1) {
      stepCatPhysics(state, scene, 0.04, {
        mood: 'playful',
        allowWallJump: false,
        bubbleOpen: false,
        rng: () => 0.5,
      });
    }
    expect(state.facing).toBe(1);
    expect(state.x).toBeGreaterThan(300 + CAT_HALF_WIDTH);
  });

  it('crouches and leaps parabolically across a CSS wall when allowWallJump is enabled', () => {
    const scene = makeTestScene();
    const state = createInitialCatPhysicsState(scene, 0.7, () => 0.2);
    state.x = 930;
    state.y = 797;
    state.behavior = 'walk';
    state.facing = 1;
    state.vx = 120;
    state.stateTimer = 4;

    // Low rng (< 0.58 in playful mode) triggers crouch -> jump over wall at x=980
    let sawCrouch = false;
    let sawJump = false;
    let minAirY = state.y;

    for (let i = 0; i < 90; i += 1) {
      stepCatPhysics(state, scene, 0.025, {
        mood: 'playful',
        allowWallJump: true,
        bubbleOpen: false,
        rng: () => 0.1,
      });
      if (state.behavior === 'crouch') sawCrouch = true;
      if (state.behavior === 'jump') sawJump = true;
      if (state.y < minAirY) minAirY = state.y;
    }

    expect(sawCrouch).toBe(true);
    expect(sawJump).toBe(true);
    expect(minAirY).toBeLessThan(740);
    // Cat successfully crossed to the right side of the outline wall (x > 980)
    expect(state.x).toBeGreaterThan(980 + CAT_HALF_WIDTH);
    expect(state.y).toBe(797);
  });

  it('falls under gravity when walking off an elevated ledge and lands cleanly on the floor', () => {
    const scene = makeTestScene();
    const state = createInitialCatPhysicsState(scene, 0.5, () => 0.5);
    state.x = 740;
    state.y = 660;
    state.currentLedgeId = 'ledge-card';
    state.behavior = 'walk';
    state.facing = 1;
    state.vx = 110;
    state.stateTimer = 4;

    let sawFall = false;
    for (let i = 0; i < 60; i += 1) {
      stepCatPhysics(state, scene, 0.025, {
        mood: 'playful',
        allowWallJump: true,
        bubbleOpen: false,
        rng: () => 0.8,
      });
      if (state.behavior === 'fall') sawFall = true;
    }

    expect(sawFall).toBe(true);
    expect(state.y).toBe(797);
    expect(state.currentLedgeId).toBe('viewport-floor');
  });

  it('reacts gracefully to cross-page CSS changes (new wall collision & vanished ledge drop)', () => {
    const scene = makeTestScene();
    const state = createInitialCatPhysicsState(scene, 0.5, () => 0.5);

    // Case 1: New CSS wall spawns right where the cat sits -> blocked when jump disabled
    state.x = 304;
    state.y = 797;
    state.behavior = 'sit';
    reactCatToSceneChange(state, scene, {
      allowWallJump: false,
      workspaceSwitched: true,
      rng: () => 0.4,
    });
    expect(state.behavior).toBe('blocked');
    expect(state.x).toBeGreaterThanOrEqual(300 + CAT_HALF_WIDTH);

    // Case 2: Cat was perched on an elevated card that disappeared on the new page -> falls
    state.x = 600;
    state.y = 520;
    state.behavior = 'sit';
    reactCatToSceneChange(state, scene, {
      allowWallJump: true,
      workspaceSwitched: true,
      rng: () => 0.4,
    });
    expect(state.behavior).toBe('fall');
  });

  it('supports scruff dragging with tilt inertia, drop landing, petting, and playful leap trigger', () => {
    const scene = makeTestScene();
    const state = createInitialCatPhysicsState(scene, 0.5, () => 0.5);

    beginCatDrag(state);
    expect(state.behavior).toBe('held');

    // Gentle drag rightwards induces spring dangle tilt while staying above the ER card [480, 760]
    moveCatDrag(state, 560, 560, 12, 0.016, scene);
    expect(state.dragTiltDeg).toBeLessThan(0);

    releaseCatDrag(state, scene);
    expect(state.behavior).toBe('fall');

    // Step until it lands on the ER card ledge right beneath (y=660)
    for (let i = 0; i < 40; i += 1) {
      stepCatPhysics(state, scene, 0.02, {
        mood: 'adaptive',
        allowWallJump: true,
        bubbleOpen: false,
        rng: () => 0.5,
      });
    }
    expect(state.y).toBe(660);
    expect(state.currentLedgeId).toBe('ledge-card');

    // Pet trigger
    triggerCatPet(state, () => 0.1);
    expect(state.behavior).toBe('petted');
    expect(state.whisper).toBeTruthy();

    // Playful leap trigger near sidebar wall
    state.x = 360;
    state.y = 797;
    state.behavior = 'sit';
    triggerCatPlayfulLeap(state, scene, true, () => 0.2);
    expect(state.behavior).toBe('crouch');
    expect(state.pendingJump?.clearWallLabel).toBe('知识库边栏');

    const launch = computeParabolicLaunch(360, 797, 220, 797, 86);
    expect(launch.vy).toBeLessThan(-400);
    expect(launch.vx).toBeLessThan(0);
  });

  it('deduplicates overlapping DOM collider walls and ledges while preserving viewport floor', () => {
    const walls = normalizeColliderWalls(
      [
        {
          id: 'w1',
          x: 280,
          top: 40,
          bottom: 780,
          label: '知识库边栏',
          kind: 'sidebar',
        },
        {
          id: 'w2',
          x: 286,
          top: 40,
          bottom: 780,
          label: '重复边栏',
          kind: 'panel',
        },
        {
          id: 'w3',
          x: 12,
          top: 40,
          bottom: 780,
          label: '边缘忽略',
          kind: 'sidebar',
        },
      ],
      1280,
    );
    expect(walls).toHaveLength(1);
    expect(walls[0].label).toBe('知识库边栏');

    const ledges = normalizeColliderLedges(
      [
        {
          id: 'l1',
          left: 400,
          right: 680,
          y: 500,
          label: 'ER 数据表',
          kind: 'card',
        },
        {
          id: 'l2',
          left: 410,
          right: 670,
          y: 505,
          label: '重叠卡片',
          kind: 'card',
        },
        {
          id: 'l3',
          left: 400,
          right: 450,
          y: 400,
          label: '太窄忽略',
          kind: 'card',
        },
      ],
      1280,
      800,
      40,
    );
    expect(ledges.map((l) => l.id)).toEqual(['viewport-floor', 'l1']);
  });

  it('scales wall collision stop distance cleanly in mini mode and chains wake-up stretch + rich actions', () => {
    const miniDims = getCatDimensions(0.7);
    expect(miniDims.spriteWidth).toBe(48);
    expect(miniDims.spriteHeight).toBe(39);
    expect(miniDims.halfWidth).toBeLessThan(CAT_HALF_WIDTH);

    const scene = makeTestScene();
    const state = createInitialCatPhysicsState(scene, 0.4, () => 0.5);
    state.x = 340;
    state.y = 797;
    state.behavior = 'walk';
    state.facing = -1;
    state.vx = -120;
    state.stateTimer = 4;

    for (let i = 0; i < 18; i += 1) {
      stepCatPhysics(state, scene, 0.03, {
        mood: 'playful',
        allowWallJump: false,
        bubbleOpen: false,
        bodyScale: 0.7,
        rng: () => 0.2,
      });
    }
    expect(state.behavior).toBe('blocked');
    expect(state.x).toBe(300 + miniDims.halfWidth);

    // Organic wake-up chain: sleep -> stretch
    state.behavior = 'sleep';
    state.stateTimer = 0.01;
    stepCatPhysics(state, scene, 0.03, {
      mood: 'playful',
      allowWallJump: true,
      bubbleOpen: false,
      bodyScale: 0.7,
      rng: () => 0.4,
    });
    expect(state.behavior).toBe('stretch');

    // Manual action trigger works cleanly
    triggerCatAction(state, 'loaf');
    expect(state.behavior).toBe('loaf');
  });
});
