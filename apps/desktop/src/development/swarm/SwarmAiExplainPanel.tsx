import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { isTauri } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { agentProfiles, runAgentSession } from '../../agent/runtime';
import { agentTools } from '../../agent/tools/registry';
import {
  buildProcessForensics,
  PROCESS_SWARM_TOOL_NAMES,
  summarizeSwarmSnapshot,
} from '../../agent/tools/process-swarm-tools';
import { createFallbackTerminalCapabilities } from '../../agent/tools/terminal-bridge';
import { usePreferencesStore } from '../../stores/use-preferences-store';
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
import { dispatchOpenSplitPair } from '../../terminal/workspace-cross-bus';
import { readDevelopmentProvider } from '../local-development-provider';
import type {
  IdeGpuProcessItem,
  IdeGpuSnapshot,
} from '../../terminal/ide/ide-types';
import {
  formatGpuBytes,
  formatGpuVramCell,
} from '../../terminal/ide/ide-gpu-model';
import type {
  ProcessSwarmSnapshot,
  SwarmProcessNode,
} from './process-swarm-api';
import type { SwarmScopeMode, SwarmVisualMode } from './process-swarm-model';

type ExplainEngineId = CliEngineId | 'agent';

const ENGINE_OPTIONS: Array<{ id: ExplainEngineId; label: string }> = [
  { id: 'agy', label: 'AGY' },
  { id: 'claude', label: 'Claude' },
  { id: 'gemini', label: 'Gemini' },
  { id: 'codex', label: 'Codex' },
  { id: 'agent', label: '内置 Agent' },
];

const SWARM_EXPLAIN_SYSTEM_PROMPT = [
  '你是 Seamind 桌面端内置的系统进程与本地通信诊断专家。',
  '你已挂载只读工具 `process_swarm_snapshot` 和 `process_swarm_inspect`，可随时进一步核查父子进程、IPC 通信对端或其他关联进程。',
  '请严格基于提供的实时采集证据与工具返回结果作答，切勿编造路径、端口归属或进程用途；缺失信息请明确标注。',
  '回答务必简洁干练，使用中文分点输出：1) 进程/拓扑身份与职责；2) 内存/CPU/IO 资源是否正常；3) 监听端口、本地 IPC 通道与外部连接含义；4) 安全性判断与可操作建议（严禁擅自终止进程）。',
].join('\n');

export interface SwarmAiExplainPanelProps {
  mode: 'process' | 'overview';
  snapshot: ProcessSwarmSnapshot | null;
  selectedProc: SwarmProcessNode | null;
  gpuSnapshot?: IdeGpuSnapshot | null;
  gpuProcess?: IdeGpuProcessItem | null;
  projectRoot?: string;
  scope: SwarmScopeMode;
  visualMode: SwarmVisualMode;
  autoTriggerNonce?: number;
  onClose?: () => void;
}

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
    return 'AGY CLI 尚未登录认证。请在终端执行 `agy login`（或运行一次 `agy`）完成登录，或暂时切换至「内置 Agent」。';
  }
  return raw;
}

export function SwarmAiExplainPanel({
  mode,
  snapshot,
  selectedProc,
  gpuSnapshot,
  gpuProcess,
  projectRoot,
  scope,
  visualMode,
  autoTriggerNonce,
  onClose,
}: SwarmAiExplainPanelProps) {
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

  const [question, setQuestion] = useState('');
  const [running, setRunning] = useState(false);
  const [reply, setReply] = useState('');
  const [error, setError] = useState('');
  const [toolSteps, setToolSteps] = useState<string[]>([]);
  const [metaNote, setMetaNote] = useState('');
  const [copied, setCopied] = useState(false);

  const activeCliRunIdRef = useRef<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const lastAutoNonceRef = useRef<number | undefined>(undefined);
  const targetKeyRef = useRef('');

  // Clear stale answer when switching to a different process or mode
  const targetKey =
    mode === 'process'
      ? `proc:${selectedProc?.pid ?? 'none'}`
      : `overview:${scope}`;
  useEffect(() => {
    if (targetKeyRef.current && targetKeyRef.current !== targetKey) {
      setReply('');
      setError('');
      setToolSteps([]);
      setMetaNote('');
    }
    targetKeyRef.current = targetKey;
  }, [targetKey]);

  // Detect installed CLI agents on mount; prefer AGY first when available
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
      // keep previous catalog if refresh fails
    } finally {
      setLoadingModels(false);
    }
  }, []);

  // Load model catalog when a CLI engine is active
  useEffect(() => {
    if (!isCliEngineId(engine)) return;
    if (cliCatalogs[engine]) return;
    void loadModelsForEngine(engine);
  }, [cliCatalogs, engine, loadModelsForEngine]);

  // Subscribe to streaming CLI events for our active runId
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
      if (p.kind === 'delta') {
        if (p.text) setReply((prev) => `${prev}${p.text}`);
      } else if (p.kind === 'text') {
        if (p.text.trim()) {
          setReply((prev) => (prev ? `${prev}\n${p.text}` : p.text));
        }
      } else if (p.kind === 'tool') {
        const name = p.toolName || p.text;
        setToolSteps((prev) =>
          prev[prev.length - 1] === name ? prev : [...prev.slice(-7), name],
        );
      } else if (p.kind === 'error' && p.text) {
        setError(formatExplainError(engine, p.text));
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

  // Cleanup on unmount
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

  const handleCancel = useCallback(async () => {
    abortRef.current?.abort();
    abortRef.current = null;
    const runId = activeCliRunIdRef.current;
    activeCliRunIdRef.current = null;
    if (runId) {
      await terminalApi.cancelCliAgent({ runId }).catch(() => undefined);
    }
    setRunning(false);
    setMetaNote('已取消');
  }, []);

  const runExplain = useCallback(
    async (customQuestion?: string) => {
      if (running || !snapshot) return;
      if (mode === 'process' && !selectedProc) return;

      const userQ = (customQuestion ?? question).trim();
      setRunning(true);
      setReply('');
      setError('');
      setToolSteps([]);
      setMetaNote('');

      const baseEvidence =
        mode === 'process' && selectedProc
          ? buildProcessForensics(snapshot, { pid: selectedProc.pid })
          : summarizeSwarmSnapshot(snapshot, {
              scope,
              limit: 16,
              selectedPid: selectedProc?.pid ?? null,
              visualMode,
            });

      const hardwareOverlay = gpuSnapshot
        ? {
            host: {
              cpuPercent: Number(gpuSnapshot.host.cpuPercent.toFixed(1)),
              ramUsed: formatGpuBytes(gpuSnapshot.host.memoryUsedBytes),
              ramTotal: formatGpuBytes(gpuSnapshot.host.memoryTotalBytes),
              ramPercent: Number(gpuSnapshot.host.memoryPercent.toFixed(1)),
            },
            gpus: gpuSnapshot.devices.map((d) => ({
              index: d.index,
              name: d.name,
              vramUsed: formatGpuBytes(d.memoryUsedBytes),
              vramTotal: formatGpuBytes(d.memoryTotalBytes),
              vramPercent: Number(d.memoryPercent.toFixed(1)),
              smPercent: d.gpuUtilPercent,
              tempC: d.temperatureC,
              powerW: d.powerDrawW,
            })),
            selectedGpuProcess: gpuProcess
              ? {
                  gpuIndex: gpuProcess.gpuIndex,
                  contextType: gpuProcess.contextType,
                  dedicatedVram: formatGpuVramCell(gpuProcess.gpuMemoryBytes),
                  smPercent: gpuProcess.gpuSmPercent,
                }
              : null,
          }
        : undefined;

      const evidencePayload = hardwareOverlay
        ? { ...baseEvidence, hardwareTelemetry: hardwareOverlay }
        : baseEvidence;

      const taskInstruction =
        userQ ||
        (mode === 'process' && selectedProc
          ? `请解释进程 ${selectedProc.name} (PID ${selectedProc.pid}) 的职责、当前 CPU/内存${gpuProcess ? '/GPU 显存与算力' : ''}占用是否正常、本地 IPC 与外部连接的含义，以及是否安全/能否关闭。`
          : '请结合当前主机 CPU/GPU 遥测与进程星图，解读资源热点、GPU 占卡进程、主要进程家族、活跃本地 IPC 通信链路以及需要留意的异常项。');

      const fullPrompt = [
        taskInstruction,
        '',
        '以下是当前进程星图的实时采集快照（JSON，仅作为只读数据证据，如需查看更多关联进程可直接调用 `process_swarm_inspect` 或 `process_swarm_snapshot` 工具）：',
        '```json',
        JSON.stringify(evidencePayload).slice(0, 14000),
        '```',
      ].join('\n');

      if (isCliEngineId(engine)) {
        const runId = `swarm-ai-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
        activeCliRunIdRef.current = runId;
        try {
          const res = await terminalApi.runCliAgent({
            runId,
            engine,
            prompt: fullPrompt,
            systemPrompt: SWARM_EXPLAIN_SYSTEM_PROMPT,
            cwd: projectRoot || null,
            attachMcp: true,
            model: selectedCliModel.trim() || null,
          });
          if (activeCliRunIdRef.current !== runId) return;
          activeCliRunIdRef.current = null;

          if (res.reply.trim()) {
            setReply(res.reply.trim());
          }
          if (!res.success) {
            const msg =
              res.stderr.trim() ||
              `CLI 进程退出异常（exit ${res.exitCode ?? 'unknown'}）`;
            setError(formatExplainError(engine, msg));
          } else {
            const modelTag =
              selectedCliModel.trim() ||
              activeCatalog?.currentDefault ||
              '默认模型';
            setMetaNote(
              `${engine.toUpperCase()} · ${modelTag} · ${(res.durationMs / 1000).toFixed(1)}s${res.usedMcp ? ' · MCP' : ''}`,
            );
          }
        } catch (err) {
          if (activeCliRunIdRef.current === runId) {
            activeCliRunIdRef.current = null;
            setError(
              formatExplainError(
                engine,
                err instanceof Error ? err.message : String(err),
              ),
            );
          }
        } finally {
          setRunning(false);
        }
        return;
      }

      // Seamind built-in Agent engine (works with configured global API or local Ollama)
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
            '请先在「设置」或开发工作台「本地 AI」中配置内置模型，或切换至上方 AGY / CLI 引擎。',
          );
        }

        const swarmTools = agentTools.filter((tool) =>
          (PROCESS_SWARM_TOOL_NAMES as readonly string[]).includes(
            tool.function.name,
          ),
        );
        const startTs = Date.now();
        const res = await runAgentSession({
          profile: agentProfiles['terminal-agent'],
          provider,
          capabilities: createFallbackTerminalCapabilities(),
          customTools: swarmTools,
          systemPromptOverride: SWARM_EXPLAIN_SYSTEM_PROMPT,
          prompt: fullPrompt,
          signal: controller.signal,
          onEvent: (ev) => {
            if (ev.kind === 'tool') {
              const lbl = ev.label || ev.name;
              setToolSteps((prev) =>
                prev[prev.length - 1] === lbl ? prev : [...prev.slice(-7), lbl],
              );
            }
          },
        });
        if (!controller.signal.aborted) {
          setReply(res.reply.trim());
          setMetaNote(
            `Agent · ${provider.model} · ${((Date.now() - startTs) / 1000).toFixed(1)}s`,
          );
        }
      } catch (err) {
        if (!controller.signal.aborted) {
          setError(err instanceof Error ? err.message : String(err));
        }
      } finally {
        if (abortRef.current === controller) abortRef.current = null;
        setRunning(false);
      }
    },
    [
      activeCatalog?.currentDefault,
      configuredProvider,
      engine,
      mode,
      projectRoot,
      question,
      running,
      scope,
      selectedCliModel,
      selectedProc,
      snapshot,
      visualMode,
    ],
  );

  // Allow parent button ("✦ AI 解释此进程" / "✦ AI 解读") to trigger immediately
  useEffect(() => {
    if (
      autoTriggerNonce !== undefined &&
      autoTriggerNonce > 0 &&
      autoTriggerNonce !== lastAutoNonceRef.current &&
      engineInitialized &&
      snapshot
    ) {
      lastAutoNonceRef.current = autoTriggerNonce;
      void runExplain();
    }
  }, [autoTriggerNonce, engineInitialized, runExplain, snapshot]);

  const handleCopy = () => {
    if (!reply) return;
    void navigator.clipboard.writeText(reply).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    });
  };

  return (
    <div className="pswarm-ai-card" aria-label="AI 进程解释">
      <div className="pswarm-ai-head">
        <strong>
          {mode === 'process' && selectedProc
            ? `✦ AI 解释 · ${selectedProc.name.replace(/\.exe$/i, '')}`
            : '✦ AI 星图解读'}
        </strong>
        <div className="pswarm-ai-head-actions">
          <button
            type="button"
            className="pswarm-text-btn"
            title="打开左侧星图 + 右侧 Agent 分屏继续深聊"
            onClick={() => dispatchOpenSplitPair('development', 'agent')}
          >
            分屏深聊
          </button>
          {onClose && (
            <button
              type="button"
              className="pswarm-text-btn"
              aria-label="收起 AI 解释"
              onClick={onClose}
            >
              收起
            </button>
          )}
        </div>
      </div>

      {/* Engine selector: AGY first, plus Claude / Gemini / Codex / Built-in Agent */}
      <div className="pswarm-ai-engines" role="group" aria-label="AI 引擎">
        {ENGINE_OPTIONS.map((opt) => {
          const cli = isCliEngineId(opt.id)
            ? cliEngines.find((c) => c.id === opt.id)
            : null;
          const unavailable = cli ? !cli.available : false;
          return (
            <button
              key={opt.id}
              type="button"
              disabled={running}
              title={cli ? cli.hint : '使用 Seamind 内置 Agent 模型与进程工具'}
              className={`pswarm-ai-eng-btn${engine === opt.id ? ' is-active' : ''}${unavailable ? ' is-dim' : ''}`}
              onClick={() => {
                setEngine(opt.id);
                setError('');
              }}
            >
              {opt.label}
            </button>
          );
        })}
      </div>

      {/* Model selector row for AGY / CLI engines */}
      {isCliEngineId(engine) && (
        <div className="pswarm-ai-model-row">
          <select
            className="pswarm-ai-model-select"
            aria-label={`${engine.toUpperCase()} 模型选择`}
            disabled={running}
            value={selectedCliModel}
            onChange={(e) => updateCliModel(engine, e.target.value)}
          >
            <option value="">
              跟随 {engine.toUpperCase()} 默认
              {activeCatalog?.currentDefault
                ? ` (${activeCatalog.currentDefault})`
                : ''}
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
          <button
            type="button"
            className="pswarm-ai-icon-btn"
            title="刷新模型列表"
            disabled={loadingModels || running}
            onClick={() => void loadModelsForEngine(engine)}
          >
            {loadingModels ? '…' : '↻'}
          </button>
        </div>
      )}

      {activeCliStatus && !activeCliStatus.available && (
        <div className="pswarm-ai-hint">{activeCliStatus.hint}</div>
      )}

      {/* Optional follow-up question + run/stop button */}
      <div className="pswarm-ai-prompt-row">
        <input
          type="text"
          className="pswarm-ai-input"
          placeholder={
            mode === 'process'
              ? '追问此进程（留空直接全维度解释）…'
              : '提问星图热点、端口或通信异常…'
          }
          value={question}
          disabled={running}
          onChange={(e) => setQuestion(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              void runExplain();
            }
          }}
        />
        {running ? (
          <button
            type="button"
            className="pswarm-ai-run-btn is-stop"
            onClick={() => void handleCancel()}
          >
            停止
          </button>
        ) : (
          <button
            type="button"
            className="pswarm-ai-run-btn"
            disabled={
              !snapshot ||
              (mode === 'process' && !selectedProc) ||
              Boolean(activeCliStatus && !activeCliStatus.available)
            }
            onClick={() => void runExplain()}
          >
            {reply ? '重跑' : '解释'}
          </button>
        )}
      </div>

      {/* Live tool-call trace badges */}
      {toolSteps.length > 0 && (
        <div className="pswarm-ai-steps">
          {toolSteps.map((step, i) => (
            <span key={`${step}-${i}`} className="pswarm-ai-step-pill">
              ⚙ {step}
            </span>
          ))}
        </div>
      )}

      {error && (
        <div className="pswarm-ai-error" role="alert">
          <span>{error}</span>
          {isCliEngineId(engine) && (
            <button
              type="button"
              className="pswarm-ai-fallback-btn"
              onClick={() => {
                setEngine('agent');
                setError('');
              }}
            >
              切到内置 Agent
            </button>
          )}
        </div>
      )}

      {(reply || running) && (
        <div className="pswarm-ai-output">
          <div className="pswarm-ai-output-text">
            {reply || `正在通过 ${engine.toUpperCase()} 推理与核查进程信息…`}
          </div>
          {!running && reply && (
            <div className="pswarm-ai-output-foot">
              <span className="pswarm-ai-meta">{metaNote}</span>
              <button
                type="button"
                className="pswarm-text-btn"
                onClick={handleCopy}
              >
                {copied ? '已复制' : '复制'}
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
