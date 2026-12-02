export type MineruRuntime = 'auto' | 'local_cli' | 'wsl_cli' | 'local_http';

export type MineruBackend =
  | 'flash'
  | 'basic'
  | 'standard'
  | 'advanced'
  | 'pipeline'
  | 'hybrid-auto-engine'
  | 'vlm-auto-engine'
  | 'vlm-transformers'
  | 'vlm-http-client';

export type MineruDevice = 'auto' | 'cuda' | 'cpu';

export type MineruLang = 'ch' | 'en' | 'japan' | 'korean' | 'chinese_cht';

export type MineruParseMethod = 'auto' | 'txt' | 'ocr';

export type MineruModelSource = 'modelscope' | 'huggingface' | 'local';

export interface MineruConfig {
  runtime: MineruRuntime;
  backend: MineruBackend;
  device: MineruDevice;
  lang: MineruLang;
  parseMethod: MineruParseMethod;
  formulaEnable: boolean;
  tableEnable: boolean;
  modelSource: MineruModelSource;
  executablePath: string | null;
  wslDistro: string | null;
  localServerUrl: string | null;
}

export interface MineruGpuInfo {
  name: string;
  vramMb: number;
  recommendedBackend: string;
}

export interface MineruRuntimeProbe {
  available: boolean;
  executable: string | null;
  version: string | null;
  message: string;
}

export interface MineruWslProbe {
  available: boolean;
  distros: string[];
  activeDistro: string | null;
  executable: string | null;
  version: string | null;
  message: string;
}

export interface MineruHttpProbe {
  available: boolean;
  url: string | null;
  message: string;
}

export interface MineruStatus {
  ready: boolean;
  recommendedRuntime: string | null;
  gpu: MineruGpuInfo | null;
  uvAvailable: boolean;
  uvPath: string | null;
  pythonPath: string | null;
  managedVenvDir: string;
  localCli: MineruRuntimeProbe;
  wslCli: MineruWslProbe;
  localHttp: MineruHttpProbe;
  message: string;
}

export type MineruBlockType =
  | 'title'
  | 'text'
  | 'equation'
  | 'image'
  | 'table'
  | 'list'
  | 'code'
  | 'discarded';

export interface MineruBbox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface MineruContentBlock {
  id: number;
  pageNumber: number;
  type: MineruBlockType;
  textLevel: number | null;
  text: string | null;
  latex: string | null;
  html: string | null;
  imageRelPath: string | null;
  imageAbsPath: string | null;
  caption: string | null;
  footnote: string | null;
  bbox: MineruBbox;
}

export interface MineruParseStats {
  titleCount: number;
  paragraphCount: number;
  imageCount: number;
  tableCount: number;
  equationCount: number;
}

export interface MineruParsedDocument {
  schemaVersion: number;
  pdfSha256: string;
  runtime: string;
  backend: string;
  device: string;
  parsedAt: number;
  pageCount: number;
  markdown: string;
  imagesDir: string;
  blocks: MineruContentBlock[];
  stats: MineruParseStats;
}

export interface MineruProgressEvent {
  paperId: string;
  pdfSha256: string;
  stage: 'probing' | 'running' | 'normalizing' | 'done' | 'error' | 'cancelled';
  percent: number;
  message: string;
  logLine: string | null;
}

export interface MineruInstallProgressEvent {
  stage:
    | 'preparing'
    | 'venv'
    | 'mineru'
    | 'cuda_torch'
    | 'verifying'
    | 'done'
    | 'error'
    | 'cancelled';
  percent: number;
  message: string;
  logLine: string | null;
  done: boolean;
  error: string | null;
}

export interface MineruEpubResult {
  epubPath: string;
  title: string;
  chapterCount: number;
  imageCount: number;
}

export interface MineruExportFilesResult {
  outputDir: string;
  markdownPath: string;
  imageCount: number;
}
