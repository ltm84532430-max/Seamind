import { memo, type PointerEvent as ReactPointerEvent } from 'react';
import {
  CODE_LOGIC_NODE_META,
  type CodeLogicNode,
  type CodeLogicNodeDriftStatus,
} from '../domain/types';

export interface CodeLogicNodeCardProps {
  node: CodeLogicNode;
  selected: boolean;
  dimmed: boolean;
  lineageRole: 'focus' | 'upstream' | 'downstream' | 'none';
  cursorActive: boolean;
  driftStatus: CodeLogicNodeDriftStatus;
  expanded: boolean;
  onPointerDownNode: (
    event: ReactPointerEvent<HTMLDivElement>,
    node: CodeLogicNode,
  ) => void;
  onSelectAndLocate: (node: CodeLogicNode, focusEditor: boolean) => void;
  onHoverNode?: (node: CodeLogicNode | null) => void;
  onToggleExpand: (nodeId: string) => void;
}

export const CodeLogicNodeCard = memo(function CodeLogicNodeCard({
  node,
  selected,
  dimmed,
  lineageRole,
  cursorActive,
  driftStatus,
  expanded,
  onPointerDownNode,
  onSelectAndLocate,
  onHoverNode,
  onToggleExpand,
}: CodeLogicNodeCardProps) {
  const meta = CODE_LOGIC_NODE_META[node.kind];
  const linePill =
    node.anchor.startLine === node.anchor.endLine
      ? `C${node.anchor.cellIndex} · L${node.anchor.startLine}`
      : `C${node.anchor.cellIndex} · L${node.anchor.startLine}-${node.anchor.endLine}`;

  const isDrifted = driftStatus === 'drifted' || driftStatus === 'missing_cell';
  const hasDetails =
    Boolean(node.inputs?.length) ||
    Boolean(node.outputs?.length) ||
    Boolean(node.metrics?.riskNote);

  const classes = [
    'lg-node-card',
    `is-kind-${node.kind}`,
    selected ? 'is-selected' : '',
    dimmed ? 'is-dimmed' : '',
    lineageRole !== 'none' ? `is-lineage-${lineageRole}` : '',
    cursorActive ? 'is-cursor-active' : '',
    isDrifted ? 'is-drifted' : '',
    expanded ? 'is-expanded' : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div
      className={classes}
      style={{
        transform: `translate3d(${node.x}px, ${node.y}px, 0)`,
        width: `${node.width}px`,
        minHeight: `${node.height}px`,
      }}
      role="button"
      tabIndex={0}
      aria-label={`${meta.label}：${node.title}（${linePill}），单击定位源码`}
      onPointerDown={(e) => onPointerDownNode(e, node)}
      onPointerEnter={() => onHoverNode?.(node)}
      onPointerLeave={() => onHoverNode?.(null)}
      onDoubleClick={(e) => {
        e.stopPropagation();
        onSelectAndLocate(node, true);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          onSelectAndLocate(node, true);
        } else if (e.key === ' ') {
          e.preventDefault();
          onToggleExpand(node.id);
        }
      }}
    >
      <div
        className="lg-node-accent-bar"
        style={{ backgroundColor: meta.color }}
        aria-hidden="true"
      />

      <div className="lg-node-head">
        <span
          className="lg-node-kind-badge"
          style={{ color: meta.color, borderColor: meta.color }}
          title={meta.label}
        >
          {meta.shortBadge}
        </span>
        <span className="lg-node-lang-tag">{node.language.toUpperCase()}</span>
        <span
          className="lg-node-line-pill"
          title="点击精准定位到代码对应行区间"
        >
          {linePill}
        </span>
      </div>

      <div className="lg-node-title" title={node.title}>
        {node.title}
      </div>

      <div className="lg-node-summary" title={node.summary}>
        {node.summary}
      </div>

      {(expanded || isDrifted || node.metrics?.executionStatus === 'error') && (
        <div className="lg-node-footer">
          {isDrifted && (
            <span
              className="lg-node-status-chip is-drift"
              title="对应源码已被实质修改，建议增量更新图谱"
            >
              {driftStatus === 'missing_cell' ? '原格已删' : '源码已变更'}
            </span>
          )}
          {driftStatus === 'reanchored' && (
            <span
              className="lg-node-status-chip is-reanchored"
              title="行号已自动随源码偏移校准"
            >
              已重锚定
            </span>
          )}
          {node.metrics?.executionStatus === 'success' &&
            node.metrics.durationMs !== undefined && (
              <span className="lg-node-status-chip is-ok">
                ✓ {Math.round(node.metrics.durationMs)}ms
              </span>
            )}
          {node.metrics?.executionStatus === 'error' && (
            <span className="lg-node-status-chip is-err">执行异常</span>
          )}
          {expanded && node.inputs && node.inputs.length > 0 && (
            <div className="lg-node-io-row">
              <span className="lg-io-key">IN</span>
              <span className="lg-io-val">{node.inputs.join(', ')}</span>
            </div>
          )}
          {expanded && node.outputs && node.outputs.length > 0 && (
            <div className="lg-node-io-row">
              <span className="lg-io-key">OUT</span>
              <span className="lg-io-val">{node.outputs.join(', ')}</span>
            </div>
          )}
          {expanded && node.metrics?.riskNote && (
            <div className="lg-node-risk-note">⚠ {node.metrics.riskNote}</div>
          )}
        </div>
      )}

      {hasDetails && (
        <button
          type="button"
          className="lg-node-expand-btn"
          title={expanded ? '收起契约与细节' : '展开入参/出参与风险注记'}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            onToggleExpand(node.id);
          }}
        >
          {expanded ? '收起' : '详情'}
        </button>
      )}
    </div>
  );
});
