import { invoke } from '@tauri-apps/api/core';
import type { NotebookPerformanceReport } from '../terminal/codelab-performance';

export type TraceTool = 'viztracer' | 'appmap';
export type DevelopmentRunTool = TraceTool | 'notebook' | 'jaeger' | 'otlp';

export type DevelopmentSource =
  | { kind: 'file'; root: string; path: string }
  | { kind: 'editor'; name: string; text: string; cwd?: string };

export interface DevelopmentLocations {
  referenceRoot: string;
  desktop: string | null;
  localPython: string | null;
}

export interface DevelopmentEntry {
  name: string;
  path: string;
  directory: boolean;
  size: number;
}

export interface DevelopmentListing {
  entries: DevelopmentEntry[];
  truncated: boolean;
}

export interface DevelopmentRun {
  id: string;
  title: string;
  tool: DevelopmentRunTool;
  toolVersion: string | null;
  startedAt: number;
  durationMs: number | null;
  exitCode: number | null;
  status: 'success' | 'failed' | 'interrupted' | 'imported';
  hasReport: boolean;
  sourcePath: string | null;
  sourceRoot: string | null;
  sourceHash: string | null;
  note: string | null;
}

export interface DevelopmentRunDetails {
  report: unknown;
  source: string | null;
  stdout: string;
  stderr: string;
}

export const developmentApi = {
  locations: () => invoke<DevelopmentLocations>('development_locations'),
  listFiles: (root: string, directory: string) =>
    invoke<DevelopmentListing>('development_list_files', { root, directory }),
  readFile: (root: string, path: string) =>
    invoke<string>('development_read_file', { root, path }),
  createCategory: (name: string) =>
    invoke<void>('development_create_category', { name }),
  copyReference: (
    category: string,
    source: DevelopmentSource,
    moveExisting: boolean,
  ) =>
    invoke<string>('development_copy_reference', {
      category,
      source,
      moveExisting,
    }),
  listRuns: () => invoke<DevelopmentRun[]>('development_list_runs'),
  importReport: (path: string) =>
    invoke<DevelopmentRun>('development_import_report', { path }),
  readRun: (id: string) =>
    invoke<DevelopmentRunDetails>('development_read_run', { id }),
  saveNotebookRun: (report: NotebookPerformanceReport) =>
    invoke<DevelopmentRun>('development_save_notebook_run', { report }),
  record: (request: {
    tool: TraceTool;
    source: DevelopmentSource;
    python: string | null;
    args: string[];
    appmapPackages: string[];
  }) => invoke<DevelopmentRun>('development_record', { request }),
};
