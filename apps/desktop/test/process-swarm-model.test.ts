import { describe, expect, it } from 'vitest';
import type { ProcessSwarmSnapshot } from '../src/development/swarm/process-swarm-api';
import {
  buildProcessForensics,
  summarizeSwarmSnapshot,
} from '../src/agent/tools/process-swarm-tools';
import { applyCliStreamEventToTurn } from '../src/terminal/agent/agent-workbench-utils';
import type { AgentTurnRecord } from '../src/terminal/agent/agent-workbench-types';
import {
  assignProcessFamilies,
  buildSparklinePath,
  computeCpuSweep,
  computeNodeRadius,
  filterSwarmScope,
  placeSwarmLabels,
  stepSwarmSimulation,
  syncSwarmSimNodes,
} from '../src/development/swarm/process-swarm-model';

const SAMPLE_SNAPSHOT: ProcessSwarmSnapshot = {
  timestampMs: 1_700_000_000_000,
  logicalCores: 8,
  totalMemoryBytes: 32 * 1024 * 1024 * 1024,
  seamindPid: 100,
  foregroundPid: 100,
  processes: [
    {
      pid: 100,
      ppid: 1,
      name: 'markmap-desktop.exe',
      exePath: 'C:/Seamind/markmap-desktop.exe',
      memoryBytes: 360 * 1024 * 1024,
      cpuPercent: 12.5,
      ioReadBps: 8192,
      ioWriteBps: 4096,
      listenPorts: [],
      remoteCount: 1,
      localPeerCount: 1,
      isSeamindTree: true,
      isProjectMatch: false,
      isForeground: true,
    },
    {
      pid: 101,
      ppid: 100,
      name: 'python.exe',
      exePath: 'C:/proj/.venv/Scripts/python.exe',
      memoryBytes: 180 * 1024 * 1024,
      cpuPercent: 45.0,
      ioReadBps: 32768,
      ioWriteBps: 16384,
      listenPorts: [8000],
      remoteCount: 0,
      localPeerCount: 2,
      isSeamindTree: true,
      isProjectMatch: true,
      isForeground: false,
    },
    {
      pid: 102,
      ppid: 100,
      name: 'ruff.exe',
      exePath: 'C:/proj/.venv/Scripts/ruff.exe',
      memoryBytes: 24 * 1024 * 1024,
      cpuPercent: 4.0,
      ioReadBps: 2048,
      ioWriteBps: 1024,
      listenPorts: [],
      remoteCount: 0,
      localPeerCount: 0,
      isSeamindTree: true,
      isProjectMatch: true,
      isForeground: false,
    },
    {
      pid: 200,
      ppid: 1,
      name: 'redis-server.exe',
      exePath: 'C:/Redis/redis-server.exe',
      memoryBytes: 64 * 1024 * 1024,
      cpuPercent: 2.0,
      ioReadBps: 12000,
      ioWriteBps: 12000,
      listenPorts: [6379],
      remoteCount: 0,
      localPeerCount: 1,
      isSeamindTree: false,
      isProjectMatch: true,
      isForeground: false,
    },
    {
      pid: 900,
      ppid: 1,
      name: 'svchost.exe',
      exePath: 'C:/Windows/System32/svchost.exe',
      memoryBytes: 12 * 1024 * 1024,
      cpuPercent: 0.0,
      ioReadBps: 0,
      ioWriteBps: 0,
      listenPorts: [],
      remoteCount: 0,
      localPeerCount: 0,
      isSeamindTree: false,
      isProjectMatch: false,
      isForeground: false,
    },
  ],
  channels: [
    {
      sourcePid: 100,
      targetPid: 101,
      kind: 'loopback',
      protocol: 'tcp',
      port: 8000,
      count: 2,
    },
    {
      sourcePid: 101,
      targetPid: 200,
      kind: 'loopback',
      protocol: 'tcp',
      port: 6379,
      count: 1,
    },
  ],
  remotes: [
    {
      pid: 100,
      remoteIp: '140.82.121.4',
      remotePort: 443,
      localPort: 54120,
      protocol: 'tcp',
      state: 'ESTABLISHED',
      count: 1,
    },
  ],
};

describe('Process Swarm Pure Model (Daemon-Swarm Aligned)', () => {
  it('scales node radius with wide dynamic contrast and bounds CPU ring sweep', () => {
    const rTiny = computeNodeRadius(4 * 1024 * 1024);
    const rLarge = computeNodeRadius(400 * 1024 * 1024);
    expect(rLarge).toBeGreaterThan(rTiny * 3);
    expect(rTiny).toBeGreaterThanOrEqual(3.5);
    expect(rLarge).toBeLessThanOrEqual(38);

    expect(computeCpuSweep(400, 8)).toBeCloseTo(0.5, 4);
    expect(computeCpuSweep(9999, 8)).toBe(1);
    expect(computeCpuSweep(0, 8)).toBe(0);
  });

  it('groups parent/child processes into deterministic families and computes top family anchors + sibling edges', () => {
    const families = assignProcessFamilies(SAMPLE_SNAPSHOT.processes);
    expect(families.get(101)?.familyRoot).toBe(100);
    expect(families.get(102)?.familyRoot).toBe(100);
    expect(families.get(101)?.color).toBe(families.get(100)?.color);

    const seamindView = filterSwarmScope(SAMPLE_SNAPSHOT, { scope: 'seamind' });
    expect(seamindView.familyAnchors.length).toBeGreaterThanOrEqual(1);
    expect(seamindView.familyAnchors[0].label).toBe('markmap-desktop');
    expect(seamindView.familyAnchors[0].totalCount).toBe(3);
    expect(seamindView.siblingEdges.length).toBe(1);
  });

  it('filters scopes cleanly while keeping loopback IPC peers connected and hiding idle system noise', () => {
    const seamindView = filterSwarmScope(SAMPLE_SNAPSHOT, { scope: 'seamind' });
    expect(
      seamindView.processes.map((p) => p.pid).sort((a, b) => a - b),
    ).toEqual([100, 101, 102, 200]);
    expect(seamindView.channels).toHaveLength(2);
    expect(seamindView.treeEdges).toHaveLength(2);

    const allClean = filterSwarmScope(SAMPLE_SNAPSHOT, {
      scope: 'all',
      includeSystemNoise: false,
    });
    expect(allClean.processes.some((p) => p.pid === 900)).toBe(false);

    const allWithNoise = filterSwarmScope(SAMPLE_SNAPSHOT, {
      scope: 'all',
      includeSystemNoise: true,
    });
    expect(allWithNoise.processes.some((p) => p.pid === 900)).toBe(true);
  });

  it('pulls communicating IPC peers closer under higher clustering and prevents label overlap', () => {
    const scoped = filterSwarmScope(SAMPLE_SNAPSHOT, { scope: 'seamind' });
    const lowMap = syncSwarmSimNodes(
      new Map(),
      scoped.processes,
      8,
      1100,
      600,
      scoped.familyAnchors,
    );
    const highMap = syncSwarmSimNodes(
      new Map(),
      scoped.processes,
      8,
      1100,
      600,
      scoped.familyAnchors,
    );

    lowMap.get(101)!.x = 220;
    lowMap.get(101)!.y = 320;
    lowMap.get(200)!.x = 880;
    lowMap.get(200)!.y = 320;
    highMap.get(101)!.x = 220;
    highMap.get(101)!.y = 320;
    highMap.get(200)!.x = 880;
    highMap.get(200)!.y = 320;

    for (let i = 0; i < 45; i += 1) {
      stepSwarmSimulation(lowMap, scoped.channels, scoped.treeEdges, {
        width: 1100,
        height: 600,
        clusterStrength: 0.1,
        visualMode: 'channels',
        familyAnchors: scoped.familyAnchors,
      });
      stepSwarmSimulation(highMap, scoped.channels, scoped.treeEdges, {
        width: 1100,
        height: 600,
        clusterStrength: 0.95,
        visualMode: 'channels',
        familyAnchors: scoped.familyAnchors,
      });
    }

    const lowDist = Math.hypot(
      lowMap.get(101)!.x - lowMap.get(200)!.x,
      lowMap.get(101)!.y - lowMap.get(200)!.y,
    );
    const highDist = Math.hypot(
      highMap.get(101)!.x - highMap.get(200)!.x,
      highMap.get(101)!.y - highMap.get(200)!.y,
    );
    expect(highDist).toBeLessThan(lowDist);

    // Big circle (PID 100, 360MB) should render centered INSIDE the circle; overlapping small labels get pruned!
    const nodes = Array.from(highMap.values());
    const n101 = highMap.get(101)!;
    const n102 = highMap.get(102)!;
    n101.radius = 12;
    n102.radius = 10;
    n101.x = 500;
    n101.y = 300;
    n102.x = 502;
    n102.y = 301;
    const labels = placeSwarmLabels(nodes, {
      scale: 1,
      selectedPid: null,
      hoveredPid: null,
    });
    const bigLabel = labels.find((l) => l.pid === 100);
    expect(bigLabel?.inside).toBe(true);
    // Only one of the two overlapping small external labels (101 vs 102) should be placed
    const smallPlaced = labels.filter((l) => l.pid === 101 || l.pid === 102);
    expect(smallPlaced.length).toBe(1);

    const path = buildSparklinePath([10, 25, 18, 40], 120, 32);
    expect(path.startsWith('M0.0,')).toBe(true);
    expect(path).toContain('L120.0,');
  });

  it('auto-heals corrupted NaN coordinates during sync and physics simulation', () => {
    const scoped = filterSwarmScope(SAMPLE_SNAPSHOT, { scope: 'seamind' });
    const poisoned = syncSwarmSimNodes(
      new Map(),
      scoped.processes,
      8,
      1000,
      560,
      scoped.familyAnchors,
    );
    for (const node of poisoned.values()) {
      node.x = Number.NaN;
      node.y = Number.NaN;
      node.vx = Number.NaN;
      node.vy = Number.NaN;
    }

    const healed = syncSwarmSimNodes(
      poisoned,
      scoped.processes,
      8,
      1000,
      560,
      scoped.familyAnchors,
    );
    stepSwarmSimulation(healed, scoped.channels, scoped.treeEdges, {
      width: 1000,
      height: 560,
      clusterStrength: 0.6,
      visualMode: 'tree',
      familyAnchors: scoped.familyAnchors,
    });

    for (const node of healed.values()) {
      expect(Number.isFinite(node.x)).toBe(true);
      expect(Number.isFinite(node.y)).toBe(true);
    }
  });

  it('builds structured Process Swarm summaries and deep single-process forensics for AI tools', () => {
    const summary = summarizeSwarmSnapshot(SAMPLE_SNAPSHOT, {
      scope: 'all',
      limit: 5,
      selectedPid: 101,
      visualMode: 'channels',
    });
    expect(summary.system.totalProcessCount).toBe(5);
    expect(summary.uiFocus?.selectedPid).toBe(101);
    expect(summary.uiFocus?.selectedName).toBe('python.exe');
    expect(summary.localIpcChannels).toHaveLength(2);
    expect(summary.localIpcChannels[0].sourceName).toBe('markmap-desktop.exe');
    expect(summary.localIpcChannels[0].targetName).toBe('python.exe');

    const forensics = buildProcessForensics(SAMPLE_SNAPSHOT, { pid: 101 });
    expect(forensics).not.toBeNull();
    expect(forensics!.process.name).toBe('python.exe');
    expect(forensics!.parentChain.map((p) => p.pid)).toEqual([100]);
    expect(forensics!.localIpcPeers).toHaveLength(2);
    expect(
      forensics!.localIpcPeers.some(
        (peer) =>
          peer.direction === 'outbound' &&
          peer.peerName === 'redis-server.exe' &&
          peer.port === 6379,
      ),
    ).toBe(true);

    const byName = buildProcessForensics(SAMPLE_SNAPSHOT, { name: 'markmap' });
    expect(byName?.process.pid).toBe(100);
    expect(byName?.children.map((c) => c.pid)).toEqual([101, 102]);
    expect(byName?.remoteConnections[0]?.remoteIp).toBe('140.82.121.4');
  });

  it('concatenates agy stream-json delta events smoothly without spurious newlines', () => {
    const turn: AgentTurnRecord = {
      id: 't1',
      userText: 'explain python.exe',
      engineLabel: 'CLI · AGY · gemini-4-neon-high',
      engineMode: 'cli:agy',
      status: 'running',
      attachedContexts: [],
      blocks: [],
      reply: '',
      startedAt: 1000,
      cliRunId: 'run-agy-1',
    };
    const after1 = applyCliStreamEventToTurn(turn, {
      runId: 'run-agy-1',
      engine: 'agy',
      kind: 'delta',
      text: '该进程是 ',
      timestampMs: 1001,
    });
    const after2 = applyCliStreamEventToTurn(after1, {
      runId: 'run-agy-1',
      engine: 'agy',
      kind: 'delta',
      text: 'Python 后端服务。',
      timestampMs: 1002,
    });
    expect(after2.reply).toBe('该进程是 Python 后端服务。');
  });

  it('isolates GPU-holding processes together with parent and IPC peers in gpu scope', () => {
    const scoped = filterSwarmScope(SAMPLE_SNAPSHOT, {
      scope: 'gpu',
      gpuPids: new Set([101]),
    });
    const pids = scoped.processes.map((p) => p.pid).sort((a, b) => a - b);
    // PID 101 (GPU holder) + PID 100 (parent & IPC peer) + PID 200 (redis IPC peer)
    expect(pids).toContain(101);
    expect(pids).toContain(100);
    expect(pids).toContain(200);
    expect(scoped.channels.length).toBe(2);
  });
});
