import {
  loadCodeLabCollection,
  type CodeLabCell,
  type CodeLabSavedFile,
} from '../terminal/terminal-codelab-model';
import type {
  PublishAutoSyncConfig,
  PublishExportItemPayload,
  PublishInlineAsset,
  PublishManifest,
  PublishManifestItem,
  PublishProject,
  PublishProjectTemplateId,
  PublishSiteConfig,
  PublishSiteThemeId,
  PublishStore,
  PublishSyncHistoryEntry,
} from './publish-types';

export const PUBLISH_MANIFEST_STORAGE_KEY = 'seamind.publish.manifest.v1';
export const PUBLISH_PROJECTS_STORAGE_KEY = 'seamind.publish.projects.v2';
export const PUBLISH_CLEAN_REPO_MIGRATED_KEY =
  'seamind.publish.clean_repo_default.v1';
export const PUBLISH_MANIFEST_CHANGED_EVENT =
  'seamind:publish-manifest-changed';

export const DEFAULT_PUBLISH_FOLDERS = ['知识笔记', 'Jupyter 实验', '开源代码'];

export const PUBLISH_PROJECT_TEMPLATES: ReadonlyArray<{
  id: PublishProjectTemplateId;
  label: string;
  summary: string;
  sampleName: string;
  sampleDescription: string;
  folders: string[];
  defaultTheme: PublishSiteThemeId;
}> = [
  {
    id: 'blank',
    label: '通用知识站',
    summary: '知识笔记、Jupyter 实验与开源代码三栏结构',
    sampleName: '公开知识库',
    sampleDescription: '记录技术笔记、Jupyter 数据实验与精选代码的公开知识库',
    folders: ['知识笔记', 'Jupyter 实验', '开源代码'],
    defaultTheme: 'warm-paper',
  },
  {
    id: 'ml',
    label: '机器学习 / 深度学习',
    summary: '数学基础、算法推导、PyTorch 实验与实现源码',
    sampleName: '机器学习从0到1',
    sampleDescription: '系统梳理机器学习数学基础、核心算法与复现实验',
    folders: ['数学基础', '经典算法', '实验 Notebook', '核心源码'],
    defaultTheme: 'editorial-ink',
  },
  {
    id: 'data',
    label: '数据分析与统计',
    summary: '数据清洗、探索性分析、统计建模与 SQL 脚本',
    sampleName: '数据分析实战',
    sampleDescription: '面向真实数据集的清洗、探索分析、可视化与统计报告',
    folders: ['数据清洗', '探索分析', '可视化图表', 'SQL 与脚本'],
    defaultTheme: 'swiss-slate',
  },
  {
    id: 'engineering',
    label: '算法与系统工程',
    summary: '架构文档、算法题解、工具脚本与工程模板',
    sampleName: '系统工程笔记',
    sampleDescription: '工程实践总结、数据结构与算法题解及开源脚手架',
    folders: ['架构设计', '算法题解', '工程代码'],
    defaultTheme: 'forest-mint',
  },
];

const CJK_REPO_DICT: ReadonlyArray<[RegExp, string]> = [
  [/机器学习/g, ' ml '],
  [/深度学习/g, ' deep-learning '],
  [/强化学习/g, ' rl '],
  [/自然语言处理/g, ' nlp '],
  [/计算机视觉/g, ' cv '],
  [/大模型/g, ' llm '],
  [/人工智能/g, ' ai '],
  [/数据分析/g, ' data-analysis '],
  [/数据科学/g, ' data-science '],
  [/数据可视化/g, ' dataviz '],
  [/统计学/g, ' statistics '],
  [/统计/g, ' stats '],
  [/量化交易/g, ' quant-trading '],
  [/量化/g, ' quant '],
  [/高频交易/g, ' hft '],
  [/数据结构/g, ' data-structures '],
  [/算法/g, ' algorithms '],
  [/从\s*0\s*到\s*1/g, ' from-0-to-1 '],
  [/从零到一/g, ' from-zero-to-one '],
  [/从零开始/g, ' from-scratch '],
  [/入门到精通/g, ' zero-to-hero '],
  [/入门/g, ' intro '],
  [/实战/g, ' practice '],
  [/教程/g, ' guide '],
  [/笔记/g, ' notes '],
  [/知识库/g, ' knowledge '],
  [/知识站/g, ' site '],
  [/实验/g, ' lab '],
  [/源码/g, ' source '],
  [/代码/g, ' code '],
  [/前端/g, ' frontend '],
  [/后端/g, ' backend '],
  [/全栈/g, ' fullstack '],
  [/数据库/g, ' database '],
  [/操作系统/g, ' os '],
  [/计算机网络/g, ' networking '],
  [/论文/g, ' papers '],
  [/数学/g, ' math '],
  [/概率论/g, ' probability '],
  [/线性代数/g, ' linear-algebra '],
  [/微积分/g, ' calculus '],
  [/系统工程/g, ' engineering '],
  [/工程/g, ' engineering '],
  [/题解/g, ' solutions '],
  [/面试/g, ' interview '],
  [/金融/g, ' finance '],
  [/经济/g, ' economics '],
];

/**
 * Generates a valid GitHub ASCII repository slug (^[a-z0-9][a-z0-9._-]*$)
 * from Chinese or mixed project display names.
 */
export function suggestGitHubRepoSlug(projectName: string): string {
  let mapped = projectName.trim();
  for (const [pattern, token] of CJK_REPO_DICT) {
    mapped = mapped.replace(pattern, token);
  }
  const ascii = mapped
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
  if (ascii.length >= 2) {
    return ascii.slice(0, 64).replace(/-$/, '');
  }
  let hash = 2166136261;
  const seed = projectName.trim() || 'knowledge-site';
  for (let i = 0; i < seed.length; i += 1) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `seamind-project-${(hash >>> 0).toString(36).slice(0, 6)}`;
}

export function createPublishProject(input: {
  name: string;
  description?: string;
  templateId?: PublishProjectTemplateId;
  siteTheme?: PublishSiteThemeId;
  folders?: string[];
  repoSlug?: string;
}): PublishProject {
  const tpl =
    PUBLISH_PROJECT_TEMPLATES.find((t) => t.id === input.templateId) ??
    PUBLISH_PROJECT_TEMPLATES[0];
  const now = Date.now();
  const cleanName = input.name.trim() || tpl.sampleName;
  const cleanDesc =
    input.description?.trim() ||
    tpl.sampleDescription ||
    '由 Seamind 同步维护的公开知识库';
  const folders =
    input.folders && input.folders.length > 0
      ? [...input.folders]
      : [...tpl.folders];
  const id = `proj-${now.toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  const siteConfig: PublishSiteConfig = {
    ...createDefaultSiteConfig(),
    siteTitle: cleanName,
    siteDescription: cleanDesc,
    siteTheme: input.siteTheme ?? tpl.defaultTheme,
    repo: input.repoSlug?.trim() || '',
  };
  return {
    id,
    name: cleanName,
    description: cleanDesc,
    createdAt: now,
    updatedAt: now,
    folders,
    items: [],
    siteConfig,
    autoSync: createDefaultAutoSyncConfig(),
    syncHistory: [],
    lastSyncedAt: null,
    lastCommitHash: null,
  };
}

function normalizePublishProject(raw: Partial<PublishProject>): PublishProject {
  const siteConfig: PublishSiteConfig = {
    ...createDefaultSiteConfig(),
    ...(raw.siteConfig ?? {}),
  };
  const folders = Array.isArray(raw.folders)
    ? raw.folders.filter(
        (f): f is string => typeof f === 'string' && f.trim().length > 0,
      )
    : [...DEFAULT_PUBLISH_FOLDERS];
  const items = Array.isArray(raw.items) ? raw.items : [];
  const autoSync: PublishAutoSyncConfig = {
    ...createDefaultAutoSyncConfig(),
    ...(raw.autoSync ?? {}),
  };
  const syncHistory: PublishSyncHistoryEntry[] = Array.isArray(raw.syncHistory)
    ? raw.syncHistory.slice(0, 15)
    : [];
  const name =
    (typeof raw.name === 'string' && raw.name.trim()) ||
    siteConfig.siteTitle.trim() ||
    siteConfig.repo.trim() ||
    '公开知识站';
  const description =
    typeof raw.description === 'string'
      ? raw.description
      : siteConfig.siteDescription;
  const now = Date.now();
  return {
    id:
      typeof raw.id === 'string' && raw.id.trim()
        ? raw.id.trim()
        : `proj-${now.toString(36)}`,
    name,
    description,
    createdAt: typeof raw.createdAt === 'number' ? raw.createdAt : now,
    updatedAt: typeof raw.updatedAt === 'number' ? raw.updatedAt : now,
    folders: folders.length > 0 ? folders : [...DEFAULT_PUBLISH_FOLDERS],
    items,
    siteConfig,
    autoSync,
    syncHistory,
    lastSyncedAt:
      typeof raw.lastSyncedAt === 'number' ? raw.lastSyncedAt : null,
    lastCommitHash:
      typeof raw.lastCommitHash === 'string' ? raw.lastCommitHash : null,
  };
}

export function createEmptyPublishStore(): PublishStore {
  return {
    version: 2,
    activeProjectId: null,
    projects: [],
  };
}

export function loadPublishStore(): PublishStore {
  try {
    const rawV2 = localStorage.getItem(PUBLISH_PROJECTS_STORAGE_KEY);
    if (rawV2) {
      const parsed = JSON.parse(rawV2) as Partial<PublishStore>;
      let projects = Array.isArray(parsed.projects)
        ? parsed.projects.map((p) => normalizePublishProject(p))
        : [];
      if (!localStorage.getItem(PUBLISH_CLEAN_REPO_MIGRATED_KEY)) {
        projects = projects.map((p) => ({
          ...p,
          siteConfig: { ...p.siteConfig, enableSite: false },
        }));
        localStorage.setItem(PUBLISH_CLEAN_REPO_MIGRATED_KEY, '1');
        localStorage.setItem(
          PUBLISH_PROJECTS_STORAGE_KEY,
          JSON.stringify({
            version: 2,
            activeProjectId:
              typeof parsed.activeProjectId === 'string' &&
              projects.some((p) => p.id === parsed.activeProjectId)
                ? parsed.activeProjectId
                : null,
            projects,
          }),
        );
      }
      const activeProjectId =
        typeof parsed.activeProjectId === 'string' &&
        projects.some((p) => p.id === parsed.activeProjectId)
          ? parsed.activeProjectId
          : null;
      return {
        version: 2,
        activeProjectId,
        projects,
      };
    }

    // Seamless one-time migration from v1 single-manifest storage
    const rawV1 = localStorage.getItem(PUBLISH_MANIFEST_STORAGE_KEY);
    if (rawV1) {
      const legacy = loadPublishManifest();
      const hasContent =
        legacy.items.length > 0 ||
        Boolean(
          legacy.siteConfig.owner.trim() && legacy.siteConfig.repo.trim(),
        );
      if (hasContent) {
        const migrated: PublishProject = normalizePublishProject({
          id: 'proj-migrated-default',
          name:
            legacy.siteConfig.siteTitle.trim() ||
            legacy.siteConfig.repo.trim() ||
            '公开知识站',
          description: legacy.siteConfig.siteDescription,
          folders: legacy.folders,
          items: legacy.items,
          siteConfig: legacy.siteConfig,
          autoSync: legacy.autoSync,
          syncHistory: legacy.syncHistory,
          lastSyncedAt: legacy.lastSyncedAt,
          lastCommitHash: legacy.lastCommitHash,
        });
        const nextStore: PublishStore = {
          version: 2,
          activeProjectId: migrated.id,
          projects: [migrated],
        };
        localStorage.setItem(
          PUBLISH_PROJECTS_STORAGE_KEY,
          JSON.stringify(nextStore),
        );
        return nextStore;
      }
    }
  } catch {
    // ignore storage errors
  }
  return createEmptyPublishStore();
}

export function savePublishStore(store: PublishStore): void {
  try {
    localStorage.setItem(PUBLISH_PROJECTS_STORAGE_KEY, JSON.stringify(store));
    window.dispatchEvent(new CustomEvent(PUBLISH_MANIFEST_CHANGED_EVENT));
  } catch {
    // ignore storage quota errors
  }
}

export const PUBLISH_SITE_THEMES: ReadonlyArray<{
  id: PublishSiteThemeId;
  label: string;
  tagline: string;
  canvas: string;
  sidebar: string;
  ink: string;
  accent: string;
}> = [
  {
    id: 'warm-paper',
    label: '暖纸手稿',
    tagline: '温润骨白基底，低饱和石墨字色',
    canvas: '#faf9f6',
    sidebar: '#f2f0ea',
    ink: '#1f2937',
    accent: '#374151',
  },
  {
    id: 'editorial-ink',
    label: '墨韵编辑',
    tagline: '纯白纸面与高对比炭墨排版',
    canvas: '#ffffff',
    sidebar: '#f6f6f5',
    ink: '#111827',
    accent: '#1f2328',
  },
  {
    id: 'swiss-slate',
    label: '瑞士板岩',
    tagline: '冷灰理性网格与工程文档质感',
    canvas: '#fbfbfc',
    sidebar: '#f1f3f5',
    ink: '#1e293b',
    accent: '#334155',
  },
  {
    id: 'forest-mint',
    label: '松石森境',
    tagline: '柔绿宣纸与深松石点缀色',
    canvas: '#f9faf8',
    sidebar: '#eff3ee',
    ink: '#1b4031',
    accent: '#2f6b53',
  },
];

export function createDefaultAutoSyncConfig(): PublishAutoSyncConfig {
  return {
    enabled: false,
    intervalMinutes: 15,
    idleDebounceMinutes: 2,
    commitTemplate: 'publish: {{date}} (+{{added}} ~{{modified}} -{{removed}})',
    notifyOnAutoSync: true,
  };
}

export function createDefaultSiteConfig(): PublishSiteConfig {
  return {
    owner: '',
    repo: '',
    branch: 'main',
    enableSite: false,
    siteTitle: 'Seamind 公开知识站',
    siteDescription: '记录技术笔记、Jupyter 数据实验与精选代码的公开知识库',
    authorName: '',
    customDomain: '',
    siteTheme: 'warm-paper',
    heroCtaText: '开始阅读',
    footerText: 'Published with Seamind',
    enableMath: true,
    enableSearch: true,
    showLastUpdated: true,
  };
}

export function computeFallbackPublishTargetPath(
  item: PublishManifestItem,
  enableSite: boolean,
): string {
  if (item.customTargetPath?.trim()) {
    return item.customTargetPath.trim();
  }
  const folder = item.folder
    .trim()
    .replace(/\\+/g, '/')
    .replace(/^\/+|\/+$/g, '');
  if (!enableSite) {
    let filename = item.title.trim() || item.slug.trim() || 'untitled';
    if (item.sourceKind === 'jupyter' && !/\.ipynb$/i.test(filename)) {
      filename = `${filename}.ipynb`;
    } else if (
      item.sourceKind === 'knowledge' &&
      !/\.(?:md|markdown|mdx)$/i.test(filename)
    ) {
      filename = `${filename}.md`;
    }
    return folder ? `${folder}/${filename}` : filename;
  }
  return folder ? `docs/${folder}/${item.slug}.md` : `docs/${item.slug}.md`;
}

export function createDefaultPublishManifest(): PublishManifest {
  return {
    version: 1,
    folders: [...DEFAULT_PUBLISH_FOLDERS],
    items: [],
    siteConfig: createDefaultSiteConfig(),
    autoSync: createDefaultAutoSyncConfig(),
    syncHistory: [],
    lastSyncedAt: null,
    lastCommitHash: null,
  };
}

export function loadPublishManifest(): PublishManifest {
  try {
    const raw = localStorage.getItem(PUBLISH_MANIFEST_STORAGE_KEY);
    if (!raw) return createDefaultPublishManifest();
    const parsed = JSON.parse(raw) as Partial<PublishManifest>;
    const folders = Array.isArray(parsed.folders)
      ? parsed.folders.filter(
          (f): f is string => typeof f === 'string' && f.trim().length > 0,
        )
      : [...DEFAULT_PUBLISH_FOLDERS];
    const items = Array.isArray(parsed.items) ? parsed.items : [];
    const siteConfig: PublishSiteConfig = {
      ...createDefaultSiteConfig(),
      ...(parsed.siteConfig ?? {}),
    };
    const autoSync: PublishAutoSyncConfig = {
      ...createDefaultAutoSyncConfig(),
      ...(parsed.autoSync ?? {}),
    };
    const syncHistory: PublishSyncHistoryEntry[] = Array.isArray(
      parsed.syncHistory,
    )
      ? parsed.syncHistory.slice(0, 15)
      : [];
    return {
      version: 1,
      folders: folders.length > 0 ? folders : [...DEFAULT_PUBLISH_FOLDERS],
      items,
      siteConfig,
      autoSync,
      syncHistory,
      lastSyncedAt:
        typeof parsed.lastSyncedAt === 'number' ? parsed.lastSyncedAt : null,
      lastCommitHash:
        typeof parsed.lastCommitHash === 'string'
          ? parsed.lastCommitHash
          : null,
    };
  } catch {
    return createDefaultPublishManifest();
  }
}

export function formatPublishCommitMessage(
  template: string,
  counts: { added: number; modified: number; removed: number },
  now: Date = new Date(),
): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  const dateStr = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}`;
  const total = counts.added + counts.modified + counts.removed;
  const tpl =
    template.trim() ||
    'publish: {{date}} (+{{added}} ~{{modified}} -{{removed}})';
  return tpl
    .replace(/\{\{\s*date\s*\}\}/g, dateStr)
    .replace(/\{\{\s*added\s*\}\}/g, String(counts.added))
    .replace(/\{\{\s*modified\s*\}\}/g, String(counts.modified))
    .replace(/\{\{\s*removed\s*\}\}/g, String(counts.removed))
    .replace(/\{\{\s*count\s*\}\}/g, String(total));
}

export function savePublishManifest(manifest: PublishManifest): void {
  try {
    localStorage.setItem(
      PUBLISH_MANIFEST_STORAGE_KEY,
      JSON.stringify(manifest),
    );
    window.dispatchEvent(new CustomEvent(PUBLISH_MANIFEST_CHANGED_EVENT));
  } catch {
    // ignore storage quota errors
  }
}

export function slugifyPublishName(raw: string): string {
  const cleaned = raw
    .trim()
    .replace(
      /\.(md|ipynb|py|c|cpp|h|hpp|java|ts|tsx|js|jsx|rs|r|sql|html|css)$/i,
      '',
    )
    .replace(/[\\/:*?"<>|#%&]+/g, '-')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
  return cleaned || 'untitled';
}

export function makePublishItemId(
  sourceKind: PublishManifestItem['sourceKind'],
  uniqueKey: string,
): string {
  let hash = 2166136261;
  const input = `${sourceKind}::${uniqueKey}`;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `pub-${sourceKind.slice(0, 3)}-${(hash >>> 0).toString(36)}`;
}

export function joinLocalFsPath(root: string, relativePath: string): string {
  const cleanRoot = root.replace(/[\\/]+$/, '');
  const cleanRel = relativePath.replace(/^[\\/]+/, '');
  if (cleanRoot.includes('\\')) {
    return `${cleanRoot}\\${cleanRel.replace(/\//g, '\\')}`;
  }
  return `${cleanRoot}/${cleanRel.replace(/\\/g, '/')}`;
}

export function formatPublishRelativeTime(timestampMs: number | null): string {
  if (!timestampMs) return '尚未同步';
  const diffSec = Math.max(0, Math.floor((Date.now() - timestampMs) / 1000));
  if (diffSec < 60) return '刚刚同步';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)} 分钟前`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)} 小时前`;
  return new Date(timestampMs).toLocaleDateString('zh-CN');
}

function splitIpynbLines(text: string): string[] {
  if (!text) return [];
  const raw = text.split('\n');
  return raw.map((line, i) => (i < raw.length - 1 ? `${line}\n` : line));
}

function extractBase64FromDataUrl(dataUrl: string): string | null {
  const idx = dataUrl.indexOf('base64,');
  if (idx < 0) return null;
  return dataUrl.slice(idx + 7).trim();
}

function codeLangFenceTag(lang: CodeLabCell['language']): string {
  switch (lang) {
    case 'cpp':
      return 'cpp';
    case 'c':
      return 'c';
    case 'sql':
      return 'sql';
    case 'r':
      return 'r';
    default:
      return 'python';
  }
}

/**
 * Converts a Seamind Jupyter/CodeLab saved notebook into:
 * 1) Standard nbformat 4.5 `.ipynb` JSON (natively rendered on GitHub)
 * 2) Clean VitePress Markdown page (with outputs & extracted PNG charts)
 */
export function serializeCodeLabToPublishBundle(
  file: CodeLabSavedFile,
  itemId: string,
): {
  ipynbJson: string;
  markdown: string;
  assets: PublishInlineAsset[];
} {
  const assets: PublishInlineAsset[] = [];
  const mdBlocks: string[] = [];
  const nbCells: Array<Record<string, unknown>> = [];
  const shortId = itemId.replace(/[^a-zA-Z0-9]/g, '').slice(0, 8) || 'nb';
  let imgCounter = 0;

  for (const cell of file.cells) {
    if (cell.kind === 'markdown') {
      nbCells.push({
        cell_type: 'markdown',
        metadata: {},
        source: splitIpynbLines(cell.source),
      });
      if (cell.source.trim()) {
        mdBlocks.push(cell.source.trim());
      }
      continue;
    }

    const fence = codeLangFenceTag(cell.language);
    if (cell.source.trim()) {
      mdBlocks.push(`\`\`\`${fence}\n${cell.source.trimEnd()}\n\`\`\``);
    }

    const nbOutputs: Array<Record<string, unknown>> = [];
    for (const out of cell.outputs) {
      if (out.kind === 'stream' && out.text.trim()) {
        nbOutputs.push({
          output_type: 'stream',
          name: out.name,
          text: splitIpynbLines(out.text),
        });
        mdBlocks.push(`\`\`\`text\n${out.text.trimEnd()}\n\`\`\``);
      } else if (out.kind === 'text' && out.text.trim()) {
        nbOutputs.push({
          output_type: 'execute_result',
          execution_count: cell.executionCount ?? null,
          metadata: {},
          data: { 'text/plain': splitIpynbLines(out.text) },
        });
        mdBlocks.push(`\`\`\`text\n${out.text.trimEnd()}\n\`\`\``);
      } else if (out.kind === 'image/png' && out.dataUrl) {
        const b64 = extractBase64FromDataUrl(out.dataUrl);
        if (b64) {
          imgCounter += 1;
          const filename = `${shortId}-plot-${imgCounter}.png`;
          assets.push({ filename, base64Png: b64 });
          nbOutputs.push({
            output_type: 'display_data',
            metadata: {},
            data: { 'image/png': b64 },
          });
          mdBlocks.push(`![Output Chart ${imgCounter}](/assets/${filename})`);
        }
      } else if (out.kind === 'table' && out.columns.length > 0) {
        const headers = out.columns.map((c) => c.name);
        const headerLine = `| ${headers.join(' | ')} |`;
        const sepLine = `| ${headers.map(() => '---').join(' | ')} |`;
        const rowLines = out.rows.slice(0, 20).map(
          (row) =>
            `| ${row
              .map((v) =>
                String(v ?? '')
                  .replace(/\|/g, '\\|')
                  .replace(/\n/g, ' '),
              )
              .join(' | ')} |`,
        );
        const tableMd = [headerLine, sepLine, ...rowLines].join('\n');
        mdBlocks.push(tableMd);
        nbOutputs.push({
          output_type: 'execute_result',
          execution_count: cell.executionCount ?? null,
          metadata: {},
          data: { 'text/markdown': splitIpynbLines(tableMd) },
        });
      } else if (out.kind === 'error' && out.message.trim()) {
        nbOutputs.push({
          output_type: 'error',
          ename: 'Error',
          evalue: out.message,
          traceback: [out.message],
        });
      }
    }

    nbCells.push({
      cell_type: 'code',
      execution_count: cell.executionCount ?? null,
      metadata: {},
      source: splitIpynbLines(cell.source),
      outputs: nbOutputs,
    });
  }

  const kernelLang = codeLangFenceTag(file.language);
  const ipynb = {
    nbformat: 4,
    nbformat_minor: 5,
    metadata: {
      kernelspec: {
        display_name:
          kernelLang === 'python' ? 'Python 3' : kernelLang.toUpperCase(),
        language: kernelLang,
        name: kernelLang === 'python' ? 'python3' : kernelLang,
      },
      language_info: {
        name: kernelLang,
      },
    },
    cells: nbCells,
  };

  return {
    ipynbJson: JSON.stringify(ipynb, null, 2),
    markdown: mdBlocks.join('\n\n'),
    assets,
  };
}

export interface PublishCustomFileTemplate {
  id:
    | 'readme'
    | 'markdown'
    | 'changelog'
    | 'contributing'
    | 'license-mit'
    | 'script';
  label: string;
  summary: string;
  defaultFilename: string;
  defaultToRepoRoot: boolean;
  language: string;
  buildContent: (ctx: {
    projectName: string;
    projectDescription: string;
    authorName: string;
  }) => string;
}

export const PUBLISH_CUSTOM_FILE_TEMPLATES: readonly PublishCustomFileTemplate[] =
  [
    {
      id: 'readme',
      label: 'README.md',
      summary: '仓库首页介绍（覆盖自动生成的根目录 README）',
      defaultFilename: 'README.md',
      defaultToRepoRoot: true,
      language: 'markdown',
      buildContent: ({ projectName, projectDescription }) =>
        [
          `# ${projectName || '开源项目'}`,
          '',
          projectDescription || '这里填写项目的一句话简介与核心目标。',
          '',
          '## 内容目录',
          '',
          '- **快速开始**：说明运行环境与前置依赖',
          '- **核心模块**：列出本仓库的主要文档、实验本与源码',
          '- **参考资料**：补充相关论文、书籍或数据集链接',
          '',
          '## 快速开始',
          '',
          '```bash',
          '# 克隆仓库并安装依赖',
          'git clone <repo-url>',
          '```',
          '',
          '## License',
          '',
          'MIT',
          '',
        ].join('\n'),
    },
    {
      id: 'markdown',
      label: 'Markdown 文档',
      summary: '独立文档/学习路线/环境说明，发布到所选分类目录',
      defaultFilename: '学习路线.md',
      defaultToRepoRoot: false,
      language: 'markdown',
      buildContent: ({ projectName }) =>
        [
          `# ${projectName ? `${projectName} · 说明文档` : '说明文档'}`,
          '',
          '## 背景与目标',
          '',
          '简要介绍本篇文档的核心主题。',
          '',
          '## 要点清单',
          '',
          '1. 第一步：准备基础环境与数据',
          '2. 第二步：复现核心示例与结果',
          '3. 第三步：总结关键结论与延伸阅读',
          '',
        ].join('\n'),
    },
    {
      id: 'changelog',
      label: 'CHANGELOG.md',
      summary: '仓库版本变更与更新日志（仓库根目录）',
      defaultFilename: 'CHANGELOG.md',
      defaultToRepoRoot: true,
      language: 'markdown',
      buildContent: ({ projectName }) => {
        const today = new Date().toISOString().slice(0, 10);
        return [
          `# Changelog · ${projectName || 'Project'}`,
          '',
          `## [0.1.0] - ${today}`,
          '',
          '### Added',
          '- 初始化公开仓库目录结构与说明文档',
          '',
        ].join('\n');
      },
    },
    {
      id: 'contributing',
      label: 'CONTRIBUTING.md',
      summary: '开源协作与贡献指南（仓库根目录）',
      defaultFilename: 'CONTRIBUTING.md',
      defaultToRepoRoot: true,
      language: 'markdown',
      buildContent: ({ projectName }) =>
        [
          `# 参与贡献 · ${projectName || 'Project'}`,
          '',
          '欢迎通过 Issue 或 Pull Request 完善内容、修正笔误或补充实验案例。',
          '',
          '## 提交步骤',
          '',
          '1. Fork 本仓库并创建新分支（`git checkout -b feat/your-topic`）',
          '2. 保持文档排版清晰、代码示例可复现',
          '3. 提交 Pull Request 并说明改动动机',
          '',
        ].join('\n'),
    },
    {
      id: 'license-mit',
      label: 'LICENSE (MIT)',
      summary: '标准 MIT 开源许可证（仓库根目录）',
      defaultFilename: 'LICENSE',
      defaultToRepoRoot: true,
      language: 'text',
      buildContent: ({ authorName }) => {
        const year = new Date().getFullYear();
        const holder = authorName.trim() || 'Author';
        return [
          'MIT License',
          '',
          `Copyright (c) ${year} ${holder}`,
          '',
          'Permission is hereby granted, free of charge, to any person obtaining a copy',
          'of this software and associated documentation files (the "Software"), to deal',
          'in the Software without restriction, including without limitation the rights',
          'to use, copy, modify, merge, publish, distribute, sublicense, and/or sell',
          'copies of the Software, and to permit persons to whom the Software is',
          'furnished to do so, subject to the following conditions:',
          '',
          'The above copyright notice and this permission notice shall be included in all',
          'copies or substantial portions of the Software.',
          '',
          'THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR',
          'IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,',
          'FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE',
          'AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER',
          'LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,',
          'OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE',
          'SOFTWARE.',
          '',
        ].join('\n');
      },
    },
    {
      id: 'script',
      label: '脚本 / 配置',
      summary: '如 requirements.txt、demo.py、config.yaml 或 .gitignore',
      defaultFilename: 'requirements.txt',
      defaultToRepoRoot: true,
      language: 'text',
      buildContent: () =>
        [
          '# 项目依赖清单',
          'numpy>=1.26',
          'pandas>=2.2',
          'matplotlib>=3.8',
          '',
        ].join('\n'),
    },
  ];

export function detectCustomFileLanguage(filename: string): string {
  const lower = filename.trim().toLowerCase();
  if (
    lower.endsWith('.md') ||
    lower.endsWith('.markdown') ||
    lower.endsWith('.mdx')
  ) {
    return 'markdown';
  }
  if (lower.endsWith('.py')) return 'python';
  if (lower.endsWith('.ts') || lower.endsWith('.tsx')) return 'typescript';
  if (lower.endsWith('.js') || lower.endsWith('.jsx')) return 'javascript';
  if (lower.endsWith('.rs')) return 'rust';
  if (lower.endsWith('.cpp') || lower.endsWith('.cc') || lower.endsWith('.h'))
    return 'cpp';
  if (lower.endsWith('.java')) return 'java';
  if (lower.endsWith('.r')) return 'r';
  if (lower.endsWith('.sql')) return 'sql';
  if (lower.endsWith('.json')) return 'json';
  if (lower.endsWith('.yaml') || lower.endsWith('.yml')) return 'yaml';
  if (lower.endsWith('.toml')) return 'toml';
  if (lower.endsWith('.sh') || lower.endsWith('.bash')) return 'bash';
  if (lower.endsWith('.css')) return 'css';
  if (lower.endsWith('.html')) return 'html';
  return 'text';
}

export function isRootConventionFilename(filename: string): boolean {
  const base = filename.trim().split(/[\\/]/).pop()?.toLowerCase() ?? '';
  return (
    base === 'readme.md' ||
    base === 'readme' ||
    base === 'license' ||
    base === 'license.md' ||
    base === 'changelog.md' ||
    base === 'contributing.md' ||
    base === 'code_of_conduct.md' ||
    base === '.gitignore' ||
    base === 'requirements.txt' ||
    base === 'pyproject.toml' ||
    base === 'dockerfile' ||
    base === 'makefile'
  );
}

export function sanitizeCustomRepoPath(raw: string): string {
  return raw
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\/+/, '')
    .split('/')
    .map((seg) => seg.trim())
    .filter((seg) => seg && seg !== '.' && seg !== '..' && seg !== '.git')
    .join('/');
}

/**
 * Hydrates manifest items with live Jupyter notebook & custom inline content so Rust can diff,
 * security-scan, and write the complete mirror repository.
 */
export function buildPublishExportPayloads(
  items: readonly PublishManifestItem[],
  notebooks?: readonly CodeLabSavedFile[],
): PublishExportItemPayload[] {
  const collection = notebooks ?? loadCodeLabCollection();
  const byNotebookId = new Map(collection.map((nb) => [nb.id, nb]));

  return items.map((item) => {
    if (item.sourceKind === 'custom') {
      const cleanCustomPath = item.customTargetPath?.trim()
        ? sanitizeCustomRepoPath(item.customTargetPath)
        : null;
      return {
        id: item.id,
        sourceKind: 'custom',
        folder: item.folder,
        title: item.title,
        slug: item.slug,
        sourcePath: null,
        sourceRoot: null,
        language: item.language ?? detectCustomFileLanguage(item.title),
        customTargetPath: cleanCustomPath || null,
        inlineMarkdown: item.inlineContent ?? '',
        inlineIpynbJson: null,
        inlineAssets: [],
      };
    }

    if (item.sourceKind === 'jupyter') {
      const nb = item.notebookId
        ? byNotebookId.get(item.notebookId)
        : undefined;
      if (nb) {
        const serialized = serializeCodeLabToPublishBundle(nb, item.id);
        return {
          id: item.id,
          sourceKind: 'jupyter',
          folder: item.folder,
          title: item.title,
          slug: item.slug,
          sourcePath: null,
          sourceRoot: null,
          language: nb.language,
          customTargetPath: null,
          inlineMarkdown: serialized.markdown,
          inlineIpynbJson: serialized.ipynbJson,
          inlineAssets: serialized.assets,
        };
      }
      return {
        id: item.id,
        sourceKind: 'jupyter',
        folder: item.folder,
        title: item.title,
        slug: item.slug,
        sourcePath: null,
        sourceRoot: null,
        language: item.language ?? 'python',
        customTargetPath: null,
        inlineMarkdown: '',
        inlineIpynbJson: '',
        inlineAssets: [],
      };
    }

    const cleanExplicitPath = item.customTargetPath?.trim()
      ? sanitizeCustomRepoPath(item.customTargetPath)
      : null;
    return {
      id: item.id,
      sourceKind: item.sourceKind,
      folder: item.folder,
      title: item.title,
      slug: item.slug,
      sourcePath: item.sourcePath ?? null,
      sourceRoot: item.sourceRoot ?? null,
      language: item.language ?? null,
      customTargetPath: cleanExplicitPath || null,
      inlineMarkdown: null,
      inlineIpynbJson: null,
      inlineAssets: [],
    };
  });
}

export interface LocalImportFileDescriptor {
  fileName: string;
  ext: string;
  badge: string;
  isHtml: boolean;
  isRootSuggested: boolean;
  language: string;
}

const LOCAL_BINARY_EXTS = new Set([
  'png',
  'jpg',
  'jpeg',
  'gif',
  'webp',
  'ico',
  'bmp',
  'pdf',
  'zip',
  'gz',
  'tar',
  'xlsx',
  'xls',
  'docx',
  'pptx',
  'wasm',
  'mp3',
  'mp4',
  'wav',
  'ttf',
  'woff',
  'woff2',
]);

export function describeLocalImportFile(
  filePathOrName: string,
): LocalImportFileDescriptor {
  const clean = filePathOrName.replace(/\\/g, '/').trim();
  const fileName = clean.split('/').pop() || clean || 'untitled';
  const dot = fileName.lastIndexOf('.');
  const ext = dot > 0 ? fileName.slice(dot + 1).toLowerCase() : '';
  const isHtml = ext === 'html' || ext === 'htm';
  const lower = fileName.toLowerCase();
  const isRootSuggested =
    lower === 'index.html' ||
    lower === '404.html' ||
    isRootConventionFilename(fileName);
  const badge = isHtml ? 'HTML' : ext ? ext.slice(0, 5).toUpperCase() : 'FILE';
  const language = isHtml
    ? 'html'
    : LOCAL_BINARY_EXTS.has(ext)
      ? 'binary'
      : detectCustomFileLanguage(fileName);
  return {
    fileName,
    ext,
    badge,
    isHtml,
    isRootSuggested,
    language,
  };
}

export function countPendingPublishItems(
  manifest: Pick<PublishManifest, 'items'>,
): number {
  return manifest.items.filter((item) => !item.lastSyncedHash).length;
}

export function countAllPendingPublishItems(store: PublishStore): number {
  return store.projects.reduce(
    (sum, proj) => sum + countPendingPublishItems(proj),
    0,
  );
}

/* ─── Hierarchical Nested Folder Helpers (aligned with Knowledge Base UX) ── */

export interface PublishFolderTreeNode {
  path: string;
  name: string;
  depth: number;
  children: PublishFolderTreeNode[];
  items: PublishManifestItem[];
  totalItemsCount: number;
}

export interface PublishFolderOption {
  path: string;
  name: string;
  depth: number;
}

/**
 * Normalizes a publish folder path (e.g. `第一周 / 线性代数\\矩阵` -> `第一周/线性代数/矩阵`).
 */
export function normalizePublishFolderPath(value: string): string {
  return value
    .replace(/\\/g, '/')
    .split('/')
    .map((segment) => segment.trim())
    .filter(
      (segment) => segment.length > 0 && segment !== '.' && segment !== '..',
    )
    .join('/');
}

/**
 * Resolves the target folder path when creating a folder or subfolder.
 * Mirrors Knowledge Base's `resolveNewKnowledgeCategoryPath`:
 * - When `selectedParent` is set, creates inside it (supports `a/b` multi-level input).
 * - When `selectedParent` is null/empty, creates a root folder (also supports `a/b`).
 */
export function resolveNewPublishFolderPath(
  inputName: string,
  selectedParent: string | null,
): string {
  const cleanInput = normalizePublishFolderPath(inputName);
  if (!cleanInput) return '';
  const cleanParent = selectedParent
    ? normalizePublishFolderPath(selectedParent)
    : '';
  if (!cleanParent) return cleanInput;
  if (cleanInput === cleanParent || cleanInput.startsWith(`${cleanParent}/`)) {
    return cleanInput;
  }
  return `${cleanParent}/${cleanInput}`;
}

/**
 * Expands `a/b/c` into `['a', 'a/b', 'a/b/c']` so ancestor folders always exist and expand.
 */
export function expandPublishFolderAncestors(folderPath: string): string[] {
  const clean = normalizePublishFolderPath(folderPath);
  if (!clean) return [];
  const segs = clean.split('/');
  const out: string[] = [];
  let acc = '';
  for (const seg of segs) {
    acc = acc ? `${acc}/${seg}` : seg;
    out.push(acc);
  }
  return out;
}

/**
 * Adds a folder (and any missing ancestor paths) into `folders` without duplicates.
 */
export function addPublishFolderPath(
  folders: readonly string[],
  targetPath: string,
): string[] {
  const ancestors = expandPublishFolderAncestors(targetPath);
  if (ancestors.length === 0) return [...folders];
  const next = folders
    .map((f) => normalizePublishFolderPath(f))
    .filter(Boolean);
  const seen = new Set(next);
  for (const path of ancestors) {
    if (!seen.has(path)) {
      seen.add(path);
      next.push(path);
    }
  }
  return next;
}

interface MutablePublishFolderNode {
  path: string;
  name: string;
  depth: number;
  children: Map<string, MutablePublishFolderNode>;
  items: PublishManifestItem[];
}

/**
 * Builds a hierarchical folder tree from `folders` and filtered `itemsByFolder`,
 * preserving user insertion order while nesting `/`-delimited subfolders cleanly.
 */
export function buildPublishFolderTree(
  folders: readonly string[],
  itemsByFolder: ReadonlyMap<string, PublishManifestItem[]>,
): PublishFolderTreeNode[] {
  const roots = new Map<string, MutablePublishFolderNode>();

  const ensureNode = (rawPath: string): MutablePublishFolderNode | null => {
    const clean = normalizePublishFolderPath(rawPath);
    if (!clean) return null;
    const segments = clean.split('/');
    let currentMap = roots;
    let parentPath = '';
    let node: MutablePublishFolderNode | undefined;

    for (let i = 0; i < segments.length; i += 1) {
      const seg = segments[i];
      const currentPath = parentPath ? `${parentPath}/${seg}` : seg;
      node = currentMap.get(seg);
      if (!node) {
        node = {
          path: currentPath,
          name: seg,
          depth: i,
          children: new Map(),
          items: [],
        };
        currentMap.set(seg, node);
      }
      parentPath = currentPath;
      currentMap = node.children;
    }

    return node ?? null;
  };

  for (const rawFolder of folders) {
    ensureNode(rawFolder);
  }

  for (const [rawFolder, bucket] of itemsByFolder.entries()) {
    const node = ensureNode(rawFolder);
    if (node && bucket.length > 0) {
      node.items.push(...bucket);
    }
  }

  const finalize = (node: MutablePublishFolderNode): PublishFolderTreeNode => {
    const children = [...node.children.values()].map(finalize);
    const totalItemsCount =
      node.items.length +
      children.reduce((sum, child) => sum + child.totalItemsCount, 0);
    return {
      path: node.path,
      name: node.name,
      depth: node.depth,
      children,
      items: node.items,
      totalItemsCount,
    };
  };

  return [...roots.values()].map(finalize);
}

/**
 * Flattens a folder tree into pre-order options for hierarchical `<select>` menus
 * and expand/collapse-all controls.
 */
export function flattenPublishFolderTree(
  nodes: readonly PublishFolderTreeNode[],
): PublishFolderOption[] {
  const out: PublishFolderOption[] = [];
  const walk = (list: readonly PublishFolderTreeNode[]) => {
    for (const node of list) {
      out.push({ path: node.path, name: node.name, depth: node.depth });
      if (node.children.length > 0) walk(node.children);
    }
  };
  walk(nodes);
  return out;
}

/**
 * Formats a folder option label for `<select>` dropdowns with crisp tree indentation.
 */
export function formatPublishFolderOptionLabel(
  opt: PublishFolderOption,
): string {
  if (opt.depth <= 0) return opt.name;
  return `${'\u3000'.repeat(opt.depth)}└ ${opt.name}`;
}

/**
 * Renames the leaf segment of `oldPath` and cascades cleanly to all nested subfolders
 * and items under `oldPath/...`.
 */
export function renamePublishFolderPaths(
  folders: readonly string[],
  items: readonly PublishManifestItem[],
  oldPath: string,
  newLeafName: string,
): {
  nextPath: string;
  folders: string[];
  items: PublishManifestItem[];
} {
  const cleanOld = normalizePublishFolderPath(oldPath);
  const cleanLeaf = newLeafName
    .trim()
    .replace(/\\/g, '/')
    .split('/')
    .map((s) => s.trim())
    .filter((s) => s.length > 0 && s !== '.' && s !== '..')
    .join('');
  if (!cleanOld || !cleanLeaf) {
    return { nextPath: cleanOld, folders: [...folders], items: [...items] };
  }
  const lastSlash = cleanOld.lastIndexOf('/');
  const parentPrefix = lastSlash >= 0 ? cleanOld.slice(0, lastSlash) : '';
  const nextPath = parentPrefix ? `${parentPrefix}/${cleanLeaf}` : cleanLeaf;
  if (nextPath === cleanOld) {
    return { nextPath: cleanOld, folders: [...folders], items: [...items] };
  }

  const remap = (p: string): string => {
    const norm = normalizePublishFolderPath(p);
    if (norm === cleanOld) return nextPath;
    if (norm.startsWith(`${cleanOld}/`)) {
      return `${nextPath}${norm.slice(cleanOld.length)}`;
    }
    return norm;
  };

  const nextFolders: string[] = [];
  const seen = new Set<string>();
  for (const f of folders) {
    const mapped = remap(f);
    if (mapped && !seen.has(mapped)) {
      seen.add(mapped);
      nextFolders.push(mapped);
    }
  }
  for (const anc of expandPublishFolderAncestors(nextPath)) {
    if (!seen.has(anc)) {
      seen.add(anc);
      nextFolders.push(anc);
    }
  }

  const nextItems = items.map((item) => {
    const mapped = remap(item.folder);
    return mapped === item.folder ? item : { ...item, folder: mapped };
  });

  return { nextPath, folders: nextFolders, items: nextItems };
}

/**
 * Deletes `targetPath` and any descendant subfolders. Items inside the removed subtree
 * are safely moved to the parent folder (if deleting a subfolder) or to the first remaining folder.
 */
export function deletePublishFolderPaths(
  folders: readonly string[],
  items: readonly PublishManifestItem[],
  targetPath: string,
): {
  folders: string[];
  items: PublishManifestItem[];
  fallbackFolder: string;
} {
  const cleanTarget = normalizePublishFolderPath(targetPath);
  const isWithinTarget = (p: string) => {
    const norm = normalizePublishFolderPath(p);
    return norm === cleanTarget || norm.startsWith(`${cleanTarget}/`);
  };

  const remaining = folders
    .map((f) => normalizePublishFolderPath(f))
    .filter((f) => Boolean(f) && !isWithinTarget(f));

  const lastSlash = cleanTarget.lastIndexOf('/');
  const parentPath = lastSlash >= 0 ? cleanTarget.slice(0, lastSlash) : '';

  let nextFolders = remaining;
  if (parentPath && !nextFolders.includes(parentPath)) {
    nextFolders = [parentPath, ...nextFolders];
  }
  if (nextFolders.length === 0) {
    nextFolders = ['精选内容'];
  }

  const fallbackFolder =
    parentPath && nextFolders.includes(parentPath)
      ? parentPath
      : nextFolders[0];

  const nextItems = items.map((item) =>
    isWithinTarget(item.folder) ? { ...item, folder: fallbackFolder } : item,
  );

  return {
    folders: nextFolders,
    items: nextItems,
    fallbackFolder,
  };
}

export type PublishItemDropTarget =
  | { kind: 'into-folder'; folderPath: string }
  | { kind: 'before-item'; targetItemId: string; folderPath: string }
  | { kind: 'after-item'; targetItemId: string; folderPath: string };

/**
 * Moves and/or reorders a manifest item via drag-and-drop:
 * - `into-folder`: moves the item into `folderPath` (appended after existing items of that folder).
 * - `before-item` / `after-item`: moves the item into `folderPath` and positions it right before/after `targetItemId`.
 */
export function movePublishManifestItem(
  items: readonly PublishManifestItem[],
  itemId: string,
  target: PublishItemDropTarget,
): {
  items: PublishManifestItem[];
  changed: boolean;
  targetFolder: string;
} {
  const sourceIdx = items.findIndex((i) => i.id === itemId);
  if (sourceIdx < 0) {
    return { items: [...items], changed: false, targetFolder: '' };
  }

  const targetFolder = normalizePublishFolderPath(target.folderPath);
  if (!targetFolder) {
    return { items: [...items], changed: false, targetFolder: '' };
  }

  const sourceItem = items[sourceIdx];
  const sourceFolder = normalizePublishFolderPath(sourceItem.folder);

  const buildMovedItem = (): PublishManifestItem => {
    if (sourceFolder === targetFolder) return sourceItem;
    let nextCustomTargetPath = sourceItem.customTargetPath;
    if (
      nextCustomTargetPath &&
      sourceFolder &&
      nextCustomTargetPath.startsWith(`${sourceFolder}/`)
    ) {
      nextCustomTargetPath = `${targetFolder}${nextCustomTargetPath.slice(sourceFolder.length)}`;
    }
    return {
      ...sourceItem,
      folder: targetFolder,
      customTargetPath: nextCustomTargetPath,
    };
  };

  if (target.kind === 'into-folder') {
    if (sourceFolder === targetFolder) {
      return { items: [...items], changed: false, targetFolder };
    }
    const movedItem = buildMovedItem();
    const remaining = items.filter((i) => i.id !== itemId);
    let lastInTarget = -1;
    for (let i = 0; i < remaining.length; i += 1) {
      if (normalizePublishFolderPath(remaining[i].folder) === targetFolder) {
        lastInTarget = i;
      }
    }
    const insertIdx = lastInTarget >= 0 ? lastInTarget + 1 : remaining.length;
    const next = [...remaining];
    next.splice(insertIdx, 0, movedItem);
    return { items: next, changed: true, targetFolder };
  }

  if (target.targetItemId === itemId) {
    return { items: [...items], changed: false, targetFolder };
  }

  const remaining = items.filter((i) => i.id !== itemId);
  const anchorIdx = remaining.findIndex((i) => i.id === target.targetItemId);
  if (anchorIdx < 0) {
    return { items: [...items], changed: false, targetFolder };
  }

  const insertIdx = target.kind === 'before-item' ? anchorIdx : anchorIdx + 1;
  const movedItem = buildMovedItem();
  const next = [...remaining];
  next.splice(insertIdx, 0, movedItem);

  const changed =
    sourceFolder !== targetFolder ||
    next.some((item, idx) => item.id !== items[idx]?.id);

  return { items: next, changed, targetFolder };
}
