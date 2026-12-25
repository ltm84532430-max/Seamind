import type { WorkspaceNavIconId } from './workspace-registry';

interface NavIconProps {
  name: WorkspaceNavIconId;
  size?: number;
}

const svgBase = (size = 17) => ({
  width: size,
  height: size,
  viewBox: '0 0 18 18',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.5,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
  'aria-hidden': true,
});

export function WorkspaceNavIcon({ name, size = 17 }: NavIconProps) {
  switch (name) {
    case 'reader':
      return (
        <svg {...svgBase(size)}>
          <path d="M2.8 3.6h4.6A2.1 2.1 0 0 1 9.5 5.7v9.1H2.8V3.6Z" />
          <path d="M15.2 3.6h-4.6a2.1 2.1 0 0 0-2.1 2.1v9.1h6.7V3.6Z" />
        </svg>
      );
    case 'literature':
      return (
        <svg {...svgBase(size)}>
          <path d="M4.2 2.4h6.4l3.2 3.2v10H4.2V2.4Z" />
          <path d="M10.4 2.4v3.4h3.4" />
          <path d="M6.6 9.2h4.8" />
          <path d="M6.6 12.2h3.4" />
        </svg>
      );
    case 'feed':
      return (
        <svg {...svgBase(size)}>
          <circle
            cx="4.5"
            cy="13.5"
            r="1.2"
            fill="currentColor"
            stroke="none"
          />
          <path d="M3.5 8.8a5.7 5.7 0 0 1 5.7 5.7" />
          <path d="M3.5 4.2a10.3 10.3 0 0 1 10.3 10.3" />
        </svg>
      );
    case 'podcast':
      return (
        <svg {...svgBase(size)}>
          <path d="M3.2 9.4a5.8 5.8 0 0 1 11.6 0" />
          <rect x="2.6" y="9.4" width="2.9" height="5" rx="1.2" />
          <rect x="12.5" y="9.4" width="2.9" height="5" rx="1.2" />
          <path d="M7.5 11.8v-2.6M9 12.6V8.4M10.5 11.8v-2.6" />
        </svg>
      );
    case 'player':
      return (
        <svg {...svgBase(size)}>
          <rect x="2.2" y="3.4" width="13.6" height="11.2" rx="2" />
          <path
            d="M7.6 6.7 11.7 9 7.6 11.3V6.7Z"
            fill="currentColor"
            stroke="none"
          />
        </svg>
      );
    case 'browser':
      return (
        <svg {...svgBase(size)}>
          <circle cx="9" cy="9" r="6.4" />
          <path d="M2.8 9h12.4" />
          <path d="M9 2.6a9.6 9.6 0 0 1 0 12.8" />
          <path d="M9 2.6a9.6 9.6 0 0 0 0 12.8" />
        </svg>
      );
    case 'knowledge':
      return (
        <svg {...svgBase(size)}>
          <rect x="2.6" y="2.8" width="12.8" height="12.4" rx="1.8" />
          <path d="M6.4 2.8v12.4" />
          <path d="M9 6.6h3.8" />
          <path d="M9 9.6h3.8" />
          <path d="M9 12.4h2.5" />
        </svg>
      );
    case 'relations':
      return (
        <svg {...svgBase(size)}>
          <circle cx="8.6" cy="9" r="2.15" />
          <circle cx="3.65" cy="4" r="1.5" />
          <circle cx="14.1" cy="3.65" r="1.5" />
          <circle cx="13.3" cy="14.4" r="1.5" />
          <path d="m4.75 5.1 2.35 2.4m3.05-.05 2.9-2.75m-3 5.95 2.2 2.65" />
        </svg>
      );
    case 'whiteboard':
      return (
        <svg {...svgBase(size)}>
          <rect x="2.4" y="2.8" width="13.2" height="10.4" rx="1.6" />
          <path d="M5.4 9.8 7.8 7.2l2.1 2 2.7-3.1" />
          <path d="M6.4 15.6 9 13.2l2.6 2.4" />
        </svg>
      );
    case 'exams':
      return (
        <svg {...svgBase(size)}>
          <rect x="3.2" y="2.4" width="11.6" height="13.2" rx="1.6" />
          <path d="M6 6.2h6" />
          <path d="M6 9.3h6" />
          <path d="m6 12.4 1.3 1.2 2.5-2.4" />
        </svg>
      );
    case 'tasks':
      return (
        <svg {...svgBase(size)}>
          <rect x="2.8" y="3.2" width="12.4" height="11.6" rx="1.8" />
          <path d="m6 8.8 2 2 4-4.2" />
        </svg>
      );
    case 'lab':
      return (
        <svg {...svgBase(size)}>
          <path d="M6.4 5.4 2.8 9l3.6 3.6" />
          <path d="M11.6 5.4 15.2 9l-3.6 3.6" />
          <path d="M10.1 4.2 7.9 13.8" />
        </svg>
      );
    case 'jupyter':
      return (
        <svg {...svgBase(size)}>
          <rect x="3.2" y="2.6" width="11.6" height="12.8" rx="1.8" />
          <path d="M6.2 2.6v12.8" />
          <path d="M8.6 6.4h3.6" />
          <path d="M8.6 9.4h2.6" />
          <circle cx="11.2" cy="12.4" r="1" fill="currentColor" stroke="none" />
        </svg>
      );
    case 'math':
      return (
        <svg {...svgBase(size)}>
          <path d="M3 14.5h12" />
          <path d="M4.2 3.2v11.3" />
          <path d="M5.4 12.6c1.5-5.8 3.2-7.2 4.6-4.1s2.6 3.5 4.8-3.8" />
        </svg>
      );
    case 'development':
      return (
        <svg {...svgBase(size)}>
          <rect x="2.5" y="3.5" width="13" height="11" rx="1.6" />
          <path d="M4.5 9h2l1.4-2.6 2 5.2L11.5 9h2" />
        </svg>
      );
    case 'agent':
      return (
        <svg {...svgBase(size)}>
          <path d="M9 2.4 10.6 6.8 15 8.4l-4.4 1.6L9 14.4 7.4 10 3 8.4l4.4-1.6L9 2.4Z" />
        </svg>
      );
    case 'terminal':
      return (
        <svg {...svgBase(size)}>
          <rect x="2.4" y="3.2" width="13.2" height="11.6" rx="1.8" />
          <path d="m5.6 7.2 2.4 2.1-2.4 2.1" />
          <path d="M9.4 11.4h3" />
        </svg>
      );
  }
}

export function RailSplitIcon({ size = 16 }: { size?: number }) {
  return (
    <svg {...svgBase(size)}>
      <rect x="2.4" y="3.2" width="13.2" height="11.6" rx="1.6" />
      <path d="M9 3.2v11.6" />
    </svg>
  );
}

export function RailTerminalDockIcon({ size = 16 }: { size?: number }) {
  return (
    <svg {...svgBase(size)}>
      <rect x="2.4" y="3.2" width="13.2" height="11.6" rx="1.6" />
      <path d="M2.4 10.6h13.2" />
    </svg>
  );
}

export function RailPopoutIcon({ size = 14 }: { size?: number }) {
  return (
    <svg {...svgBase(size)}>
      <path d="M10.2 3.2h4.6v4.6" />
      <path d="M14.8 3.2 8.4 9.6" />
      <path d="M12.6 10.2v4.2H3.6V5.4h4.2" />
    </svg>
  );
}

export function RailSettingsIcon({ size = 16 }: { size?: number }) {
  return (
    <svg {...svgBase(size)}>
      <path d="M2.8 5.2h2.1M8.3 5.2h6.9" />
      <circle cx="6.6" cy="5.2" r="1.6" />
      <path d="M2.8 9h6.9M13.1 9h2.1" />
      <circle cx="11.4" cy="9" r="1.6" />
      <path d="M2.8 12.8h3.1M9.3 12.8h5.9" />
      <circle cx="7.6" cy="12.8" r="1.6" />
    </svg>
  );
}

export function RailToggleIcon({
  expanded,
  size = 14,
}: {
  expanded: boolean;
  size?: number;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={expanded ? 'M10 3L5 8l5 5' : 'M6 3l5 5-5 5'} />
    </svg>
  );
}
