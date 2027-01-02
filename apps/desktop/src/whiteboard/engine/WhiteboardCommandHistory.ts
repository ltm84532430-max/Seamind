/**
 * OOP Command-Pattern Undo/Redo History Manager for Whiteboard.
 *
 * Extracted out of `WhiteboardWorkspace.tsx` to encapsulate bounded snapshot
 * stacks, transaction coalescing, and clean undo/redo state transitions.
 */

import type {
  WhiteboardEdge,
  WhiteboardNode,
  WhiteboardStroke,
} from '../whiteboard-types';

export interface WhiteboardSnapshot {
  nodes: WhiteboardNode[];
  edges: WhiteboardEdge[];
  strokes: WhiteboardStroke[];
}

export function cloneWhiteboardSnapshot(
  snap: WhiteboardSnapshot,
): WhiteboardSnapshot {
  return {
    nodes: snap.nodes.map((n) => ({ ...n })),
    edges: snap.edges.map((e) => ({ ...e })),
    strokes: snap.strokes.map((s) => ({
      ...s,
      points: s.points.map((p) => ({ ...p })),
    })),
  };
}

export class WhiteboardCommandHistory {
  private undoStack: WhiteboardSnapshot[] = [];
  private redoStack: WhiteboardSnapshot[] = [];
  private readonly maxDepth: number;

  constructor(maxDepth = 50) {
    this.maxDepth = Math.max(5, maxDepth);
  }

  push(snapshot: WhiteboardSnapshot): void {
    this.undoStack.push(cloneWhiteboardSnapshot(snapshot));
    if (this.undoStack.length > this.maxDepth) {
      this.undoStack.splice(0, this.undoStack.length - this.maxDepth);
    }
    this.redoStack = [];
  }

  undo(current: WhiteboardSnapshot): WhiteboardSnapshot | null {
    const previous = this.undoStack.pop();
    if (!previous) return null;
    this.redoStack.push(cloneWhiteboardSnapshot(current));
    if (this.redoStack.length > this.maxDepth) {
      this.redoStack.shift();
    }
    return previous;
  }

  redo(current: WhiteboardSnapshot): WhiteboardSnapshot | null {
    const next = this.redoStack.pop();
    if (!next) return null;
    this.undoStack.push(cloneWhiteboardSnapshot(current));
    if (this.undoStack.length > this.maxDepth) {
      this.undoStack.shift();
    }
    return next;
  }

  canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  counts(): { undo: number; redo: number } {
    return { undo: this.undoStack.length, redo: this.redoStack.length };
  }

  clear(): void {
    this.undoStack = [];
    this.redoStack = [];
  }
}
