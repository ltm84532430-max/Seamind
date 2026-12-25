import { isTauri } from '@tauri-apps/api/core';
import { readDevelopmentContext } from '../../development/development-context';
import {
  processSwarmApi,
  type ProcessSwarmSnapshot,
  type SwarmProcessNode,
} from '../../development/swarm/process-swarm-api';
import { ideApi } from '../../terminal/ide/ide-api';
import { formatGpuBytes } from '../../terminal/ide/ide-gpu-model';
import {
  filterSwarmScope,
  formatBps,
  formatBytes,
  type SwarmScopeMode,
} from '../../development/swarm/process-swarm-model';
import type { AgentToolResult, ToolHandler } from '../tool-api';
import type { AgentToolDescriptor } from '../types';
import { assertOnlyKeys, schema } from './parse';

export const PROCESS_SWARM_TOOL_NAMES = [
  'process_swarm_snapshot',
  'process_swarm_inspect',
] as const;

export const processSwarmToolCatalog: AgentToolDescriptor[] = [
  {
    version: 1,
    name: 'process_swarm_snapshot',
    description:
      '只读采集本机实时进程星图快照（进程资源热点、内存/CPU/IO、监听端口、本地回环 IPC 通信通道、进程家族与当前星图选中焦点）。用于解释系统运行态、排查资源占用或端口/进程关系。',
    permission: 'read',
    inputSchema: schema({
      scope: {
        type: 'string',
        enum: ['all', 'project', 'seamind'],
        description:
          '可选：all（全系统，默认）、project（当前工程相关）、seamind（Seamind 进程树）。',
      },
      query: {
        type: 'string',
        maxLength: 120,
        description: '可选：按进程名、PID、可执行路径或监听端口过滤。',
      },
      limit: {
        type: 'integer',
        minimum: 1,
        maximum: 40,
        description: '返回的热点进程上限，默认 18。',
      },
      includeSystemNoise: {
        type: 'boolean',
        description: '是否包含系统后台服务（如 svchost 等），默认 true。',
      },
    }),
  },
  {
    version: 1,
    name: 'process_swarm_inspect',
    description:
      '只读深度探查单个本机进程的完整上下文：可执行路径、内存/CPU/磁盘读写速率、祖先父进程链、子进程、同家族进程汇总、监听端口、本地 IPC 回环对端与外部网络连接。若不传 pid 与 name，默认探查进程星图当前选中的进程。',
    permission: 'read',
    inputSchema: schema({
      pid: {
        type: 'integer',
        minimum: 0,
        description: '可选：目标进程 PID。',
      },
      name: {
        type: 'string',
        maxLength: 160,
        description:
          '可选：按进程名模糊匹配（当未提供 pid 时生效，优先匹配高占用进程）。',
      },
    }),
  },
];

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

export function summarizeSwarmSnapshot(
  snapshot: ProcessSwarmSnapshot,
  options: {
    scope?: SwarmScopeMode;
    query?: string;
    limit?: number;
    includeSystemNoise?: boolean;
    selectedPid?: number | null;
    visualMode?: string | null;
  } = {},
) {
  const scope: SwarmScopeMode = options.scope ?? 'all';
  const limit = Math.max(1, Math.min(40, Math.floor(options.limit ?? 18)));
  const scoped = filterSwarmScope(snapshot, {
    scope,
    query: options.query ?? '',
    includeSystemNoise: options.includeSystemNoise ?? true,
    maxNodes: 260,
  });

  const byPid = new Map<number, SwarmProcessNode>();
  for (const p of snapshot.processes) byPid.set(p.pid, p);

  const totalMemoryBytes = snapshot.processes.reduce(
    (sum, p) => sum + p.memoryBytes,
    0,
  );

  const ranked = [...scoped.processes]
    .sort((a, b) => {
      const sa = a.cpuPercent * 12 + a.memoryBytes / (1024 * 1024);
      const sb = b.cpuPercent * 12 + b.memoryBytes / (1024 * 1024);
      return sb - sa;
    })
    .slice(0, limit);

  const fgProc =
    snapshot.foregroundPid != null
      ? (byPid.get(snapshot.foregroundPid) ?? null)
      : null;
  const selectedProc =
    options.selectedPid != null
      ? (byPid.get(options.selectedPid) ?? null)
      : null;

  return {
    capturedAtMs: snapshot.timestampMs,
    scope,
    query: options.query?.trim() || null,
    uiFocus: selectedProc
      ? {
          selectedPid: selectedProc.pid,
          selectedName: selectedProc.name,
          visualMode: options.visualMode ?? null,
        }
      : null,
    system: {
      totalProcessCount: snapshot.processes.length,
      matchedProcessCount: scoped.processes.length,
      logicalCores: snapshot.logicalCores,
      totalResidentMemory: formatBytes(totalMemoryBytes),
      totalResidentMemoryMb: round1(totalMemoryBytes / (1024 * 1024)),
      seamindPid: snapshot.seamindPid,
      foregroundProcess: fgProc ? { pid: fgProc.pid, name: fgProc.name } : null,
    },
    families: scoped.familyAnchors.slice(0, 10).map((f) => ({
      label: f.label,
      totalCount: f.totalCount,
      visibleCount: f.visibleCount,
    })),
    topProcesses: ranked.map((p) => ({
      pid: p.pid,
      ppid: p.ppid,
      parentName: byPid.get(p.ppid)?.name ?? null,
      name: p.name,
      exePath: p.exePath ?? null,
      memory: formatBytes(p.memoryBytes),
      memoryMb: round1(p.memoryBytes / (1024 * 1024)),
      cpuPercent: round1(p.cpuPercent),
      ioRead: formatBps(p.ioReadBps),
      ioWrite: formatBps(p.ioWriteBps),
      listenPorts: p.listenPorts.slice(0, 10),
      localPeerCount: p.localPeerCount,
      remoteCount: p.remoteCount,
      isSeamindTree: p.isSeamindTree,
      isProjectMatch: p.isProjectMatch,
      isForeground: p.isForeground,
    })),
    localIpcChannels: scoped.channels.slice(0, 24).map((c) => ({
      sourcePid: c.sourcePid,
      sourceName: byPid.get(c.sourcePid)?.name ?? `PID ${c.sourcePid}`,
      targetPid: c.targetPid,
      targetName: byPid.get(c.targetPid)?.name ?? `PID ${c.targetPid}`,
      protocol: c.protocol,
      port: c.port,
      socketCount: c.count,
    })),
  };
}

export function buildProcessForensics(
  snapshot: ProcessSwarmSnapshot,
  target: { pid?: number | null; name?: string | null },
) {
  const byPid = new Map<number, SwarmProcessNode>();
  for (const p of snapshot.processes) byPid.set(p.pid, p);

  let proc: SwarmProcessNode | undefined;
  let matchingCandidates: Array<{
    pid: number;
    name: string;
    memoryMb: number;
  }> = [];

  if (typeof target.pid === 'number' && Number.isFinite(target.pid)) {
    proc = byPid.get(Math.floor(target.pid));
  }
  if (!proc && typeof target.name === 'string' && target.name.trim()) {
    const needle = target.name.trim().toLowerCase();
    const matches = snapshot.processes
      .filter(
        (p) =>
          p.name.toLowerCase().includes(needle) ||
          (p.exePath?.toLowerCase().includes(needle) ?? false),
      )
      .sort((a, b) => {
        const aExact =
          a.name.toLowerCase().replace(/\.exe$/i, '') ===
          needle.replace(/\.exe$/i, '')
            ? 1
            : 0;
        const bExact =
          b.name.toLowerCase().replace(/\.exe$/i, '') ===
          needle.replace(/\.exe$/i, '')
            ? 1
            : 0;
        if (aExact !== bExact) return bExact - aExact;
        return (
          b.cpuPercent * 12 +
          b.memoryBytes / (1024 * 1024) -
          (a.cpuPercent * 12 + a.memoryBytes / (1024 * 1024))
        );
      });
    proc = matches[0];
    matchingCandidates = matches.slice(0, 8).map((m) => ({
      pid: m.pid,
      name: m.name,
      memoryMb: round1(m.memoryBytes / (1024 * 1024)),
    }));
  }

  if (!proc) {
    return null;
  }

  // Ancestor chain (bounded to avoid cyclic ppid reuse loops)
  const parentChain: Array<{
    pid: number;
    name: string;
    exePath: string | null;
  }> = [];
  const visited = new Set<number>([proc.pid]);
  let curPpid = proc.ppid;
  while (curPpid > 0 && !visited.has(curPpid) && parentChain.length < 10) {
    visited.add(curPpid);
    const parent = byPid.get(curPpid);
    if (!parent) break;
    parentChain.push({
      pid: parent.pid,
      name: parent.name,
      exePath: parent.exePath ?? null,
    });
    curPpid = parent.ppid;
  }

  const children = snapshot.processes
    .filter((p) => p.ppid === proc!.pid && p.pid !== proc!.pid)
    .sort((a, b) => b.memoryBytes - a.memoryBytes)
    .slice(0, 20)
    .map((c) => ({
      pid: c.pid,
      name: c.name,
      memory: formatBytes(c.memoryBytes),
      cpuPercent: round1(c.cpuPercent),
      listenPorts: c.listenPorts.slice(0, 6),
    }));

  const normalizedName = proc.name.toLowerCase();
  const sameNameGroup = snapshot.processes.filter(
    (p) => p.name.toLowerCase() === normalizedName,
  );
  const groupMemBytes = sameNameGroup.reduce((s, p) => s + p.memoryBytes, 0);
  const groupCpu = sameNameGroup.reduce((s, p) => s + p.cpuPercent, 0);

  const localIpcPeers = snapshot.channels
    .filter((c) => c.sourcePid === proc!.pid || c.targetPid === proc!.pid)
    .map((c) => {
      const outbound = c.sourcePid === proc!.pid;
      const peerPid = outbound ? c.targetPid : c.sourcePid;
      const peer = byPid.get(peerPid);
      return {
        direction: outbound ? 'outbound' : 'inbound',
        peerPid,
        peerName: peer?.name ?? `PID ${peerPid}`,
        peerExePath: peer?.exePath ?? null,
        protocol: c.protocol,
        port: c.port,
        socketCount: c.count,
      };
    });

  const remoteConnections = snapshot.remotes
    .filter((r) => r.pid === proc!.pid)
    .slice(0, 30)
    .map((r) => ({
      remoteIp: r.remoteIp,
      remotePort: r.remotePort,
      localPort: r.localPort,
      protocol: r.protocol,
      state: r.state,
      count: r.count,
    }));

  return {
    capturedAtMs: snapshot.timestampMs,
    logicalCores: snapshot.logicalCores,
    seamindPid: snapshot.seamindPid,
    process: {
      pid: proc.pid,
      ppid: proc.ppid,
      name: proc.name,
      exePath: proc.exePath ?? null,
      memoryBytes: proc.memoryBytes,
      memory: formatBytes(proc.memoryBytes),
      memoryMb: round1(proc.memoryBytes / (1024 * 1024)),
      cpuPercent: round1(proc.cpuPercent),
      ioReadBps: proc.ioReadBps,
      ioWriteBps: proc.ioWriteBps,
      ioRead: formatBps(proc.ioReadBps),
      ioWrite: formatBps(proc.ioWriteBps),
      listenPorts: proc.listenPorts,
      isSeamindTree: proc.isSeamindTree,
      isProjectMatch: proc.isProjectMatch,
      isForeground: proc.isForeground,
    },
    sameNamePool: {
      instanceCount: sameNameGroup.length,
      totalMemory: formatBytes(groupMemBytes),
      totalMemoryMb: round1(groupMemBytes / (1024 * 1024)),
      totalCpuPercent: round1(groupCpu),
    },
    parentChain,
    children,
    localIpcPeers,
    remoteConnections,
    ...(matchingCandidates.length > 1 ? { matchingCandidates } : {}),
  };
}

export const processSwarmHandlers: Record<string, ToolHandler> = {
  async process_swarm_snapshot(input): Promise<AgentToolResult> {
    assertOnlyKeys(input, ['scope', 'query', 'limit', 'includeSystemNoise']);
    if (!isTauri()) {
      throw new Error('进程星图采集仅在 Seamind 桌面端可用。');
    }
    const devCtx = readDevelopmentContext();
    const rawScope =
      typeof input.scope === 'string' ? input.scope.trim().toLowerCase() : '';
    const scope: SwarmScopeMode =
      rawScope === 'project' || rawScope === 'seamind' || rawScope === 'all'
        ? rawScope
        : (devCtx?.swarm?.scope ?? 'all');
    const query = typeof input.query === 'string' ? input.query.trim() : '';
    const limit =
      typeof input.limit === 'number' && Number.isFinite(input.limit)
        ? Math.max(1, Math.min(40, Math.floor(input.limit)))
        : 18;
    const includeSystemNoise = input.includeSystemNoise !== false;

    const [snapshot, gpuSnap] = await Promise.all([
      processSwarmApi.snapshot(devCtx?.root || null),
      ideApi.gpuSnapshot().catch(() => null),
    ]);
    const summary = summarizeSwarmSnapshot(snapshot, {
      scope,
      query,
      limit,
      includeSystemNoise,
      selectedPid: devCtx?.swarm?.selectedPid ?? null,
      visualMode: devCtx?.swarm?.visualMode ?? null,
    });

    const gpuTelemetry =
      gpuSnap && gpuSnap.nvmlAvailable && gpuSnap.devices.length > 0
        ? {
            driverVersion: gpuSnap.driverVersion,
            cudaVersion: gpuSnap.cudaVersion,
            devices: gpuSnap.devices.map((d) => ({
              index: d.index,
              name: d.name,
              vramUsed: formatGpuBytes(d.memoryUsedBytes),
              vramTotal: formatGpuBytes(d.memoryTotalBytes),
              vramFree: formatGpuBytes(d.memoryFreeBytes),
              vramPercent: d.memoryPercent,
              gpuUtilPercent: d.gpuUtilPercent,
              temperatureC: d.temperatureC,
              powerDrawW: d.powerDrawW,
              pstate: d.pstate,
            })),
            gpuProcesses: gpuSnap.processes.slice(0, 16).map((p) => ({
              gpuIndex: p.gpuIndex,
              pid: p.pid,
              name: p.name,
              contextType: p.contextType,
              vram: formatGpuBytes(p.gpuMemoryBytes),
              smPercent: p.gpuSmPercent,
            })),
          }
        : undefined;

    return {
      version: 1,
      permission: 'read',
      name: 'process_swarm_snapshot',
      label: '采集进程星图与 GPU 快照',
      summary: `已采集 ${summary.system.totalProcessCount} 个进程 · ${summary.localIpcChannels.length} 条本地通道${gpuTelemetry ? ` · ${gpuTelemetry.devices.length} 张 GPU` : ''}`,
      result: gpuTelemetry ? { ...summary, gpuTelemetry } : summary,
    };
  },

  async process_swarm_inspect(input): Promise<AgentToolResult> {
    assertOnlyKeys(input, ['pid', 'name']);
    if (!isTauri()) {
      throw new Error('进程探查仅在 Seamind 桌面端可用。');
    }
    const devCtx = readDevelopmentContext();
    const pid =
      typeof input.pid === 'number' && Number.isFinite(input.pid)
        ? Math.floor(input.pid)
        : input.name
          ? null
          : (devCtx?.swarm?.selectedPid ?? null);
    const name = typeof input.name === 'string' ? input.name.trim() : '';

    if (pid === null && !name) {
      throw new Error(
        '请提供要探查的进程 pid 或 name，或先在「进程星图」中选中一个进程。',
      );
    }

    const snapshot = await processSwarmApi.snapshot(devCtx?.root || null);
    const forensics = buildProcessForensics(snapshot, { pid, name });
    if (!forensics) {
      throw new Error(
        pid !== null
          ? `未找到 PID ${pid} 对应的运行中进程（可能已退出）。`
          : `未找到名称匹配「${name}」的运行中进程。`,
      );
    }

    return {
      version: 1,
      permission: 'read',
      name: 'process_swarm_inspect',
      label: `探查进程 ${forensics.process.name}`,
      summary: `${forensics.process.name} (PID ${forensics.process.pid}) · 内存 ${forensics.process.memory} · CPU ${forensics.process.cpuPercent}%`,
      result: forensics,
    };
  },
};
