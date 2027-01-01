import {
  lazy,
  Suspense,
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { CodeLogicAnchorCellInput } from '../../logic-graph/domain/types';
import {
  dispatchLocateCodeAnchor,
  subscribeStepSelection,
} from '../../logic-graph/application/logic-graph-bus';
import { detectStepStructures } from '../detectors/structure-detector';
import {
  buildStepNarration,
  computeStepDiff,
  evaluateGuessAnswer,
  extractGuessChallenge,
} from '../domain/diff-engine';
import {
  findNextBreakpointIndex,
  findStepOutIndex,
  findStepOverIndex,
} from '../domain/navigation';
import type {
  StepThroughLanguage,
  StepThroughTrace,
  StructureViewKind,
} from '../domain/types';
import {
  getStepThroughExample,
  STEP_THROUGH_EXAMPLES,
} from '../tracers/examples';
import { runCCppStepTrace } from '../tracers/c-cpp-tracer';
import { runJavaScriptStepTrace } from '../tracers/js-tracer';
import { runPythonStepTrace } from '../tracers/python-tracer';
import { CallTreeView } from './CallTreeView';
import { MemoryStage } from './MemoryStage';
import {
  TimelineBar,
  type GuessPromptState,
  type PlaybackSpeed,
} from './TimelineBar';
import type { ProviderSettings } from '../../../app/app-storage';
import type { TutorFocus } from '../tutor/domain/inspection';
import { focusHeapId } from '../tutor/domain/inspection';
import {
  usePanelWidth,
  useStoredWidth,
  SplitGrip,
} from '../tutor/presentation/layout';
import './step-through.css';
import '../tutor/presentation/step-tutor.css';

const StepTutorPanel = lazy(async () => ({
  default: (await import('../tutor/presentation/StepTutorPanel'))
    .StepTutorPanel,
}));

export interface EditorReplay {
  trace: StepThroughTrace;
  index: number;
  stdin: string;
}

export interface StepThroughPanelProps {
  initialEditorReplay?: EditorReplay;
  onEditorReplay?: (value: EditorReplay | undefined) => void;
  provider?: ProviderSettings;
  tutorOpen?: boolean;
  onTutorOpen?: (open: boolean) => void;
  maximized?: boolean;
  tabId: string;
  ownerPrefix: string | null;
  cells: readonly CodeLogicAnchorCellInput[];
  activeCursorCellId: string | null;
  scopeCellId: string | null;
}

const SPEED_MS: Record<PlaybackSpeed, number> = {
  slow: 980,
  normal: 520,
  fast: 210,
};

const LANGUAGE_LABELS: Record<StepThroughLanguage, string> = {
  python: 'Python',
  javascript: 'JS',
  c: 'C',
  cpp: 'C++',
};

function isTraceableEditorLang(
  lang: string | undefined,
): lang is 'python' | 'c' | 'cpp' {
  return lang === 'python' || lang === 'c' || lang === 'cpp';
}

export const StepThroughPanel = memo(function StepThroughPanel({
  initialEditorReplay,
  onEditorReplay,
  tabId,
  ownerPrefix,
  cells,
  activeCursorCellId,
  scopeCellId,
  provider,
  tutorOpen = false,
  onTutorOpen,
  maximized = false,
}: StepThroughPanelProps) {
  // Resolve the active traceable cell (Python / C / C++) from the CodeLab editor
  const activeEditorCell = useMemo(() => {
    const traceable = cells.filter(
      (c) => isTraceableEditorLang(c.language) && c.source.trim(),
    );
    if (scopeCellId) {
      const exact = cells.find((c) => c.id === scopeCellId);
      if (exact) return exact;
    }
    if (activeCursorCellId) {
      const focused = cells.find((c) => c.id === activeCursorCellId);
      if (focused && isTraceableEditorLang(focused.language)) return focused;
    }
    return traceable[0] ?? cells[0] ?? null;
  }, [activeCursorCellId, cells, scopeCellId]);

  const editorLang = isTraceableEditorLang(activeEditorCell?.language)
    ? activeEditorCell.language
    : null;

  const [language, setLanguage] = useState<StepThroughLanguage>(
    () => editorLang ?? 'javascript',
  );
  const [sourceMode, setSourceMode] = useState<'editor' | 'scratch'>(() =>
    editorLang && activeEditorCell?.source.trim() ? 'editor' : 'scratch',
  );
  const [exampleId, setExampleId] = useState<string>('aliasing');
  const [scratchCode, setScratchCode] = useState<string>(
    () =>
      getStepThroughExample('aliasing', editorLang ?? 'javascript')?.code ?? '',
  );
  const [harness, setHarness] = useState(
    initialEditorReplay?.trace.harness ?? '',
  );
  const [stdinText, setStdinText] = useState(initialEditorReplay?.stdin ?? '');
  const [harnessOpen, setHarnessOpen] = useState(false);
  const [tutorMounted, setTutorMounted] = useState(tutorOpen);
  useEffect(() => {
    if (tutorOpen) setTutorMounted(true);
  }, [tutorOpen]);
  const [codeOverride, setCodeOverride] = useState<boolean | null>(null);
  const [focus, setFocus] = useState<TutorFocus | null>(null);
  const [pinned, setPinned] = useState(false);
  const [locateTarget, setLocateTarget] = useState<{ id: string } | null>(null);
  const [tracedInput, setTracedInput] = useState(
    initialEditorReplay?.stdin ?? '',
  );
  const [tracedSource, setTracedSource] = useState(
    initialEditorReplay ? 'cell:' + activeEditorCell?.id : '',
  );
  const runId = useRef(0);
  const [codeWidth, setCodeWidth] = useStoredWidth('codeWidth', 0);
  const [tutorWidth, setTutorWidth] = useStoredWidth('width', 380);
  const [editingCode, setEditingCode] = useState(false);

  const [activeTab, setActiveTab] = useState<'memory' | 'call-tree'>('memory');
  const [memoryZoom, setMemoryZoom] = useState(1);
  const [callTreeZoom, setCallTreeZoom] = useState(1);
  const [trace, setTrace] = useState<StepThroughTrace | null>(
    initialEditorReplay?.trace ?? null,
  );
  const [stepIndex, setStepIndex] = useState(initialEditorReplay?.index ?? 0);
  const [running, setRunning] = useState(false);
  const [runError, setRunError] = useState<string | null>(null);

  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<PlaybackSpeed>('normal');
  const [breakpoints, setBreakpoints] = useState<Set<number>>(() => new Set());
  const [viewOverrides, setViewOverrides] = useState<
    Record<string, StructureViewKind>
  >({});

  // Guess Mode active recall state
  const [guessMode, setGuessMode] = useState(false);
  const [guessScore, setGuessScore] = useState({ correct: 0, total: 0 });
  const [guessPrompt, setGuessPrompt] = useState<GuessPromptState | null>(null);

  const containerRef = useRef<HTMLDivElement>(null);

  const effectiveSource =
    sourceMode === 'editor' && editorLang === language && activeEditorCell
      ? activeEditorCell.source
      : scratchCode;

  const sourceIdentity =
    sourceMode === 'editor' && editorLang === language
      ? 'cell:' + activeEditorCell?.id
      : 'scratch';
  const panelWidth = usePanelWidth(containerRef, true);
  const duplicate = tutorOpen && !maximized && sourceIdentity !== 'scratch';
  const codePaneOpen = codeOverride ?? !duplicate;
  const overlay = tutorOpen && panelWidth < (codePaneOpen ? 1000 : 760);
  const tutorMax = Math.max(
    320,
    Math.min(640, panelWidth - (codePaneOpen ? 660 : 440)),
  );
  const actualTutorWidth = overlay
    ? Math.min(panelWidth, Math.max(320, Math.min(640, tutorWidth)))
    : Math.min(tutorMax, Math.max(320, tutorWidth));
  const availableWidth =
    panelWidth - (tutorOpen && !overlay ? actualTutorWidth : 0);
  const codeMax = Math.max(220, Math.min(820, availableWidth - 400));
  const actualCodeWidth = Math.round(
    Math.min(
      codeMax,
      Math.max(
        220,
        codeWidth ||
          Math.min(
            maximized ? 620 : 440,
            panelWidth * (maximized ? 0.26 : 0.38),
          ),
      ),
    ),
  );
  useEffect(() => setCodeOverride(null), [duplicate, sourceMode, maximized]);

  const isStale =
    trace !== null &&
    (tracedInput !== stdinText ||
      tracedSource !== sourceIdentity ||
      trace.source !== effectiveSource ||
      trace.harness !== harness.trim() ||
      trace.language !== language);

  useEffect(() => {
    onEditorReplay?.(
      !running &&
        !isStale &&
        sourceIdentity !== 'scratch' &&
        trace?.steps.length
        ? { trace, index: stepIndex, stdin: tracedInput }
        : undefined,
    );
  }, [
    onEditorReplay,
    trace,
    stepIndex,
    tracedInput,
    isStale,
    running,
    sourceIdentity,
  ]);

  const currentStep = trace?.steps[stepIndex];
  const prevStep = stepIndex > 0 ? trace?.steps[stepIndex - 1] : undefined;

  const diff = useMemo(
    () => computeStepDiff(prevStep, currentStep),
    [prevStep, currentStep],
  );

  const detectedStructures = useMemo(
    () => detectStepStructures(currentStep, trace?.combinedSource ?? ''),
    [currentStep, trace?.combinedSource],
  );

  const narration = useMemo(
    () => buildStepNarration(currentStep, trace?.language ?? language),
    [currentStep, language, trace?.language],
  );

  const nextBpIndex = useMemo(
    () =>
      trace
        ? findNextBreakpointIndex(trace.steps, stepIndex, breakpoints)
        : null,
    [breakpoints, stepIndex, trace],
  );

  // Sync active execution line back to CodeLabEditor whenever tracing the editor's live cell
  useEffect(() => {
    if (
      isStale ||
      sourceIdentity === 'scratch' ||
      sourceMode !== 'editor' ||
      !activeEditorCell ||
      !ownerPrefix ||
      !currentStep ||
      !trace
    ) {
      return;
    }
    if (currentStep.line > trace.userLineCount) return;
    dispatchLocateCodeAnchor({
      tabId,
      ownerPrefix,
      cellId: activeEditorCell.id,
      startLine: currentStep.line,
      endLine: currentStep.line,
      focusEditor: false,
      label:
        currentStep.event === 'exception'
          ? `异常 · L${currentStep.line}`
          : `▶ 第 ${stepIndex + 1}/${trace.steps.length} 步`,
      kind: currentStep.event === 'exception' ? 'guard' : 'transform',
      mode: 'selected',
      scroll: true,
    });
  }, [
    activeEditorCell,
    isStale,
    sourceIdentity,
    currentStep,
    ownerPrefix,
    sourceMode,
    stepIndex,
    tabId,
    trace,
  ]);

  const handleRunTrace = useCallback(
    async (overrideArgs?: {
      lang?: StepThroughLanguage;
      code?: string;
      harnessText?: string;
      stdin?: string;
      identity?: string;
    }) => {
      const targetLang = overrideArgs?.lang ?? language;
      const targetCode = overrideArgs?.code ?? effectiveSource;
      const targetHarness = overrideArgs?.harnessText ?? harness;
      const targetStdin = overrideArgs?.stdin ?? stdinText;

      if (!targetCode.trim()) {
        setRunError(
          '当前代码为空，请先在编辑器输入代码或选择一个内置算法范例。',
        );
        return;
      }

      const request = ++runId.current;
      setRunning(true);
      setRunError(null);
      setPlaying(false);
      setGuessPrompt(null);
      setEditingCode(false);

      try {
        const result =
          targetLang === 'javascript'
            ? runJavaScriptStepTrace({
                source: targetCode,
                harness: targetHarness,
                stdin: targetStdin,
              })
            : targetLang === 'c' || targetLang === 'cpp'
              ? runCCppStepTrace({
                  language: targetLang,
                  source: targetCode,
                  harness: targetHarness,
                  stdin: targetStdin,
                })
              : await runPythonStepTrace({
                  source: targetCode,
                  harness: targetHarness,
                  stdin: targetStdin,
                });
        if (request !== runId.current) return;
        setTracedInput(targetStdin);
        setTracedSource(overrideArgs?.identity ?? sourceIdentity);
        setFocus(null);
        setPinned(false);
        setLocateTarget(null);
        setTrace(result);
        setStepIndex(0);
        setViewOverrides({});
        if (result.steps.length === 0 && result.error) {
          setRunError(
            `${result.error.type}: ${result.error.message} (第 ${result.error.line} 行)`,
          );
        }
      } catch (err) {
        if (request !== runId.current) return;
        setTrace(null);
        setRunError(
          err instanceof Error
            ? err.message
            : '执行追踪失败，请检查代码语法或运行环境。',
        );
      } finally {
        if (request === runId.current) setRunning(false);
      }
    },
    [effectiveSource, harness, language, stdinText, sourceIdentity],
  );

  // Auto-run an initial trace on first mount for instant-local languages (JS / C / C++)
  const didAutoRunRef = useRef(Boolean(initialEditorReplay));
  useEffect(() => {
    if (didAutoRunRef.current) return;
    didAutoRunRef.current = true;
    if (
      (language === 'javascript' || language === 'c' || language === 'cpp') &&
      effectiveSource.trim()
    ) {
      void handleRunTrace({ lang: language, code: effectiveSource });
    }
  }, [effectiveSource, handleRunTrace, language]);

  const stepForwardWithGuess = useCallback(() => {
    if (!trace || stepIndex >= trace.steps.length - 1) {
      setPlaying(false);
      return;
    }
    if (guessMode && !guessPrompt) {
      const challenge = extractGuessChallenge(trace, stepIndex);
      if (challenge) {
        setPlaying(false);
        setGuessPrompt({ challenge, input: '', feedback: null });
        return;
      }
    }
    setGuessPrompt(null);
    const nextIdx = stepIndex + 1;
    setStepIndex(nextIdx);
    const nextStep = trace.steps[nextIdx];
    if (nextStep && breakpoints.has(nextStep.line)) {
      setPlaying(false);
    }
  }, [breakpoints, guessMode, guessPrompt, stepIndex, trace]);

  // Playback loop
  useEffect(() => {
    if (!playing || !trace) return;
    if (stepIndex >= trace.steps.length - 1) {
      setPlaying(false);
      return;
    }
    const timer = window.setTimeout(() => {
      stepForwardWithGuess();
    }, SPEED_MS[speed]);
    return () => window.clearTimeout(timer);
  }, [playing, speed, stepForwardWithGuess, stepIndex, trace]);

  const handleLoadExample = (
    id: string,
    targetLang: StepThroughLanguage = language,
  ) => {
    const spec = getStepThroughExample(id, targetLang);
    if (!spec) return;
    setExampleId(id);
    setSourceMode('scratch');
    setScratchCode(spec.code);
    setHarness(spec.harness);
    setStdinText(spec.stdin);
    setBreakpoints(new Set());
    if (spec.harness) setHarnessOpen(true);
    void handleRunTrace({
      lang: targetLang,
      code: spec.code,
      identity: 'scratch',
      harnessText: spec.harness ?? '',
      stdin: spec.stdin ?? '',
    });
  };

  const handleSwitchLanguage = (nextLang: StepThroughLanguage) => {
    if (nextLang === language) return;
    setLanguage(nextLang);
    setPlaying(false);
    setGuessPrompt(null);
    if (
      editorLang === nextLang &&
      activeEditorCell &&
      activeEditorCell.source.trim()
    ) {
      setSourceMode('editor');
      setHarness('');
      if (nextLang === 'c' || nextLang === 'cpp') {
        void handleRunTrace({
          lang: nextLang,
          code: activeEditorCell.source,
          identity: 'cell:' + activeEditorCell.id,
          harnessText: '',
        });
      }
    } else {
      handleLoadExample(exampleId, nextLang);
    }
  };

  const handleToggleBreakpoint = (lineNo: number) => {
    setBreakpoints((prev) => {
      const next = new Set(prev);
      if (next.has(lineNo)) next.delete(lineNo);
      else next.add(lineNo);
      return next;
    });
  };

  const handleGuessSubmit = () => {
    if (!guessPrompt || !trace) return;
    if (guessPrompt.feedback) {
      setGuessPrompt(null);
      setStepIndex((i) => Math.min(trace.steps.length - 1, i + 1));
      return;
    }
    const correct = evaluateGuessAnswer(
      guessPrompt.input,
      guessPrompt.challenge.expectedValue,
      trace.language,
    );
    setGuessScore((prev) => ({
      correct: prev.correct + (correct ? 1 : 0),
      total: prev.total + 1,
    }));
    setGuessPrompt({
      ...guessPrompt,
      feedback: {
        correct,
        message: correct
          ? `回答正确！确实是 ${guessPrompt.challenge.expectedDisplay}`
          : `差一点，实际变为 ${guessPrompt.challenge.expectedDisplay}`,
      },
    });
  };

  const handleGuessSkip = () => {
    if (!trace) return;
    setGuessPrompt(null);
    setStepIndex((i) => Math.min(trace.steps.length - 1, i + 1));
  };

  // Keyboard shortcuts when panel is focused
  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (
      e.defaultPrevented ||
      (e.target instanceof Element &&
        e.target.closest('button,[role="separator"],.stt-panel'))
    )
      return;
    const tag = (e.target as HTMLElement | null)?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    if (!trace || trace.steps.length === 0) return;

    if (e.key === 'ArrowRight' && e.shiftKey) {
      e.preventDefault();
      setPlaying(false);
      setGuessPrompt(null);
      setStepIndex(findStepOverIndex(trace.steps, stepIndex));
    } else if (e.key === 'ArrowUp' && e.shiftKey) {
      e.preventDefault();
      setPlaying(false);
      setGuessPrompt(null);
      setStepIndex(findStepOutIndex(trace.steps, stepIndex));
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      setPlaying(false);
      stepForwardWithGuess();
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      setPlaying(false);
      setGuessPrompt(null);
      setStepIndex((i) => Math.max(0, i - 1));
    } else if (e.key === 'Home') {
      e.preventDefault();
      setPlaying(false);
      setGuessPrompt(null);
      setStepIndex(0);
    } else if (e.key === 'End') {
      e.preventDefault();
      setPlaying(false);
      setGuessPrompt(null);
      setStepIndex(trace.steps.length - 1);
    } else if (e.key === ' ') {
      e.preventDefault();
      if (stepIndex >= trace.steps.length - 1) {
        setStepIndex(0);
        setPlaying(true);
      } else {
        setPlaying((p) => !p);
      }
    }
  };

  const displayLines = useMemo(
    () => (trace?.combinedSource ?? effectiveSource).split('\n'),
    [effectiveSource, trace?.combinedSource],
  );

  const selectFocus = useCallback((target: TutorFocus | null) => {
    setLocateTarget(null);
    setFocus((prev) =>
      prev?.kind === 'lines' &&
      target?.kind === 'lines' &&
      prev.start === target.start &&
      prev.end === target.end
        ? prev
        : target,
    );
    setPinned(false);
    if (target) setPlaying(false);
  }, []);
  const editorId = activeEditorCell?.id;
  useEffect(() => {
    if (
      !tutorOpen ||
      isStale ||
      sourceIdentity === 'scratch' ||
      !trace ||
      pinned
    )
      return;
    return subscribeStepSelection((tab, cell, start, end) => {
      if (tab === tabId && cell === editorId && end <= trace.userLineCount)
        selectFocus({ kind: 'lines', start, end });
    });
  }, [
    editorId,
    isStale,
    pinned,
    selectFocus,
    sourceIdentity,
    tabId,
    trace,
    tutorOpen,
  ]);
  const priorStep = useRef(stepIndex);
  useEffect(() => {
    if (priorStep.current === stepIndex) return;
    priorStep.current = stepIndex;
    if (!pinned) setFocus(null);
    setLocateTarget(null);
  }, [stepIndex, pinned]);
  const jump = (target: number) => {
    if (!trace?.steps[target]) return;
    if (focus && focus.kind !== 'lines') setPinned(true);
    setPlaying(false);
    setGuessPrompt(null);
    setStepIndex(target);
  };
  const inspect = (id: string) => {
    setActiveTab('memory');
    setPlaying(false);
    setLocateTarget({ id });
    setFocus({ kind: 'object', id });
    setPinned(true);
  };
  const locate = (start: number, end = start) => {
    if (!trace || isStale || start < 1 || end > displayLines.length) return;
    selectFocus({ kind: 'lines', start, end });
    const external =
      sourceIdentity !== 'scratch' &&
      ownerPrefix &&
      editorId &&
      end <= trace.userLineCount;
    if (external && ownerPrefix && editorId)
      dispatchLocateCodeAnchor({
        tabId,
        ownerPrefix,
        cellId: editorId,
        startLine: start,
        endLine: end,
        mode: 'selected',
        label: '助教 · L' + start,
        focusEditor: false,
        scroll: true,
      });
    if (!external || maximized) setCodeOverride(true);
    requestAnimationFrame(() =>
      containerRef.current
        ?.querySelector('[data-step-line="' + start + '"]')
        ?.scrollIntoView({ block: 'center', inline: 'nearest' }),
    );
  };
  const chooseCode = (line: number) => {
    if (!tutorOpen || !trace || isStale) return;
    const selection = window.getSelection();
    const readLine = (node: Node | null | undefined) => {
      const el = node instanceof Element ? node : node?.parentElement;
      const row = el?.closest<HTMLElement>('[data-step-line]');
      return row && containerRef.current?.contains(row)
        ? Number(row.dataset.stepLine)
        : line;
    };
    const a = readLine(selection?.anchorNode),
      b = readLine(selection?.focusNode);
    selectFocus({
      kind: 'lines',
      start: Math.min(line, a, b),
      end: Math.max(line, a, b),
    });
  };
  const output = (
    <div className="st-output-box">
      <div className="st-output-head">输出 (Output)</div>
      <pre
        className={'st-output-pre' + (diff.stdoutChanged ? ' is-mutated' : '')}
        translate="no"
      >
        {currentStep?.stdoutAll || '暂无输出'}
      </pre>
    </div>
  );
  const activeFocus = tutorOpen && !isStale ? focus : null;

  return (
    <div
      ref={containerRef}
      className="st-panel"
      tabIndex={0}
      onKeyDown={handleKeyDown}
    >
      {/* Sub-toolbar: Language, Source/Examples, Harness/Stdin, Run, Memory/Call Tree Tabs */}
      <div className="st-subbar">
        <div className="st-subbar-left">
          <div className="st-lang-seg" role="group" aria-label="追踪语言">
            {(['python', 'javascript', 'c', 'cpp'] as const).map((langId) => (
              <button
                key={langId}
                type="button"
                className={`st-seg-btn${language === langId ? ' is-active' : ''}`}
                onClick={() => handleSwitchLanguage(langId)}
              >
                {LANGUAGE_LABELS[langId]}
              </button>
            ))}
          </div>

          {editorLang === language && activeEditorCell && (
            <button
              type="button"
              className={`st-btn${sourceMode === 'editor' ? ' is-active' : ''}`}
              title={`直接追踪左侧编辑器当前 ${LANGUAGE_LABELS[language]} 单元格`}
              onClick={() => {
                setSourceMode('editor');
                setEditingCode(false);
                void handleRunTrace({
                  lang: language,
                  code: activeEditorCell.source,
                  identity: 'cell:' + activeEditorCell.id,
                });
              }}
            >
              编辑器代码
            </button>
          )}

          <select
            className="st-example-select"
            aria-label="加载内置算法范例"
            value={sourceMode === 'scratch' ? exampleId : ''}
            onChange={(e) => {
              if (e.target.value) handleLoadExample(e.target.value, language);
            }}
          >
            <option value="">内置范例 (13)…</option>
            {STEP_THROUGH_EXAMPLES.map((ex) => (
              <option key={ex.id} value={ex.id}>
                [{ex.tag}] {ex.label}
              </option>
            ))}
          </select>

          <button
            type="button"
            className={`st-btn${harnessOpen ? ' is-active' : ''}`}
            title="LeetCode 驱动代码与 Stdin 输入"
            onClick={() => setHarnessOpen((v) => !v)}
          >
            驱动 / Stdin
          </button>

          <button
            type="button"
            className={`st-btn${codePaneOpen ? ' is-active' : ''}`}
            title="展开或收起同步代码与断点栏"
            onClick={() => setCodeOverride(!codePaneOpen)}
          >
            代码栏
          </button>
        </div>

        <div className="st-subbar-right">
          <div className="st-view-tabs" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'memory'}
              className={`st-tab-btn${activeTab === 'memory' ? ' is-active' : ''}`}
              onClick={() => setActiveTab('memory')}
            >
              内存 &amp; 结构
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'call-tree'}
              disabled={!trace || trace.callTree.totalCalls === 0}
              title={
                !trace || trace.callTree.totalCalls === 0
                  ? '当前代码未发生函数调用'
                  : '查看渐进式递归调用树'
              }
              className={`st-tab-btn${activeTab === 'call-tree' ? ' is-active' : ''}`}
              onClick={() => setActiveTab('call-tree')}
            >
              调用树
              {trace && trace.callTree.totalCalls > 0 && (
                <span className="st-tab-badge">
                  {trace.callTree.totalCalls}
                </span>
              )}
            </button>
          </div>

          <button
            type="button"
            className="st-btn is-primary"
            disabled={running}
            onClick={() => void handleRunTrace()}
          >
            {running ? '追踪中…' : isStale ? '重新追踪' : '运行追踪'}
          </button>
        </div>
      </div>

      {/* Collapsible LeetCode Driver Harness & Stdin Drawer */}
      {harnessOpen && (
        <div className="st-harness-drawer">
          <div className="st-harness-field">
            <label className="st-harness-label">
              入口驱动代码（可选，自动拼在主代码后；内置 ListNode / TreeNode /{' '}
              {language === 'python'
                ? 'build_list / build_tree'
                : 'buildList / buildTree'}
              ）
            </label>
            <textarea
              className="st-harness-input"
              rows={2}
              placeholder={
                language === 'python'
                  ? '例如：result = Solution().reverseList(build_list([1, 2, 3, 4]))'
                  : language === 'javascript'
                    ? '例如：const result = new Solution().reverseList(buildList([1, 2, 3, 4]));'
                    : '例如：Solution sol; ListNode* r = sol.reverseList(buildList({1, 2, 3, 4}));'
              }
              value={harness}
              onChange={(e) => setHarness(e.target.value)}
            />
          </div>
          <div className="st-harness-field">
            <label className="st-harness-label">
              Stdin 输入（每行对应一次{' '}
              {language === 'python'
                ? 'input()'
                : language === 'javascript'
                  ? 'prompt()'
                  : language === 'c'
                    ? 'scanf()'
                    : 'cin >>'}
              ）
            </label>
            <textarea
              className="st-harness-input"
              rows={2}
              placeholder="每行一条输入…"
              value={stdinText}
              onChange={(e) => setStdinText(e.target.value)}
            />
          </div>
        </div>
      )}

      {/* Main Split Workspace: Code/Breakpoints/Output + Memory/CallTree Stage */}
      <div className={'st-workspace' + (tutorOpen ? ' with-tutor' : '')}>
        {codePaneOpen && (
          <>
            <aside
              className="st-code-pane"
              style={{ width: actualCodeWidth, maxWidth: codeMax }}
              aria-label="同步步进代码与输出"
            >
              <div className="st-code-pane-head">
                <span>
                  {sourceMode === 'editor' && editorLang === language
                    ? `同步自编辑器当前 ${LANGUAGE_LABELS[language]} 单元格`
                    : `步进代码 (${LANGUAGE_LABELS[language]})`}
                </span>
                {sourceMode === 'scratch' && (
                  <button
                    type="button"
                    className="st-mini-link"
                    onClick={() => setEditingCode((v) => !v)}
                  >
                    {editingCode ? '完成编辑' : '编辑代码'}
                  </button>
                )}
              </div>

              {editingCode && sourceMode === 'scratch' ? (
                <textarea
                  className="st-code-editor-area"
                  spellCheck={false}
                  value={scratchCode}
                  onChange={(e) => setScratchCode(e.target.value)}
                />
              ) : (
                <div className="st-code-lines" translate="no">
                  {displayLines.map((lineText, idx) => {
                    const lineNo = idx + 1;
                    const isNext =
                      currentStep !== undefined &&
                      currentStep.event !== 'finish' &&
                      currentStep.line === lineNo;
                    const isPrev =
                      currentStep !== undefined &&
                      currentStep.prevLine === lineNo;
                    const isErr =
                      currentStep?.event === 'exception' &&
                      currentStep.error?.line === lineNo;
                    const hasBp = breakpoints.has(lineNo);

                    return (
                      <div
                        key={lineNo}
                        data-step-line={lineNo}
                        data-inspecting={
                          (activeFocus?.kind === 'lines' &&
                            lineNo >= activeFocus.start &&
                            lineNo <= activeFocus.end) ||
                          undefined
                        }
                        className={`st-code-line${isErr ? ' is-error' : isNext ? ' is-next' : isPrev ? ' is-prev' : ''}`}
                      >
                        <button
                          type="button"
                          className={`st-gutter-btn${hasBp ? ' has-bp' : ''}`}
                          title={hasBp ? '移除断点' : '点击设置断点'}
                          onClick={() => handleToggleBreakpoint(lineNo)}
                        >
                          <span className="st-gutter-marker">
                            {hasBp ? '●' : isNext ? '▶' : isPrev ? '▷' : ''}
                          </span>
                          <span className="st-gutter-num">{lineNo}</span>
                        </button>
                        <code
                          className="st-code-text"
                          onMouseUp={(e) => {
                            if (e.button === 0) chooseCode(lineNo);
                          }}
                        >
                          {lineText || ' '}
                        </code>
                      </div>
                    );
                  })}
                </div>
              )}

              <div className="st-code-legend">
                <span>▶ 即将执行</span>
                <span>▷ 刚执行完</span>
                <span>● 点击行号设断点</span>
              </div>

              {output}
            </aside>
            <SplitGrip
              value={actualCodeWidth}
              min={220}
              max={codeMax}
              onChange={setCodeWidth}
            />
          </>
        )}

        <main className="st-stage-main">
          {runError && (
            <div className="st-error-banner" role="alert">
              {runError}
            </div>
          )}

          {trace?.truncated && (
            <div className="st-warn-banner">
              已达到 {trace.maxSteps} 步保护上限并安全截断，防止死循环卡死界面。
            </div>
          )}

          {!trace || !currentStep ? (
            <div className="st-empty-stage">
              <p>
                点击右上角「运行追踪」开始逐行记录堆栈、堆内存与数据结构变化。
              </p>
              <p className="st-empty-sub">
                支持 Python（本地内核）与 JavaScript / C /
                C++（内置即时追踪器），自动识别数组滑窗、网格、链表、二叉树、图、堆、栈与队列。
              </p>
            </div>
          ) : activeTab === 'call-tree' ? (
            <CallTreeView
              callTree={trace.callTree}
              currentStep={currentStep}
              currentStepIndex={stepIndex}
              initialZoom={callTreeZoom}
              onZoomChange={setCallTreeZoom}
              onJumpToStep={(idx) => {
                selectFocus(null);
                setPlaying(false);
                setGuessPrompt(null);
                setStepIndex(idx);
              }}
            />
          ) : (
            <MemoryStage
              onInspect={tutorOpen && !isStale ? selectFocus : undefined}
              inspectId={
                activeFocus ? focusHeapId(currentStep, activeFocus) : undefined
              }
              inspectVariable={
                activeFocus?.kind === 'variable' ? activeFocus : undefined
              }
              locateTarget={tutorOpen ? locateTarget : null}
              step={currentStep}
              diff={diff}
              detectedStructures={detectedStructures}
              viewOverrides={viewOverrides}
              language={trace.language}
              initialZoom={memoryZoom}
              onZoomChange={setMemoryZoom}
              onSelectStructureView={(heapId, kind) =>
                setViewOverrides((prev) => ({ ...prev, [heapId]: kind }))
              }
            />
          )}

          {currentStep?.event === 'exception' && currentStep.error && (
            <div className="st-error-banner is-inline" role="alert">
              {currentStep.error.type}: {currentStep.error.message}（第{' '}
              {currentStep.error.line} 行）
            </div>
          )}
          {!codePaneOpen && output}
        </main>
        {tutorOpen && !overlay && (
          <SplitGrip
            right
            value={actualTutorWidth}
            min={320}
            max={tutorMax}
            onChange={setTutorWidth}
          />
        )}
        {(tutorOpen || tutorMounted) && (
          <Suspense
            fallback={
              <div className="stt-loading" role="status">
                正在加载助教…
              </div>
            }
          >
            <StepTutorPanel
              open={tutorOpen}
              width={actualTutorWidth}
              overlay={overlay}
              close={() => onTutorOpen?.(false)}
              trace={trace}
              index={stepIndex}
              lines={displayLines}
              provider={provider}
              playing={playing}
              running={running}
              stale={isStale}
              guessing={guessMode}
              atBreakpoint={!!currentStep && breakpoints.has(currentStep.line)}
              diff={diff}
              detected={detectedStructures}
              focus={focus}
              pinned={pinned}
              pin={() => setPinned((v) => !v)}
              select={selectFocus}
              locate={locate}
              jump={jump}
              inspect={inspect}
            />
          </Suspense>
        )}
      </div>

      {/* Bottom Narration + Call-Depth Flamegraph Timeline + Playback & Guess Mode */}
      <TimelineBar
        steps={trace?.steps ?? []}
        currentIndex={stepIndex}
        narration={narration}
        playing={playing}
        speed={speed}
        breakpoints={breakpoints}
        hasNextBreakpoint={nextBpIndex !== null}
        guessMode={guessMode}
        guessScore={guessScore}
        guessPrompt={guessPrompt}
        onSeek={(idx) => {
          setPlaying(false);
          setGuessPrompt(null);
          setStepIndex(idx);
        }}
        onFirst={() => {
          setPlaying(false);
          setGuessPrompt(null);
          setStepIndex(0);
        }}
        onPrev={() => {
          setPlaying(false);
          setGuessPrompt(null);
          setStepIndex((i) => Math.max(0, i - 1));
        }}
        onTogglePlay={() => {
          if (!trace || trace.steps.length === 0) return;
          if (stepIndex >= trace.steps.length - 1) {
            setStepIndex(0);
            setGuessPrompt(null);
            setPlaying(true);
          } else {
            setPlaying((p) => !p);
          }
        }}
        onNext={() => {
          setPlaying(false);
          stepForwardWithGuess();
        }}
        onLast={() => {
          if (!trace || trace.steps.length === 0) return;
          setPlaying(false);
          setGuessPrompt(null);
          setStepIndex(trace.steps.length - 1);
        }}
        onStepOver={() => {
          if (!trace) return;
          setPlaying(false);
          setGuessPrompt(null);
          setStepIndex(findStepOverIndex(trace.steps, stepIndex));
        }}
        onStepOut={() => {
          if (!trace) return;
          setPlaying(false);
          setGuessPrompt(null);
          setStepIndex(findStepOutIndex(trace.steps, stepIndex));
        }}
        onNextBreakpoint={() => {
          if (nextBpIndex === null) return;
          setPlaying(false);
          setGuessPrompt(null);
          setStepIndex(nextBpIndex);
        }}
        onSetSpeed={setSpeed}
        onToggleGuessMode={() => {
          setGuessMode((prev) => {
            if (prev) setGuessPrompt(null);
            return !prev;
          });
        }}
        onGuessInputChange={(val) =>
          setGuessPrompt((prev) => (prev ? { ...prev, input: val } : prev))
        }
        onGuessSubmit={handleGuessSubmit}
        onGuessSkip={handleGuessSkip}
      />
    </div>
  );
});
