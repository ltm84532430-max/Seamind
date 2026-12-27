import type { NotebookSummary } from './types';

export type NotebookHubSortMode = 'recent' | 'updated' | 'sources' | 'title';

export type NotebookTopicKind =
  'ai' | 'code' | 'finance' | 'video' | 'book' | 'science' | 'default';

export interface NotebookHubMetaEntry {
  category?: string;
  pinned?: boolean;
  lastOpenedAt?: number;
  alias?: string;
}

export type NotebookHubMetaMap = Record<string, NotebookHubMetaEntry>;

const HUB_META_STORAGE_PREFIX = 'seamind:notebooklm-hub-meta:v1:';
const HUB_CATEGORIES_STORAGE_PREFIX = 'seamind:notebooklm-hub-cats:v1:';
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const DEFAULT_NOTEBOOK_CATEGORIES = [
  '机器学习',
  '计算机系统',
  '量化金融',
  '阅读研究',
];

function storageProfileKey(profile: string): string {
  return profile.trim() || 'default';
}

export function loadNotebookHubMeta(profile: string): NotebookHubMetaMap {
  try {
    const raw = localStorage.getItem(
      `${HUB_META_STORAGE_PREFIX}${storageProfileKey(profile)}`,
    );
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {};
    }
    return parsed as NotebookHubMetaMap;
  } catch {
    return {};
  }
}

export function saveNotebookHubMeta(
  profile: string,
  meta: NotebookHubMetaMap,
): void {
  try {
    localStorage.setItem(
      `${HUB_META_STORAGE_PREFIX}${storageProfileKey(profile)}`,
      JSON.stringify(meta),
    );
  } catch {
    // ignore storage quota errors
  }
}

export function loadNotebookHubCategories(profile: string): string[] {
  try {
    const raw = localStorage.getItem(
      `${HUB_CATEGORIES_STORAGE_PREFIX}${storageProfileKey(profile)}`,
    );
    if (!raw) return [...DEFAULT_NOTEBOOK_CATEGORIES];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [...DEFAULT_NOTEBOOK_CATEGORIES];
    const clean = parsed
      .filter((s): s is string => typeof s === 'string')
      .map((s) => s.trim())
      .filter(Boolean);
    return clean.length > 0 ? clean : [...DEFAULT_NOTEBOOK_CATEGORIES];
  } catch {
    return [...DEFAULT_NOTEBOOK_CATEGORIES];
  }
}

export function saveNotebookHubCategories(
  profile: string,
  categories: readonly string[],
): void {
  try {
    const unique = Array.from(
      new Set(categories.map((c) => c.trim()).filter(Boolean)),
    );
    localStorage.setItem(
      `${HUB_CATEGORIES_STORAGE_PREFIX}${storageProfileKey(profile)}`,
      JSON.stringify(unique),
    );
  } catch {
    // ignore storage quota errors
  }
}

/**
 * Returns true when a NotebookLM title is just an untitled fallback UUID.
 */
export function isUntitledNotebookIdTitle(title: string, id?: string): boolean {
  const clean = title.trim();
  if (!clean) return true;
  if (id && clean === id.trim() && UUID_RE.test(clean)) return true;
  return UUID_RE.test(clean);
}

/**
 * Resolves the human-friendly display title shown on a Notebook card.
 */
export function resolveNotebookDisplayTitle(
  nb: Pick<NotebookSummary, 'id' | 'title'>,
  meta?: NotebookHubMetaEntry,
): string {
  const alias = meta?.alias?.trim();
  if (alias) return alias;
  if (isUntitledNotebookIdTitle(nb.title, nb.id)) {
    return '未命名的笔记本';
  }
  return nb.title.trim();
}

/**
 * Classifies a notebook title into a visual icon & soft tint category,
 * inspired by NotebookLM's recognizable topic icons.
 */
export function inferNotebookTopicKind(
  displayTitle: string,
): NotebookTopicKind {
  const t = displayTitle.toLowerCase();
  if (
    /(machine learning|deep learning|llm|gpt|gemini|ai|nlp|cv|transformer|neural|agent|机器学习|深度学习|人工智能|大模型|神经网络)/.test(
      t,
    )
  ) {
    return 'ai';
  }
  if (
    /(金融|交易|量化|高频|经济|股票|基金|期货|宏观|finance|quant|trading|market|econ|stock)/.test(
      t,
    )
  ) {
    return 'finance';
  }
  if (
    /(油管|youtube|视频|播客|演讲|video|podcast|talk|ted|bilibili|lecture)/.test(
      t,
    )
  ) {
    return 'video';
  }
  if (
    /(redis|编码|逆向|计算机|系统|算法|代码|编程|架构|数据库|内核|网络|cs\s*\d+|linux|rust|python|c\+\+|java|code|system|kernel|compiler)/.test(
      t,
    )
  ) {
    return 'code';
  }
  if (
    /(数学|物理|化学|生物|统计|微积分|线性代数|概率|论文|math|physics|bio|paper|research|science)/.test(
      t,
    )
  ) {
    return 'science';
  }
  if (
    /(书|阅读|笔记|课程|指南|原理|设计|实现|book|read|course|guide)/.test(t)
  ) {
    return 'book';
  }
  return 'default';
}

/**
 * Formats an ISO / YYYY-MM-DD timestamp into concise Chinese date (`2026年6月26日`).
 */
export function formatNotebookCardDate(raw: string | null | undefined): string {
  if (!raw?.trim()) return '';
  const clean = raw.trim();
  const isoMatch = clean.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (isoMatch) {
    const y = Number(isoMatch[1]);
    const m = Number(isoMatch[2]);
    const d = Number(isoMatch[3]);
    if (y > 1970 && m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      return `${y}年${m}月${d}日`;
    }
  }
  const parsed = Date.parse(clean);
  if (Number.isFinite(parsed)) {
    const dt = new Date(parsed);
    return `${dt.getFullYear()}年${dt.getMonth() + 1}月${dt.getDate()}日`;
  }
  return clean.slice(0, 10);
}

function parseTimestampMs(raw: string | null | undefined): number {
  if (!raw?.trim()) return 0;
  const ms = Date.parse(raw.trim());
  return Number.isFinite(ms) ? ms : 0;
}

export interface NotebookHubFilterOptions {
  query: string;
  category: string; // '__all__' | '__uncategorized__' | category name
  sort: NotebookHubSortMode;
}

/**
 * Filters and sorts notebooks for the Card Grid Hub. Pinned notebooks always float
 * to the top while preserving the active sort order within pinned / unpinned groups.
 */
export function filterAndSortHubNotebooks(
  notebooks: readonly NotebookSummary[],
  metaMap: NotebookHubMetaMap,
  options: NotebookHubFilterOptions,
): NotebookSummary[] {
  const q = options.query.trim().toLowerCase();

  const filtered = notebooks.filter((nb) => {
    const meta = metaMap[nb.id];
    const cat = meta?.category?.trim() ?? '';
    if (options.category === '__uncategorized__') {
      if (cat) return false;
    } else if (options.category !== '__all__') {
      if (cat !== options.category) return false;
    }
    if (q) {
      const displayTitle = resolveNotebookDisplayTitle(nb, meta);
      const hay = `${displayTitle} ${nb.title} ${nb.id} ${cat}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const originalIndex = new Map(notebooks.map((nb, idx) => [nb.id, idx]));

  return [...filtered].sort((a, b) => {
    const ma = metaMap[a.id];
    const mb = metaMap[b.id];
    const pinDiff = Number(Boolean(mb?.pinned)) - Number(Boolean(ma?.pinned));
    if (pinDiff !== 0) return pinDiff;

    if (options.sort === 'sources') {
      const diff = (b.sourceCount ?? 0) - (a.sourceCount ?? 0);
      if (diff !== 0) return diff;
    } else if (options.sort === 'title') {
      const ta = resolveNotebookDisplayTitle(a, ma);
      const tb = resolveNotebookDisplayTitle(b, mb);
      const cmp = ta.localeCompare(tb, 'zh-CN', {
        numeric: true,
        sensitivity: 'base',
      });
      if (cmp !== 0) return cmp;
    } else if (options.sort === 'updated') {
      const diff =
        parseTimestampMs(b.updatedAt) - parseTimestampMs(a.updatedAt);
      if (diff !== 0) return diff;
    } else {
      // 'recent': recently opened in Seamind first, then updatedAt, then API order
      const openedDiff = (mb?.lastOpenedAt ?? 0) - (ma?.lastOpenedAt ?? 0);
      if (openedDiff !== 0) return openedDiff;
      const updatedDiff =
        parseTimestampMs(b.updatedAt) - parseTimestampMs(a.updatedAt);
      if (updatedDiff !== 0) return updatedDiff;
    }

    return (originalIndex.get(a.id) ?? 0) - (originalIndex.get(b.id) ?? 0);
  });
}

/**
 * Collects all categories (preset + custom + any category currently assigned to a notebook).
 */
export function collectAvailableHubCategories(
  storedCategories: readonly string[],
  metaMap: NotebookHubMetaMap,
): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const add = (raw?: string) => {
    const clean = raw?.trim() ?? '';
    if (!clean || seen.has(clean)) return;
    seen.add(clean);
    out.push(clean);
  };
  for (const c of storedCategories) add(c);
  for (const entry of Object.values(metaMap)) add(entry?.category);
  return out;
}
