interface IconProps {
  size?: number;
  className?: string;
}

const baseProps = (size = 14, className?: string) => ({
  width: size,
  height: size,
  viewBox: '0 0 16 16',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.6,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
  className,
  'aria-hidden': true,
});

export function IconSelect({ size = 14, className }: IconProps) {
  return (
    <svg {...baseProps(size, className)}>
      <path d="M3.2 2.2 12.6 7.4 8.5 8.6 6.8 13.1 3.2 2.2Z" />
    </svg>
  );
}

export function IconLasso({ size = 14, className }: IconProps) {
  return (
    <svg {...baseProps(size, className)}>
      <ellipse cx="8" cy="6.8" rx="5.4" ry="4.1" strokeDasharray="2.4 1.6" />
      <circle cx="5.2" cy="11.2" r="1.4" />
      <path d="M5.2 12.6c0 1.2 1.1 1.8 2.4 1.8" />
    </svg>
  );
}

export function IconPan({ size = 14, className }: IconProps) {
  return (
    <svg {...baseProps(size, className)}>
      <path d="M5.5 8V3.8a.9.9 0 0 1 1.8 0V7" />
      <path d="M7.3 7V3a.9.9 0 0 1 1.8 0v4" />
      <path d="M9.1 7V3.8a.9.9 0 0 1 1.8 0V8" />
      <path d="M10.9 8V5.5a.9.9 0 0 1 1.8 0v4.3a4.2 4.2 0 0 1-4.2 4.2H7.4a3.6 3.6 0 0 1-3.1-1.8L2.7 9.4a.9.9 0 0 1 1.4-1.1L5.5 9.6" />
    </svg>
  );
}

export function IconFieldCard({ size = 14, className }: IconProps) {
  return (
    <svg {...baseProps(size, className)}>
      <rect x="2" y="2.5" width="12" height="11" rx="1.8" />
      <path d="M2 6h12" />
      <path d="M6.4 6v7.5" />
      <path d="M2 9.8h12" />
    </svg>
  );
}

export function IconNoteCard({ size = 14, className }: IconProps) {
  return (
    <svg {...baseProps(size, className)}>
      <rect x="2.2" y="2.2" width="11.6" height="11.6" rx="1.8" />
      <path d="M5 6h6" />
      <path d="M5 8.8h6" />
      <path d="M5 11.4h3.8" />
    </svg>
  );
}

export function IconImage({ size = 14, className }: IconProps) {
  return (
    <svg {...baseProps(size, className)}>
      <rect x="2" y="2.5" width="12" height="11" rx="1.5" />
      <circle cx="6" cy="6" r="1" />
      <path d="m3 12 3.5-3 2 1.5 2.5-3 2 2.5" />
    </svg>
  );
}

export function IconMemoCard({ size = 14, className }: IconProps) {
  return (
    <svg {...baseProps(size, className)}>
      <path d="M3 2.3h7.4L13.6 5.5v8.2H3V2.3Z" />
      <path d="M10.2 2.3v3.3h3.4" />
      <path d="M5.4 8h5.2" />
      <path d="M5.4 10.8h3.8" />
    </svg>
  );
}

export function IconGroupFrame({ size = 14, className }: IconProps) {
  return (
    <svg {...baseProps(size, className)}>
      <rect
        x="2"
        y="2.5"
        width="12"
        height="11"
        rx="2"
        strokeDasharray="2.8 2.2"
      />
      <path d="M4.5 5.4h4" />
    </svg>
  );
}

export function IconEdge({ size = 14, className }: IconProps) {
  return (
    <svg {...baseProps(size, className)}>
      <circle cx="3.2" cy="12" r="1.4" />
      <path d="M4.6 12C8.4 12 7.6 4 11.8 4" />
      <path d="M10.4 2.4 12.6 4 10.4 5.7" />
    </svg>
  );
}

export function IconPen({ size = 14, className }: IconProps) {
  return (
    <svg {...baseProps(size, className)}>
      <path d="M11.3 2.5a1.5 1.5 0 0 1 2.2 2.2L6.2 12l-3.3.9.9-3.3 7.5-7.1Z" />
      <path d="m9.8 4 2.2 2.2" />
    </svg>
  );
}

export function IconFountainPen({ size = 14, className }: IconProps) {
  return (
    <svg {...baseProps(size, className)}>
      <path d="M12.6 2.4 13.6 3.4 9.2 7.8 8.2 6.8Z" />
      <path d="M8.2 6.8 3.2 8.2 2.4 13.6 7.8 12.8 9.2 7.8" />
      <path d="M2.4 13.6 6.2 9.8" />
      <circle cx="6.7" cy="9.3" r="0.8" fill="currentColor" stroke="none" />
    </svg>
  );
}

export function IconText({ size = 14, className }: IconProps) {
  return (
    <svg {...baseProps(size, className)}>
      <path d="M3.2 4.2V3h9.6v1.2" />
      <path d="M8 3v10" />
      <path d="M5.8 13h4.4" />
    </svg>
  );
}

export function IconHighlighter({ size = 14, className }: IconProps) {
  return (
    <svg {...baseProps(size, className)}>
      <path d="m9.4 2.4 4.2 4.2-6.1 6.1-4.2-4.2 6.1-6.1Z" />
      <path d="M3.3 8.5 2 13l4.5-1.3" />
      <path d="M8.5 13.8h5.5" />
    </svg>
  );
}

export function IconEraser({ size = 14, className }: IconProps) {
  return (
    <svg {...baseProps(size, className)}>
      <path d="m8.2 3.1 4.7 4.7a1.3 1.3 0 0 1 0 1.8l-3 3a1.3 1.3 0 0 1-.9.4H5.4l-2.6-2.6a1.3 1.3 0 0 1 0-1.8l3.6-5.5a1.3 1.3 0 0 1 1.8 0Z" />
      <path d="M5.4 13h8.2" />
    </svg>
  );
}

export function IconUndo({ size = 14, className }: IconProps) {
  return (
    <svg {...baseProps(size, className)}>
      <path d="M5.2 4.5 2.5 7.2l2.7 2.7" />
      <path d="M3 7.2h6.8a3.2 3.2 0 1 1 0 6.4H7.2" />
    </svg>
  );
}

export function IconRedo({ size = 14, className }: IconProps) {
  return (
    <svg {...baseProps(size, className)}>
      <path d="m10.8 4.5 2.7 2.7-2.7 2.7" />
      <path d="M13 7.2H6.2a3.2 3.2 0 1 0 0 6.4h2.6" />
    </svg>
  );
}

export function IconFit({ size = 14, className }: IconProps) {
  return (
    <svg {...baseProps(size, className)}>
      <path d="M2.5 5.5V3a.5.5 0 0 1 .5-.5h2.5" />
      <path d="M10.5 2.5H13a.5.5 0 0 1 .5.5v2.5" />
      <path d="M13.5 10.5V13a.5.5 0 0 1-.5.5h-2.5" />
      <path d="M5.5 13.5H3a.5.5 0 0 1-.5-.5v-2.5" />
      <circle cx="8" cy="8" r="1.4" />
    </svg>
  );
}

export function IconGrid({ size = 14, className }: IconProps) {
  return (
    <svg {...baseProps(size, className)}>
      <circle cx="4" cy="4" r=".9" fill="currentColor" stroke="none" />
      <circle cx="8" cy="4" r=".9" fill="currentColor" stroke="none" />
      <circle cx="12" cy="4" r=".9" fill="currentColor" stroke="none" />
      <circle cx="4" cy="8" r=".9" fill="currentColor" stroke="none" />
      <circle cx="8" cy="8" r=".9" fill="currentColor" stroke="none" />
      <circle cx="12" cy="8" r=".9" fill="currentColor" stroke="none" />
      <circle cx="4" cy="12" r=".9" fill="currentColor" stroke="none" />
      <circle cx="8" cy="12" r=".9" fill="currentColor" stroke="none" />
      <circle cx="12" cy="12" r=".9" fill="currentColor" stroke="none" />
    </svg>
  );
}

export function IconMindmap({ size = 14, className }: IconProps) {
  return (
    <svg {...baseProps(size, className)}>
      <rect x="2" y="6.2" width="3.8" height="3.6" rx="1" />
      <rect x="10.2" y="2.4" width="3.8" height="3" rx="1" />
      <rect x="10.2" y="10.6" width="3.8" height="3" rx="1" />
      <path d="M5.8 8h2.2V3.9h2.2" />
      <path d="M8 8v4.1h2.2" />
    </svg>
  );
}

export function IconExportSvg({ size = 14, className }: IconProps) {
  return (
    <svg {...baseProps(size, className)}>
      <path d="M8 2.5v7.2" />
      <path d="m5.2 7 2.8 2.8L10.8 7" />
      <path d="M2.8 11.2v1.6a1 1 0 0 0 1 1h8.4a1 1 0 0 0 1-1v-1.6" />
    </svg>
  );
}

export function IconBoards({ size = 14, className }: IconProps) {
  return (
    <svg {...baseProps(size, className)}>
      <rect x="2" y="2.4" width="12" height="11.2" rx="1.6" />
      <path d="M6.2 2.4v11.2" />
      <path d="M3.6 5.6h1.2" />
      <path d="M3.6 8h1.2" />
      <path d="M3.6 10.4h1.2" />
    </svg>
  );
}

export function IconResources({ size = 14, className }: IconProps) {
  return (
    <svg {...baseProps(size, className)}>
      <rect x="2" y="2.4" width="12" height="11.2" rx="1.6" />
      <path d="M9.8 2.4v11.2" />
      <path d="M4.5 6.4h3" />
      <path d="M4.5 9.6h3" />
    </svg>
  );
}

export function IconSplitOpen({ size = 14, className }: IconProps) {
  return (
    <svg {...baseProps(size, className)}>
      <rect x="2" y="2.6" width="12" height="10.8" rx="1.6" />
      <path d="M8 2.6v10.8" />
      <path d="M10.2 6.2 12 8l-1.8 1.8" />
    </svg>
  );
}

export function IconPlus({ size = 14, className }: IconProps) {
  return (
    <svg {...baseProps(size, className)}>
      <path d="M8 3.2v9.6" />
      <path d="M3.2 8h9.6" />
    </svg>
  );
}

export function IconTrash({ size = 14, className }: IconProps) {
  return (
    <svg {...baseProps(size, className)}>
      <path d="M3 4.4h10" />
      <path d="M6.2 4.4V3.1a.8.8 0 0 1 .8-.8h2a.8.8 0 0 1 .8.8v1.3" />
      <path d="M4.4 4.4 5 12.6a1 1 0 0 0 1 .9h4a1 1 0 0 0 1-.9l.6-8.2" />
    </svg>
  );
}

export function IconClose({ size = 14, className }: IconProps) {
  return (
    <svg {...baseProps(size, className)}>
      <path d="m4.2 4.2 7.6 7.6" />
      <path d="m11.8 4.2-7.6 7.6" />
    </svg>
  );
}

export function IconLink({ size = 14, className }: IconProps) {
  return (
    <svg {...baseProps(size, className)}>
      <path d="M6.6 9.4 9.4 6.6" />
      <path d="M9.6 10.6 8.3 11.9a2.5 2.5 0 0 1-3.5-3.5l1.3-1.3" />
      <path d="m6.4 5.4 1.3-1.3a2.5 2.5 0 0 1 3.5 3.5l-1.3 1.3" />
    </svg>
  );
}

export function IconVideo({ size = 14, className }: IconProps) {
  return (
    <svg {...baseProps(size, className)}>
      <rect x="2" y="3.2" width="12" height="9.6" rx="1.8" />
      <path
        d="M6.8 6.1 10.2 8 6.8 9.9V6.1Z"
        fill="currentColor"
        stroke="none"
      />
    </svg>
  );
}

export function IconDoc({ size = 14, className }: IconProps) {
  return (
    <svg {...baseProps(size, className)}>
      <path d="M4 2.4h5.4l2.8 2.8v8.4H4V2.4Z" />
      <path d="M9.2 2.4v3h3" />
      <path d="M6 8h4" />
      <path d="M6 10.6h2.8" />
    </svg>
  );
}

export function IconBook({ size = 14, className }: IconProps) {
  return (
    <svg {...baseProps(size, className)}>
      <path d="M3 3.2h3.6A2.2 2.2 0 0 1 8.8 5.4v7.8H3V3.2Z" />
      <path d="M13 3.2H9.4a2.2 2.2 0 0 0-2.2 2.2v7.8H13V3.2Z" />
    </svg>
  );
}

export function IconPaper({ size = 14, className }: IconProps) {
  return (
    <svg {...baseProps(size, className)}>
      <rect x="2.6" y="2.2" width="10.8" height="11.6" rx="1.4" />
      <path d="M5 5.4h6" />
      <path d="M5 8h6" />
      <path d="M5 10.6h3.6" />
    </svg>
  );
}

export function IconSearch({ size = 14, className }: IconProps) {
  return (
    <svg {...baseProps(size, className)}>
      <circle cx="7.2" cy="7.2" r="4.2" />
      <path d="m10.5 10.5 2.8 2.8" />
    </svg>
  );
}

export function IconEdit({ size = 14, className }: IconProps) {
  return (
    <svg {...baseProps(size, className)}>
      <path d="M10.8 2.8 13.2 5.2 6 12.4H3.6V10l7.2-7.2Z" />
    </svg>
  );
}

export function IconChevronDown({ size = 11, className }: IconProps) {
  return (
    <svg {...baseProps(size, className)}>
      <path d="m4.2 6.2 3.8 3.8 3.8-3.8" />
    </svg>
  );
}

export function IconImportFile({ size = 14, className }: IconProps) {
  return (
    <svg {...baseProps(size, className)}>
      <path d="M8 9.8V2.8" />
      <path d="m5.2 5.4 2.8-2.8 2.8 2.8" />
      <path d="M2.8 10.6v1.8a1 1 0 0 0 1 1h8.4a1 1 0 0 0 1-1v-1.8" />
    </svg>
  );
}

export function IconBackupFile({ size = 14, className }: IconProps) {
  return (
    <svg {...baseProps(size, className)}>
      <path d="M4 2.3h5.6L12.8 5.5v8.2H4V2.3Z" />
      <path d="M9.4 2.3v3.3h3.4" />
      <path d="M8.4 7.4v4.1" />
      <path d="m6.7 9.9 1.7 1.7 1.7-1.7" />
    </svg>
  );
}

export function IconExchange({ size = 14, className }: IconProps) {
  return (
    <svg {...baseProps(size, className)}>
      <path d="M3 5.5h9.6" />
      <path d="m10 3 2.6 2.5L10 8" />
      <path d="M13 10.5H3.4" />
      <path d="m6 8-2.6 2.5L6 13" />
    </svg>
  );
}

export function IconSelectionBox({ size = 14, className }: IconProps) {
  return (
    <svg {...baseProps(size, className)}>
      <path d="M2.6 5.2V3.4a.8.8 0 0 1 .8-.8h1.8" />
      <path d="M10.8 2.6h1.8a.8.8 0 0 1 .8.8v1.8" />
      <path d="M13.4 10.8v1.8a.8.8 0 0 1-.8.8h-1.8" />
      <path d="M5.2 13.4H3.4a.8.8 0 0 1-.8-.8v-1.8" />
      <rect x="5.6" y="5.6" width="4.8" height="4.8" rx="0.8" />
    </svg>
  );
}

export function IconCopyImage({ size = 14, className }: IconProps) {
  return (
    <svg {...baseProps(size, className)}>
      <rect x="5.4" y="5.4" width="8" height="8" rx="1.2" />
      <path d="M10.6 5.4V3.6a1 1 0 0 0-1-1h-6a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h1.8" />
    </svg>
  );
}

export function IconGlobe({ size = 14, className }: IconProps) {
  return (
    <svg {...baseProps(size, className)}>
      <circle cx="8" cy="8" r="5.6" />
      <ellipse cx="8" cy="8" rx="2.5" ry="5.6" />
      <path d="M2.6 8h10.8" />
    </svg>
  );
}

export function IconExpand({ size = 14, className }: IconProps) {
  return (
    <svg {...baseProps(size, className)}>
      <path d="M9.6 2.8h3.6v3.6" />
      <path d="M13.2 2.8 9 7" />
      <path d="M6.4 13.2H2.8V9.6" />
      <path d="M2.8 13.2 7 9" />
    </svg>
  );
}

export function IconCollapse({ size = 14, className }: IconProps) {
  return (
    <svg {...baseProps(size, className)}>
      <path d="M9 7V3.4" />
      <path d="M9 7h3.6" />
      <path d="M13.2 2.8 9 7" />
      <path d="M7 9v3.6" />
      <path d="M7 9H3.4" />
      <path d="M2.8 13.2 7 9" />
    </svg>
  );
}

export function IconRefresh({ size = 14, className }: IconProps) {
  return (
    <svg {...baseProps(size, className)}>
      <path d="M13 8a5 5 0 1 1-1.3-3.4" />
      <path d="M13 2.8v2.6h-2.6" />
    </svg>
  );
}
