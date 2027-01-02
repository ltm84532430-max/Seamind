/**
 * OOP Native Rust Math Engine Client (`crates/seamind-math`).
 *
 * Decodes zero-copy binary `ArrayBuffer` payloads returned by `tauri::ipc::Response`
 * directly into TypedArrays (`Float64Array`, `Float32Array`, `Uint32Array`) with
 * zero JSON deserialization overhead and transparent fallback outside Tauri.
 */

import { invoke } from '@tauri-apps/api/core';
import { isTauriDesktopRuntime } from '../../pdf/PdfRenderStrategy';

export interface NativeSurfaceMeshRequest {
  kind: 'graph' | 'parametric' | 'implicit';
  formulas: string[];
  bounds: [number, number, number, number, number, number];
  disk: boolean;
  samples: number;
  layer: 'value' | 'dx' | 'dy';
  params: Record<string, number>;
}

export interface DecodedSurfaceMesh {
  positions: Float32Array;
  indices: Uint32Array;
  uv?: Float32Array;
  skipped: number;
}

export interface Streamline3dRequest {
  fx: string;
  fy: string;
  fz: string;
  seeds: Array<[number, number, number]>;
  steps: number;
  dt: number;
  bound: number;
  params: Record<string, number>;
}

export function decodeSurfaceMeshBinary(
  buffer: ArrayBuffer,
): DecodedSurfaceMesh {
  if (buffer.byteLength < 16) {
    throw new Error('Malformed native surface mesh binary payload');
  }
  const header = new Uint32Array(buffer, 0, 4);
  const posLen = header[0]!;
  const idxLen = header[1]!;
  const uvLen = header[2]!;
  const skipped = header[3]!;

  let offset = 16;
  const positions = new Float32Array(buffer.slice(offset, offset + posLen * 4));
  offset += posLen * 4;
  const indices = new Uint32Array(buffer.slice(offset, offset + idxLen * 4));
  offset += idxLen * 4;
  const uv =
    uvLen > 0
      ? new Float32Array(buffer.slice(offset, offset + uvLen * 4))
      : undefined;

  return { positions, indices, uv, skipped };
}

export function decodeFloat64Binary(buffer: ArrayBuffer): Float64Array {
  return new Float64Array(buffer.slice(0));
}

export class NativeMathEngine {
  private nativeConfirmed: boolean | null = null;

  async isAvailable(): Promise<boolean> {
    if (!isTauriDesktopRuntime()) return false;
    if (this.nativeConfirmed !== null) return this.nativeConfirmed;
    try {
      const caps = await invoke<{ nativeAvailable: boolean }>(
        'math_engine_capabilities',
      );
      this.nativeConfirmed = Boolean(caps?.nativeAvailable);
    } catch {
      this.nativeConfirmed = false;
    }
    return this.nativeConfirmed;
  }

  async evalGrid2D(
    expression: string,
    xValues: number[],
    yValues: number[],
    params?: Record<string, number>,
  ): Promise<Float64Array | null> {
    if (!(await this.isAvailable())) return null;
    try {
      const raw = await invoke<ArrayBuffer>('math_eval_grid_2d', {
        expression,
        xValues,
        yValues,
        params: params ?? null,
      });
      return decodeFloat64Binary(raw);
    } catch {
      return null;
    }
  }

  async buildSurfaceMesh(
    request: NativeSurfaceMeshRequest,
  ): Promise<DecodedSurfaceMesh | null> {
    if (!(await this.isAvailable())) return null;
    try {
      const raw = await invoke<ArrayBuffer>('math_build_surface_mesh', {
        request,
      });
      return decodeSurfaceMeshBinary(raw);
    } catch {
      return null;
    }
  }

  async runCltMonteCarlo(
    parent: 'exponential' | 'uniform' | 'bimodal' | 'dice',
    sampleSize: number,
    draws: number,
    seed: number,
  ): Promise<Float64Array | null> {
    if (!(await this.isAvailable())) return null;
    try {
      const raw = await invoke<ArrayBuffer>('math_clt_monte_carlo', {
        parent,
        sampleSize,
        draws,
        seed,
      });
      return decodeFloat64Binary(raw);
    } catch {
      return null;
    }
  }

  async integrateStreamlines3D(
    request: Streamline3dRequest,
  ): Promise<[number, number, number][][] | null> {
    if (!(await this.isAvailable())) return null;
    try {
      return await invoke<[number, number, number][][]>(
        'math_integrate_streamlines_3d',
        { request },
      );
    } catch {
      return null;
    }
  }
}

export const nativeMathEngine = new NativeMathEngine();
