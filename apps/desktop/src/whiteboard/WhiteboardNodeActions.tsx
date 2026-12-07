import { useLayoutEffect, useRef, useState } from 'react';

interface NodeActionsProps {
  box: { left: number; top: number; width: number; height: number };
  viewport: { width: number; height: number };
  hasChildCanvas: boolean;
  onChild: () => void;
  onSibling: () => void;
  onMemo: () => void;
  onDrill?: () => void;
}

export function WhiteboardNodeActions({
  box,
  viewport,
  hasChildCanvas,
  onChild,
  onSibling,
  onMemo,
  onDrill,
}: NodeActionsProps) {
  const toolbar = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 218, height: 30 });
  useLayoutEffect(() => {
    const element = toolbar.current;
    if (!element) return;
    const measure = () => {
      const { width, height } = element.getBoundingClientRect();
      setSize({ width, height });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const top =
    box.top >= size.height + 10
      ? box.top - size.height - 7
      : box.top + box.height + 7;
  return (
    <div
      ref={toolbar}
      className="wb-node-action-bar"
      role="group"
      aria-label="节点快捷操作"
      style={{
        left: Math.max(
          6,
          Math.min(
            box.left + (box.width - size.width) / 2,
            viewport.width - size.width - 6,
          ),
        ),
        top: Math.max(6, Math.min(top, viewport.height - size.height - 6)),
      }}
      onPointerDown={(event) => event.stopPropagation()}
      onKeyDown={(event) => event.stopPropagation()}
    >
      <button type="button" title="添加子主题（Tab）" onClick={onChild}>
        子主题
      </button>
      <button type="button" title="添加同级（Enter）" onClick={onSibling}>
        同级
      </button>
      <button type="button" title="添加备注（M）" onClick={onMemo}>
        备注
      </button>
      {onDrill && (
        <button
          type="button"
          className="wb-node-drill-action"
          onClick={onDrill}
        >
          {hasChildCanvas ? '进入子画布' : '下钻'}
        </button>
      )}
    </div>
  );
}
