export type NoteKind = 'mindmap' | 'doc';

export interface NoteSummary {
  id: string;
  relativePath: string;
  title: string;
  category: string;
  kind: NoteKind;
  mapType: string;
  tags: string[];
  updatedAt: number;
}

export interface LibraryList {
  documents: NoteSummary[];
  categories: string[];
}

export interface OpenedNote {
  document: NoteSummary;
  markdown: string;
}

export interface SaveNoteInput {
  id: string | null;
  title: string;
  category: string;
  kind: NoteKind;
  mapType: string;
  tags: string[];
  markdown: string;
}

export interface NoteTemplate {
  id: string;
  label: string;
  description: string;
  title: string;
  tags: string[];
  markdown: string;
}

const META_PREFIX = '<!-- markmap-desktop: ';

export const NOTE_TEMPLATES: readonly NoteTemplate[] = [
  {
    id: 'blank',
    label: '空白笔记',
    description: '从标题开始记',
    title: '未命名笔记',
    tags: [],
    markdown: '# 未命名笔记\n\n',
  },
  {
    id: 'concept',
    label: '概念',
    description: '定义、公式和关联',
    title: '概念笔记',
    tags: ['笔记'],
    markdown: [
      '# 概念名称',
      '',
      '## 核心定义',
      '',
      '用一句话写下这个概念解决什么问题。',
      '',
      '## 关键关系',
      '',
      '- 前提：',
      '- 结论：',
      '',
    ].join('\n'),
  },
  {
    id: 'reading',
    label: '阅读',
    description: '论点、摘录和批注',
    title: '阅读札记',
    tags: ['阅读'],
    markdown: [
      '# 阅读札记',
      '',
      '## 核心问题与结论',
      '',
      '- 作者要解决什么：',
      '- 最关键的论点：',
      '',
      '## 摘录与批注',
      '',
      '- ',
      '',
    ].join('\n'),
  },
  {
    id: 'review',
    label: '复盘',
    description: '目标、取舍和行动',
    title: '项目记录',
    tags: ['复盘'],
    markdown: [
      '# 项目记录',
      '',
      '## 背景与目标',
      '',
      '这一阶段要达成的结果。',
      '',
      '## 行动项',
      '',
      '- [ ] ',
      '',
    ].join('\n'),
  },
];

export function mindmapMarkdown(title: string): string {
  return `# ${title}\n\n## 分支\n\n- 要点\n`;
}

export function newNoteId(): string {
  const random = Math.random().toString(16).slice(2, 8);
  return `m${Date.now().toString(16)}${random}`;
}

export function sanitizeCategory(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  const parts = trimmed.split(/[/\\]/).map((segment) => segment.trim());
  if (
    parts.length > 4 ||
    parts.some(
      (segment) =>
        !segment ||
        segment === '.' ||
        segment === '..' ||
        segment.length > 40 ||
        segment.includes('\0') ||
        /[<>:"|?*]/.test(segment),
    )
  ) {
    throw new Error('分类路径无效。');
  }
  return parts.join('/');
}

export function normalizeTags(tags: string[]): string[] {
  const normalized: string[] = [];
  for (const tag of tags) {
    const value = tag.trim().slice(0, 24);
    if (
      !value ||
      normalized.some(
        (existing) => existing.toLowerCase() === value.toLowerCase(),
      )
    ) {
      continue;
    }
    normalized.push(value);
    if (normalized.length === 12) break;
  }
  return normalized;
}

function normalizeNewlines(markdown: string): string {
  return markdown
    .replace(/^\uFEFF/, '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n');
}

export function stripLibraryHeader(markdown: string): string {
  const normalized = normalizeNewlines(markdown);
  const breakAt = normalized.indexOf('\n');
  if (breakAt < 0) return normalized;
  const firstLine = normalized.slice(0, breakAt).trim();
  if (!firstLine.startsWith(META_PREFIX)) return normalized;
  return normalized.slice(breakAt + 1).replace(/^\n+/, '');
}

export function composeLibraryFile(
  document: NoteSummary,
  markdown: string,
): string {
  const meta: Record<string, unknown> = {
    id: document.id,
    title: document.title,
    mapType: document.mapType,
    tags: document.tags,
    createdAt: document.updatedAt,
    updatedAt: document.updatedAt,
    origin: 'manual',
  };
  if (document.kind === 'doc') meta.kind = 'doc';
  return `${META_PREFIX}${JSON.stringify(meta)} -->\n\n${normalizeNewlines(markdown)}`;
}

export function kindFromHeader(markdown: string): NoteKind {
  const normalized = normalizeNewlines(markdown);
  const firstLine = normalized.split('\n', 1)[0]?.trim() ?? '';
  if (!firstLine.startsWith(META_PREFIX) || !firstLine.endsWith('-->'))
    return 'doc';
  const json = firstLine.slice(META_PREFIX.length, firstLine.length - 3).trim();
  try {
    const meta = JSON.parse(json) as { kind?: string };
    return meta.kind === 'doc' ? 'doc' : 'mindmap';
  } catch {
    return 'doc';
  }
}

export function formatLibraryTime(updatedAt: number): string {
  if (!updatedAt) return '';
  const elapsed = Date.now() - updatedAt;
  if (elapsed < 60_000) return '刚刚';
  if (elapsed < 3_600_000) return `${Math.floor(elapsed / 60_000)} 分钟前`;
  if (elapsed < 86_400_000) return `${Math.floor(elapsed / 3_600_000)} 小时前`;
  const date = new Date(updatedAt);
  const month = `${date.getMonth() + 1}`.padStart(2, '0');
  const day = `${date.getDate()}`.padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}

export function seedLibrary(): OpenedNote[] {
  const updatedAt = Date.now();
  const mindmap: NoteSummary = {
    id: 'seedmind',
    relativePath: 'seedmind.md',
    title: '海洋之心',
    category: '',
    kind: 'mindmap',
    mapType: '通用',
    tags: ['导图'],
    updatedAt,
  };
  const note: NoteSummary = {
    id: 'seednote',
    relativePath: '笔记/seednote.md',
    title: '手机上的知识库',
    category: '笔记',
    kind: 'doc',
    mapType: '文档',
    tags: ['笔记'],
    updatedAt,
  };
  return [
    {
      document: mindmap,
      markdown:
        '# 海洋之心\n\n## 文库\n\n- 笔记和导图都是 Markdown 文件\n- 分类对应文件夹\n\n## 导图\n\n- 双指缩放、拖动画布\n- 点圆点折叠分支\n- 在原文里改字后再看导图\n\n## 播放\n\n- YouTube 与 DASH\n- 进度留在这台手机上\n',
    },
    {
      document: note,
      markdown:
        '# 手机上的知识库\n\n这篇是笔记。文库可以按标题搜索，也可以按分类筛选。\n\n## 怎么用\n\n- 新建导图后，在原文里用标题和列表组织分支\n- 切回导图会按这份 Markdown 重新展开\n',
    },
  ];
}
