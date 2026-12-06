import { invoke } from '@tauri-apps/api/core';
import type {
  CompareSnapshot,
  HistoryStripSnapshot,
  NetTraceSettings,
  OverviewSnapshot,
  ReportExportResult,
  TargetConfigRow,
  TraceSnapshot,
} from './types';

export const nettraceApi = {
  overview: (
    windowSecs: number,
    endMs: number | null = null,
    rangeFromMs: number | null = null,
    rangeToMs: number | null = null,
    buckets = 120,
  ) =>
    invoke<OverviewSnapshot>('development_nettrace_overview', {
      windowSecs,
      endMs,
      rangeFromMs,
      rangeToMs,
      buckets,
    }),

  trace: (
    targetId: number,
    windowSecs: number,
    endMs: number | null = null,
    rangeFromMs: number | null = null,
    rangeToMs: number | null = null,
    selectedTtl: number | null = null,
    buckets = 120,
  ) =>
    invoke<TraceSnapshot>('development_nettrace_trace', {
      targetId,
      windowSecs,
      endMs,
      rangeFromMs,
      rangeToMs,
      selectedTtl,
      buckets,
    }),

  historyStrip: (
    targetId: number | null,
    days: number,
    endMs: number | null = null,
  ) =>
    invoke<HistoryStripSnapshot>('development_nettrace_history_strip', {
      targetId,
      days,
      endMs,
    }),

  addTarget: (host: string, intervalMs: number | null = 2500) =>
    invoke<TargetConfigRow>('development_nettrace_add_target', {
      host,
      intervalMs,
    }),

  removeTarget: (targetId: number) =>
    invoke<void>('development_nettrace_remove_target', {
      targetId,
    }),

  setPaused: (targetId: number, paused: boolean) =>
    invoke<void>('development_nettrace_set_paused', {
      targetId,
      paused,
    }),

  setInterval: (targetId: number, intervalMs: number) =>
    invoke<void>('development_nettrace_set_interval', {
      targetId,
      intervalMs,
    }),

  reorderRows: (rowKeys: string[]) =>
    invoke<void>('development_nettrace_reorder_rows', {
      rowKeys,
    }),

  togglePin: (targetId: number, ttl: number) =>
    invoke<boolean>('development_nettrace_toggle_pin', {
      targetId,
      ttl,
    }),

  compare: (
    targetId: number,
    fromAMs: number,
    toAMs: number,
    fromBMs: number,
    toBMs: number,
  ) =>
    invoke<CompareSnapshot>('development_nettrace_compare', {
      targetId,
      fromAMs,
      toAMs,
      fromBMs,
      toBMs,
    }),

  updateSettings: (settings: NetTraceSettings) =>
    invoke<NetTraceSettings>('development_nettrace_update_settings', {
      settings,
    }),

  setHome: (lat: number | null, lon: number | null) =>
    invoke<NetTraceSettings>('development_nettrace_set_home', {
      lat,
      lon,
    }),

  exportReport: (
    targetId: number,
    windowSecs: number,
    format: 'html' | 'csv' | 'json',
    endMs: number | null = null,
    rangeFromMs: number | null = null,
    rangeToMs: number | null = null,
    savePath: string | null = null,
    mapPngDataUrl: string | null = null,
  ) =>
    invoke<ReportExportResult>('development_nettrace_export_report', {
      targetId,
      windowSecs,
      endMs,
      rangeFromMs,
      rangeToMs,
      format,
      savePath,
      mapPngDataUrl,
    }),

  savePng: (
    fileName: string,
    pngBase64: string,
    savePath: string | null = null,
  ) =>
    invoke<string>('development_nettrace_save_png', {
      savePath,
      fileName,
      pngBase64,
    }),

  clearHistory: () => invoke<void>('development_nettrace_clear_history', {}),

  seedSimDemo: () =>
    invoke<OverviewSnapshot>('development_nettrace_seed_sim_demo', {}),

  ackAlerts: () => invoke<void>('development_nettrace_ack_alerts', {}),
};
