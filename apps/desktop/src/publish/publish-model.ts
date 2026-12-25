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
  PublishSiteConfig,
  PublishSiteThemeId,
  PublishSyncHistoryEntry,
} from './publish-types';

export const PUBLISH_MANIFEST_STORAGE_KEY = 'seamind.publish.manifest.v1';
export const PUBLISH_MANIFEST_CHANGED_EVENT =
  'seamind:publish-manifest-changed';

export const DEFAULT_PUBLISH_FOLDERS = ['知识笔记', 'Jupyter 实验', '开源代码'];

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
    enableSite: true,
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

/**
 * Hydrates manifest items with live Jupyter notebook content so Rust can diff,
 * security-scan, and write the complete mirror repository.
 */
export function buildPublishExportPayloads(
  items: readonly PublishManifestItem[],
  notebooks?: readonly CodeLabSavedFile[],
): PublishExportItemPayload[] {
  const collection = notebooks ?? loadCodeLabCollection();
  const byNotebookId = new Map(collection.map((nb) => [nb.id, nb]));

  return items.map((item) => {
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
        inlineMarkdown: '',
        inlineIpynbJson: '',
        inlineAssets: [],
      };
    }

    return {
      id: item.id,
      sourceKind: item.sourceKind,
      folder: item.folder,
      title: item.title,
      slug: item.slug,
      sourcePath: item.sourcePath ?? null,
      sourceRoot: item.sourceRoot ?? null,
      language: item.language ?? null,
      inlineMarkdown: null,
      inlineIpynbJson: null,
      inlineAssets: [],
    };
  });
}

export function countPendingPublishItems(manifest: PublishManifest): number {
  return manifest.items.filter((item) => !item.lastSyncedHash).length;
}
