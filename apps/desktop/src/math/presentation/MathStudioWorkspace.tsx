import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import katex from 'katex';
import type { Theme } from '../../app/app-storage';
import { WorkspaceMenu } from '../../components/WorkspaceMenu';
import type { PythonEnvInfo } from '../../terminal/terminal-api';
import {
  createDefaultFormulaExpressions,
  createDefaultFormulaParams,
  MATH_DOMAIN_BY_KIND,
  MATH_DOMAIN_LIST,
  type CalculusConfig,
  type Gradient3dConfig,
  type GradientOptimizerKind,
  type GraphTheoryConfig,
  type LinearAlgebraConfig,
  type MathExperimentDoc,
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
  createMathExperiment,
  createMathFolder,
  deleteMathExperiment,
  deleteMathFolder,
  duplicateMathExperiment,
  loadMathStudioVault,
  moveMathExperiment,
  renameMathFolder,
  setActiveMathExperiment,
  subscribeMathStudio,
  updateMathExperiment,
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
import { MathSidebar } from './MathSidebar';
import './math-studio.css';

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

export default function MathStudioWorkspace({
  active,
  theme,
  onNotify,
}: MathStudioWorkspaceProps) {
  const [vault, setVault] = useState(() => loadMathStudioVault());
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [stageFullscreen, setStageFullscreen] = useState(false);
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

  // Sync external updates (e.g. from Seamind Agent)
  useEffect(() => {
    return subscribeMathStudio(() => {
      setVault(loadMathStudioVault());
    });
  }, []);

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

  const switchMiddleTab = (tab: MathStudioMiddleTab) => {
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

  const evaluatedObjectScene = useMemo(
    () => evaluateMathScene(sceneObjects, formulaParams, coordinateView),
    [sceneObjects, formulaParams, coordinateView],
  );

  // Step-Through Process & Universal StoryDeck Director (parallel page #0)
  const processConfig = useMemo<MathProcessConfig>(
    () => activeDoc.processConfig ?? createDefaultMathProcessConfig(),
    [activeDoc.processConfig],
  );
  const isStoryDeckMode =
    activeTab === 'process' && processConfig.kind === 'story-deck';

  const activeStoryDeck = useMemo<MathStoryDeck>(() => {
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
    activeDoc.storyDeck,
    activeDoc.title,
    sceneObjects,
    coordinateView,
    formulaParams,
  ]);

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
        rafId = requestAnimationFrame(tick);
      } else {
        setProcessTau(1);
      }
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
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
  const gradientResult = useMemo(
    () =>
      activeTab === 'lab' && activeDoc.domain === 'gradient-3d'
        ? solveGradient3d(activeDoc.gradient3d)
        : null,
    [activeTab, activeDoc.domain, activeDoc.gradient3d],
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
            (update.role === 'matrix-col0' || update.role === 'matrix-col1') &&
            obj.matrixData
          ) {
            const colIdx = update.role === 'matrix-col0' ? 0 : 1;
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
          return obj;
        });
        return { ...d, sceneObjects: nextObjs };
      });
    },
    [mutateActiveDoc, sceneObjects],
  );

  // Playback timers
  useEffect(() => {
    if (!linAlgPlaying || activeDoc.domain !== 'linear-algebra') return;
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
  }, [linAlgPlaying, activeDoc.domain, activeDoc.id]);

  useEffect(() => {
    if (!gradPlaying || activeDoc.domain !== 'gradient-3d') return;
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
  }, [gradPlaying, activeDoc.domain, activeDoc.id]);

  useEffect(() => {
    if (!graphPlaying || activeDoc.domain !== 'graph-theory' || !graphResult) {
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
  }, [graphPlaying, activeDoc.domain, activeDoc.id, graphResult]);

  useEffect(() => {
    if (!cltPlaying || activeDoc.domain !== 'probability' || !isCltMode) return;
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
  }, [cltPlaying, activeDoc.domain, activeDoc.id, isCltMode]);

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

  const activeDomainMeta = MATH_DOMAIN_BY_KIND[activeDoc.domain];

  return (
    <div
      className={`math-studio-root${sidebarCollapsed ? ' is-sidebar-collapsed' : ''}${stageFullscreen ? ' is-stage-fullscreen' : ''}`}
      data-theme={theme}
    >
      {/* 1. Far-left Knowledge-Style Independent File Partition Sidebar */}
      <MathSidebar
        active={active}
        collapsed={sidebarCollapsed}
        onToggleCollapse={() => setSidebarCollapsed((v) => !v)}
        folders={vault.folders}
        experiments={vault.experiments}
        activeExperimentId={activeDoc.id}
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
      />

      {/* 2. Middle Column: Tightened 3-Tab Parallel Console (Lab | Formula Studio | Python) */}
      {!stageFullscreen && (
        <section
          className="math-studio-editor-pane"
          aria-label="Math 工坊操控台"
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
          {activeTab === 'process' && processTrace && currentProcessStep && (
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
                onImportDeckFromWorkbench={handleComposeStoryDeckFromWorkbench}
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
          {activeTab === 'formula' && (
            <FormulaStudioPane
              objects={sceneObjects}
              view={coordinateView}
              params={formulaParams}
              evaluatedScene={evaluatedObjectScene}
              onChangeObjects={(next) =>
                mutateActiveDoc((d) => ({ ...d, sceneObjects: next }))
              }
              onChangeView={(next) =>
                mutateActiveDoc((d) => ({ ...d, coordinateView: next }))
              }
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
          {activeTab === 'lab' && (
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
        </section>
      )}

      {/* 3. Right: Unified Explorable Multi-Engine Visualization Stage */}
      <section
        className="math-studio-stage-pane"
        aria-label="可视化引擎调度舞台"
      >
        <button
          type="button"
          className="math-stage-fullscreen-btn"
          title={stageFullscreen ? '退出画布放大' : '放大可视化舞台'}
          onClick={() => setStageFullscreen((v) => !v)}
        >
          {stageFullscreen ? '还原分栏' : '全屏画布'}
        </button>

        {activeTab === 'python' ? (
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
                goToProcessStep(0, { bypassGuess: true, animateMorph: false });
              }}
              onTogglePlay={() => {
                if (processPlaying) {
                  setProcessPlaying(false);
                  return;
                }
                if (clampedProcessStepIndex >= processTrace.steps.length - 1) {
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
        ) : activeTab === 'formula' ? (
          <MathSceneGraphViewport
            theme={theme}
            view={coordinateView}
            evaluatedScene={evaluatedObjectScene}
            toolMode={viewportToolMode}
            onDragHandle={handleDragSceneHandle}
            toolbarSlot={
              <ViewportGuiToolbar
                view={coordinateView}
                is3d={evaluatedObjectScene.is3d}
                toolMode={viewportToolMode}
                onChangeView={(next) =>
                  mutateActiveDoc((d) => ({ ...d, coordinateView: next }))
                }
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
      </section>
    </div>
  );
}
