import { useEffect, useRef, useState, type PointerEvent } from 'react';
import {
  defaultNodeSpacing,
  nodeSpacingLimits,
  normalizeNodeSpacingValue,
  type NodeSpacing,
} from '../app/app-storage';

const { horizontal, vertical } = nodeSpacingLimits;
const spanX = horizontal.max - horizontal.min;
const spanY = vertical.max - vertical.min;

interface SpacingPadProps {
  value: NodeSpacing;
  onPreview: (next: NodeSpacing) => void;
  onCommit: (next: NodeSpacing) => void;
}

export function SpacingPad({ value, onPreview, onCommit }: SpacingPadProps) {
  const [draft, setDraft] = useState<NodeSpacing | null>(null);
  const pointer = useRef<number | null>(null);
  const latest = useRef({ value, onPreview });
  latest.current = { value, onPreview };
  useEffect(
    () => () => {
      if (pointer.current !== null)
        latest.current.onPreview(latest.current.value);
    },
    [],
  );
  const spacing = draft ?? value;

  function position(event: PointerEvent<HTMLButtonElement>) {
    const box = event.currentTarget.getBoundingClientRect();
    return {
      horizontal: normalizeNodeSpacingValue(
        horizontal.min + (spanX * (event.clientX - box.left)) / box.width,
        'horizontal',
      ),
      vertical: normalizeNodeSpacingValue(
        vertical.min + (spanY * (event.clientY - box.top)) / box.height,
        'vertical',
      ),
    };
  }
  function move(event: PointerEvent<HTMLButtonElement>) {
    const next = position(event);
    setDraft(next);
    onPreview(next);
  }
  function cancel() {
    if (pointer.current === null) return;
    pointer.current = null;
    setDraft(null);
    onPreview(value);
  }
  function commit(next: NodeSpacing) {
    onPreview(next);
    onCommit(next);
  }
  return (
    <section className="map-spacing" aria-label="节点间距">
      <div className="map-spacing-header">
        <strong>节点间距</strong>
        <output>
          横 {spacing.horizontal} · 纵 {spacing.vertical}
        </output>
      </div>
      <button
        type="button"
        className="map-spacing-pad"
        aria-label={`调整间距，横向 ${spacing.horizontal}，纵向 ${spacing.vertical}，可使用方向键`}
        title="向右增加横向间距，向下增加纵向间距，方向键微调"
        onPointerDown={(event) => {
          if (pointer.current !== null || event.button !== 0) return;
          pointer.current = event.pointerId;
          event.currentTarget.setPointerCapture(event.pointerId);
          move(event);
        }}
        onPointerMove={(event) => {
          if (pointer.current === event.pointerId) move(event);
        }}
        onPointerUp={(event) => {
          if (pointer.current !== event.pointerId) return;
          pointer.current = null;
          setDraft(null);
          commit(position(event));
        }}
        onPointerCancel={cancel}
        onLostPointerCapture={cancel}
        onKeyDown={(event) => {
          const delta = {
            ArrowLeft: [-horizontal.step, 0],
            ArrowRight: [horizontal.step, 0],
            ArrowUp: [0, -vertical.step],
            ArrowDown: [0, vertical.step],
          }[event.key];
          if (!delta) return;
          event.preventDefault();
          commit({
            horizontal: normalizeNodeSpacingValue(
              value.horizontal + delta[0],
              'horizontal',
            ),
            vertical: normalizeNodeSpacingValue(
              value.vertical + delta[1],
              'vertical',
            ),
          });
        }}
      >
        <span
          className="map-spacing-guide"
          aria-hidden="true"
          style={{
            width: ((spacing.horizontal - horizontal.min) / spanX) * 100 + '%',
            height: ((spacing.vertical - vertical.min) / spanY) * 100 + '%',
          }}
        >
          <span className="map-spacing-cursor" />
        </span>
      </button>
      <div className="map-spacing-footer">
        <span>→ 横向 · ↓ 纵向</span>
        <button type="button" onClick={() => commit(defaultNodeSpacing)}>
          恢复默认
        </button>
      </div>
    </section>
  );
}
