/**
 * OOP Native Rust Tree-sitter AST/CFG & Sugiyama Layered Layout Client (`crates/seamind-flow`).
 *
 * Replaces slow JS regex parsers and 2.94 MB `elkjs` layouts for general code flow
 * analysis (strictly independent from Jupyter's logic-graph module).
 */

import { invoke } from '@tauri-apps/api/core';
import { isTauriDesktopRuntime } from '../../pdf/PdfRenderStrategy';

export type NativeFlowNodeKind =
  | 'entry'
  | 'function'
  | 'branch'
  | 'loop'
  | 'return'
  | 'statement'
  | 'call'
  | 'exit';

export interface NativeFlowNode {
  id: string;
  label: string;
  kind: NativeFlowNodeKind;
  startLine: number;
  endLine: number;
  width: number;
  height: number;
}

export interface NativeFlowEdge {
  id: string;
  source: string;
  target: string;
  label?: string | null;
  isBackEdge: boolean;
}

export interface PositionedNativeFlowNode extends NativeFlowNode {
  x: number;
  y: number;
  layer: number;
  order: number;
}

export interface PositionedNativeFlowGraph {
  language: string;
  nodes: PositionedNativeFlowNode[];
  edges: NativeFlowEdge[];
  width: number;
  height: number;
  layerCount: number;
}

export interface SugiyamaLayoutConfig {
  horizontalGap?: number;
  verticalGap?: number;
  padding?: number;
  barycenterSweeps?: number;
}

export class NativeCodeFlowClient {
  async analyzeAndLayout(
    language: string,
    source: string,
    config?: SugiyamaLayoutConfig,
  ): Promise<PositionedNativeFlowGraph | null> {
    if (!isTauriDesktopRuntime()) return null;
    try {
      return await invoke<PositionedNativeFlowGraph>(
        'flow_analyze_and_layout',
        {
          language,
          source,
          config: config
            ? {
                horizontalGap: config.horizontalGap ?? 44,
                verticalGap: config.verticalGap ?? 56,
                padding: config.padding ?? 36,
                barycenterSweeps: config.barycenterSweeps ?? 4,
              }
            : null,
        },
      );
    } catch {
      return null;
    }
  }

  async layoutGraph(
    language: string,
    nodes: readonly NativeFlowNode[],
    edges: readonly NativeFlowEdge[],
    config?: SugiyamaLayoutConfig,
  ): Promise<PositionedNativeFlowGraph | null> {
    if (!isTauriDesktopRuntime()) return null;
    try {
      return await invoke<PositionedNativeFlowGraph>('flow_layout_graph', {
        language,
        nodes,
        edges,
        config: config
          ? {
              horizontalGap: config.horizontalGap ?? 44,
              verticalGap: config.verticalGap ?? 56,
              padding: config.padding ?? 36,
              barycenterSweeps: config.barycenterSweeps ?? 4,
            }
          : null,
      });
    } catch {
      return null;
    }
  }
}

export const nativeCodeFlowClient = new NativeCodeFlowClient();
