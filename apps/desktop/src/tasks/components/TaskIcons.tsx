/* Minimal crisp 1.6px-stroke SVG icons aligned with Super Productivity reference */

interface IconProps {
  size?: number;
  className?: string;
}

function Svg({
  size = 15,
  className,
  children,
}: IconProps & { children: React.ReactNode }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
    >
      {children}
    </svg>
  );
}

export function IconPlay({ size = 14, className }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 20 20"
      fill="currentColor"
      aria-hidden="true"
      className={className}
    >
      <path d="M6.5 4.8a.9.9 0 0 1 1.35-.78l8.1 5.2a.9.9 0 0 1 0 1.56l-8.1 5.2A.9.9 0 0 1 6.5 15.2V4.8Z" />
    </svg>
  );
}

export function IconPause({ size = 14, className }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 20 20"
      fill="currentColor"
      aria-hidden="true"
      className={className}
    >
      <rect x="5.5" y="4.5" width="3.2" height="11" rx="1" />
      <rect x="11.3" y="4.5" width="3.2" height="11" rx="1" />
    </svg>
  );
}

export function IconCheck({ size = 12, className }: IconProps) {
  return (
    <Svg size={size} className={className}>
      <path d="M4.5 10.5 8.2 14.2 15.5 6.5" strokeWidth="2.1" />
    </Svg>
  );
}

export function IconPlus({ size = 15, className }: IconProps) {
  return (
    <Svg size={size} className={className}>
      <path d="M10 4.5v11M4.5 10h11" />
    </Svg>
  );
}

export function IconClose({ size = 14, className }: IconProps) {
  return (
    <Svg size={size} className={className}>
      <path d="M5.2 5.2 14.8 14.8M14.8 5.2 5.2 14.8" />
    </Svg>
  );
}

export function IconMore({ size = 15, className }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 20 20"
      fill="currentColor"
      aria-hidden="true"
      className={className}
    >
      <circle cx="10" cy="4.8" r="1.4" />
      <circle cx="10" cy="10" r="1.4" />
      <circle cx="10" cy="15.2" r="1.4" />
    </svg>
  );
}

export function IconBriefcase({ size = 12, className }: IconProps) {
  return (
    <Svg size={size} className={className}>
      <rect x="2.8" y="6.2" width="14.4" height="10.2" rx="2" />
      <path d="M7 6.2V4.8A1.4 1.4 0 0 1 8.4 3.4h3.2A1.4 1.4 0 0 1 13 4.8v1.4" />
    </Svg>
  );
}

export function IconTag({ size = 12, className }: IconProps) {
  return (
    <Svg size={size} className={className}>
      <path d="M10.4 3.2H4.6a1.4 1.4 0 0 0-1.4 1.4v5.8a1.4 1.4 0 0 0 .4 1l5.6 5.6a1.4 1.4 0 0 0 2 0l5.6-5.6a1.4 1.4 0 0 0 0-2L11.4 3.6a1.4 1.4 0 0 0-1-.4Z" />
      <circle cx="6.8" cy="6.8" r="1" fill="currentColor" stroke="none" />
    </Svg>
  );
}

export function IconSubtask({ size = 11, className }: IconProps) {
  return (
    <Svg size={size} className={className}>
      <rect x="2.8" y="3" width="4.4" height="4.4" rx="1" />
      <rect x="12.8" y="3" width="4.4" height="4.4" rx="1" />
      <rect x="12.8" y="12.6" width="4.4" height="4.4" rx="1" />
      <path d="M5 7.4v5.4a2 2 0 0 0 2 2h5.8M7.2 5.2h5.6" />
    </Svg>
  );
}

export function IconCalendar({ size = 13, className }: IconProps) {
  return (
    <Svg size={size} className={className}>
      <rect x="3" y="4.5" width="14" height="12.5" rx="2" />
      <path d="M3 8.5h14M6.5 2.8v3.2M13.5 2.8v3.2" />
    </Svg>
  );
}

export function IconInbox({ size = 13, className }: IconProps) {
  return (
    <Svg size={size} className={className}>
      <path d="M3 10.5 5 4.2a1.4 1.4 0 0 1 1.3-1h7.4a1.4 1.4 0 0 1 1.3 1l2 6.3v4.3a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 3 14.8v-4.3Z" />
      <path d="M3 10.5h4.2l1 2h3.6l1-2H17" />
    </Svg>
  );
}

export function IconFocus({ size = 15, className }: IconProps) {
  return (
    <Svg size={size} className={className}>
      <path d="M3.5 7V5a1.5 1.5 0 0 1 1.5-1.5h2M13 3.5h2A1.5 1.5 0 0 1 16.5 5v2M16.5 13v2a1.5 1.5 0 0 1-1.5 1.5h-2M7 16.5H5A1.5 1.5 0 0 1 3.5 15v-2" />
      <circle cx="10" cy="10" r="2.2" />
    </Svg>
  );
}

export function IconSearch({ size = 15, className }: IconProps) {
  return (
    <Svg size={size} className={className}>
      <circle cx="9" cy="9" r="5.5" />
      <path d="m13.2 13.2 3.5 3.5" />
    </Svg>
  );
}

export function IconClock({ size = 15, className }: IconProps) {
  return (
    <Svg size={size} className={className}>
      <circle cx="10" cy="10" r="7" />
      <path d="M10 6v4.2l2.8 1.8" />
    </Svg>
  );
}

export function IconMatrix({ size = 15, className }: IconProps) {
  return (
    <Svg size={size} className={className}>
      <rect x="3" y="3" width="6" height="6" rx="1.4" />
      <rect x="11" y="3" width="6" height="6" rx="1.4" />
      <rect x="3" y="11" width="6" height="6" rx="1.4" />
      <rect x="11" y="11" width="6" height="6" rx="1.4" />
    </Svg>
  );
}

export function IconLink({ size = 12, className }: IconProps) {
  return (
    <Svg size={size} className={className}>
      <path d="M8.5 11.5 11.5 8.5M10.5 6.5l1.6-1.6a2.6 2.6 0 0 1 3.7 3.7L14.2 10.2M9.5 13.5l-1.6 1.6a2.6 2.6 0 0 1-3.7-3.7l1.6-1.6" />
    </Svg>
  );
}

export function IconCheckCircle({ size = 13, className }: IconProps) {
  return (
    <Svg size={size} className={className}>
      <circle cx="10" cy="10" r="6.8" />
      <path d="m7 10.2 2.1 2.1 4-4.2" />
    </Svg>
  );
}

export function IconKeyboard({ size = 15, className }: IconProps) {
  return (
    <Svg size={size} className={className}>
      <rect x="2.5" y="5" width="15" height="10" rx="2" />
      <path d="M6 8.5h.5M9.8 8.5h.5M13.5 8.5h.5M6.5 12h7" />
    </Svg>
  );
}

export function IconFilter({ size = 15, className }: IconProps) {
  return (
    <Svg size={size} className={className}>
      <path d="M3.5 5.2h13l-4.8 5.6v4.1l-3.4 1.6v-5.7L3.5 5.2Z" />
    </Svg>
  );
}

export function IconRefresh({ size = 15, className }: IconProps) {
  return (
    <Svg size={size} className={className}>
      <path d="M15.8 10A5.8 5.8 0 1 1 14 5.8" />
      <path d="M15.5 3.4v3h-3" />
    </Svg>
  );
}
