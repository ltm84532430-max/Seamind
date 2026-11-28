import { describe, expect, it } from 'vitest';
import {
  createInitialCatPhysicsState,
  stepCatPhysics,
} from '../src/pet/cat-physics';
import type { ColliderScene } from '../src/pet/cat-pet-types';
import {
  createInitialDogGovernorState,
  evaluateDogProactiveAlert,
  snoozeDogAlertKind,
} from '../src/pet/dog-governor';
import {
  beginDogDrag,
  createInitialDogPhysicsState,
  getDogDimensions,
  moveDogDrag,
  releaseDogDrag,
  setDogMentorStatus,
  stepDogPhysics,
  triggerDogAction,
} from '../src/pet/dog-physics';
import {
  analyzePendingHabits,
  analyzeUnfinishedTasks,
  DogDwellTracker,
  resolveActivePageIdentity,
} from '../src/pet/dog-sensors';
import {
  createInitialDualPetSocialState,
  stepDualPetSocial,
  triggerDualPetCelebrate,
  triggerManualDogChaseCat,
} from '../src/pet/pet-social';
import type { HabitSnapshot, TaskSnapshot } from '../src/tasks/types';
import type { AgentWorkspaceContextSnapshot } from '../src/terminal/terminal-types';

function makeTestScene(): ColliderScene {
  return {
    width: 1280,
    height: 800,
    topInset: 42,
    walls: [
      {
        id: 'wall-split',
        x: 640,
        top: 60,
        bottom: 790,
        label: '左右分屏线',
        kind: 'split',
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
        id: 'high-card',
        left: 720,
        right: 1020,
        y: 660,
        label: '知识库卡片',
        kind: 'card',
      },
    ],
  };
}

describe('Haji-Wang dog physics & dual-pet social choreography', () => {
  it('blocks against CSS wall when wall-jump is disabled and supports drag/drop landing', () => {
    const scene = makeTestScene();
    const dog = createInitialDogPhysicsState(scene, 0.44, () => 0.4);
    dog.x = 595;
    dog.y = 797;
    dog.behavior = 'trot';
    dog.facing = 1;
    dog.vx = 110;
    dog.stateTimer = 4;

    for (let i = 0; i < 30; i += 1) {
      stepDogPhysics(dog, scene, 0.016, {
        mood: 'playful',
        allowWallJump: false,
        bubbleOpen: false,
        rng: () => 0.5,
      });
    }

    expect(dog.behavior).toBe('blocked_bark');
    expect(dog.x).toBeLessThan(640);

    // Drag gently above the elevated card and drop cleanly onto it
    beginDogDrag(dog);
    expect(dog.behavior).toBe('held');
    moveDogDrag(dog, 820, 620, 8, 0.016, scene);
    releaseDogDrag(dog, scene);
    for (let i = 0; i < 60; i += 1) {
      stepDogPhysics(dog, scene, 0.016, {
        mood: 'calm',
        allowWallJump: false,
        bubbleOpen: false,
        rng: () => 0.5,
      });
    }
    expect(dog.currentLedgeId).toBe('high-card');
    expect(dog.y).toBe(660);
  });

  it('transitions cleanly through chase -> cat flee onto high ledge -> perch standoff', () => {
    const scene = makeTestScene();
    const cat = createInitialCatPhysicsState(scene, 0.68, () => 0.5);
    const dog = createInitialDogPhysicsState(scene, 0.58, () => 0.5);
    cat.x = 820;
    cat.y = 797;
    dog.x = 710;
    dog.y = 797;
    const social = createInitialDualPetSocialState();

    const started = triggerManualDogChaseCat(cat, dog, social, () => 0.2);
    expect(started).toBe(true);
    expect(dog.behavior).toBe('play_bow');

    let sawChase = false;
    let sawStandoff = false;
    for (let i = 0; i < 240; i += 1) {
      stepCatPhysics(cat, scene, 0.016, {
        mood: 'adaptive',
        allowWallJump: true,
        bubbleOpen: false,
        rng: () => 0.2,
      });
      stepDogPhysics(dog, scene, 0.016, {
        mood: 'adaptive',
        allowWallJump: true,
        bubbleOpen: false,
        rng: () => 0.2,
      });
      stepDualPetSocial(cat, dog, social, scene, 0.016, {
        allowChaseCat: true,
        allowCatWallJump: true,
        catMood: 'adaptive',
        dogMood: 'adaptive',
        catBubbleOpen: false,
        dogBubbleOpen: false,
        catBusy: false,
        dogBusy: false,
        isUserTyping: false,
        rng: () => 0.2,
      });
      if (dog.behavior === 'chase') sawChase = true;
      if (social.mode === 'perch_standoff') {
        sawStandoff = true;
        break;
      }
    }

    expect(sawChase).toBe(true);
    expect(sawStandoff).toBe(true);
    expect(dog.behavior).toBe('look_up');
    expect(cat.y).toBeLessThan(dog.y - 38);
  });

  it('aborts active chase immediately when user is actively typing', () => {
    const scene = makeTestScene();
    const cat = createInitialCatPhysicsState(scene, 0.66, () => 0.5);
    const dog = createInitialDogPhysicsState(scene, 0.56, () => 0.5);
    const social = createInitialDualPetSocialState();
    triggerManualDogChaseCat(cat, dog, social, () => 0.4);

    stepDualPetSocial(cat, dog, social, scene, 0.016, {
      allowChaseCat: true,
      allowCatWallJump: true,
      catMood: 'adaptive',
      dogMood: 'adaptive',
      catBubbleOpen: false,
      dogBubbleOpen: false,
      catBusy: false,
      dogBusy: false,
      isUserTyping: true,
    });

    expect(social.mode).toBe('none');
    expect(dog.behavior).toBe('lie_quiet');
  });

  it('syncs dog mentor postures (reading, grading, alert, praise)', () => {
    const scene = makeTestScene();
    const dog = createInitialDogPhysicsState(scene, 0.3, () => 0.5);
    setDogMentorStatus(dog, 'reading');
    expect(dog.behavior).toBe('reading');
    setDogMentorStatus(dog, 'grading');
    expect(dog.behavior).toBe('grading');
    setDogMentorStatus(dog, 'alert');
    expect(dog.behavior).toBe('mistake_alert');
    setDogMentorStatus(dog, 'praise');
    expect(dog.behavior).toBe('praise');
  });
});

describe('Haji-Wang task/habit/dwell sensors & proactive governor', () => {
  it('ranks overdue, due-today, and stalled tasks accurately and filters pending habits', () => {
    const today = '2026-11-28';
    const nowMs = Date.UTC(2026, 10, 28, 12, 0, 0);
    const taskSnap: TaskSnapshot = {
      plans: [],
      sources: [],
      tasks: [
        {
          id: 't-done',
          planId: null,
          parentId: null,
          title: '已完成的旧任务',
          note: null,
          status: 'done',
          priority: 2,
          dueDate: '2026-11-25',
          position: 0,
          optional: false,
          resources: [],
          prerequisiteIds: [],
          originKey: null,
          revision: 1,
          createdAt: nowMs - 5 * 86_400_000,
          updatedAt: nowMs - 86_400_000,
          completedAt: nowMs - 86_400_000,
          archivedAt: null,
          sourceKey: null,
          sourcePresent: true,
        },
        {
          id: 't-stalled',
          planId: null,
          parentId: null,
          title: '停滞的刷题任务',
          note: null,
          status: 'doing',
          priority: 1,
          dueDate: null,
          position: 1,
          optional: false,
          resources: [],
          prerequisiteIds: [],
          originKey: null,
          revision: 1,
          createdAt: nowMs - 6 * 86_400_000,
          updatedAt: nowMs - 5 * 86_400_000,
          completedAt: null,
          archivedAt: null,
          sourceKey: null,
          sourcePresent: true,
        },
        {
          id: 't-overdue',
          planId: null,
          parentId: null,
          title: '超期的系统设计作业',
          note: null,
          status: 'todo',
          priority: 1,
          dueDate: '2026-11-26',
          position: 2,
          optional: false,
          resources: [],
          prerequisiteIds: [],
          originKey: null,
          revision: 1,
          createdAt: nowMs - 4 * 86_400_000,
          updatedAt: nowMs - 2 * 86_400_000,
          completedAt: null,
          archivedAt: null,
          sourceKey: null,
          sourcePresent: true,
        },
        {
          id: 't-today',
          planId: null,
          parentId: null,
          title: '今天要读完的章节',
          note: null,
          status: 'todo',
          priority: 3,
          dueDate: '2026-11-28',
          position: 3,
          optional: false,
          resources: [],
          prerequisiteIds: [],
          originKey: null,
          revision: 1,
          createdAt: nowMs - 86_400_000,
          updatedAt: nowMs - 3600_000,
          completedAt: null,
          archivedAt: null,
          sourceKey: null,
          sourcePresent: true,
        },
      ],
    };

    const res = analyzeUnfinishedTasks(taskSnap, today, nowMs);
    expect(res.completedTaskCount).toBe(1);
    expect(res.overdueCount).toBe(1);
    expect(res.dueTodayCount).toBe(1);
    expect(res.stalledCount).toBe(1);
    expect(res.unfinishedTasks.map((t) => t.id)).toEqual([
      't-overdue',
      't-today',
      't-stalled',
    ]);

    const habitSnap: HabitSnapshot = {
      categories: [],
      habits: [
        {
          id: 'h1',
          title: '每日算法一题',
          note: null,
          categoryId: null,
          intervalDays: 1,
          startDate: '2026-11-01',
          active: true,
          createdAt: 1,
          updatedAt: 1,
        },
        {
          id: 'h2',
          title: '英语听力',
          note: null,
          categoryId: null,
          intervalDays: 1,
          startDate: '2026-11-01',
          active: true,
          createdAt: 1,
          updatedAt: 1,
        },
      ],
      occurrences: [
        {
          habitId: 'h2',
          dueDate: today,
          status: 'done',
          completedAt: nowMs,
          updatedAt: nowMs,
        },
      ],
    };

    const habits = analyzePendingHabits(habitSnap, today);
    expect(habits.completedHabitCount).toBe(1);
    expect(habits.pendingHabits.map((h) => h.id)).toEqual(['h1']);
  });

  it('tracks active dwell while ignoring hidden/idle periods and enforces governor rules', () => {
    const tracker = new DogDwellTracker('2026-11-28');
    const ctx: AgentWorkspaceContextSnapshot = {
      primaryWorkspace: 'knowledge',
      secondaryWorkspace: null,
      splitActive: false,
      targetWorkspace: 'knowledge',
      targetPosition: 'main',
      visibleWorkspaces: ['knowledge'],
      targetSubView: 'doc',
      activeKnowledgeDoc: {
        title: 'CSAPP 虚拟内存笔记',
        relativePath: 'notes/csapp-vm.md',
        category: 'notes',
        charCount: 4200,
        lineCount: 120,
        openTabs: [],
      },
    };
    const page = resolveActivePageIdentity(ctx);
    const t0 = Date.UTC(2026, 10, 28, 10, 0, 0);

    // Active tick adds time; hidden & idle ticks do NOT add time
    tracker.tick(page, 600, {
      nowMs: t0,
      todayDate: '2026-11-28',
      isHidden: false,
      lastActivityMs: t0 - 1000,
    });
    tracker.tick(page, 600, {
      nowMs: t0 + 10_000,
      todayDate: '2026-11-28',
      isHidden: true,
      lastActivityMs: t0 + 9_000,
    });
    tracker.tick(page, 600, {
      nowMs: t0 + 300_000,
      todayDate: '2026-11-28',
      isHidden: false,
      lastActivityMs: t0, // > 120s idle
    });
    expect(tracker.getPageDwellSeconds(page.key)).toBe(600);

    // Accumulate to 26 min -> trigger dwell_quiz
    tracker.tick(page, 960, {
      nowMs: t0 + 310_000,
      todayDate: '2026-11-28',
      isHidden: false,
      lastActivityMs: t0 + 309_000,
    });
    const dwellSec = tracker.getPageDwellSeconds(page.key);
    expect(dwellSec).toBe(1560);

    const gov = createInitialDogGovernorState(t0);
    const baseSnap = {
      todayDate: '2026-11-28',
      unfinishedTasks: [],
      overdueCount: 0,
      dueTodayCount: 0,
      stalledCount: 0,
      completedTaskCount: 0,
      pendingHabits: [],
      completedHabitCount: 0,
      currentPageKey: page.key,
      currentPageLabel: page.label,
      currentPageWorkspace: page.workspace,
      currentPageDwellSeconds: dwellSec,
      todayTotalDwellSeconds: dwellSec,
      workspaceBreakdown: tracker.getWorkspaceBreakdown(),
      lastRefreshedAt: t0 + 310_000,
    };

    // Blocked while typing or in silent mode
    expect(
      evaluateDogProactiveAlert(gov, {
        proactiveLevel: 'companion',
        isUserTyping: true,
        bubbleOpen: false,
        isBusy: false,
        dwellQuizMinutes: 25,
        dwellBreakMinutes: 45,
        snapshot: baseSnap,
        nowMs: t0 + 310_000,
      }),
    ).toBeNull();
    expect(
      evaluateDogProactiveAlert(gov, {
        proactiveLevel: 'silent',
        isUserTyping: false,
        bubbleOpen: false,
        isBusy: false,
        dwellQuizMinutes: 25,
        dwellBreakMinutes: 45,
        snapshot: baseSnap,
        nowMs: t0 + 310_000,
      }),
    ).toBeNull();

    // Fires dwell_quiz when idle from typing in companion mode
    const quizAlert = evaluateDogProactiveAlert(gov, {
      proactiveLevel: 'companion',
      isUserTyping: false,
      bubbleOpen: false,
      isBusy: false,
      dwellQuizMinutes: 25,
      dwellBreakMinutes: 45,
      snapshot: baseSnap,
      nowMs: t0 + 310_000,
    });
    expect(quizAlert?.kind).toBe('dwell_quiz');
    expect(quizAlert?.quizPrompt).toContain('CSAPP 虚拟内存笔记');

    // Snoozing prevents re-firing during snooze window
    snoozeDogAlertKind(gov, 'dwell_quiz', 3600_000, t0 + 310_000);
    expect(
      evaluateDogProactiveAlert(gov, {
        proactiveLevel: 'companion',
        isUserTyping: false,
        bubbleOpen: false,
        isBusy: false,
        dwellQuizMinutes: 25,
        dwellBreakMinutes: 45,
        snapshot: { ...baseSnap, currentPageDwellSeconds: 3200 },
        nowMs: t0 + 400_000,
      })?.kind,
    ).toBe('dwell_break');
  });

  it('supports mini scale dimensions, sleep -> stretch_bow -> shake_off wake chain, and dual-pet celebrate skit', () => {
    const dims = getDogDimensions(0.7);
    expect(dims.spriteWidth).toBe(52);
    expect(dims.spriteHeight).toBe(42);

    const scene = makeTestScene();
    const dog = createInitialDogPhysicsState(scene, 0.35, () => 0.4);
    dog.behavior = 'sleep';
    dog.stateTimer = 0.01;
    stepDogPhysics(dog, scene, 0.03, {
      mood: 'adaptive',
      allowWallJump: true,
      bubbleOpen: false,
      bodyScale: 0.7,
      rng: () => 0.4,
    });
    expect(dog.behavior).toBe('stretch_bow');

    dog.stateTimer = 0.01;
    stepDogPhysics(dog, scene, 0.03, {
      mood: 'adaptive',
      allowWallJump: true,
      bubbleOpen: false,
      bodyScale: 0.7,
      rng: () => 0.4,
    });
    expect(dog.behavior).toBe('shake_off');

    triggerDogAction(dog, 'roll_belly');
    expect(dog.behavior).toBe('roll_belly');

    const cat = createInitialCatPhysicsState(scene, 0.5, () => 0.5);
    const social = createInitialDualPetSocialState();
    const ok = triggerDualPetCelebrate(cat, dog, social);
    expect(ok).toBe(true);
    expect(social.mode).toBe('celebrate_pair');
    expect(cat.behavior).toBe('chase_tail');
    expect(dog.behavior).toBe('spin_happy');
  });
});
