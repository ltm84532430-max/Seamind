import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from 'react';
import type { ProviderSettings } from '../../../app/app-storage';
import {
  computeStepDiff,
  buildStepNarration,
} from '../../step-through/domain/diff-engine';
import { formatTraceValueForLang } from '../../step-through/domain/types';
import type { EditorReplay } from '../../step-through/presentation/StepThroughPanel';
import type { IdeLogicCodeHighlight } from './IdeLogicFlowCanvas';
import {
  buildClassBlueprint,
  buildFlowSteps,
  buildLocalStepInsight,
  buildScopeDataFlow,
  buildStepReplayMap,
  buildStepSubItems,
  canExpandFlowStep,
  classifyFlowStepRole,
  detectFlowSyntaxWarnings,
  extractScopeParameters,
  includesLine,
  rangeLabel,
  type FlowModel,
  type FlowScope,
  type FlowStep,
  type FlowStepRole,
  type MethodSemanticRole,
  type StepSubItem,
} from './flow-overview';
import {
  explainFlowStepWithAgent,
  type FlowAgentMode,
} from './flow-agent-explainer';

export type FlowView = '思路' | '调用' | '数据' | '状态' | '细节';

export interface FlowOverviewProps {
  model: FlowModel;
  scope: FlowScope;
  steps: FlowStep[];
  view: FlowView;
  cursorLine: number | null;
  follow: boolean;
  onView: (next: FlowView) => void;
  onScope: (next: FlowScope) => void;
  onHighlightCode: (
    payload: Omit<IdeLogicCodeHighlight, 'nonce'> | null,
    scroll: boolean,
    focusEditor: boolean,
  ) => void;
  replay?: EditorReplay;
  replayActive: boolean;
  onSeek: (index: number | null) => void;
  source?: string;
  language?: string;
  provider?: ProviderSettings;
  children?: ReactNode;
}

function describeReplay(replay: EditorReplay) {
  const { trace, index } = replay;
  const step = trace.steps[index];
  if (!step) return '';
  const previous = trace.steps[index - 1];
  const diff = computeStepDiff(previous, step);
  const changes: string[] = [];
  for (const frame of step.frames) {
    const before = previous?.frames.find((f) => f.id === frame.id);
    for (const name of frame.localOrder) {
      const value = frame.locals[name];
      if (!value) continue;
      if (diff.changedLocals.has(frame.id + '::' + name)) {
        changes.push(
          name +
            '  ' +
            (before?.locals[name]
              ? formatTraceValueForLang(before.locals[name], trace.language) +
                ' → '
              : '') +
            formatTraceValueForLang(value, trace.language),
        );
      } else if (value?.kind === 'ref' && diff.changedHeapIds.has(value.heapId))
        changes.push(name + ' 内容变化');
    }
  }
  return [
    buildStepNarration(step, trace.language),
    ...changes,
    step.stdoutDelta,
  ]
    .filter(Boolean)
    .join(' · ');
}

const VIEW_TABS: ReadonlyArray<{ id: FlowView; label: string }> = [
  { id: '思路', label: '思路' },
  { id: '调用', label: '调用' },
  { id: '数据', label: '数据流' },
  { id: '状态', label: '状态' },
  { id: '细节', label: '细节图' },
];

function formatStepIndex(idx: number): string {
  return String(idx + 1).padStart(2, '0');
}

function summarizeGuardOption(cond: string): string {
  const clean = cond.replace(/\s+/g, ' ').trim();
  return clean.length > 22 ? `${clean.slice(0, 21)}…` : clean;
}

const STEP_ROLE_META: Record<
  FlowStepRole,
  { label: string; showBadge: boolean }
> = {
  guard: { label: '校验', showBadge: true },
  mutation: { label: '变更', showBadge: true },
  loop: { label: '循环', showBadge: true },
  branch: { label: '分支', showBadge: true },
  io: { label: 'I/O', showBadge: true },
  call: { label: '调用', showBadge: true },
  compute: { label: '计算', showBadge: false },
  return: { label: '返回', showBadge: false },
};

const METHOD_ROLE_META: Record<MethodSemanticRole, { label: string }> = {
  ctor: { label: '构造' },
  mutator: { label: '变更' },
  reader: { label: '查询' },
  action: { label: '方法' },
};

function renderInlineMarkdown(
  text: string,
  onJumpLine: (start: number, end: number) => void,
): ReactNode[] {
  const parts: ReactNode[] = [];
  const tokenRe = /(\*\*[^*]+\*\*|`[^`]+`|\bL(\d+)(?:[–-](\d+))?\b)/g;
  let lastIdx = 0;
  let match: RegExpExecArray | null;
  let key = 0;
  while ((match = tokenRe.exec(text)) !== null) {
    if (match.index > lastIdx) {
      parts.push(text.slice(lastIdx, match.index));
    }
    const token = match[0];
    if (token.startsWith('**') && token.endsWith('**')) {
      parts.push(<strong key={key++}>{token.slice(2, -2)}</strong>);
    } else if (token.startsWith('`') && token.endsWith('`')) {
      parts.push(<code key={key++}>{token.slice(1, -1)}</code>);
    } else if (match[2]) {
      const start = Number(match[2]);
      const end = match[3] ? Number(match[3]) : start;
      parts.push(
        <button
          key={key++}
          type="button"
          className="ilf-agent-line-link"
          onClick={() => onJumpLine(start, end)}
          title={`定位到源码 ${token}`}
        >
          {token}
        </button>,
      );
    }
    lastIdx = match.index + token.length;
  }
  if (lastIdx < text.length) parts.push(text.slice(lastIdx));
  return parts;
}

const AgentReplyBody = memo(function AgentReplyBody({
  text,
  onJumpLine,
}: {
  text: string;
  onJumpLine: (start: number, end: number) => void;
}) {
  const lines = useMemo(() => text.split(/\r?\n/), [text]);
  return (
    <div className="ilf-agent-md">
      {lines.map((raw, i) => {
        const line = raw.trim();
        if (!line) return <div key={i} className="ilf-agent-gap" />;
        const heading = line.match(/^#{1,4}\s+(.+)$/);
        if (heading) {
          return (
            <h4 key={i} className="ilf-agent-h">
              {renderInlineMarkdown(heading[1], onJumpLine)}
            </h4>
          );
        }
        const bullet = line.match(/^(?:[-*•]|\d+\.)\s+(.+)$/);
        if (bullet) {
          return (
            <p key={i} className="ilf-agent-li">
              <span className="ilf-agent-dot" aria-hidden="true" />
              <span>{renderInlineMarkdown(bullet[1], onJumpLine)}</span>
            </p>
          );
        }
        return (
          <p key={i} className="ilf-agent-p">
            {renderInlineMarkdown(line, onJumpLine)}
          </p>
        );
      })}
    </div>
  );
});

function isProviderConfigured(provider?: ProviderSettings): boolean {
  if (!provider) return false;
  return Boolean(provider.model?.trim() && provider.baseUrl?.trim());
}

/**
 * Renders an L3 micro-algorithm item tree inside an expanded L2 step card.
 */
const SubAlgorithmTree = memo(function SubAlgorithmTree({
  items,
  onSelectLine,
}: {
  items: readonly StepSubItem[];
  onSelectLine: (item: StepSubItem) => void;
}) {
  if (items.length === 0) return null;
  return (
    <div className="ilf-l3-list">
      {items.map((item, idx) => (
        <div key={`${item.startLine}-${idx}`} className="ilf-l3-node-wrap">
          <button
            type="button"
            className={`ilf-l3-node is-${item.kind}`}
            onClick={(e) => {
              e.stopPropagation();
              onSelectLine(item);
            }}
          >
            <span className="ilf-l3-glyph" aria-hidden="true">
              {item.kind === 'decision'
                ? '◆'
                : item.kind === 'loop'
                  ? '↻'
                  : item.kind === 'exit'
                    ? '↩'
                    : item.kind === 'try'
                      ? '⚡'
                      : '·'}
            </span>
            <span className="ilf-l3-copy">
              <strong>{item.title}</strong>
              {item.detail && (
                <small
                  className={
                    item.detail.includes('\n') ? 'is-source' : undefined
                  }
                >
                  {item.detail}
                </small>
              )}
            </span>
            <code className="ilf-l3-line">{rangeLabel(item)}</code>
          </button>

          {item.branches && item.branches.length > 0 && (
            <div className="ilf-l3-branches">
              {item.branches.map((branch, bIdx) => (
                <div
                  key={`${branch.label}-${bIdx}`}
                  className={`ilf-l3-branch is-${branch.tone}`}
                >
                  <span className="ilf-l3-branch-label">{branch.label}</span>
                  {branch.items.length > 0 && (
                    <SubAlgorithmTree
                      items={branch.items}
                      onSelectLine={onSelectLine}
                    />
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      ))}
    </div>
  );
});

export const FlowOverview = memo(function FlowOverview({
  model,
  scope,
  steps,
  view,
  cursorLine,
  follow,
  onView,
  onScope,
  onHighlightCode,
  replay,
  replayActive,
  onSeek,
  source = '',
  language = '',
  provider,
  children,
}: FlowOverviewProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const expandedIndex = useRef<number | null>(null);
  const [selectedStepIdx, setSelectedStepIdx] = useState<number | null>(null);
  const [hoveredStepIdx, setHoveredStepIdx] = useState<number | null>(null);
  const [expandedSteps, setExpandedSteps] = useState<Set<number>>(
    () => new Set(),
  );
  const [showBranches, setShowBranches] = useState(false);
  const [density, setDensity] = useState<'精简' | '标准' | '展开'>('标准');
  const [simGuard, setSimGuard] = useState<string | null>(null);
  const [selectedVar, setSelectedVar] = useState<string | null>(null);

  // On-demand Agent semantic explainer state (Section VI)
  const [agentOpen, setAgentOpen] = useState(false);
  const [agentMode, setAgentMode] = useState<FlowAgentMode>('intent');
  const [agentLoading, setAgentLoading] = useState(false);
  const [agentError, setAgentError] = useState<string | null>(null);
  const [agentReply, setAgentReply] = useState<string>('');
  const [agentTargetLabel, setAgentTargetLabel] = useState<string>('');
  const agentAbortRef = useRef<AbortController | null>(null);

  // Reset per-scope interactive selections cleanly when changing scope
  useEffect(() => {
    setSelectedStepIdx(null);
    setHoveredStepIdx(null);
    setExpandedSteps(new Set());
    setSimGuard(null);
    agentAbortRef.current?.abort();
    setAgentOpen(false);
    setAgentLoading(false);
    setSelectedVar(null);
    setAgentReply('');
    setAgentError(null);
  }, [scope.id, source]);

  useEffect(() => {
    if (replayActive) setSimGuard(null);
  }, [replayActive]);

  useEffect(() => {
    return () => {
      agentAbortRef.current?.abort();
    };
  }, []);

  // Split trailing terminal return step (e.g. `print("买入成功"); return True`) into the clean End Cap
  const { mainSteps, terminalStep } = useMemo(() => {
    const last = steps.at(-1);
    if (last?.terminal && steps.length > 1) {
      return {
        mainSteps: steps.slice(0, -1),
        terminalStep: last,
      };
    }
    return { mainSteps: steps, terminalStep: null as FlowStep | null };
  }, [steps]);

  // Breadcrumb ancestor chain (File -> Class -> Method)
  const breadcrumbs = useMemo(() => {
    const byId = new Map(model.scopes.map((s) => [s.id, s]));
    const chain: FlowScope[] = [];
    let cur: FlowScope | undefined = scope;
    while (cur) {
      chain.unshift(cur);
      cur = cur.parentId ? byId.get(cur.parentId) : undefined;
    }
    return chain;
  }, [model.scopes, scope]);

  // Direct child definitions for L1 file / class overview
  const childScopes = useMemo(
    () => model.scopes.filter((s) => s.parentId === scope.id),
    [model.scopes, scope.id],
  );

  // Rich class blueprint (attributes, categorized methods, external usage calls)
  const classBlueprint = useMemo(
    () => (scope.kind === 'class' ? buildClassBlueprint(scope, model) : null),
    [scope, model],
  );

  // Non-intrusive syntax/indentation diagnostics (e.g. off-by-1 Python method indent)
  const syntaxWarnings = useMemo(
    () => detectFlowSyntaxWarnings(source, language),
    [source, language],
  );

  // Parameters for function/method blueprint card
  const scopeParams = useMemo(
    () =>
      scope.kind === 'function' ? extractScopeParameters(scope.signature) : [],
    [scope.kind, scope.signature],
  );

  // Top-level step count for quick jump back from class/function to file main flow
  const rootStepCount = useMemo(
    () =>
      scope.kind === 'file' ? steps.length : buildFlowSteps(model.root).length,
    [model.root, scope.kind, steps.length],
  );

  // Precompute step counts & summary signals for child scopes shown in L1 overview
  const childScopeMeta = useMemo(() => {
    const map = new Map<
      string,
      {
        stepCount: number;
        guardCount: number;
        mutationCount: number;
        calledFromMain: boolean;
      }
    >();
    const targets = new Map<string, string[]>();
    for (const { from, to } of model.calls) {
      const ids = targets.get(from.id);
      if (ids) ids.push(to.id);
      else targets.set(from.id, [to.id]);
    }
    // A function named "run" can be unused. Only follow calls from this scope.
    const calleeIdsFromTop = new Set([scope.id]);
    for (const from of calleeIdsFromTop) {
      for (const to of targets.get(from) ?? []) calleeIdsFromTop.add(to);
    }
    for (const child of childScopes) {
      const childSteps = buildFlowSteps(child);
      const nonTerm = childSteps.filter((s) => !s.terminal);
      const guardCount = childSteps.reduce((sum, s) => sum + s.exits.length, 0);
      const mutationCount = childSteps.reduce(
        (sum, s) => sum + s.changes.length,
        0,
      );
      map.set(child.id, {
        stepCount: nonTerm.length || childSteps.length,
        guardCount,
        mutationCount,
        calledFromMain: calleeIdsFromTop.has(child.id),
      });
    }
    return map;
  }, [childScopes, model.calls, scope.id]);

  // Identify the branch by its position, since a single numbered step can guard several exits.
  const guardScenarios = useMemo(
    () =>
      mainSteps.flatMap((step, stepIndex) =>
        step.exits.map((exit, exitIndex) => ({
          id: stepIndex + '-' + exitIndex,
          stepIndex,
          exit,
          label:
            formatStepIndex(stepIndex) +
            ' · ' +
            summarizeGuardOption(exit.condition),
          exitResult: exit.result,
        })),
      ),
    [mainSteps],
  );

  // Data flow & state mutations for current scope
  const dataFlow = useMemo(
    () => buildScopeDataFlow(scope, steps),
    [scope, steps],
  );

  // Direct call graph relations for current scope or entire file
  const callRelations = useMemo(() => {
    if (scope.kind === 'class' && classBlueprint) {
      const methodIds = new Set(classBlueprint.methods.map((m) => m.scope.id));
      const callers = classBlueprint.usageCalls;
      const callees = model.calls.filter(
        (c) =>
          (c.from.id === scope.id || methodIds.has(c.from.id)) &&
          c.to.id !== scope.id &&
          !methodIds.has(c.to.id),
      );
      return { callers, callees };
    }
    const callers = model.calls.filter((c) => c.to.id === scope.id);
    const callees = model.calls.filter((c) => c.from.id === scope.id);
    return { callers, callees };
  }, [classBlueprint, model.calls, scope.id, scope.kind]);

  // Real execution trace mapping (L4 replay linkage)
  const replayMap = useMemo(
    () =>
      replayActive && replay
        ? buildStepReplayMap(
            steps,
            replay.trace.steps,
            replay.index,
            replay.trace.userLineCount,
          )
        : new Map(),
    [replayActive, replay, steps],
  );

  // Live cursor step index
  const cursorStepIdx = useMemo(() => {
    if (!follow || cursorLine === null) return -1;
    return steps.findIndex((s) => includesLine(s, cursorLine));
  }, [cursorLine, follow, steps]);

  // Effective inspected step for bottom structural fact bar & Agent explainer
  const inspectedIdx =
    hoveredStepIdx ??
    selectedStepIdx ??
    (cursorStepIdx >= 0 ? cursorStepIdx : null);
  const inspectedStep =
    inspectedIdx !== null && inspectedIdx >= 0 && inspectedIdx < steps.length
      ? steps[inspectedIdx]
      : null;

  const activeSimGuard = replayActive
    ? null
    : guardScenarios.find((g) => g.id === simGuard);
  const simFailIdx = activeSimGuard?.stepIndex ?? -1;
  const replayText = useMemo(
    () => (replayActive && replay ? describeReplay(replay) : ''),
    [replayActive, replay],
  );
  useEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = 0;
  }, [scope.id, view]);
  useEffect(() => {
    if (follow) setSelectedStepIdx(null);
  }, [follow, cursorStepIdx]);
  const focusIdx = selectedStepIdx ?? cursorStepIdx;
  useEffect(() => {
    const panel = scrollRef.current;
    if (!panel || view !== '思路' || focusIdx < 0) return;
    const card = panel.querySelector('[data-step-index="' + focusIdx + '"]');
    if (!card) return;
    const bounds = panel.getBoundingClientRect();
    const item = card.getBoundingClientRect();
    if (item.top < bounds.top || item.bottom > bounds.bottom) {
      panel.scrollTop +=
        item.top - bounds.top - Math.max(0, (bounds.height - item.height) / 3);
    }
  }, [scope.id, focusIdx, view, density]);

  const highlightStep = useCallback(
    (step: FlowStep, mode: 'selected' | 'hover', scroll: boolean) => {
      onHighlightCode(
        {
          startLine: step.startLine,
          endLine: step.endLine,
          mode,
          label: step.title,
        },
        scroll,
        false,
      );
    },
    [onHighlightCode],
  );

  const handleSelectStep = useCallback(
    (idx: number) => {
      const step = steps[idx];
      if (!step) return;
      if (replayActive && replay) {
        const hit = replayMap.get(idx);
        if (hit) return onSeek(hit.firstTraceIndex);
        onSeek(null);
      }
      setSelectedStepIdx(idx);
      highlightStep(step, 'selected', true);
    },
    [highlightStep, onSeek, replay, replayActive, replayMap, steps],
  );

  function simulateExit(id: string | null) {
    const choice = guardScenarios.find((g) => g.id === id);
    setSimGuard(choice?.id ?? null);
    setSelectedStepIdx(choice?.stepIndex ?? null);
    if (!choice) {
      onHighlightCode(null, false, false);
      return;
    }
    const { line, condition } = choice.exit;
    onHighlightCode(
      { startLine: line, endLine: line, label: condition, mode: 'selected' },
      true,
      false,
    );
  }

  const handleToggleExpandStep = useCallback((idx: number) => {
    expandedIndex.current = idx;
    setExpandedSteps((prev) => {
      const next = new Set(prev);
      if (next.has(idx)) next.delete(idx);
      else next.add(idx);
      return next;
    });
  }, []);

  // Keep the expanded code and its parent in the dock, without scrolling the editor.
  useEffect(() => {
    const idx = expandedIndex.current;
    expandedIndex.current = null;
    const panel = scrollRef.current;
    if (idx === null || !panel) return;
    const group = panel.querySelector(
      `[data-step-index="${idx}"].is-expanded`,
    )?.parentElement;
    if (!group) return;
    const bounds = panel.getBoundingClientRect();
    const item = group.getBoundingClientRect();
    if (item.bottom > bounds.bottom) {
      panel.scrollTop += Math.min(
        item.top - bounds.top,
        item.bottom - bounds.bottom + 8,
      );
    }
  }, [expandedSteps]);

  const handleSelectSubItem = useCallback(
    (item: StepSubItem) => {
      onHighlightCode(
        {
          startLine: item.startLine,
          endLine: item.endLine,
          mode: 'selected',
          label: item.title,
        },
        true,
        false,
      );
    },
    [onHighlightCode],
  );

  const handleKeyDown = useCallback(
    (e: ReactKeyboardEvent<HTMLDivElement>) => {
      if (
        view !== '思路' ||
        steps.length === 0 ||
        (e.target as HTMLElement).closest('button,select,input,textarea,a')
      )
        return;
      if (e.key === 'ArrowDown' || e.key === 'Enter') {
        e.preventDefault();
        const cur =
          selectedStepIdx ?? (cursorStepIdx >= 0 ? cursorStepIdx : -1);
        const next = (cur + 1) % steps.length;
        handleSelectStep(next);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        const cur = selectedStepIdx ?? (cursorStepIdx >= 0 ? cursorStepIdx : 0);
        const next = (cur - 1 + steps.length) % steps.length;
        handleSelectStep(next);
      } else if (e.key === ' ' && focusIdx >= 0) {
        const step = steps[focusIdx];
        if (step && canExpandFlowStep(step)) {
          e.preventDefault();
          handleToggleExpandStep(focusIdx);
        }
      } else if (e.key === 'Escape') {
        if (selectedStepIdx !== null) {
          setSelectedStepIdx(null);
          onHighlightCode(null, false, false);
        } else if (scope.kind !== 'file') {
          onScope(model.root);
        }
      }
    },
    [
      cursorStepIdx,
      focusIdx,
      handleSelectStep,
      handleToggleExpandStep,
      model.root,
      onHighlightCode,
      onScope,
      scope.kind,
      selectedStepIdx,
      steps,
      view,
    ],
  );

  const runAgentExplain = useCallback(
    async (mode: FlowAgentMode) => {
      setAgentOpen(true);
      setAgentMode(mode);
      if (!isProviderConfigured(provider)) {
        setAgentError(
          '尚未配置 AI 模型。请先在设置中填写 API 地址与模型名称，基础编程思路图可完全离线使用。',
        );
        setAgentReply('');
        return;
      }
      agentAbortRef.current?.abort();
      const ctrl = new AbortController();
      agentAbortRef.current = ctrl;
      const targetStep =
        selectedStepIdx !== null
          ? (steps[selectedStepIdx] ?? null)
          : inspectedStep;
      setAgentTargetLabel(
        targetStep
          ? `${formatStepIndex(Math.max(0, steps.indexOf(targetStep)))} ${targetStep.title}`
          : scope.name,
      );
      setAgentLoading(true);
      setAgentError(null);
      try {
        const text = await explainFlowStepWithAgent({
          provider: provider!,
          fileName: model.root.name,
          language,
          scope,
          step: targetStep,
          steps,
          source,
          mode,
          signal: ctrl.signal,
        });
        if (!ctrl.signal.aborted) {
          setAgentReply(text);
        }
      } catch (err) {
        if (!ctrl.signal.aborted) {
          setAgentError(
            err instanceof Error ? err.message : 'Agent 讲解请求失败',
          );
        }
      } finally {
        if (!ctrl.signal.aborted) {
          setAgentLoading(false);
        }
      }
    },
    [
      inspectedStep,
      language,
      model.root.name,
      provider,
      scope,
      selectedStepIdx,
      source,
      steps,
    ],
  );

  // Structural fact line shown in the calm footer (100% static/local fact)
  const footerFactText = useMemo(() => {
    if (simFailIdx >= 0 && inspectedIdx !== null && inspectedIdx > simFailIdx) {
      return `在当前模拟路径下，第 ${inspectedIdx + 1} 步会被跳过（已在第 ${simFailIdx + 1} 步提前返回）。`;
    }
    if (inspectedStep && inspectedIdx !== null) {
      return buildLocalStepInsight(inspectedStep, inspectedIdx + 1);
    }
    if (scope.kind === 'file') {
      return `文件总览 · ${steps.length} 个顶层步骤，${model.scopes.length - 1} 个类/函数定义，${model.calls.length} 条直接调用。`;
    }
    if (scope.kind === 'class' && classBlueprint) {
      const parts = [
        `class ${scope.name}`,
        `${classBlueprint.methods.length} 个成员方法`,
      ];
      if (classBlueprint.attributes.length > 0) {
        parts.push(`${classBlueprint.attributes.length} 个状态属性`);
      }
      if (classBlueprint.usageCalls.length > 0) {
        parts.push(`${classBlueprint.usageCalls.length} 处外部调用`);
      }
      return `${parts.join(' · ')}（点击方法钻入步骤，悬停可联动高亮源码）。`;
    }
    return `${scope.signature} · 共 ${mainSteps.length} 个核心步骤（单击定位代码，双击展开局部算法）。`;
  }, [
    classBlueprint,
    inspectedIdx,
    inspectedStep,
    mainSteps.length,
    model.calls.length,
    model.scopes.length,
    scope.kind,
    scope.name,
    scope.signature,
    simFailIdx,
    steps.length,
  ]);

  const totalStateItems =
    scope.kind === 'class' && classBlueprint
      ? classBlueprint.attributes.length
      : dataFlow.mutatedTargets.length +
        steps.reduce((sum, s) => sum + s.exits.length, 0);

  const dataTabCount =
    scope.kind === 'class' && classBlueprint
      ? classBlueprint.attributes.length
      : dataFlow.variables.length;

  return (
    <div className="ilf-ov-root">
      {/* Row 1: Breadcrumb trail + Quick Scope Jump */}
      <nav className="ilf-ov-nav" aria-label="代码层级导航">
        <div className="ilf-ov-crumbs">
          {breadcrumbs.map((crumb, idx) => {
            const isLast = idx === breadcrumbs.length - 1;
            const label =
              crumb.kind === 'file'
                ? crumb.name
                : crumb.kind === 'class'
                  ? crumb.name
                  : `${crumb.name}()`;
            return (
              <span key={crumb.id} className="ilf-ov-crumb-pair">
                {idx > 0 && (
                  <span className="ilf-ov-crumb-sep" aria-hidden="true">
                    ›
                  </span>
                )}
                <button
                  type="button"
                  className={`ilf-ov-crumb${isLast ? ' is-current' : ''}`}
                  aria-current={isLast ? 'location' : undefined}
                  onClick={() => onScope(crumb)}
                  title={
                    crumb.kind === 'file'
                      ? '返回文件总览'
                      : `聚焦 ${crumb.signature}（${rangeLabel(crumb)}）`
                  }
                >
                  {label}
                </button>
              </span>
            );
          })}
        </div>

        {model.scopes.length > 1 && (
          <select
            className="ilf-ov-scope-select"
            aria-label="切换函数或作用域"
            value={scope.id}
            onChange={(e) => {
              const target = model.scopes.find((s) => s.id === e.target.value);
              if (target) onScope(target);
            }}
          >
            {model.scopes.map((s) => (
              <option key={s.id} value={s.id}>
                {s.kind === 'file'
                  ? `文件总览 (${s.name})`
                  : s.parentId && s.parentId !== 'file'
                    ? `  ↳ ${s.name}()`
                    : s.kind === 'class'
                      ? `class ${s.name}`
                      : `${s.name}()`}
              </option>
            ))}
          </select>
        )}
      </nav>

      {/* Row 2: Thinking Dimensions Tab Strip */}
      <div className="ilf-ov-tabs" role="tablist" aria-label="编程思维视角">
        {VIEW_TABS.map((tab) => {
          const count =
            tab.id === '调用'
              ? scope.kind === 'file'
                ? model.calls.length
                : callRelations.callers.length + callRelations.callees.length
              : tab.id === '数据'
                ? dataTabCount
                : tab.id === '状态'
                  ? totalStateItems
                  : 0;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={view === tab.id}
              className={`ilf-ov-tab${view === tab.id ? ' is-active' : ''}`}
              onClick={() => onView(tab.id)}
            >
              <span>{tab.label}</span>
              {count > 0 && <em className="ilf-ov-tab-count">{count}</em>}
            </button>
          );
        })}
      </div>

      {/* Optional L4 Real Execution Replay Linkage Strip */}
      {replay && view !== '细节' && (
        <div
          className="ilf-ov-replay-bar"
          role="region"
          aria-label="实际执行路径联动"
        >
          <span className="ilf-ov-replay-badge">
            <i aria-hidden="true" />
            <span>
              实测 {replay.index + 1}/{replay.trace.steps.length}
              {replay.trace.truncated ? ' · 已截断' : ''}
            </span>
          </span>
          <input
            className="ilf-ov-scrub"
            type="range"
            aria-label="执行路径"
            min={0}
            max={replay.trace.steps.length - 1}
            value={replay.index}
            onChange={(e) => onSeek(Number(e.target.value))}
          />
          <div className="ilf-ov-replay-controls">
            <button
              type="button"
              disabled={replay.index <= 0}
              onClick={() => onSeek(Math.max(0, replay.index - 1))}
              title="回到上一个实测执行步"
            >
              ◀
            </button>
            <button
              type="button"
              disabled={replay.index >= replay.trace.steps.length - 1}
              onClick={() =>
                onSeek(
                  Math.min(replay.trace.steps.length - 1, replay.index + 1),
                )
              }
              title="前进到下一个实测执行步"
            >
              ▶
            </button>
            <button
              type="button"
              className={replayActive ? 'is-on' : ''}
              onClick={() => onSeek(replayActive ? null : replay.index)}
              title={
                replayActive ? '退出执行路径联动' : '在思路图上联动显示实测路径'
              }
            >
              {replayActive ? '退出回放' : '联动轨迹'}
            </button>
          </div>
        </div>
      )}

      {replayText && (
        <div className="ilf-ov-trace-info" title={replayText}>
          {replayText}
        </div>
      )}

      {/* Main Content Area */}
      {view === '细节' ? (
        <div className="ilf-ov-detail-slot">{children}</div>
      ) : (
        <div
          ref={scrollRef}
          className="ilf-ov-scroll"
          tabIndex={0}
          onKeyDown={handleKeyDown}
        >
          {/* ── VIEW 1: 思路 (L1 Overview / L2 Function Steps / L3 Local Algorithm) ── */}
          {view === '思路' && (
            <div className="ilf-ov-canvas">
              <header className={`ilf-blueprint-card is-kind-${scope.kind}`}>
                <div className="ilf-blueprint-top">
                  <div className="ilf-blueprint-title-wrap">
                    <div className="ilf-blueprint-kicker-row">
                      <span className={`ilf-kind-pill is-${scope.kind}`}>
                        {scope.kind === 'file'
                          ? 'FILE'
                          : scope.kind === 'class'
                            ? 'CLASS'
                            : scope.parentId && scope.parentId !== 'file'
                              ? 'METHOD'
                              : 'FUNC'}
                      </span>
                      <button
                        type="button"
                        className="ilf-range-chip"
                        title={`高亮并定位 ${scope.name} (${rangeLabel(scope)})`}
                        onClick={() =>
                          onHighlightCode(
                            {
                              startLine: scope.startLine,
                              endLine: scope.endLine,
                              mode: 'selected',
                              label: scope.name,
                            },
                            true,
                            false,
                          )
                        }
                      >
                        {rangeLabel(scope)}
                      </button>
                    </div>
                    <h2 title={scope.description || scope.name}>
                      {scope.kind === 'file'
                        ? '程序总览'
                        : scope.description.split(/[，。,\n]/, 1)[0] ||
                          scope.name}
                    </h2>
                  </div>

                  {!replayActive && guardScenarios.length > 0 && (
                    <select
                      className="ilf-ov-scenario"
                      aria-label="模拟提前退出路径"
                      value={activeSimGuard?.id ?? ''}
                      onChange={(e) => simulateExit(e.target.value)}
                    >
                      <option value="">主路径</option>
                      {guardScenarios.map((g) => (
                        <option key={g.id} value={g.id}>
                          提前退出 · {g.label}
                        </option>
                      ))}
                    </select>
                  )}
                </div>

                <div className="ilf-blueprint-sig">
                  <code>
                    {scope.kind === 'file' ? scope.name : scope.signature}
                  </code>
                </div>

                <div className="ilf-blueprint-metrics">
                  {scope.kind === 'class' && classBlueprint ? (
                    <>
                      <span className="ilf-metric-item">
                        <em>方法</em>
                        <b>{classBlueprint.methods.length}</b>
                      </span>
                      <span className="ilf-metric-item">
                        <em>状态属性</em>
                        <b>{classBlueprint.attributes.length}</b>
                      </span>
                      <span className="ilf-metric-item">
                        <em>外部调用</em>
                        <b>{classBlueprint.usageCalls.length}</b>
                      </span>
                      {rootStepCount > 0 && (
                        <button
                          type="button"
                          className="ilf-metric-jump"
                          onClick={() => onScope(model.root)}
                          title="返回文件顶层，查看实例化与主流程步骤"
                        >
                          顶层流程 ({rootStepCount}) →
                        </button>
                      )}
                    </>
                  ) : scope.kind === 'file' ? (
                    <>
                      <span className="ilf-metric-item">
                        <em>顶层步骤</em>
                        <b>{mainSteps.length}</b>
                      </span>
                      <span className="ilf-metric-item">
                        <em>类与函数</em>
                        <b>{model.scopes.length - 1}</b>
                      </span>
                      <span className="ilf-metric-item">
                        <em>调用关系</em>
                        <b>{model.calls.length}</b>
                      </span>
                    </>
                  ) : (
                    <>
                      <span className="ilf-metric-item">
                        <em>核心步骤</em>
                        <b>{mainSteps.length}</b>
                      </span>
                      {guardScenarios.length > 0 && (
                        <span className="ilf-metric-item is-warn">
                          <em>校验守卫</em>
                          <b>{guardScenarios.length}</b>
                        </span>
                      )}
                      {dataFlow.mutatedTargets.length > 0 && (
                        <span className="ilf-metric-item is-ok">
                          <em>状态写入</em>
                          <b>{dataFlow.mutatedTargets.length}</b>
                        </span>
                      )}
                      {scopeParams.length > 0 && (
                        <span className="ilf-metric-item">
                          <em>参数</em>
                          <b>{scopeParams.length}</b>
                        </span>
                      )}
                      {scope.parentId && (
                        <button
                          type="button"
                          className="ilf-metric-jump"
                          onClick={() => {
                            const parent = model.scopes.find(
                              (s) => s.id === scope.parentId,
                            );
                            if (parent) onScope(parent);
                          }}
                        >
                          返回上级 ↑
                        </button>
                      )}
                    </>
                  )}
                </div>

                {syntaxWarnings.length > 0 && (
                  <div className="ilf-syntax-warn-list" role="note">
                    {syntaxWarnings.slice(0, 2).map((warn) => (
                      <button
                        key={warn.line}
                        type="button"
                        className="ilf-syntax-warn"
                        onClick={() =>
                          onHighlightCode(
                            {
                              startLine: warn.line,
                              endLine: warn.line,
                              mode: 'selected',
                              label: `缩进提示 L${warn.line}`,
                            },
                            true,
                            true,
                          )
                        }
                      >
                        <span
                          className="ilf-syntax-warn-dot"
                          aria-hidden="true"
                        />
                        <span className="ilf-syntax-warn-msg">
                          {warn.message}
                        </span>
                        <span className="ilf-syntax-warn-go">
                          定位 L{warn.line} →
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </header>

              {/* Numbered Vertical Thinking Track */}
              {mainSteps.length > 0 && (
                <div
                  className="ilf-ov-track"
                  data-density={density}
                  role="list"
                  aria-label="核心逻辑步骤"
                >
                  {mainSteps.map((step, idx) => {
                    const isSelected = selectedStepIdx === idx;
                    const isCursor = cursorStepIdx === idx;
                    const expandable = canExpandFlowStep(step);
                    const isStop = simFailIdx === idx;
                    const isSkip = simFailIdx >= 0 && idx > simFailIdx;
                    const isExpanded =
                      expandable &&
                      !isSkip &&
                      (density === '展开') !== expandedSteps.has(idx);
                    const replayHit = replayMap.get(idx);
                    const replayDim = replayActive && !replayHit;
                    const subItems = isExpanded ? buildStepSubItems(step) : [];
                    const role = classifyFlowStepRole(step);
                    const roleMeta = STEP_ROLE_META[role];

                    return (
                      <div
                        key={`${step.startLine}-${step.endLine}-${idx}`}
                        className={[
                          'ilf-ov-step-group',
                          idx === 0 ? 'is-first' : '',
                          isSkip ? 'is-after-stop' : '',
                        ]
                          .filter(Boolean)
                          .join(' ')}
                        role="listitem"
                      >
                        <div
                          data-step-index={idx}
                          data-role={role}
                          className={[
                            'ilf-ov-step',
                            `is-role-${role}`,
                            isSelected ? 'is-selected' : '',
                            isCursor ? 'is-cursor' : '',
                            isStop ? 'is-stop' : '',
                            isSkip || replayDim ? 'is-skip' : '',
                            replayHit?.isCurrent ? 'is-replay-current' : '',
                            isExpanded ? 'is-expanded' : '',
                          ]
                            .filter(Boolean)
                            .join(' ')}
                          onClick={() => handleSelectStep(idx)}
                          onDoubleClick={(e) => {
                            if (
                              expandable &&
                              !isSkip &&
                              !(e.target as Element).closest('button')
                            )
                              handleToggleExpandStep(idx);
                          }}
                          onMouseEnter={() => {
                            setHoveredStepIdx(idx);
                            if (!replayActive && selectedStepIdx === null) {
                              highlightStep(step, 'hover', false);
                            }
                          }}
                          onMouseLeave={() => {
                            setHoveredStepIdx(null);
                            if (!replayActive && selectedStepIdx === null) {
                              onHighlightCode(null, false, false);
                            }
                          }}
                        >
                          <span className={`ilf-ov-no is-role-${role}`}>
                            {formatStepIndex(idx)}
                          </span>

                          <div className="ilf-ov-step-main">
                            <div className="ilf-ov-step-title-row">
                              <strong className="ilf-ov-step-title">
                                {step.title}
                              </strong>
                              {roleMeta.showBadge && !isStop && (
                                <span
                                  className={`ilf-role-tag is-role-${role}`}
                                >
                                  {roleMeta.label}
                                </span>
                              )}
                              {replayHit && (
                                <span
                                  className="ilf-ov-hit-tag"
                                  title={`实际执行命中 ${replayHit.hitCount} 次`}
                                >
                                  ×{replayHit.hitCount}
                                </span>
                              )}
                            </div>
                            {step.summary && (
                              <small className="ilf-ov-step-sub">
                                {step.summary}
                              </small>
                            )}
                          </div>

                          <div className="ilf-ov-step-right">
                            <code className="ilf-ov-line-ref">
                              {rangeLabel(step)}
                            </code>
                            {isStop && step.exits[0] && (
                              <span className="ilf-ov-stop-tag">提前返回</span>
                            )}
                            {isSkip && (
                              <span className="ilf-ov-skip-tag">跳过</span>
                            )}
                            {expandable && !isSkip && (
                              <button
                                type="button"
                                className={`ilf-ov-expand-btn${isExpanded ? ' is-open' : ''}`}
                                aria-expanded={isExpanded}
                                aria-label={
                                  isExpanded ? '收起局部算法' : '展开局部算法'
                                }
                                title={
                                  isExpanded
                                    ? '收起局部算法'
                                    : '展开局部算法（或双击步骤卡片）'
                                }
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleToggleExpandStep(idx);
                                }}
                              >
                                {isExpanded ? '▾' : '▸'}
                              </button>
                            )}
                          </div>
                        </div>

                        {/* Optional folded-by-default exception side strip */}
                        {showBranches &&
                          step.exits.length > 0 &&
                          !isExpanded && (
                            <div className="ilf-ov-guard-list">
                              {step.exits.map((ex, eIdx) => (
                                <button
                                  key={`${ex.line}-${eIdx}`}
                                  type="button"
                                  disabled={replayActive}
                                  className={`ilf-ov-guard-chip${activeSimGuard?.exit === ex ? ' is-active' : ''}`}
                                  onClick={() => {
                                    simulateExit(
                                      activeSimGuard?.exit === ex
                                        ? null
                                        : idx + '-' + eIdx,
                                    );
                                  }}
                                  title="模拟这条提前退出路径"
                                >
                                  <span className="ilf-ov-guard-cond">
                                    若 {ex.condition}
                                  </span>
                                  <span className="ilf-ov-guard-arrow">→</span>
                                  <span className="ilf-ov-guard-res">
                                    {ex.result}
                                  </span>
                                </button>
                              ))}
                            </div>
                          )}

                        {/* L3 Inline Local Algorithm Expansion */}
                        {isExpanded && subItems.length > 0 && (
                          <div className="ilf-ov-l3-drawer">
                            <div className="ilf-ov-l3-header">
                              <span>局部算法拆解</span>
                              <span>{subItems.length} 项</span>
                            </div>
                            <SubAlgorithmTree
                              items={subItems}
                              onSelectLine={handleSelectSubItem}
                            />
                          </div>
                        )}

                        {/* Simulated Early-Exit Termination Cap (inserted right below failing step!) */}
                        {isStop && activeSimGuard && (
                          <div className="ilf-ov-end is-bad" role="status">
                            <i aria-hidden="true" />
                            <span>
                              提前结束 · 第 {idx + 1} 步（
                              {activeSimGuard.exitResult}）
                            </span>
                          </div>
                        )}
                      </div>
                    );
                  })}

                  {/* Normal Path End Cap */}
                  {simFailIdx < 0 && terminalStep && (
                    <button
                      type="button"
                      data-step-index={steps.length - 1}
                      className={`ilf-ov-end${focusIdx === steps.length - 1 ? ' is-selected' : ''}${replayActive && !replayMap.has(steps.length - 1) ? ' is-skip' : ''}`}
                      onClick={() => handleSelectStep(steps.length - 1)}
                      onMouseEnter={() => setHoveredStepIdx(steps.length - 1)}
                      onMouseLeave={() => setHoveredStepIdx(null)}
                    >
                      <i aria-hidden="true" />
                      <span>{terminalStep.title}</span>
                      {terminalStep.summary && (
                        <small>{terminalStep.summary}</small>
                      )}
                      <code>{rangeLabel(terminalStep)}</code>
                    </button>
                  )}
                </div>
              )}

              {/* Class Instance State Attributes Strip (when focusing a class) */}
              {scope.kind === 'class' &&
                classBlueprint &&
                classBlueprint.attributes.length > 0 && (
                  <section className="ilf-ov-defs-section">
                    <div className="ilf-ov-section-head">
                      <span>实例状态字段</span>
                      <small>
                        {classBlueprint.attributes.length} 项 · 点击定位定义
                      </small>
                    </div>
                    <div className="ilf-class-attrs">
                      {classBlueprint.attributes.map((attr) => (
                        <button
                          key={attr.name}
                          type="button"
                          className="ilf-class-attr-row"
                          onClick={() =>
                            onHighlightCode(
                              {
                                startLine: attr.firstLine,
                                endLine: attr.firstLine,
                                mode: 'selected',
                                label: attr.name,
                              },
                              true,
                              false,
                            )
                          }
                          onMouseEnter={() =>
                            onHighlightCode(
                              {
                                startLine: attr.firstLine,
                                endLine: attr.firstLine,
                                mode: 'hover',
                                label: attr.name,
                              },
                              false,
                              false,
                            )
                          }
                          onMouseLeave={() =>
                            onHighlightCode(null, false, false)
                          }
                        >
                          <div className="ilf-class-attr-head">
                            <code className="ilf-class-attr-name">
                              {attr.name}
                            </code>
                            <code className="ilf-ov-line-ref">
                              L{attr.firstLine}
                            </code>
                          </div>
                          <div className="ilf-class-attr-flow">
                            {attr.initializedIn.length > 0 && (
                              <span className="ilf-attr-tag is-init">
                                初始化 {attr.initializedIn.join(', ')}
                              </span>
                            )}
                            {attr.mutatedIn.length > 0 && (
                              <span className="ilf-attr-tag is-mut">
                                变更 {attr.mutatedIn.join(', ')}
                              </span>
                            )}
                            {attr.readIn.length > 0 && (
                              <span className="ilf-attr-tag is-read">
                                读取 {attr.readIn.join(', ')}
                              </span>
                            )}
                          </div>
                        </button>
                      ))}
                    </div>
                  </section>
                )}

              {/* L1 Child Definitions (Functions & Classes) inside File / Class Overview */}
              {childScopes.length > 0 && (
                <section className="ilf-ov-defs-section">
                  <div className="ilf-ov-section-head">
                    <span>
                      {scope.kind === 'file'
                        ? '主要类与函数定义'
                        : scope.kind === 'class'
                          ? '类成员方法'
                          : '嵌套定义'}
                    </span>
                    <small>{childScopes.length} 项 · 点击钻入实现</small>
                  </div>
                  <div className="ilf-ov-summary-branch">
                    {scope.kind === 'class' && classBlueprint
                      ? classBlueprint.methods.map((mb) => {
                          const child = mb.scope;
                          const childHasCursor = includesLine(
                            child,
                            cursorLine,
                          );
                          const roleLabel = METHOD_ROLE_META[mb.role].label;
                          const paramPreview = mb.params.length
                            ? `(${mb.params.join(', ')})`
                            : '()';
                          return (
                            <button
                              key={child.id}
                              type="button"
                              className={`ilf-ov-action-card is-method is-mrole-${mb.role}${childHasCursor ? ' is-cursor' : ''}`}
                              onClick={() => onScope(child)}
                              onMouseEnter={() =>
                                onHighlightCode(
                                  {
                                    startLine: child.startLine,
                                    endLine: child.endLine,
                                    mode: 'hover',
                                    label: child.name,
                                  },
                                  false,
                                  false,
                                )
                              }
                              onMouseLeave={() =>
                                onHighlightCode(null, false, false)
                              }
                            >
                              <span
                                className={`ilf-method-role is-mrole-${mb.role}`}
                              >
                                {roleLabel}
                              </span>
                              <div className="ilf-ov-action-copy">
                                <div className="ilf-ov-action-title-row">
                                  <strong>
                                    {child.name}
                                    <span className="ilf-action-params">
                                      {paramPreview}
                                    </span>
                                  </strong>
                                  {mb.calledFromMain && (
                                    <span className="ilf-ov-mini-tag">
                                      主流程
                                    </span>
                                  )}
                                  {mb.guardCount > 0 && (
                                    <span className="ilf-ov-mini-tag is-warn">
                                      {mb.guardCount} 校验
                                    </span>
                                  )}
                                </div>
                                <small>
                                  {child.description ||
                                    (mb.mutations.length > 0
                                      ? mb.mutations.join(' · ')
                                      : `${child.signature}`)}
                                </small>
                                {mb.mutations.length > 0 &&
                                  child.description && (
                                    <div className="ilf-method-muts">
                                      {mb.mutations.map((m) => (
                                        <code key={m}>{m}</code>
                                      ))}
                                    </div>
                                  )}
                              </div>
                              <div className="ilf-ov-action-right">
                                <code className="ilf-ov-line-ref">
                                  {rangeLabel(child)}
                                </code>
                                <span className="ilf-ov-action-cta">
                                  {mb.stepCount > 0
                                    ? `${mb.stepCount} 步 →`
                                    : '进入 →'}
                                </span>
                              </div>
                            </button>
                          );
                        })
                      : childScopes.map((child) => {
                          const meta = childScopeMeta.get(child.id);
                          const childHasCursor = includesLine(
                            child,
                            cursorLine,
                          );
                          const childParams =
                            child.kind === 'function'
                              ? extractScopeParameters(child.signature)
                              : [];
                          const childMethodsCount =
                            child.kind === 'class'
                              ? model.scopes.filter(
                                  (s) => s.parentId === child.id,
                                ).length
                              : 0;
                          return (
                            <button
                              key={child.id}
                              type="button"
                              className={`ilf-ov-action-card is-scope-${child.kind}${childHasCursor ? ' is-cursor' : ''}`}
                              onClick={() => onScope(child)}
                              onMouseEnter={() =>
                                onHighlightCode(
                                  {
                                    startLine: child.startLine,
                                    endLine: child.startLine,
                                    mode: 'hover',
                                    label: child.name,
                                  },
                                  false,
                                  false,
                                )
                              }
                              onMouseLeave={() =>
                                onHighlightCode(null, false, false)
                              }
                            >
                              <span
                                className={`ilf-method-role is-scope-${child.kind}`}
                              >
                                {child.kind === 'class' ? '类' : '函数'}
                              </span>
                              <div className="ilf-ov-action-copy">
                                <div className="ilf-ov-action-title-row">
                                  <strong>
                                    {child.kind === 'class'
                                      ? child.name
                                      : child.name}
                                    {child.kind === 'function' && (
                                      <span className="ilf-action-params">
                                        ({childParams.slice(0, 3).join(', ')}
                                        {childParams.length > 3 ? ', …' : ''})
                                      </span>
                                    )}
                                  </strong>
                                  {meta?.calledFromMain && (
                                    <span className="ilf-ov-mini-tag">
                                      主流程
                                    </span>
                                  )}
                                  {(meta?.guardCount ?? 0) > 0 && (
                                    <span className="ilf-ov-mini-tag is-warn">
                                      {meta!.guardCount} 校验
                                    </span>
                                  )}
                                </div>
                                <small>
                                  {child.description || child.signature}
                                </small>
                              </div>
                              <div className="ilf-ov-action-right">
                                <code className="ilf-ov-line-ref">
                                  {rangeLabel(child)}
                                </code>
                                <span className="ilf-ov-action-cta">
                                  {child.kind === 'class'
                                    ? `${childMethodsCount} 方法 →`
                                    : meta && meta.stepCount > 0
                                      ? `${meta.stepCount} 步 →`
                                      : '进入 →'}
                                </span>
                              </div>
                            </button>
                          );
                        })}
                  </div>
                </section>
              )}

              {/* Class External Instantiation & Method Call Sites */}
              {scope.kind === 'class' &&
                classBlueprint &&
                classBlueprint.usageCalls.length > 0 && (
                  <section className="ilf-ov-defs-section">
                    <div className="ilf-ov-section-head">
                      <span>文件内实例化与调用点</span>
                      <small>
                        {classBlueprint.usageCalls.length} 处 · 点击高亮调用行
                      </small>
                    </div>
                    <div className="ilf-usage-pills">
                      {classBlueprint.usageCalls
                        .slice(0, 12)
                        .map((call, idx) => (
                          <button
                            key={`${call.to.id}-${call.startLine}-${idx}`}
                            type="button"
                            className="ilf-usage-pill"
                            onClick={() =>
                              onHighlightCode(
                                {
                                  startLine: call.startLine,
                                  endLine: call.endLine,
                                  mode: 'selected',
                                  label: `${call.to.name}()`,
                                },
                                true,
                                false,
                              )
                            }
                            onMouseEnter={() =>
                              onHighlightCode(
                                {
                                  startLine: call.startLine,
                                  endLine: call.endLine,
                                  mode: 'hover',
                                  label: `${call.to.name}()`,
                                },
                                false,
                                false,
                              )
                            }
                            onMouseLeave={() =>
                              onHighlightCode(null, false, false)
                            }
                          >
                            <span className="ilf-usage-target">
                              {call.to.kind === 'class'
                                ? `new ${call.to.name}()`
                                : `.${call.to.name}()`}
                            </span>
                            <code className="ilf-usage-line">
                              {rangeLabel(call)}
                            </code>
                          </button>
                        ))}
                    </div>
                  </section>
                )}

              {mainSteps.length === 0 && childScopes.length === 0 && (
                <div className="ilf-ov-empty-inline">
                  当前作用域没有独立步骤。可切换到「细节图」或返回文件总览。
                </div>
              )}
            </div>
          )}

          {/* ── VIEW 2: 调用 (Function Call Graph) ── */}
          {view === '调用' && (
            <div className="ilf-ov-canvas">
              <header className="ilf-ov-bar">
                <div className="ilf-ov-heading">
                  <h2>
                    {scope.kind === 'file'
                      ? '模块调用关系'
                      : `${scope.name}() 调用链`}
                  </h2>
                  <span className="ilf-ov-sig">
                    <span>仅展示源码中可静态解析的直接词法调用</span>
                  </span>
                </div>
              </header>

              {scope.kind !== 'file' ? (
                <div className="ilf-call-focus">
                  <div className="ilf-call-band">
                    <span className="ilf-call-band-label">
                      调用方（Callers · {callRelations.callers.length}）
                    </span>
                    {callRelations.callers.length === 0 ? (
                      <div className="ilf-call-empty">
                        本文件内未检测到直接调用者（可能为入口函数或外部调用）
                      </div>
                    ) : (
                      <div className="ilf-call-chips">
                        {callRelations.callers.map((c, idx) => (
                          <button
                            key={`${c.from.id}-${c.startLine}-${idx}`}
                            type="button"
                            className="ilf-call-card"
                            onClick={() => onScope(c.from)}
                            onMouseEnter={() =>
                              onHighlightCode(
                                {
                                  startLine: c.startLine,
                                  endLine: c.endLine,
                                  mode: 'hover',
                                  label: `${c.from.name} → ${scope.name}`,
                                },
                                true,
                                false,
                              )
                            }
                          >
                            <strong>
                              {c.from.kind === 'file'
                                ? c.from.name
                                : `${c.from.name}()`}
                            </strong>
                            <code>{rangeLabel(c)}</code>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="ilf-call-arrow" aria-hidden="true">
                    <svg width="14" height="18" viewBox="0 0 14 18" fill="none">
                      <path
                        d="M7 1V15M3.5 11.8L7 15.5L10.5 11.8"
                        stroke="currentColor"
                        strokeWidth="1.35"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </svg>
                  </div>

                  <div className="ilf-call-center">
                    <span className={`ilf-kind-pill is-${scope.kind}`}>
                      {scope.kind === 'class' ? 'CLASS' : 'FUNC'}
                    </span>
                    <strong>{scope.signature}</strong>
                    <code>{rangeLabel(scope)}</code>
                  </div>

                  <div className="ilf-call-arrow" aria-hidden="true">
                    <svg width="14" height="18" viewBox="0 0 14 18" fill="none">
                      <path
                        d="M7 1V15M3.5 11.8L7 15.5L10.5 11.8"
                        stroke="currentColor"
                        strokeWidth="1.35"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </svg>
                  </div>

                  <div className="ilf-call-band">
                    <span className="ilf-call-band-label">
                      被调用函数（Callees · {callRelations.callees.length}）
                    </span>
                    {callRelations.callees.length === 0 ? (
                      <div className="ilf-call-empty">
                        该函数未直接调用本文件内的其他自定义函数（叶子操作）
                      </div>
                    ) : (
                      <div className="ilf-call-chips">
                        {callRelations.callees.map((c, idx) => (
                          <button
                            key={`${c.to.id}-${c.startLine}-${idx}`}
                            type="button"
                            className="ilf-call-card is-callee"
                            onClick={() => onScope(c.to)}
                            onMouseEnter={() =>
                              onHighlightCode(
                                {
                                  startLine: c.startLine,
                                  endLine: c.endLine,
                                  mode: 'hover',
                                  label: `调用 ${c.to.name}()`,
                                },
                                true,
                                false,
                              )
                            }
                          >
                            <strong>{c.to.name}()</strong>
                            <small>
                              {c.to.description || rangeLabel(c.to)}
                            </small>
                            <code>{rangeLabel(c)}</code>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              ) : (
                <div className="ilf-call-map">
                  {model.calls.length === 0 ? (
                    <div className="ilf-call-empty">
                      当前文件未检测到自定义函数间的直接调用关系。
                    </div>
                  ) : (
                    model.scopes
                      .filter((s) =>
                        model.calls.some((c) => c.from.id === s.id),
                      )
                      .map((caller) => {
                        const outs = model.calls.filter(
                          (c) => c.from.id === caller.id,
                        );
                        return (
                          <div key={caller.id} className="ilf-call-row">
                            <button
                              type="button"
                              className="ilf-call-row-head"
                              onClick={() => onScope(caller)}
                            >
                              <strong>
                                {caller.kind === 'file'
                                  ? `${caller.name}（顶层）`
                                  : `${caller.name}()`}
                              </strong>
                              <span>调用 {outs.length} 处</span>
                            </button>
                            <div className="ilf-call-row-targets">
                              {outs.map((edge, idx) => (
                                <button
                                  key={`${edge.to.id}-${edge.startLine}-${idx}`}
                                  type="button"
                                  className="ilf-call-target-pill"
                                  onClick={() => onScope(edge.to)}
                                  onMouseEnter={() =>
                                    onHighlightCode(
                                      {
                                        startLine: edge.startLine,
                                        endLine: edge.endLine,
                                        mode: 'hover',
                                        label: `调用 ${edge.to.name}()`,
                                      },
                                      true,
                                      false,
                                    )
                                  }
                                >
                                  <span>→ {edge.to.name}()</span>
                                  <code>{rangeLabel(edge)}</code>
                                </button>
                              ))}
                            </div>
                          </div>
                        );
                      })
                  )}
                </div>
              )}
            </div>
          )}

          {/* ── VIEW 3: 数据流 (Variable & Step Data Lineage) ── */}
          {view === '数据' && (
            <div className="ilf-ov-canvas">
              <header className="ilf-ov-bar">
                <div className="ilf-ov-heading">
                  <h2>数据流向</h2>
                  <span className="ilf-ov-sig">
                    <span>
                      点击任意变量，追踪其在各步骤间的输入、派生与写入
                    </span>
                  </span>
                </div>
                {selectedVar && (
                  <button
                    type="button"
                    className="ilf-ov-reset-btn"
                    onClick={() => setSelectedVar(null)}
                  >
                    清除筛选
                  </button>
                )}
              </header>

              {dataFlow.variables.length === 0 &&
              scope.kind === 'class' &&
              classBlueprint &&
              classBlueprint.attributes.length > 0 ? (
                <div className="ilf-class-attrs">
                  {classBlueprint.attributes.map((attr) => (
                    <button
                      key={attr.name}
                      type="button"
                      className="ilf-class-attr-row"
                      onClick={() =>
                        onHighlightCode(
                          {
                            startLine: attr.firstLine,
                            endLine: attr.firstLine,
                            mode: 'selected',
                            label: attr.name,
                          },
                          true,
                          false,
                        )
                      }
                    >
                      <div className="ilf-class-attr-head">
                        <code className="ilf-class-attr-name">{attr.name}</code>
                        <code className="ilf-ov-line-ref">
                          共 {attr.lines.length} 处读写
                        </code>
                      </div>
                      <div className="ilf-class-attr-flow">
                        {attr.initializedIn.length > 0 && (
                          <span className="ilf-attr-tag is-init">
                            写入(初始化) {attr.initializedIn.join(', ')}
                          </span>
                        )}
                        {attr.mutatedIn.length > 0 && (
                          <span className="ilf-attr-tag is-mut">
                            变更 {attr.mutatedIn.join(', ')}
                          </span>
                        )}
                        {attr.readIn.length > 0 && (
                          <span className="ilf-attr-tag is-read">
                            读取 {attr.readIn.join(', ')}
                          </span>
                        )}
                      </div>
                    </button>
                  ))}
                </div>
              ) : dataFlow.variables.length === 0 ? (
                <div className="ilf-call-empty">
                  当前范围未检测到变量读写流转。可进入具体函数查看局部数据流。
                </div>
              ) : (
                <>
                  <div className="ilf-df-groups">
                    {dataFlow.params.length > 0 && (
                      <div className="ilf-df-group">
                        <span className="ilf-df-group-label">参数输入</span>
                        <div className="ilf-df-chips">
                          {dataFlow.params.map((name) => (
                            <button
                              key={name}
                              type="button"
                              className={`ilf-df-chip is-param${selectedVar === name ? ' is-active' : ''}`}
                              onClick={() =>
                                setSelectedVar((cur) =>
                                  cur === name ? null : name,
                                )
                              }
                            >
                              {name}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    {dataFlow.externalReads.length > 0 && (
                      <div className="ilf-df-group">
                        <span className="ilf-df-group-label">
                          外部 / 共享对象
                        </span>
                        <div className="ilf-df-chips">
                          {dataFlow.externalReads.map((name) => (
                            <button
                              key={name}
                              type="button"
                              className={`ilf-df-chip is-ext${selectedVar === name ? ' is-active' : ''}`}
                              onClick={() =>
                                setSelectedVar((cur) =>
                                  cur === name ? null : name,
                                )
                              }
                            >
                              {name}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    {dataFlow.localVars.length > 0 && (
                      <div className="ilf-df-group">
                        <span className="ilf-df-group-label">中间变量</span>
                        <div className="ilf-df-chips">
                          {dataFlow.localVars.map((name) => (
                            <button
                              key={name}
                              type="button"
                              className={`ilf-df-chip is-local${selectedVar === name ? ' is-active' : ''}`}
                              onClick={() =>
                                setSelectedVar((cur) =>
                                  cur === name ? null : name,
                                )
                              }
                            >
                              {name}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Step-by-Step Data Lineage Cards */}
                  <div className="ilf-df-steps">
                    {steps.map((step, idx) => {
                      const stepLinks = dataFlow.links.filter(
                        (l) => l.toStepIndex === idx,
                      );
                      const producedHere = dataFlow.variables.filter((v) =>
                        v.producedBy.includes(idx),
                      );
                      const matchesFilter =
                        !selectedVar ||
                        stepLinks.some((l) => l.variable === selectedVar) ||
                        producedHere.some((v) => v.name === selectedVar);
                      if (stepLinks.length === 0 && producedHere.length === 0) {
                        return null;
                      }
                      return (
                        <button
                          key={`${step.startLine}-${idx}`}
                          type="button"
                          className={`ilf-df-step-card${matchesFilter ? '' : ' is-dim'}${selectedStepIdx === idx ? ' is-selected' : ''}`}
                          onClick={() => handleSelectStep(idx)}
                        >
                          <div className="ilf-df-step-head">
                            <span className="ilf-ov-no">
                              {formatStepIndex(idx)}
                            </span>
                            <strong>{step.title}</strong>
                            <code>{rangeLabel(step)}</code>
                          </div>
                          <div className="ilf-df-io-row">
                            {stepLinks.length > 0 && (
                              <span className="ilf-df-io-in">
                                <em>读</em>
                                {stepLinks.map((l) => (
                                  <code
                                    key={`${l.variable}-${l.fromStepIndex ?? 'in'}`}
                                    className={
                                      selectedVar === l.variable ? 'is-hit' : ''
                                    }
                                  >
                                    {l.fromStepIndex !== null
                                      ? `${l.variable} ← #${formatStepIndex(l.fromStepIndex)}`
                                      : l.variable}
                                  </code>
                                ))}
                              </span>
                            )}
                            {producedHere.length > 0 && (
                              <span className="ilf-df-io-out">
                                <em>写</em>
                                {producedHere.map((v) => (
                                  <code
                                    key={v.name}
                                    className={
                                      selectedVar === v.name ? 'is-hit' : ''
                                    }
                                  >
                                    {v.targets[0] ?? v.name}
                                  </code>
                                ))}
                              </span>
                            )}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </>
              )}
            </div>
          )}

          {/* ── VIEW 4: 状态与异常 (State Changes & Early Exits) ── */}
          {view === '状态' && (
            <div className="ilf-ov-canvas">
              <header className="ilf-ov-bar">
                <div className="ilf-ov-heading">
                  <h2>状态变化与异常路径</h2>
                  <span className="ilf-ov-sig">
                    <span>
                      {dataFlow.mutatedTargets.length} 处对象状态变更 ·{' '}
                      {guardScenarios.length} 条提前退出校验
                    </span>
                  </span>
                </div>
              </header>

              <section className="ilf-state-sec">
                <div className="ilf-ov-section-head">
                  <span>
                    {scope.kind === 'class'
                      ? '类状态字段生命周期'
                      : '状态变化（副作用与对象更新）'}
                  </span>
                  <small>
                    {scope.kind === 'class' && classBlueprint
                      ? `${classBlueprint.attributes.length} 项`
                      : `${dataFlow.mutatedTargets.length} 处`}
                  </small>
                </div>
                {scope.kind === 'class' &&
                classBlueprint &&
                classBlueprint.attributes.length > 0 ? (
                  <div className="ilf-class-attrs">
                    {classBlueprint.attributes.map((attr) => (
                      <button
                        key={attr.name}
                        type="button"
                        className="ilf-class-attr-row"
                        onClick={() =>
                          onHighlightCode(
                            {
                              startLine: attr.firstLine,
                              endLine: attr.firstLine,
                              mode: 'selected',
                              label: attr.name,
                            },
                            true,
                            false,
                          )
                        }
                      >
                        <div className="ilf-class-attr-head">
                          <code className="ilf-class-attr-name">
                            {attr.name}
                          </code>
                          <code className="ilf-ov-line-ref">
                            L{attr.firstLine}
                          </code>
                        </div>
                        <div className="ilf-class-attr-flow">
                          {attr.initializedIn.length > 0 && (
                            <span className="ilf-attr-tag is-init">
                              初始化 {attr.initializedIn.join(', ')}
                            </span>
                          )}
                          {attr.mutatedIn.length > 0 && (
                            <span className="ilf-attr-tag is-mut">
                              变更 {attr.mutatedIn.join(', ')}
                            </span>
                          )}
                          {attr.readIn.length > 0 && (
                            <span className="ilf-attr-tag is-read">
                              读取 {attr.readIn.join(', ')}
                            </span>
                          )}
                        </div>
                      </button>
                    ))}
                  </div>
                ) : dataFlow.mutatedTargets.length === 0 ? (
                  <div className="ilf-call-empty">
                    当前范围没有对外部/复合对象的就地状态修改（偏纯计算或仅局部赋值）。
                  </div>
                ) : (
                  <div className="ilf-state-list">
                    {dataFlow.mutatedTargets.map((m, idx) => (
                      <button
                        key={`${m.target}-${m.startLine}-${idx}`}
                        type="button"
                        className="ilf-state-row"
                        onClick={() =>
                          onHighlightCode(
                            {
                              startLine: m.startLine,
                              endLine: m.endLine,
                              mode: 'selected',
                              label: `${m.target} ${m.operation}`,
                            },
                            true,
                            false,
                          )
                        }
                      >
                        <span className="ilf-ov-no">
                          {formatStepIndex(m.stepIndex)}
                        </span>
                        <div className="ilf-state-copy">
                          <code>
                            {/^\w+$/.test(m.operation)
                              ? `${m.target}.${m.operation}()`
                              : `${m.target} ${m.operation}`}
                          </code>
                          <small>{steps[m.stepIndex]?.title ?? ''}</small>
                        </div>
                        <code className="ilf-ov-line-ref">{rangeLabel(m)}</code>
                      </button>
                    ))}
                  </div>
                )}
              </section>

              <section className="ilf-state-sec">
                <div className="ilf-ov-section-head">
                  <span>异常与提前退出路径</span>
                  <small>{guardScenarios.length} 条</small>
                </div>
                {guardScenarios.length === 0 ? (
                  <div className="ilf-call-empty">
                    当前范围未检测到提前返回的守卫条件。
                  </div>
                ) : (
                  <div className="ilf-state-list">
                    {guardScenarios.map((g) => {
                      const step = steps[g.stepIndex];
                      const ex = g.exit;
                      if (!step || !ex) return null;
                      return (
                        <div key={g.id} className="ilf-state-row is-guard">
                          <span className="ilf-ov-no">
                            {formatStepIndex(g.stepIndex)}
                          </span>
                          <div className="ilf-state-copy">
                            <strong>若 {ex.condition}</strong>
                            <small>{ex.result}</small>
                          </div>
                          <button
                            type="button"
                            disabled={replayActive}
                            className="ilf-state-sim-btn"
                            onClick={() => {
                              onView('思路');
                              simulateExit(g.id);
                            }}
                          >
                            模拟路径 →
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>
            </div>
          )}

          {/* Optional On-Demand Agent Semantic Drawer (Strictly Separated from Static Facts!) */}
          {agentOpen && (
            <aside className="ilf-agent-card" aria-label="Agent 语义讲解">
              <div className="ilf-agent-head">
                <div className="ilf-agent-title-group">
                  <span className="ilf-agent-badge">AI 语义增强</span>
                  <strong>{agentTargetLabel || scope.name}</strong>
                </div>
                <div className="ilf-agent-modes">
                  {(
                    [
                      ['intent', '设计意图'],
                      ['pseudocode', '伪代码'],
                      ['review', '复杂度'],
                    ] as const
                  ).map(([m, lbl]) => (
                    <button
                      key={m}
                      type="button"
                      className={agentMode === m ? 'is-active' : ''}
                      disabled={agentLoading}
                      onClick={() => void runAgentExplain(m)}
                    >
                      {lbl}
                    </button>
                  ))}
                  <button
                    type="button"
                    className="ilf-agent-close"
                    aria-label="关闭 Agent 讲解"
                    onClick={() => {
                      agentAbortRef.current?.abort();
                      setAgentOpen(false);
                    }}
                  >
                    ×
                  </button>
                </div>
              </div>
              <div className="ilf-agent-body">
                {agentLoading ? (
                  <div className="ilf-agent-skeleton" aria-busy="true">
                    <span className="ilf-skel-line is-w82" />
                    <span className="ilf-skel-line is-w94" />
                    <span className="ilf-skel-line is-w64" />
                    <p className="ilf-agent-status">
                      正在结合当前作用域的静态结构事实生成语义讲解…
                    </p>
                  </div>
                ) : agentError ? (
                  <p className="ilf-agent-error">{agentError}</p>
                ) : (
                  <AgentReplyBody
                    text={agentReply}
                    onJumpLine={(start, end) =>
                      onHighlightCode(
                        {
                          startLine: start,
                          endLine: end,
                          mode: 'selected',
                          label: `AI 引用 L${start}`,
                        },
                        true,
                        false,
                      )
                    }
                  />
                )}
              </div>
            </aside>
          )}
        </div>
      )}

      {/* Calm Structural Fact Footer + Compact Utility Bar (matches Section IV) */}
      {view !== '细节' && (
        <footer className="ilf-ov-footer">
          <p className="ilf-ov-hint" role="status">
            {footerFactText}
          </p>
          <div className="ilf-ov-footer-actions">
            {view === '思路' && guardScenarios.length > 0 && (
              <button
                type="button"
                className={`ilf-ov-foot-btn${showBranches ? ' is-on' : ''}`}
                aria-pressed={showBranches}
                onClick={() => setShowBranches((v) => !v)}
                title="在主流程步骤下展开或折叠提前退出分支"
              >
                {showBranches ? '收起分支' : '展开分支'}
              </button>
            )}
            {view === '思路' && mainSteps.length > 0 && (
              <div
                role="group"
                className="ilf-ov-density"
                aria-label="步骤详略"
              >
                {(['精简', '标准', '展开'] as const).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    aria-pressed={mode === density}
                    className={
                      'ilf-ov-foot-btn' + (mode === density ? ' is-on' : '')
                    }
                    onClick={() => {
                      setDensity(mode);
                      setExpandedSteps(new Set());
                    }}
                  >
                    {mode}
                  </button>
                ))}
              </div>
            )}
            <button
              type="button"
              className={`ilf-ov-foot-btn is-agent${agentOpen ? ' is-on' : ''}`}
              onClick={() => void runAgentExplain(agentMode)}
              title="结合静态结构事实按需调用 Agent 解释当前步骤"
            >
              <svg
                width="12"
                height="12"
                viewBox="0 0 16 16"
                fill="none"
                aria-hidden="true"
              >
                <path
                  d="M8 1.8L9.5 6.2L14 7.8L9.5 9.4L8 13.8L6.5 9.4L2 7.8L6.5 6.2L8 1.8Z"
                  stroke="currentColor"
                  strokeWidth="1.35"
                  strokeLinejoin="round"
                />
              </svg>
              <span>Agent 讲解</span>
            </button>
          </div>
        </footer>
      )}
    </div>
  );
});
