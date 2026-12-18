import { memo, useMemo, useRef } from 'react';
import type { CallTreeModel, CallTreeNode, TraceStep } from '../domain/types';
import { StageZoomHud, useStageZoomPan } from './useStageZoomPan';

export interface CallTreeViewProps {
  callTree: CallTreeModel;
  currentStep: TraceStep;
  currentStepIndex: number;
  initialZoom?: number;
  onZoomChange?: (zoom: number) => void;
  onJumpToStep: (stepIndex: number) => void;
}

interface PositionedCallNode {
  node: CallTreeNode;
  x: number;
  y: number;
  isOnActivePath: boolean;
  isCurrent: boolean;
  hasReturned: boolean;
}

export const CallTreeView = memo(function CallTreeView({
  callTree,
  currentStep,
  currentStepIndex,
  initialZoom,
  onZoomChange,
  onJumpToStep,
}: CallTreeViewProps) {
  const shellRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const layout = useMemo(() => {
    const activeCallIds = new Set(currentStep.frames.map((f) => f.callId));
    activeCallIds.add(callTree.rootId);
    const currentCallId =
      currentStep.frames.find((f) => f.isActive)?.callId ?? callTree.rootId;

    const visibleIds = new Set<string>();
    for (const node of Object.values(callTree.nodes)) {
      if (node.entryStep <= currentStepIndex) {
        visibleIds.add(node.id);
      }
    }

    const nodeW = 128;
    const hGap = 18;
    const vGap = 68;
    const padX = 24;
    const padY = 26;

    const xMap = new Map<string, number>();
    const yMap = new Map<string, number>();
    let leafCursor = 0;

    const place = (id: string, depth: number): number => {
      const node = callTree.nodes[id];
      if (!node) return padX;
      const kids = node.children.filter((cid) => visibleIds.has(cid));
      const y = padY + depth * vGap;
      yMap.set(id, y);
      if (kids.length === 0) {
        const x = padX + leafCursor * (nodeW + hGap) + nodeW * 0.5;
        leafCursor += 1;
        xMap.set(id, x);
        return x;
      }
      const childXs = kids.map((cid) => place(cid, depth + 1));
      const x = (childXs[0] + childXs[childXs.length - 1]) * 0.5;
      xMap.set(id, x);
      return x;
    };

    place(callTree.rootId, 0);

    const nodes: PositionedCallNode[] = [];
    const edges: Array<{
      id: string;
      x1: number;
      y1: number;
      x2: number;
      y2: number;
      active: boolean;
    }> = [];

    let maxX = 260;
    let maxY = 140;

    for (const id of visibleIds) {
      const node = callTree.nodes[id];
      const x = xMap.get(id);
      const y = yMap.get(id);
      if (!node || x === undefined || y === undefined) continue;
      maxX = Math.max(maxX, x + nodeW * 0.5 + padX);
      maxY = Math.max(maxY, y + 48);

      const isOnActivePath = activeCallIds.has(id);
      const isCurrent = id === currentCallId;
      const hasReturned =
        node.exitStep !== undefined && currentStepIndex >= node.exitStep;

      nodes.push({
        node,
        x,
        y,
        isOnActivePath,
        isCurrent,
        hasReturned,
      });

      if (node.parentId && visibleIds.has(node.parentId)) {
        const px = xMap.get(node.parentId);
        const py = yMap.get(node.parentId);
        if (px !== undefined && py !== undefined) {
          edges.push({
            id: `${node.parentId}->${id}`,
            x1: px,
            y1: py + 16,
            x2: x,
            y2: y - 16,
            active: isOnActivePath && activeCallIds.has(node.parentId),
          });
        }
      }
    }

    return { nodes, edges, width: maxX, height: maxY };
  }, [callTree, currentStep, currentStepIndex]);

  const zoomPan = useStageZoomPan({
    shellRef,
    scrollRef,
    contentRef,
    initialZoom,
    onZoomChange,
    contentKey: `${layout.width}x${layout.height}`,
  });

  if (callTree.totalCalls === 0) {
    return (
      <div className="st-calltree-empty">
        当前代码未发生函数调用，运行递归或函数示例后可查看渐进式调用树。
      </div>
    );
  }

  return (
    <div ref={shellRef} className="st-stage-zoom-shell" translate="no">
      <div className="st-calltree-hint-bar">
        点击任意调用节点可瞬间跳至该次调用入口 · 仅渐进展开截至第{' '}
        {currentStepIndex + 1} 步已发生的调用
      </div>
      <div
        ref={scrollRef}
        className={`st-calltree-scroll${zoomPan.isPanning ? ' is-panning' : ''}`}
        onPointerDown={zoomPan.handlePointerDown}
        onPointerMove={zoomPan.handlePointerMove}
        onPointerUp={zoomPan.handlePointerUp}
        onPointerCancel={zoomPan.handlePointerUp}
      >
        <div className="st-zoom-sizer" style={zoomPan.sizerStyle}>
          <div
            ref={contentRef}
            className="st-calltree-stage"
            style={{
              ...zoomPan.contentTransformStyle,
              position: 'absolute',
              top: 0,
              left: 0,
              width: `${layout.width}px`,
              height: `${layout.height}px`,
            }}
          >
            <svg
              className="st-calltree-svg"
              width={layout.width}
              height={layout.height}
              aria-hidden="true"
            >
              {layout.edges.map((e) => {
                const midY = (e.y1 + e.y2) * 0.5;
                const d = `M ${e.x1} ${e.y1} C ${e.x1} ${midY}, ${e.x2} ${midY}, ${e.x2} ${e.y2}`;
                return (
                  <path
                    key={e.id}
                    d={d}
                    className={`st-calltree-edge${e.active ? ' is-active' : ''}`}
                  />
                );
              })}
            </svg>

            {layout.nodes.map((item) => {
              const sig =
                item.node.id === callTree.rootId
                  ? 'start'
                  : `${item.node.name}(${item.node.argsSummary})`;
              return (
                <button
                  key={item.node.id}
                  type="button"
                  className={`st-calltree-node${item.isCurrent ? ' is-current' : item.isOnActivePath ? ' is-path' : ''}`}
                  style={{ left: `${item.x}px`, top: `${item.y}px` }}
                  title={`点击跳转至第 ${item.node.entryStep + 1} 步`}
                  onClick={() => onJumpToStep(item.node.entryStep)}
                >
                  <span className="st-calltree-sig">{sig}</span>
                  {item.hasReturned &&
                    item.node.returnPreview !== undefined && (
                      <span className="st-calltree-ret">
                        → {item.node.returnPreview}
                      </span>
                    )}
                </button>
              );
            })}
          </div>
        </div>
      </div>
      <StageZoomHud
        zoom={zoomPan.zoom}
        onZoomIn={zoomPan.zoomIn}
        onZoomOut={zoomPan.zoomOut}
        onResetZoom={zoomPan.resetZoom}
        onFitToView={zoomPan.fitToView}
      />
    </div>
  );
});
