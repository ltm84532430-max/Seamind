export type DocVisualPresetId =
  'auto' | 'stepper' | 'simulator' | 'diagram' | 'compare' | 'quiz';

export type DocVisualProviderKind = 'cli' | 'api';

export interface DocVisualVersion {
  id: string;
  createdAt: number;
  engine: 'sandbox-html' | 'lab-v1';
  preset: DocVisualPresetId;
  providerKind: DocVisualProviderKind;
  providerId: string;
  modelId: string;
  title: string;
  summary: string;
  instruction: string;
  selectedHeadings: string[];
  /** The existing on-disk payload field holds validated JSON for lab-v1. */
  html: string;
}

export interface DocVisualRecord {
  schemaVersion: number;
  docPath: string;
  docTitle: string;
  sourceHash: string;
  updatedAt: number;
  activeVersionId: string;
  versions: DocVisualVersion[];
}

export interface DocVisualPresetOption {
  id: DocVisualPresetId;
  label: string;
  summary: string;
  promptHint: string;
}

export const DOC_VISUAL_PRESETS: readonly DocVisualPresetOption[] = [
  {
    id: 'auto',
    label: '智能匹配',
    summary: '根据文档主题自动规划最合适的交互形态',
    promptHint:
      '自动分析文档最核心的抽象机制，设计 1-2 个最具启发性的交互实验区（如步进演练、可调参数图解、动态状态追踪或可筛选对比表）。',
  },
  {
    id: 'stepper',
    label: '步进演练',
    summary: '单步执行、指针高亮、变量与状态实时追踪',
    promptHint:
      '构建代码/算法/流程步进演示器：提供上一步、下一步、自动播放、重置、自定义输入数据，并同步高亮当前执行行与变量状态面板。',
  },
  {
    id: 'simulator',
    label: '参数仿真',
    summary: '滑块开关与图形/公式/数据曲线实时联动',
    promptHint:
      '构建实时参数仿真沙盒：提供关键参数滑块/开关/预设工况，通过 SVG 或 Canvas 实时重绘图像、曲线或数值指标，直观展示变化规律。',
  },
  {
    id: 'diagram',
    label: '交互图解',
    summary: '结构节点可点击探索、展开原理与关联路径',
    promptHint:
      '构建可交互知识结构图/架构流图：点击任意节点或阶段可高亮上下游链路，并在详情卡片展示该节点的精准定义、代码片段与边界条件。',
  },
  {
    id: 'compare',
    label: '对比决策',
    summary: '多维方案对照、按条件筛选与场景推荐器',
    promptHint:
      '构建交互式对比决策工作台：支持按维度勾选/切换场景条件，实时筛选高亮最匹配的方案、语法或工具，并给出依据与代码示例。',
  },
  {
    id: 'quiz',
    label: '互动测验',
    summary: '概念辨析、代码预测输出、即时判分与解析',
    promptHint:
      '构建互动自测与预测工作台：围绕文档最易错的细节生成交互练习题（含输出预测、选项判断、场景应用），提交即刻判分并展开针对性原理解析。',
  },
];

export interface DocVisualUserPrefs {
  providerKind: DocVisualProviderKind;
  cliEngine: string;
  cliModel: string;
  apiPresetId: string;
  apiBaseUrl: string;
  apiModel: string;
  preset: DocVisualPresetId;
}

export const DEFAULT_DOC_VISUAL_PREFS: DocVisualUserPrefs = {
  providerKind: 'cli',
  cliEngine: 'agy',
  cliModel: '',
  apiPresetId: 'custom',
  apiBaseUrl: '',
  apiModel: '',
  preset: 'auto',
};

const PREFS_STORAGE_KEY = 'seamind:doc-visual-prefs:v1';
const SPLIT_RATIO_STORAGE_KEY = 'seamind:doc-visual-split-ratio:v1';

export function loadDocVisualPrefs(): DocVisualUserPrefs {
  if (typeof localStorage === 'undefined') return DEFAULT_DOC_VISUAL_PREFS;
  try {
    const raw = localStorage.getItem(PREFS_STORAGE_KEY);
    if (!raw) return DEFAULT_DOC_VISUAL_PREFS;
    const parsed = JSON.parse(raw) as Partial<DocVisualUserPrefs>;
    const validPreset = DOC_VISUAL_PRESETS.some((p) => p.id === parsed.preset)
      ? (parsed.preset as DocVisualPresetId)
      : DEFAULT_DOC_VISUAL_PREFS.preset;
    return {
      providerKind: parsed.providerKind === 'api' ? 'api' : 'cli',
      cliEngine:
        typeof parsed.cliEngine === 'string' && parsed.cliEngine.trim()
          ? parsed.cliEngine.trim()
          : DEFAULT_DOC_VISUAL_PREFS.cliEngine,
      cliModel: typeof parsed.cliModel === 'string' ? parsed.cliModel : '',
      apiPresetId:
        typeof parsed.apiPresetId === 'string' && parsed.apiPresetId.trim()
          ? parsed.apiPresetId.trim()
          : 'custom',
      apiBaseUrl:
        typeof parsed.apiBaseUrl === 'string' ? parsed.apiBaseUrl : '',
      apiModel: typeof parsed.apiModel === 'string' ? parsed.apiModel : '',
      preset: validPreset,
    };
  } catch {
    return DEFAULT_DOC_VISUAL_PREFS;
  }
}

export function saveDocVisualPrefs(
  patch: Partial<DocVisualUserPrefs>,
): DocVisualUserPrefs {
  const next: DocVisualUserPrefs = {
    ...loadDocVisualPrefs(),
    ...patch,
  };
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Non-fatal storage error
    }
  }
  return next;
}

export const DEFAULT_VISUAL_RATIO = 0.57;

export function loadDocVisualSplitRatio(): number {
  if (typeof localStorage === 'undefined') return DEFAULT_VISUAL_RATIO;
  try {
    const raw = Number(localStorage.getItem(SPLIT_RATIO_STORAGE_KEY));
    if (Number.isFinite(raw) && raw >= 0.3 && raw <= 0.72) {
      return raw;
    }
  } catch {
    // Ignore storage read error
  }
  return DEFAULT_VISUAL_RATIO;
}

export function saveDocVisualSplitRatio(ratio: number): void {
  if (typeof localStorage === 'undefined') return;
  const clamped = Math.max(0.3, Math.min(0.72, ratio));
  try {
    localStorage.setItem(SPLIT_RATIO_STORAGE_KEY, clamped.toFixed(3));
  } catch {
    // Non-fatal
  }
}

export type DocVisualBrandKind =
  | 'agy'
  | 'claude'
  | 'openai'
  | 'gemini'
  | 'orchestrator'
  | 'deepseek'
  | 'ollama'
  | 'qwen'
  | 'glm'
  | 'kimi'
  | 'grok'
  | 'meta'
  | 'mistral'
  | 'custom';

export interface DocVisualCliModelOptionLike {
  id: string;
  label: string;
  family?: string | null;
  tier?: string | null;
}

export interface DocVisualModelFamilyGroup {
  family: string;
  brand: DocVisualBrandKind;
  variants: Array<{
    id: string;
    label: string;
    family: string;
    tier: string | null;
  }>;
  defaultVariant: {
    id: string;
    label: string;
    family: string;
    tier: string | null;
  };
}

const DOC_VISUAL_TIER_WEIGHT: Record<string, number> = {
  default: 5,
  low: 10,
  lite: 14,
  flash: 16,
  medium: 20,
  med: 20,
  high: 30,
  xhigh: 40,
  max: 48,
  argon: 12,
  carbon: 22,
  neon: 32,
  thinking: 35,
  preview: 45,
  latest: 50,
};

export function resolveModelBrandKind(
  identifier?: string | null,
  fallback: DocVisualBrandKind = 'custom',
): DocVisualBrandKind {
  const s = (identifier ?? '').trim().toLowerCase();
  if (!s) return fallback;
  if (s.includes('orchestrator')) return 'orchestrator';
  if (
    s.includes('claude') ||
    s.includes('anthropic') ||
    s.includes('opus') ||
    s.includes('sonnet') ||
    s.includes('haiku')
  ) {
    return 'claude';
  }
  if (s.includes('gemini') || s.includes('gemma')) return 'gemini';
  if (
    s.includes('codex') ||
    s.includes('openai') ||
    s.includes('gpt') ||
    /^o[134](-|$)/.test(s)
  ) {
    return 'openai';
  }
  if (s.includes('deepseek')) return 'deepseek';
  if (s.includes('qwen') || s.includes('qwq') || s.includes('tongyi')) {
    return 'qwen';
  }
  if (s.includes('glm') || s.includes('zhipu') || s.includes('chatglm')) {
    return 'glm';
  }
  if (s.includes('kimi') || s.includes('moonshot')) {
    return 'kimi';
  }
  if (s.includes('grok') || s.includes('xai')) {
    return 'grok';
  }
  if (
    s.includes('mistral') ||
    s.includes('mixtral') ||
    s.includes('codestral')
  ) {
    return 'mistral';
  }
  if (s.includes('ollama')) {
    return 'ollama';
  }
  if (s.includes('llama') || s.includes('meta')) {
    return 'meta';
  }
  if (s === 'agy' || s.includes('antigravity')) return 'agy';
  return fallback;
}

export function splitModelDisplayParts(raw: string): {
  family: string;
  tier: string | null;
} {
  const trimmed = raw.trim();
  const openIdx = trimmed.lastIndexOf('(');
  if (trimmed.endsWith(')') && openIdx > 0) {
    const family = trimmed.slice(0, openIdx).trim();
    const tier = trimmed.slice(openIdx + 1, -1).trim();
    if (family && tier) {
      return { family, tier };
    }
  }
  return { family: trimmed, tier: null };
}

export function formatCompactTierLabel(tier?: string | null): string {
  const raw = (tier ?? '').trim();
  if (!raw) return '';
  const low = raw.toLowerCase();
  if (low === 'medium') return 'Med';
  if (low === 'xhigh') return 'XHigh';
  if (low === 'high') return 'High';
  if (low === 'low') return 'Low';
  if (low === 'default') return 'Std';
  return raw;
}

export function groupDocVisualCliModels(
  options: readonly DocVisualCliModelOptionLike[] | undefined,
  fallbackStrings: readonly string[] | undefined,
  engineId?: string,
): DocVisualModelFamilyGroup[] {
  const engineBrand = resolveModelBrandKind(engineId, 'agy');
  const rawList: Array<{
    id: string;
    label: string;
    family: string;
    tier: string | null;
  }> =
    options && options.length > 0
      ? options.map((opt) => {
          const fallbackParts = splitModelDisplayParts(opt.label || opt.id);
          return {
            id: opt.id.trim(),
            label: (opt.label || opt.id).trim(),
            family: (opt.family?.trim() || fallbackParts.family).trim(),
            tier: opt.tier?.trim() || fallbackParts.tier,
          };
        })
      : (fallbackStrings ?? [])
          .map((item) => item.trim())
          .filter(Boolean)
          .map((item) => {
            const parts = splitModelDisplayParts(item);
            return {
              id: item,
              label: item,
              family: parts.family,
              tier: parts.tier,
            };
          });

  const byFamily = new Map<
    string,
    Array<{ id: string; label: string; family: string; tier: string | null }>
  >();

  for (const item of rawList) {
    const key = item.family || item.label || item.id;
    if (!key) continue;
    const bucket = byFamily.get(key) ?? [];
    if (!bucket.some((x) => x.id.toLowerCase() === item.id.toLowerCase())) {
      bucket.push(item);
      byFamily.set(key, bucket);
    }
  }

  const groups: DocVisualModelFamilyGroup[] = [];
  for (const [family, variants] of byFamily.entries()) {
    const sorted = [...variants].sort((a, b) => {
      const wa = a.tier
        ? (DOC_VISUAL_TIER_WEIGHT[a.tier.toLowerCase()] ?? 60)
        : 0;
      const wb = b.tier
        ? (DOC_VISUAL_TIER_WEIGHT[b.tier.toLowerCase()] ?? 60)
        : 0;
      return wa - wb;
    });
    const preferred =
      sorted.find((v) => v.tier?.toLowerCase() === 'high') ??
      sorted.find((v) => v.tier?.toLowerCase() === 'medium') ??
      sorted.find((v) => v.tier?.toLowerCase() === 'neon') ??
      sorted[0];
    groups.push({
      family,
      brand: resolveModelBrandKind(family, engineBrand),
      variants: sorted,
      defaultVariant: preferred,
    });
  }
  return groups;
}

export function formatCompactCharCount(charCount: number): string {
  if (charCount >= 10000) {
    return `${(charCount / 1000).toFixed(1)}k 字`;
  }
  if (charCount >= 1000) {
    return `${(charCount / 1000).toFixed(1)}k 字`;
  }
  return `${charCount} 字`;
}
