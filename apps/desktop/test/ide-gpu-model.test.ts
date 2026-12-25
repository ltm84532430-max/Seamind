import { describe, expect, it } from 'vitest';
import {
  buildCudaPythonEnvSnippet,
  buildCudaShellExportCommand,
  buildDualSparklinePath,
  buildGpuProcessTree,
  classifyGpuLoadTier,
  detectGpuDiagnosticTip,
  formatGpuBytes,
  formatGpuVramCell,
  formatShortGpuName,
  isActiveGpuProcess,
  selectBestCudaDevices,
} from '../src/terminal/ide/ide-gpu-model';
import type {
  IdeGpuDeviceMetrics,
  IdeGpuProcessItem,
  IdeGpuSnapshot,
} from '../src/terminal/ide/ide-types';

const GIB = 1024 * 1024 * 1024;

const SAMPLE_DEVICES: IdeGpuDeviceMetrics[] = [
  {
    index: 0,
    name: 'NVIDIA GeForce RTX 4060 Laptop GPU',
    uuid: 'GPU-000',
    pciBusId: '0000:01:00.0',
    memoryTotalBytes: 8 * GIB,
    memoryUsedBytes: 6 * GIB,
    memoryFreeBytes: 2 * GIB,
    memoryPercent: 75,
    gpuUtilPercent: 80,
    memUtilPercent: 45,
    temperatureC: 72,
    fanSpeedPercent: null,
    powerDrawW: 65.2,
    powerLimitW: 115,
    pstate: 'P0',
    graphicsClockMhz: 2100,
    memClockMhz: 8001,
    computeProcessCount: 1,
    graphicsProcessCount: 2,
  },
  {
    index: 1,
    name: 'NVIDIA RTX 4090',
    uuid: 'GPU-001',
    pciBusId: '0000:02:00.0',
    memoryTotalBytes: 24 * GIB,
    memoryUsedBytes: 2 * GIB,
    memoryFreeBytes: 22 * GIB,
    memoryPercent: 8.3,
    gpuUtilPercent: 5,
    memUtilPercent: 4,
    temperatureC: 42,
    fanSpeedPercent: 30,
    powerDrawW: 25.0,
    powerLimitW: 450,
    pstate: 'P8',
    graphicsClockMhz: 210,
    memClockMhz: 405,
    computeProcessCount: 0,
    graphicsProcessCount: 0,
  },
];

describe('IDE GPU Model (nvitop-aligned)', () => {
  it('classifies GPU / VRAM / temperature load into 3 calm tiers and formats WDDM cells cleanly', () => {
    expect(classifyGpuLoadTier(35, 'gpu')).toBe('light');
    expect(classifyGpuLoadTier(74, 'gpu')).toBe('moderate');
    expect(classifyGpuLoadTier(88, 'gpu')).toBe('heavy');
    expect(classifyGpuLoadTier(78, 'vram')).toBe('moderate');
    expect(classifyGpuLoadTier(86, 'vram')).toBe('heavy');
    expect(classifyGpuLoadTier(86, 'temp')).toBe('heavy');

    expect(formatGpuBytes(null)).toBe('WDDM:N/A');
    expect(formatGpuVramCell(null)).toBe('—');
    expect(formatGpuVramCell(512 * 1024 * 1024)).toBe('512 MiB');
    expect(formatGpuBytes(2.5 * GIB)).toBe('2.50 GiB');
    expect(formatShortGpuName('NVIDIA GeForce RTX 4060 Laptop GPU')).toBe(
      'RTX 4060 Laptop',
    );
    expect(
      isActiveGpuProcess({
        gpuIndex: 0,
        pid: 12,
        ppid: 1,
        name: 'chrome.exe',
        parentName: null,
        exePath: null,
        contextType: 'C+G',
        gpuMemoryBytes: null,
        gpuSmPercent: 0,
        gpuMemPercent: 0,
        hostMemoryBytes: 100,
        isSeamindTree: false,
      }),
    ).toBe(false);
    expect(
      isActiveGpuProcess({
        gpuIndex: 0,
        pid: 13,
        ppid: 1,
        name: 'python.exe',
        parentName: null,
        exePath: null,
        contextType: 'C+G',
        gpuMemoryBytes: null,
        gpuSmPercent: 18,
        gpuMemPercent: 5,
        hostMemoryBytes: 100,
        isSeamindTree: false,
      }),
    ).toBe(true);
  });

  it('ranks and selects CUDA devices using nvisel free-VRAM & utilization rules', () => {
    const best = selectBestCudaDevices(SAMPLE_DEVICES, { count: 1 });
    expect(best.map((d) => d.index)).toEqual([1]);

    const constrained = selectBestCudaDevices(SAMPLE_DEVICES, {
      minFreeMiB: 4096,
      maxGpuUtil: 30,
    });
    expect(constrained.map((d) => d.index)).toEqual([1]);

    expect(
      buildCudaShellExportCommand('cpu', SAMPLE_DEVICES, 'powershell'),
    ).toContain('$env:CUDA_VISIBLE_DEVICES=""');
    expect(buildCudaShellExportCommand('auto', SAMPLE_DEVICES, 'bash')).toBe(
      'export CUDA_DEVICE_ORDER="PCI_BUS_ID" CUDA_VISIBLE_DEVICES="1,0"',
    );
    expect(buildCudaPythonEnvSnippet('0', SAMPLE_DEVICES)).toContain(
      "os.environ['CUDA_VISIBLE_DEVICES'] = '0'",
    );
  });

  it('builds indented GPU parent -> child process trees like nvitop tree-view', () => {
    const procs: IdeGpuProcessItem[] = [
      {
        gpuIndex: 0,
        pid: 1000,
        ppid: 1,
        name: 'python.exe',
        parentName: 'explorer.exe',
        exePath: 'C:/venv/python.exe',
        contextType: 'C',
        gpuMemoryBytes: 3 * GIB,
        gpuSmPercent: 75,
        gpuMemPercent: 40,
        hostMemoryBytes: 1 * GIB,
        isSeamindTree: true,
      },
      {
        gpuIndex: 0,
        pid: 1001,
        ppid: 1000,
        name: 'python.exe',
        parentName: 'python.exe',
        exePath: 'C:/venv/python.exe',
        contextType: 'C',
        gpuMemoryBytes: 512 * 1024 * 1024,
        gpuSmPercent: 12,
        gpuMemPercent: 8,
        hostMemoryBytes: 400 * 1024 * 1024,
        isSeamindTree: true,
      },
      {
        gpuIndex: 0,
        pid: 2000,
        ppid: 1,
        name: 'chrome.exe',
        parentName: 'explorer.exe',
        exePath: null,
        contextType: 'G',
        gpuMemoryBytes: null,
        gpuSmPercent: 0,
        gpuMemPercent: 0,
        hostMemoryBytes: 300 * 1024 * 1024,
        isSeamindTree: false,
      },
    ];
    const rows = buildGpuProcessTree(procs);
    expect(rows.map((r) => [r.process.pid, r.depth, r.hasChildren])).toEqual([
      [1000, 0, true],
      [1001, 1, false],
      [2000, 0, false],
    ]);
  });

  it('detects OOM risk, DataLoader CPU bottlenecks, and draws valid sparklines', () => {
    const oomSnap: IdeGpuSnapshot = {
      timestampMs: 1,
      nvmlAvailable: true,
      nvmlError: null,
      driverVersion: '617.14',
      cudaVersion: '12.8',
      seamindPid: 99,
      host: {
        cpuPercent: 30,
        logicalCores: 16,
        memoryTotalBytes: 32 * GIB,
        memoryUsedBytes: 16 * GIB,
        memoryPercent: 50,
      },
      devices: [
        {
          ...SAMPLE_DEVICES[0],
          memoryUsedBytes: 7.4 * GIB,
          memoryFreeBytes: 0.6 * GIB,
          memoryPercent: 92.5,
        },
      ],
      processes: [],
    };
    expect(detectGpuDiagnosticTip(oomSnap)?.severity).toBe('alert');

    const bottleneckSnap: IdeGpuSnapshot = {
      ...oomSnap,
      host: { ...oomSnap.host, cpuPercent: 92 },
      devices: [
        {
          ...SAMPLE_DEVICES[0],
          memoryUsedBytes: 3 * GIB,
          memoryFreeBytes: 5 * GIB,
          memoryPercent: 37.5,
          gpuUtilPercent: 12,
          computeProcessCount: 1,
        },
      ],
    };
    expect(detectGpuDiagnosticTip(bottleneckSnap)?.severity).toBe('warn');
    expect(detectGpuDiagnosticTip(bottleneckSnap)?.text).toContain(
      'DataLoader',
    );

    const path = buildDualSparklinePath([10, 40, 80, 60], 200, 34, 100);
    expect(path.startsWith('M0.0,')).toBe(true);
    expect(path).toContain('L200.0,');
  });
});
