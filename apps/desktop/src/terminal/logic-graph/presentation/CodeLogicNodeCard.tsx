import { memo, type PointerEvent as ReactPointerEvent } from 'react';
import {
  CODE_LOGIC_NODE_META,
  type CodeLogicNode,
  type CodeLogicNodeDriftStatus,
  type CodeLogicNodeKind,
} from '../domain/types';
import { formatMsCompact } from '../algorithms/cpg-runtime-overlay';

export interface CodeLogicNodeCardProps {
  node: CodeLogicNode;
  selected: boolean;
  dimmed: boolean;
  lineageRole: 'focus' | 'upstream' | 'downstream' | 'none';
  blastHop?: number | null;
  runtimeViewActive?: boolean;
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
  onExpandCollapsedGroup?: (groupId: string) => void;
}

function NodeKindIcon({ kind }: { kind: CodeLogicNodeKind }) {
  switch (kind) {
    case 'source':
      return (
        <svg viewBox="0 0 12 12" width="11" height="11" aria-hidden="true">
          <ellipse
            cx="6"
            cy="3"
            rx="4.2"
            ry="1.6"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.2"
          />
          <path
            d="M1.8 3v6c0 .9 1.9 1.6 4.2 1.6s4.2-.7 4.2-1.6V3"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.2"
          />
          <path
            d="M1.8 6c0 .9 1.9 1.6 4.2 1.6s4.2-.7 4.2-1.6"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.1"
          />
        </svg>
      );
    case 'cte':
      return (
        <svg viewBox="0 0 12 12" width="11" height="11" aria-hidden="true">
          <path
            d="M6 1.5L10.8 4 6 6.5 1.2 4 6 1.5z"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.2"
            strokeLinejoin="round"
          />
          <path
            d="M1.6 6.4L6 8.8l4.4-2.4M1.6 8.5L6 10.8l4.4-2.3"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.1"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );
    case 'function':
      return (
        <svg viewBox="0 0 12 12" width="11" height="11" aria-hidden="true">
          <path
            d="M4.2 2.4L1.6 6l2.6 3.6M7.8 2.4L10.4 6 7.8 9.6M6.8 2L5.2 10"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );
    case 'branch':
      return (
        <svg viewBox="0 0 12 12" width="11" height="11" aria-hidden="true">
          <path
            d="M6 1.6L10.4 6 6 10.4 1.6 6 6 1.6z"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.2"
            strokeLinejoin="round"
          />
        </svg>
      );
    case 'loop':
      return (
        <svg viewBox="0 0 12 12" width="11" height="11" aria-hidden="true">
          <path
            d="M9.6 5.4A3.8 3.8 0 1 0 9 8.4M9.6 2.8v2.6H7"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );
    case 'bus':
      return (
        <svg viewBox="0 0 12 12" width="11" height="11" aria-hidden="true">
          <path
            d="M1.5 4h7.5M6.8 2l2.2 2-2.2 2M10.5 8H3M5.2 6L3 8l2.2 2"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );
    case 'sink':
      return (
        <svg viewBox="0 0 12 12" width="11" height="11" aria-hidden="true">
          <path
            d="M2 10V6.5M5 10V4M8 10V5.2M10.5 10H1.5"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.25"
            strokeLinecap="round"
          />
        </svg>
      );
    case 'guard':
      return (
        <svg viewBox="0 0 12 12" width="11" height="11" aria-hidden="true">
          <path
            d="M6 1.4L10 3v3.1c0 2.2-1.7 3.8-4 4.5-2.3-.7-4-2.3-4-4.5V3l4-1.6z"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.2"
            strokeLinejoin="round"
          />
        </svg>
      );
    default:
      return (
        <svg viewBox="0 0 12 12" width="11" height="11" aria-hidden="true">
          <rect
            x="1.6"
            y="2.4"
            width="8.8"
            height="7.2"
            rx="1"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.2"
          />
          <path
            d="M3.8 5h4.4M3.8 7.2h2.8"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.15"
            strokeLinecap="round"
          />
        </svg>
      );
  }
}

function formatLangCode(language: CodeLogicNode['language']): string {
  if (language === 'python') return 'PY';
  if (language === 'markdown') return 'MD';
  return language.toUpperCase();
}

export const CodeLogicNodeCard = memo(function CodeLogicNodeCard({
  node,
  selected,
  dimmed,
  lineageRole,
  blastHop,
  runtimeViewActive = false,
  cursorActive,
  driftStatus,
  expanded,
  onPointerDownNode,
  onSelectAndLocate,
  onHoverNode,
  onToggleExpand,
  onExpandCollapsedGroup,
}: CodeLogicNodeCardProps) {
  const meta = CODE_LOGIC_NODE_META[node.kind];
  const linePill =
    node.anchor.startLine === node.anchor.endLine
      ? `C${node.anchor.cellIndex} · L${node.anchor.startLine}`
      : `C${node.anchor.cellIndex} · L${node.anchor.startLine}-${node.anchor.endLine}`;

  const isDrifted = driftStatus === 'drifted' || driftStatus === 'missing_cell';
  const hasInputs = Boolean(node.inputs && node.inputs.length > 0);
  const hasOutputs = Boolean(node.outputs && node.outputs.length > 0);
  const hasMutates = Boolean(node.mutates && node.mutates.length > 0);
  const hasIo = hasInputs || hasOutputs || hasMutates;
  const hasRisk = Boolean(node.metrics?.riskNote);
  const hasDetails = hasIo || hasRisk;
  const isCollapsedPhase = Boolean(node.isCollapsedPhase);
  const rt = node.runtime;
  const primarySnap = rt?.varSnapshots?.find(
    (s) => typeof s.rows === 'number' || Boolean(s.shape),
  );
  const snapBadge = primarySnap
    ? typeof primarySnap.rows === 'number' &&
      typeof primarySnap.cols === 'number'
      ? `${primarySnap.rows.toLocaleString('en-US')}×${primarySnap.cols}`
      : primarySnap.shape || ''
    : '';
  const hasRuntimeError = Boolean(rt?.errorLine);
  const isUntakenInRuntime = Boolean(
    runtimeViewActive && rt && !rt.executed && !hasRuntimeError,
  );
  const heatColor =
    rt && rt.hotRatio >= 0.7
      ? '#c94a3f'
      : rt && rt.hotRatio >= 0.3
        ? '#c77a24'
        : '#2b8a6b';
  const hasTelemetry =
    isCollapsedPhase ||
    isDrifted ||
    driftStatus === 'reanchored' ||
    Boolean(rt) ||
    Boolean(node.columnLineage && node.columnLineage.length > 0) ||
    node.metrics?.executionStatus === 'error' ||
    (node.metrics?.executionStatus === 'success' &&
      node.metrics.durationMs !== undefined);

  const classes = [
    'lg-node-card',
    `is-kind-${node.kind}`,
    isCollapsedPhase ? 'is-collapsed-phase' : '',
    hasRuntimeError ? 'is-runtime-error' : '',
    isUntakenInRuntime ? 'is-untaken' : '',
    selected ? 'is-selected' : '',
    dimmed ? 'is-dimmed' : '',
    lineageRole !== 'none' ? `is-lineage-${lineageRole}` : '',
    blastHop === 1 ? 'is-blast-h1' : '',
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
      {/* 2px Left Architectural Semantic Rail */}
      <div
        className="lg-node-rail"
        style={{ backgroundColor: meta.color }}
        aria-hidden="true"
      />

      {/* Band 1: Structured Technical Header Strip */}
      <div className="lg-node-head">
        <span
          className="lg-node-kind-icon"
          style={{ color: meta.color }}
          title={meta.label}
        >
          <NodeKindIcon kind={node.kind} />
        </span>
        <span className="lg-node-kind-code" style={{ color: meta.color }}>
          {isCollapsedPhase
            ? `STAGE · ${node.collapsedNodeCount ?? 0}`
            : meta.shortBadge}
        </span>
        <span className="lg-node-lang-tag">
          {formatLangCode(node.language)}
        </span>
        {blastHop && blastHop > 0 && lineageRole === 'downstream' && (
          <span
            className={`lg-node-hop-tag${blastHop === 1 ? ' is-h1' : ''}`}
            title={`修改选中节点后第 ${blastHop} 跳受影响`}
          >
            H{blastHop}
          </span>
        )}
        <span
          className="lg-node-line-pill"
          title="点击精准定位并框选代码对应行区间"
        >
          {linePill}
        </span>
      </div>

      {/* Band 2: Core Title, Technical Summary & Compact I/O Ribbon */}
      <div className="lg-node-body">
        <div className="lg-node-title" title={node.title}>
          {node.title}
        </div>
        <div className="lg-node-summary" title={node.summary}>
          {node.summary}
        </div>
        {hasIo && !expanded && (
          <div className="lg-node-io-ribbon">
            {hasInputs && (
              <span
                className="lg-io-chip"
                title={`输入: ${node.inputs!.join(', ')}`}
              >
                <span className="lg-io-chip-key">IN</span>
                <span className="lg-io-chip-val">
                  {node.inputs!.slice(0, 2).join(', ')}
                </span>
              </span>
            )}
            {hasOutputs && (
              <span
                className="lg-io-chip is-out"
                title={`输出: ${node.outputs!.join(', ')}`}
              >
                <span className="lg-io-chip-key">OUT</span>
                <span className="lg-io-chip-val">
                  {node.outputs!.slice(0, 2).join(', ')}
                </span>
              </span>
            )}
            {hasMutates && (
              <span
                className="lg-io-chip is-mut"
                title={`原地修改: ${node.mutates!.join(', ')}`}
              >
                <span className="lg-io-chip-key">MUT</span>
                <span className="lg-io-chip-val">
                  {node.mutates!.slice(0, 2).join(', ')}
                </span>
              </span>
            )}
          </div>
        )}
      </div>

      {/* Expanded Data Contract Inspector */}
      {expanded && hasDetails && (
        <div className="lg-node-contract">
          {hasInputs && (
            <div className="lg-node-io-row">
              <span className="lg-io-key">IN</span>
              <span className="lg-io-val">{node.inputs!.join(', ')}</span>
            </div>
          )}
          {hasOutputs && (
            <div className="lg-node-io-row">
              <span className="lg-io-key">OUT</span>
              <span className="lg-io-val">{node.outputs!.join(', ')}</span>
            </div>
          )}
          {hasRisk && (
            <div className="lg-node-risk-note">! {node.metrics!.riskNote}</div>
          )}
        </div>
      )}

      {/* Band 3: Compact Single-Row Telemetry & Contract Toggle */}
      {(hasTelemetry || hasDetails) && (
        <div className="lg-node-footer">
          <div className="lg-node-telemetry">
            {isDrifted && (
              <span
                className="lg-telemetry-item is-drift"
                title="对应源码已被修改，建议同步更新图谱"
              >
                <span className="lg-telemetry-dot" aria-hidden="true" />
                {driftStatus === 'missing_cell' ? '原格已删' : '已变更'}
              </span>
            )}
            {!isDrifted && driftStatus === 'reanchored' && (
              <span
                className="lg-telemetry-item is-reanchored"
                title="行号已自动随源码偏移校准"
              >
                <span className="lg-telemetry-dot" aria-hidden="true" />
                已校准
              </span>
            )}
            {rt && rt.executed && !hasRuntimeError ? (
              <span
                className="lg-telemetry-item is-ok"
                title={`本节点实测耗时 ${formatMsCompact(rt.selfMs)}（占执行总耗时 ${rt.sharePct}%）`}
              >
                <span
                  className="lg-telemetry-dot"
                  style={{ backgroundColor: heatColor }}
                  aria-hidden="true"
                />
                {formatMsCompact(rt.selfMs)}
              </span>
            ) : (
              node.metrics?.executionStatus === 'success' &&
              node.metrics.durationMs !== undefined && (
                <span className="lg-telemetry-item is-ok">
                  <span className="lg-telemetry-dot" aria-hidden="true" />
                  {Math.round(node.metrics.durationMs)}ms
                </span>
              )
            )}
            {snapBadge && (
              <span
                className="lg-telemetry-item is-shape"
                title={
                  primarySnap
                    ? `${primarySnap.name}: ${primarySnap.typeName} ${primarySnap.shape ?? ''}`
                    : undefined
                }
              >
                {snapBadge}
              </span>
            )}
            {isUntakenInRuntime && (
              <span className="lg-telemetry-item is-untaken-tag">未执行</span>
            )}
            {node.columnLineage && node.columnLineage.length > 0 && (
              <span
                className="lg-telemetry-item is-cols"
                title={`已解析 ${node.columnLineage.length} 条 SQL 列级血缘映射`}
              >
                {node.columnLineage.length} 列血缘
              </span>
            )}
            {(hasRuntimeError || node.metrics?.executionStatus === 'error') && (
              <span className="lg-telemetry-item is-err">
                <span className="lg-telemetry-dot" aria-hidden="true" />
                {rt?.errorLine ? `L${rt.errorLine} 报错` : '执行异常'}
              </span>
            )}
          </div>
          {isCollapsedPhase &&
          node.collapsedGroupId &&
          onExpandCollapsedGroup ? (
            <button
              type="button"
              className="lg-node-expand-btn is-phase-expand"
              title="展开该复合阶段的全部子步骤"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                onExpandCollapsedGroup(node.collapsedGroupId!);
              }}
            >
              展开 {node.collapsedNodeCount ?? 0} 步 ▸
            </button>
          ) : (
            hasDetails && (
              <button
                type="button"
                className="lg-node-expand-btn"
                title={expanded ? '收起完整契约' : '展开完整入参/出参与注记'}
                onPointerDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  onToggleExpand(node.id);
                }}
              >
                {expanded ? '收起' : '契约'}
              </button>
            )
          )}
        </div>
      )}

      {/* P2 Bottom 2px Runtime Latency Heat Bar */}
      {rt && rt.executed && rt.hotRatio > 0.01 && (
        <div className="lg-node-heat-track" aria-hidden="true">
          <div
            className="lg-node-heat-fill"
            style={{
              width: `${Math.max(8, Math.round(rt.hotRatio * 100))}%`,
              backgroundColor: heatColor,
            }}
          />
        </div>
      )}
    </div>
  );
});
