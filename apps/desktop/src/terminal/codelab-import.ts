import {
  getLastCodeLabSaveDiagnostic,
  loadCodeLabCollection,
  loadCodeLabFolders,
  makeCodeLabCellId,
  parseIpynbJson,
  saveCodeLabCollection,
  saveCodeLabFolders,
  UNCATEGORIZED_CODELAB_FOLDER,
  type CodeLabSavedFile,
} from './terminal-codelab-model';
import type { TerminalCodeLabLanguage } from './terminal-types';

const languages = new Map<string, TerminalCodeLabLanguage>([
  ['py', 'python'],
  ['pyw', 'python'],
  ['sql', 'sql'],
  ['r', 'r'],
  ['c', 'c'],
  ['h', 'c'],
  ['cc', 'cpp'],
  ['cpp', 'cpp'],
  ['cxx', 'cpp'],
  ['hh', 'cpp'],
  ['hpp', 'cpp'],
  ['hxx', 'cpp'],
]);
export const IMPORT_ACCEPT = ['ipynb', ...languages.keys()]
  .map((ext) => '.' + ext)
  .join(',');
export const MAX_IMPORT_COUNT = 200;
export const MAX_IMPORT_BYTES = 32 * 1024 * 1024;
const excluded = new Set([
  '.git',
  '.svn',
  '.hg',
  '.venv',
  'venv',
  '__pycache__',
  'node_modules',
  'build',
  'dist',
  'target',
  '.tox',
  '.ipynb_checkpoints',
  '.idea',
  '.vscode',
]);

export interface ImportCandidate {
  file: File;
  path: string;
  directory: string;
  language: TerminalCodeLabLanguage | 'ipynb';
}

export function collectImportFiles(files: File[]): ImportCandidate[] {
  const items: ImportCandidate[] = [];
  for (const file of files) {
    const path = file.webkitRelativePath || file.name;
    const parts = path.split('/');
    parts.pop();
    if (
      parts.some(
        (part) =>
          !part.trim() ||
          part === '..' ||
          part === '.' ||
          part.includes('\\') ||
          [...part].some((ch) => ch.charCodeAt(0) < 32),
      ) ||
      parts.slice(1).some((part) => excluded.has(part.toLowerCase()))
    )
      continue;
    const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
    const language = ext === 'ipynb' ? ext : languages.get(ext);
    if (!language || !file.name.includes('.')) continue;
    items.push({ file, path, language, directory: parts.join('/') });
  }
  return items;
}

async function readSource({
  file,
  language,
}: ImportCandidate): Promise<Pick<CodeLabSavedFile, 'language' | 'cells'>> {
  const limit = language === 'ipynb' ? 16 : 2;
  if (file.size > limit * 1024 * 1024)
    throw new Error('单个文件超过 ' + limit + ' MB');
  const bytes = await file.arrayBuffer();
  let source: string;
  try {
    source = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    throw new Error('请先转换为 UTF-8 编码');
  }
  if (source.includes('\0')) throw new Error('文件含二进制内容');
  if (language === 'ipynb') {
    try {
      const parsed = parseIpynbJson(source, { external: true });
      return { language: parsed.language, cells: parsed.cells };
    } catch (error) {
      if (error instanceof SyntaxError || error instanceof TypeError)
        throw new Error('实验本格式无效');
      throw error;
    }
  }
  return {
    language,
    cells: [
      {
        id: makeCodeLabCellId(),
        kind: 'code',
        language,
        source,
        stdinInput: '',
        executionCount: null,
        status: 'idle',
        outputs: [],
      },
    ],
  };
}

export async function importCodeLabFiles(
  items: ImportCandidate[],
  destination: string,
) {
  if (
    !items.length ||
    items.length > MAX_IMPORT_COUNT ||
    items.reduce((n, item) => n + item.file.size, 0) > MAX_IMPORT_BYTES
  ) {
    throw new Error('每次可导入 1 至 200 个文件，总计不超过 32 MB');
  }
  const added: CodeLabSavedFile[] = [];
  const errors: string[] = [];
  for (const item of items) {
    try {
      const { language, cells } = await readSource(item);
      const base =
        destination === UNCATEGORIZED_CODELAB_FOLDER ? '' : destination;
      const folder =
        [base, item.directory].filter(Boolean).join('/') ||
        UNCATEGORIZED_CODELAB_FOLDER;
      added.push({
        id: 'codelab-' + crypto.randomUUID(),
        title: item.file.name,
        folder,
        language,
        cells,
        prologueSource: language === 'cpp' || language === 'c' ? '' : undefined,
        tags: [language, folder],
        starred: false,
        updatedAt: Date.now(),
      });
    } catch (error) {
      errors.push(
        item.path +
          ' · ' +
          (error instanceof Error ? error.message : '读取失败'),
      );
    }
  }
  if (!added.length) return { added, errors, renamed: 0 };

  // Read the current collection after file I/O so edits made during selection survive.
  const current = loadCodeLabCollection();
  const key = (file: CodeLabSavedFile) =>
    (file.folder + '/' + file.title).toLowerCase();
  const used = new Set(current.map(key));
  let renamed = 0;
  for (const file of added) {
    const initial = file.title;
    const dot = initial.lastIndexOf('.');
    let n = 2;
    while (used.has(key(file))) {
      file.title =
        initial.slice(0, dot) + ' (' + n++ + ')' + initial.slice(dot);
    }
    if (file.title !== initial) renamed++;
    used.add(key(file));
  }
  const combined = [...added, ...current];
  if (!saveCodeLabCollection(combined, { allowCodeOnly: false })) {
    throw new Error(
      getLastCodeLabSaveDiagnostic() || '保存失败，请减少导入的文件',
    );
  }
  saveCodeLabFolders(loadCodeLabFolders(combined));
  return { added, errors, renamed };
}
