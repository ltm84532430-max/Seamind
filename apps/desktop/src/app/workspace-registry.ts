import type { ActiveWorkspace, Theme } from './app-storage';

export type WorkspaceNavGroup = 'reading' | 'knowledge' | 'engineering';

export type WorkspaceNavIconId =
  | 'reader'
  | 'literature'
  | 'feed'
  | 'podcast'
  | 'player'
  | 'browser'
  | 'knowledge'
  | 'relations'
  | 'whiteboard'
  | 'exams'
  | 'tasks'
  | 'lab'
  | 'jupyter'
  | 'math'
  | 'development'
  | 'agent'
  | 'terminal';

export interface WorkspaceNavEntry {
  id: ActiveWorkspace;
  /** Nav items that map to multiple workspaces (e.g. knowledge <-> mindmap) */
  matches: readonly ActiveWorkspace[];
  label: string;
  shortLabel: string;
  group: WorkspaceNavGroup;
  icon: WorkspaceNavIconId;
  keepAlive: boolean;
  knowledgePage?: 'relations';
  feedSection?: 'podcasts';
}

export const WORKSPACE_NAV_GROUPS: ReadonlyArray<{
  id: WorkspaceNavGroup;
  label: string;
}> = [
  { id: 'reading', label: '阅读与输入' },
  { id: 'knowledge', label: '知识与构建' },
  { id: 'engineering', label: '代码与智能' },
];

export const WORKSPACE_NAV_ENTRIES: readonly WorkspaceNavEntry[] = [
  {
    id: 'reader',
    matches: ['reader'],
    label: '电子书',
    shortLabel: '书架',
    group: 'reading',
    icon: 'reader',
    keepAlive: true,
  },
  {
    id: 'literature',
    matches: ['literature'],
    label: '论文',
    shortLabel: '论文',
    group: 'reading',
    icon: 'literature',
    keepAlive: true,
  },
  {
    id: 'feed',
    matches: ['feed'],
    label: '订阅',
    shortLabel: '订阅',
    group: 'reading',
    icon: 'feed',
    keepAlive: true,
  },
  {
    id: 'feed',
    matches: ['feed'],
    label: '播客',
    shortLabel: '播客',
    group: 'reading',
    icon: 'podcast',
    keepAlive: true,
    feedSection: 'podcasts',
  },
  {
    id: 'player',
    matches: ['player'],
    label: '播放器',
    shortLabel: '视频',
    group: 'reading',
    icon: 'player',
    keepAlive: true,
  },
  {
    id: 'browser',
    matches: ['browser'],
    label: '浏览器',
    shortLabel: '网页',
    group: 'reading',
    icon: 'browser',
    keepAlive: true,
  },
  {
    id: 'knowledge',
    matches: ['knowledge', 'mindmap'],
    label: '知识库',
    shortLabel: '知识',
    group: 'knowledge',
    icon: 'knowledge',
    keepAlive: true,
  },
  {
    id: 'knowledge',
    matches: ['knowledge'],
    label: '关系图谱',
    shortLabel: '图谱',
    group: 'knowledge',
    icon: 'relations',
    keepAlive: true,
    knowledgePage: 'relations',
  },
  {
    id: 'whiteboard',
    matches: ['whiteboard'],
    label: '白板',
    shortLabel: '白板',
    group: 'knowledge',
    icon: 'whiteboard',
    keepAlive: true,
  },
  {
    id: 'exams',
    matches: ['exams'],
    label: '试卷',
    shortLabel: '试卷',
    group: 'knowledge',
    icon: 'exams',
    keepAlive: false,
  },
  {
    id: 'tasks',
    matches: ['tasks'],
    label: '任务',
    shortLabel: '任务',
    group: 'knowledge',
    icon: 'tasks',
    keepAlive: true,
  },
  {
    id: 'editor',
    matches: ['editor'],
    label: '编辑器',
    shortLabel: '代码',
    group: 'engineering',
    icon: 'lab',
    keepAlive: true,
  },
  {
    id: 'lab',
    matches: ['lab'],
    label: 'Jupyter',
    shortLabel: 'Jupyter',
    group: 'engineering',
    icon: 'jupyter',
    keepAlive: true,
  },
  {
    id: 'math',
    matches: ['math'],
    label: 'Math 工坊',
    shortLabel: 'Math',
    group: 'engineering',
    icon: 'math',
    keepAlive: true,
  },
  {
    id: 'development',
    matches: ['development'],
    label: '开发',
    shortLabel: '开发',
    group: 'engineering',
    icon: 'development',
    keepAlive: true,
  },
  {
    id: 'agent',
    matches: ['agent'],
    label: 'Agent',
    shortLabel: 'Agent',
    group: 'engineering',
    icon: 'agent',
    keepAlive: true,
  },
  {
    id: 'terminal',
    matches: ['terminal'],
    label: '终端',
    shortLabel: '终端',
    group: 'engineering',
    icon: 'terminal',
    keepAlive: true,
  },
];

export const WORKSPACE_SPLIT_OPTIONS: ReadonlyArray<{
  value: ActiveWorkspace;
  label: string;
}> = [
  { value: 'reader', label: '电子书' },
  { value: 'exams', label: '试卷' },
  { value: 'player', label: '播放器' },
  { value: 'knowledge', label: '知识库·文档' },
  { value: 'mindmap', label: '知识库·导图' },
  { value: 'whiteboard', label: '白板' },
  { value: 'editor', label: '编辑器' },
  { value: 'lab', label: 'Jupyter' },
  { value: 'math', label: 'Math 工坊' },
  { value: 'development', label: '开发' },
  { value: 'agent', label: 'Agent' },
  { value: 'terminal', label: '终端' },
  { value: 'tasks', label: '任务' },
  { value: 'literature', label: '论文' },
  { value: 'feed', label: '订阅' },
  { value: 'browser', label: '浏览器' },
];

export const THEME_OPTIONS: Record<
  Theme,
  {
    next: Theme;
    name: string;
    title: string;
    icon: 'moon' | 'sun' | 'compass' | 'sparkle';
  }
> = {
  dark: {
    next: 'navy',
    name: '暗色',
    title: '当前主题：暗色（点击切换为深蓝）',
    icon: 'moon',
  },
  navy: {
    next: 'purple',
    name: '深蓝',
    title: '当前主题：深蓝（点击切换为紫色）',
    icon: 'compass',
  },
  purple: {
    next: 'light',
    name: '紫色',
    title: '当前主题：紫色（点击切换为浅色）',
    icon: 'sparkle',
  },
  light: {
    next: 'dark',
    name: '浅色',
    title: '当前主题：浅色（点击切换为暗色）',
    icon: 'sun',
  },
};
