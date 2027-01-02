/**
 * OOP Native Rust Graph Force-Layout Session Client (`crates/seamind-graph`).
 *
 * Streams zero-copy binary `Float32Array` position frames from Rust's flat-arena
 * Barnes-Hut Quadtree simulation via `tauri::ipc::Response`.
 */

import { invoke } from '@tauri-apps/api/core';
import { isTauriDesktopRuntime } from '../../pdf/PdfRenderStrategy';

export interface NativeGraphNodeInput {
  id: string;
  x: number;
  y: number;
  radius: number;
  pinned?: boolean;
}

export interface NativeGraphForces {
  centerForce: number;
  repelForce: number;
  linkForce: number;
  linkDistance: number;
}

export interface DecodedGraphFrame {
  generation: number;
  settled: boolean;
  nodeCount: number;
  positions: Float32Array;
}

export function decodeGraphLayoutFrame(buffer: ArrayBuffer): DecodedGraphFrame {
  if (buffer.byteLength < 12) {
    throw new Error('Malformed native graph layout binary frame');
  }
  const header = new Uint32Array(buffer, 0, 3);
  const generation = header[0]!;
  const settled = header[1]! !== 0;
  const nodeCount = header[2]!;
  const positions = new Float32Array(buffer.slice(12, 12 + nodeCount * 8));
  return { generation, settled, nodeCount, positions };
}

export class NativeGraphLayoutSession {
  readonly sessionId: string;
  private disposed = false;

  constructor(sessionId: string) {
    this.sessionId = sessionId;
  }

  static isAvailable(): boolean {
    return isTauriDesktopRuntime();
  }

  async sync(
    generation: number,
    nodes: readonly NativeGraphNodeInput[],
    links: ReadonlyArray<[number, number, number]>,
    forces: NativeGraphForces,
    reheat: boolean,
    warmupSteps = 2,
  ): Promise<DecodedGraphFrame | null> {
    if (this.disposed || !NativeGraphLayoutSession.isAvailable()) return null;
    try {
      const raw = await invoke<ArrayBuffer>('graph_layout_sync', {
        sessionId: this.sessionId,
        generation,
        nodes,
        links,
        forces,
        reheat,
        warmupSteps,
      });
      return decodeGraphLayoutFrame(raw);
    } catch {
      return null;
    }
  }

  async step(iterations = 2): Promise<DecodedGraphFrame | null> {
    if (this.disposed || !NativeGraphLayoutSession.isAvailable()) return null;
    try {
      const raw = await invoke<ArrayBuffer>('graph_layout_step', {
        sessionId: this.sessionId,
        iterations,
      });
      return decodeGraphLayoutFrame(raw);
    } catch {
      return null;
    }
  }

  async updateForces(forces: NativeGraphForces): Promise<void> {
    if (this.disposed || !NativeGraphLayoutSession.isAvailable()) return;
    try {
      await invoke<boolean>('graph_layout_update_forces', {
        sessionId: this.sessionId,
        forces,
      });
    } catch {
      // ignore
    }
  }

  async pin(id: string, x: number, y: number, pinned: boolean): Promise<void> {
    if (this.disposed || !NativeGraphLayoutSession.isAvailable()) return;
    try {
      await invoke<boolean>('graph_layout_pin', {
        sessionId: this.sessionId,
        id,
        x,
        y,
        pinned,
      });
    } catch {
      // ignore
    }
  }

  async release(id: string): Promise<void> {
    if (this.disposed || !NativeGraphLayoutSession.isAvailable()) return;
    try {
      await invoke<boolean>('graph_layout_release', {
        sessionId: this.sessionId,
        id,
      });
    } catch {
      // ignore
    }
  }

  async dispose(): Promise<void> {
    if (this.disposed) return;
    this.disposed = true;
    if (!NativeGraphLayoutSession.isAvailable()) return;
    try {
      await invoke<boolean>('graph_layout_dispose', {
        sessionId: this.sessionId,
      });
    } catch {
      // ignore
    }
  }
}
