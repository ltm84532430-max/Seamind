import type {
  IdeGpuDeviceMetrics,
  IdeGpuProcessItem,
  IdeGpuSnapshot,
} from './ide-types';

export type GpuLoadTier = 'light' | 'moderate' | 'heavy';

/**
 * `auto` = inherit/select best available via nvisel heuristic,
 * `cpu` = force `CUDA_VISIBLE_DEVICES=""`,
 * numeric string like `"0"` or `"0,1"` = pin explicit GPU indices.
 */
export type IdeCudaSelection = 'auto' | 'cpu' | string;

export interface GpuHistorySample {
  timestampMs: number;
  gpuUtilPct: number;
  vramPct: number;
  tempC: number | null;
  powerW: number | null;
}

export interface GpuProcessTreeRow {
  process: IdeGpuProcessItem;
  depth: number;
  hasChildren: boolean;
}

const CUDA_SEL_STORAGE_KEY = 'seamind:ide-cuda-selection:v1';

export function loadSavedCudaSelection(): IdeCudaSelection {
  if (typeof localStorage === 'undefined') return 'auto';
  try {
    const raw = localStorage.getItem(CUDA_SEL_STORAGE_KEY);
    return raw && raw.trim() ? raw.trim() : 'auto';
  } catch {
    return 'auto';
  }
}

export function saveCudaSelection(selection: IdeCudaSelection): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(CUDA_SEL_STORAGE_KEY, selection);
  } catch {
    // ignore storage quota errors
  }
}

/**
 * Disciplined 3-tier load classification (keeps normal <70% loads visually calm):
 * - GPU / VRAM: light < 70% <= moderate < 85% <= heavy
 * - Temperature: light < 72°C <= moderate < 84°C <= heavy
 */
export function classifyGpuLoadTier(
  percent: number | null | undefined,
  kind: 'gpu' | 'vram' | 'temp',
): GpuLoadTier {
  if (percent === null || percent === undefined || !Number.isFinite(percent)) {
    return 'light';
  }
  if (kind === 'temp') {
    if (percent >= 84) return 'heavy';
    if (percent >= 72) return 'moderate';
    return 'light';
  }
  if (percent >= 85) return 'heavy';
  if (percent >= 70) return 'moderate';
  return 'light';
}

export function formatGpuBytes(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes)) {
    return 'WDDM:N/A';
  }
  const mib = bytes / (1024 * 1024);
  if (mib >= 1024) return `${(mib / 1024).toFixed(2)} GiB`;
  if (mib >= 10) return `${Math.round(mib)} MiB`;
  if (mib > 0) return `${mib.toFixed(1)} MiB`;
  return '0 MiB';
}

export function formatGpuVramCell(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes)) {
    return '—';
  }
  return formatGpuBytes(bytes);
}

export function isActiveGpuProcess(proc: IdeGpuProcessItem): boolean {
  return (
    proc.contextType === 'C' ||
    proc.gpuMemoryBytes !== null ||
    (proc.gpuSmPercent ?? 0) > 0
  );
}

export function formatShortGpuName(name: string): string {
  return name
    .replace(/^NVIDIA\s+/i, '')
    .replace(/^GeForce\s+/i, '')
    .replace(/\s+Laptop\s+GPU$/i, ' Laptop')
    .trim();
}

/**
 * nvisel-inspired automatic CUDA device selection:
 * filters devices satisfying minFreeMiB & maxGpuUtil, then ranks by largest free VRAM
 * and lowest GPU SM utilization.
 */
export function selectBestCudaDevices(
  devices: readonly IdeGpuDeviceMetrics[],
  constraints: {
    count?: number;
    minFreeMiB?: number;
    maxGpuUtil?: number;
  } = {},
): IdeGpuDeviceMetrics[] {
  const minFreeBytes = (constraints.minFreeMiB ?? 0) * 1024 * 1024;
  const maxUtil = constraints.maxGpuUtil ?? 100;
  const ranked = devices
    .filter(
      (d) =>
        d.memoryFreeBytes >= minFreeBytes && (d.gpuUtilPercent ?? 0) <= maxUtil,
    )
    .sort((a, b) => {
      if (b.memoryFreeBytes !== a.memoryFreeBytes) {
        return b.memoryFreeBytes - a.memoryFreeBytes;
      }
      return (a.gpuUtilPercent ?? 0) - (b.gpuUtilPercent ?? 0);
    });
  if (constraints.count && constraints.count > 0) {
    return ranked.slice(0, constraints.count);
  }
  return ranked;
}

export function resolveCudaVisibleDevicesValue(
  selection: IdeCudaSelection,
  devices: readonly IdeGpuDeviceMetrics[],
): string | null {
  if (selection === 'cpu') return '';
  if (selection === 'auto') {
    const best = selectBestCudaDevices(devices);
    if (best.length === 0) return null;
    return best.map((d) => String(d.index)).join(',');
  }
  return selection;
}

export function buildCudaShellExportCommand(
  selection: IdeCudaSelection,
  devices: readonly IdeGpuDeviceMetrics[],
  shell: 'powershell' | 'bash' = 'powershell',
): string {
  const val = resolveCudaVisibleDevicesValue(selection, devices);
  const effective = val === null ? '' : val;
  if (shell === 'bash') {
    return `export CUDA_DEVICE_ORDER="PCI_BUS_ID" CUDA_VISIBLE_DEVICES="${effective}"`;
  }
  return `$env:CUDA_DEVICE_ORDER="PCI_BUS_ID"; $env:CUDA_VISIBLE_DEVICES="${effective}"`;
}

export function buildCudaPythonEnvSnippet(
  selection: IdeCudaSelection,
  devices: readonly IdeGpuDeviceMetrics[],
): string {
  const val = resolveCudaVisibleDevicesValue(selection, devices);
  const safeVal = (val ?? '').replace(/['"\\]/g, '');
  return `import os; os.environ['CUDA_DEVICE_ORDER'] = 'PCI_BUS_ID'; os.environ['CUDA_VISIBLE_DEVICES'] = '${safeVal}'`;
}

/**
 * Builds an indented parent -> child process tree matching `nvitop`'s `t` tree-view.
 */
export function buildGpuProcessTree(
  processes: readonly IdeGpuProcessItem[],
): GpuProcessTreeRow[] {
  const byPid = new Map<number, IdeGpuProcessItem>();
  for (const p of processes) {
    if (!byPid.has(p.pid)) byPid.set(p.pid, p);
  }

  const childrenByParent = new Map<number, IdeGpuProcessItem[]>();
  const roots: IdeGpuProcessItem[] = [];

  for (const p of processes) {
    if (p.ppid > 0 && p.ppid !== p.pid && byPid.has(p.ppid)) {
      const list = childrenByParent.get(p.ppid) ?? [];
      list.push(p);
      childrenByParent.set(p.ppid, list);
    } else {
      roots.push(p);
    }
  }

  const rows: GpuProcessTreeRow[] = [];
  const visited = new Set<number>();

  const walk = (item: IdeGpuProcessItem, depth: number) => {
    const key = item.pid;
    if (visited.has(key)) return;
    visited.add(key);
    const kids = childrenByParent.get(item.pid) ?? [];
    rows.push({ process: item, depth, hasChildren: kids.length > 0 });
    for (const kid of kids) {
      walk(kid, Math.min(4, depth + 1));
    }
  };

  for (const root of roots) walk(root, 0);
  // Safety pass in case of cyclic pid reuse
  for (const p of processes) {
    if (!visited.has(p.pid)) walk(p, 0);
  }
  return rows;
}

export function buildDualSparklinePath(
  values: readonly number[],
  width: number,
  height: number,
  maxVal = 100,
): string {
  if (values.length < 2) return '';
  const padY = 2;
  const usableH = Math.max(4, height - padY * 2);
  const denom = Math.max(1, maxVal);
  const stepX = width / (values.length - 1);
  let d = '';
  for (let i = 0; i < values.length; i += 1) {
    const v = Math.max(0, Math.min(denom, values[i]));
    const x = i * stepX;
    const y = padY + usableH * (1 - v / denom);
    d += `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`;
  }
  return d;
}

export interface GpuDiagnosticTip {
  severity: 'ok' | 'warn' | 'alert';
  text: string;
}

/**
 * Lightweight real-time training/ML bottleneck & VRAM safety detector.
 */
export function detectGpuDiagnosticTip(
  snapshot: IdeGpuSnapshot | null,
): GpuDiagnosticTip | null {
  if (!snapshot || !snapshot.nvmlAvailable || snapshot.devices.length === 0) {
    return null;
  }
  const primary = snapshot.devices[0];
  const freeGiB = primary.memoryFreeBytes / (1024 * 1024 * 1024);
  if (primary.memoryPercent >= 88 || freeGiB < 1.0) {
    return {
      severity: 'alert',
      text: `显存紧张：仅剩 ${freeGiB.toFixed(2)} GiB，训练极易 CUDA OOM，可清理无关占卡进程。`,
    };
  }
  if ((primary.temperatureC ?? 0) >= 84) {
    return {
      severity: 'alert',
      text: `GPU 温度偏高 (${primary.temperatureC}°C)，可能触发降频影响吞吐。`,
    };
  }
  if (
    snapshot.host.cpuPercent >= 80 &&
    (primary.gpuUtilPercent ?? 0) <= 25 &&
    primary.computeProcessCount > 0
  ) {
    return {
      severity: 'warn',
      text: 'CPU 高负载但 GPU 利用率偏低：疑似 DataLoader / 数据预处理瓶颈。',
    };
  }
  if (primary.memoryPercent >= 25 && primary.computeProcessCount === 0) {
    return {
      severity: 'ok',
      text: `桌面图形已占 ${formatGpuBytes(primary.memoryUsedBytes)}，当前可安全分配约 ${freeGiB.toFixed(1)} GiB 显存。`,
    };
  }
  return null;
}
