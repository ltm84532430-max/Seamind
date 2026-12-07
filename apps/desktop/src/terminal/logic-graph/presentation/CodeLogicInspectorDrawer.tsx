import { memo, useMemo } from 'react';
import {
  CODE_LOGIC_EDGE_META,
  CODE_LOGIC_NODE_META,
  type CodeLogicAnchorCellInput,
  type CodeLogicEdge,
  type CodeLogicNode,
} from '../domain/types';
import { splitSourceLines } from '../domain/anchor-guard';
import { formatMsCompact } from '../algorithms/cpg-runtime-overlay';
import type { BlastRadiusReport } from '../algorithms/cpg-view-projector';

/* ==========================================================================
   Code Logic Graph — Right-Hand Institutional Node & Edge Inspector Drawer
   Surfaces live source snippet, formal Data Contract (IN/OUT/MUTATES),
   SQL Column-Level Lineage, Shared-State Mutator Audit, and Blast Radius.
   ========================================================================== */

export interface CodeLogicInspectorDrawerProps {
  selectedNode: CodeLogicNode | null;
  selectedEdge: CodeLogicEdge | null;
  blastRadius: BlastRadiusReport | null;
  nodesById: ReadonlyMap<string, CodeLogicNode>;
  cells: readonly CodeLogicAnchorCellInput[];
  onClose: () => void;
  onJumpNode: (node: CodeLogicNode, focusEditor: boolean) => void;
  onExpandCollapsedGroup?: (groupId: string) => void;
}

const EVIDENCE_LABEL: Record<string, string> = {
  static_ast: '静态 AST',
  static_inferred: '静态推断',
  runtime_trace: '运行实测',
  ai_semantic: 'AI 语义',
};

function extractAnchoredSnippet(
  node: CodeLogicNode,
  cells: readonly CodeLogicAnchorCellInput[],
): {
  lines: Array<{ num: number; text: string }>;
  truncatedCount: number;
} | null {
  const cell = cells.find((c) => c.id === node.anchor.cellId);
  if (!cell) return null;
  const all = splitSourceLines(cell.source);
  const start = Math.max(1, node.anchor.startLine);
  const end = Math.min(all.length, Math.max(start, node.anchor.endLine));
  const maxLines = 12;
  const count = end - start + 1;
  const sliceEnd = Math.min(end, start + maxLines - 1);
  const lines: Array<{ num: number; text: string }> = [];
  for (let ln = start; ln <= sliceEnd; ln += 1) {
    lines.push({ num: ln, text: all[ln - 1] ?? '' });
  }
  return {
    lines,
    truncatedCount: Math.max(0, count - lines.length),
  };
}

export const CodeLogicInspectorDrawer = memo(function CodeLogicInspectorDrawer({
  selectedNode,
  selectedEdge,
  blastRadius,
  nodesById,
  cells,
  onClose,
  onJumpNode,
  onExpandCollapsedGroup,
}: CodeLogicInspectorDrawerProps) {
  const snippet = useMemo(
    () => (selectedNode ? extractAnchoredSnippet(selectedNode, cells) : null),
    [cells, selectedNode],
  );

  if (!selectedNode && !selectedEdge) return null;

  if (selectedEdge && !selectedNode) {
    const meta = CODE_LOGIC_EDGE_META[selectedEdge.kind];
    const src = nodesById.get(selectedEdge.sourceNodeId);
    const dst = nodesById.get(selectedEdge.targetNodeId);
    const carriers =
      selectedEdge.bundledCarriers && selectedEdge.bundledCarriers.length > 0
        ? selectedEdge.bundledCarriers
        : selectedEdge.label
          ? [selectedEdge.label]
          : [];
    const colLinks = selectedEdge.columnLinks ?? [];

    return (
      <aside
        className="lg-inspector-drawer"
        aria-label="关系链路详情面板"
        onPointerDown={(e) => e.stopPropagation()}
        onWheel={(e) => e.stopPropagation()}
      >
        <div className="lg-inspector-head">
          <span
            className="lg-inspector-badge"
            style={{
              borderColor: meta.color,
              color: meta.color,
            }}
          >
            {meta.label}
          </span>
          {selectedEdge.evidence && (
            <span className="lg-inspector-ev">
              {EVIDENCE_LABEL[selectedEdge.evidence] ?? selectedEdge.evidence}
            </span>
          )}
          <button
            type="button"
            className="lg-inspector-close"
            onClick={onClose}
            aria-label="关闭详情"
          >
            ×
          </button>
        </div>

        <div className="lg-inspector-body">
          <div className="lg-inspector-section">
            <div className="lg-inspector-label">数据/控制链路</div>
            <div className="lg-inspector-flow-pair">
              <button
                type="button"
                className="lg-inspector-node-link"
                disabled={!src}
                onClick={() => src && onJumpNode(src, false)}
              >
                <span className="lg-link-dir">上游</span>
                <span>{src?.title ?? selectedEdge.sourceNodeId}</span>
              </button>
              <button
                type="button"
                className="lg-inspector-node-link"
                disabled={!dst}
                onClick={() => dst && onJumpNode(dst, false)}
              >
                <span className="lg-link-dir">下游</span>
                <span>{dst?.title ?? selectedEdge.targetNodeId}</span>
              </button>
            </div>
          </div>

          {carriers.length > 0 && (
            <div className="lg-inspector-section">
              <div className="lg-inspector-label">
                传递变量 / 契约载体 ({carriers.length})
              </div>
              <div className="lg-inspector-chips">
                {carriers.map((c) => (
                  <code key={c} className="lg-inspector-chip">
                    {c}
                  </code>
                ))}
              </div>
            </div>
          )}

          {selectedEdge.rowTransition && (
            <div className="lg-inspector-section">
              <div className="lg-inspector-label">实测行数漏斗变化</div>
              <div className="lg-runtime-funnel-badge">
                {selectedEdge.rowTransition}
              </div>
            </div>
          )}

          {selectedEdge.contractNote && (
            <div className="lg-inspector-section">
              <div className="lg-inspector-label">契约说明</div>
              <p className="lg-inspector-note">{selectedEdge.contractNote}</p>
            </div>
          )}

          {colLinks.length > 0 && (
            <div className="lg-inspector-section">
              <div className="lg-inspector-label">
                SQL 列级血缘映射 ({colLinks.length})
              </div>
              <div className="lg-col-lineage-list">
                {colLinks.slice(0, 14).map((cl, idx) => (
                  <div
                    key={`${cl.source}-${cl.target}-${idx}`}
                    className="lg-col-lineage-row"
                  >
                    <code>{cl.source}</code>
                    <span className="lg-col-arrow">→</span>
                    <code>{cl.target}</code>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </aside>
    );
  }

  if (!selectedNode) return null;
  const meta = CODE_LOGIC_NODE_META[selectedNode.kind];
  const linePill =
    selectedNode.anchor.startLine === selectedNode.anchor.endLine
      ? `C${selectedNode.anchor.cellIndex} · L${selectedNode.anchor.startLine}`
      : `C${selectedNode.anchor.cellIndex} · L${selectedNode.anchor.startLine}-${selectedNode.anchor.endLine}`;
  const reads =
    selectedNode.dataContract?.reads &&
    selectedNode.dataContract.reads.length > 0
      ? selectedNode.dataContract.reads
      : (selectedNode.inputs ?? []);
  const writes =
    selectedNode.dataContract?.writes &&
    selectedNode.dataContract.writes.length > 0
      ? selectedNode.dataContract.writes
      : (selectedNode.outputs ?? []);
  const mutates =
    selectedNode.mutates && selectedNode.mutates.length > 0
      ? selectedNode.mutates
      : (selectedNode.dataContract?.mutates ?? []);
  const colLineage = selectedNode.columnLineage ?? [];

  return (
    <aside
      className="lg-inspector-drawer"
      aria-label="节点逻辑与影响半径检视器"
      onPointerDown={(e) => e.stopPropagation()}
      onWheel={(e) => e.stopPropagation()}
    >
      <div className="lg-inspector-head">
        <span
          className="lg-inspector-badge"
          style={{ borderColor: meta.color, color: meta.color }}
        >
          {selectedNode.isCollapsedPhase
            ? `STAGE · ${selectedNode.collapsedNodeCount ?? 0} 步`
            : meta.shortBadge}
        </span>
        <span className="lg-inspector-loc">{linePill}</span>
        {selectedNode.evidence && (
          <span className="lg-inspector-ev">
            {EVIDENCE_LABEL[selectedNode.evidence] ?? selectedNode.evidence}
          </span>
        )}
        <button
          type="button"
          className="lg-inspector-close"
          onClick={onClose}
          aria-label="关闭节点详情"
        >
          ×
        </button>
      </div>

      <div className="lg-inspector-body">
        <div className="lg-inspector-title-block">
          <h4 className="lg-inspector-title">{selectedNode.title}</h4>
          {selectedNode.summary && (
            <p className="lg-inspector-summary">{selectedNode.summary}</p>
          )}
          <div className="lg-inspector-primary-actions">
            {selectedNode.isCollapsedPhase &&
              selectedNode.collapsedGroupId &&
              onExpandCollapsedGroup && (
                <button
                  type="button"
                  className="lg-tool-btn is-primary"
                  onClick={() =>
                    onExpandCollapsedGroup(selectedNode.collapsedGroupId!)
                  }
                >
                  展开阶段 ({selectedNode.collapsedNodeCount ?? 0} 步)
                </button>
              )}
            <button
              type="button"
              className="lg-tool-btn"
              onClick={() => onJumpNode(selectedNode, true)}
            >
              定位并聚焦源码 ↗
            </button>
          </div>
        </div>

        {/* P2 Runtime Telemetry & Live DataFrame Variable Snapshots */}
        {selectedNode.runtime && (
          <div className="lg-inspector-section">
            <div className="lg-inspector-label">运行态画像与数据快照</div>
            <div className="lg-blast-stats">
              <div className="lg-blast-stat">
                <strong>
                  {selectedNode.runtime.executed
                    ? formatMsCompact(selectedNode.runtime.selfMs)
                    : '未执行'}
                </strong>
                <span>节点耗时</span>
              </div>
              <div className="lg-blast-stat">
                <strong>{selectedNode.runtime.sharePct}%</strong>
                <span>耗时占比</span>
              </div>
              <div
                className={`lg-blast-stat${selectedNode.runtime.errorLine ? ' is-direct' : ''}`}
              >
                <strong>
                  {selectedNode.runtime.errorLine
                    ? `L${selectedNode.runtime.errorLine}`
                    : selectedNode.runtime.executed
                      ? '正常'
                      : '跳过'}
                </strong>
                <span>执行状态</span>
              </div>
            </div>
            {selectedNode.runtime.varSnapshots &&
              selectedNode.runtime.varSnapshots.length > 0 && (
                <div className="lg-var-snap-list">
                  {selectedNode.runtime.varSnapshots.map((snap) => (
                    <div key={snap.name} className="lg-var-snap-card">
                      <div className="lg-var-snap-head">
                        <code>{snap.name}</code>
                        <span className="lg-var-snap-type">
                          {snap.typeName}
                          {snap.shape ? ` · ${snap.shape}` : ''}
                        </span>
                      </div>
                      {(typeof snap.nullCount === 'number' ||
                        typeof snap.memoryKb === 'number' ||
                        snap.preview) && (
                        <div className="lg-var-snap-meta">
                          {typeof snap.nullCount === 'number' && (
                            <span>缺失 {snap.nullCount}</span>
                          )}
                          {typeof snap.memoryKb === 'number' && (
                            <span>内存 {snap.memoryKb} KB</span>
                          )}
                          {snap.dtype && <span>{snap.dtype}</span>}
                          {snap.preview && <code>{snap.preview}</code>}
                        </div>
                      )}
                      {snap.columns && snap.columns.length > 0 && (
                        <div className="lg-inspector-chips">
                          {snap.columns.slice(0, 8).map((col) => (
                            <code key={col} className="lg-inspector-chip">
                              {col}
                            </code>
                          ))}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
          </div>
        )}

        {/* Data Contract: Reads / Writes / In-place Mutates */}
        {(reads.length > 0 || writes.length > 0 || mutates.length > 0) && (
          <div className="lg-inspector-section">
            <div className="lg-inspector-label">数据契约与状态变更</div>
            {reads.length > 0 && (
              <div className="lg-contract-group">
                <span className="lg-contract-tag">IN 读取</span>
                <div className="lg-inspector-chips">
                  {reads.slice(0, 10).map((r) => (
                    <code key={r} className="lg-inspector-chip">
                      {r}
                    </code>
                  ))}
                </div>
              </div>
            )}
            {writes.length > 0 && (
              <div className="lg-contract-group">
                <span className="lg-contract-tag is-out">OUT 产出</span>
                <div className="lg-inspector-chips">
                  {writes.slice(0, 10).map((w) => (
                    <code key={w} className="lg-inspector-chip is-out">
                      {w}
                    </code>
                  ))}
                </div>
              </div>
            )}
            {mutates.length > 0 && (
              <div className="lg-contract-group">
                <span className="lg-contract-tag is-mut">MUT 原地修改</span>
                <div className="lg-inspector-chips">
                  {mutates.slice(0, 10).map((m) => (
                    <code key={m} className="lg-inspector-chip is-mut">
                      {m}
                    </code>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {/* Blast Radius Summary (Upstream Provenance + Downstream Impact) */}
        {blastRadius && (
          <div className="lg-inspector-section">
            <div className="lg-inspector-label">影响半径 (Blast Radius)</div>
            <div className="lg-blast-stats">
              <div className="lg-blast-stat">
                <strong>{blastRadius.upstreamByHop.size}</strong>
                <span>上游依赖</span>
              </div>
              <div className="lg-blast-stat is-direct">
                <strong>{blastRadius.directDownstream.length}</strong>
                <span>直接下游 H1</span>
              </div>
              <div className="lg-blast-stat">
                <strong>{blastRadius.indirectDownstream.length}</strong>
                <span>间接波及 H2+</span>
              </div>
            </div>

            {blastRadius.directDownstream.length > 0 && (
              <div className="lg-blast-list">
                <div className="lg-blast-sub">直接受影响下游 (H1)</div>
                {blastRadius.directDownstream.slice(0, 6).map((dn) => (
                  <button
                    key={dn.id}
                    type="button"
                    className="lg-inspector-node-link"
                    onClick={() => onJumpNode(dn, false)}
                  >
                    <span className="lg-hop-pill is-h1">H1</span>
                    <span>{dn.title}</span>
                  </button>
                ))}
              </div>
            )}

            {blastRadius.directUpstream.length > 0 && (
              <div className="lg-blast-list">
                <div className="lg-blast-sub">直接数据上游</div>
                {blastRadius.directUpstream.slice(0, 6).map((un) => (
                  <button
                    key={un.id}
                    type="button"
                    className="lg-inspector-node-link"
                    onClick={() => onJumpNode(un, false)}
                  >
                    <span className="lg-hop-pill">UP</span>
                    <span>{un.title}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Shared-State Mutators Audit */}
        {blastRadius && blastRadius.sharedDataAudit.length > 0 && (
          <div className="lg-inspector-section">
            <div className="lg-inspector-label">共享数据读写审计</div>
            {blastRadius.sharedDataAudit.slice(0, 4).map((item) => (
              <div key={item.variable} className="lg-shared-audit-card">
                <div className="lg-shared-var">
                  <code>{item.variable}</code>
                  <span>
                    {item.mutatorNodes.length} 处写入/修改 ·{' '}
                    {item.readerNodes.length} 处读取
                  </span>
                </div>
                <div className="lg-shared-links">
                  {item.mutatorNodes.slice(0, 4).map((mn) => (
                    <button
                      key={mn.id}
                      type="button"
                      className={`lg-shared-pill${mn.id === selectedNode.id ? ' is-self' : ''}`}
                      onClick={() => onJumpNode(mn, false)}
                    >
                      写: {mn.title.slice(0, 18)}
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}

        {/* SQL Column-Level Lineage */}
        {colLineage.length > 0 && (
          <div className="lg-inspector-section">
            <div className="lg-inspector-label">
              SQL 列级血缘 ({colLineage.length})
            </div>
            <div className="lg-col-lineage-list">
              {colLineage.slice(0, 12).map((cl, idx) => (
                <div
                  key={`${cl.source}-${cl.target}-${idx}`}
                  className="lg-col-lineage-row"
                >
                  <code>{cl.source}</code>
                  <span className="lg-col-arrow">→</span>
                  <code>{cl.target}</code>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Anchored Source Snippet */}
        {snippet && snippet.lines.length > 0 && (
          <div className="lg-inspector-section">
            <div className="lg-inspector-label">锚定源码片段</div>
            <pre className="lg-inspector-code">
              {snippet.lines.map((ln) => (
                <div key={ln.num} className="lg-code-line">
                  <span className="lg-code-ln">{ln.num}</span>
                  <span className="lg-code-txt">{ln.text || ' '}</span>
                </div>
              ))}
              {snippet.truncatedCount > 0 && (
                <div className="lg-code-more">
                  … 省略其余 {snippet.truncatedCount} 行
                </div>
              )}
            </pre>
          </div>
        )}

        {selectedNode.metrics?.riskNote && (
          <div className="lg-inspector-section">
            <div className="lg-inspector-label">风险与边界注记</div>
            <div className="lg-node-risk-note">
              ! {selectedNode.metrics.riskNote}
            </div>
          </div>
        )}
      </div>
    </aside>
  );
});
