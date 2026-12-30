import {
  createContext,
  useContext,
  useId,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';

const ToolSlot = createContext<HTMLDivElement | null>(null);

// Engines own their controls and camera refs. Only their DOM is docked above
// the measured drawing area, so changes in tool height never obscure a plot.
export function InstrumentStage({
  label,
  fullscreen,
  onToggle,
  onAnalyze,
  children,
}: {
  label: string;
  fullscreen: boolean;
  onToggle: () => void;
  onAnalyze?: () => void;
  children: ReactNode;
}) {
  const [slot, setSlot] = useState<HTMLDivElement | null>(null);
  return (
    <ToolSlot.Provider value={slot}>
      <div className="math-instrument-bar" role="group" aria-label="画布工具">
        <div className="math-instrument-slot" ref={setSlot} />
        <strong className="math-instrument-label">{label}</strong>
        <div className="math-instrument-actions">
          {onAnalyze && (
            <button
              type="button"
              className="math-analysis-key"
              onClick={onAnalyze}
              title="曲面分析 · 偏导、截线、积分与偏微分"
            >
              <span aria-hidden="true">∂</span> 曲面分析
            </button>
          )}
          <button
            type="button"
            className="math-stage-fullscreen-btn"
            aria-pressed={fullscreen}
            aria-label={fullscreen ? '还原分栏' : '全屏画布'}
            title={fullscreen ? '还原分栏' : '全屏画布'}
            onClick={onToggle}
          >
            <svg
              viewBox="0 0 16 16"
              width="14"
              height="14"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
              aria-hidden="true"
            >
              <path
                d={
                  fullscreen
                    ? 'M1 5h4V1m6 0v4h4M1 11h4v4m6 0v-4h4'
                    : 'M2 6V2h4m4 0h4v4M2 10v4h4m4 0h4v-4'
                }
              />
            </svg>
            <span>{fullscreen ? '还原分栏' : '全屏画布'}</span>
          </button>
        </div>
      </div>
      <div className="math-stage-display">{children}</div>
    </ToolSlot.Provider>
  );
}

export function StageTools({ children }: { children: ReactNode }) {
  const slot = useContext(ToolSlot);
  return slot ? createPortal(children, slot) : null;
}

// Keep a single copy of each control, including sliders, across breakpoints.
export function ToolBank({
  label,
  kind,
  children,
}: {
  label: string;
  kind: 'camera' | 'space' | 'display' | 'tool';
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const toggle = useRef<HTMLButtonElement>(null);
  const id = useId();
  return (
    <div
      className={`math-tool-bank is-${kind}`}
      role="group"
      aria-label={label}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && open) {
          event.stopPropagation();
          setOpen(false);
          toggle.current?.focus();
        }
      }}
    >
      <button
        type="button"
        ref={toggle}
        className="math-bank-toggle"
        aria-expanded={open}
        aria-controls={id}
        onClick={(event) => {
          const key = event.currentTarget;
          key.parentElement?.style.setProperty(
            '--bank-left',
            `${key.offsetLeft}px`,
          );
          setOpen(!open);
        }}
      >
        {label}
        <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
          <path
            d="M1 3l4 4 4-4"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
          />
        </svg>
      </button>
      <div id={id} className="math-bank-keys">
        {children}
      </div>
    </div>
  );
}
