import {
  memo,
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  isBinaryTreeNode,
  isGridMatrix,
  isLinkedListNode,
} from '../detectors/structure-detector';
import {
  formatTraceValueForLang,
  STRUCTURE_VIEW_LABELS,
  type DetectedStructure,
  type StepDiffSummary,
  type StepThroughLanguage,
  type StructureViewKind,
  type TraceStep,
} from '../domain/types';
import type { TutorFocus } from '../tutor/domain/inspection';
import { StructureCard } from './StructureCard';
import { StageZoomHud, useStageZoomPan } from './useStageZoomPan';

export interface MemoryStageProps {
  onInspect?: (focus: TutorFocus) => void;
  inspectId?: string;
  inspectVariable?: Extract<TutorFocus, { kind: 'variable' }>;
  locateTarget?: { id: string } | null;
  step: TraceStep;
  diff: StepDiffSummary;
  detectedStructures: Record<string, DetectedStructure>;
  viewOverrides: Record<string, StructureViewKind>;
  language: StepThroughLanguage;
  initialZoom?: number;
  onZoomChange?: (zoom: number) => void;
  onSelectStructureView: (heapId: string, kind: StructureViewKind) => void;
}

interface ArrowSegment {
  id: string;
  target: string;
  via: string;
  d: string;
  isHeapToHeap: boolean;
}

export const MemoryStage = memo(function MemoryStage({
  step,
  diff,
  detectedStructures,
  viewOverrides,
  language,
  initialZoom,
  onZoomChange,
  onSelectStructureView,
  onInspect,
  inspectId,
  inspectVariable,
  locateTarget,
}: MemoryStageProps) {
  const shellRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const innerRef = useRef<HTMLDivElement>(null);
  const [arrows, setArrows] = useState<ArrowSegment[]>([]);
  const [svgSize, setSvgSize] = useState<{ w: number; h: number }>({
    w: 400,
    h: 240,
  });

  const zoomPan = useStageZoomPan({
    shellRef,
    scrollRef,
    contentRef: innerRef,
    initialZoom,
    onZoomChange,
  });

  // Determine effective structure view per heap object & hide children absorbed by Grid/LinkedList/Tree cards
  const { visibleHeapIds, effectiveViews } = useMemo(() => {
    const views: Record<string, StructureViewKind> = {};
    for (const obj of Object.values(step.heap)) {
      const override = viewOverrides[obj.id];
      const suggested = detectedStructures[obj.id]?.suggestedKind ?? 'memory';
      views[obj.id] = override ?? suggested;
    }

    const absorbed = new Set<string>();
    for (const obj of Object.values(step.heap)) {
      const mode = views[obj.id];
      if (mode === 'grid' && isGridMatrix(obj, step.heap) && obj.items) {
        for (const row of obj.items) {
          if (row.kind === 'ref') absorbed.add(row.heapId);
        }
      } else if (mode === 'linked-list' && isLinkedListNode(obj)) {
        const seen = new Set<string>([obj.id]);
        let nextRef = obj.fields?.find((f) => f.name === 'next')?.value;
        while (nextRef?.kind === 'ref' && !seen.has(nextRef.heapId)) {
          const nextObj = step.heap[nextRef.heapId];
          if (!isLinkedListNode(nextObj)) break;
          seen.add(nextObj.id);
          absorbed.add(nextObj.id);
          nextRef = nextObj.fields?.find((f) => f.name === 'next')?.value;
        }
      } else if (mode === 'tree' && isBinaryTreeNode(obj)) {
        const queue: string[] = [];
        const seen = new Set<string>([obj.id]);
        const l = obj.fields?.find((f) => f.name === 'left')?.value;
        const r = obj.fields?.find((f) => f.name === 'right')?.value;
        if (l?.kind === 'ref') queue.push(l.heapId);
        if (r?.kind === 'ref') queue.push(r.heapId);
        while (queue.length > 0) {
          const nid = queue.shift()!;
          if (seen.has(nid)) continue;
          const nObj = step.heap[nid];
          if (!isBinaryTreeNode(nObj)) continue;
          seen.add(nid);
          absorbed.add(nid);
          const nl = nObj.fields?.find((f) => f.name === 'left')?.value;
          const nr = nObj.fields?.find((f) => f.name === 'right')?.value;
          if (nl?.kind === 'ref') queue.push(nl.heapId);
          if (nr?.kind === 'ref') queue.push(nr.heapId);
        }
      }
    }

    const ids = Object.keys(step.heap).filter(
      (id) => id === inspectId || !absorbed.has(id),
    );
    return { visibleHeapIds: ids, effectiveViews: views };
  }, [detectedStructures, step.heap, viewOverrides, inspectId]);

  // Measure DOM ports -> Heap cards in unscaled local coordinates (immune to CSS scale zoom)
  const recomputeArrows = useCallback(() => {
    const container = innerRef.current;
    if (!container) return;
    const scale = zoomPan.zoomRef.current || 1;
    const baseRect = container.getBoundingClientRect();
    const w = Math.max(container.scrollWidth, container.clientWidth);
    const h = Math.max(container.scrollHeight, container.clientHeight);
    setSvgSize((prev) => (prev.w === w && prev.h === h ? prev : { w, h }));

    const cardRects = new Map<string, DOMRect>();
    container
      .querySelectorAll<HTMLElement>('[data-heap-card]')
      .forEach((el) => {
        const id = el.dataset.heapCard;
        if (id) cardRects.set(id, el.getBoundingClientRect());
      });

    const nextArrows: ArrowSegment[] = [];
    container
      .querySelectorAll<HTMLElement>('[data-target-heap]')
      .forEach((portEl) => {
        const targetId = portEl.dataset.targetHeap;
        const portId = portEl.dataset.portId ?? targetId ?? '';
        if (!targetId) return;
        const targetRect = cardRects.get(targetId);
        if (!targetRect) return;

        const pRect = portEl.getBoundingClientRect();
        const x1 = (pRect.left + pRect.width * 0.5 - baseRect.left) / scale;
        const y1 = (pRect.top + pRect.height * 0.5 - baseRect.top) / scale;
        const x2 = (targetRect.left - baseRect.left) / scale - 3;
        const y2 =
          (targetRect.top - baseRect.top) / scale +
          Math.min(20, (targetRect.height / scale) * 0.4);

        const isHeapToHeap = portEl.classList.contains('is-heap-port');
        let d: string;
        if (x2 >= x1 + 14) {
          const dx = Math.max(36, (x2 - x1) * 0.48);
          d = `M ${x1.toFixed(1)} ${y1.toFixed(1)} C ${(x1 + dx).toFixed(1)} ${y1.toFixed(1)}, ${(x2 - dx).toFixed(1)} ${y2.toFixed(1)}, ${x2.toFixed(1)} ${y2.toFixed(1)}`;
        } else {
          // Loop neatly around the right flank for Heap -> Heap vertical/back references
          const bulge = Math.max(x1, x2) + 34;
          const targetRight = (targetRect.right - baseRect.left) / scale + 3;
          d = `M ${x1.toFixed(1)} ${y1.toFixed(1)} C ${bulge.toFixed(1)} ${y1.toFixed(1)}, ${bulge.toFixed(1)} ${y2.toFixed(1)}, ${targetRight.toFixed(1)} ${y2.toFixed(1)}`;
        }
        const source =
          portEl.closest<HTMLElement>('[data-heap-card]')?.dataset.heapCard;
        const via = source
          ? '#' +
            source +
            ' → ' +
            portId.slice(source.length + 1).replace(/^[^:]+:/, '')
          : (portEl.closest('.st-var-row')?.querySelector('.st-var-name')
              ?.textContent ?? '返回值');
        nextArrows.push({
          target: targetId,
          via,
          id: `${portId}->${targetId}`,
          d,
          isHeapToHeap,
        });
      });

    setArrows(nextArrows);
  }, [zoomPan.zoomRef]);

  useLayoutEffect(() => {
    const raf = window.requestAnimationFrame(recomputeArrows);
    const container = innerRef.current;
    if (!container) return () => window.cancelAnimationFrame(raf);
    const ro = new ResizeObserver(recomputeArrows);
    ro.observe(container);
    return () => {
      window.cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, [recomputeArrows, step, effectiveViews]);

  useLayoutEffect(() => {
    if (!inspectId || !onInspect) return;
    const el = Array.from(
      innerRef.current?.querySelectorAll<HTMLElement>('[data-heap-card]') ?? [],
    ).find((card) => card.dataset.heapCard === inspectId);
    if (!el) return;
    el.setAttribute('data-inspecting', 'true');
    if (locateTarget?.id === inspectId)
      el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    return () => el.removeAttribute('data-inspecting');
  }, [inspectId, onInspect, locateTarget, effectiveViews]);

  return (
    <div ref={shellRef} className="st-stage-zoom-shell" translate="no">
      <div
        ref={scrollRef}
        className={`st-memory-scroll${zoomPan.isPanning ? ' is-panning' : ''}`}
        onPointerDown={zoomPan.handlePointerDown}
        onPointerMove={zoomPan.handlePointerMove}
        onPointerUp={zoomPan.handlePointerUp}
        onPointerCancel={zoomPan.handlePointerUp}
      >
        <div className="st-zoom-sizer" style={zoomPan.sizerStyle}>
          <div
            className={'st-memory-inner' + (onInspect ? ' st-inspectable' : '')}
            ref={innerRef}
            onClick={
              onInspect
                ? (e) => {
                    const el = e.target;
                    if (
                      !(el instanceof Element) ||
                      el.closest('button,select,input')
                    )
                      return;
                    const row = el.closest<HTMLElement>('[data-tutor-name]');
                    if (row?.dataset.tutorFrame && row.dataset.tutorName) {
                      onInspect({
                        kind: 'variable',
                        frame: row.dataset.tutorFrame,
                        name: row.dataset.tutorName,
                      });
                      return;
                    }
                    const port = el.closest('[data-target-heap]');
                    const card = el.closest<HTMLElement>('[data-heap-card]');
                    const id =
                      port?.getAttribute('data-target-heap') ??
                      card?.dataset.heapCard;
                    if (id)
                      onInspect({
                        kind: 'object',
                        id,
                        via:
                          port && card
                            ? '对象 #' + card.dataset.heapCard
                            : undefined,
                      });
                  }
                : undefined
            }
            style={{
              ...zoomPan.contentTransformStyle,
              width:
                zoomPan.viewportSize.w > 0
                  ? `${zoomPan.viewportSize.w}px`
                  : '100%',
              minHeight:
                zoomPan.viewportSize.h > 0
                  ? `${zoomPan.viewportSize.h}px`
                  : '100%',
            }}
          >
            <svg
              className="st-arrows-svg"
              width={svgSize.w}
              height={svgSize.h}
              aria-hidden="true"
            >
              <defs>
                <marker
                  id="st-ptr-arrowhead"
                  viewBox="0 0 10 10"
                  refX="8"
                  refY="5"
                  markerWidth="6"
                  markerHeight="6"
                  orient="auto"
                >
                  <path d="M 0 1.2 L 9 5 L 0 8.8 z" className="st-arrow-head" />
                </marker>
              </defs>
              {arrows.map((a) => (
                <path
                  key={a.id}
                  d={a.d}
                  onClick={
                    onInspect
                      ? () =>
                          onInspect({
                            kind: 'object',
                            id: a.target,
                            via: a.via,
                          })
                      : undefined
                  }
                  data-inspecting={inspectId === a.target || undefined}
                  className={`st-arrow-path${a.isHeapToHeap ? ' is-heap-ref' : ''}`}
                  markerEnd="url(#st-ptr-arrowhead)"
                />
              ))}
            </svg>

            {/* Left Column: Call Stack Frames */}
            <section className="st-stack-col" aria-label="调用栈">
              <div className="st-col-title">堆栈 (Stack)</div>
              <div className="st-frames-list">
                {step.frames.map((frame) => {
                  const isNew = diff.newFrameIds.has(frame.id);
                  const indent = Math.min(frame.depth, 5) * 10;
                  return (
                    <div
                      key={frame.id}
                      className={`st-frame${frame.isActive ? ' is-active' : ''}${isNew ? ' is-new' : ''}`}
                      style={{ marginLeft: `${indent}px` }}
                    >
                      <div className="st-frame-head">
                        <span className="st-frame-name">{frame.name}</span>
                        {frame.depth > 0 && (
                          <span className="st-frame-depth">
                            depth {frame.depth}
                          </span>
                        )}
                      </div>
                      <div className="st-frame-body">
                        {frame.localOrder.length === 0 &&
                          !frame.returnValue && (
                            <div className="st-empty-inline">暂无局部变量</div>
                          )}
                        {frame.localOrder.map((varName) => {
                          const val = frame.locals[varName];
                          const isChanged = diff.changedLocals.has(
                            `${frame.id}::${varName}`,
                          );
                          const targetHeapId =
                            val?.kind === 'ref' ? val.heapId : null;
                          const activeKind = targetHeapId
                            ? effectiveViews[targetHeapId]
                            : undefined;
                          const suggestedKind = targetHeapId
                            ? detectedStructures[targetHeapId]?.suggestedKind
                            : undefined;

                          return (
                            <div
                              key={varName}
                              data-tutor-frame={frame.id}
                              data-tutor-name={varName}
                              data-inspecting={
                                (inspectVariable?.frame === frame.id &&
                                  inspectVariable?.name === varName) ||
                                undefined
                              }
                              className={`st-var-row${isChanged ? ' is-mutated' : ''}`}
                            >
                              <span
                                className="st-var-name"
                                role={onInspect ? 'button' : undefined}
                                tabIndex={onInspect ? 0 : undefined}
                                onKeyDown={(e) => {
                                  if (
                                    onInspect &&
                                    (e.key === 'Enter' || e.key === ' ')
                                  ) {
                                    e.preventDefault();
                                    onInspect({
                                      kind: 'variable',
                                      frame: frame.id,
                                      name: varName,
                                    });
                                  }
                                }}
                              >
                                {varName}
                              </span>
                              <span className="st-var-val">
                                {val?.kind === 'ref' ? (
                                  <span className="st-ref-cell">
                                    <span
                                      className="st-port"
                                      data-port-id={`${frame.id}:${varName}`}
                                      data-target-heap={val.heapId}
                                    />
                                    {targetHeapId &&
                                      activeKind === 'memory' &&
                                      suggestedKind &&
                                      suggestedKind !== 'memory' && (
                                        <button
                                          type="button"
                                          className="st-suggest-pill"
                                          onClick={() =>
                                            onSelectStructureView(
                                              targetHeapId,
                                              suggestedKind,
                                            )
                                          }
                                        >
                                          转为
                                          {STRUCTURE_VIEW_LABELS[suggestedKind]}
                                        </button>
                                      )}
                                    {targetHeapId &&
                                      activeKind &&
                                      activeKind !== 'memory' && (
                                        <span className="st-active-struct-pill">
                                          {STRUCTURE_VIEW_LABELS[activeKind]}
                                        </span>
                                      )}
                                  </span>
                                ) : (
                                  <span
                                    className={`st-val is-${val?.kind ?? 'null'}`}
                                  >
                                    {formatTraceValueForLang(val, language)}
                                  </span>
                                )}
                              </span>
                            </div>
                          );
                        })}
                        {frame.returnValue && (
                          <div className="st-var-row is-return">
                            <span className="st-var-name">return</span>
                            <span className="st-var-val">
                              {frame.returnValue.kind === 'ref' ? (
                                <span
                                  className="st-port"
                                  data-port-id={`${frame.id}:__return__`}
                                  data-target-heap={frame.returnValue.heapId}
                                />
                              ) : (
                                <span
                                  className={`st-val is-${frame.returnValue.kind}`}
                                >
                                  {formatTraceValueForLang(
                                    frame.returnValue,
                                    language,
                                  )}
                                </span>
                              )}
                            </span>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>

            {/* Right Column: Reachable Heap Objects & Auto-Detected Data Structure Views */}
            <section className="st-heap-col" aria-label="堆内存与数据结构视图">
              <div className="st-col-title">堆内存 &amp; 数据结构 (Heap)</div>
              <div className="st-heap-list">
                {visibleHeapIds.length === 0 ? (
                  <div className="st-heap-empty">当前栈帧未引用堆对象</div>
                ) : (
                  visibleHeapIds.map((hid) => {
                    const obj = step.heap[hid];
                    if (!obj) return null;
                    return (
                      <StructureCard
                        key={hid}
                        obj={obj}
                        heap={step.heap}
                        detected={detectedStructures[hid]}
                        activeView={effectiveViews[hid] ?? 'memory'}
                        diff={diff}
                        language={language}
                        onSelectView={onSelectStructureView}
                      />
                    );
                  })
                )}
              </div>
            </section>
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
