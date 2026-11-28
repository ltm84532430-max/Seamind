import { setCatSocialWhisper, triggerCatFleeFromDog } from './cat-physics';
import type {
  CatMoodMode,
  CatPhysicsState,
  ColliderScene,
} from './cat-pet-types';
import { setDogWhisper } from './dog-physics';
import type { DogMoodMode, DogPhysicsState } from './dog-pet-types';

export type DualPetSocialMode =
  | 'none'
  | 'chase'
  | 'perch_standoff'
  | 'quiet_together'
  | 'greet'
  | 'boop_greet'
  | 'cat_groom_dog'
  | 'celebrate_pair'
  | 'sync_cursor_watch';

export interface DualPetSocialState {
  mode: DualPetSocialMode;
  timer: number;
  /** Cooldown before starting another autonomous social skit (seconds) */
  cooldown: number;
  /** Tracks whether the cat already fled during the current chase */
  catReactedToChase: boolean;
  /** Tracks whether cat already groomed dog during current quiet_together */
  catGroomedDog?: boolean;
}

export interface DualPetSocialOptions {
  allowChaseCat: boolean;
  allowCatWallJump: boolean;
  catMood: CatMoodMode;
  dogMood: DogMoodMode;
  catBubbleOpen: boolean;
  dogBubbleOpen: boolean;
  catBusy: boolean;
  dogBusy: boolean;
  isUserTyping: boolean;
  bodyScale?: number;
  pointerPos?: { x: number; y: number } | null;
  rng?: () => number;
}

export function createInitialDualPetSocialState(): DualPetSocialState {
  return {
    mode: 'none',
    timer: 0,
    cooldown: 14,
    catReactedToChase: false,
  };
}

function isCatAvailableForSocial(
  cat: CatPhysicsState,
  options: DualPetSocialOptions,
): boolean {
  if (options.catBubbleOpen || options.catBusy || options.catMood === 'nap') {
    return false;
  }
  return (
    cat.behavior !== 'held' &&
    cat.behavior !== 'working' &&
    cat.behavior !== 'alert' &&
    cat.behavior !== 'jump' &&
    cat.behavior !== 'fall'
  );
}

function isDogAvailableForSocial(
  dog: DogPhysicsState,
  options: DualPetSocialOptions,
): boolean {
  if (options.dogBubbleOpen || options.dogBusy || options.dogMood === 'nap') {
    return false;
  }
  return (
    dog.behavior !== 'held' &&
    dog.behavior !== 'reading' &&
    dog.behavior !== 'grading' &&
    dog.behavior !== 'mistake_alert' &&
    dog.behavior !== 'jump' &&
    dog.behavior !== 'fall'
  );
}

/**
 * Triggers a synchronized celebratory micro-skit when the user completes a task or aces a quiz!
 */
export function triggerDualPetCelebrate(
  cat: CatPhysicsState,
  dog: DogPhysicsState,
  social: DualPetSocialState,
): boolean {
  if (
    dog.behavior === 'held' ||
    dog.behavior === 'jump' ||
    dog.behavior === 'fall' ||
    cat.behavior === 'held' ||
    cat.behavior === 'jump' ||
    cat.behavior === 'fall' ||
    cat.behavior === 'working'
  ) {
    return false;
  }
  social.mode = 'celebrate_pair';
  social.timer = 2.4;
  social.cooldown = 30;

  dog.vx = 0;
  dog.behavior = 'spin_happy';
  dog.stateElapsed = 0;
  dog.stateTimer = 2.4;
  setDogWhisper(dog, '双宠击掌庆功！太棒啦汪 🌟', 2.6);

  cat.vx = 0;
  cat.behavior = 'chase_tail';
  cat.stateElapsed = 0;
  cat.stateTimer = 2.2;
  setCatSocialWhisper(cat, '干得漂亮喵~ ✦', 2.5);
  return true;
}

/**
 * Triggers an immediate playful chase skit (e.g. from the topbar or DogMentorBubble button).
 */
export function triggerManualDogChaseCat(
  cat: CatPhysicsState,
  dog: DogPhysicsState,
  social: DualPetSocialState,
  rng: () => number = Math.random,
): boolean {
  if (
    dog.behavior === 'held' ||
    dog.behavior === 'jump' ||
    dog.behavior === 'fall' ||
    cat.behavior === 'held'
  ) {
    return false;
  }
  social.mode = 'chase';
  social.timer = 6.5;
  social.cooldown = 45;
  social.catReactedToChase = false;

  dog.facing = cat.x >= dog.x ? 1 : -1;
  dog.vx = 0;
  dog.behavior = 'play_bow';
  dog.stateElapsed = 0;
  dog.stateTimer = 0.62;
  dog.targetX = cat.x;
  dog.scaleX = 1.12;
  dog.scaleY = 0.88;
  setDogWhisper(
    dog,
    rng() < 0.5 ? '汪！哈吉米别跑，一起玩！' : '哈吉米等等我汪！',
    2.4,
  );
  return true;
}

/**
 * Advances frame-level Cat <-> Dog social choreography on the shared collider stage:
 * - Chase & Perch standoff (dog play-bows & sprints -> cat leaps onto high ledge / over wall -> dog looks up!)
 * - Quiet companionship (when both are serene or user is typing, dog settles softly next to cat)
 * - Friendly passing nose-boop greeting
 */
export function stepDualPetSocial(
  cat: CatPhysicsState,
  dog: DogPhysicsState,
  social: DualPetSocialState,
  scene: ColliderScene,
  dt: number,
  options: DualPetSocialOptions,
): DualPetSocialState {
  const rng = options.rng ?? Math.random;
  const clampedDt = Math.min(0.05, Math.max(0.001, dt));

  if (social.cooldown > 0) {
    social.cooldown = Math.max(0, social.cooldown - clampedDt);
  }

  // Abort active chase gracefully if user starts typing intensely or either pet becomes busy/held
  if (social.mode === 'chase' || social.mode === 'perch_standoff') {
    if (
      options.isUserTyping ||
      options.catBubbleOpen ||
      options.dogBubbleOpen ||
      options.catBusy ||
      options.dogBusy ||
      dog.behavior === 'held' ||
      cat.behavior === 'held'
    ) {
      social.mode = 'none';
      social.timer = 0;
      social.cooldown = Math.max(social.cooldown, 25);
      dog.targetX = null;
      if (dog.behavior === 'chase' || dog.behavior === 'play_bow') {
        dog.vx = 0;
        dog.behavior = options.isUserTyping ? 'lie_quiet' : 'sit';
        dog.stateTimer = 3.5;
        dog.stateElapsed = 0;
      }
      return social;
    }
  }

  // 1. Active Chase state
  if (social.mode === 'chase') {
    social.timer -= clampedDt;
    dog.targetX = cat.x;

    // Transition play_bow -> full sprint chase
    if (dog.behavior === 'play_bow' && dog.stateTimer <= 0.08) {
      dog.behavior = 'chase';
      dog.stateElapsed = 0;
      dog.stateTimer = 4.6;
      dog.facing = cat.x >= dog.x ? 1 : -1;
      dog.vx = dog.facing * 208;
    }

    const dx = Math.abs(cat.x - dog.x);
    const dy = dog.y - cat.y; // > 0 means cat is higher than dog

    // If cat perched on a higher ledge, switch to comedic standoff!
    if (dy > 38 && cat.behavior !== 'jump' && cat.behavior !== 'fall') {
      social.mode = 'perch_standoff';
      social.timer = 3.4;
      dog.vx = 0;
      dog.targetX = null;
      dog.facing = cat.x >= dog.x ? 1 : -1;
      dog.behavior = 'look_up';
      dog.stateElapsed = 0;
      dog.stateTimer = 3.4;
      setDogWhisper(dog, '汪汪！有本事下来玩呀！', 3.0);
      setCatSocialWhisper(cat, '略略略，跳不上来吧喵~', 3.0);
      return social;
    }

    // If dog got blocked at a CSS wall during chase -> standoff
    if (dog.behavior === 'look_up' && dog.blockedWall) {
      social.mode = 'perch_standoff';
      social.timer = 2.6;
      dog.targetX = null;
      setCatSocialWhisper(cat, '边界救了我一命喵~', 2.6);
      return social;
    }

    // When chasing dog closes within 124px on same elevation -> cat reacts & flees!
    if (
      dog.behavior === 'chase' &&
      !social.catReactedToChase &&
      dx < 124 &&
      Math.abs(dy) < 36
    ) {
      social.catReactedToChase = true;
      triggerCatFleeFromDog(
        cat,
        dog.x,
        scene,
        options.allowCatWallJump,
        rng,
        options.bodyScale ?? 1,
      );
    }

    if (social.timer <= 0) {
      social.mode = 'none';
      social.cooldown = 48 + rng() * 52;
      dog.targetX = null;
      if (dog.behavior === 'chase') {
        dog.vx = 0;
        dog.behavior = 'sit';
        dog.stateTimer = 3.2;
        dog.stateElapsed = 0;
        setDogWhisper(dog, '哈赤哈赤…跑累啦汪', 2.4);
      }
    }
    return social;
  }

  // 2. Perch Standoff (dog looking up at elevated cat)
  if (social.mode === 'perch_standoff') {
    social.timer -= clampedDt;
    dog.facing = cat.x >= dog.x ? 1 : -1;
    if (social.timer <= 0) {
      social.mode = 'none';
      social.cooldown = 55 + rng() * 65;
      if (dog.behavior === 'look_up') {
        dog.behavior = 'lie_quiet';
        dog.stateTimer = 6.0;
        dog.stateElapsed = 0;
      }
    }
    return social;
  }

  // 3. Quiet Companionship together (with occasional cat-grooms-dog tender moment!)
  if (social.mode === 'quiet_together') {
    social.timer -= clampedDt;
    if (
      !social.catGroomedDog &&
      social.timer < 6.2 &&
      Math.abs(cat.x - dog.x) <= 78 &&
      !options.isUserTyping &&
      cat.behavior !== 'sleep' &&
      dog.behavior !== 'sleep' &&
      rng() < 0.04
    ) {
      social.catGroomedDog = true;
      social.mode = 'cat_groom_dog';
      social.timer = 2.8;
      cat.vx = 0;
      dog.vx = 0;
      cat.facing = dog.x >= cat.x ? 1 : -1;
      dog.facing = cat.x >= dog.x ? 1 : -1;
      cat.behavior = 'knead';
      cat.stateElapsed = 0;
      cat.stateTimer = 2.8;
      dog.behavior = 'petted';
      dog.stateElapsed = 0;
      dog.stateTimer = 2.8;
      setCatSocialWhisper(cat, '帮你理理呆毛喵~', 2.6);
      setDogWhisper(dog, '汪呜~ 哈吉米最好了！', 2.6);
      return social;
    }
    if (
      social.timer <= 0 ||
      dog.behavior === 'held' ||
      cat.behavior === 'held' ||
      Math.abs(cat.x - dog.x) > 140
    ) {
      social.mode = 'none';
      social.catGroomedDog = false;
      social.cooldown = 36 + rng() * 44;
    }
    return social;
  }

  // 4. Short timed social micro-skits (greet, boop_greet, cat_groom_dog, celebrate_pair, sync_cursor_watch)
  if (
    social.mode === 'greet' ||
    social.mode === 'boop_greet' ||
    social.mode === 'cat_groom_dog' ||
    social.mode === 'celebrate_pair' ||
    social.mode === 'sync_cursor_watch'
  ) {
    social.timer -= clampedDt;
    if (social.timer <= 0) {
      social.mode = 'none';
      social.catGroomedDog = false;
      social.cooldown = 26 + rng() * 34;
    }
    return social;
  }

  // 5. Idle — evaluate launching a new natural dual-pet interaction
  if (
    social.cooldown > 0 ||
    !isCatAvailableForSocial(cat, options) ||
    !isDogAvailableForSocial(dog, options)
  ) {
    return social;
  }

  const dx = Math.abs(cat.x - dog.x);
  const dy = Math.abs(cat.y - dog.y);
  if (dy > 34) return social;

  // Synchronized cursor-watching head-tilt when pointer hovers right above both idle pets!
  if (
    !options.isUserTyping &&
    options.pointerPos &&
    dx >= 34 &&
    dx <= 160 &&
    rng() < 0.04
  ) {
    const midX = (cat.x + dog.x) / 2;
    const midY = (cat.y + dog.y) / 2;
    const ptrDx = Math.abs(options.pointerPos.x - midX);
    const ptrDy = midY - options.pointerPos.y;
    if (ptrDx < 75 && ptrDy > 24 && ptrDy < 130) {
      social.mode = 'sync_cursor_watch';
      social.timer = 2.2;
      cat.vx = 0;
      dog.vx = 0;
      cat.facing = options.pointerPos.x >= cat.x ? 1 : -1;
      dog.facing = options.pointerPos.x >= dog.x ? 1 : -1;
      cat.behavior = 'head_tilt';
      cat.stateElapsed = 0;
      cat.stateTimer = 2.2;
      dog.behavior = 'head_tilt';
      dog.stateElapsed = 0;
      dog.stateTimer = 2.2;
      return social;
    }
  }

  // Quiet companionship when user is typing or both pets are serene
  const sereneMood =
    options.isUserTyping ||
    options.dogMood === 'calm' ||
    (dog.temperament === 'serene' && cat.temperament === 'serene');

  if (sereneMood && dx >= 38 && dx <= 115 && rng() < 0.03) {
    social.mode = 'quiet_together';
    social.catGroomedDog = false;
    social.timer = 11 + rng() * 8;
    dog.vx = 0;
    dog.facing = cat.x >= dog.x ? 1 : -1;
    dog.behavior = cat.behavior === 'sleep' ? 'nap_together' : 'lie_quiet';
    dog.stateElapsed = 0;
    dog.stateTimer = social.timer;
    setDogWhisper(dog, '安静陪在哈吉米旁边守着你~', 3.0);
    return social;
  }

  // Playful chase when lively and user is NOT typing!
  const dogLively =
    options.dogMood === 'playful' ||
    (options.dogMood === 'adaptive' && dog.temperament === 'lively');
  if (
    options.allowChaseCat &&
    !options.isUserTyping &&
    dogLively &&
    dx >= 85 &&
    dx <= 340 &&
    rng() < 0.018
  ) {
    triggerManualDogChaseCat(cat, dog, social, rng);
    return social;
  }

  // Cute nose-boop greeting when passing closely!
  if (!options.isUserTyping && dx >= 32 && dx <= 66 && rng() < 0.03) {
    social.mode = 'boop_greet';
    social.timer = 2.4;
    dog.vx = 0;
    cat.vx = 0;
    dog.facing = cat.x >= dog.x ? 1 : -1;
    cat.facing = dog.x >= cat.x ? 1 : -1;
    dog.behavior = 'head_tilt';
    dog.stateTimer = 2.4;
    dog.stateElapsed = 0;
    cat.behavior = 'head_tilt';
    cat.stateTimer = 2.4;
    cat.stateElapsed = 0;
    setDogWhisper(dog, '碰碰鼻子！今天主人很认真汪~', 2.4);
    setCatSocialWhisper(cat, '嗯哼，一起帮主人干活喵~', 2.4);
  }

  return social;
}
