import type { ReactNode } from 'react';
import type { LogicGateKind } from '../engines/logic-sim';

export interface LabPresetOption {
  id: string;
  label: string;
  meta?: string;
  title?: string;
}

/**
 * Encapsulates multi-preset button sprawl into a single compact instrument dropdown.
 */
export function LabPresetSelect({
  label,
  value,
  options,
  onChange,
  ariaLabel,
}: {
  label: string;
  value: string;
  options: ReadonlyArray<LabPresetOption>;
  onChange: (id: string) => void;
  ariaLabel?: string;
}) {
  const active = options.find((o) => o.id === value);
  return (
    <label className="cs-preset-select" title={active?.title}>
      <span className="cs-preset-select-lbl">{label}</span>
      <select
        aria-label={ariaLabel ?? label}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      >
        {options.map((opt) => (
          <option key={opt.id} value={opt.id}>
            {opt.meta ? `${opt.label} · ${opt.meta}` : opt.label}
          </option>
        ))}
      </select>
    </label>
  );
}

/**
 * Joined hardware toolbar button group (shared 1px hairline separators, zero clutter).
 */
export function LabToolGroup({
  children,
  title,
}: {
  children: ReactNode;
  title?: string;
}) {
  return (
    <div className="cs-tool-group" title={title}>
      {children}
    </div>
  );
}

/**
 * Crisp 1px vertical toolbar divider.
 */
export function LabDivider() {
  return <span className="cs-bar-divider" aria-hidden="true" />;
}

/**
 * Standardized 28px docked pane header bar (EDA / Hardware Simulator style).
 */
export function LabPaneHeader({
  title,
  meta,
  actions,
}: {
  title: ReactNode;
  meta?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="cs-pane-bar">
      <span className="cs-pane-title">{title}</span>
      {meta && <span className="cs-pane-meta">{meta}</span>}
      {actions && <div className="cs-pane-actions">{actions}</div>}
    </div>
  );
}

/**
 * Crisp IEEE/ANSI miniature SVG gate icons for the Logic Gate component palette.
 */
export function GateMiniIcon({ kind }: { kind: LogicGateKind }) {
  const props = {
    width: 24,
    height: 16,
    viewBox: '0 0 28 18',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.5,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    className: 'cs-gate-mini-svg',
    'aria-hidden': true as const,
  };

  switch (kind) {
    case 'INPUT':
      return (
        <svg {...props}>
          <rect x="3" y="3" width="16" height="12" rx="2" />
          <rect
            x="11"
            y="5.5"
            width="5.5"
            height="7"
            rx="1"
            fill="currentColor"
            stroke="none"
          />
          <path d="M19 9h6" />
        </svg>
      );
    case 'CLOCK':
      return (
        <svg {...props}>
          <path d="M3 13h4V5h5v8h5V5h4v8h4" />
        </svg>
      );
    case 'OUTPUT':
      return (
        <svg {...props}>
          <path d="M3 9h6" />
          <circle cx="15" cy="9" r="5.5" />
          <circle cx="15" cy="9" r="2" fill="currentColor" stroke="none" />
        </svg>
      );
    case 'AND':
    case 'NAND':
      return (
        <svg {...props}>
          <path d="M2 6h5M2 12h5M7 3h7a6 6 0 0 1 0 12H7V3Z" />
          {kind === 'NAND' ? (
            <>
              <circle cx="22" cy="9" r="2" />
              <path d="M24 9h2" />
            </>
          ) : (
            <path d="M20 9h6" />
          )}
        </svg>
      );
    case 'OR':
    case 'NOR':
    case 'XOR':
    case 'XNOR': {
      const hasBubble = kind === 'NOR' || kind === 'XNOR';
      const hasArc = kind === 'XOR' || kind === 'XNOR';
      return (
        <svg {...props}>
          <path d="M2 6h5M2 12h5" />
          {hasArc && <path d="M5.5 3.5Q9 9 5.5 14.5" />}
          <path d="M8 3.5Q11.5 9 8 14.5Q16 14.5 20.5 9Q16 3.5 8 3.5Z" />
          {hasBubble ? (
            <>
              <circle cx="22.5" cy="9" r="2" />
              <path d="M24.5 9h2" />
            </>
          ) : (
            <path d="M20.5 9h5.5" />
          )}
        </svg>
      );
    }
    case 'NOT':
      return (
        <svg {...props}>
          <path d="M2 9h5M7 3.5L18.5 9L7 14.5V3.5Z" />
          <circle cx="20.5" cy="9" r="2" />
          <path d="M22.5 9h3.5" />
        </svg>
      );
    case 'MUX2':
      return (
        <svg {...props}>
          <path d="M2 6h5M2 12h5M21 9h5M7 2.5L21 5.5v7L7 15.5V2.5Z" />
        </svg>
      );
    case 'DFF':
      return (
        <svg {...props}>
          <rect x="6" y="2.5" width="16" height="13" rx="1.8" />
          <path d="M2 6h4M2 12h4M22 6h4M6 10.5l3 1.5-3 1.5" />
        </svg>
      );
    default:
      return (
        <svg {...props}>
          <rect x="6" y="2.5" width="16" height="13" rx="1.8" />
          <path d="M2 6h4M2 12h4M22 6h4M22 12h4M11 9h6M14 6v6" />
        </svg>
      );
  }
}
