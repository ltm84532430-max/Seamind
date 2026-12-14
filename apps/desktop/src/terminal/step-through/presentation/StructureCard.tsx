import { memo, useState } from 'react';
import {
  getCompatibleStructureViews,
  isBinaryTreeNode,
  isLinkedListNode,
} from '../detectors/structure-detector';
import {
  formatTraceValueForLang,
  STRUCTURE_VIEW_LABELS,
  type DetectedStructure,
  type HeapObject,
  type StepDiffSummary,
  type StepThroughLanguage,
  type StructureViewKind,
  type TraceValue,
} from '../domain/types';

export interface StructureCardProps {
  obj: HeapObject;
  heap: Record<string, HeapObject>;
  detected: DetectedStructure | undefined;
  activeView: StructureViewKind;
  diff: StepDiffSummary;
  language: StepThroughLanguage;
  onSelectView: (heapId: string, kind: StructureViewKind) => void;
}

function getFieldVal(
  obj: HeapObject | undefined,
  names: readonly string[],
): TraceValue | undefined {
  if (!obj?.fields) return undefined;
  for (const name of names) {
    const f = obj.fields.find((x) => x.name === name);
    if (f) return f.value;
  }
  return undefined;
}

function renderCellValue(
  val: TraceValue | undefined,
  language: StepThroughLanguage,
  portKey: string,
) {
  if (!val) return <span className="st-val is-null">None</span>;
  if (val.kind === 'ref') {
    return (
      <span
        className="st-port is-heap-port"
        data-port-id={portKey}
        data-target-heap={val.heapId}
        title={`引用堆对象 #${val.heapId}`}
      />
    );
  }
  return (
    <span className={`st-val is-${val.kind}`}>
      {formatTraceValueForLang(val, language)}
    </span>
  );
}

export const StructureCard = memo(function StructureCard({
  obj,
  heap,
  detected,
  activeView,
  diff,
  language,
  onSelectView,
}: StructureCardProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const isMutated = diff.changedHeapIds.has(obj.id);
  const viewOptions = getCompatibleStructureViews(obj, heap);
  const lenText =
    obj.totalLength !== undefined
      ? `len ${obj.totalLength}`
      : obj.items
        ? `len ${obj.items.length}`
        : obj.entries
          ? `len ${obj.entries.length}`
          : '';

  const renderHeader = () => (
    <div className="st-heap-head">
      <span
        className={`st-heap-type${isMutated ? ' is-mutated' : ''}${obj.kind === 'object' ? ' is-class' : ''}`}
      >
        {obj.typeName}
      </span>
      {activeView !== 'memory' && (
        <span className="st-struct-badge">
          {STRUCTURE_VIEW_LABELS[activeView]}
        </span>
      )}
      {lenText && <span className="st-heap-len">{lenText}</span>}
      <div className="st-heap-head-actions">
        {activeView !== 'memory' && (
          <button
            type="button"
            className="st-heap-mini-btn"
            title="还原为原始内存视图"
            onClick={() => onSelectView(obj.id, 'memory')}
          >
            ×
          </button>
        )}
        {viewOptions.length > 1 && (
          <div className="st-view-menu-wrap">
            <button
              type="button"
              className="st-heap-mini-btn"
              title="切换数据结构视图"
              onClick={() => setMenuOpen((v) => !v)}
            >
              ⋯
            </button>
            {menuOpen && (
              <div className="st-view-menu" role="menu">
                {viewOptions.map((opt) => (
                  <button
                    key={opt}
                    type="button"
                    role="menuitemradio"
                    aria-checked={activeView === opt}
                    className={`st-view-menu-item${activeView === opt ? ' is-active' : ''}`}
                    onClick={() => {
                      setMenuOpen(false);
                      onSelectView(obj.id, opt);
                    }}
                  >
                    {STRUCTURE_VIEW_LABELS[opt]}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );

  // 1. ARRAY + Sliding Window + Index Pointer Triangles
  if (activeView === 'array' && obj.items) {
    const items = obj.items;
    const pointers = detected?.indexPointers ?? [];
    const windows = detected?.windows ?? [];
    const inAnyWindow = (idx: number) =>
      windows.some((w) => idx >= w.leftIndex && idx <= w.rightIndex);

    return (
      <div
        className={`st-heap-card st-struct-card${isMutated ? ' is-mutated' : ''}`}
        data-heap-card={obj.id}
        translate="no"
      >
        {renderHeader()}
        {items.length === 0 ? (
          <div className="st-empty-box">empty array</div>
        ) : (
          <div className="st-array-strip">
            {items.map((item, idx) => {
              const cellChanged = diff.changedHeapCells.has(
                `${obj.id}::${idx}`,
              );
              const ptrsHere = pointers.filter((p) => p.index === idx);
              const shaded = inAnyWindow(idx);
              return (
                <div key={idx} className="st-array-col">
                  <div
                    className={`st-array-cell${shaded ? ' is-window' : ''}${cellChanged ? ' is-mutated' : ''}`}
                  >
                    <div className="st-cell-val">
                      {renderCellValue(item, language, `${obj.id}:arr:${idx}`)}
                    </div>
                    <div
                      className={`st-cell-idx${cellChanged ? ' is-mutated' : ''}`}
                    >
                      {idx}
                    </div>
                  </div>
                  {ptrsHere.length > 0 && (
                    <div className="st-ptr-stack">
                      {ptrsHere.map((p) => (
                        <span
                          key={`${p.frameName}-${p.varName}`}
                          className={`st-ptr-badge${p.isActiveFrame ? ' is-active' : ''}`}
                        >
                          ▲ {p.varName}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
        {windows.length > 0 && (
          <div className="st-struct-caption">
            窗口区间：
            {windows
              .map(
                (w) =>
                  `${w.leftVar}[${w.leftIndex}] → ${w.rightVar}[${w.rightIndex}]`,
              )
              .join(' · ')}
          </div>
        )}
      </div>
    );
  }

  // 2. GRID (2D Matrix with Row/Col Pointers & Active/Caller Cell Highlights)
  if (activeView === 'grid' && obj.items) {
    const rows = obj.items
      .map((r) => (r.kind === 'ref' ? heap[r.heapId] : undefined))
      .filter((r): r is HeapObject => Boolean(r?.items));
    const colCount = rows[0]?.items?.length ?? 0;
    const highlights = detected?.gridHighlights ?? [];
    const rowPtrs = detected?.gridRowPointers ?? [];

    return (
      <div
        className={`st-heap-card st-struct-card${isMutated ? ' is-mutated' : ''}`}
        data-heap-card={obj.id}
        translate="no"
      >
        {renderHeader()}
        <div className="st-grid-wrap">
          <div className="st-grid-head-row">
            <span className="st-grid-corner" />
            {Array.from({ length: colCount }, (_, c) => (
              <span key={c} className="st-grid-axis">
                {c}
              </span>
            ))}
          </div>
          {rows.map((rowObj, rIdx) => {
            const rowPtr = rowPtrs.find((p) => p.index === rIdx);
            return (
              <div key={rowObj.id} className="st-grid-row">
                <span className={`st-grid-axis${rowPtr ? ' is-active' : ''}`}>
                  {rIdx}
                  {rowPtr ? ` ◄ ${rowPtr.varName}` : ''}
                </span>
                {(rowObj.items ?? []).map((cellVal, cIdx) => {
                  const cellMut = diff.changedHeapCells.has(
                    `${rowObj.id}::${cIdx}`,
                  );
                  const activeHit = highlights.some(
                    (h) => h.row === rIdx && h.col === cIdx && h.isActiveFrame,
                  );
                  const callerHit = highlights.some(
                    (h) => h.row === rIdx && h.col === cIdx && !h.isActiveFrame,
                  );
                  return (
                    <div
                      key={cIdx}
                      className={`st-grid-cell${activeHit ? ' is-active' : callerHit ? ' is-caller' : ''}${cellMut ? ' is-mutated' : ''}`}
                    >
                      {renderCellValue(
                        cellVal,
                        language,
                        `${rowObj.id}:g:${cIdx}`,
                      )}
                    </div>
                  );
                })}
              </div>
            );
          })}
        </div>
        {highlights.length > 0 && (
          <div className="st-struct-caption">
            高亮坐标：{highlights.map((h) => h.varLabel).join('，')}
          </div>
        )}
      </div>
    );
  }

  // 3. LINKED LIST ([val | •] → [val | •] → None + Floating Variable Pills)
  if (activeView === 'linked-list' && isLinkedListNode(obj)) {
    const nodes: HeapObject[] = [];
    const seen = new Set<string>();
    let curr: HeapObject | undefined = obj;
    let hasCycle = false;
    while (curr && nodes.length < 24) {
      if (seen.has(curr.id)) {
        hasCycle = true;
        break;
      }
      seen.add(curr.id);
      nodes.push(curr);
      const nextVal = getFieldVal(curr, ['next']);
      curr =
        nextVal &&
        nextVal.kind === 'ref' &&
        isLinkedListNode(heap[nextVal.heapId])
          ? heap[nextVal.heapId]
          : undefined;
    }
    const ptrMap = detected?.nodePointers ?? {};

    return (
      <div
        className={`st-heap-card st-struct-card${isMutated ? ' is-mutated' : ''}`}
        data-heap-card={obj.id}
        translate="no"
      >
        {renderHeader()}
        <div className="st-ll-row">
          {nodes.map((node, idx) => {
            const valField = getFieldVal(node, ['val', 'value', 'data', 'key']);
            const nodeMut = diff.changedHeapIds.has(node.id);
            const ptrs = ptrMap[node.id] ?? [];
            return (
              <div key={node.id} className="st-ll-item">
                <div className="st-ll-node-col">
                  {ptrs.length > 0 && (
                    <div className="st-node-pills">
                      {ptrs.map((p) => (
                        <span
                          key={`${p.frameName}-${p.varName}`}
                          className={`st-node-pill${p.isActiveFrame ? ' is-active' : ''}`}
                        >
                          {p.varName}
                        </span>
                      ))}
                    </div>
                  )}
                  <div className={`st-ll-box${nodeMut ? ' is-mutated' : ''}`}>
                    <span className="st-ll-val">
                      {formatTraceValueForLang(valField, language)}
                    </span>
                    <span className="st-ll-next-dot">•</span>
                  </div>
                </div>
                {idx < nodes.length - 1 ? (
                  <span className="st-ll-arrow">→</span>
                ) : (
                  <span className="st-ll-end">
                    →{' '}
                    {hasCycle
                      ? '↺ cycle'
                      : language === 'python'
                        ? 'None'
                        : language === 'c'
                          ? 'NULL'
                          : language === 'cpp'
                            ? 'nullptr'
                            : 'null'}
                  </span>
                )}
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  // 4. BINARY TREE (SVG Edge Layer + Positioned Circular Nodes + Caller/Active Pointers)
  if (activeView === 'tree' && isBinaryTreeNode(obj)) {
    interface PositionedTreeNode {
      id: string;
      label: string;
      x: number;
      y: number;
      parentId: string | null;
      mutated: boolean;
    }
    const laidOut: PositionedTreeNode[] = [];
    const seen = new Set<string>();
    const width = 340;
    const levelGap = 58;

    const visit = (
      nodeId: string,
      parentId: string | null,
      depth: number,
      xMin: number,
      xMax: number,
    ) => {
      if (depth > 4 || seen.has(nodeId) || laidOut.length >= 31) return;
      const node = heap[nodeId];
      if (!isBinaryTreeNode(node)) return;
      seen.add(nodeId);
      const x = (xMin + xMax) * 0.5;
      const y = 32 + depth * levelGap;
      const valField = getFieldVal(node, ['val', 'value', 'data', 'key']);
      laidOut.push({
        id: nodeId,
        label: formatTraceValueForLang(valField, language),
        x,
        y,
        parentId,
        mutated: diff.changedHeapIds.has(nodeId),
      });
      const leftVal = getFieldVal(node, ['left']);
      const rightVal = getFieldVal(node, ['right']);
      if (leftVal?.kind === 'ref') {
        visit(leftVal.heapId, nodeId, depth + 1, xMin, x);
      }
      if (rightVal?.kind === 'ref') {
        visit(rightVal.heapId, nodeId, depth + 1, x, xMax);
      }
    };
    visit(obj.id, null, 0, 14, width - 14);
    const maxDepth = laidOut.reduce((m, n) => Math.max(m, n.y), 32);
    const height = maxDepth + 34;
    const byId = new Map(laidOut.map((n) => [n.id, n] as const));
    const ptrMap = detected?.nodePointers ?? {};

    return (
      <div
        className={`st-heap-card st-struct-card${isMutated ? ' is-mutated' : ''}`}
        data-heap-card={obj.id}
        translate="no"
      >
        {renderHeader()}
        <div
          className="st-tree-stage"
          style={{ width: `${width}px`, height: `${height}px` }}
        >
          <svg className="st-tree-svg" width={width} height={height}>
            {laidOut.map((n) => {
              if (!n.parentId) return null;
              const p = byId.get(n.parentId);
              if (!p) return null;
              return (
                <line
                  key={`${p.id}-${n.id}`}
                  x1={p.x}
                  y1={p.y}
                  x2={n.x}
                  y2={n.y}
                  className="st-tree-edge"
                />
              );
            })}
          </svg>
          {laidOut.map((n) => {
            const ptrs = ptrMap[n.id] ?? [];
            const hasActivePtr = ptrs.some((p) => p.isActiveFrame);
            return (
              <div
                key={n.id}
                className={`st-tree-node${hasActivePtr ? ' is-active' : ''}${n.mutated ? ' is-mutated' : ''}`}
                style={{ left: `${n.x}px`, top: `${n.y}px` }}
              >
                {ptrs.length > 0 && (
                  <div className="st-tree-ptrs">
                    {ptrs.map((p) => (
                      <span
                        key={`${p.frameName}-${p.varName}`}
                        className={`st-node-pill${p.isActiveFrame ? ' is-active' : ''}`}
                      >
                        {p.varName}
                      </span>
                    ))}
                  </div>
                )}
                <span>{n.label}</span>
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  // 5. GRAPH (Circular Adjacency Layout + BFS/DFS 3-State Coloring)
  if (activeView === 'graph' && obj.entries) {
    const keys = obj.entries.map((e) => e.key);
    const count = Math.max(1, keys.length);
    const size = 250;
    const cx = size * 0.5;
    const cy = size * 0.5;
    const r = count <= 2 ? 62 : 84;
    const posMap = new Map<string, { x: number; y: number }>();
    keys.forEach((k, idx) => {
      const ang = (idx / count) * Math.PI * 2 - Math.PI / 2;
      posMap.set(k, { x: cx + Math.cos(ang) * r, y: cy + Math.sin(ang) * r });
    });

    const edges: Array<{ from: string; to: string }> = [];
    for (const entry of obj.entries) {
      if (entry.value.kind !== 'ref') continue;
      const listObj = heap[entry.value.heapId];
      for (const item of listObj?.items ?? []) {
        const targetKey =
          item.kind === 'str'
            ? item.value
            : item.kind === 'int' || item.kind === 'float'
              ? String(item.value)
              : null;
        if (targetKey && posMap.has(targetKey)) {
          edges.push({ from: entry.key, to: targetKey });
        }
      }
    }

    const states = detected?.graphStates;
    return (
      <div
        className={`st-heap-card st-struct-card${isMutated ? ' is-mutated' : ''}`}
        data-heap-card={obj.id}
        translate="no"
      >
        {renderHeader()}
        <div
          className="st-graph-stage"
          style={{ width: `${size}px`, height: `${size}px` }}
        >
          <svg className="st-tree-svg" width={size} height={size}>
            <defs>
              <marker
                id={`st-garrow-${obj.id}`}
                viewBox="0 0 10 10"
                refX="22"
                refY="5"
                markerWidth="6"
                markerHeight="6"
                orient="auto-start-reverse"
              >
                <path d="M 0 1 L 10 5 L 0 9 z" className="st-graph-arrowhead" />
              </marker>
            </defs>
            {edges.map((e, idx) => {
              const a = posMap.get(e.from);
              const b = posMap.get(e.to);
              if (!a || !b) return null;
              return (
                <line
                  key={`${e.from}-${e.to}-${idx}`}
                  x1={a.x}
                  y1={a.y}
                  x2={b.x}
                  y2={b.y}
                  className="st-graph-edge"
                  markerEnd={`url(#st-garrow-${obj.id})`}
                />
              );
            })}
          </svg>
          {keys.map((k) => {
            const p = posMap.get(k)!;
            const isCurr = states?.current.has(k) ?? false;
            const isWait = !isCurr && (states?.waiting.has(k) ?? false);
            const isVis =
              !isCurr && !isWait && (states?.visited.has(k) ?? false);
            return (
              <div
                key={k}
                className={`st-graph-node${isCurr ? ' is-current' : isWait ? ' is-waiting' : isVis ? ' is-visited' : ''}`}
                style={{ left: `${p.x}px`, top: `${p.y}px` }}
              >
                {k}
              </div>
            );
          })}
        </div>
        <div className="st-graph-legend">
          <span className="st-legend-chip is-current">当前</span>
          <span className="st-legend-chip is-waiting">待访队列/栈</span>
          <span className="st-legend-chip is-visited">已访问</span>
        </div>
      </div>
    );
  }

  // 6. BINARY HEAP (Dual View: Binary Tree SVG on top + Backing Array below)
  if (activeView === 'heap' && obj.items) {
    const items = obj.items.slice(0, 15);
    const width = 320;
    const levelGap = 50;
    const coords = items.map((_, i) => {
      const depth = Math.floor(Math.log2(i + 1));
      const levelStart = (1 << depth) - 1;
      const slots = 1 << depth;
      const posInLevel = i - levelStart;
      const x = ((posInLevel + 0.5) / slots) * (width - 24) + 12;
      const y = 26 + depth * levelGap;
      return { x, y };
    });
    const height =
      coords.length > 0 ? Math.max(...coords.map((c) => c.y)) + 28 : 48;

    return (
      <div
        className={`st-heap-card st-struct-card${isMutated ? ' is-mutated' : ''}`}
        data-heap-card={obj.id}
        translate="no"
      >
        {renderHeader()}
        {items.length === 0 ? (
          <div className="st-empty-box">empty heap</div>
        ) : (
          <>
            <div
              className="st-tree-stage"
              style={{ width: `${width}px`, height: `${height}px` }}
            >
              <svg className="st-tree-svg" width={width} height={height}>
                {items.map((_, i) => {
                  if (i === 0) return null;
                  const parent = Math.floor((i - 1) / 2);
                  return (
                    <line
                      key={i}
                      x1={coords[parent].x}
                      y1={coords[parent].y}
                      x2={coords[i].x}
                      y2={coords[i].y}
                      className="st-tree-edge"
                    />
                  );
                })}
              </svg>
              {items.map((item, i) => {
                const cellMut = diff.changedHeapCells.has(`${obj.id}::${i}`);
                return (
                  <div
                    key={i}
                    className={`st-tree-node${i === 0 ? ' is-active' : ''}${cellMut ? ' is-mutated' : ''}`}
                    style={{
                      left: `${coords[i].x}px`,
                      top: `${coords[i].y}px`,
                    }}
                  >
                    <span>{formatTraceValueForLang(item, language)}</span>
                  </div>
                );
              })}
            </div>
            <div className="st-array-strip is-compact">
              {items.map((item, idx) => {
                const cellMut = diff.changedHeapCells.has(`${obj.id}::${idx}`);
                return (
                  <div
                    key={idx}
                    className={`st-array-cell${idx === 0 ? ' is-heap-root' : ''}${cellMut ? ' is-mutated' : ''}`}
                  >
                    <div className="st-cell-val">
                      {formatTraceValueForLang(item, language)}
                    </div>
                    <div className="st-cell-idx">{idx}</div>
                  </div>
                );
              })}
            </div>
            <div className="st-struct-caption">
              父节点下标 = ⌊(i - 1) / 2⌋ · 索引 0 始终为堆顶极值
            </div>
          </>
        )}
      </div>
    );
  }

  // 7. QUEUE (Open Horizontal Channel: front [ ... ] back)
  if (activeView === 'queue' && obj.items) {
    return (
      <div
        className={`st-heap-card st-struct-card${isMutated ? ' is-mutated' : ''}`}
        data-heap-card={obj.id}
        translate="no"
      >
        {renderHeader()}
        <div className="st-queue-channel">
          <span className="st-queue-end">front</span>
          <div className="st-queue-track">
            {obj.items.length === 0 ? (
              <span className="st-empty-inline">empty queue</span>
            ) : (
              obj.items.map((item, idx) => {
                const cellMut = diff.changedHeapCells.has(`${obj.id}::${idx}`);
                return (
                  <div
                    key={idx}
                    className={`st-queue-item${idx === 0 ? ' is-front' : ''}${cellMut ? ' is-mutated' : ''}`}
                  >
                    {renderCellValue(item, language, `${obj.id}:q:${idx}`)}
                  </div>
                );
              })
            )}
          </div>
          <span className="st-queue-end">back</span>
        </div>
      </div>
    );
  }

  // 8. STACK (Vertical LIFO Container: top on top)
  if (activeView === 'stack' && obj.items) {
    const reversed = [...obj.items].reverse();
    return (
      <div
        className={`st-heap-card st-struct-card${isMutated ? ' is-mutated' : ''}`}
        data-heap-card={obj.id}
        translate="no"
      >
        {renderHeader()}
        <div className="st-stack-bucket">
          <span className="st-stack-top-label">top ↓</span>
          {reversed.length === 0 ? (
            <div className="st-empty-box">empty stack</div>
          ) : (
            reversed.map((item, revIdx) => {
              const origIdx = obj.items!.length - 1 - revIdx;
              const cellMut = diff.changedHeapCells.has(
                `${obj.id}::${origIdx}`,
              );
              return (
                <div
                  key={origIdx}
                  className={`st-stack-slot${revIdx === 0 ? ' is-top' : ''}${cellMut ? ' is-mutated' : ''}`}
                >
                  {renderCellValue(item, language, `${obj.id}:st:${origIdx}`)}
                </div>
              );
            })
          )}
        </div>
      </div>
    );
  }

  // DEFAULT: Raw Heap Memory Card (list / tuple / dict / set / object / ndarray)
  return (
    <div
      className={`st-heap-card${isMutated ? ' is-mutated' : ''}`}
      data-heap-card={obj.id}
      translate="no"
    >
      {renderHeader()}

      {(obj.kind === 'list' ||
        obj.kind === 'tuple' ||
        obj.kind === 'ndarray') &&
        obj.items && (
          <div className="st-array-strip">
            {obj.items.length === 0 ? (
              <div className="st-empty-box">empty</div>
            ) : (
              obj.items.map((item, idx) => {
                const cellMut = diff.changedHeapCells.has(`${obj.id}::${idx}`);
                return (
                  <div
                    key={idx}
                    className={`st-array-cell${cellMut ? ' is-mutated' : ''}`}
                  >
                    <div className="st-cell-val">
                      {renderCellValue(item, language, `${obj.id}:item:${idx}`)}
                    </div>
                    <div
                      className={`st-cell-idx${cellMut ? ' is-mutated' : ''}`}
                    >
                      {idx}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        )}

      {obj.kind === 'set' && obj.items && (
        <div className="st-set-pills">
          {obj.items.length === 0 ? (
            <div className="st-empty-box">empty set</div>
          ) : (
            obj.items.map((item, idx) => {
              const cellMut = diff.changedHeapCells.has(`${obj.id}::${idx}`);
              return (
                <span
                  key={idx}
                  className={`st-set-pill${cellMut ? ' is-mutated' : ''}`}
                >
                  {renderCellValue(item, language, `${obj.id}:set:${idx}`)}
                </span>
              );
            })
          )}
        </div>
      )}

      {obj.kind === 'dict' && obj.entries && (
        <div className="st-kv-table">
          {obj.entries.length === 0 ? (
            <div className="st-empty-box">empty</div>
          ) : (
            obj.entries.map((entry) => {
              const cellMut = diff.changedHeapCells.has(
                `${obj.id}::${entry.key}`,
              );
              return (
                <div
                  key={entry.key}
                  className={`st-kv-row${cellMut ? ' is-mutated' : ''}`}
                >
                  <span className="st-kv-key">{entry.keyRepr}</span>
                  <span className="st-kv-val">
                    {renderCellValue(
                      entry.value,
                      language,
                      `${obj.id}:kv:${entry.key}`,
                    )}
                  </span>
                </div>
              );
            })
          )}
        </div>
      )}

      {obj.kind === 'object' && (
        <div className="st-kv-table">
          {!obj.fields || obj.fields.length === 0 ? (
            <div className="st-empty-box">empty</div>
          ) : (
            obj.fields.map((field) => {
              const cellMut = diff.changedHeapCells.has(
                `${obj.id}::${field.name}`,
              );
              return (
                <div
                  key={field.name}
                  className={`st-kv-row${cellMut ? ' is-mutated' : ''}`}
                >
                  <span className="st-kv-key">{field.name}</span>
                  <span className="st-kv-val">
                    {renderCellValue(
                      field.value,
                      language,
                      `${obj.id}:fld:${field.name}`,
                    )}
                  </span>
                </div>
              );
            })
          )}
        </div>
      )}
    </div>
  );
});
