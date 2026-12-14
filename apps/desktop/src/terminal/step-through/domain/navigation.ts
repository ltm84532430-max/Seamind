/* ==========================================================================
   Step-Through Time-Travel Navigation & Progressive Call Tree Builder
   Pure O(N) queries over the recorded TraceStep[] array.
   ========================================================================== */

import type { CallTreeModel, CallTreeNode, TraceStep } from './types';

/**
 * Step Over (Shift + Right):
 * Advances to the next step at or shallower than the current call depth,
 * skipping over nested callee invocations.
 */
export function findStepOverIndex(
  steps: readonly TraceStep[],
  currentIndex: number,
): number {
  if (steps.length === 0) return 0;
  const last = steps.length - 1;
  if (currentIndex >= last) return last;

  const baseDepth = steps[currentIndex].stackDepth;
  const nextIndex = currentIndex + 1;

  // If the immediate next step doesn't enter a deeper call, just advance 1 step.
  if (steps[nextIndex].stackDepth <= baseDepth) {
    return nextIndex;
  }

  for (let i = nextIndex + 1; i <= last; i += 1) {
    if (steps[i].stackDepth <= baseDepth) {
      return i;
    }
  }
  return last;
}

/**
 * Step Out (Shift + Up):
 * Runs forward until the current stack frame pops (stackDepth drops below current).
 */
export function findStepOutIndex(
  steps: readonly TraceStep[],
  currentIndex: number,
): number {
  if (steps.length === 0) return 0;
  const last = steps.length - 1;
  if (currentIndex >= last) return last;

  const baseDepth = steps[currentIndex].stackDepth;
  if (baseDepth <= 0) return last;

  for (let i = currentIndex + 1; i <= last; i += 1) {
    if (steps[i].stackDepth < baseDepth) {
      return i;
    }
  }
  return last;
}

/**
 * Next Breakpoint:
 * Jumps forward to the next step whose upcoming `line` hits a user breakpoint.
 * Returns null if no future step hits any breakpoint.
 */
export function findNextBreakpointIndex(
  steps: readonly TraceStep[],
  currentIndex: number,
  breakpoints: ReadonlySet<number>,
): number | null {
  if (breakpoints.size === 0 || steps.length === 0) return null;
  for (let i = currentIndex + 1; i < steps.length; i += 1) {
    if (breakpoints.has(steps[i].line)) {
      return i;
    }
  }
  return null;
}

/**
 * Builds the complete CallTreeModel from a recorded trace.
 * Each node stores its entryStep and exitStep so the UI can progressively reveal
 * only calls invoked up to the current playback index and jump on click.
 */
export function buildCallTreeFromSteps(
  steps: readonly TraceStep[],
  formatReturn: (step: TraceStep) => string | undefined,
): CallTreeModel {
  const rootId = 'root';
  const mutableNodes: Record<
    string,
    {
      id: string;
      parentId: string | null;
      name: string;
      argsSummary: string;
      depth: number;
      entryStep: number;
      exitStep?: number;
      returnPreview?: string;
      children: string[];
    }
  > = {
    [rootId]: {
      id: rootId,
      parentId: null,
      name: 'start',
      argsSummary: '',
      depth: 0,
      entryStep: 0,
      children: [],
    },
  };

  let totalCalls = 0;

  for (const step of steps) {
    if (step.event === 'call' && step.callId && step.callId !== rootId) {
      if (!mutableNodes[step.callId]) {
        const parentId =
          step.parentCallId && mutableNodes[step.parentCallId]
            ? step.parentCallId
            : rootId;
        mutableNodes[step.callId] = {
          id: step.callId,
          parentId,
          name: step.funcName,
          argsSummary: step.argsSummary ?? '',
          depth: step.stackDepth,
          entryStep: step.index,
          children: [],
        };
        mutableNodes[parentId].children.push(step.callId);
        totalCalls += 1;
      }
    } else if (
      step.event === 'return' &&
      step.callId &&
      mutableNodes[step.callId]
    ) {
      const node = mutableNodes[step.callId];
      node.exitStep = step.index;
      node.returnPreview = formatReturn(step);
    }
  }

  const nodes: Record<string, CallTreeNode> = {};
  for (const [id, n] of Object.entries(mutableNodes)) {
    nodes[id] = {
      ...n,
      children: [...n.children],
    };
  }

  return {
    rootId,
    nodes,
    totalCalls,
  };
}
