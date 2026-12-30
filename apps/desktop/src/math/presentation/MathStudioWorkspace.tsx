import { useAgentPage } from '../../agent/active-page';
import { useWorkspacePhase } from '../../performance/lifecycle/use-workspace-runtime';
import { frames } from '../../performance/scheduler/frame-scheduler';
import {
  lazy,
  Suspense,
  type CSSProperties,
  type DragEvent as ReactDragEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import katex from 'katex';
import type { Theme } from '../../app/app-storage';
import { WorkspaceMenu } from '../../components/WorkspaceMenu';
import type { PythonEnvInfo } from '../../terminal/terminal-api';
import {
  createDefaultFormulaExpressions,
  createDefaultFormulaParams,
  MATH_DOMAIN_BY_KIND,
  MATH_DOMAIN_LIST,
  MATH_FAVORITE_DND_MIME,
  type CalculusConfig,
  type FormulaParameterItem,
  type Gradient3dConfig,
  type GradientOptimizerKind,
  type GraphTheoryConfig,
  type LinearAlgebraConfig,
  type MathExperimentDoc,
  type MathFavoriteItem,
  type MathStudioMiddleTab,
  type ProbabilityConfig,
  type VectorField3dConfig,
} from '../domain/math-studio-types';
import { EChartsMathViewport } from '../engines/EChartsMathViewport';
import { GraphTheoryViewport } from '../engines/GraphTheoryViewport';
import {
  MathSceneGraphViewport,
  type SceneCameraPose,
  type SceneDragHandleUpdate,
} from '../engines/MathSceneGraphViewport';
import { ViewportGuiToolbar } from '../engines/ViewportGuiToolbar';
import {
  detectMathPythonStatus,
  probeMathPythonPackages,
  resetMathPythonKernel,
  runMathPythonCode,
  type MathPythonPackagesStatus,
  type MathPythonRunOutput,
} from '../engines/PythonMathRunner';
import { PythonOutputStage } from '../engines/PythonOutputStage';
import { ThreeMathViewport } from '../engines/ThreeMathViewport';
import {
  addMathFavorite,
  addMathFavoriteFromRaw,
  createMathExperiment,
  createMathFolder,
  deleteMathExperiment,
  deleteMathFolder,
  doesFavoriteRequire3d,
  duplicateMathExperiment,
  findMatchingMathFavorite,
  instantiateFavoriteObject,
  loadMathFavorites,
  loadMathStudioVault,
  moveMathExperiment,
  removeMathFavorite,
  renameMathFolder,
  setActiveMathExperiment,
  subscribeMathStudio,
  updateMathExperiment,
  updateMathFavorite,
} from '../persistence/math-studio-store';
import { evaluateMathScene } from '../scene-graph/math-scene-evaluator';
import {
  createDefaultCoordinateView,
  migrateLegacyExpressionToSceneObject,
  type MathCoordinateView,
  type MathSceneObject,
  type MathViewportToolMode,
} from '../scene-graph/math-scene-types';
import {
  evaluateMatrixCells,
  parseNamedMatrixDef,
  serializeNamedMatrixDef,
} from '../solvers/matrix-algebra';
import {
  solveCalculus,
  solveCltSimulation,
  solveGradient3d,
  solveGraphTheory,
  solveLinearAlgebra,
  solveProbability,
  solveVectorField3d,
} from '../solvers/math-solvers';
import {
  generateManimCeScript,
  generatePythonCodeForExperiment,
  generatePythonForSceneObjects,
} from '../solvers/python-codegen';
import {
  createDefaultMathProcessConfig,
  type MathGuessChallenge,
  type MathProcessConfig,
  type MathProcessTrace,
} from '../step-through/math-process-types';
import { runMathProcess } from '../step-through/run-math-process';
import {
  composeStoryDeckFromScene,
  evaluateStoryDeckAt,
} from '../step-through/story-deck-runtime';
import type { MathStoryDeck } from '../step-through/story-deck-types';
import { MathProcessPane } from '../step-through/MathProcessPane';
import {
  MathProcessTimeline,
  type ProcessPlaySpeed,
} from '../step-through/MathProcessTimeline';
import { FormulaStudioPane } from './FormulaStudioPane';
import { CalculusInspector } from './inspectors/CalculusInspector';
import { Gradient3dInspector } from './inspectors/Gradient3dInspector';
import { GraphTheoryInspector } from './inspectors/GraphTheoryInspector';
import { LinearAlgebraInspector } from './inspectors/LinearAlgebraInspector';
import { ProbabilityInspector } from './inspectors/ProbabilityInspector';
import { VectorField3dInspector } from './inspectors/VectorField3dInspector';
import { MathSidebar, type MathSidebarTab } from './MathSidebar';
import { InstrumentStage } from './InstrumentStage';
import './math-studio.css';
import './instrument.css';

export interface MathStudioWorkspaceProps {
  active: boolean;
  theme: Theme;
  onNotify?: (message: string) => void;
}

function renderKatexHtml(tex: string): string {
  try {
    return katex.renderToString(tex, {
      throwOnError: false,
      displayMode: false,
    });
  } catch {
    return tex;
  }
}

const MATH_EDITOR_WIDTH_STORAGE_KEY = 'seamind:math-editor-width:v1';
const MATH_EDITOR_DEFAULT_WIDTH = 380;
const MATH_EDITOR_MIN_WIDTH = 280;
const MATH_EDITOR_FALLBACK_MAX_WIDTH = 960;
const MATH_STAGE_MIN_WIDTH = 260;
const MATH_SIDEBAR_EXPANDED_WIDTH = 238;
const MATH_SIDEBAR_COLLAPSED_WIDTH = 42;

function loadSavedEditorWidth(): number {
  try {
    const raw = window.localStorage.getItem(MATH_EDITOR_WIDTH_STORAGE_KEY);
    if (!raw) return MATH_EDITOR_DEFAULT_WIDTH;
    const parsed = Number(raw);
    if (!Number.isFinite(parsed)) return MATH_EDITOR_DEFAULT_WIDTH;
    return Math.max(
      MATH_EDITOR_MIN_WIDTH,
      Math.min(MATH_EDITOR_FALLBACK_MAX_WIDTH, Math.round(parsed)),
    );
  } catch {
    return MATH_EDITOR_DEFAULT_WIDTH;
  }
}

function saveEditorWidth(width: number): void {
  try {
    window.localStorage.setItem(
      MATH_EDITOR_WIDTH_STORAGE_KEY,
      String(Math.round(width)),
    );
  } catch {
    // Ignore storage quota or restricted environment errors.
  }
}

const SurfaceLab = lazy(() => import('./SurfaceLab'));

export default function MathStudioWorkspace({
  active,
  theme,
  onNotify,
}: MathStudioWorkspaceProps) {
  const [vault, setVault] = useState(() => loadMathStudioVault());
  const [favorites, setFavorites] = useState<MathFavoriteItem[]>(() =>
    loadMathFavorites(),
  );
  const [sidebarTab, setSidebarTab] = useState<MathSidebarTab>('experiments');
  const [draggingFavoriteId, setDraggingFavoriteId] = useState<string | null>(
    null,
  );
  const draggingFavoriteIdRef = useRef<string | null>(null);
  const [dropTargetZone, setDropTargetZone] = useState<
    'editor' | 'stage' | null
  >(null);
  const [sidebarPreference, setSidebarCollapsed] = useState<boolean | null>(
    null,
  );
  const [stageFullscreen, setStageFullscreen] = useState(false);
  const [editorWidth, setEditorWidth] = useState<number>(() =>
    loadSavedEditorWidth(),
  );
  const [containerWidth, setContainerWidth] = useState<number>(0);
  const [isResizingSplit, setIsResizingSplit] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const latestEditorWidthRef = useRef<number>(editorWidth);
  const splitDragRef = useRef<{
    pointerId: number;
    startX: number;
    startWidth: number;
  } | null>(null);
  const [viewportToolMode, setViewportToolMode] =
    useState<MathViewportToolMode>('orbit');
  const storyCameraCaptureRef = useRef<(() => SceneCameraPose | null) | null>(
    null,
  );

  // Playback animations
  const [linAlgPlaying, setLinAlgPlaying] = useState(false);
  const [gradPlaying, setGradPlaying] = useState(false);
  const [graphPlaying, setGraphPlaying] = useState(false);
  const [cltPlaying, setCltPlaying] = useState(false);

  // Step-Through Metacognitive Process state
  const [processPlaying, setProcessPlaying] = useState(false);
  const [processSpeed, setProcessSpeed] = useState<ProcessPlaySpeed>('normal');
  const [processTau, setProcessTau] = useState(1);
  const [morphTrigger, setMorphTrigger] = useState(0);
  const [guessMode, setGuessMode] = useState(false);
  const [guessScore, setGuessScore] = useState({ correct: 0, total: 0 });
  const [answeredGuessIds, setAnsweredGuessIds] = useState<
    Record<string, boolean>
  >({});
  const [pendingGuess, setPendingGuess] = useState<{
    targetStepIndex: number;
    challenge: MathGuessChallenge;
  } | null>(null);

  // Python runtime state
  const [pyEnvs, setPyEnvs] = useState<PythonEnvInfo[]>([]);
  const [selectedPythonPath, setSelectedPythonPath] = useState<string>('');
  const [pyPackages, setPyPackages] = useState<MathPythonPackagesStatus>({
    numpy: false,
    scipy: false,
    sympy: false,
    matplotlib: false,
    plotly: false,
    pythonLabel: '正在检测本地 Python…',
  });
  const [pyRunning, setPyRunning] = useState(false);
  const [pyOutputsById, setPyOutputsById] = useState<
    Record<string, MathPythonRunOutput>
  >({});

  // Sync external updates (e.g. from Seamind Agent or detached standalone windows)
  useEffect(() => {
    return subscribeMathStudio(() => {
      setVault(loadMathStudioVault());
      setFavorites(loadMathFavorites());
    });
  }, []);

  // Track container width so the draggable middle divider always preserves stage space
  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const syncWidth = () => {
      const next = Math.round(el.clientWidth);
      setContainerWidth((prev) => (prev === next ? prev : next));
    };
    syncWidth();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(syncWidth);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Compact automatically until the user explicitly chooses a rail width.
  const sidebarCollapsed =
    sidebarPreference ?? (containerWidth > 0 && containerWidth < 1040);
  const sidebarWidth = sidebarCollapsed
    ? MATH_SIDEBAR_COLLAPSED_WIDTH
    : MATH_SIDEBAR_EXPANDED_WIDTH;

  const computeMaxEditorWidth = useCallback(
    (measuredContainerWidth: number): number => {
      if (measuredContainerWidth <= 0) return MATH_EDITOR_FALLBACK_MAX_WIDTH;
      return Math.max(
        MATH_EDITOR_MIN_WIDTH,
        Math.floor(
          measuredContainerWidth - sidebarWidth - MATH_STAGE_MIN_WIDTH,
        ),
      );
    },
    [sidebarWidth],
  );

  const dynamicMaxEditorWidth = computeMaxEditorWidth(containerWidth);
  const effectiveEditorWidth = Math.max(
    MATH_EDITOR_MIN_WIDTH,
    Math.min(dynamicMaxEditorWidth, editorWidth),
  );
  latestEditorWidthRef.current = effectiveEditorWidth;

  const handleSplitPointerDown = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      if (e.button !== 0) return;
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
      splitDragRef.current = {
        pointerId: e.pointerId,
        startX: e.clientX,
        startWidth: latestEditorWidthRef.current,
      };
      setIsResizingSplit(true);
    },
    [],
  );

  const handleSplitPointerMove = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      const drag = splitDragRef.current;
      if (!drag || drag.pointerId !== e.pointerId) return;
      const liveRootWidth = rootRef.current?.clientWidth ?? containerWidth;
      const maxWidth = computeMaxEditorWidth(liveRootWidth);
      const nextWidth = Math.max(
        MATH_EDITOR_MIN_WIDTH,
        Math.min(
          maxWidth,
          Math.round(drag.startWidth + (e.clientX - drag.startX)),
        ),
      );
      latestEditorWidthRef.current = nextWidth;
      setEditorWidth(nextWidth);
    },
    [computeMaxEditorWidth, containerWidth],
  );

  const finishSplitResize = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      const drag = splitDragRef.current;
      if (!drag || drag.pointerId !== e.pointerId) return;
      try {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) {
          e.currentTarget.releasePointerCapture(e.pointerId);
        }
      } catch {
        // Ignore if capture was already released.
      }
      splitDragRef.current = null;
      setIsResizingSplit(false);
      saveEditorWidth(latestEditorWidthRef.current);
    },
    [],
  );

  const handleSplitDoubleClick = useCallback(() => {
    const liveRootWidth = rootRef.current?.clientWidth ?? containerWidth;
    const maxWidth = computeMaxEditorWidth(liveRootWidth);
    const resetWidth = Math.max(
      MATH_EDITOR_MIN_WIDTH,
      Math.min(maxWidth, MATH_EDITOR_DEFAULT_WIDTH),
    );
    latestEditorWidthRef.current = resetWidth;
    setEditorWidth(resetWidth);
    saveEditorWidth(resetWidth);
  }, [computeMaxEditorWidth, containerWidth]);

  const handleSplitKeyDown = useCallback(
    (e: ReactKeyboardEvent<HTMLDivElement>) => {
      const step = e.shiftKey ? 40 : 16;
      const liveRootWidth = rootRef.current?.clientWidth ?? containerWidth;
      const maxWidth = computeMaxEditorWidth(liveRootWidth);
      let nextWidth: number | null = null;
      if (e.key === 'ArrowLeft') {
        nextWidth = Math.max(
          MATH_EDITOR_MIN_WIDTH,
          latestEditorWidthRef.current - step,
        );
      } else if (e.key === 'ArrowRight') {
        nextWidth = Math.min(maxWidth, latestEditorWidthRef.current + step);
      } else if (e.key === 'Home') {
        nextWidth = MATH_EDITOR_MIN_WIDTH;
      } else if (e.key === 'End') {
        nextWidth = maxWidth;
      } else if (e.key === 'Enter' || e.key === '0') {
        nextWidth = Math.max(
          MATH_EDITOR_MIN_WIDTH,
          Math.min(maxWidth, MATH_EDITOR_DEFAULT_WIDTH),
        );
      }
      if (nextWidth === null) return;
      e.preventDefault();
      latestEditorWidthRef.current = nextWidth;
      setEditorWidth(nextWidth);
      saveEditorWidth(nextWidth);
    },
    [computeMaxEditorWidth, containerWidth],
  );

  // Detect local Python environment when active
  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    void (async () => {
      const detected = await detectMathPythonStatus();
      if (cancelled) return;
      setPyEnvs(detected.envs);
      if (detected.selectedEnv) {
        setSelectedPythonPath(
          (prev) => prev || detected.selectedEnv!.pythonPath,
        );
      }
      setPyPackages(detected.packages);
      if (detected.selectedEnv) {
        const probed = await probeMathPythonPackages(
          detected.selectedEnv.pythonPath,
        );
        if (!cancelled) {
          setPyPackages((prev) => ({ ...prev, ...probed }));
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [active]);

  const activeDoc = useMemo<MathExperimentDoc>(() => {
    return (
      vault.experiments.find((e) => e.id === vault.activeExperimentId) ??
      vault.experiments[0]!
    );
  }, [vault]);

  const activeTab: MathStudioMiddleTab =
    activeDoc.middleTab ??
    (activeDoc.engineMode === 'python' ? 'python' : 'lab');

  const mutateActiveDoc = useCallback(
    (updater: (prev: MathExperimentDoc) => MathExperimentDoc) => {
      updateMathExperiment(activeDoc.id, updater);
    },
    [activeDoc.id],
  );

  const [analysisSource, setAnalysisSource] = useState<{
    id: string;
    tab: 'lab' | 'formula';
  } | null>(null);
  const [analysisPanel, setAnalysisPanel] = useState<HTMLDivElement | null>(
    null,
  );
  const analyzing =
    analysisSource?.id === activeDoc.id &&
    analysisSource.tab === activeTab &&
    (activeTab === 'formula' || activeDoc.domain === 'gradient-3d');
  useAgentPage(
    'math',
    analyzing
      ? null
      : {
          label: 'Math 工坊',
          title: activeDoc.title,
          id: activeDoc.id,
          detail: activeTab,
        },
  );

  const switchMiddleTab = (tab: MathStudioMiddleTab) => {
    setAnalysisSource(null);
    mutateActiveDoc((d) => ({
      ...d,
      middleTab: tab,
      engineMode: tab === 'python' ? 'python' : 'realtime',
    }));
  };

  // Unified MathBox Scene Objects & Coordinate View (shared across Object Workbench & Story Director)
  const sceneObjects = useMemo<MathSceneObject[]>(() => {
    if (activeDoc.sceneObjects && activeDoc.sceneObjects.length > 0) {
      return activeDoc.sceneObjects;
    }
    const legacy =
      activeDoc.formulaExpressions ?? createDefaultFormulaExpressions();
    return legacy.map((expr, idx) =>
      migrateLegacyExpressionToSceneObject(expr, idx),
    );
  }, [activeDoc.sceneObjects, activeDoc.formulaExpressions]);

  const coordinateView = useMemo<MathCoordinateView>(
    () =>
      activeDoc.coordinateView ?? createDefaultCoordinateView('cartesian-2d'),
    [activeDoc.coordinateView],
  );

  const formulaParams = useMemo(
    () => activeDoc.formulaParams ?? createDefaultFormulaParams(),
    [activeDoc.formulaParams],
  );

  const changeCoordinateView = useCallback(
    (next: MathCoordinateView) => {
      mutateActiveDoc((doc) => ({ ...doc, coordinateView: next }));
    },
    [mutateActiveDoc],
  );

  const evaluatedObjectScene = useMemo(
    () =>
      activeTab === 'formula'
        ? evaluateMathScene(sceneObjects, formulaParams, {
            space: coordinateView.space,
            range: coordinateView.range,
          })
        : null,
    [
      activeTab,
      sceneObjects,
      formulaParams,
      coordinateView.space,
      coordinateView.range,
    ],
  );

  // Step-Through Process & Universal StoryDeck Director (parallel page #0)
  const processConfig = useMemo<MathProcessConfig>(
    () => activeDoc.processConfig ?? createDefaultMathProcessConfig(),
    [activeDoc.processConfig],
  );
  const activeStoryDeck = useMemo<MathStoryDeck | null>(() => {
    if (activeTab !== 'process') return null;
    if (activeDoc.storyDeck && activeDoc.storyDeck.slides.length > 0) {
      return activeDoc.storyDeck;
    }
    return composeStoryDeckFromScene(
      activeDoc.title,
      sceneObjects,
      coordinateView,
      formulaParams,
    );
  }, [
    activeTab,
    activeDoc.storyDeck,
    activeDoc.title,
    sceneObjects,
    coordinateView,
    formulaParams,
  ]);

  const isStoryDeckMode =
    activeStoryDeck !== null && processConfig.kind === 'story-deck';
  const storyProcessTrace = useMemo<MathProcessTrace | null>(() => {
    if (!isStoryDeckMode) return null;
    return {
      kind: 'story-deck',
      title: activeStoryDeck.title,
      phases: activeStoryDeck.slides.map((sl, idx) => ({
        id: sl.id,
        label: sl.phaseLabel,
        startStep: idx,
        endStep: idx,
        accent: '#0ea5e9',
      })),
      steps: activeStoryDeck.slides.map((sl, idx) => ({
        index: idx,
        phaseId: sl.id,
        title: sl.title,
        narration: sl.narration,
        formulaLatex: sl.formulaLatex,
        diffBadge: sl.changedTokens?.[0],
        supportsMorph: sl.tracks.length > 0,
        algebra: {
          kind: 'integral-process',
          a: 0,
          b: 1,
          n: 1,
          dx: 1,
          activeIndex: null,
          runningSum: 0,
          exactIntegral: 0,
          error: 0,
          recentBlocks: [],
        },
        geometry: {
          kind: 'matrix-3d',
          dimension: 2,
          fromMatrix: [
            [1, 0, 0],
            [0, 1, 0],
            [0, 0, 1],
          ],
          toMatrix: [
            [1, 0, 0],
            [0, 1, 0],
            [0, 0, 1],
          ],
          autoFitExtent: 4,
        },
        guess: sl.guess,
      })),
    };
  }, [isStoryDeckMode, activeStoryDeck]);

  const processTrace = useMemo(() => {
    if (activeTab !== 'process') return null;
    if (isStoryDeckMode) return storyProcessTrace;
    return runMathProcess(processConfig);
  }, [activeTab, isStoryDeckMode, storyProcessTrace, processConfig]);

  const rawStepIndex = isStoryDeckMode
    ? activeStoryDeck.currentSlideIndex
    : processConfig.currentStep;
  const clampedProcessStepIndex = processTrace
    ? Math.max(0, Math.min(processTrace.steps.length - 1, rawStepIndex))
    : 0;
  const currentProcessStep = processTrace
    ? (processTrace.steps[clampedProcessStepIndex] ??
      processTrace.steps[0] ??
      null)
    : null;

  const evaluatedStoryFrame = useMemo(() => {
    if (!isStoryDeckMode) return null;
    return evaluateStoryDeckAt(
      activeStoryDeck,
      clampedProcessStepIndex,
      currentProcessStep?.supportsMorph ? processTau : 1,
    );
  }, [
    isStoryDeckMode,
    activeStoryDeck,
    clampedProcessStepIndex,
    currentProcessStep?.supportsMorph,
    processTau,
  ]);

  // Reset transient step-through UI state when switching docs or process kind
  useEffect(() => {
    setProcessPlaying(false);
    setPendingGuess(null);
    setProcessTau(1);
  }, [activeDoc.id, processConfig.kind]);

  // Smooth RAF morph 0 -> 1 whenever morphTrigger fires on a morphable step
  useEffect(() => {
    if (morphTrigger === 0) return;
    if (!currentProcessStep?.supportsMorph) {
      setProcessTau(1);
      return;
    }
    const durationMs =
      processSpeed === 'slow' ? 1250 : processSpeed === 'fast' ? 460 : 820;
    let rafId = 0;
    const startTime = performance.now();
    setProcessTau(0);
    const tick = (now: number) => {
      const elapsed = now - startTime;
      const raw = Math.min(1, elapsed / durationMs);
      // Cubic ease-in-out for crisp 3Blue1Brown-like geometric transition
      const eased =
        raw < 0.5 ? 4 * raw * raw * raw : 1 - Math.pow(-2 * raw + 2, 3) / 2;
      setProcessTau(Number(eased.toFixed(3)));
      if (raw < 1) {
        rafId = frames.request('math', tick);
      } else {
        setProcessTau(1);
      }
    };
    rafId = frames.request('math', tick);
    return () => frames.cancel(rafId);
  }, [
    morphTrigger,
    currentProcessStep?.index,
    currentProcessStep?.supportsMorph,
    processSpeed,
  ]);

  const mutateProcessConfig = useCallback(
    (updater: (prev: MathProcessConfig) => MathProcessConfig) => {
      mutateActiveDoc((d) => ({
        ...d,
        processConfig: updater(
          d.processConfig ?? createDefaultMathProcessConfig(),
        ),
      }));
    },
    [mutateActiveDoc],
  );

  const goToProcessStep = useCallback(
    (
      targetIdx: number,
      opts?: { bypassGuess?: boolean; animateMorph?: boolean },
    ) => {
      if (!processTrace) return;
      const clamped = Math.max(
        0,
        Math.min(processTrace.steps.length - 1, targetIdx),
      );
      const targetStep = processTrace.steps[clamped];
      if (!targetStep) return;

      if (
        guessMode &&
        !opts?.bypassGuess &&
        clamped > clampedProcessStepIndex &&
        targetStep.guess &&
        !answeredGuessIds[targetStep.guess.id]
      ) {
        setProcessPlaying(false);
        setPendingGuess({
          targetStepIndex: clamped,
          challenge: targetStep.guess,
        });
        return;
      }

      setPendingGuess(null);
      if (isStoryDeckMode) {
        mutateActiveDoc((d) => ({
          ...d,
          storyDeck: {
            ...(d.storyDeck ?? activeStoryDeck),
            currentSlideIndex: clamped,
          },
          processConfig: {
            ...(d.processConfig ?? createDefaultMathProcessConfig()),
            kind: 'story-deck',
            currentStep: clamped,
          },
        }));
      } else {
        mutateProcessConfig((p) => ({ ...p, currentStep: clamped }));
      }
      if (targetStep.supportsMorph && opts?.animateMorph !== false) {
        setMorphTrigger((v) => v + 1);
      } else {
        setProcessTau(1);
      }
    },
    [
      processTrace,
      guessMode,
      clampedProcessStepIndex,
      answeredGuessIds,
      isStoryDeckMode,
      activeStoryDeck,
      mutateActiveDoc,
      mutateProcessConfig,
    ],
  );

  // Auto-play step-through timer
  useEffect(() => {
    if (
      !processPlaying ||
      activeTab !== 'process' ||
      !processTrace ||
      !currentProcessStep ||
      pendingGuess
    ) {
      return;
    }
    // Wait until current morph reaches completion before advancing
    if (currentProcessStep.supportsMorph && processTau < 0.995) {
      return;
    }
    const maxIdx = processTrace.steps.length - 1;
    if (clampedProcessStepIndex >= maxIdx) {
      setProcessPlaying(false);
      return;
    }
    const holdMs =
      processSpeed === 'slow' ? 2100 : processSpeed === 'fast' ? 700 : 1250;
    const timer = window.setTimeout(() => {
      goToProcessStep(clampedProcessStepIndex + 1, { animateMorph: true });
    }, holdMs);
    return () => window.clearTimeout(timer);
  }, [
    processPlaying,
    activeTab,
    processTrace,
    currentProcessStep,
    pendingGuess,
    processTau,
    clampedProcessStepIndex,
    processSpeed,
    goToProcessStep,
  ]);

  // Solve active interactive lab domain (parallel page #1)
  const calculusResult = useMemo(
    () =>
      activeTab === 'lab' && activeDoc.domain === 'calculus'
        ? solveCalculus(activeDoc.calculus)
        : null,
    [activeTab, activeDoc.domain, activeDoc.calculus],
  );
  const linAlgResult = useMemo(
    () =>
      activeTab === 'lab' && activeDoc.domain === 'linear-algebra'
        ? solveLinearAlgebra(activeDoc.linearAlgebra)
        : null,
    [activeTab, activeDoc.domain, activeDoc.linearAlgebra],
  );
  // Playback moves a cursor over stable samples and trajectories.
  const {
    expression,
    xMin,
    xMax,
    yMin,
    yMax,
    resolution,
    startX,
    startY,
    steps,
    learningRate,
  } = activeDoc.gradient3d;
  const gradientResult = useMemo(
    () =>
      activeTab === 'lab' && activeDoc.domain === 'gradient-3d'
        ? solveGradient3d({
            expression,
            xMin,
            xMax,
            yMin,
            yMax,
            resolution,
            startX,
            startY,
            steps,
            learningRate,
          })
        : null,
    [
      activeTab,
      activeDoc.domain,
      expression,
      xMin,
      xMax,
      yMin,
      yMax,
      resolution,
      startX,
      startY,
      steps,
      learningRate,
    ],
  );
  const isCltMode = activeDoc.probability.mode === 'clt';
  const probabilityResult = useMemo(
    () =>
      activeTab === 'lab' && activeDoc.domain === 'probability' && !isCltMode
        ? solveProbability(activeDoc.probability)
        : null,
    [activeTab, activeDoc.domain, activeDoc.probability, isCltMode],
  );
  const cltResult = useMemo(
    () =>
      activeTab === 'lab' && activeDoc.domain === 'probability' && isCltMode
        ? solveCltSimulation(activeDoc.probability)
        : null,
    [activeTab, activeDoc.domain, activeDoc.probability, isCltMode],
  );
  const graphResult = useMemo(
    () =>
      activeTab === 'lab' && activeDoc.domain === 'graph-theory'
        ? solveGraphTheory(activeDoc.graphTheory)
        : null,
    [activeTab, activeDoc.domain, activeDoc.graphTheory],
  );
  const vectorFieldResult = useMemo(
    () =>
      activeTab === 'lab' && activeDoc.domain === 'vector-field-3d'
        ? solveVectorField3d(activeDoc.vectorField3d)
        : null,
    [activeTab, activeDoc.domain, activeDoc.vectorField3d],
  );

  // Direct manipulation handler: dragging vectors, control points, or matrix basis tips on canvas
  const handleDragSceneHandle = useCallback(
    (update: SceneDragHandleUpdate) => {
      mutateActiveDoc((d) => {
        const currentObjs =
          d.sceneObjects && d.sceneObjects.length > 0
            ? d.sceneObjects
            : sceneObjects;
        const nextObjs = currentObjs.map((obj) => {
          if (obj.id !== update.objectId) return obj;
          if (update.role === 'vector-tip' && obj.vectorData) {
            const [x, y, z] = update.coords;
            return {
              ...obj,
              raw: obj.vectorData.is3d
                ? `v = (${x}, ${y}, ${z})`
                : `v = (${x}, ${y})`,
              vectorData: {
                ...obj.vectorData,
                tip: [x, y, z] as [number, number, number],
              },
            };
          }
          if (update.role === 'point' && obj.pointPlaneData) {
            const [x, y, z] = update.coords;
            return {
              ...obj,
              raw: `P = (${x}, ${y}, ${z})`,
              pointPlaneData: {
                ...obj.pointPlaneData,
                coords: [x, y, z] as [number, number, number],
              },
            };
          }
          if (
            update.role === 'matrix-col0' ||
            update.role === 'matrix-col1' ||
            update.role === 'matrix-col2'
          ) {
            const colIdx =
              update.role === 'matrix-col0'
                ? 0
                : update.role === 'matrix-col1'
                  ? 1
                  : 2;
            const parsedDef = parseNamedMatrixDef(obj.raw);
            if (parsedDef) {
              const numMat = evaluateMatrixCells(parsedDef.cells);
              const rows = numMat.length;
              const cols = numMat[0]?.length ?? 0;
              if ((rows === 2 && cols === 2) || (rows === 3 && cols === 3)) {
                const dim: 2 | 3 = rows === 3 ? 3 : 2;
                const nextCells = parsedDef.cells.map((r) => [...r]);
                nextCells[0]![colIdx] = String(update.coords[0]);
                nextCells[1]![colIdx] = String(update.coords[1]);
                if (dim === 3 && nextCells[2]) {
                  nextCells[2]![colIdx] = String(update.coords[2]);
                }
                const nextM: [
                  [number, number, number],
                  [number, number, number],
                  [number, number, number],
                ] = [
                  [
                    Number(nextCells[0]?.[0] ?? 0) || 0,
                    Number(nextCells[0]?.[1] ?? 0) || 0,
                    dim === 3 ? Number(nextCells[0]?.[2] ?? 0) || 0 : 0,
                  ],
                  [
                    Number(nextCells[1]?.[0] ?? 0) || 0,
                    Number(nextCells[1]?.[1] ?? 0) || 0,
                    dim === 3 ? Number(nextCells[1]?.[2] ?? 0) || 0 : 0,
                  ],
                  [
                    dim === 3 ? Number(nextCells[2]?.[0] ?? 0) || 0 : 0,
                    dim === 3 ? Number(nextCells[2]?.[1] ?? 0) || 0 : 0,
                    dim === 3 ? Number(nextCells[2]?.[2] ?? 1) || 0 : 1,
                  ],
                ];
                return {
                  ...obj,
                  raw: serializeNamedMatrixDef(parsedDef.name, nextCells),
                  matrixData: obj.matrixData
                    ? { ...obj.matrixData, dimension: dim, matrix: nextM, t: 1 }
                    : undefined,
                };
              }
            }
            if (obj.matrixData) {
              const m = obj.matrixData.matrix;
              const nextM: [
                [number, number, number],
                [number, number, number],
                [number, number, number],
              ] = [
                [m[0][0], m[0][1], m[0][2]],
                [m[1][0], m[1][1], m[1][2]],
                [m[2][0], m[2][1], m[2][2]],
              ];
              nextM[0]![colIdx] = update.coords[0];
              nextM[1]![colIdx] = update.coords[1];
              if (obj.matrixData.dimension === 3) {
                nextM[2]![colIdx] = update.coords[2];
              }
              const dim = obj.matrixData.dimension;
              const rowsStr = nextM
                .slice(0, dim)
                .map((r) => `[${r.slice(0, dim).join(', ')}]`)
                .join(', ');
              return {
                ...obj,
                raw: `A = [${rowsStr}]`,
                matrixData: { ...obj.matrixData, matrix: nextM, t: 1 },
              };
            }
          }
          return obj;
        });
        return { ...d, sceneObjects: nextObjs };
      });
    },
    [mutateActiveDoc, sceneObjects],
  );

  const playbackActive = useWorkspacePhase('math') === 'active' && active;
  // Playback timers
  useEffect(() => {
    if (
      !playbackActive ||
      !linAlgPlaying ||
      activeDoc.domain !== 'linear-algebra'
    )
      return;
    const timer = window.setInterval(() => {
      updateMathExperiment(activeDoc.id, (prev) => {
        const nextT =
          prev.linearAlgebra.t >= 1
            ? 0
            : Math.min(1, prev.linearAlgebra.t + 0.025);
        return {
          ...prev,
          linearAlgebra: { ...prev.linearAlgebra, t: Number(nextT.toFixed(3)) },
        };
      });
    }, 40);
    return () => window.clearInterval(timer);
  }, [playbackActive, linAlgPlaying, activeDoc.domain, activeDoc.id]);

  useEffect(() => {
    if (!playbackActive || !gradPlaying || activeDoc.domain !== 'gradient-3d')
      return;
    const timer = window.setInterval(() => {
      updateMathExperiment(activeDoc.id, (prev) => {
        const maxS = prev.gradient3d.steps;
        const nextStep =
          prev.gradient3d.currentStep >= maxS
            ? 0
            : prev.gradient3d.currentStep + 1;
        return {
          ...prev,
          gradient3d: { ...prev.gradient3d, currentStep: nextStep },
        };
      });
    }, 85);
    return () => window.clearInterval(timer);
  }, [playbackActive, gradPlaying, activeDoc.domain, activeDoc.id]);

  useEffect(() => {
    if (
      !playbackActive ||
      !graphPlaying ||
      activeDoc.domain !== 'graph-theory' ||
      !graphResult
    ) {
      return;
    }
    const maxIdx = Math.max(0, graphResult.frames.length - 1);
    const timer = window.setInterval(() => {
      updateMathExperiment(activeDoc.id, (prev) => {
        const nextStep =
          prev.graphTheory.currentStep >= maxIdx
            ? 0
            : prev.graphTheory.currentStep + 1;
        return {
          ...prev,
          graphTheory: { ...prev.graphTheory, currentStep: nextStep },
        };
      });
    }, 700);
    return () => window.clearInterval(timer);
  }, [
    playbackActive,
    graphPlaying,
    activeDoc.domain,
    activeDoc.id,
    graphResult,
  ]);

  useEffect(() => {
    if (
      !playbackActive ||
      !cltPlaying ||
      activeDoc.domain !== 'probability' ||
      !isCltMode
    )
      return;
    const timer = window.setInterval(() => {
      updateMathExperiment(activeDoc.id, (prev) => {
        const curN = prev.probability.cltSampleSize ?? 1;
        const nextN = curN >= 30 ? 1 : curN + 1;
        return {
          ...prev,
          probability: { ...prev.probability, cltSampleSize: nextN },
        };
      });
    }, 260);
    return () => window.clearInterval(timer);
  }, [playbackActive, cltPlaying, activeDoc.domain, activeDoc.id, isCltMode]);

  const handleRunPython = useCallback(async () => {
    setPyRunning(true);
    const result = await runMathPythonCode(
      activeDoc.pythonCode,
      selectedPythonPath || null,
    );
    setPyOutputsById((prev) => ({ ...prev, [activeDoc.id]: result }));
    setPyRunning(false);
    if (result.ok) {
      onNotify?.(`Math 工坊 Python 脚本运行完成（${result.durationMs}ms）`);
    }
  }, [activeDoc.id, activeDoc.pythonCode, selectedPythonPath, onNotify]);

  const handleCopyInstallCmd = useCallback(() => {
    const cmd = 'pip install numpy scipy sympy matplotlib plotly';
    void navigator.clipboard?.writeText(cmd);
    onNotify?.(`已复制安装命令：${cmd}`);
  }, [onNotify]);

  const handleComposeStoryDeckFromWorkbench = useCallback(() => {
    const nextDeck = composeStoryDeckFromScene(
      activeDoc.title,
      sceneObjects,
      coordinateView,
      formulaParams,
    );
    setProcessPlaying(false);
    setPendingGuess(null);
    mutateActiveDoc((d) => ({
      ...d,
      middleTab: 'process',
      engineMode: 'realtime',
      storyDeck: nextDeck,
      processConfig: {
        ...(d.processConfig ?? createDefaultMathProcessConfig()),
        kind: 'story-deck',
        currentStep: 0,
      },
    }));
    setMorphTrigger((v) => v + 1);
    onNotify?.(
      `已将 ${sceneObjects.length} 个数学对象编排为 ${nextDeck.slides.length} 步推演故事板`,
    );
  }, [
    activeDoc.title,
    sceneObjects,
    coordinateView,
    formulaParams,
    mutateActiveDoc,
    onNotify,
  ]);

  const handleSceneObjectsToPython = useCallback(() => {
    const script = generatePythonForSceneObjects(
      activeDoc.title,
      sceneObjects,
      coordinateView,
      formulaParams,
    );
    mutateActiveDoc((d) => ({
      ...d,
      middleTab: 'python',
      engineMode: 'python',
      pythonCode: script,
      pythonCustomized: true,
    }));
    onNotify?.('已从对象工坊生成同步 Python 脚本');
  }, [
    activeDoc.title,
    sceneObjects,
    coordinateView,
    formulaParams,
    mutateActiveDoc,
    onNotify,
  ]);

  const handleExportManimCe = useCallback(() => {
    const script = generateManimCeScript(
      activeDoc.title,
      sceneObjects,
      coordinateView,
      activeDoc.storyDeck,
    );
    mutateActiveDoc((d) => ({
      ...d,
      middleTab: 'python',
      engineMode: 'python',
      pythonCode: script,
      pythonCustomized: true,
    }));
    onNotify?.('已生成 ManimCE 数学动画脚本');
  }, [
    activeDoc.title,
    activeDoc.storyDeck,
    sceneObjects,
    coordinateView,
    mutateActiveDoc,
    onNotify,
  ]);

  const formulaLatex = useMemo(() => {
    if (calculusResult) return calculusResult.latex;
    if (linAlgResult) return linAlgResult.latex;
    if (gradientResult) return gradientResult.latex;
    if (cltResult) return cltResult.latex;
    if (probabilityResult) return probabilityResult.latex;
    if (graphResult) return graphResult.latex;
    if (vectorFieldResult) return vectorFieldResult.latex;
    return '';
  }, [
    calculusResult,
    linAlgResult,
    gradientResult,
    cltResult,
    probabilityResult,
    graphResult,
    vectorFieldResult,
  ]);

  const updateCalculus = (patch: Partial<CalculusConfig>) =>
    mutateActiveDoc((d) => ({ ...d, calculus: { ...d.calculus, ...patch } }));
  const updateLinAlg = (patch: Partial<LinearAlgebraConfig>) =>
    mutateActiveDoc((d) => ({
      ...d,
      linearAlgebra: { ...d.linearAlgebra, ...patch },
    }));
  const updateGrad3d = (patch: Partial<Gradient3dConfig>) =>
    mutateActiveDoc((d) => ({
      ...d,
      gradient3d: { ...d.gradient3d, ...patch },
    }));
  const updateProb = (patch: Partial<ProbabilityConfig>) =>
    mutateActiveDoc((d) => ({
      ...d,
      probability: { ...d.probability, ...patch },
    }));
  const updateGraph = (patch: Partial<GraphTheoryConfig>) =>
    mutateActiveDoc((d) => ({
      ...d,
      graphTheory: { ...d.graphTheory, ...patch },
    }));
  const updateVector3d = (patch: Partial<VectorField3dConfig>) =>
    mutateActiveDoc((d) => ({
      ...d,
      vectorField3d: { ...d.vectorField3d, ...patch },
    }));

  const setMatrixCell = (row: number, col: number, raw: string) => {
    const val = Number(raw);
    if (!Number.isFinite(val)) return;
    mutateActiveDoc((d) => {
      const next: LinearAlgebraConfig['matrix'] = [
        [...d.linearAlgebra.matrix[0]] as [number, number, number],
        [...d.linearAlgebra.matrix[1]] as [number, number, number],
        [...d.linearAlgebra.matrix[2]] as [number, number, number],
      ];
      next[row]![col] = val;
      return { ...d, linearAlgebra: { ...d.linearAlgebra, matrix: next } };
    });
  };

  const toggleOptimizer = (opt: GradientOptimizerKind) => {
    mutateActiveDoc((d) => {
      const exists = d.gradient3d.optimizers.includes(opt);
      const next = exists
        ? d.gradient3d.optimizers.filter((o) => o !== opt)
        : [...d.gradient3d.optimizers, opt];
      return {
        ...d,
        gradient3d: {
          ...d.gradient3d,
          optimizers: next.length > 0 ? next : [opt],
        },
      };
    });
  };

  const handleInsertFavorite = useCallback(
    (favoriteId: string) => {
      const targetFav =
        favorites.find((f) => f.id === favoriteId) ??
        loadMathFavorites().find((f) => f.id === favoriteId);
      if (!targetFav) return;

      mutateActiveDoc((d) => {
        const baseObjects =
          d.sceneObjects && d.sceneObjects.length > 0
            ? d.sceneObjects
            : sceneObjects;
        const instantiated = instantiateFavoriteObject(targetFav, baseObjects);
        const shouldReplaceSingleBlank =
          baseObjects.length === 1 &&
          baseObjects[0]!.kind === 'explicit-2d' &&
          baseObjects[0]!.raw.trim().length === 0;
        const nextObjects = shouldReplaceSingleBlank
          ? [instantiated]
          : [...baseObjects, instantiated];

        const baseParams = d.formulaParams ?? formulaParams;
        let nextParams = baseParams;
        if (targetFav.params && targetFav.params.length > 0) {
          const existingNames = new Set(baseParams.map((p) => p.name));
          const additions = targetFav.params
            .filter((p) => !existingNames.has(p.name))
            .map((p) => ({ ...p }));
          if (additions.length > 0) {
            nextParams = [...baseParams, ...additions];
          }
        }

        const baseView =
          d.coordinateView ?? createDefaultCoordinateView('cartesian-2d');
        let nextView = baseView;
        if (
          targetFav.kind === 'polar-2d' &&
          baseView.space === 'cartesian-2d'
        ) {
          nextView = { ...baseView, space: 'polar', bend: 1, tickUnit: 'pi' };
        } else if (
          doesFavoriteRequire3d(targetFav) &&
          baseView.space === 'cartesian-2d'
        ) {
          nextView = { ...baseView, space: 'cartesian-3d', bend: 0 };
        }

        return {
          ...d,
          middleTab: 'formula',
          engineMode: 'realtime',
          sceneObjects: nextObjects,
          formulaParams: nextParams,
          coordinateView: nextView,
        };
      });

      onNotify?.(`已载入收藏「${targetFav.title}」并实时可视化与计算`);
    },
    [favorites, formulaParams, mutateActiveDoc, onNotify, sceneObjects],
  );

  const handleToggleFavoriteObject = useCallback(
    (
      obj: MathSceneObject,
      latex: string,
      referencedParams: FormulaParameterItem[],
    ) => {
      const existing = findMatchingMathFavorite(obj, favorites);
      if (existing) {
        removeMathFavorite(existing.id);
        onNotify?.(`已从收藏库移除「${existing.title}」`);
        return;
      }
      const saved = addMathFavorite({
        object: obj,
        latex,
        params: referencedParams,
      });
      onNotify?.(`已收藏「${saved.title}」，可从左侧收藏栏随时拖入计算`);
    },
    [favorites, onNotify],
  );

  const handleOpenFavoritesPanel = useCallback(() => {
    setSidebarCollapsed(false);
    setSidebarTab('favorites');
  }, []);

  const handleFavoriteDragStart = useCallback((favoriteId: string) => {
    draggingFavoriteIdRef.current = favoriteId;
    setDraggingFavoriteId(favoriteId);
  }, []);

  const handleFavoriteDragEnd = useCallback(() => {
    draggingFavoriteIdRef.current = null;
    setDraggingFavoriteId(null);
    setDropTargetZone(null);
  }, []);

  const isFavoriteDragEvent = useCallback((e: ReactDragEvent): boolean => {
    if (draggingFavoriteIdRef.current) return true;
    return Array.from(e.dataTransfer.types).includes(MATH_FAVORITE_DND_MIME);
  }, []);

  const handleFavoriteZoneDragOver = useCallback(
    (zone: 'editor' | 'stage', e: ReactDragEvent) => {
      if (!isFavoriteDragEvent(e)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
      setDropTargetZone((curr) => (curr === zone ? curr : zone));
    },
    [isFavoriteDragEvent],
  );

  const handleFavoriteZoneDragLeave = useCallback(
    (zone: 'editor' | 'stage', e: ReactDragEvent) => {
      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
        setDropTargetZone((curr) => (curr === zone ? null : curr));
      }
    },
    [],
  );

  const handleFavoriteZoneDrop = useCallback(
    (e: ReactDragEvent) => {
      if (!isFavoriteDragEvent(e)) return;
      e.preventDefault();
      e.stopPropagation();
      const favId =
        e.dataTransfer.getData(MATH_FAVORITE_DND_MIME) ||
        draggingFavoriteIdRef.current;
      draggingFavoriteIdRef.current = null;
      setDraggingFavoriteId(null);
      setDropTargetZone(null);
      if (favId) {
        handleInsertFavorite(favId);
      }
    },
    [handleInsertFavorite, isFavoriteDragEvent],
  );

  const draggingFavorite = useMemo(
    () =>
      draggingFavoriteId
        ? (favorites.find((f) => f.id === draggingFavoriteId) ?? null)
        : null,
    [draggingFavoriteId, favorites],
  );

  const activeDomainMeta = MATH_DOMAIN_BY_KIND[activeDoc.domain];

  const rootStyle = {
    '--ms-editor-width': `${effectiveEditorWidth}px`,
  } as CSSProperties;

  return (
    <div
      ref={rootRef}
      style={rootStyle}
      className={`math-studio-root${sidebarCollapsed ? ' is-sidebar-collapsed' : ''}${stageFullscreen ? ' is-stage-fullscreen' : ''}${isResizingSplit ? ' is-resizing' : ''}${draggingFavoriteId ? ' is-dragging-favorite' : ''}`}
      data-theme={theme}
    >
      {/* 1. Far-left Knowledge-Style Independent File Partition Sidebar */}
      <MathSidebar
        active={active}
        collapsed={sidebarCollapsed}
        onToggleCollapse={() => setSidebarCollapsed(!sidebarCollapsed)}
        sidebarTab={sidebarTab}
        onChangeSidebarTab={setSidebarTab}
        folders={vault.folders}
        experiments={vault.experiments}
        activeExperimentId={activeDoc.id}
        favorites={favorites}
        draggingFavoriteId={draggingFavoriteId}
        onSelectExperiment={(id) => setActiveMathExperiment(id)}
        onCreateExperiment={({ domain, folderId, middleTab, title }) => {
          const meta = MATH_DOMAIN_BY_KIND[domain];
          createMathExperiment({
            title: title ?? `新建${meta.shortLabel}实验`,
            domain,
            folderId,
            middleTab,
          });
        }}
        onDuplicateExperiment={(id) => {
          duplicateMathExperiment(id);
          onNotify?.('已复制数学实验');
        }}
        onDeleteExperiment={(id) => deleteMathExperiment(id)}
        onMoveExperiment={(id, targetFolderId) => {
          if (moveMathExperiment(id, targetFolderId)) {
            onNotify?.('已移动实验至目标分区');
          }
        }}
        onCreateFolder={(name) => createMathFolder(name)}
        onRenameFolder={(id, name) => renameMathFolder(id, name)}
        onDeleteFolder={(id) => deleteMathFolder(id)}
        onFavoriteDragStart={handleFavoriteDragStart}
        onFavoriteDragEnd={handleFavoriteDragEnd}
        onInsertFavorite={handleInsertFavorite}
        onCreateFavoriteFromRaw={(input) => {
          const saved = addMathFavoriteFromRaw(input);
          onNotify?.(`已收藏「${saved.title}」`);
        }}
        onUpdateFavorite={(favId, patch) => {
          if (updateMathFavorite(favId, patch)) {
            onNotify?.('已更新收藏信息');
          }
        }}
        onRemoveFavorite={(favId) => {
          if (removeMathFavorite(favId)) {
            onNotify?.('已从收藏库移除');
          }
        }}
      />

      {/* 2. Middle Column: Tightened 3-Tab Parallel Console (Lab | Formula Studio | Python) */}
      {!stageFullscreen && (
        <section
          className={`math-studio-editor-pane${draggingFavoriteId ? ' is-fav-drop-ready' : ''}${dropTargetZone === 'editor' ? ' is-fav-drop-over' : ''}`}
          aria-label="Math 工坊操控台"
          onDragEnter={(e) => handleFavoriteZoneDragOver('editor', e)}
          onDragOver={(e) => handleFavoriteZoneDragOver('editor', e)}
          onDragLeave={(e) => handleFavoriteZoneDragLeave('editor', e)}
          onDrop={handleFavoriteZoneDrop}
        >
          {/* Row 1: Single-line Title + Compact Discipline Menu */}
          <div className="math-editor-topbar">
            <input
              type="text"
              className="math-title-input"
              aria-label="实验标题"
              value={activeDoc.title}
              onChange={(e) =>
                mutateActiveDoc((d) => ({ ...d, title: e.target.value }))
              }
            />
            <WorkspaceMenu
              label="切换当前实验学科引擎"
              align="end"
              triggerClassName="math-domain-trigger"
              panelClassName="math-kb-filter-menu"
              trigger={
                <>
                  <span>{activeDomainMeta.shortLabel}</span>
                  <svg
                    viewBox="0 0 16 16"
                    width={10}
                    height={10}
                    fill="none"
                    stroke="currentColor"
                    strokeWidth={1.6}
                    aria-hidden="true"
                  >
                    <path d="M4 6l4 4 4-4" />
                  </svg>
                </>
              }
            >
              {MATH_DOMAIN_LIST.map((m) => (
                <button
                  key={m.kind}
                  type="button"
                  role="menuitemradio"
                  aria-checked={activeDoc.domain === m.kind}
                  className="math-kb-menu-option"
                  onClick={() =>
                    mutateActiveDoc((d) => ({
                      ...d,
                      domain: m.kind,
                      notes: d.domain !== m.kind ? m.description : d.notes,
                    }))
                  }
                >
                  <span>{activeDoc.domain === m.kind ? '✓' : ''}</span>
                  <span>{m.label}</span>
                  <small />
                </button>
              ))}
            </WorkspaceMenu>
          </div>

          {/* Row 2: Clean 4-Page Parallel Switcher */}
          <div
            className="math-parallel-tabs"
            role="tablist"
            aria-label="中栏并行工作页面"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'process'}
              className={`math-parallel-tab${activeTab === 'process' ? ' is-active' : ''}`}
              onClick={() => switchMiddleTab('process')}
            >
              推演导演
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'lab'}
              className={`math-parallel-tab${activeTab === 'lab' ? ' is-active' : ''}`}
              onClick={() => switchMiddleTab('lab')}
            >
              学科实验
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'formula'}
              className={`math-parallel-tab${activeTab === 'formula' ? ' is-active' : ''}`}
              onClick={() => switchMiddleTab('formula')}
            >
              对象工坊
              <small className="math-parallel-count">
                {sceneObjects.filter((o) => o.visible).length}
              </small>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'python'}
              className={`math-parallel-tab${activeTab === 'python' ? ' is-active' : ''}`}
              onClick={() => switchMiddleTab('python')}
            >
              Python 生态
            </button>
          </div>

          {/* Parallel Page #0: Universal Story Director + Matrix Chain + Classic Tracers */}
          {activeTab === 'process' &&
            activeStoryDeck &&
            processTrace &&
            currentProcessStep && (
              <div className="math-editor-scroll">
                <MathProcessPane
                  config={processConfig}
                  trace={processTrace}
                  currentStep={currentProcessStep}
                  storyDeck={activeStoryDeck}
                  onChangeStoryDeck={(nextDeck) => {
                    setProcessPlaying(false);
                    mutateActiveDoc((d) => ({ ...d, storyDeck: nextDeck }));
                  }}
                  onImportDeckFromWorkbench={
                    handleComposeStoryDeckFromWorkbench
                  }
                  onCaptureCamera={() =>
                    storyCameraCaptureRef.current?.() ?? null
                  }
                  onChangeConfig={(updater) => {
                    setProcessPlaying(false);
                    setPendingGuess(null);
                    mutateProcessConfig(updater);
                  }}
                  onSelectStep={(idx) => {
                    setProcessPlaying(false);
                    goToProcessStep(idx, { animateMorph: true });
                  }}
                />
              </div>
            )}

          {/* Parallel Page #2: Object & Formula Studio Workbench */}
          {analyzing && (
            <div ref={setAnalysisPanel} className="math-editor-scroll" />
          )}
          {!analyzing && activeTab === 'formula' && evaluatedObjectScene && (
            <FormulaStudioPane
              objects={sceneObjects}
              view={coordinateView}
              params={formulaParams}
              evaluatedScene={evaluatedObjectScene}
              favorites={favorites}
              onToggleFavorite={handleToggleFavoriteObject}
              onOpenFavoritesPanel={handleOpenFavoritesPanel}
              onChangeObjects={(next) =>
                mutateActiveDoc((d) => ({ ...d, sceneObjects: next }))
              }
              onChangeView={changeCoordinateView}
              onChangeParams={(next) =>
                mutateActiveDoc((d) => ({ ...d, formulaParams: next }))
              }
              onComposeStoryDeck={handleComposeStoryDeckFromWorkbench}
              onSendToPython={handleSceneObjectsToPython}
            />
          )}

          {/* Parallel Page #3: Full-Height Python Scientific Ecosystem */}
          {activeTab === 'python' && (
            <div className="math-editor-scroll">
              <div className="math-python-editor-wrap">
                <div className="math-python-toolbar">
                  <select
                    className="math-select"
                    aria-label="选择本地 Python 环境"
                    value={selectedPythonPath}
                    onChange={(e) => setSelectedPythonPath(e.target.value)}
                  >
                    {pyEnvs.length === 0 ? (
                      <option value="">默认系统 Python</option>
                    ) : (
                      pyEnvs.map((env) => (
                        <option key={env.id} value={env.pythonPath}>
                          {env.label}
                          {env.version ? ` (${env.version})` : ''}
                        </option>
                      ))
                    )}
                  </select>
                  <button
                    type="button"
                    className="math-primary-btn"
                    disabled={pyRunning}
                    onClick={() => void handleRunPython()}
                  >
                    {pyRunning ? '运行中…' : '运行 (Ctrl+Enter)'}
                  </button>
                  <button
                    type="button"
                    className="math-ghost-btn"
                    onClick={() =>
                      mutateActiveDoc((d) => ({
                        ...d,
                        pythonCustomized: false,
                        pythonCode: generatePythonCodeForExperiment(d),
                      }))
                    }
                  >
                    同步参数代码
                  </button>
                  <button
                    type="button"
                    className="math-ghost-btn"
                    onClick={handleExportManimCe}
                  >
                    导出 ManimCE
                  </button>
                  <button
                    type="button"
                    className="math-ghost-btn"
                    onClick={() => {
                      void resetMathPythonKernel(selectedPythonPath);
                      onNotify?.('已重置 Math 工坊 Python 内核状态');
                    }}
                  >
                    重置内核
                  </button>
                </div>

                <textarea
                  className="math-python-textarea"
                  spellCheck={false}
                  value={activeDoc.pythonCode}
                  onChange={(e) =>
                    mutateActiveDoc((d) => ({
                      ...d,
                      pythonCustomized: true,
                      pythonCode: e.target.value,
                    }))
                  }
                  onKeyDown={(e) => {
                    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                      e.preventDefault();
                      void handleRunPython();
                    }
                  }}
                />
                <p className="math-helper-tip">
                  提示：支持 <code>_seamind_latex(expr)</code> 输出 SymPy
                  公式，以及 <code>_seamind_plotly(fig)</code> 沙盒渲染 3D
                  Plotly 交互图表。
                </p>
              </div>
            </div>
          )}

          {/* Parallel Page #1: Clean Interactive Explorable Lab */}
          {!analyzing && activeTab === 'lab' && (
            <div className="math-editor-scroll">
              <div className="math-formula-card">
                <div
                  className="math-katex-render"
                  dangerouslySetInnerHTML={{
                    __html: renderKatexHtml(formulaLatex),
                  }}
                />
                {activeDoc.notes && (
                  <p className="math-formula-note">{activeDoc.notes}</p>
                )}
              </div>

              {activeDoc.domain === 'calculus' && calculusResult && (
                <CalculusInspector
                  config={activeDoc.calculus}
                  result={calculusResult}
                  onUpdate={updateCalculus}
                />
              )}

              {activeDoc.domain === 'linear-algebra' && linAlgResult && (
                <LinearAlgebraInspector
                  config={activeDoc.linearAlgebra}
                  result={linAlgResult}
                  onUpdate={updateLinAlg}
                  onSetMatrixCell={setMatrixCell}
                  onStartPlayback={() => setLinAlgPlaying(true)}
                />
              )}

              {activeDoc.domain === 'gradient-3d' && gradientResult && (
                <Gradient3dInspector
                  config={activeDoc.gradient3d}
                  result={gradientResult}
                  onUpdate={updateGrad3d}
                  onToggleOptimizer={toggleOptimizer}
                  onStartPlayback={() => setGradPlaying(true)}
                />
              )}

              {activeDoc.domain === 'probability' && (
                <ProbabilityInspector
                  config={activeDoc.probability}
                  isCltMode={isCltMode}
                  cltResult={cltResult}
                  probabilityResult={probabilityResult}
                  cltPlaying={cltPlaying}
                  onToggleCltPlay={() => setCltPlaying((v) => !v)}
                  onStopCltPlay={() => setCltPlaying(false)}
                  onUpdate={updateProb}
                />
              )}

              {activeDoc.domain === 'graph-theory' && graphResult && (
                <GraphTheoryInspector
                  config={activeDoc.graphTheory}
                  result={graphResult}
                  playing={graphPlaying}
                  onTogglePlay={() => setGraphPlaying((v) => !v)}
                  onStopPlay={() => setGraphPlaying(false)}
                  onUpdate={updateGraph}
                />
              )}

              {activeDoc.domain === 'vector-field-3d' && vectorFieldResult && (
                <VectorField3dInspector
                  config={activeDoc.vectorField3d}
                  result={vectorFieldResult}
                  onUpdate={updateVector3d}
                />
              )}
            </div>
          )}
          {dropTargetZone === 'editor' && (
            <div className="math-fav-drop-overlay" aria-hidden="true">
              <div className="math-fav-drop-badge">
                <strong>
                  松开载入「{draggingFavorite?.title ?? '收藏函数'}」
                </strong>
                <span>添加至公式列表并实时计算与可视化</span>
              </div>
            </div>
          )}

          <div
            className="math-split-resizer"
            role="separator"
            aria-orientation="vertical"
            aria-label="调整中栏操控台与可视化舞台宽度"
            aria-valuemin={MATH_EDITOR_MIN_WIDTH}
            aria-valuemax={dynamicMaxEditorWidth}
            aria-valuenow={effectiveEditorWidth}
            tabIndex={0}
            title="左右拖动调整宽度 · 双击恢复默认"
            onPointerDown={handleSplitPointerDown}
            onPointerMove={handleSplitPointerMove}
            onPointerUp={finishSplitResize}
            onPointerCancel={finishSplitResize}
            onDoubleClick={handleSplitDoubleClick}
            onKeyDown={handleSplitKeyDown}
          />
        </section>
      )}

      {/* 3. Right: Unified Explorable Multi-Engine Visualization Stage */}
      <section
        className={`math-studio-stage-pane${draggingFavoriteId ? ' is-fav-drop-ready' : ''}${dropTargetZone === 'stage' ? ' is-fav-drop-over' : ''}`}
        aria-label="可视化引擎调度舞台"
        onDragEnter={(e) => handleFavoriteZoneDragOver('stage', e)}
        onDragOver={(e) => handleFavoriteZoneDragOver('stage', e)}
        onDragLeave={(e) => handleFavoriteZoneDragLeave('stage', e)}
        onDrop={handleFavoriteZoneDrop}
      >
        {dropTargetZone === 'stage' && (
          <div className="math-fav-drop-overlay is-stage" aria-hidden="true">
            <div className="math-fav-drop-badge">
              <strong>
                松开放入画布 · {draggingFavorite?.title ?? '收藏函数'}
              </strong>
              <span>自动适配坐标系并立即展开可视化与计算</span>
            </div>
          </div>
        )}
        <InstrumentStage
          label={
            activeTab === 'python' ? 'Python 输出' : activeDomainMeta.shortLabel
          }
          fullscreen={stageFullscreen}
          onToggle={() => setStageFullscreen((v) => !v)}
          onAnalyze={
            !analyzing &&
            (activeTab === 'formula' ||
              (activeTab === 'lab' && activeDoc.domain === 'gradient-3d'))
              ? () => {
                  setGradPlaying(false);
                  setAnalysisSource({ id: activeDoc.id, tab: activeTab });
                }
              : undefined
          }
        >
          {analyzing ? (
            <Suspense fallback={<div>正在加载曲面分析…</div>}>
              <SurfaceLab
                key={activeDoc.id}
                active={active}
                onSaveField={(fieldProblem) =>
                  mutateActiveDoc((d) => ({ ...d, fieldProblem }))
                }
                panel={analysisPanel}
                doc={activeDoc}
                objects={sceneObjects}
                parameters={formulaParams}
                gradient={activeTab === 'lab' ? gradientResult : null}
                onClose={() => {
                  setStageFullscreen(false);
                  setAnalysisSource(null);
                }}
                onSave={(surfaceSections) =>
                  mutateActiveDoc((d) => ({ ...d, surfaceSections }))
                }
                pythonPath={selectedPythonPath}
              />
            </Suspense>
          ) : activeTab === 'python' ? (
            <PythonOutputStage
              running={pyRunning}
              output={pyOutputsById[activeDoc.id] ?? null}
              packages={pyPackages}
              onRun={() => void handleRunPython()}
              onCopyInstallCmd={handleCopyInstallCmd}
            />
          ) : activeTab === 'process' && processTrace && currentProcessStep ? (
            <div className="math-process-stage-wrap">
              <div className="math-process-stage-viewport">
                {isStoryDeckMode && evaluatedStoryFrame ? (
                  <MathSceneGraphViewport
                    theme={theme}
                    view={evaluatedStoryFrame.effectiveView}
                    evaluatedScene={evaluatedStoryFrame.evaluatedScene}
                    toolMode="orbit"
                    cameraKeyframe={evaluatedStoryFrame.slide.camera ?? null}
                    cameraCaptureRef={storyCameraCaptureRef}
                  />
                ) : currentProcessStep.geometry.kind === 'matrix-3d' ? (
                  <ThreeMathViewport
                    theme={theme}
                    scene={{
                      kind: 'matrix-process',
                      geometry: currentProcessStep.geometry,
                      tau: currentProcessStep.supportsMorph ? processTau : 1,
                    }}
                  />
                ) : currentProcessStep.geometry.kind === 'gauss-3d' ? (
                  <ThreeMathViewport
                    theme={theme}
                    scene={{
                      kind: 'gauss-3d',
                      geometry: currentProcessStep.geometry,
                    }}
                  />
                ) : (
                  <EChartsMathViewport
                    theme={theme}
                    scene={{
                      kind: 'process-2d',
                      geometry: currentProcessStep.geometry,
                    }}
                  />
                )}
              </div>
              <MathProcessTimeline
                trace={processTrace}
                currentStepIndex={clampedProcessStepIndex}
                tau={currentProcessStep.supportsMorph ? processTau : 1}
                playing={processPlaying}
                speed={processSpeed}
                guessMode={guessMode}
                guessScore={guessScore}
                pendingGuess={pendingGuess}
                onStepChange={(idx) => {
                  setProcessPlaying(false);
                  goToProcessStep(idx, { animateMorph: true });
                }}
                onStepDelta={(delta) => {
                  setProcessPlaying(false);
                  goToProcessStep(clampedProcessStepIndex + delta, {
                    animateMorph: true,
                  });
                }}
                onReset={() => {
                  setProcessPlaying(false);
                  setPendingGuess(null);
                  goToProcessStep(0, {
                    bypassGuess: true,
                    animateMorph: false,
                  });
                }}
                onTogglePlay={() => {
                  if (processPlaying) {
                    setProcessPlaying(false);
                    return;
                  }
                  if (
                    clampedProcessStepIndex >=
                    processTrace.steps.length - 1
                  ) {
                    goToProcessStep(0, {
                      bypassGuess: true,
                      animateMorph: false,
                    });
                  }
                  setProcessPlaying(true);
                }}
                onChangeSpeed={(nextSpeed) => setProcessSpeed(nextSpeed)}
                onChangeTau={(nextTau) => {
                  setProcessPlaying(false);
                  setMorphTrigger(0);
                  setProcessTau(nextTau);
                }}
                onToggleGuessMode={() => {
                  setGuessMode((prev) => {
                    const next = !prev;
                    if (!next) setPendingGuess(null);
                    return next;
                  });
                }}
                onResolveGuess={(correct) => {
                  if (!pendingGuess) return;
                  const chId = pendingGuess.challenge.id;
                  const target = pendingGuess.targetStepIndex;
                  setAnsweredGuessIds((prev) => ({ ...prev, [chId]: true }));
                  setGuessScore((prev) => ({
                    correct: prev.correct + (correct ? 1 : 0),
                    total: prev.total + 1,
                  }));
                  goToProcessStep(target, {
                    bypassGuess: true,
                    animateMorph: true,
                  });
                }}
                onSkipGuess={() => {
                  if (!pendingGuess) return;
                  const chId = pendingGuess.challenge.id;
                  const target = pendingGuess.targetStepIndex;
                  setAnsweredGuessIds((prev) => ({ ...prev, [chId]: true }));
                  setGuessScore((prev) => ({
                    correct: prev.correct,
                    total: prev.total + 1,
                  }));
                  goToProcessStep(target, {
                    bypassGuess: true,
                    animateMorph: true,
                  });
                }}
              />
            </div>
          ) : activeTab === 'formula' && evaluatedObjectScene ? (
            <MathSceneGraphViewport
              theme={theme}
              view={coordinateView}
              evaluatedScene={evaluatedObjectScene}
              toolMode={viewportToolMode}
              onDragHandle={handleDragSceneHandle}
              toolbarSlot={
                <ViewportGuiToolbar
                  items={evaluatedObjectScene.items}
                  view={coordinateView}
                  is3d={evaluatedObjectScene.is3d}
                  toolMode={viewportToolMode}
                  onChangeView={changeCoordinateView}
                  onChangeToolMode={setViewportToolMode}
                />
              }
            />
          ) : activeDoc.domain === 'calculus' && calculusResult ? (
            <EChartsMathViewport
              theme={theme}
              scene={{
                kind: 'calculus',
                config: activeDoc.calculus,
                result: calculusResult,
              }}
            />
          ) : activeDoc.domain === 'probability' && isCltMode && cltResult ? (
            <EChartsMathViewport
              theme={theme}
              scene={{ kind: 'clt', result: cltResult }}
            />
          ) : activeDoc.domain === 'probability' && probabilityResult ? (
            <EChartsMathViewport
              theme={theme}
              scene={{
                kind: 'probability',
                config: activeDoc.probability,
                result: probabilityResult,
              }}
            />
          ) : activeDoc.domain === 'linear-algebra' && linAlgResult ? (
            <ThreeMathViewport
              theme={theme}
              scene={{
                kind: 'linear-algebra',
                config: activeDoc.linearAlgebra,
                result: linAlgResult,
              }}
              linAlgPlaying={linAlgPlaying}
              onToggleLinAlgPlay={() => setLinAlgPlaying((v) => !v)}
              onScrubLinAlgT={(nextT) => {
                setLinAlgPlaying(false);
                updateLinAlg({ t: nextT });
              }}
            />
          ) : activeDoc.domain === 'gradient-3d' && gradientResult ? (
            <ThreeMathViewport
              theme={theme}
              scene={{
                kind: 'gradient-3d',
                config: activeDoc.gradient3d,
                result: gradientResult,
              }}
              gradPlaying={gradPlaying}
              onToggleGradPlay={() => setGradPlaying((v) => !v)}
              onScrubGradStep={(nextStep) => {
                setGradPlaying(false);
                updateGrad3d({ currentStep: nextStep });
              }}
            />
          ) : activeDoc.domain === 'vector-field-3d' && vectorFieldResult ? (
            <ThreeMathViewport
              theme={theme}
              scene={{
                kind: 'vector-field-3d',
                config: activeDoc.vectorField3d,
                result: vectorFieldResult,
              }}
            />
          ) : activeDoc.domain === 'graph-theory' && graphResult ? (
            <GraphTheoryViewport
              result={graphResult}
              currentStep={activeDoc.graphTheory.currentStep}
              onMoveNode={(nodeId, x, y) =>
                mutateActiveDoc((d) => ({
                  ...d,
                  graphTheory: {
                    ...d.graphTheory,
                    nodePositions: {
                      ...(d.graphTheory.nodePositions ?? {}),
                      [nodeId]: { x, y },
                    },
                  },
                }))
              }
            />
          ) : null}
        </InstrumentStage>
      </section>
    </div>
  );
}
