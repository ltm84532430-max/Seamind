import { useLayoutEffect, useRef, useState, type PointerEvent } from 'react';
import { shapeOutline, WHITEBOARD_SHAPES } from './whiteboard-primitives';
import type { WhiteboardNode, WhiteboardSide } from './whiteboard-types';

interface Props {
  node: WhiteboardNode;
  selected: boolean;
  editingRequested: boolean;
  onBeginEdit: () => void;
  onFinishEdit: () => void;
  onChange: (id: string, patch: Partial<WhiteboardNode>) => void;
  onDrag: (event: PointerEvent, node: WhiteboardNode) => void;
  onResize: (
    event: PointerEvent,
    node: WhiteboardNode,
    mode: 'proportional' | 'width',
  ) => void;
  onConnect: (event: PointerEvent, id: string, side: WhiteboardSide) => void;
}

const SIDES = ['top', 'right', 'bottom', 'left'] as const;

export function WhiteboardPrimitive({
  node,
  selected,
  editingRequested,
  onBeginEdit,
  onFinishEdit,
  onChange,
  onDrag,
  onResize,
  onConnect,
}: Props) {
  const [editing, setEditing] = useState(false);
  const input = useRef<HTMLTextAreaElement>(null);
  const editable =
    node.type !== 'image' && node.shape !== 'line' && !node.locked;
  useLayoutEffect(() => {
    if (editingRequested && editable) setEditing(true);
  }, [editable, editingRequested]);
  useLayoutEffect(() => {
    if (editing) {
      input.current?.focus();
      onBeginEdit();
    }
  }, [editing, onBeginEdit]);

  const shape = node.shape ?? 'rectangle';
  const name =
    node.type === 'shape'
      ? WHITEBOARD_SHAPES[shape]
      : node.type === 'image'
        ? '图片'
        : '文本';
  return (
    <div
      className={`wb-node wb-primitive type-${node.type} tone-${node.tone}${selected ? ' is-selected' : ''}`}
      data-node-id={node.id}
      aria-label={node.title ? `${name} · ${node.title}` : name}
      style={{
        left: node.x,
        top: node.y,
        width: node.width,
        height: node.height,
        zIndex: 10 + node.zIndex,
      }}
      onPointerDown={(event) => onDrag(event, node)}
      onDoubleClick={(event) => {
        event.stopPropagation();
        if (editable) setEditing(true);
      }}
    >
      {node.type === 'shape' && (
        <svg
          viewBox={`0 0 ${node.width} ${node.height}`}
          aria-hidden="true"
          className="wb-primitive-outline"
        >
          <path
            d={shapeOutline(shape, node.width, node.height, node.reverseLine)}
            fill={shape === 'line' ? 'none' : 'var(--wb-primitive-fill)'}
            stroke="currentColor"
            strokeWidth="1.5"
          />
        </svg>
      )}
      {node.type === 'image' && node.imageData && (
        <img src={node.imageData} alt={node.title} draggable={false} />
      )}
      {editing && editable ? (
        <textarea
          ref={input}
          aria-label="编辑白板文本"
          value={node.title}
          onPointerDown={(event) => event.stopPropagation()}
          onChange={(event) => onChange(node.id, { title: event.target.value })}
          onBlur={() => setEditing(false)}
          onKeyDown={(event) => {
            event.stopPropagation();
            if (
              (event.key === 'Escape' ||
                (event.key === 'Enter' && !event.shiftKey)) &&
              !event.nativeEvent.isComposing
            ) {
              event.preventDefault();
              setEditing(false);
              onFinishEdit();
            }
          }}
        />
      ) : (
        node.title &&
        node.type !== 'image' && (
          <span className="wb-primitive-label">{node.title}</span>
        )
      )}
      {selected &&
        SIDES.map((side) => (
          <button
            type="button"
            className={`wb-anchor-dot wb-anchor-${side}`}
            title="拖拽连线"
            key={side}
            onPointerDown={(event) => {
              event.stopPropagation();
              onConnect(event, node.id, side);
            }}
          />
        ))}
      {selected && !node.locked && (
        <div
          className="wb-resize-handle"
          title="拖拽等比缩放"
          onPointerDown={(event) => onResize(event, node, 'proportional')}
        />
      )}
    </div>
  );
}
