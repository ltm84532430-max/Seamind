export type BrowserClipMode =
  'article' | 'selection' | 'tables' | 'code' | 'links' | 'picker';

export type BrowserPageTheme = 'auto' | 'light' | 'warm' | 'dark';

export const CLIP_MODE_LABEL_ZH: Record<string, string> = {
  article: '正文',
  selection: '选区',
  tables: '表格',
  code: '代码',
  links: '链接',
  picker: '点选',
};

export function formatClipModeLabel(mode: string): string {
  return CLIP_MODE_LABEL_ZH[mode] ?? mode;
}

export interface BrowserViewportBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface BrowserProxyStatus {
  activeProxy: string | null;
  detectedSystemProxy: string | null;
  customProxy: string | null;
}

export interface BrowserTab {
  id: string;
  url: string;
  title: string;
  loading: boolean;
  incognito?: boolean;
  zoom: number;
  createdAt: number;
  /** True once a real HTTP(S) child WebView has been mounted for this tab */
  mounted: boolean;
}

export interface BrowserBookmark {
  id: string;
  url: string;
  title: string;
  folder: string;
  createdAt: number;
}

export interface BrowserHistoryItem {
  id: string;
  url: string;
  title: string;
  visitedAt: number;
}

export interface BrowserClipRecord {
  id: string;
  url: string;
  title: string;
  mode: string;
  preview: string;
  markdown: string;
  createdAt: number;
}

export interface BrowserClippedTable {
  index: number;
  caption: string;
  headers: string[];
  rows: string[][];
}

export interface BrowserClippedCodeBlock {
  index: number;
  language: string;
  code: string;
}

export interface BrowserClippedImage {
  src: string;
  alt: string;
  width: number;
  height: number;
}

export interface BrowserClippedLink {
  href: string;
  text: string;
  isScholarly: boolean;
}

export interface BrowserClipPayload {
  mode: string;
  url: string;
  title: string;
  author: string;
  siteName: string;
  excerpt: string;
  contentHtml: string;
  plainText: string;
  tables: BrowserClippedTable[];
  codeBlocks: BrowserClippedCodeBlock[];
  images: BrowserClippedImage[];
  links: BrowserClippedLink[];
}

export interface BrowserPageMeta {
  url: string;
  title: string;
}

export interface BrowserPickerPollResult {
  status: 'waiting' | 'picked' | 'cancelled' | string;
  payload: BrowserClipPayload | null;
}

export interface BrowserNavEventPayload {
  tabId: string;
  url: string;
  stage: 'navigate' | 'started' | 'finished' | string;
}

export interface BrowserOpenTabEventPayload {
  sourceTabId: string;
  url: string;
}
