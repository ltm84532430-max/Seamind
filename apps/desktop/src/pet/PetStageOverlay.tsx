import { frames } from '../performance/scheduler/frame-scheduler';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import type { TaskResource } from '../tasks/types';
import type {
  AgentWorkspaceContextSnapshot,
  TerminalWorkspaceBridge,
} from '../terminal/terminal-types';
import { CatAgentBubble } from './CatAgentBubble';
import {
  beginCatDrag,
  createInitialCatPhysicsState,
  findLedgeBelow,
  getCatDimensions,
  moveCatDrag,
  reactCatToSceneChange,
  releaseCatDrag,
  setCatAgentStatus,
  stepCatPhysics,
  triggerCatAction,
  triggerCatPet,
  triggerCatPlayfulLeap,
} from './cat-physics';
import {
  getPetSizeScale,
  type CatBehaviorState,
  type CatPetPrefs,
  type CatTemperament,
  type ColliderScene,
} from './cat-pet-types';
import { CatSpriteSvg } from './CatSpriteSvg';
import { DogMentorBubble } from './DogMentorBubble';
import {
  beginDogDrag,
  createInitialDogPhysicsState,
  getDogDimensions,
  moveDogDrag,
  reactDogToSceneChange,
  releaseDogDrag,
  setDogMentorStatus,
  stepDogPhysics,
  triggerDogAction,
  triggerDogPet,
  triggerDogPlayfulHop,
} from './dog-physics';
import type { DogBehaviorState, DogPetPrefs } from './dog-pet-types';
import { DogSpriteSvg } from './DogSpriteSvg';
import { scanDomColliderScene } from './dom-collider';
import {
  createInitialDualPetSocialState,
  stepDualPetSocial,
  triggerDualPetCelebrate,
  triggerManualDogChaseCat,
} from './pet-social';
import { useCatPetAgentSession } from './useCatPetAgentSession';
import { useDogMentorSession } from './useDogMentorSession';
import './cat-pet.css';
import './dog-pet.css';

export interface PetStageOverlayProps {
  rootRef: React.RefObject<HTMLElement | null>;
  catPrefs: CatPetPrefs;
  dogPrefs: DogPetPrefs;
  onUpdateCatPrefs: (updater: (prev: CatPetPrefs) => CatPetPrefs) => void;
  onUpdateDogPrefs: (updater: (prev: DogPetPrefs) => DogPetPrefs) => void;
  workspaceContext: AgentWorkspaceContextSnapshot;
  bridge?: TerminalWorkspaceBridge;
  sceneSignature: string;
  chaseSignal: number;
  onOpenTask?: (taskId: string) => void;
  onOpenTaskResource?: (resource: TaskResource) => Promise<boolean>;
  onDogAlertPresenceChange?: (hasAlert: boolean) => void;
}

interface CatRenderSnap {
  behavior: CatBehaviorState;
  temperament: CatTemperament;
  whisper: string | null;
  eyeX: number;
  eyeY: number;
}

interface DogRenderSnap {
  behavior: DogBehaviorState;
  whisper: string | null;
  eyeX: number;
  eyeY: number;
}

const CAT_BEHAVIOR_LABEL: Record<CatBehaviorState, string> = {
  sit: '静坐观察',
  loaf: '揣手面包卷',
  groom: '乖巧理毛',
  stretch: '弓背伸懒腰',
  yawn: '困困打哈欠',
  head_tilt: '歪头好奇看',
  pounce_stalk: '伏地扭臀轻扑',
  knead: '开心踩奶中',
  chase_tail: '追尾巴转圈',
  sleep: '蜷缩打盹',
  walk: '自由巡逻',
  blocked: '撞上边界啦',
  crouch: '蓄力准备跳',
  jump: '轻盈飞跃中',
  fall: '空中下落中',
  land: '稳稳落地',
  held: '拎高高悬空',
  petted: '开心呼噜中',
  working: '专注分析中',
  alert: '有新结果等你',
};

const DOG_BEHAVIOR_LABEL: Record<DogBehaviorState, string> = {
  sit: '端坐守候',
  lie_quiet: '安静趴守',
  sleep: '安心打盹',
  trot: '轻快巡逻',
  sniff_ground: '低头闻地巡查',
  head_tilt: '俏皮歪头杀',
  stretch_bow: '睡醒伸懒腰',
  shake_off: '呼噜抖毛中',
  roll_belly: '翻肚皮求摸',
  dig_excited: '兴奋小碎步',
  spin_happy: '开心转圈撒花',
  blocked_bark: '被边界拦住啦',
  crouch: '小短腿蓄力',
  jump: '蹦跳跨越中',
  fall: '空中下落中',
  land: '稳稳着陆',
  held: '悬空划水中',
  petted: '摇尾撒娇中',
  play_bow: '邀玩扑腾中',
  chase: '追着哈吉米跑',
  look_up: '抬头看哈吉米',
  nap_together: '贴贴打盹中',
  reading: '认真备课中',
  grading: '执笔批改中',
  mistake_alert: '有学习提醒',
  praise: '撒花夸奖中',
};

function computeEyeGaze(
  x: number,
  y: number,
  facing: 1 | -1,
  ptr: { x: number; y: number } | null,
  skip: boolean,
  headOffsetX = 12,
  headOffsetY = 30,
): { eyeX: number; eyeY: number } {
  if (!ptr || skip) return { eyeX: 0, eyeY: 0 };
  const headX = x + facing * headOffsetX;
  const headY = y - headOffsetY;
  const dx = (ptr.x - headX) * facing;
  const dy = ptr.y - headY;
  const dist = Math.hypot(dx, dy) || 1;
  return {
    eyeX: Math.round(Math.max(-2.1, Math.min(2.1, (dx / dist) * 2.1)) * 2) / 2,
    eyeY: Math.round(Math.max(-1.6, Math.min(1.6, (dy / dist) * 1.6)) * 2) / 2,
  };
}

export default function PetStageOverlay({
  rootRef,
  catPrefs,
  dogPrefs,
  onUpdateCatPrefs,
  onUpdateDogPrefs,
  workspaceContext,
  bridge,
  sceneSignature,
  chaseSignal,
  onOpenTask,
  onOpenTaskResource,
  onDogAlertPresenceChange,
}: PetStageOverlayProps) {
  const catHostRef = useRef<HTMLDivElement>(null);
  const catShadowRef = useRef<HTMLDivElement>(null);
  const catBubbleRef = useRef<HTMLElement>(null);
  const catMenuRef = useRef<HTMLDivElement>(null);

  const dogHostRef = useRef<HTMLDivElement>(null);
  const dogShadowRef = useRef<HTMLDivElement>(null);
  const dogBubbleRef = useRef<HTMLElement>(null);
  const dogMenuRef = useRef<HTMLDivElement>(null);

  const [catBubbleOpen, setCatBubbleOpen] = useState(false);
  const [catAnchor, setCatAnchor] = useState({ left: 0, top: 0 });
  const [catMenu, setCatMenu] = useState<{ x: number; y: number } | null>(null);

  const [dogBubbleOpen, setDogBubbleOpen] = useState(false);
  const [dogAnchor, setDogAnchor] = useState({ left: 0, top: 0 });
  const [dogMenu, setDogMenu] = useState<{ x: number; y: number } | null>(null);

  const [catBlinking, setCatBlinking] = useState(false);
  const [dogBlinking, setDogBlinking] = useState(false);
  const [debugScene, setDebugScene] = useState<ColliderScene | null>(null);

  const initialScene = useMemo(() => scanDomColliderScene(rootRef.current), []);
  const sceneRef = useRef<ColliderScene>(initialScene);
  const catPhysRef = useRef(
    createInitialCatPhysicsState(initialScene, catPrefs.lastXRatio),
  );
  const dogPhysRef = useRef(
    createInitialDogPhysicsState(initialScene, dogPrefs.lastXRatio),
  );
  const socialRef = useRef(createInitialDualPetSocialState());

  const sizeScale = getPetSizeScale(catPrefs.sizePreset ?? dogPrefs.sizePreset);
  const sizeScaleRef = useRef(sizeScale);
  sizeScaleRef.current = sizeScale;

  const catDims = useMemo(() => getCatDimensions(sizeScale), [sizeScale]);
  const dogDims = useMemo(() => getDogDimensions(sizeScale), [sizeScale]);

  const catPrefsRef = useRef(catPrefs);
  catPrefsRef.current = catPrefs;
  const dogPrefsRef = useRef(dogPrefs);
  dogPrefsRef.current = dogPrefs;
  const catToolScopeRef = useRef(catPrefs.toolScopeMode);
  catToolScopeRef.current = catPrefs.toolScopeMode;
  const catBubbleOpenRef = useRef(catBubbleOpen);
  catBubbleOpenRef.current = catBubbleOpen;
  const dogBubbleOpenRef = useRef(dogBubbleOpen);
  dogBubbleOpenRef.current = dogBubbleOpen;

  const pointerPosRef = useRef<{ x: number; y: number } | null>(null);
  const lastActivityMsRef = useRef<number>(Date.now());
  const lastKeydownMsRef = useRef<number>(0);

  const catDragRef = useRef<{
    pointerId: number;
    downX: number;
    downY: number;
    lastX: number;
    lastTime: number;
    offsetX: number;
    offsetY: number;
    moved: boolean;
  } | null>(null);

  const dogDragRef = useRef<{
    pointerId: number;
    downX: number;
    downY: number;
    lastX: number;
    lastTime: number;
    offsetX: number;
    offsetY: number;
    moved: boolean;
  } | null>(null);

  const [catSnap, setCatSnap] = useState<CatRenderSnap>(() => ({
    behavior: catPhysRef.current.behavior,
    temperament: catPhysRef.current.temperament,
    whisper: catPhysRef.current.whisper,
    eyeX: 0,
    eyeY: 0,
  }));

  const [dogSnap, setDogSnap] = useState<DogRenderSnap>(() => ({
    behavior: dogPhysRef.current.behavior,
    whisper: dogPhysRef.current.whisper,
    eyeX: 0,
    eyeY: 0,
  }));

  const syncRenderSnapshots = useCallback(() => {
    const ptr = pointerPosRef.current;
    const scale = sizeScaleRef.current;
    const curCatDims = getCatDimensions(scale);
    const curDogDims = getDogDimensions(scale);

    if (catPrefsRef.current.enabled) {
      const c = catPhysRef.current;
      const gaze = computeEyeGaze(
        c.x,
        c.y,
        c.facing,
        ptr,
        c.behavior === 'sleep' ||
          c.behavior === 'loaf' ||
          c.behavior === 'stretch' ||
          c.behavior === 'yawn' ||
          c.behavior === 'knead' ||
          c.behavior === 'petted' ||
          c.behavior === 'working',
        curCatDims.headOffsetX,
        curCatDims.headOffsetY,
      );
      setCatSnap((prev) =>
        prev.behavior === c.behavior &&
        prev.temperament === c.temperament &&
        prev.whisper === c.whisper &&
        prev.eyeX === gaze.eyeX &&
        prev.eyeY === gaze.eyeY
          ? prev
          : {
              behavior: c.behavior,
              temperament: c.temperament,
              whisper: c.whisper,
              eyeX: gaze.eyeX,
              eyeY: gaze.eyeY,
            },
      );
    }

    if (dogPrefsRef.current.enabled) {
      const d = dogPhysRef.current;
      const gaze = computeEyeGaze(
        d.x,
        d.y,
        d.facing,
        ptr,
        d.behavior === 'sleep' ||
          d.behavior === 'nap_together' ||
          d.behavior === 'roll_belly' ||
          d.behavior === 'stretch_bow' ||
          d.behavior === 'shake_off' ||
          d.behavior === 'spin_happy' ||
          d.behavior === 'petted' ||
          d.behavior === 'praise' ||
          d.behavior === 'reading' ||
          d.behavior === 'grading',
        curDogDims.headOffsetX,
        curDogDims.headOffsetY,
      );
      setDogSnap((prev) =>
        prev.behavior === d.behavior &&
        prev.whisper === d.whisper &&
        prev.eyeX === gaze.eyeX &&
        prev.eyeY === gaze.eyeY
          ? prev
          : {
              behavior: d.behavior,
              whisper: d.whisper,
              eyeX: gaze.eyeX,
              eyeY: gaze.eyeY,
            },
      );
    }
  }, []);

  const handleCatStatusChange = useCallback(
    (
      status: 'idle' | 'working' | 'approval' | 'done' | 'error',
      options?: { bubbleOpen?: boolean; whisper?: string },
    ) => {
      setCatAgentStatus(catPhysRef.current, status, options);
      syncRenderSnapshots();
    },
    [syncRenderSnapshots],
  );

  const handleDogStatusChange = useCallback(
    (
      status: 'idle' | 'reading' | 'grading' | 'alert' | 'praise',
      options?: { bubbleOpen?: boolean; whisper?: string },
    ) => {
      if (status === 'praise' && catPrefsRef.current.enabled) {
        const celebrated = triggerDualPetCelebrate(
          catPhysRef.current,
          dogPhysRef.current,
          socialRef.current,
        );
        if (celebrated) {
          syncRenderSnapshots();
          return;
        }
      }
      setDogMentorStatus(dogPhysRef.current, status, options);
      syncRenderSnapshots();
    },
    [syncRenderSnapshots],
  );

  const catSession = useCatPetAgentSession({
    workspaceContext,
    bridge,
    toolScopeModeRef: catToolScopeRef,
    popoverOpenRef: catBubbleOpenRef,
    onStatusChange: handleCatStatusChange,
  });

  const dogSession = useDogMentorSession({
    enabled: dogPrefs.enabled,
    prefsRef: dogPrefsRef,
    workspaceContext,
    bridge,
    bubbleOpenRef: dogBubbleOpenRef,
    lastActivityMsRef,
    lastKeydownMsRef,
    onStatusChange: handleDogStatusChange,
  });

  useEffect(() => {
    onDogAlertPresenceChange?.(
      Boolean(dogSession.activeAlert || dogSession.hasUnread),
    );
  }, [dogSession.activeAlert, dogSession.hasUnread, onDogAlertPresenceChange]);

  const applyTransformsToDom = useCallback(() => {
    const scale = sizeScaleRef.current;
    const curCatDims = getCatDimensions(scale);
    const curDogDims = getDogDimensions(scale);

    if (catPrefsRef.current.enabled) {
      const el = catHostRef.current;
      const shadow = catShadowRef.current;
      const c = catPhysRef.current;
      if (el) {
        const tx = Math.round((c.x - curCatDims.bodyWidth / 2) * 10) / 10;
        const ty = Math.round((c.y - curCatDims.bodyHeight) * 10) / 10;
        el.style.transform = `translate3d(${tx}px, ${ty}px, 0)`;
        const inner = el.firstElementChild as HTMLElement | null;
        if (inner) {
          inner.style.transform = `scale(${(c.facing * c.scaleX).toFixed(3)}, ${c.scaleY.toFixed(3)}) rotate(${c.dragTiltDeg.toFixed(2)}deg)`;
        }
      }
      if (shadow) {
        const below = findLedgeBelow(sceneRef.current, c.x, c.y - 2, 10);
        const altitude = Math.max(0, below.y - c.y);
        const shadowScale = Math.max(0.32, 1 - altitude / 240);
        const opacity = Math.max(0.08, 0.34 - altitude / 420);
        shadow.style.transform = `translate3d(${Math.round(c.x - curCatDims.shadowWidth / 2)}px, ${Math.round(below.y - 3)}px, 0) scaleX(${shadowScale.toFixed(3)})`;
        shadow.style.opacity = opacity.toFixed(3);
      }
    }

    if (dogPrefsRef.current.enabled) {
      const el = dogHostRef.current;
      const shadow = dogShadowRef.current;
      const d = dogPhysRef.current;
      if (el) {
        const tx = Math.round((d.x - curDogDims.bodyWidth / 2) * 10) / 10;
        const ty = Math.round((d.y - curDogDims.bodyHeight) * 10) / 10;
        el.style.transform = `translate3d(${tx}px, ${ty}px, 0)`;
        const inner = el.firstElementChild as HTMLElement | null;
        if (inner) {
          inner.style.transform = `scale(${(d.facing * d.scaleX).toFixed(3)}, ${d.scaleY.toFixed(3)}) rotate(${d.dragTiltDeg.toFixed(2)}deg)`;
        }
      }
      if (shadow) {
        const below = findLedgeBelow(sceneRef.current, d.x, d.y - 2, 10);
        const altitude = Math.max(0, below.y - d.y);
        const shadowScale = Math.max(0.34, 1 - altitude / 240);
        const opacity = Math.max(0.08, 0.36 - altitude / 420);
        shadow.style.transform = `translate3d(${Math.round(d.x - curDogDims.shadowWidth / 2)}px, ${Math.round(below.y - 3)}px, 0) scaleX(${shadowScale.toFixed(3)})`;
        shadow.style.opacity = opacity.toFixed(3);
      }
    }
  }, []);

  const rescanScene = useCallback(
    (workspaceSwitched = false) => {
      const nextScene = scanDomColliderScene(rootRef.current);
      sceneRef.current = nextScene;
      const isUserTyping = Date.now() - lastKeydownMsRef.current < 4000;
      const bodyScale = sizeScaleRef.current;
      if (catPrefsRef.current.enabled) {
        reactCatToSceneChange(catPhysRef.current, nextScene, {
          allowWallJump: catPrefsRef.current.allowWallJump,
          workspaceSwitched,
          bodyScale,
        });
      }
      if (dogPrefsRef.current.enabled) {
        reactDogToSceneChange(dogPhysRef.current, nextScene, {
          allowWallJump: dogPrefsRef.current.allowWallJump,
          workspaceSwitched,
          isUserTyping,
          bodyScale,
        });
      }
      applyTransformsToDom();
      syncRenderSnapshots();
      if (catPrefsRef.current.showColliderDebug) {
        setDebugScene(nextScene);
      }
    },
    [applyTransformsToDom, rootRef, syncRenderSnapshots],
  );

  // Re-scan CSS borders on workspace / split / sidebar layout changes
  const prevSigRef = useRef(sceneSignature);
  useEffect(() => {
    const switched = prevSigRef.current !== sceneSignature;
    prevSigRef.current = sceneSignature;
    const raf = window.requestAnimationFrame(() => rescanScene(switched));
    const delayed = window.setTimeout(() => rescanScene(false), 260);
    return () => {
      window.cancelAnimationFrame(raf);
      window.clearTimeout(delayed);
    };
  }, [rescanScene, sceneSignature]);

  useEffect(() => {
    if (catPrefs.showColliderDebug) {
      setDebugScene(scanDomColliderScene(rootRef.current));
    } else {
      setDebugScene(null);
    }
  }, [catPrefs.showColliderDebug, rootRef]);

  useEffect(() => {
    let timer: number | null = null;
    const scheduleRescan = () => {
      if (timer !== null) window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        timer = null;
        rescanScene(false);
      }, 140);
    };
    window.addEventListener('resize', scheduleRescan);
    const root = rootRef.current;
    let observer: ResizeObserver | null = null;
    if (root && typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(scheduleRescan);
      observer.observe(root);
    }
    const onGlobalPointerUp = () => {
      if (!catDragRef.current && !dogDragRef.current) scheduleRescan();
    };
    window.addEventListener('pointerup', onGlobalPointerUp, { passive: true });
    return () => {
      if (timer !== null) window.clearTimeout(timer);
      window.removeEventListener('resize', scheduleRescan);
      window.removeEventListener('pointerup', onGlobalPointerUp);
      observer?.disconnect();
    };
  }, [rescanScene, rootRef]);

  // Global passive activity, pointer gaze & typing-silence tracking
  useEffect(() => {
    const onPointerMove = (event: PointerEvent) => {
      pointerPosRef.current = { x: event.clientX, y: event.clientY };
      lastActivityMsRef.current = Date.now();
    };
    const onActivity = () => {
      lastActivityMsRef.current = Date.now();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      const now = Date.now();
      lastActivityMsRef.current = now;
      if (
        !event.ctrlKey &&
        !event.metaKey &&
        !event.altKey &&
        event.key.length === 1
      ) {
        lastKeydownMsRef.current = now;
      }
    };
    window.addEventListener('pointermove', onPointerMove, { passive: true });
    window.addEventListener('pointerdown', onActivity, { passive: true });
    window.addEventListener('wheel', onActivity, { passive: true });
    window.addEventListener('keydown', onKeyDown, { passive: true });
    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerdown', onActivity);
      window.removeEventListener('wheel', onActivity);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, []);

  // Natural independent blinking for cat & dog
  useEffect(() => {
    let alive = true;
    let catTimer = 0;
    let catOpen = 0;
    let dogTimer = 0;
    let dogOpen = 0;
    const schedCat = () => {
      catTimer = window.setTimeout(
        () => {
          if (!alive) return;
          setCatBlinking(true);
          catOpen = window.setTimeout(() => {
            if (!alive) return;
            setCatBlinking(false);
            schedCat();
          }, 135);
        },
        2600 + Math.random() * 4200,
      );
    };
    const schedDog = () => {
      dogTimer = window.setTimeout(
        () => {
          if (!alive) return;
          setDogBlinking(true);
          dogOpen = window.setTimeout(() => {
            if (!alive) return;
            setDogBlinking(false);
            schedDog();
          }, 145);
        },
        3100 + Math.random() * 4600,
      );
    };
    schedCat();
    schedDog();
    return () => {
      alive = false;
      window.clearTimeout(catTimer);
      window.clearTimeout(catOpen);
      window.clearTimeout(dogTimer);
      window.clearTimeout(dogOpen);
    };
  }, []);

  // Trigger manual chase from topbar menu or dog settings
  const lastChaseSignalRef = useRef(chaseSignal);
  useEffect(() => {
    if (chaseSignal === lastChaseSignalRef.current) return;
    lastChaseSignalRef.current = chaseSignal;
    if (!catPrefsRef.current.enabled || !dogPrefsRef.current.enabled) return;
    setDogBubbleOpen(false);
    setCatBubbleOpen(false);
    triggerManualDogChaseCat(
      catPhysRef.current,
      dogPhysRef.current,
      socialRef.current,
    );
    syncRenderSnapshots();
  }, [chaseSignal, syncRenderSnapshots]);

  // Unified 30fps Dual-Pet Physics + Social Choreography Loop
  useEffect(() => {
    let rafId = 0;
    let lastTs = performance.now();
    let uiSyncAccum = 0;

    const tick = (now: number) => {
      if (now - lastTs < 32) {
        rafId = frames.request(null, tick, 2);
        return;
      }
      if (document.hidden) {
        lastTs = now;
        rafId = frames.request(null, tick, 2);
        return;
      }
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000));
      lastTs = now;
      const isUserTyping = Date.now() - lastKeydownMsRef.current < 4000;
      const bodyScale = sizeScaleRef.current;

      if (catPrefsRef.current.enabled) {
        stepCatPhysics(catPhysRef.current, sceneRef.current, dt, {
          mood: catPrefsRef.current.mood,
          allowWallJump: catPrefsRef.current.allowWallJump,
          bubbleOpen: catBubbleOpenRef.current,
          isUserTyping,
          bodyScale,
        });
      }

      if (dogPrefsRef.current.enabled) {
        stepDogPhysics(dogPhysRef.current, sceneRef.current, dt, {
          mood: dogPrefsRef.current.mood,
          allowWallJump: dogPrefsRef.current.allowWallJump,
          bubbleOpen: dogBubbleOpenRef.current,
          isUserTyping,
          bodyScale,
        });
      }

      if (catPrefsRef.current.enabled && dogPrefsRef.current.enabled) {
        stepDualPetSocial(
          catPhysRef.current,
          dogPhysRef.current,
          socialRef.current,
          sceneRef.current,
          dt,
          {
            allowChaseCat: dogPrefsRef.current.allowChaseCat,
            allowCatWallJump: catPrefsRef.current.allowWallJump,
            catMood: catPrefsRef.current.mood,
            dogMood: dogPrefsRef.current.mood,
            catBubbleOpen: catBubbleOpenRef.current,
            dogBubbleOpen: dogBubbleOpenRef.current,
            catBusy: catSession.isBusyRef.current,
            dogBusy: dogSession.isBusyRef.current,
            isUserTyping,
            bodyScale,
            pointerPos: pointerPosRef.current,
          },
        );
      }

      applyTransformsToDom();

      uiSyncAccum += dt;
      if (uiSyncAccum >= 0.08) {
        uiSyncAccum = 0;
        syncRenderSnapshots();
      }
      rafId = frames.request(null, tick, 2);
    };

    applyTransformsToDom();
    rafId = frames.request(null, tick, 2);
    return () => frames.cancel(rafId);
  }, [
    applyTransformsToDom,
    catSession.isBusyRef,
    dogSession.isBusyRef,
    syncRenderSnapshots,
  ]);

  // Close open popovers / context menus on outside click or Escape
  useEffect(() => {
    if (!catBubbleOpen && !dogBubbleOpen && !catMenu && !dogMenu) return;
    const onDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (
        catBubbleRef.current?.contains(target) ||
        catMenuRef.current?.contains(target) ||
        catHostRef.current?.contains(target) ||
        dogBubbleRef.current?.contains(target) ||
        dogMenuRef.current?.contains(target) ||
        dogHostRef.current?.contains(target)
      ) {
        return;
      }
      setCatBubbleOpen(false);
      setDogBubbleOpen(false);
      setCatMenu(null);
      setDogMenu(null);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setCatBubbleOpen(false);
        setDogBubbleOpen(false);
        setCatMenu(null);
        setDogMenu(null);
      }
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [catBubbleOpen, catMenu, dogBubbleOpen, dogMenu]);

  const computeAnchorFor = useCallback(
    (x: number, y: number, bodyH: number, popW: number, popH: number) => {
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      let left = x - popW / 2;
      if (left < 14) left = 14;
      if (left + popW > vw - 14) left = vw - popW - 14;
      let top = y - bodyH - popH - 14;
      if (top < sceneRef.current.topInset + 10) {
        top = Math.min(
          vh - popH - 14,
          Math.max(sceneRef.current.topInset + 10, y + 12),
        );
      }
      return { left: Math.round(left), top: Math.round(top) };
    },
    [],
  );

  const openCatBubble = useCallback(() => {
    const c = catPhysRef.current;
    const dims = getCatDimensions(sizeScaleRef.current);
    setCatAnchor(computeAnchorFor(c.x, c.y, dims.bodyHeight, 404, 470));
    setDogBubbleOpen(false);
    setCatBubbleOpen(true);
    catSession.clearUnread();
    if (!catSession.isBusyRef.current && c.behavior === 'alert') {
      setCatAgentStatus(c, 'idle');
    }
    syncRenderSnapshots();
  }, [catSession, computeAnchorFor, syncRenderSnapshots]);

  const openDogBubble = useCallback(() => {
    const d = dogPhysRef.current;
    const dims = getDogDimensions(sizeScaleRef.current);
    setDogAnchor(computeAnchorFor(d.x, d.y, dims.bodyHeight, 414, 495));
    setCatBubbleOpen(false);
    setDogBubbleOpen(true);
    dogSession.clearUnread();
    if (!dogSession.isBusyRef.current && d.behavior === 'mistake_alert') {
      setDogMentorStatus(d, 'idle', { bubbleOpen: true });
    }
    syncRenderSnapshots();
  }, [computeAnchorFor, dogSession, syncRenderSnapshots]);

  const handleCallCatFromDog = useCallback(
    (prompt?: string) => {
      setDogBubbleOpen(false);
      if (!catPrefsRef.current.enabled) {
        onUpdateCatPrefs((prev) => ({ ...prev, enabled: true }));
      }
      window.setTimeout(() => {
        openCatBubble();
        if (prompt) {
          void catSession.handleSubmitPrompt(prompt);
        }
      }, 60);
    },
    [catSession, onUpdateCatPrefs, openCatBubble],
  );

  const handleOpenTaskFromDog = useCallback(
    (taskId: string, resource?: TaskResource | null) => {
      if (resource && onOpenTaskResource) {
        void onOpenTaskResource(resource).then((opened) => {
          if (!opened) onOpenTask?.(taskId);
        });
        return;
      }
      onOpenTask?.(taskId);
    },
    [onOpenTask, onOpenTaskResource],
  );

  // Cat pointer handlers
  const onCatPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    setCatMenu(null);
    event.currentTarget.setPointerCapture(event.pointerId);
    const c = catPhysRef.current;
    catDragRef.current = {
      pointerId: event.pointerId,
      downX: event.clientX,
      downY: event.clientY,
      lastX: event.clientX,
      lastTime: performance.now(),
      offsetX: c.x - event.clientX,
      offsetY: c.y - event.clientY,
      moved: false,
    };
  };

  const onCatPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = catDragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    if (
      !drag.moved &&
      Math.hypot(event.clientX - drag.downX, event.clientY - drag.downY) > 5
    ) {
      drag.moved = true;
      setCatBubbleOpen(false);
      beginCatDrag(catPhysRef.current);
      syncRenderSnapshots();
    }
    if (drag.moved) {
      const now = performance.now();
      const dt = (now - drag.lastTime) / 1000;
      const dx = event.clientX - drag.lastX;
      drag.lastX = event.clientX;
      drag.lastTime = now;
      moveCatDrag(
        catPhysRef.current,
        event.clientX + drag.offsetX,
        event.clientY + drag.offsetY,
        dx,
        dt,
        sceneRef.current,
        sizeScaleRef.current,
      );
      applyTransformsToDom();
    }
  };

  const onCatPointerEnd = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = catDragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    catDragRef.current = null;
    if (drag.moved) {
      sceneRef.current = scanDomColliderScene(rootRef.current);
      releaseCatDrag(catPhysRef.current, sceneRef.current);
      const ratio = Math.max(
        0.06,
        Math.min(
          0.94,
          catPhysRef.current.x / Math.max(1, sceneRef.current.width),
        ),
      );
      onUpdateCatPrefs((prev) => ({ ...prev, lastXRatio: ratio }));
      applyTransformsToDom();
      syncRenderSnapshots();
      return;
    }
    if (catBubbleOpen) setCatBubbleOpen(false);
    else openCatBubble();
  };

  // Dog pointer handlers
  const onDogPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    setDogMenu(null);
    event.currentTarget.setPointerCapture(event.pointerId);
    const d = dogPhysRef.current;
    dogDragRef.current = {
      pointerId: event.pointerId,
      downX: event.clientX,
      downY: event.clientY,
      lastX: event.clientX,
      lastTime: performance.now(),
      offsetX: d.x - event.clientX,
      offsetY: d.y - event.clientY,
      moved: false,
    };
  };

  const onDogPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dogDragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    if (
      !drag.moved &&
      Math.hypot(event.clientX - drag.downX, event.clientY - drag.downY) > 5
    ) {
      drag.moved = true;
      setDogBubbleOpen(false);
      beginDogDrag(dogPhysRef.current);
      syncRenderSnapshots();
    }
    if (drag.moved) {
      const now = performance.now();
      const dt = (now - drag.lastTime) / 1000;
      const dx = event.clientX - drag.lastX;
      drag.lastX = event.clientX;
      drag.lastTime = now;
      moveDogDrag(
        dogPhysRef.current,
        event.clientX + drag.offsetX,
        event.clientY + drag.offsetY,
        dx,
        dt,
        sceneRef.current,
        sizeScaleRef.current,
      );
      applyTransformsToDom();
    }
  };

  const onDogPointerEnd = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dogDragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    dogDragRef.current = null;
    if (drag.moved) {
      sceneRef.current = scanDomColliderScene(rootRef.current);
      releaseDogDrag(dogPhysRef.current, sceneRef.current);
      const ratio = Math.max(
        0.06,
        Math.min(
          0.94,
          dogPhysRef.current.x / Math.max(1, sceneRef.current.width),
        ),
      );
      onUpdateDogPrefs((prev) => ({ ...prev, lastXRatio: ratio }));
      applyTransformsToDom();
      syncRenderSnapshots();
      return;
    }
    if (dogBubbleOpen) setDogBubbleOpen(false);
    else openDogBubble();
  };

  const handleCatContextMenu = (event: ReactMouseEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    setCatBubbleOpen(false);
    setDogMenu(null);
    setCatMenu({
      x: Math.min(event.clientX, window.innerWidth - 196),
      y: Math.min(event.clientY, window.innerHeight - 240),
    });
  };

  const handleDogContextMenu = (event: ReactMouseEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    setDogBubbleOpen(false);
    setCatMenu(null);
    setDogMenu({
      x: Math.min(event.clientX, window.innerWidth - 196),
      y: Math.min(event.clientY, window.innerHeight - 250),
    });
  };

  const wallCount = sceneRef.current.walls.length;
  const ledgeCount = sceneRef.current.ledges.length;
  const stageSizeVars = useMemo(
    () =>
      ({
        '--pet-cat-w': `${catDims.bodyWidth}px`,
        '--pet-cat-h': `${catDims.bodyHeight}px`,
        '--pet-cat-sprite-w': `${catDims.spriteWidth}px`,
        '--pet-cat-sprite-h': `${catDims.spriteHeight}px`,
        '--pet-cat-shadow-w': `${catDims.shadowWidth}px`,
        '--pet-dog-w': `${dogDims.bodyWidth}px`,
        '--pet-dog-h': `${dogDims.bodyHeight}px`,
        '--pet-dog-sprite-w': `${dogDims.spriteWidth}px`,
        '--pet-dog-sprite-h': `${dogDims.spriteHeight}px`,
        '--pet-dog-shadow-w': `${dogDims.shadowWidth}px`,
      }) as CSSProperties,
    [catDims, dogDims],
  );

  // Immediately re-sync DOM geometry whenever size preset changes
  useEffect(() => {
    applyTransformsToDom();
  }, [applyTransformsToDom, sizeScale]);

  return (
    <div className="cat-pet-root" style={stageSizeVars} aria-live="polite">
      {debugScene && (
        <div className="cat-debug-layer" aria-hidden="true">
          {debugScene.walls.map((wall) => (
            <div
              key={wall.id}
              className="cat-debug-wall"
              style={{
                left: `${wall.x - 1}px`,
                top: `${wall.top}px`,
                height: `${wall.bottom - wall.top}px`,
              }}
            >
              <span className="cat-debug-tag">{wall.label}</span>
            </div>
          ))}
          {debugScene.ledges
            .filter((l) => l.kind !== 'floor')
            .map((ledge) => (
              <div
                key={ledge.id}
                className="cat-debug-ledge"
                style={{
                  left: `${ledge.left}px`,
                  top: `${ledge.y - 1}px`,
                  width: `${ledge.right - ledge.left}px`,
                }}
              >
                <span className="cat-debug-tag">{ledge.label}</span>
              </div>
            ))}
        </div>
      )}

      {/* ==================== HAJI-MI (CAT) ==================== */}
      {catPrefs.enabled && (
        <>
          <div
            ref={catShadowRef}
            className="cat-pet-shadow"
            aria-hidden="true"
          />
          <div
            ref={catHostRef}
            className={`cat-pet-actor is-${catSnap.behavior}`}
            role="button"
            tabIndex={0}
            aria-label={`哈吉米灵猫（${CAT_BEHAVIOR_LABEL[catSnap.behavior]}），点击打开 Agent 对话，拖拽可拎起`}
            title="哈吉米（灵猫）· 点击打开随身 Agent · 双击摸摸头 · 拖拽拎起 · 右键菜单"
            onPointerDown={onCatPointerDown}
            onPointerMove={onCatPointerMove}
            onPointerUp={onCatPointerEnd}
            onPointerCancel={onCatPointerEnd}
            onDoubleClick={() => {
              setCatBubbleOpen(false);
              triggerCatPet(catPhysRef.current);
              syncRenderSnapshots();
            }}
            onContextMenu={handleCatContextMenu}
            onKeyDown={(event) => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                if (catBubbleOpen) setCatBubbleOpen(false);
                else openCatBubble();
              }
            }}
          >
            <div className="cat-pet-sprite-wrap">
              <CatSpriteSvg
                skin={catPrefs.skin}
                behavior={catSnap.behavior}
                eyeX={catSnap.eyeX}
                eyeY={catSnap.eyeY}
                blinking={catBlinking}
                sizeScale={sizeScale}
              />
            </div>

            {(catSession.isBusy || catSession.hasUnreadResult) &&
              !catBubbleOpen && (
                <span
                  className={`cat-pet-status-pill${catSession.isBusy ? ' is-busy' : ' is-unread'}`}
                  aria-hidden="true"
                >
                  {catSession.isBusy ? '…' : '!'}
                </span>
              )}

            {catPrefs.showWhispers && catSnap.whisper && !catBubbleOpen && (
              <div className="cat-pet-whisper" role="status">
                {catSnap.whisper}
              </div>
            )}
          </div>

          {catBubbleOpen && (
            <CatAgentBubble
              bubbleRef={catBubbleRef}
              anchor={catAnchor}
              onAnchorChange={setCatAnchor}
              prefs={catPrefs}
              onUpdatePrefs={onUpdateCatPrefs}
              behavior={catSnap.behavior}
              behaviorLabel={CAT_BEHAVIOR_LABEL[catSnap.behavior]}
              temperament={catSnap.temperament}
              wallCount={wallCount}
              ledgeCount={ledgeCount}
              workspaceContext={workspaceContext}
              bridge={bridge}
              turns={catSession.turns}
              isBusy={catSession.isBusy}
              onSubmitPrompt={(text) =>
                void catSession.handleSubmitPrompt(text)
              }
              onCancelActive={catSession.handleCancelActive}
              onClearHistory={catSession.clearHistory}
              onResolveKnowledgeProposal={
                catSession.handleResolveKnowledgeProposal
              }
              onResolveTerminalProposal={
                catSession.handleResolveTerminalProposal
              }
              onHandOffToSplitAgent={() => {
                setCatBubbleOpen(false);
                catSession.handleHandOffToSplitAgent();
              }}
              onPetCat={() => {
                setCatBubbleOpen(false);
                triggerCatPet(catPhysRef.current);
                syncRenderSnapshots();
              }}
              onPlayfulLeap={() => {
                setCatBubbleOpen(false);
                sceneRef.current = scanDomColliderScene(rootRef.current);
                triggerCatPlayfulLeap(
                  catPhysRef.current,
                  sceneRef.current,
                  catPrefs.allowWallJump,
                  Math.random,
                  sizeScaleRef.current,
                );
                syncRenderSnapshots();
              }}
              onRescanScene={() => rescanScene(false)}
              onClose={() => setCatBubbleOpen(false)}
            />
          )}

          {catMenu && (
            <div
              ref={catMenuRef}
              className="cat-pet-context-menu"
              role="menu"
              style={{ left: `${catMenu.x}px`, top: `${catMenu.y}px` }}
            >
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setCatMenu(null);
                  openCatBubble();
                }}
              >
                打开哈吉米 Agent 对话
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setCatMenu(null);
                  onUpdateCatPrefs((prev) => ({
                    ...prev,
                    toolScopeMode:
                      prev.toolScopeMode === 'focused' ? 'all' : 'focused',
                  }));
                }}
              >
                {catPrefs.toolScopeMode === 'focused'
                  ? '切换为全软件跨模块模式'
                  : '切换回当前主页面聚焦'}
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setCatMenu(null);
                  sceneRef.current = scanDomColliderScene(rootRef.current);
                  triggerCatPlayfulLeap(
                    catPhysRef.current,
                    sceneRef.current,
                    catPrefs.allowWallJump,
                    Math.random,
                    sizeScaleRef.current,
                  );
                  syncRenderSnapshots();
                }}
              >
                试跳 / 翻越边界
              </button>
              <div
                className="pet-menu-quick-row"
                role="group"
                aria-label="哈吉米动作点播"
              >
                {(
                  [
                    ['stretch', '伸懒腰'],
                    ['loaf', '揣手'],
                    ['knead', '踩奶'],
                    ['chase_tail', '追尾'],
                  ] as const
                ).map(([act, label]) => (
                  <button
                    key={act}
                    type="button"
                    className="pet-menu-quick-chip"
                    onClick={() => {
                      setCatMenu(null);
                      triggerCatAction(catPhysRef.current, act);
                      syncRenderSnapshots();
                    }}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setCatMenu(null);
                  onUpdateCatPrefs((prev) => ({
                    ...prev,
                    mood: prev.mood === 'nap' ? 'adaptive' : 'nap',
                  }));
                }}
              >
                {catPrefs.mood === 'nap'
                  ? '唤醒哈吉米'
                  : '原地趴睡（停止走动）'}
              </button>
              <div className="cat-menu-sep" role="separator" />
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setCatMenu(null);
                  onUpdateCatPrefs((prev) => ({ ...prev, enabled: false }));
                }}
              >
                收起哈吉米 (Ctrl+Shift+K)
              </button>
            </div>
          )}
        </>
      )}

      {/* ==================== HAJI-WANG (DOG MENTOR) ==================== */}
      {dogPrefs.enabled && (
        <>
          <div
            ref={dogShadowRef}
            className="dog-pet-shadow"
            aria-hidden="true"
          />
          <div
            ref={dogHostRef}
            className={`dog-pet-actor is-${dogSnap.behavior}`}
            role="button"
            tabIndex={0}
            aria-label={`哈吉汪代码老师（${DOG_BEHAVIOR_LABEL[dogSnap.behavior]}），点击打开督导与课堂气泡，拖拽可拎起`}
            title="哈吉汪（代码老师）· 点击查看未完成任务/专注统计与课堂提问 · 双击摸摸头 · 拖拽拎起 · 右键菜单"
            onPointerDown={onDogPointerDown}
            onPointerMove={onDogPointerMove}
            onPointerUp={onDogPointerEnd}
            onPointerCancel={onDogPointerEnd}
            onDoubleClick={() => {
              setDogBubbleOpen(false);
              triggerDogPet(dogPhysRef.current);
              syncRenderSnapshots();
            }}
            onContextMenu={handleDogContextMenu}
            onKeyDown={(event) => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                if (dogBubbleOpen) setDogBubbleOpen(false);
                else openDogBubble();
              }
            }}
          >
            <div className="dog-pet-sprite-wrap">
              <DogSpriteSvg
                skin={dogPrefs.skin}
                behavior={dogSnap.behavior}
                eyeX={dogSnap.eyeX}
                eyeY={dogSnap.eyeY}
                blinking={dogBlinking}
                sizeScale={sizeScale}
              />
            </div>

            {(dogSession.isBusy ||
              dogSession.hasUnread ||
              dogSession.activeAlert) &&
              !dogBubbleOpen && (
                <span
                  className={`dog-pet-status-pill${dogSession.isBusy ? ' is-busy' : ' is-alert'}`}
                  aria-hidden="true"
                >
                  {dogSession.isBusy ? '…' : '!'}
                </span>
              )}

            {dogPrefs.showWhispers && dogSnap.whisper && !dogBubbleOpen && (
              <div className="dog-pet-whisper" role="status">
                {dogSnap.whisper}
              </div>
            )}
          </div>

          {dogBubbleOpen && (
            <DogMentorBubble
              bubbleRef={dogBubbleRef}
              anchor={dogAnchor}
              onAnchorChange={setDogAnchor}
              prefs={dogPrefs}
              onUpdatePrefs={onUpdateDogPrefs}
              catEnabled={catPrefs.enabled}
              behavior={dogSnap.behavior}
              behaviorLabel={DOG_BEHAVIOR_LABEL[dogSnap.behavior]}
              workspaceContext={workspaceContext}
              bridge={bridge}
              sensorSnapshot={dogSession.sensorSnapshot}
              activeAlert={dogSession.activeAlert}
              turns={dogSession.turns}
              isBusy={dogSession.isBusy}
              onSubmitPrompt={(text) =>
                void dogSession.handleSubmitPrompt(text)
              }
              onCancelActive={dogSession.handleCancelActive}
              onClearHistory={dogSession.clearHistory}
              onRefreshTasks={() => void dogSession.refreshTasksAndHabits()}
              onOpenTask={handleOpenTaskFromDog}
              onNavigateTasksWorkspace={() =>
                bridge?.onNavigateWorkspace?.('tasks')
              }
              onSnoozeAlert={dogSession.handleSnoozeAlert}
              onDismissAlert={dogSession.handleDismissAlert}
              onCallCatHelper={handleCallCatFromDog}
              onPetDog={() => {
                setDogBubbleOpen(false);
                triggerDogPet(dogPhysRef.current);
                syncRenderSnapshots();
              }}
              onChaseCat={() => {
                if (!catPrefs.enabled) return;
                setDogBubbleOpen(false);
                triggerManualDogChaseCat(
                  catPhysRef.current,
                  dogPhysRef.current,
                  socialRef.current,
                );
                syncRenderSnapshots();
              }}
              onPlayfulHop={() => {
                setDogBubbleOpen(false);
                sceneRef.current = scanDomColliderScene(rootRef.current);
                triggerDogPlayfulHop(
                  dogPhysRef.current,
                  sceneRef.current,
                  dogPrefs.allowWallJump,
                  sizeScaleRef.current,
                );
                syncRenderSnapshots();
              }}
              onClose={() => setDogBubbleOpen(false)}
            />
          )}

          {dogMenu && (
            <div
              ref={dogMenuRef}
              className="cat-pet-context-menu"
              role="menu"
              style={{ left: `${dogMenu.x}px`, top: `${dogMenu.y}px` }}
            >
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setDogMenu(null);
                  openDogBubble();
                }}
              >
                打开哈吉汪代码课堂
              </button>
              {catPrefs.enabled && (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setDogMenu(null);
                    triggerManualDogChaseCat(
                      catPhysRef.current,
                      dogPhysRef.current,
                      socialRef.current,
                    );
                    syncRenderSnapshots();
                  }}
                >
                  去追哈吉米！
                </button>
              )}
              <div
                className="pet-menu-quick-row"
                role="group"
                aria-label="哈吉汪动作点播"
              >
                {(
                  [
                    ['roll_belly', '翻肚皮'],
                    ['head_tilt', '歪头杀'],
                    ['sniff_ground', '闻地'],
                    ['spin_happy', '转圈'],
                  ] as const
                ).map(([act, label]) => (
                  <button
                    key={act}
                    type="button"
                    className="pet-menu-quick-chip"
                    onClick={() => {
                      setDogMenu(null);
                      triggerDogAction(dogPhysRef.current, act);
                      syncRenderSnapshots();
                    }}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setDogMenu(null);
                  onUpdateDogPrefs((prev) => ({
                    ...prev,
                    proactiveLevel:
                      prev.proactiveLevel === 'silent' ? 'companion' : 'silent',
                  }));
                }}
              >
                {dogPrefs.proactiveLevel === 'silent'
                  ? '恢复伴学主动提醒'
                  : '切为静默伴守（不弹窗）'}
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setDogMenu(null);
                  onUpdateDogPrefs((prev) => ({
                    ...prev,
                    mood: prev.mood === 'nap' ? 'adaptive' : 'nap',
                  }));
                }}
              >
                {dogPrefs.mood === 'nap'
                  ? '唤醒哈吉汪'
                  : '原地打盹（停止走动）'}
              </button>
              <div className="cat-menu-sep" role="separator" />
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setDogMenu(null);
                  onUpdateDogPrefs((prev) => ({ ...prev, enabled: false }));
                }}
              >
                收起哈吉汪 (Ctrl+Shift+D)
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
