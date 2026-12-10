import {
  WHITEBOARD_FIELD_TEMPLATES,
  WHITEBOARD_PEN_COLORS,
  WHITEBOARD_TONE_OPTIONS,
  type WhiteboardEdge,
  type WhiteboardNode,
  type WhiteboardTool,
} from './whiteboard-types';
import type { WhiteboardArrangeAction } from './whiteboard-editing';
import { isWhiteboardShape, WHITEBOARD_SHAPES } from './whiteboard-primitives';

export type WhiteboardInspectorAction =
  | 'edit'
  | 'child'
  | 'sibling'
  | 'attach-memo'
  | 'memo-title'
  | 'add-field'
  | 'convert'
  | 'convert-to-memo'
  | 'locate'
  | 'add-bend'
  | 'delete';

interface Props {
  node: WhiteboardNode | null;
  edge: WhiteboardEdge | null;
  selectedCount: number;
  selectedEdgeCount: number;
  batchCommonTone: WhiteboardNode['tone'] | null;
  batchAllDashed: boolean;
  batchAnyArrow: boolean;
  tool: WhiteboardTool;
  penColor: string;
  penWidth: number;
  onPenColor: (color: string) => void;
  onPenWidth: (width: number) => void;
  onUpdateNode: (patch: Partial<WhiteboardNode>) => void;
  onUpdateEdge: (
    patch: Partial<WhiteboardEdge>,
    recordHistory?: boolean,
  ) => void;
  onBatchTone: (tone: WhiteboardNode['tone']) => void;
  onBatchUpdateEdges: (patch: Partial<WhiteboardEdge>) => void;
  onBeginEdit: () => void;
  onAction: (action: WhiteboardInspectorAction) => void;
  onApplyTemplate: (id: string) => void;
  onArrange: (action: WhiteboardArrangeAction) => void;
  onFitSelection: () => void;
  onFrameSelection: () => void;
  selectionLocked: boolean;
}

const NODE_LABEL = {
  note: '主题',
  field: '字段卡片',
  memo: '备注卡片',
  ref: '资料引用',
  group: '分组',
  shape: '图形',
  text: '文本',
  image: '图片',
  web: '嵌入网页',
};

/** Workbench chrome: never portaled into or transformed with the drawing surface. */
export function WhiteboardInspector({
  node,
  edge,
  selectedCount,
  selectedEdgeCount,
  batchCommonTone,
  batchAllDashed,
  batchAnyArrow,
  tool,
  penColor,
  penWidth,
  onPenColor,
  onPenWidth,
  onUpdateNode,
  onUpdateEdge,
  onBatchTone,
  onBatchUpdateEdges,
  onAction,
  onApplyTemplate,
  onBeginEdit,
  onArrange,
  onFitSelection,
  onFrameSelection,
  selectionLocked,
}: Props) {
  const isPen = tool === 'pen' || tool === 'highlighter';
  const isGraphic = node && ['shape', 'text', 'image'].includes(node.type);
  const graphicTool = isWhiteboardShape(tool)
    ? WHITEBOARD_SHAPES[tool]
    : tool === 'text'
      ? '独立文本'
      : '';
  const scale = Math.round((node?.scale ?? 1) * 100);
  const scales = [...new Set([75, 100, 125, 150, 200, scale])].sort(
    (a, b) => a - b,
  );
  return (
    <div className="wb-inspector" role="toolbar" aria-label="白板上下文工具">
      {!isPen && selectedCount > 0 && (
        <div
          className="wb-inspector-section"
          role="group"
          aria-label="整理所选对象"
        >
          <select
            aria-label="整理所选对象"
            value=""
            onChange={(event) =>
              onArrange(event.target.value as WhiteboardArrangeAction)
            }
          >
            <option value="" disabled>
              排列…
            </option>
            <option value="front">置顶</option>
            <option value="back">置底</option>
            {selectedCount >= 2 && (
              <optgroup label="对齐">
                <option value="left">左对齐</option>
                <option value="center-x">水平居中</option>
                <option value="right">右对齐</option>
                <option value="top">顶端对齐</option>
                <option value="center-y">垂直居中</option>
                <option value="bottom">底端对齐</option>
              </optgroup>
            )}
            {selectedCount >= 3 && (
              <optgroup label="等距分布">
                <option value="distribute-x">横向等距</option>
                <option value="distribute-y">纵向等距</option>
              </optgroup>
            )}
          </select>
          <button type="button" onClick={() => onArrange('lock')}>
            {selectionLocked ? '解锁' : '锁定'}
          </button>
          <button type="button" onClick={onFitSelection}>
            缩放至选区
          </button>
          {selectedCount > 1 && (
            <button type="button" onClick={onFrameSelection}>
              创建画框
            </button>
          )}
        </div>
      )}
      {isPen ? (
        <>
          <span className="wb-inspector-kind">
            {tool === 'pen' ? '画笔' : '荧光笔'}
          </span>
          <div
            className="wb-inspector-section"
            role="group"
            aria-label="画笔颜色"
          >
            {WHITEBOARD_PEN_COLORS.map((color) => (
              <button
                key={color.id}
                type="button"
                className="wb-inspector-swatch"
                aria-label={color.label}
                aria-pressed={penColor === color.value}
                title={color.label}
                style={{ '--swatch': color.value } as React.CSSProperties}
                onClick={() => onPenColor(color.value)}
              />
            ))}
          </div>
          <label className="wb-inspector-section">
            粗细{' '}
            <select
              aria-label="画笔粗细"
              value={penWidth}
              onChange={(e) => onPenWidth(Number(e.target.value))}
            >
              {[2, 3.5, 6].map((width) => (
                <option key={width} value={width}>
                  {width} px
                </option>
              ))}
            </select>
          </label>
        </>
      ) : node ? (
        <>
          <span className="wb-inspector-kind">{NODE_LABEL[node.type]}</span>
          <div className="wb-inspector-section">
            <button
              type="button"
              onClick={() => onAction('edit')}
              title="编辑 · F2"
              disabled={
                node.locked || node.type === 'image' || node.shape === 'line'
              }
            >
              编辑
            </button>
            {node.type === 'memo' ? (
              <button
                type="button"
                onClick={() => onAction('memo-title')}
                title="添加或编辑备注标题"
              >
                {node.title.trim() ? '标题' : '+ 标题'}
              </button>
            ) : (
              node.type !== 'group' &&
              !isGraphic && (
                <>
                  <button
                    type="button"
                    onClick={() => onAction('child')}
                    title="添加子主题 · Tab"
                  >
                    + 子主题
                  </button>
                  <button
                    type="button"
                    onClick={() => onAction('sibling')}
                    title="添加同级主题 · Enter"
                  >
                    + 同级
                  </button>
                  <button
                    type="button"
                    onClick={() => onAction('attach-memo')}
                    title="关联备注卡片 · Shift+M"
                  >
                    + 备注
                  </button>
                </>
              )
            )}
            <button type="button" onClick={() => onAction('locate')}>
              定位
            </button>
          </div>
          {node.type !== 'group' && (
            <>
              {node.type !== 'field' && node.type !== 'memo' && (
                <label className="wb-inspector-section">
                  外观{' '}
                  <select
                    aria-label="节点外观"
                    value={node.visual ?? 'branch'}
                    onChange={(e) =>
                      onUpdateNode({
                        visual: e.target.value as WhiteboardNode['visual'],
                      })
                    }
                  >
                    <option value="branch">分支</option>
                    <option value="box">边框</option>
                    <option value="root">中心主题</option>
                  </select>
                </label>
              )}
              <div
                className="wb-inspector-section"
                role="group"
                aria-label="分支颜色"
              >
                {WHITEBOARD_TONE_OPTIONS.map((tone) => (
                  <button
                    key={tone.id}
                    type="button"
                    className="wb-inspector-swatch"
                    title={tone.label}
                    aria-label={tone.label}
                    aria-pressed={node.tone === tone.id}
                    style={{ '--swatch': tone.swatch } as React.CSSProperties}
                    onClick={() => onUpdateNode({ tone: tone.id })}
                  />
                ))}
              </div>
              <label className="wb-inspector-section">
                文字{' '}
                <select
                  aria-label="节点文字比例"
                  value={scale}
                  onChange={(e) => {
                    const next = Number(e.target.value) / 100;
                    const ratio = next / (node.scale ?? 1);
                    onUpdateNode({
                      scale: next,
                      width: Math.round(node.width * ratio),
                      height: Math.round(node.height * ratio),
                    });
                  }}
                >
                  {scales.map((value) => (
                    <option key={value} value={value}>
                      {value}%
                    </option>
                  ))}
                </select>
              </label>
              <button
                type="button"
                title="适应文字大小"
                aria-pressed={node.autoSize !== false}
                onClick={() => onUpdateNode({ autoSize: true })}
              >
                适应文字
              </button>
            </>
          )}
          {node.type === 'field' && (
            <div className="wb-inspector-section">
              <button
                type="button"
                title="添加字段"
                onClick={() => onAction('add-field')}
              >
                + 字段
              </button>
              <select
                aria-label="套用字段模板"
                value=""
                onChange={(e) => onApplyTemplate(e.target.value)}
              >
                <option value="">补充模板…</option>
                {WHITEBOARD_FIELD_TEMPLATES.map((tpl) => (
                  <option key={tpl.id} value={tpl.id}>
                    {tpl.label}
                  </option>
                ))}
              </select>
              <button
                type="button"
                title="转为普通主题（保留字段文字）"
                onClick={() => onAction('convert')}
              >
                转为主题
              </button>
            </div>
          )}
          {node.type === 'note' && (
            <button
              type="button"
              title="转为备注卡片（支持自由多行与双链批注）"
              onClick={() => onAction('convert-to-memo')}
            >
              转为备注
            </button>
          )}
          {node.type === 'memo' && (
            <button
              type="button"
              title="转为普通主题（保留标题与备注内容）"
              onClick={() => onAction('convert')}
            >
              转为主题
            </button>
          )}
          <button
            type="button"
            className="is-danger"
            title="删除所选 · Delete"
            onClick={() => onAction('delete')}
          >
            删除
          </button>
        </>
      ) : edge ? (
        <>
          <span className="wb-inspector-kind">
            {edge.mindmap ? '分支连线' : '关联连线'}
          </span>
          <input
            className="wb-inspector-edge-label"
            aria-label="连线标签"
            placeholder="关系标签…"
            value={edge.label}
            onFocus={onBeginEdit}
            onChange={(e) => onUpdateEdge({ label: e.target.value }, false)}
          />
          <label className="wb-inspector-section">
            线型{' '}
            <select
              aria-label="连线样式"
              value={edge.style}
              onChange={(e) =>
                onUpdateEdge({
                  style: e.target.value as WhiteboardEdge['style'],
                })
              }
            >
              <option value="curved">曲线</option>
              <option value="orthogonal">折线</option>
              <option value="straight">直线</option>
            </select>
          </label>
          <button
            type="button"
            aria-pressed={Boolean(edge.arrow)}
            onClick={() => onUpdateEdge({ arrow: !edge.arrow })}
          >
            箭头
          </button>
          <button
            type="button"
            aria-pressed={Boolean(edge.dashed)}
            onClick={() => onUpdateEdge({ dashed: !edge.dashed })}
          >
            虚线
          </button>
          <button type="button" onClick={() => onAction('add-bend')}>
            添加折点
          </button>
          {!!edge.bends?.length && (
            <button
              type="button"
              onClick={() => onUpdateEdge({ bends: undefined })}
            >
              清除折点
            </button>
          )}
          <div
            className="wb-inspector-section"
            role="group"
            aria-label="连线颜色"
          >
            {WHITEBOARD_TONE_OPTIONS.map((tone) => (
              <button
                key={tone.id}
                type="button"
                className="wb-inspector-swatch"
                aria-label={tone.label}
                title={tone.label}
                aria-pressed={edge.tone === tone.id}
                style={{ '--swatch': tone.swatch } as React.CSSProperties}
                onClick={() => onUpdateEdge({ tone: tone.id })}
              />
            ))}
          </div>
          <button
            type="button"
            className="is-danger"
            onClick={() => onAction('delete')}
          >
            删除
          </button>
        </>
      ) : selectedCount > 1 ? (
        <>
          <span className="wb-inspector-kind">
            已选 {selectedCount} 项
            {selectedEdgeCount > 0 ? ` · ${selectedEdgeCount} 连线` : ''}
          </span>
          <div
            className="wb-inspector-section"
            role="group"
            aria-label="批量修改节点与连线颜色"
          >
            {WHITEBOARD_TONE_OPTIONS.map((tone) => (
              <button
                key={tone.id}
                type="button"
                className="wb-inspector-swatch"
                aria-label={`批量设为${tone.label}`}
                title={`批量设为${tone.label}`}
                aria-pressed={batchCommonTone === tone.id}
                style={{ '--swatch': tone.swatch } as React.CSSProperties}
                onClick={() => onBatchTone(tone.id)}
              />
            ))}
          </div>
          {selectedEdgeCount > 0 && (
            <div
              className="wb-inspector-section"
              role="group"
              aria-label="批量修改连线虚实与箭头"
            >
              <button
                type="button"
                aria-pressed={batchAllDashed}
                title="将选区内关联连线批量设为虚线"
                onClick={() => onBatchUpdateEdges({ dashed: true })}
              >
                虚线
              </button>
              <button
                type="button"
                aria-pressed={!batchAllDashed}
                title="将选区内关联连线批量设为实线"
                onClick={() => onBatchUpdateEdges({ dashed: false })}
              >
                实线
              </button>
              <button
                type="button"
                aria-pressed={batchAnyArrow}
                title="批量切换选区内连线箭头"
                onClick={() => onBatchUpdateEdges({ arrow: !batchAnyArrow })}
              >
                箭头
              </button>
            </div>
          )}
          <button
            type="button"
            className="is-danger"
            onClick={() => onAction('delete')}
          >
            删除所选
          </button>
        </>
      ) : (
        <>
          <span className="wb-inspector-kind">
            {graphicTool ||
              (tool === 'lasso'
                ? '套索框选'
                : tool === 'pan'
                  ? '平移'
                  : tool === 'memo'
                    ? '备注卡片'
                    : tool === 'edge'
                      ? '连线'
                      : tool === 'eraser'
                        ? '橡皮'
                        : '就绪')}
          </span>
          <span className="wb-inspector-hint">
            {graphicTool
              ? '拖动指定尺寸，单击使用默认尺寸。'
              : tool === 'lasso'
                ? '自由拖动圈选多个节点，批量修改颜色或连线虚实状态（按住 Shift 加选）'
                : tool === 'memo'
                  ? '点击画布直接新建备注卡片，或拖拽指定卡片初始宽度'
                  : '单击选择 · 套索 L 圈选 · 双击编辑 · Tab 子主题 · Enter 同级 · 空格平移'}
          </span>
        </>
      )}
    </div>
  );
}
