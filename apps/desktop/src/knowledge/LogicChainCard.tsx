import {
  memo,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import type {
  LogicChainDirection,
  LogicChainNodeKind,
  LogicChainNodeTone,
} from './logic-chain-types';

const EMPTY_HEADINGS: readonly string[] = [];

interface DocPreviewBodyProps {
  kind: LogicChainNodeKind;
  docPreviewHtml: string | undefined;
  conceptHtml: string | undefined;
  takeaway: string | undefined;
  digestLead: string | undefined;
  digestHeadings: readonly string[];
  hasLoadedSource: boolean;
  onOpenWikilink: (target: string) => void;
}

/**
 * Isolated memoized document preview body so moving, selecting, hovering, or
 * resizing a card never re-diffs its inner Markdown/KaTeX DOM tree.
 */
const LogicChainDocPreviewBody = memo(function LogicChainDocPreviewBody({
  kind,
  docPreviewHtml,
  conceptHtml,
  takeaway,
  digestLead,
  digestHeadings,
  hasLoadedSource,
  onOpenWikilink,
}: DocPreviewBodyProps) {
  const handleClick = (e: ReactMouseEvent<HTMLDivElement>) => {
    const link = (e.target as HTMLElement | null)?.closest<HTMLElement>(
      'a.seamind-wikilink',
    );
    if (!link) return;
    e.preventDefault();
    e.stopPropagation();
    const target = link.getAttribute('data-wikilink');
    if (target) onOpenWikilink(target);
  };

  return (
    <div className="lc-doc-thumb-wrap">
      {kind === 'doc' && takeaway?.trim() && (
        <div className="lc-doc-thumb-callout">{takeaway}</div>
      )}
      <div className="lc-doc-thumb-scroll" onClick={handleClick}>
        {kind === 'doc' ? (
          docPreviewHtml ? (
            <div
              className="lc-doc-thumb-prose"
              dangerouslySetInnerHTML={{ __html: docPreviewHtml }}
            />
          ) : digestLead || digestHeadings.length > 0 ? (
            <div className="lc-doc-thumb-fallback">
              {digestLead && <p>{digestLead}</p>}
              {digestHeadings.map((h, i) => (
                <div key={i} className="lc-doc-thumb-heading-line">
                  {h}
                </div>
              ))}
            </div>
          ) : (
            <p className="lc-node-placeholder">
              {hasLoadedSource
                ? '（空白笔记，双击打开编辑）'
                : '正在加载文档缩略视图…'}
            </p>
          )
        ) : conceptHtml ? (
          <div
            className="lc-doc-thumb-prose"
            dangerouslySetInnerHTML={{ __html: conceptHtml }}
          />
        ) : takeaway?.trim() ? (
          <p className="lc-node-takeaway">{takeaway}</p>
        ) : (
          <p className="lc-node-placeholder">
            选中卡片在下方填写推导结论（支持 Markdown 与 KaTeX 公式）
          </p>
        )}
      </div>
      <div className="lc-doc-thumb-fade" aria-hidden="true" />
    </div>
  );
});

export interface LogicChainCardProps {
  id: string;
  kind: LogicChainNodeKind;
  docPath?: string;
  liveDocPath?: string;
  tone: LogicChainNodeTone;
  stageTag?: string;
  displayTitle: string;
  folderLabel: string;
  takeaway?: string;
  x: number;
  y: number;
  width: number;
  height: number;
  direction: LogicChainDirection;
  isSelected: boolean;
  isUpstream: boolean;
  isDownstream: boolean;
  isDimmed: boolean;
  isWireTarget: boolean;
  isResizingThis: boolean;
  isSplitPane: boolean;
  isOffscreen: boolean;
  canSplitOpen: boolean;
  docPreviewHtml?: string;
  conceptHtml?: string;
  digestLead?: string;
  digestHeadings?: readonly string[];
  hasLoadedSource: boolean;
  onPointerDownCard: (
    e: ReactPointerEvent<HTMLElement>,
    nodeId: string,
  ) => void;
  onHoverEnter: (nodeId: string) => void;
  onHoverLeave: (nodeId: string) => void;
  onOpenDocument: (docPath: string) => void;
  onSplitOpenDocument?: (docPath: string) => void;
  onStartConnect: (
    e: ReactPointerEvent<HTMLButtonElement>,
    nodeId: string,
  ) => void;
  onStartResize: (
    e: ReactPointerEvent<HTMLDivElement>,
    nodeId: string,
    axes: 'e' | 's' | 'se',
  ) => void;
  onResetSize: (nodeId: string) => void;
}

export const LogicChainCard = memo(function LogicChainCard({
  id,
  kind,
  docPath,
  liveDocPath,
  tone,
  stageTag,
  displayTitle,
  folderLabel,
  takeaway,
  x,
  y,
  width,
  height,
  direction,
  isSelected,
  isUpstream,
  isDownstream,
  isDimmed,
  isWireTarget,
  isResizingThis,
  isSplitPane,
  isOffscreen,
  canSplitOpen,
  docPreviewHtml,
  conceptHtml,
  digestLead,
  digestHeadings = EMPTY_HEADINGS,
  hasLoadedSource,
  onPointerDownCard,
  onHoverEnter,
  onHoverLeave,
  onOpenDocument,
  onSplitOpenDocument,
  onStartConnect,
  onStartResize,
  onResetSize,
}: LogicChainCardProps) {
  const openTarget = liveDocPath ?? docPath;

  return (
    <article
      className={`lc-node-card tone-${tone} is-preview${kind === 'concept' ? ' is-concept' : ''}${isSelected ? ' is-selected' : ''}${isUpstream ? ' is-upstream' : ''}${isDownstream ? ' is-downstream' : ''}${isDimmed ? ' is-dimmed' : ''}${isWireTarget ? ' is-wire-target' : ''}${isResizingThis ? ' is-resizing-card' : ''}`}
      style={{
        transform: `translate3d(${x}px, ${y}px, 0)`,
        width,
        height,
      }}
      onPointerDown={(e) => onPointerDownCard(e, id)}
      onMouseEnter={() => onHoverEnter(id)}
      onMouseLeave={() => onHoverLeave(id)}
      onDoubleClick={(e) => {
        e.stopPropagation();
        if (kind === 'doc' && openTarget) {
          onOpenDocument(openTarget);
        }
      }}
    >
      <div className="lc-node-head">
        <div className="lc-node-title-wrap">
          {stageTag?.trim() && (
            <span className="lc-node-stage">{stageTag}</span>
          )}
          <span className="lc-node-kind-badge">
            {kind === 'doc' ? 'DOC' : 'NOTE'}
          </span>
          <h4 className="lc-node-title" title={displayTitle}>
            {displayTitle}
          </h4>
        </div>

        {kind === 'doc' && openTarget && (
          <div
            className="lc-node-quick-actions"
            onPointerDown={(e) => e.stopPropagation()}
          >
            {canSplitOpen && !isSplitPane && onSplitOpenDocument && (
              <button
                type="button"
                className="lc-node-icon-btn"
                title="左右分屏：左侧看导图，右侧读此笔记"
                onClick={() => onSplitOpenDocument(openTarget)}
              >
                分屏
              </button>
            )}
            <button
              type="button"
              className="lc-node-icon-btn"
              title={
                isSplitPane
                  ? '在相邻窗格打开此笔记'
                  : '打开此笔记（或双击卡片）'
              }
              onClick={() => onOpenDocument(openTarget)}
            >
              打开
            </button>
          </div>
        )}
      </div>

      {/* Document Thumbnail Preview — culled cleanly when far offscreen in large chains */}
      {isOffscreen ? (
        <div className="lc-doc-thumb-wrap lc-doc-thumb-culled" />
      ) : (
        <LogicChainDocPreviewBody
          kind={kind}
          docPreviewHtml={docPreviewHtml}
          conceptHtml={conceptHtml}
          takeaway={takeaway}
          digestLead={digestLead}
          digestHeadings={digestHeadings}
          hasLoadedSource={hasLoadedSource}
          onOpenWikilink={onOpenDocument}
        />
      )}

      <div className="lc-node-foot">
        <span className="lc-node-folder">{folderLabel}</span>
        {isResizingThis && (
          <span className="lc-node-dim-badge">
            {width} × {height}
          </span>
        )}
        {!isResizingThis && (isUpstream || isDownstream) && (
          <span
            className={`lc-node-lineage-tag${isUpstream ? ' is-up' : ' is-down'}`}
          >
            {isUpstream ? '前置' : '推导'}
          </span>
        )}
      </div>

      {/* Connection Ports */}
      <span
        className={`lc-port lc-port-in is-${direction.toLowerCase()}`}
        aria-hidden="true"
      />
      <button
        type="button"
        className={`lc-port lc-port-out is-${direction.toLowerCase()}`}
        title="从此拖出传导连线到下一个笔记节点"
        aria-label={`从 ${displayTitle} 拖出传导连线`}
        onPointerDown={(e) => onStartConnect(e, id)}
      />

      {/* Free-Resize Handles */}
      <div
        className="lc-resize-handle is-e"
        title="向右拖动调节卡片宽度"
        onPointerDown={(e) => onStartResize(e, id, 'e')}
      />
      <div
        className="lc-resize-handle is-s"
        title="向下拖动调节卡片高度"
        onPointerDown={(e) => onStartResize(e, id, 's')}
      />
      <div
        className="lc-resize-handle is-se"
        title="拖动自由调节卡片宽高（双击还原默认尺寸）"
        onPointerDown={(e) => onStartResize(e, id, 'se')}
        onDoubleClick={(e) => {
          e.stopPropagation();
          onResetSize(id);
        }}
      />
    </article>
  );
});
