import {
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react';

interface ScrubNumberProps {
  value: number;
  min: number;
  max: number;
  step?: number;
  precision?: number;
  prefix?: string;
  suffix?: string;
  onChange: (next: number) => void;
}

/**
 * Distill.pub / Bret Victor Tangle-inspired inline scrubbable number.
 * Drag horizontally to scrub continuously at 60fps (hold Shift for 0.25x fine control);
 * double-click to type an exact value.
 */
export function ScrubNumber({
  value,
  min,
  max,
  step = 0.05,
  precision = 2,
  prefix = '',
  suffix = '',
  onChange,
}: ScrubNumberProps) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const dragRef = useRef<{ startX: number; startVal: number } | null>(null);

  const clampAndSnap = (raw: number) => {
    const clamped = Math.max(min, Math.min(max, raw));
    const snapped = Math.round(clamped / step) * step;
    return Number(snapped.toFixed(Math.max(precision, 4)));
  };

  const handlePointerDown = (e: ReactPointerEvent<HTMLSpanElement>) => {
    if (e.button !== 0 || editing) return;
    e.preventDefault();
    dragRef.current = { startX: e.clientX, startVal: value };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: ReactPointerEvent<HTMLSpanElement>) => {
    if (!dragRef.current) return;
    const dx = e.clientX - dragRef.current.startX;
    const scale = e.shiftKey ? 0.25 : 1;
    const deltaSteps = Math.round((dx / 6) * scale);
    const next = clampAndSnap(dragRef.current.startVal + deltaSteps * step);
    if (next !== value) onChange(next);
  };

  const handlePointerUp = (e: ReactPointerEvent<HTMLSpanElement>) => {
    if (!dragRef.current) return;
    dragRef.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  };

  if (editing) {
    return (
      <input
        type="number"
        className="math-scrub-input"
        step={step}
        value={draft}
        autoFocus
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => {
          const parsed = Number(draft);
          if (Number.isFinite(parsed)) onChange(clampAndSnap(parsed));
          setEditing(false);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            const parsed = Number(draft);
            if (Number.isFinite(parsed)) onChange(clampAndSnap(parsed));
            setEditing(false);
          } else if (e.key === 'Escape') {
            setEditing(false);
          }
        }}
      />
    );
  }

  return (
    <span
      className="math-scrub-num"
      title="按住左右拖拽实时微调（Shift 精细调整）· 双击键入精确值"
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      onDoubleClick={() => {
        setDraft(String(Number(value.toFixed(precision))));
        setEditing(true);
      }}
    >
      {prefix}
      {value.toFixed(precision)}
      {suffix}
    </span>
  );
}
