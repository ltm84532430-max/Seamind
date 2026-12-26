import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { isTauri } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { agentProfiles, runAgentSession } from '../../agent/runtime';
import { createFallbackTerminalCapabilities } from '../../agent/tools/terminal-bridge';
import { usePreferencesStore } from '../../stores/use-preferences-store';
import {
  AlertTriangleIcon,
  ArrowDownIcon,
  ArrowUpIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  CloseIcon,
  CopyIcon,
  FileTextIcon,
  PlusIcon,
  RefreshIcon,
  SparkCpuIcon,
  StopSquareIcon,
} from '../../terminal/agent/AgentIcons';
import {
  groupCliModelOptions,
  loadSavedCliModels,
  saveCliModels,
} from '../../terminal/agent/agent-workbench-utils';
import type { CliEngineId } from '../../terminal/agent/agent-workbench-types';
import {
  terminalApi,
  type CliAgentStreamEvent,
  type CliEngineStatus,
  type CliModelsCatalog,
} from '../../terminal/terminal-api';
import { readDevelopmentProvider } from '../local-development-provider';
import type {
  ConstellationNode,
  ConstellationSnapshot,
} from './architecture-api';
import {
  buildArchitectureForensics,
  type ConstellationAdjacency,
  type ConstellationRuntimeMetrics,
} from './architecture-constellation-model';
import { ArchitectureMarkdownView } from './ArchitectureMarkdownView';

type ExplainEngineId = CliEngineId | 'agent';
type TurnStatus = 'running' | 'completed' | 'cancelled' | 'error';

interface ArchitectureChatTurn {
  id: string;
  question: string;
  contextLabel: string;
  contextPath: string | null;
  contextNodeIdx: number | null;
  forensicsPreview: string;
  reply: string;
  error: string;
  status: TurnStatus;
  engineLabel: string;
  modelLabel: string;
  startedAt: number;
  durationMs?: number;
}

const ENGINE_OPTIONS: Array<{ id: ExplainEngineId; label: string }> = [
  { id: 'agy', label: 'AGY' },
  { id: 'claude', label: 'Claude' },
  { id: 'gemini', label: 'Gemini' },
  { id: 'codex', label: 'Codex' },
  { id: 'agent', label: '内置 Agent' },
];

const ARCH_EXPLAIN_SYSTEM_PROMPT = [
  '你是 Seamind 桌面端内置的软件架构与代码依赖分析专家。',
  '请严格基于提供的 Rust 架构星系快照、Tarjan 循环依赖报告、Fan-in/Fan-out 耦合度、Git 修改热力与运行时热点作答，切勿编造不存在的文件路径或符号。',
  '回答务必简洁干练、结构清晰、使用标准 Markdown（标题、列表、表格、反引号文件路径）以中文输出：',
  '1) 架构职责与模块位置判断；',
  '2) 耦合度、循环依赖或巨石文件风险诊断；',
  '3) 修改波及范围（Impact Radius）与具体可落地的解耦/重构建议。',
  '引用仓库内具体文件时，请优先使用反引号包裹相对路径（如 `apps/desktop/src/app/app-storage.ts`）或 Markdown 链接，以便用户点击直接在星系图中定位。',
].join('\n');

function isCliEngineId(id: ExplainEngineId): id is CliEngineId {
  return id === 'agy' || id === 'claude' || id === 'gemini' || id === 'codex';
}

function formatExplainError(engine: ExplainEngineId, raw: string): string {
  const lower = raw.toLowerCase();
  if (
    engine === 'agy' &&
    (lower.includes('sign in') ||
      lower.includes('authentication required') ||
      lower.includes('not logged in'))
  ) {
    return 'AGY CLI 尚未登录认证。请在终端执行 `agy login` 完成登录，或切换至「内置 Agent」。';
  }
  return raw;
}

function formatCompactLines(lines: number): string {
  if (lines >= 1_000_000) return `${(lines / 1_000_000).toFixed(2)}M`;
  if (lines >= 10_000) return `${(lines / 1_000).toFixed(1)}k`;
  return lines.toLocaleString();
}

const LiveElapsedTimer = memo(function LiveElapsedTimer({
  startedAt,
}: {
  startedAt: number;
}) {
  const [elapsedMs, setElapsedMs] = useState(() =>
    Math.max(0, Date.now() - startedAt),
  );
  useEffect(() => {
    const tick = () => setElapsedMs(Math.max(0, Date.now() - startedAt));
    tick();
    const timer = window.setInterval(tick, 200);
    return () => window.clearInterval(timer);
  }, [startedAt]);
  return (
    <span className="aconst-ai-elapsed">{(elapsedMs / 1000).toFixed(1)}s</span>
  );
});

export interface ArchitectureAiExplainPanelProps {
  root: string;
  snapshot: ConstellationSnapshot;
  selectedNode: ConstellationNode | null;
  adjacency: ConstellationAdjacency;
  runtimeMap: Map<number, ConstellationRuntimeMetrics>;
  autoTriggerNonce?: number;
  onLocateNode?: (nodeIdx: number) => void;
  onOpenFile?: (relativePath: string, line?: number) => void;
  onClose: () => void;
}

export function ArchitectureAiExplainPanel({
  root,
  snapshot,
  selectedNode,
  adjacency,
  runtimeMap,
  autoTriggerNonce,
  onLocateNode,
  onOpenFile,
  onClose,
}: ArchitectureAiExplainPanelProps) {
  const configuredProvider = usePreferencesStore(
    (state) => state.providerSettings,
  );
  const [cliEngines, setCliEngines] = useState<CliEngineStatus[]>([]);
  const [engine, setEngine] = useState<ExplainEngineId>('agy');
  const [engineInitialized, setEngineInitialized] = useState(false);

  const [cliCatalogs, setCliCatalogs] = useState<
    Partial<Record<CliEngineId, CliModelsCatalog>>
  >({});
  const [cliModels, setCliModels] =
    useState<Record<CliEngineId, string>>(loadSavedCliModels);
  const [loadingModels, setLoadingModels] = useState(false);

  const [turns, setTurns] = useState<ArchitectureChatTurn[]>([]);
  const [question, setQuestion] = useState('');
  const [running, setRunning] = useState(false);
  const [useWholeRepoScope, setUseWholeRepoScope] = useState(false);
  const [expandedEvidenceIds, setExpandedEvidenceIds] = useState<
    Record<string, boolean>
  >({});
  const [copiedTurnId, setCopiedTurnId] = useState<string | null>(null);
  const [pinnedToBottom, setPinnedToBottom] = useState(true);

  const activeCliRunIdRef = useRef<string | null>(null);
  const activeTurnIdRef = useRef<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const lastAutoNonceRef = useRef<number | undefined>(undefined);
  const lastRootRef = useRef(root);
  const feedRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  // Reset thread only when switching to a completely different repository
  useEffect(() => {
    if (lastRootRef.current !== root) {
      lastRootRef.current = root;
      setTurns([]);
      setQuestion('');
      setExpandedEvidenceIds({});
    }
  }, [root]);

  // If a new node gets selected while in whole-repo override, snap back to auto node focus
  const lastSelectedIdRef = useRef<string | null>(selectedNode?.id ?? null);
  useEffect(() => {
    const nextId = selectedNode?.id ?? null;
    if (nextId !== lastSelectedIdRef.current) {
      lastSelectedIdRef.current = nextId;
      if (nextId) setUseWholeRepoScope(false);
    }
  }, [selectedNode?.id]);

  // Auto-resize composer textarea
  useLayoutEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    const nextH = Math.min(148, Math.max(40, el.scrollHeight));
    el.style.height = `${nextH}px`;
  }, [question]);

  // Smart auto-scroll when streaming or adding turns
  useEffect(() => {
    if (!pinnedToBottom) return;
    const feed = feedRef.current;
    if (!feed) return;
    feed.scrollTop = feed.scrollHeight;
  }, [turns, pinnedToBottom]);

  const handleFeedScroll = useCallback(() => {
    const feed = feedRef.current;
    if (!feed) return;
    const distFromBottom =
      feed.scrollHeight - feed.scrollTop - feed.clientHeight;
    setPinnedToBottom(distFromBottom < 48);
  }, []);

  const scrollToBottom = useCallback(() => {
    const feed = feedRef.current;
    if (!feed) return;
    setPinnedToBottom(true);
    feed.scrollTo({ top: feed.scrollHeight, behavior: 'smooth' });
  }, []);

  useEffect(() => {
    if (!isTauri()) {
      setEngine('agent');
      setEngineInitialized(true);
      return;
    }
    let alive = true;
    void terminalApi
      .detectCliAgents()
      .then((list) => {
        if (!alive) return;
        setCliEngines(list);
        if (!engineInitialized) {
          const priority: CliEngineId[] = ['agy', 'claude', 'gemini', 'codex'];
          const firstAvail = priority.find((id) =>
            list.some((item) => item.id === id && item.available),
          );
          setEngine(firstAvail ?? 'agent');
          setEngineInitialized(true);
        }
      })
      .catch(() => {
        if (alive && !engineInitialized) {
          setEngine('agent');
          setEngineInitialized(true);
        }
      });
    return () => {
      alive = false;
    };
  }, [engineInitialized]);

  const loadModelsForEngine = useCallback(async (cliId: CliEngineId) => {
    if (!isTauri()) return;
    setLoadingModels(true);
    try {
      const catalog = await terminalApi.listCliAgentModels({ engine: cliId });
      setCliCatalogs((prev) => ({ ...prev, [cliId]: catalog }));
    } catch {
      // ignore catalog refresh failures
    } finally {
      setLoadingModels(false);
    }
  }, []);

  useEffect(() => {
    if (!isCliEngineId(engine)) return;
    if (cliCatalogs[engine]) return;
    void loadModelsForEngine(engine);
  }, [cliCatalogs, engine, loadModelsForEngine]);

  // Stream tokens directly into the active turn
  useEffect(() => {
    if (!isTauri()) return;
    let alive = true;
    let unlisten: (() => void) | undefined;
    void listen<CliAgentStreamEvent>('seamind-cli-agent-event', (event) => {
      if (!alive) return;
      const p = event.payload;
      if (!activeCliRunIdRef.current || p.runId !== activeCliRunIdRef.current) {
        return;
      }
      const turnId = activeTurnIdRef.current;
      if (!turnId) return;
      if (p.kind === 'delta' && p.text) {
        setTurns((prev) =>
          prev.map((t) =>
            t.id === turnId ? { ...t, reply: `${t.reply}${p.text}` } : t,
          ),
        );
      } else if (p.kind === 'text' && p.text.trim()) {
        setTurns((prev) =>
          prev.map((t) =>
            t.id === turnId
              ? { ...t, reply: t.reply ? `${t.reply}\n${p.text}` : p.text }
              : t,
          ),
        );
      } else if (p.kind === 'error' && p.text) {
        setTurns((prev) =>
          prev.map((t) =>
            t.id === turnId
              ? { ...t, error: formatExplainError(engine, p.text) }
              : t,
          ),
        );
      }
    })
      .then((fn) => {
        if (alive) unlisten = fn;
        else fn();
      })
      .catch(() => undefined);
    return () => {
      alive = false;
      unlisten?.();
    };
  }, [engine]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      if (activeCliRunIdRef.current) {
        void terminalApi
          .cancelCliAgent({ runId: activeCliRunIdRef.current })
          .catch(() => undefined);
      }
    };
  }, []);

  const activeCatalog = isCliEngineId(engine) ? cliCatalogs[engine] : undefined;
  const activeModelGroups = useMemo(
    () => groupCliModelOptions(activeCatalog),
    [activeCatalog],
  );
  const selectedCliModel = isCliEngineId(engine)
    ? (cliModels[engine] ?? '')
    : '';
  const activeCliStatus = isCliEngineId(engine)
    ? cliEngines.find((item) => item.id === engine)
    : null;

  const updateCliModel = useCallback((cliId: CliEngineId, value: string) => {
    setCliModels((prev) => {
      const next = { ...prev, [cliId]: value };
      saveCliModels(next);
      return next;
    });
  }, []);

  const effectiveTargetNode = useWholeRepoScope ? null : selectedNode;

  const handleCancel = useCallback(async () => {
    abortRef.current?.abort();
    abortRef.current = null;
    const runId = activeCliRunIdRef.current;
    const turnId = activeTurnIdRef.current;
    activeCliRunIdRef.current = null;
    activeTurnIdRef.current = null;
    if (runId) {
      await terminalApi.cancelCliAgent({ runId }).catch(() => undefined);
    }
    if (turnId) {
      setTurns((prev) =>
        prev.map((t) =>
          t.id === turnId
            ? {
                ...t,
                status: 'cancelled',
                durationMs: Date.now() - t.startedAt,
              }
            : t,
        ),
      );
    }
    setRunning(false);
  }, []);

  const handleNewThread = useCallback(async () => {
    if (running) {
      await handleCancel();
    }
    setTurns([]);
    setExpandedEvidenceIds({});
    setQuestion('');
    textareaRef.current?.focus();
  }, [handleCancel, running]);

  const turnsRef = useRef(turns);
  turnsRef.current = turns;

  const runExplain = useCallback(
    async (
      customQuestion?: string,
      forceTargetNode?: ConstellationNode | null,
    ) => {
      if (running) return;
      const targetNode =
        forceTargetNode !== undefined ? forceTargetNode : effectiveTargetNode;

      const defaultTask = targetNode
        ? `请深度解读 ${targetNode.path} 的架构职责、上下游耦合风险${targetNode.inCycle ? '、所在循环依赖的拆解方案' : ''}以及修改此文件时的波及范围评估。`
        : '请基于全仓代码架构星系快照，总结核心模块划分、最值得优先重构的循环依赖/巨石文件风险、高扇入核心枢纽以及架构演进建议。';

      const displayQ = (customQuestion ?? question).trim() || defaultTask;
      if (customQuestion === undefined) {
        setQuestion('');
      }

      const forensics = buildArchitectureForensics(
        snapshot,
        targetNode,
        adjacency,
        runtimeMap,
      );

      // Include compact recent turns so follow-up questions keep full thread continuity
      const priorCompleted = turnsRef.current
        .filter((t) => t.status === 'completed' && t.reply.trim())
        .slice(-3);
      const historyBlock =
        priorCompleted.length > 0
          ? [
              '近期对话上下文（用于连续追问，回答请承接前文避免重复堆砌）：',
              ...priorCompleted.map(
                (t, i) =>
                  `[轮次 ${i + 1}] 用户(${t.contextLabel}): ${t.question}\n助手摘要: ${t.reply.slice(0, 900)}${t.reply.length > 900 ? '…' : ''}`,
              ),
              '',
            ].join('\n')
          : '';

      const fullPrompt = [
        historyBlock,
        displayQ,
        '',
        '以下为 Rust 架构星系引擎实时提取的静态与动态证据：',
        forensics,
      ]
        .filter(Boolean)
        .join('\n');

      const startedAt = Date.now();
      const turnId = `arch-turn-${startedAt}-${Math.random().toString(36).slice(2, 6)}`;
      const engineOption = ENGINE_OPTIONS.find((o) => o.id === engine);
      const modelLabel = isCliEngineId(engine)
        ? selectedCliModel.trim() || activeCatalog?.currentDefault || '默认模型'
        : configuredProvider.model?.trim() ||
          readDevelopmentProvider(configuredProvider).model ||
          '内置模型';

      const contextLabel = targetNode
        ? targetNode.name
        : `${snapshot.rootName} · 全仓 (${snapshot.stats.totalFiles} 文件)`;

      const newTurn: ArchitectureChatTurn = {
        id: turnId,
        question: displayQ,
        contextLabel,
        contextPath: targetNode ? targetNode.path : null,
        contextNodeIdx: targetNode ? targetNode.idx : null,
        forensicsPreview: forensics,
        reply: '',
        error: '',
        status: 'running',
        engineLabel: engineOption?.label ?? engine.toUpperCase(),
        modelLabel,
        startedAt,
      };

      setTurns((prev) => [...prev, newTurn]);
      setPinnedToBottom(true);
      setRunning(true);
      activeTurnIdRef.current = turnId;

      if (isCliEngineId(engine)) {
        const runId = `arch-ai-${startedAt}-${Math.random().toString(36).slice(2, 6)}`;
        activeCliRunIdRef.current = runId;
        try {
          const res = await terminalApi.runCliAgent({
            runId,
            engine,
            prompt: fullPrompt,
            systemPrompt: ARCH_EXPLAIN_SYSTEM_PROMPT,
            cwd: root || null,
            attachMcp: true,
            model: selectedCliModel.trim() || null,
          });
          if (activeCliRunIdRef.current !== runId) return;
          activeCliRunIdRef.current = null;
          activeTurnIdRef.current = null;
          setTurns((prev) =>
            prev.map((t) => {
              if (t.id !== turnId) return t;
              const nextReply = res.reply.trim() || t.reply;
              if (!res.success) {
                const msg =
                  res.stderr.trim() ||
                  t.error ||
                  `CLI 进程退出异常（exit ${res.exitCode ?? 'unknown'}）`;
                return {
                  ...t,
                  reply: nextReply,
                  error: formatExplainError(engine, msg),
                  status: 'error',
                  durationMs: res.durationMs || Date.now() - startedAt,
                };
              }
              return {
                ...t,
                reply: nextReply,
                status: 'completed',
                durationMs: res.durationMs || Date.now() - startedAt,
              };
            }),
          );
        } catch (err) {
          if (activeCliRunIdRef.current === runId) {
            activeCliRunIdRef.current = null;
            activeTurnIdRef.current = null;
            const msg = formatExplainError(
              engine,
              err instanceof Error ? err.message : String(err),
            );
            setTurns((prev) =>
              prev.map((t) =>
                t.id === turnId
                  ? {
                      ...t,
                      error: msg,
                      status: 'error',
                      durationMs: Date.now() - startedAt,
                    }
                  : t,
              ),
            );
          }
        } finally {
          setRunning(false);
        }
        return;
      }

      const controller = new AbortController();
      abortRef.current = controller;
      try {
        const provider = configuredProvider.model?.trim()
          ? {
              baseUrl: configuredProvider.baseUrl,
              model: configuredProvider.model,
            }
          : readDevelopmentProvider(configuredProvider);
        if (!provider.model?.trim()) {
          throw new Error(
            '请先在「设置」中配置模型，或切换至下方 AGY / Claude / Gemini CLI 引擎。',
          );
        }
        const res = await runAgentSession({
          profile: agentProfiles['terminal-agent'],
          provider,
          capabilities: createFallbackTerminalCapabilities(),
          systemPromptOverride: ARCH_EXPLAIN_SYSTEM_PROMPT,
          prompt: fullPrompt,
          signal: controller.signal,
        });
        if (!controller.signal.aborted) {
          setTurns((prev) =>
            prev.map((t) =>
              t.id === turnId
                ? {
                    ...t,
                    reply: res.reply.trim(),
                    modelLabel: provider.model,
                    status: 'completed',
                    durationMs: Date.now() - startedAt,
                  }
                : t,
            ),
          );
        }
      } catch (err) {
        if (!controller.signal.aborted) {
          const msg = err instanceof Error ? err.message : String(err);
          setTurns((prev) =>
            prev.map((t) =>
              t.id === turnId
                ? {
                    ...t,
                    error: msg,
                    status: 'error',
                    durationMs: Date.now() - startedAt,
                  }
                : t,
            ),
          );
        }
      } finally {
        if (abortRef.current === controller) abortRef.current = null;
        if (activeTurnIdRef.current === turnId) activeTurnIdRef.current = null;
        setRunning(false);
      }
    },
    [
      activeCatalog?.currentDefault,
      adjacency,
      configuredProvider,
      effectiveTargetNode,
      engine,
      question,
      root,
      running,
      runtimeMap,
      selectedCliModel,
      snapshot,
    ],
  );

  // Auto-trigger when user clicks "✦ AI 解读" from a selected node's contextual pill
  useEffect(() => {
    if (
      autoTriggerNonce &&
      engineInitialized &&
      lastAutoNonceRef.current !== autoTriggerNonce
    ) {
      lastAutoNonceRef.current = autoTriggerNonce;
      void runExplain(undefined, selectedNode);
    }
  }, [autoTriggerNonce, engineInitialized, runExplain, selectedNode]);

  const starterPrompts = useMemo(() => {
    if (effectiveTargetNode) {
      return [
        {
          title: `深度解析 ${effectiveTargetNode.name}`,
          subtitle: '职责定位、核心符号与上下游耦合分析',
          prompt: `请深度解析 ${effectiveTargetNode.path} 的核心职责、关键导出符号以及上下游依赖健康度。`,
        },
        {
          title: '评估修改波及范围 (Blast Radius)',
          subtitle: `上游 ${effectiveTargetNode.fanIn} 处调用 · 下游 ${effectiveTargetNode.fanOut} 项依赖`,
          prompt: `如果我要重构或修改 ${effectiveTargetNode.path}，请按风险等级列出上游波及链路与回归测试清单。`,
        },
        ...(effectiveTargetNode.inCycle
          ? [
              {
                title: '给出循环依赖解耦方案',
                subtitle: '打破当前强连通环的最小改动路线',
                prompt: `请分析 ${effectiveTargetNode.path} 所在的循环依赖环，给出最小侵入的接口抽离或依赖倒置解耦方案。`,
              },
            ]
          : []),
        ...(effectiveTargetNode.isGodFile
          ? [
              {
                title: '拆解巨石文件重构路线',
                subtitle: `${effectiveTargetNode.lines.toLocaleString()} 行代码模块拆分建议`,
                prompt: `请为巨石文件 ${effectiveTargetNode.path} 设计分阶段拆分方案，明确新文件职责与迁移顺序。`,
              },
            ]
          : []),
      ];
    }
    return [
      {
        title: '总结全仓核心架构与模块边界',
        subtitle: `${snapshot.stats.totalFiles.toLocaleString()} 文件 · ${formatCompactLines(snapshot.stats.totalLines)} 行全景脉络`,
        prompt: '总结全仓核心架构、主要子系统职责划分与模块边界健康度。',
      },
      {
        title: '诊断最危险的循环依赖与巨石文件',
        subtitle: `${snapshot.stats.cycleCount} 个循环依赖环 · ${snapshot.stats.godFileCount} 个巨石文件`,
        prompt:
          '诊断当前仓库最危险的循环依赖环与巨石文件，按投入产出比给出优先治理清单。',
      },
      {
        title: '列出需要优先加护测试的核心枢纽',
        subtitle: `${snapshot.stats.hubCount} 个高扇入基础设施节点`,
        prompt:
          '找出高 Fan-in 核心枢纽文件，评估变更爆炸半径并建议优先补齐的契约测试。',
      },
      {
        title: '梳理跨模块通信与依赖方向规范',
        subtitle: '识别越界耦合与可抽离的共享契约层',
        prompt:
          '分析跨模块依赖边分布，指出潜在的分层越界问题与推荐的依赖方向约束。',
      },
    ];
  }, [effectiveTargetNode, snapshot]);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      if (!running && question.trim()) {
        void runExplain();
      }
    }
  };

  return (
    <div className="aconst-ai-sidebar-inner">
      {/* 1. Agent Sidebar Top Header */}
      <div className="aconst-ai-header">
        <div className="aconst-ai-header-title">
          <SparkCpuIcon size={14} className="aconst-ai-brand-icon" />
          <strong>架构 Agent</strong>
          <span className="aconst-ai-header-scope" title={snapshot.rootName}>
            {snapshot.rootName}
          </span>
        </div>
        <div className="aconst-ai-header-actions">
          {turns.length > 0 && (
            <button
              type="button"
              className="aconst-ai-icon-btn"
              title="新建对话"
              aria-label="新建对话"
              onClick={() => void handleNewThread()}
            >
              <PlusIcon size={14} />
            </button>
          )}
          <button
            type="button"
            className="aconst-ai-icon-btn"
            title="收起侧边栏"
            aria-label="收起侧边栏"
            onClick={onClose}
          >
            <CloseIcon size={14} />
          </button>
        </div>
      </div>

      {/* 2. Scrollable Multi-Turn Agent Conversation Feed */}
      <div ref={feedRef} className="aconst-ai-feed" onScroll={handleFeedScroll}>
        {turns.length === 0 ? (
          <div className="aconst-ai-empty">
            <div className="aconst-ai-empty-mark">
              <SparkCpuIcon size={18} />
            </div>
            <h3 className="aconst-ai-empty-title">
              {effectiveTargetNode
                ? `解读 ${effectiveTargetNode.name}`
                : '向架构 Agent 提问'}
            </h3>
            <p className="aconst-ai-empty-desc">
              {effectiveTargetNode
                ? `${effectiveTargetNode.path} · ${effectiveTargetNode.lines.toLocaleString()} 行 · ↑${effectiveTargetNode.fanIn} ↓${effectiveTargetNode.fanOut}`
                : `已挂载 Rust 拓扑证据：${snapshot.stats.totalFiles.toLocaleString()} 文件 · ${snapshot.stats.importEdges + snapshot.stats.callEdges + snapshot.stats.ipcEdges} 边 · ${snapshot.stats.cycleCount} 循环依赖。点击回答中的文件链接可直接定位星系节点。`}
            </p>
            <div className="aconst-ai-starter-list">
              {starterPrompts.map((item) => (
                <button
                  key={item.title}
                  type="button"
                  className="aconst-ai-starter-btn"
                  disabled={running}
                  onClick={() => void runExplain(item.prompt)}
                >
                  <span className="aconst-ai-starter-copy">
                    <strong>{item.title}</strong>
                    <span>{item.subtitle}</span>
                  </span>
                  <ChevronRightIcon
                    size={13}
                    className="aconst-ai-starter-arrow"
                  />
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="aconst-ai-turns">
            {turns.map((turn) => {
              const isEvidenceOpen = Boolean(expandedEvidenceIds[turn.id]);
              return (
                <article key={turn.id} className="aconst-ai-turn">
                  {/* User Message */}
                  <div className="aconst-ai-user-msg">
                    <div className="aconst-ai-user-context">
                      {turn.contextNodeIdx !== null && onLocateNode ? (
                        <button
                          type="button"
                          className="aconst-ai-ctx-badge is-clickable"
                          title={turn.contextPath ?? turn.contextLabel}
                          onClick={() => onLocateNode(turn.contextNodeIdx!)}
                        >
                          <FileTextIcon size={11} />
                          <span>{turn.contextLabel}</span>
                        </button>
                      ) : (
                        <span className="aconst-ai-ctx-badge">
                          <span>@{turn.contextLabel}</span>
                        </span>
                      )}
                    </div>
                    <div className="aconst-ai-user-text">{turn.question}</div>
                  </div>

                  {/* Assistant Turn */}
                  <div className="aconst-ai-assistant-msg">
                    {/* Collapsible Rust Evidence / Live Thinking Step */}
                    <div className="aconst-ai-step-row">
                      <button
                        type="button"
                        className={`aconst-ai-step-toggle${turn.status === 'running' ? ' is-running' : ''}`}
                        onClick={() =>
                          setExpandedEvidenceIds((prev) => ({
                            ...prev,
                            [turn.id]: !prev[turn.id],
                          }))
                        }
                      >
                        {turn.status === 'running' ? (
                          <span className="aconst-ai-pulse-dot" />
                        ) : isEvidenceOpen ? (
                          <ChevronDownIcon size={12} />
                        ) : (
                          <ChevronRightIcon size={12} />
                        )}
                        <span>
                          {turn.status === 'running'
                            ? turn.reply
                              ? `正在生成解读 · ${turn.engineLabel}`
                              : `正在结合 Rust 拓扑证据思考 · ${turn.engineLabel}`
                            : `已注入 Rust 拓扑证据 · ${turn.contextLabel}`}
                        </span>
                        {turn.status === 'running' ? (
                          <LiveElapsedTimer startedAt={turn.startedAt} />
                        ) : turn.durationMs !== undefined ? (
                          <span className="aconst-ai-elapsed">
                            {(turn.durationMs / 1000).toFixed(1)}s
                          </span>
                        ) : null}
                      </button>

                      {isEvidenceOpen && (
                        <pre className="aconst-ai-evidence-pre">
                          {turn.forensicsPreview}
                        </pre>
                      )}
                    </div>

                    {/* Rendered Markdown Body */}
                    {turn.reply ? (
                      <div className="aconst-ai-md-body">
                        <ArchitectureMarkdownView
                          content={turn.reply}
                          root={root}
                          nodes={snapshot.nodes}
                          onLocateNode={onLocateNode}
                          onOpenFile={onOpenFile}
                        />
                        {turn.status === 'running' && (
                          <span
                            className="aconst-ai-stream-caret"
                            aria-hidden="true"
                          />
                        )}
                      </div>
                    ) : turn.status === 'running' ? (
                      <div className="aconst-ai-skeleton">
                        <span className="aconst-ai-skeleton-line is-w85" />
                        <span className="aconst-ai-skeleton-line is-w65" />
                        <span className="aconst-ai-skeleton-line is-w45" />
                      </div>
                    ) : null}

                    {/* Error Callout */}
                    {turn.error && (
                      <div className="aconst-ai-error-box" role="alert">
                        <AlertTriangleIcon size={13} />
                        <span>{turn.error}</span>
                      </div>
                    )}

                    {/* Completed Turn Footer Actions */}
                    {turn.status !== 'running' && (
                      <div className="aconst-ai-turn-foot">
                        <span className="aconst-ai-turn-meta">
                          {turn.engineLabel} · {turn.modelLabel}
                          {turn.status === 'cancelled' ? ' · 已停止' : ''}
                        </span>
                        <div className="aconst-ai-turn-acts">
                          {turn.reply && (
                            <button
                              type="button"
                              className="aconst-ai-mini-btn"
                              title="复制 Markdown 解读"
                              onClick={() => {
                                void navigator.clipboard
                                  ?.writeText(turn.reply)
                                  .then(() => {
                                    setCopiedTurnId(turn.id);
                                    window.setTimeout(
                                      () =>
                                        setCopiedTurnId((cur) =>
                                          cur === turn.id ? null : cur,
                                        ),
                                      1400,
                                    );
                                  });
                              }}
                            >
                              {copiedTurnId === turn.id ? (
                                <CheckIcon size={12} />
                              ) : (
                                <CopyIcon size={12} />
                              )}
                              <span>
                                {copiedTurnId === turn.id ? '已复制' : '复制'}
                              </span>
                            </button>
                          )}
                          <button
                            type="button"
                            className="aconst-ai-mini-btn"
                            title="重新生成"
                            disabled={running}
                            onClick={() => void runExplain(turn.question)}
                          >
                            <RefreshIcon size={12} />
                            <span>重试</span>
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        )}

        {!pinnedToBottom && turns.length > 0 && (
          <button
            type="button"
            className="aconst-ai-scroll-btn"
            onClick={scrollToBottom}
            title="回到底部"
          >
            <ArrowDownIcon size={12} />
            <span>回到底部</span>
          </button>
        )}
      </div>

      {/* 3. Pinned Bottom Agent Composer */}
      <div className="aconst-ai-composer-wrap">
        <div className="aconst-ai-composer">
          {/* Context Scope Strip */}
          <div className="aconst-ai-context-bar">
            {selectedNode ? (
              <>
                <button
                  type="button"
                  className={`aconst-ai-scope-pill${!useWholeRepoScope ? ' is-active' : ''}`}
                  title={selectedNode.path}
                  onClick={() => setUseWholeRepoScope(false)}
                >
                  <FileTextIcon size={11} />
                  <span>{selectedNode.name}</span>
                </button>
                <button
                  type="button"
                  className={`aconst-ai-scope-pill${useWholeRepoScope ? ' is-active' : ''}`}
                  onClick={() => setUseWholeRepoScope(true)}
                >
                  <span>全仓</span>
                </button>
              </>
            ) : (
              <span className="aconst-ai-scope-pill is-active is-static">
                @{snapshot.rootName} · {snapshot.stats.totalFiles} 文件
              </span>
            )}
            <span className="aconst-ai-engine-ms">
              {snapshot.stats.computeMs}ms
            </span>
          </div>

          {/* Auto-growing Multi-line Prompt Input */}
          <textarea
            ref={textareaRef}
            className="aconst-ai-textarea"
            rows={2}
            placeholder={
              effectiveTargetNode
                ? `针对 ${effectiveTargetNode.name} 提问或追问重构方案…`
                : '向架构 Agent 提问，例如：如何拆解核心循环依赖？'
            }
            value={question}
            disabled={running}
            onChange={(e) => setQuestion(e.target.value)}
            onKeyDown={handleKeyDown}
          />

          {/* Compact Engine + Model + Send/Stop Bar */}
          <div className="aconst-ai-composer-foot">
            <div className="aconst-ai-pickers">
              <select
                className="aconst-ai-picker-select is-engine"
                aria-label="选择 AI 引擎"
                value={engine}
                disabled={running}
                onChange={(e) => setEngine(e.target.value as ExplainEngineId)}
              >
                {ENGINE_OPTIONS.map((opt) => {
                  const cliItem = isCliEngineId(opt.id)
                    ? cliEngines.find((c) => c.id === opt.id)
                    : null;
                  const unavailable =
                    isCliEngineId(opt.id) && cliItem && !cliItem.available;
                  return (
                    <option
                      key={opt.id}
                      value={opt.id}
                      disabled={Boolean(unavailable)}
                    >
                      {opt.label}
                      {unavailable ? ' (未安装)' : ''}
                    </option>
                  );
                })}
              </select>

              {isCliEngineId(engine) && (
                <select
                  className="aconst-ai-picker-select is-model"
                  aria-label="选择模型"
                  value={selectedCliModel}
                  disabled={loadingModels || running}
                  onChange={(e) => updateCliModel(engine, e.target.value)}
                >
                  <option value="">
                    {activeCatalog?.currentDefault
                      ? `默认 (${activeCatalog.currentDefault})`
                      : loadingModels
                        ? '检测模型…'
                        : 'CLI 默认'}
                  </option>
                  {activeModelGroups.map((group) => (
                    <optgroup key={group.family} label={group.family}>
                      {group.variants.map((variant) => (
                        <option key={variant.id} value={variant.id}>
                          {variant.label}
                        </option>
                      ))}
                    </optgroup>
                  ))}
                </select>
              )}

              {activeCliStatus && !activeCliStatus.available && (
                <span className="aconst-ai-warn-tag">CLI 未就绪</span>
              )}
            </div>

            {running ? (
              <button
                type="button"
                className="aconst-ai-send-btn is-stop"
                title="停止生成"
                aria-label="停止生成"
                onClick={() => void handleCancel()}
              >
                <StopSquareIcon size={12} />
              </button>
            ) : (
              <button
                type="button"
                className="aconst-ai-send-btn"
                title={
                  question.trim()
                    ? '发送 (Enter)'
                    : '输入问题后按 Enter 发送，或点击立即解读当前范围'
                }
                aria-label="发送"
                onClick={() => void runExplain()}
              >
                <ArrowUpIcon size={14} />
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
