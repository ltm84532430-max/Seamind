import { useEffect, useMemo, useRef, useState } from 'react';
import { isTauri } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { acceptChange, sourceFor, type StudioHost } from './bridge';
import {
  analyzePlanArchitecture,
  nextRecommendedNode,
  planMarkdown,
  type EngineeringPlan,
} from './model';
import { suggest } from './knowledge';
import {
  shareable,
  sensitive,
  validateProposals,
  type ChangeProposal,
} from './proposals';
import {
  terminalApi,
  type CliAgentStreamEvent,
  type CliEngineStatus,
  type CliModelsCatalog,
} from '../terminal-api';
import { TERMINAL_API_PRESETS } from '../terminal-agent-protocol';
import { agentApi } from '../../agent/agent-api';
import { AssistantMessageBlock } from '../agent/blocks/AssistantMessageBlock';
import { ENGINEERING_STUDIO_TOOL_NAMES } from '../../agent/tools/engineering-studio-tools';
import { CS408_TOOL_NAMES } from '../../agent/tools/cs408-tools';
import { agentToolDefinitionsNamed } from '../../agent/tools/registry';
import { withCliScope } from '../../agent/cli-scope';
import type { AgentCallEvent } from '../../agent/types';
import {
  ModelBrandIcon,
  RefreshSvg,
} from '../../workbench/doc-visual/DocVisualIcons';
import {
  formatCompactTierLabel,
  groupDocVisualCliModels,
  resolveModelBrandKind,
  splitModelDisplayParts,
  type DocVisualBrandKind,
} from '../../workbench/doc-visual/doc-visual-types';
import {
  IconCanvas,
  IconCheck,
  IconChevron,
  IconClose,
  IconCode,
  IconLayers,
  IconShieldCheck,
  IconSpark,
  IconStepForward,
  IconTarget,
  IconUndo,
} from './icons';

const actions = [
  '帮我理清思路',
  '帮我选择技术栈',
  '检查工程设计',
  '解释这个写法',
  '实现当前模块',
  '下一步做什么',
] as const;

type CliEngineId = 'agy' | 'gemini' | 'claude' | 'codex';
type StudioEngineMode = 'api' | `cli:${CliEngineId}`;

interface StudioApiPref {
  presetId: string;
  baseUrl: string;
  model: string;
}

const ENGINE_STORAGE_KEY = 'seamind.studio.agent.engine';
const LAST_CLI_STORAGE_KEY = 'seamind.studio.agent.lastCli';
const CLI_MODELS_STORAGE_KEY = 'seamind.studio.agent.cliModels';
const API_PREF_STORAGE_KEY = 'seamind.studio.agent.apiPref';

const CLI_ENGINE_OPTIONS: ReadonlyArray<{
  id: CliEngineId;
  shortLabel: string;
}> = [
  { id: 'agy', shortLabel: 'AGY' },
  { id: 'gemini', shortLabel: 'Gemini' },
  { id: 'claude', shortLabel: 'Claude' },
  { id: 'codex', shortLabel: 'Codex' },
];

const ORDERED_API_PRESETS = (() => {
  const custom = TERMINAL_API_PRESETS.find((p) => p.id === 'custom');
  const others = TERMINAL_API_PRESETS.filter((p) => p.id !== 'custom');
  return custom ? [custom, ...others] : TERMINAL_API_PRESETS;
})();

function shortApiPresetLabel(id: string, fallbackLabel: string): string {
  if (id === 'custom') return '全局';
  if (id === 'openai') return 'OpenAI';
  if (id === 'deepseek') return 'DeepSeek';
  if (id === 'ollama') return 'Ollama';
  return fallbackLabel;
}

const STUDIO_AND_CS408_TOOL_NAMES = [
  ...ENGINEERING_STUDIO_TOOL_NAMES,
  ...CS408_TOOL_NAMES,
] as const;

const CANVAS_MUTATION_TOOLS = new Set([
  'engineering_apply_blueprint',
  'engineering_mutate_nodes',
  'engineering_mutate_edges',
  'engineering_mutate_groups',
  'engineering_manage_plan',
  'engineering_layout_canvas',
]);

function readStoredEngine(): StudioEngineMode {
  try {
    const raw = localStorage.getItem(ENGINE_STORAGE_KEY);
    if (
      raw === 'api' ||
      raw === 'cli:agy' ||
      raw === 'cli:gemini' ||
      raw === 'cli:claude' ||
      raw === 'cli:codex'
    ) {
      return raw;
    }
  } catch {
    // ignore storage errors
  }
  return 'cli:agy';
}

function readStoredLastCli(): CliEngineId {
  try {
    const raw = localStorage.getItem(LAST_CLI_STORAGE_KEY);
    if (
      raw === 'agy' ||
      raw === 'gemini' ||
      raw === 'claude' ||
      raw === 'codex'
    ) {
      return raw;
    }
    const engine = readStoredEngine();
    if (engine.startsWith('cli:')) {
      return engine.slice(4) as CliEngineId;
    }
  } catch {
    // ignore storage errors
  }
  return 'agy';
}

function readStoredApiPref(): StudioApiPref {
  const defaults: StudioApiPref = {
    presetId: 'custom',
    baseUrl: '',
    model: '',
  };
  try {
    const raw = localStorage.getItem(API_PREF_STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<StudioApiPref>;
    return {
      presetId:
        typeof parsed.presetId === 'string' && parsed.presetId.trim()
          ? parsed.presetId.trim()
          : 'custom',
      baseUrl: typeof parsed.baseUrl === 'string' ? parsed.baseUrl : '',
      model: typeof parsed.model === 'string' ? parsed.model : '',
    };
  } catch {
    return defaults;
  }
}

function readStoredCliModels(): Record<CliEngineId, string> {
  const defaults: Record<CliEngineId, string> = {
    agy: '',
    gemini: '',
    claude: '',
    codex: '',
  };
  try {
    const raw = localStorage.getItem(CLI_MODELS_STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<Record<CliEngineId, string>>;
    return {
      agy: typeof parsed.agy === 'string' ? parsed.agy : '',
      gemini: typeof parsed.gemini === 'string' ? parsed.gemini : '',
      claude: typeof parsed.claude === 'string' ? parsed.claude : '',
      codex: typeof parsed.codex === 'string' ? parsed.codex : '',
    };
  } catch {
    return defaults;
  }
}

function ActionIcon({ name }: { name: (typeof actions)[number] }) {
  switch (name) {
    case '帮我理清思路':
      return <IconTarget size={13} />;
    case '帮我选择技术栈':
      return <IconLayers size={13} />;
    case '检查工程设计':
      return <IconShieldCheck size={13} />;
    case '解释这个写法':
      return <IconCode size={13} />;
    case '实现当前模块':
      return <IconSpark size={13} />;
    case '下一步做什么':
      return <IconStepForward size={13} />;
  }
}

interface ToolTraceEntry {
  id: string;
  name: string;
  label: string;
  status: 'running' | 'done' | 'error';
  summary?: string;
  durationMs?: number;
}

type Turn = {
  question: string;
  answer: string;
  engineLabel?: string;
  engineBrand?: DocVisualBrandKind;
  targetNodeId?: string;
  tools: ToolTraceEntry[];
  mutatedCanvas?: boolean;
};

function normalizeToolName(raw: string): string {
  // Strip MCP server prefix such as `mcp__seamind__` or `seamind_`
  const stripped = raw
    .replace(/^mcp__[^_]+__/, '')
    .replace(/^seamind_seamind_/, '')
    .replace(/^seamind_/, '');
  return stripped || raw;
}

function isCanvasMutationTool(rawName: string): boolean {
  return CANVAS_MUTATION_TOOLS.has(normalizeToolName(rawName));
}

function buildActionDirective(
  action: (typeof actions)[number],
  nodeTitle?: string,
): string {
  switch (action) {
    case '帮我理清思路':
      return '若用户要求设计架构图或流程图，请先读取 `engineering_get_plan`，再基于合理假设直接调用 `engineering_apply_blueprint` 将分层架构（带图标、语言分层标签、四向连线与白板分组框）落盘到工程画布并自动排版，同时写入关键选型；若用户只是泛泛询问需求，再列出关键追问并建议下一步。';
    case '帮我选择技术栈':
      return '请调用 `engineering_query_knowledge`（mode="suggest" 或 "languages"）对比候选技术栈与当前工程兼容性，如用户明确采用或需要落盘建议，调用 `engineering_manage_plan`（action="set_decisions"）写入技术决策与理由。';
    case '检查工程设计':
      return '请先调用 `engineering_analyze_architecture` 与 `engineering_get_plan` 检查循环依赖、孤立模块、职责过重和缺失验证环节；如用户同意顺手修复，可直接用 `engineering_mutate_nodes` / `engineering_mutate_edges` / `engineering_layout_canvas` 优化画布。';
    case '解释这个写法':
      return '请结合选中源码（可调用 `engineering_read_project_file`）和 `engineering_query_knowledge` 清晰讲解其底层机制、复杂度与设计模式，并给出可复用建议。';
    case '实现当前模块':
      return `请围绕${nodeTitle ? `「${nodeTitle}」` : '当前模块'}先调用 \`engineering_read_project_file\` 核对精确原文，然后调用 \`engineering_propose_code_changes\` 提交结构化逐文件 Diff 提案供用户确认（不得跳过工具直接宣称已改文件）。`;
    case '下一步做什么':
      return '请先调用 `engineering_analyze_architecture` 结合依赖拓扑和完成状态给出最优先推进的下一项模块，并用 `engineering_layout_canvas`（focusNodeId）高亮定位它。';
  }
}

function runOfflineAnalysis(
  action: (typeof actions)[number],
  plan: EngineeringPlan,
): { answer: string; targetNodeId?: string } {
  if (action === '检查工程设计') {
    const issues = analyzePlanArchitecture(plan);
    const done = plan.nodes.filter((n) => n.stage === '已完成').length;
    const header = `### 离线架构静态检查\n\n- **规模**：${plan.nodes.length} 个模块 · ${plan.edges.length} 条关系 · 已完成 ${done}/${plan.nodes.length}`;
    if (!plan.nodes.length) {
      return {
        answer:
          header +
          '\n\n当前方案尚未拆分模块。建议先填写需求目标，在「方案」栏点击「按方案拆分步骤」或一键载入内置案例。',
      };
    }
    if (!issues.length) {
      return {
        answer:
          header +
          '\n\n未检测到循环依赖、孤立模块或高扇出过重职责，当前模块分层与验证闭环完整。',
      };
    }
    const lines = issues.map(
      (item, idx) =>
        `${idx + 1}. **[${item.severity === 'error' ? '高风险' : item.severity === 'warn' ? '需关注' : '建议'}] ${item.title}** — ${item.detail}`,
    );
    return {
      answer: `${header}\n\n发现 **${issues.length}** 项架构提示：\n\n${lines.join('\n')}`,
      targetNodeId: issues[0].nodeIds[0],
    };
  }

  const suggestions = suggest(plan);
  const undecided = suggestions.filter(
    (s) => !plan.decisions[s.key] && !(plan.skipped ?? []).includes(s.key),
  );
  if (!plan.goal.trim()) {
    return {
      answer:
        '第一步建议先在「方案」栏写清核心需求与数据规模/协作模式等边界约束，再做技术选型或直接让 Agent 在画布绘制架构图。',
    };
  }
  if (!plan.nodes.length) {
    const pickHints = undecided
      .slice(0, 3)
      .map((s) => `**${s.key}**（建议 \`${s.pick}\`）`)
      .join('、');
    return {
      answer:
        (undecided.length
          ? `还有 ${undecided.length} 项技术选型待确认：${pickHints}。\n\n`
          : '') +
        '下一步：在「方案」栏点击「按方案拆分步骤」，或直接切换至本地 CLI / API 模型一键绘制画布蓝图。',
    };
  }
  const next = nextRecommendedNode(plan);
  if (!next) {
    return {
      answer:
        '当前所有工程模块都已标记为 **已完成**。建议复核单元测试覆盖率，或导出 Markdown 架构文档沉淀经验。',
    };
  }
  return {
    answer: `### 推荐优先推进：「${next.node.title}」\n\n- **分层**：${next.node.group} · **状态**：${next.node.stage}\n- **原因**：${next.reason}${
      undecided.length
        ? `\n- **待定选型**：${undecided.map((u) => u.key).join('、')}（如不需要可直接跳过）`
        : ''
    }`,
    targetNodeId: next.node.id,
  };
}

export default function AgentPanel({
  plan,
  host,
  context,
  clear,
  selected,
  addStep,
  draftPrompt,
  onConsumeDraftPrompt,
  onSelectNode,
  onOpenCanvas,
  canUndo,
  onUndo,
  incomingProposals,
  onConsumeIncomingProposals,
}: {
  plan: EngineeringPlan;
  host: StudioHost;
  context: string[];
  clear: () => void;
  selected: string;
  addStep: (title: string, note: string) => void;
  draftPrompt?: string;
  onConsumeDraftPrompt?: () => void;
  onSelectNode?: (id: string) => void;
  onOpenCanvas?: () => void;
  canUndo?: boolean;
  onUndo?: () => void;
  incomingProposals?: {
    id: number;
    summary: string;
    files: ChangeProposal[];
  } | null;
  onConsumeIncomingProposals?: () => void;
}) {
  const [action, setAction] = useState<(typeof actions)[number]>(actions[0]);
  const [engineMode, setEngineMode] =
    useState<StudioEngineMode>(readStoredEngine);
  const [lastCliId, setLastCliId] = useState<CliEngineId>(readStoredLastCli);
  const [cliEngines, setCliEngines] = useState<CliEngineStatus[]>([]);
  const [cliLoaded, setCliLoaded] = useState(false);
  const [cliCatalogs, setCliCatalogs] = useState<
    Partial<Record<CliEngineId, CliModelsCatalog>>
  >({});
  const [cliModels, setCliModels] =
    useState<Record<CliEngineId, string>>(readStoredCliModels);
  const [cliModelsLoading, setCliModelsLoading] = useState(false);
  const [apiPref, setApiPref] = useState<StudioApiPref>(readStoredApiPref);
  const [apiModels, setApiModels] = useState<string[]>([]);
  const [loadingApiModels, setLoadingApiModels] = useState(false);
  const [modelDrawerOpen, setModelDrawerOpen] = useState(false);

  const [input, setInput] = useState('');
  const [turns, setTurns] = useState<Turn[]>([]);
  const [paths, setPaths] = useState<string[]>([]);
  const [selection, setSelection] = useState(false);
  const [include, setInclude] = useState(true);
  const [changes, setChanges] = useState<ChangeProposal[]>([]);
  const [openDiffs, setOpenDiffs] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState(false);
  const [livePhase, setLivePhase] = useState('');
  const [liveStreamText, setLiveStreamText] = useState('');
  const [liveTools, setLiveTools] = useState<ToolTraceEntry[]>([]);
  const [applying, setApplying] = useState('');
  const [error, setError] = useState('');

  const modelStackRef = useRef<HTMLDivElement | null>(null);
  const run = useRef<AbortController | null>(null);
  const activeCliRunIdRef = useRef<string | null>(null);
  const liveToolsRef = useRef<ToolTraceEntry[]>([]);
  const liveStreamTextRef = useRef('');
  const mounted = useRef(true);

  const activeCliId: CliEngineId | null = engineMode.startsWith('cli:')
    ? (engineMode.slice(4) as CliEngineId)
    : null;
  const channelKind: 'cli' | 'api' = activeCliId ? 'cli' : 'api';

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      run.current?.abort();
      if (activeCliRunIdRef.current) {
        void terminalApi
          .cancelCliAgent({ runId: activeCliRunIdRef.current })
          .catch(() => undefined);
      }
    };
  }, []);

  // Probe available local CLIs on mount
  useEffect(() => {
    if (!isTauri()) {
      setCliLoaded(true);
      return;
    }
    let alive = true;
    terminalApi
      .detectCliAgents()
      .then((list) => {
        if (!alive) return;
        setCliEngines(list);
        setCliLoaded(true);
        if (activeCliId) {
          const currentOk = list.some(
            (e) => e.id === activeCliId && e.available,
          );
          if (!currentOk) {
            const firstAvail = list.find(
              (e) =>
                e.available &&
                CLI_ENGINE_OPTIONS.some((opt) => opt.id === e.id),
            );
            if (firstAvail) {
              selectEngine(`cli:${firstAvail.id as CliEngineId}`);
            } else if (
              host.provider?.model.trim() &&
              host.provider.baseUrl.trim()
            ) {
              selectEngine('api');
            }
          }
        }
      })
      .catch(() => {
        if (alive) {
          setCliEngines([]);
          setCliLoaded(true);
        }
      });
    return () => {
      alive = false;
    };
  }, []);

  // Close inline model drawer on outside click or Escape
  useEffect(() => {
    if (!modelDrawerOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (
        modelStackRef.current &&
        target &&
        !modelStackRef.current.contains(target)
      ) {
        setModelDrawerOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setModelDrawerOpen(false);
      }
    };
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [modelDrawerOpen]);

  // Load model catalog for selected CLI engine
  useEffect(() => {
    if (!activeCliId || !isTauri()) return;
    if (cliCatalogs[activeCliId]) return;
    let alive = true;
    setCliModelsLoading(true);
    terminalApi
      .listCliAgentModels({ engine: activeCliId })
      .then((catalog) => {
        if (alive) {
          setCliCatalogs((prev) => ({ ...prev, [activeCliId]: catalog }));
        }
      })
      .catch(() => undefined)
      .finally(() => {
        if (alive) setCliModelsLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [activeCliId, cliCatalogs]);

  // Subscribe to live CLI streaming events while mounted
  useEffect(() => {
    if (!isTauri()) return;
    let alive = true;
    let unlisten: (() => void) | undefined;
    void listen<CliAgentStreamEvent>('seamind-cli-agent-event', (event) => {
      if (!alive) return;
      const payload = event.payload;
      if (
        !activeCliRunIdRef.current ||
        payload.runId !== activeCliRunIdRef.current
      ) {
        return;
      }
      if (payload.kind === 'delta') {
        liveStreamTextRef.current += payload.text;
        setLiveStreamText(liveStreamTextRef.current);
        setLivePhase('正在输出说明…');
      } else if (payload.kind === 'text') {
        if (payload.text.trim()) {
          liveStreamTextRef.current = liveStreamTextRef.current
            ? `${liveStreamTextRef.current}\n${payload.text}`
            : payload.text;
          setLiveStreamText(liveStreamTextRef.current);
        }
      } else if (payload.kind === 'tool') {
        const cleanName = normalizeToolName(payload.toolName || 'tool');
        const isDone = payload.text.startsWith('完成工具');
        setLivePhase(payload.text);
        setLiveTools((prev) => {
          const next = [...prev];
          const existingIdx = next.findIndex(
            (t) => t.name === cleanName && t.status === 'running',
          );
          if (isDone && existingIdx >= 0) {
            next[existingIdx] = {
              ...next[existingIdx]!,
              status: 'done',
              summary: '已完成',
            };
          } else if (!isDone) {
            next.push({
              id: `${cleanName}-${next.length}`,
              name: cleanName,
              label: cleanName,
              status: 'running',
            });
          } else {
            next.push({
              id: `${cleanName}-${next.length}`,
              name: cleanName,
              label: cleanName,
              status: 'done',
            });
          }
          liveToolsRef.current = next;
          return next;
        });
      } else if (payload.kind === 'status' && payload.text.trim()) {
        setLivePhase(payload.text.trim());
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
  }, []);

  useEffect(() => {
    if (draftPrompt && draftPrompt.trim()) {
      setInput(draftPrompt);
      onConsumeDraftPrompt?.();
    }
  }, [draftPrompt, onConsumeDraftPrompt]);

  // Receive code proposals submitted via `engineering_propose_code_changes` tool (API or CLI MCP)
  useEffect(() => {
    if (!incomingProposals) return;
    setChanges(incomingProposals.files);
    setOpenDiffs({});
    onConsumeIncomingProposals?.();
  }, [incomingProposals, onConsumeIncomingProposals]);

  function selectEngine(next: StudioEngineMode) {
    setEngineMode(next);
    setModelDrawerOpen(false);
    setError('');
    try {
      localStorage.setItem(ENGINE_STORAGE_KEY, next);
      if (next.startsWith('cli:')) {
        const cid = next.slice(4) as CliEngineId;
        setLastCliId(cid);
        localStorage.setItem(LAST_CLI_STORAGE_KEY, cid);
      }
    } catch {
      // ignore
    }
  }

  function switchChannel(kind: 'cli' | 'api') {
    if (kind === 'api') {
      selectEngine('api');
    } else {
      selectEngine(`cli:${lastCliId}`);
    }
  }

  function updateApiPref(patch: Partial<StudioApiPref>) {
    setApiPref((prev) => {
      const next = { ...prev, ...patch };
      try {
        localStorage.setItem(API_PREF_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  }

  function selectCliModel(cliId: CliEngineId, model: string) {
    setCliModels((prev) => {
      const next = { ...prev, [cliId]: model };
      try {
        localStorage.setItem(CLI_MODELS_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  }

  const node = plan.nodes.find((n) => n.id === selected);
  const pending = changes.filter((c) => c.status === 'pending');
  const acceptedCount = changes.filter((c) => c.status === 'accepted').length;
  const skippedCount = changes.filter((c) => c.status === 'skipped').length;
  const files = Object.values(host.files).filter(
    (f) => !f.isBinary && !f.truncated && shareable(f.relativePath),
  );

  const activeCliStatus = useMemo(
    () =>
      activeCliId
        ? (cliEngines.find((c) => c.id === activeCliId) ?? null)
        : null,
    [activeCliId, cliEngines],
  );
  const activeCliCatalog = activeCliId ? cliCatalogs[activeCliId] : undefined;
  const selectedCliModel = activeCliId ? (cliModels[activeCliId] ?? '') : '';

  const cliFamilyGroups = useMemo(
    () =>
      activeCliId
        ? groupDocVisualCliModels(
            activeCliCatalog?.options,
            activeCliCatalog?.models,
            activeCliId,
          )
        : [],
    [activeCliCatalog, activeCliId],
  );

  const engineBrand: DocVisualBrandKind = activeCliId
    ? resolveModelBrandKind(activeCliId, 'agy')
    : resolveModelBrandKind(apiPref.presetId, 'custom');

  const matchedCliOption =
    activeCliId && selectedCliModel
      ? activeCliCatalog?.options.find(
          (opt) =>
            opt.id.toLowerCase() === selectedCliModel.toLowerCase() ||
            opt.label.toLowerCase() === selectedCliModel.toLowerCase(),
        )
      : undefined;

  const activeCliDisplay = useMemo(() => {
    if (!activeCliId) {
      return {
        isDefault: true,
        family: '',
        tier: null as string | null,
        brand: 'custom' as DocVisualBrandKind,
      };
    }
    if (matchedCliOption) {
      const parsed = splitModelDisplayParts(
        matchedCliOption.label || matchedCliOption.id,
      );
      const family = matchedCliOption.family?.trim() || parsed.family;
      const tier = matchedCliOption.tier?.trim() || parsed.tier;
      return {
        isDefault: false,
        family,
        tier,
        brand: resolveModelBrandKind(family, engineBrand),
      };
    }
    if (selectedCliModel.trim()) {
      const parsed = splitModelDisplayParts(selectedCliModel);
      return {
        isDefault: false,
        family: parsed.family,
        tier: parsed.tier,
        brand: resolveModelBrandKind(parsed.family, engineBrand),
      };
    }
    if (activeCliCatalog?.currentDefault) {
      const parsed = splitModelDisplayParts(activeCliCatalog.currentDefault);
      return {
        isDefault: true,
        family: parsed.family,
        tier: parsed.tier,
        brand: resolveModelBrandKind(parsed.family, engineBrand),
      };
    }
    return {
      isDefault: true,
      family: cliModelsLoading ? '扫描模型中…' : '跟随引擎默认',
      tier: null as string | null,
      brand: engineBrand,
    };
  }, [
    activeCliId,
    matchedCliOption,
    selectedCliModel,
    activeCliCatalog?.currentDefault,
    cliModelsLoading,
    engineBrand,
  ]);

  const effectiveApiBaseUrl =
    apiPref.presetId === 'custom'
      ? apiPref.baseUrl.trim() || host.provider?.baseUrl.trim() || ''
      : (TERMINAL_API_PRESETS.find((p) => p.id === apiPref.presetId)?.baseUrl ??
        apiPref.baseUrl.trim() ??
        host.provider?.baseUrl.trim() ??
        '');

  const effectiveApiModel =
    apiPref.model.trim() ||
    (apiPref.presetId === 'custom'
      ? host.provider?.model.trim() || ''
      : (TERMINAL_API_PRESETS.find((p) => p.id === apiPref.presetId)
          ?.defaultModel ??
        host.provider?.model.trim() ??
        ''));

  const apiModelBrand = resolveModelBrandKind(
    effectiveApiModel,
    resolveModelBrandKind(apiPref.presetId, 'custom'),
  );

  const apiReady = Boolean(effectiveApiBaseUrl && effectiveApiModel);
  const cliReady = Boolean(activeCliId && activeCliStatus?.available);
  const engineReady = activeCliId ? cliReady : apiReady;
  const offlineSupported =
    action === '检查工程设计' || action === '下一步做什么';

  async function handleFetchApiModels() {
    if (!effectiveApiBaseUrl) return;
    setLoadingApiModels(true);
    try {
      const models = await agentApi.listProviderModels({
        baseUrl: effectiveApiBaseUrl,
      });
      setApiModels(models);
      if (models.length > 0) {
        if (!apiPref.model.trim()) {
          updateApiPref({ model: models[0] });
        }
        setModelDrawerOpen(true);
      }
    } catch {
      setApiModels([]);
    } finally {
      setLoadingApiModels(false);
    }
  }

  function abortCurrentRun() {
    run.current?.abort();
    if (activeCliRunIdRef.current) {
      const rid = activeCliRunIdRef.current;
      activeCliRunIdRef.current = null;
      void terminalApi.cancelCliAgent({ runId: rid }).catch(() => undefined);
    }
  }

  async function submit() {
    if (busy || applying || pending.length) return;
    if (!engineReady) {
      if (!offlineSupported) return;
      const instruction = action + (input.trim() ? ' — ' + input.trim() : '');
      const local = runOfflineAnalysis(action, plan);
      setTurns((prev) => [
        ...prev,
        {
          question: instruction,
          answer: local.answer,
          engineLabel: '离线诊断',
          targetNodeId: local.targetNodeId,
          tools: [],
        },
      ]);
      setInput('');
      return;
    }

    const controller = new AbortController();
    run.current = controller;
    liveToolsRef.current = [];
    liveStreamTextRef.current = '';
    setLiveTools([]);
    setLiveStreamText('');
    setLivePhase(
      activeCliId
        ? `正在启动 ${activeCliId.toUpperCase()} CLI…`
        : '思考与规划中…',
    );
    setBusy(true);
    setError('');

    try {
      const sources = paths.map((path) => sourceFor(host, path, selection));
      const instruction = action + (input.trim() ? ' — ' + input.trim() : '');
      const directive = buildActionDirective(action, node?.title);

      const parts = [instruction, `操作指引：${directive}`, ...context];
      if (include) {
        parts.push(
          `当前工程方案摘要（完整最新拓扑也可随时调用 engineering_get_plan 获取）：\n${planMarkdown(plan)}`,
          node ? `当前选中模块：${node.title} (id=${node.id})` : '',
        );
      }
      if (offlineSupported) {
        parts.push(
          '静态拓扑分析基线：\n' + runOfflineAnalysis(action, plan).answer,
        );
      }
      parts.push(...sources.map((s) => '文件 ' + s.path + '\n' + s.text));
      const prompt = parts.filter(Boolean).join('\n\n');
      if (prompt.length > 48000) {
        throw Error('上下文超过 48000 字，请只选相关文件或选区。');
      }
      if (sensitive(prompt)) {
        throw Error('可能包含凭据，请检查发送内容。');
      }

      const { agentProfiles, runAgentSession } =
        await import('../../agent/runtime');
      const studioProfile = agentProfiles['engineering-studio'];

      if (activeCliId) {
        // ── Headless Local CLI Execution with Scoped Seamind MCP ──────────
        const runId = 'studio-cli-' + crypto.randomUUID();
        activeCliRunIdRef.current = runId;
        const cliResult = await withCliScope(
          runId,
          STUDIO_AND_CS408_TOOL_NAMES,
          null,
          (mcpTools) =>
            terminalApi.runCliAgent({
              runId,
              engine: activeCliId,
              prompt,
              systemPrompt: studioProfile.systemPrompt,
              cwd: host.root || null,
              attachMcp: true,
              mcpTools,
              model: selectedCliModel || null,
            }),
        );
        if (controller.signal.aborted) return;
        const finalTools = liveToolsRef.current.map((t) =>
          t.status === 'running' ? { ...t, status: 'done' as const } : t,
        );
        const mutatedCanvas = finalTools.some((t) =>
          isCanvasMutationTool(t.name),
        );
        const replyText =
          cliResult.reply.trim() ||
          liveStreamTextRef.current.trim() ||
          (mutatedCanvas ? '已通过工程画布工具完成更新。' : '');

        if (!cliResult.success && !replyText) {
          throw Error(
            cliResult.stderr || `${activeCliId.toUpperCase()} CLI 执行失败。`,
          );
        }

        setTurns((prev) => [
          ...prev,
          {
            question: instruction,
            answer:
              replyText +
              (!cliResult.success && cliResult.stderr
                ? `\n\n> ⚠️ ${cliResult.stderr.slice(0, 300)}`
                : ''),
            engineLabel: `${activeCliDisplay.family || activeCliId.toUpperCase()}${activeCliDisplay.tier ? ` · ${formatCompactTierLabel(activeCliDisplay.tier)}` : ''}`,
            engineBrand: activeCliDisplay.brand,
            tools: finalTools,
            mutatedCanvas,
          },
        ]);
        setInput('');
      } else {
        // ── Built-in API Model Execution with Native Engineering Tools ────
        const { createFallbackTerminalCapabilities } =
          await import('../../agent/tools/terminal-bridge');
        if (controller.signal.aborted) return;
        const tools = agentToolDefinitionsNamed(STUDIO_AND_CS408_TOOL_NAMES);

        const onEvent = (ev: AgentCallEvent) => {
          if (!mounted.current || controller.signal.aborted) return;
          if (ev.kind === 'model') {
            if (ev.status === 'running') {
              setLivePhase(`第 ${ev.round} 轮模型推理中…`);
            }
            return;
          }
          if (ev.status === 'running') {
            setLivePhase(`调用工具: ${ev.label || ev.name}`);
            setLiveTools((prev) => {
              const next: ToolTraceEntry[] = [
                ...prev.filter((item) => item.id !== ev.id),
                {
                  id: ev.id,
                  name: ev.name,
                  label: ev.label || ev.name,
                  status: 'running',
                },
              ];
              liveToolsRef.current = next;
              return next;
            });
          } else {
            setLivePhase(
              ev.status === 'failed'
                ? `工具异常: ${ev.label || ev.name}`
                : `已完成: ${ev.label || ev.name}`,
            );
            setLiveTools((prev) => {
              const exists = prev.some((item) => item.id === ev.id);
              const entry: ToolTraceEntry = {
                id: ev.id,
                name: ev.name,
                label: ev.label || ev.name,
                status: ev.status === 'failed' ? 'error' : 'done',
                summary: ev.summary || ev.errorDetail,
                durationMs: ev.durationMs,
              };
              const next = exists
                ? prev.map((item) => (item.id === ev.id ? entry : item))
                : [...prev, entry];
              liveToolsRef.current = next;
              return next;
            });
          }
        };

        const result = await runAgentSession({
          profile: studioProfile,
          provider: {
            baseUrl: effectiveApiBaseUrl,
            model: effectiveApiModel,
          },
          capabilities: createFallbackTerminalCapabilities(),
          customTools: tools,
          signal: controller.signal,
          prompt,
          history: turns.slice(-4).flatMap((t) => [
            { role: 'user' as const, content: t.question },
            { role: 'assistant' as const, content: t.answer },
          ]),
          onEvent,
        });
        if (controller.signal.aborted) return;

        const finalTools = liveToolsRef.current;
        const mutatedCanvas = finalTools.some((t) =>
          isCanvasMutationTool(t.name),
        );
        let finalAnswer = result.reply;

        // Backwards-compatible safety net: if model returned raw proposal JSON in text without calling tool
        if (
          action === '实现当前模块' &&
          !finalTools.some(
            (t) =>
              normalizeToolName(t.name) === 'engineering_propose_code_changes',
          ) &&
          result.reply.trim().startsWith('{')
        ) {
          try {
            const fallbackParsed = validateProposals(result.reply, sources);
            if (fallbackParsed.files.length) {
              setChanges(fallbackParsed.files);
              setOpenDiffs({});
              finalAnswer =
                fallbackParsed.summary || '已返回文件建议，请逐文件确认差异。';
            }
          } catch {
            // keep normal markdown answer
          }
        }

        setTurns((prev) => [
          ...prev,
          {
            question: instruction,
            answer:
              finalAnswer ||
              (mutatedCanvas
                ? '已通过工具更新工程画布，可随时按 Ctrl+Z 撤销。'
                : '已完成分析。'),
            engineLabel: effectiveApiModel || 'API',
            engineBrand: apiModelBrand,
            tools: finalTools,
            mutatedCanvas,
          },
        ]);
        setInput('');
      }
    } catch (err) {
      if (!controller.signal.aborted) {
        setError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      activeCliRunIdRef.current = null;
      if (mounted.current) {
        setBusy(false);
        setLivePhase('');
        setLiveStreamText('');
        setLiveTools([]);
        run.current = null;
      }
    }
  }

  function mark(c: ChangeProposal, status: ChangeProposal['status']) {
    setChanges((list) =>
      list.map((item) => (item === c ? { ...item, status } : item)),
    );
  }

  async function apply(c: ChangeProposal) {
    setError('');
    setApplying(c.path);
    try {
      await acceptChange(host, c);
      mark(c, 'accepted');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setApplying('');
    }
  }

  const totalCliVariants = cliFamilyGroups.reduce(
    (sum, group) => sum + group.variants.length,
    0,
  );

  return (
    <div className="es-stack" data-es-drop="agent">
      <div className="es-line es-sec-head">
        <strong className="es-grow">Agent 工程助手</strong>
        <span
          className="es-count-pill"
          title="已接入工程画布与 408 全套仿真受控工具"
        >
          {STUDIO_AND_CS408_TOOL_NAMES.length} 工具
        </span>
        <div className="es-channel-switch" role="tablist" aria-label="模型通道">
          <button
            type="button"
            role="tab"
            aria-selected={channelKind === 'cli'}
            className={
              'es-channel-btn' + (channelKind === 'cli' ? ' is-active' : '')
            }
            disabled={busy}
            onClick={() => switchChannel('cli')}
          >
            CLI
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={channelKind === 'api'}
            className={
              'es-channel-btn' + (channelKind === 'api' ? ' is-active' : '')
            }
            disabled={busy}
            onClick={() => switchChannel('api')}
          >
            API
          </button>
        </div>
        <button
          type="button"
          className="es-chip-btn"
          disabled={busy || !!applying}
          onClick={() => {
            setTurns([]);
            setChanges([]);
            setOpenDiffs({});
            setError('');
            setPaths([]);
            clear();
          }}
        >
          清空
        </button>
      </div>

      {/* Stacked Engine Dock + Collapsible Model Family Matrix (mirrors Knowledge Base UI) */}
      <section
        ref={modelStackRef}
        className="es-model-stack"
        aria-label="引擎与模型选择"
      >
        {channelKind === 'cli' && activeCliId ? (
          <>
            <div
              className="es-engine-dock"
              role="radiogroup"
              aria-label="本机 CLI 引擎"
            >
              {CLI_ENGINE_OPTIONS.map((opt) => {
                const st = cliEngines.find((c) => c.id === opt.id);
                const available = Boolean(st?.available);
                const probing = !cliLoaded;
                const active = activeCliId === opt.id;
                const brand = resolveModelBrandKind(opt.id, 'agy');
                return (
                  <button
                    key={opt.id}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    disabled={busy || (!probing && !available)}
                    className={
                      'es-engine-tab' +
                      (active ? ' is-active' : '') +
                      (!probing && !available ? ' is-unavailable' : '') +
                      (probing ? ' is-probing' : '')
                    }
                    title={
                      available
                        ? st?.path
                          ? `${st.label} · ${st.path}`
                          : st?.label || `使用本机 ${opt.shortLabel} CLI + MCP`
                        : st?.hint || `${opt.shortLabel} · 未安装或未检测到`
                    }
                    onClick={() => selectEngine(`cli:${opt.id}`)}
                  >
                    <ModelBrandIcon brand={brand} size={13} />
                    <span className="es-engine-tab-label">
                      {opt.shortLabel}
                    </span>
                    <span
                      className={
                        'es-engine-sq' + (available ? ' is-ready' : '')
                      }
                      aria-hidden="true"
                    />
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              className={
                'es-model-trigger' + (modelDrawerOpen ? ' is-open' : '')
              }
              disabled={busy || !cliReady}
              aria-expanded={modelDrawerOpen}
              onClick={() => setModelDrawerOpen((v) => !v)}
            >
              <span className="es-model-trigger-main">
                <span className="es-model-brand-badge">
                  <ModelBrandIcon brand={activeCliDisplay.brand} size={13} />
                </span>
                <span
                  className="es-model-trigger-name"
                  title={activeCliDisplay.family}
                >
                  {activeCliDisplay.family}
                </span>
                {activeCliDisplay.tier && (
                  <span className="es-tier-badge">
                    {formatCompactTierLabel(activeCliDisplay.tier)}
                  </span>
                )}
                {activeCliDisplay.isDefault &&
                  activeCliCatalog?.currentDefault && (
                    <span className="es-default-tag">默认</span>
                  )}
              </span>

              <span className="es-model-trigger-meta">
                {!cliReady ? (
                  <span className="es-status-chip is-warn">未安装</span>
                ) : cliModelsLoading ? (
                  <span className="es-count-chip">扫描中</span>
                ) : totalCliVariants > 0 ? (
                  <span
                    className="es-count-chip is-mcp"
                    title="Seamind MCP 已就绪"
                  >
                    <span className="es-mcp-dot" aria-hidden="true" />
                    {cliFamilyGroups.length} 族
                  </span>
                ) : (
                  <span className="es-status-chip is-good">MCP</span>
                )}
                <IconChevron
                  size={12}
                  className={
                    'es-model-chevron' + (modelDrawerOpen ? ' is-open' : '')
                  }
                />
              </span>
            </button>

            {modelDrawerOpen && (
              <div
                className="es-model-drawer"
                role="listbox"
                aria-label="选择模型家族与档位"
              >
                <button
                  type="button"
                  role="option"
                  aria-selected={!selectedCliModel}
                  className={
                    'es-model-default-row' +
                    (!selectedCliModel ? ' is-active' : '')
                  }
                  onClick={() => {
                    selectCliModel(activeCliId, '');
                    setModelDrawerOpen(false);
                  }}
                >
                  <span className="es-family-left">
                    <ModelBrandIcon brand={engineBrand} size={13} />
                    <span className="es-family-name">跟随引擎默认</span>
                  </span>
                  <span className="es-default-right">
                    {activeCliCatalog?.currentDefault && (
                      <span className="es-default-sub">
                        {activeCliCatalog.currentDefault}
                      </span>
                    )}
                    {!selectedCliModel && <IconCheck size={12} />}
                  </span>
                </button>

                {cliFamilyGroups.length > 0 ? (
                  <div className="es-family-list">
                    {cliFamilyGroups.map((group) => {
                      const groupActive = group.variants.some(
                        (v) =>
                          v.id.toLowerCase() === selectedCliModel.toLowerCase(),
                      );
                      const hasTiers =
                        group.variants.length > 1 ||
                        Boolean(group.variants[0]?.tier);

                      return (
                        <div
                          key={group.family}
                          className={
                            'es-family-row' + (groupActive ? ' is-active' : '')
                          }
                        >
                          <button
                            type="button"
                            className="es-family-name-btn"
                            title={`选择 ${group.defaultVariant.label}`}
                            onClick={() => {
                              selectCliModel(
                                activeCliId,
                                group.defaultVariant.id,
                              );
                              setModelDrawerOpen(false);
                            }}
                          >
                            <ModelBrandIcon brand={group.brand} size={13} />
                            <span className="es-family-name">
                              {group.family}
                            </span>
                          </button>

                          {hasTiers ? (
                            <div className="es-tier-group">
                              {group.variants.map((variant) => {
                                const isPicked =
                                  variant.id.toLowerCase() ===
                                  selectedCliModel.toLowerCase();
                                const tierText =
                                  formatCompactTierLabel(variant.tier) || 'Std';
                                return (
                                  <button
                                    key={variant.id}
                                    type="button"
                                    role="option"
                                    aria-selected={isPicked}
                                    className={
                                      'es-tier-pill' +
                                      (isPicked ? ' is-active' : '')
                                    }
                                    title={variant.label}
                                    onClick={() => {
                                      selectCliModel(activeCliId, variant.id);
                                      setModelDrawerOpen(false);
                                    }}
                                  >
                                    {tierText}
                                  </button>
                                );
                              })}
                            </div>
                          ) : (
                            <button
                              type="button"
                              role="option"
                              aria-selected={groupActive}
                              className="es-single-check-btn"
                              onClick={() => {
                                selectCliModel(
                                  activeCliId,
                                  group.defaultVariant.id,
                                );
                                setModelDrawerOpen(false);
                              }}
                            >
                              {groupActive && <IconCheck size={12} />}
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div className="es-drawer-empty">
                    {cliModelsLoading
                      ? '正在加载可用模型列表…'
                      : '该引擎未返回独立模型列表，将直接使用引擎默认模型'}
                  </div>
                )}
              </div>
            )}
          </>
        ) : (
          <>
            <div
              className="es-engine-dock is-api"
              role="radiogroup"
              aria-label="API 服务商"
            >
              {ORDERED_API_PRESETS.map((preset) => {
                const active = apiPref.presetId === preset.id;
                const brand = resolveModelBrandKind(preset.id, 'custom');
                return (
                  <button
                    key={preset.id}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    disabled={busy}
                    className={'es-engine-tab' + (active ? ' is-active' : '')}
                    title={preset.label}
                    onClick={() => {
                      updateApiPref({
                        presetId: preset.id,
                        baseUrl: preset.baseUrl,
                        model: preset.defaultModel,
                      });
                      setApiModels([]);
                      setModelDrawerOpen(false);
                    }}
                  >
                    <ModelBrandIcon brand={brand} size={13} />
                    <span className="es-engine-tab-label">
                      {shortApiPresetLabel(preset.id, preset.label)}
                    </span>
                  </button>
                );
              })}
              <button
                type="button"
                className={
                  'es-api-refresh-btn' +
                  (loadingApiModels ? ' is-spinning' : '')
                }
                disabled={busy || loadingApiModels || !effectiveApiBaseUrl}
                title="拉取该接口的可用模型列表"
                aria-label="拉取可用模型"
                onClick={() => void handleFetchApiModels()}
              >
                <RefreshSvg size={12} />
              </button>
            </div>

            <div className="es-api-model-bar">
              <span className="es-model-brand-badge">
                <ModelBrandIcon brand={apiModelBrand} size={13} />
              </span>
              <input
                type="text"
                className="es-api-input"
                aria-label="API 模型名称"
                placeholder="输入模型名，如 gpt-4o / deepseek-chat"
                value={apiPref.model || effectiveApiModel}
                disabled={busy}
                onChange={(ev) => updateApiPref({ model: ev.target.value })}
              />
              {apiModels.length > 0 ? (
                <button
                  type="button"
                  className={
                    'es-api-list-toggle' + (modelDrawerOpen ? ' is-open' : '')
                  }
                  disabled={busy}
                  onClick={() => setModelDrawerOpen((v) => !v)}
                >
                  <span>{apiModels.length}</span>
                  <IconChevron
                    size={11}
                    className={
                      'es-model-chevron' + (modelDrawerOpen ? ' is-open' : '')
                    }
                  />
                </button>
              ) : (
                <span
                  className={
                    'es-status-chip ' + (apiReady ? 'is-good' : 'is-warn')
                  }
                >
                  {apiReady ? '就绪' : '未配置'}
                </span>
              )}
            </div>

            {modelDrawerOpen && apiModels.length > 0 && (
              <div className="es-model-drawer" role="listbox">
                <div className="es-family-list">
                  {apiModels.map((modelName) => {
                    const isPicked = effectiveApiModel === modelName;
                    const brand = resolveModelBrandKind(
                      modelName,
                      resolveModelBrandKind(apiPref.presetId, 'custom'),
                    );
                    return (
                      <button
                        key={modelName}
                        type="button"
                        role="option"
                        aria-selected={isPicked}
                        className={
                          'es-api-option-row' + (isPicked ? ' is-active' : '')
                        }
                        onClick={() => {
                          updateApiPref({ model: modelName });
                          setModelDrawerOpen(false);
                        }}
                      >
                        <span className="es-family-left">
                          <ModelBrandIcon brand={brand} size={13} />
                          <span className="es-api-option-name">
                            {modelName}
                          </span>
                        </span>
                        {isPicked && <IconCheck size={12} />}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </>
        )}
      </section>

      <div className="es-pairs es-action-grid">
        {actions.map((a) => (
          <button
            key={a}
            type="button"
            className={'es-action-btn' + (a === action ? ' is-on' : '')}
            onClick={() => setAction(a)}
          >
            <ActionIcon name={a} />
            <span>{a}</span>
          </button>
        ))}
      </div>

      <details className="es-block es-context-box">
        <summary>
          <span className="es-line">
            <IconChevron size={13} className="es-caret" />
            <span className="es-grow">
              上下文范围 · {paths.length} 个文件
              {include ? ' · 工程方案' : ''}
            </span>
          </span>
        </summary>
        <div className="es-stack es-context-body">
          <label className="es-line">
            <input
              type="checkbox"
              checked={include}
              onChange={(e) => setInclude(e.target.checked)}
            />
            当前工程方案{node ? ' · ' + node.title : ''}
          </label>
          {files.map((f) => (
            <label key={f.relativePath} className="es-line">
              <input
                type="checkbox"
                checked={paths.includes(f.relativePath)}
                onChange={(e) =>
                  setPaths(
                    e.target.checked
                      ? [...paths, f.relativePath]
                      : paths.filter((k) => k !== f.relativePath),
                  )
                }
              />
              <span className="es-grow" title={f.relativePath}>
                {f.relativePath}
              </span>
            </label>
          ))}
          {paths
            .filter((path) => !files.some((f) => f.relativePath === path))
            .map((path) => (
              <button
                key={path}
                type="button"
                className="es-chip-btn"
                onClick={() => setPaths(paths.filter((k) => k !== path))}
              >
                <IconClose size={12} />
                移除已关闭文件 · {path}
              </button>
            ))}
          <label className="es-line">
            <input
              type="checkbox"
              checked={selection}
              onChange={(e) => setSelection(e.target.checked)}
            />
            仅发送所选文件中选中的文本
          </label>
          <small>
            默认排除密钥与环境文件；模型也可按需通过
            `engineering_read_project_file` 安全读取项目源码。
          </small>
        </div>
      </details>

      {!!context.length && (
        <div className="es-block es-attached-box">
          <div className="es-line">
            <small className="es-grow">已拖入上下文（{context.length}）</small>
            <button type="button" className="es-link-btn" onClick={clear}>
              清空附件
            </button>
          </div>
          {context.map((c) => (
            <p key={c} className="es-attached-item">
              {c}
            </p>
          ))}
        </div>
      )}

      {turns.map((t, i) => (
        <article className="es-block es-turn-card" key={i}>
          <div className="es-line es-turn-q">
            <span className="es-grow">{t.question}</span>
            {t.engineLabel && (
              <span className="es-mono-badge es-turn-engine-badge">
                {t.engineBrand && (
                  <ModelBrandIcon brand={t.engineBrand} size={11} />
                )}
                <span>{t.engineLabel}</span>
              </span>
            )}
          </div>

          {t.tools.length > 0 && (
            <details className="es-tool-trace">
              <summary>
                <span className="es-line">
                  <IconChevron size={11} className="es-caret" />
                  <IconCheck size={11} className="es-tool-ok-icon" />
                  <span className="es-grow">
                    已调用 {t.tools.length} 项工坊控制工具
                  </span>
                </span>
              </summary>
              <div className="es-tool-trace-list">
                {t.tools.map((tool) => (
                  <div
                    key={tool.id}
                    className={`es-tool-trace-row is-${tool.status}`}
                  >
                    <code className="es-tool-trace-name">{tool.name}</code>
                    {tool.summary && (
                      <span className="es-tool-trace-summary">
                        {tool.summary}
                      </span>
                    )}
                    {tool.durationMs != null && (
                      <span className="es-tool-trace-ms">
                        {tool.durationMs}ms
                      </span>
                    )}
                  </div>
                ))}
              </div>
            </details>
          )}

          <div className="es-turn-a es-md-body">
            <AssistantMessageBlock content={t.answer} isStreaming={false} />
          </div>

          <div className="es-line es-turn-actions">
            {t.mutatedCanvas && onOpenCanvas && (
              <button
                type="button"
                className="es-chip-btn"
                onClick={onOpenCanvas}
              >
                <IconCanvas size={12} />
                查看画布
              </button>
            )}
            {t.mutatedCanvas && onUndo && (
              <button
                type="button"
                className="es-chip-btn"
                disabled={!canUndo}
                onClick={onUndo}
              >
                <IconUndo size={12} />
                撤销改动
              </button>
            )}
            {!t.mutatedCanvas && (
              <button
                type="button"
                className="es-chip-btn"
                onClick={() => addStep(t.question, t.answer.slice(0, 240))}
              >
                加入实现步骤
              </button>
            )}
            {t.targetNodeId && onSelectNode && (
              <button
                type="button"
                className="es-chip-btn"
                onClick={() => onSelectNode(t.targetNodeId!)}
              >
                定位对应模块
              </button>
            )}
          </div>
        </article>
      ))}

      {/* Live Streaming & Tool Execution Preview */}
      {busy && (
        <article className="es-block es-turn-card is-live">
          <div className="es-line es-live-status">
            <span className="es-live-pulse" />
            <strong className="es-grow">{livePhase || '正在执行…'}</strong>
          </div>
          {liveTools.length > 0 && (
            <div className="es-tool-trace-list">
              {liveTools.map((tool) => (
                <div
                  key={tool.id}
                  className={`es-tool-trace-row is-${tool.status}`}
                >
                  <code className="es-tool-trace-name">{tool.name}</code>
                  <span className="es-tool-trace-summary">
                    {tool.summary ||
                      (tool.status === 'running' ? '执行中…' : '完成')}
                  </span>
                </div>
              ))}
            </div>
          )}
          {liveStreamText && (
            <div className="es-turn-a es-md-body">
              <AssistantMessageBlock content={liveStreamText} isStreaming />
            </div>
          )}
        </article>
      )}

      {changes.length > 0 && (
        <section
          className="es-block es-proposal-panel"
          aria-label="逐文件改动确认"
        >
          <div className="es-line es-proposal-head">
            <strong className="es-grow">Agent 建议改动文件</strong>
            <span className="es-count-pill">
              已确认 {acceptedCount} / {changes.length}
              {skippedCount > 0 ? ` · 跳过 ${skippedCount}` : ''}
            </span>
          </div>
          <div className="es-proposal-list">
            {changes.map((c) => {
              const isOpen = !!openDiffs[c.path];
              const missingDeps = c.depends.filter((path) =>
                changes.some((v) => v.path === path && v.status !== 'accepted'),
              );
              return (
                <div key={c.path} className={`es-proposal-item is-${c.status}`}>
                  <div className="es-line es-proposal-row">
                    <span
                      className={
                        'es-diff-kind ' + (c.create ? 'is-create' : 'is-edit')
                      }
                    >
                      {c.create ? '+' : '~'}
                    </span>
                    <code className="es-grow es-proposal-path" title={c.path}>
                      {c.path}
                    </code>
                    {c.status === 'accepted' && (
                      <span className="es-tag is-good">
                        <IconCheck size={10} /> 已接受
                      </span>
                    )}
                    {c.status === 'skipped' && (
                      <span className="es-tag">已跳过</span>
                    )}
                  </div>
                  <div className="es-line es-proposal-btns">
                    <button
                      type="button"
                      className="es-chip-btn"
                      onClick={() =>
                        setOpenDiffs((prev) => ({
                          ...prev,
                          [c.path]: !prev[c.path],
                        }))
                      }
                    >
                      {isOpen ? '收起差异' : '查看差异'}
                    </button>
                    {c.status === 'pending' && (
                      <>
                        <button
                          type="button"
                          className="es-primary"
                          disabled={!!applying}
                          onClick={() => void apply(c)}
                        >
                          {applying === c.path
                            ? '应用中…'
                            : c.create
                              ? '接受并创建'
                              : '接受'}
                        </button>
                        <button
                          type="button"
                          disabled={!!applying}
                          onClick={() => mark(c, 'skipped')}
                        >
                          跳过
                        </button>
                      </>
                    )}
                  </div>
                  {missingDeps.length > 0 && (
                    <small className="es-dep-warn">
                      关联依赖尚未全部接受：{missingDeps.join('、')}
                    </small>
                  )}
                  {isOpen && (
                    <div className="es-diff-body">
                      {c.edits.map((e, idx) => (
                        <div key={idx}>
                          {!c.create && (
                            <>
                              <small>
                                第{' '}
                                {
                                  c.source?.snapshot
                                    .slice(0, e.from)
                                    .split('\n').length
                                }{' '}
                                行
                              </small>
                              <pre className="es-remove">{e.before}</pre>
                            </>
                          )}
                          <pre className="es-add">
                            {e.insert || '（删除上述内容）'}
                          </pre>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
          {skippedCount > 0 && (
            <small className="es-dep-warn">
              已保留其余已接受修改，请核对被跳过文件关联的导入与依赖。
            </small>
          )}
        </section>
      )}

      {error && (
        <div className="es-error" role="alert">
          {error}
        </div>
      )}

      <textarea
        rows={3}
        value={input}
        placeholder="例如：帮我设计一套高可用负载均衡架构图并按层分组…（Ctrl+Enter 发送）"
        onChange={(e) => setInput(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && e.ctrlKey) void submit();
        }}
      />
      {busy ? (
        <button type="button" onClick={abortCurrentRun}>
          {livePhase ? `${livePhase} · 终止` : '正在执行 · 终止'}
        </button>
      ) : (
        <button
          type="button"
          className="es-primary"
          disabled={
            (!engineReady && !offlineSupported) ||
            !!pending.length ||
            !!applying
          }
          onClick={() => void submit()}
        >
          {pending.length
            ? `请先处理剩余 ${pending.length} 个文件建议`
            : engineReady
              ? `发送 · ${action}${activeCliId ? ` (${activeCliId.toUpperCase()})` : ''}`
              : offlineSupported
                ? '离线执行 · ' + action
                : activeCliId
                  ? `本机未检测到 ${activeCliId} CLI（可切换其他内核）`
                  : '请先配置 API 模型或切换至本地 CLI'}
        </button>
      )}
    </div>
  );
}
