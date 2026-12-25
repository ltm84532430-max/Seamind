import { invoke } from '@tauri-apps/api/core';

export interface SwarmProcessNode {
  pid: number;
  ppid: number;
  name: string;
  exePath?: string | null;
  memoryBytes: number;
  cpuPercent: number;
  ioReadBps: number;
  ioWriteBps: number;
  listenPorts: number[];
  remoteCount: number;
  localPeerCount: number;
  isSeamindTree: boolean;
  isProjectMatch: boolean;
  isForeground: boolean;
}

export interface SwarmChannelEdge {
  sourcePid: number;
  targetPid: number;
  kind: 'loopback' | string;
  protocol: string;
  port: number;
  count: number;
}

export interface SwarmRemoteEndpoint {
  pid: number;
  remoteIp: string;
  remotePort: number;
  localPort: number;
  protocol: string;
  state: string;
  count: number;
}

export interface ProcessSwarmSnapshot {
  timestampMs: number;
  logicalCores: number;
  totalMemoryBytes: number;
  seamindPid: number;
  foregroundPid?: number | null;
  processes: SwarmProcessNode[];
  channels: SwarmChannelEdge[];
  remotes: SwarmRemoteEndpoint[];
}

export const processSwarmApi = {
  snapshot: (projectRoot?: string | null) =>
    invoke<ProcessSwarmSnapshot>('dev_process_swarm_snapshot', {
      projectRoot: projectRoot?.trim() ? projectRoot.trim() : null,
    }),

  killProcess: (pid: number) =>
    invoke<string>('dev_process_swarm_kill', { pid }),
};
