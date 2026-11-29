interface IconProps {
  size?: number;
  className?: string;
}

export function IconBack({ size = 14, className }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <path
        d="M9.75 3.5L5.25 8l4.5 4.5"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function IconForward({ size = 14, className }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <path
        d="M6.25 3.5L10.75 8l-4.5 4.5"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function IconReload({ size = 14, className }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <path
        d="M13 8a5 5 0 1 1-1.46-3.54L13 6"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M13 3v3h-3"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function IconHome({ size = 14, className }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <path
        d="M2.5 7.4L8 2.75l5.5 4.65"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M4.25 6.5v6.25h7.5V6.5"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function IconPlus({ size = 14, className }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <path
        d="M8 3.25v9.5M3.25 8h9.5"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function IconClose({ size = 12, className }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <path
        d="M4.25 4.25l7.5 7.5M11.75 4.25l-7.5 7.5"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function IconIncognito({ size = 14, className }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <path
        d="M2.5 8h11M4.25 8l1-3.5h5.5l1 3.5"
        stroke="currentColor"
        strokeWidth="1.45"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle
        cx="5.6"
        cy="11"
        r="1.65"
        stroke="currentColor"
        strokeWidth="1.4"
      />
      <circle
        cx="10.4"
        cy="11"
        r="1.65"
        stroke="currentColor"
        strokeWidth="1.4"
      />
      <path d="M7.25 11h1.5" stroke="currentColor" strokeWidth="1.4" />
    </svg>
  );
}

export function IconGoogleMark({ size = 14, className }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <path
        d="M13.5 8.18c0-.44-.04-.86-.11-1.26H8v2.45h3.09a2.65 2.65 0 0 1-1.15 1.74v1.45h1.85c1.09-1 1.71-2.48 1.71-4.38Z"
        fill="currentColor"
        opacity="0.9"
      />
      <path
        d="M8 13.75c1.55 0 2.86-.51 3.81-1.39l-1.85-1.45c-.52.35-1.18.56-1.96.56-1.51 0-2.79-1.02-3.25-2.39H2.84v1.49A5.75 5.75 0 0 0 8 13.75Z"
        fill="currentColor"
        opacity="0.72"
      />
      <path
        d="M4.75 9.08A3.46 3.46 0 0 1 4.57 8c0-.38.07-.74.18-1.08V5.43H2.84a5.76 5.76 0 0 0 0 5.14l1.91-1.49Z"
        fill="currentColor"
        opacity="0.58"
      />
      <path
        d="M8 4.53c.85 0 1.61.29 2.21.86l1.65-1.65A5.53 5.53 0 0 0 8 2.25a5.75 5.75 0 0 0-5.16 3.18l1.91 1.49C5.21 5.55 6.49 4.53 8 4.53Z"
        fill="currentColor"
        opacity="0.82"
      />
    </svg>
  );
}

export function IconLock({ size = 13, className }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <rect
        x="3.5"
        y="7.25"
        width="9"
        height="6.25"
        rx="1.5"
        stroke="currentColor"
        strokeWidth="1.45"
      />
      <path
        d="M5.5 7.25V5.2a2.5 2.5 0 0 1 5 0v2.05"
        stroke="currentColor"
        strokeWidth="1.45"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function IconGlobe({ size = 13, className }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <circle cx="8" cy="8" r="5.5" stroke="currentColor" strokeWidth="1.4" />
      <path
        d="M2.75 8h10.5M8 2.5c1.45 1.55 2.25 3.4 2.25 5.5S9.45 11.95 8 13.5M8 2.5C6.55 4.05 5.75 5.9 5.75 8S6.55 11.95 8 13.5"
        stroke="currentColor"
        strokeWidth="1.3"
      />
    </svg>
  );
}

export function IconSearch({ size = 14, className }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <circle
        cx="7.2"
        cy="7.2"
        r="4.4"
        stroke="currentColor"
        strokeWidth="1.55"
      />
      <path
        d="M10.5 10.5l3 3"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function IconStar({
  size = 14,
  filled = false,
  className,
}: IconProps & { filled?: boolean }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill={filled ? 'currentColor' : 'none'}
      className={className}
      aria-hidden="true"
    >
      <path
        d="M8 2.4l1.73 3.5 3.87.56-2.8 2.73.66 3.85L8 11.22l-3.46 1.82.66-3.85-2.8-2.73 3.87-.56L8 2.4Z"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function IconExternal({ size = 14, className }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <path
        d="M9.5 3h3.5v3.5M12.75 3.25L7.5 8.5"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M11.5 9.25v3a1 1 0 0 1-1 1h-6.75a1 1 0 0 1-1-1V5.5a1 1 0 0 1 1-1h3"
        stroke="currentColor"
        strokeWidth="1.45"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function IconBookmarkBar({ size = 13, className }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <path
        d="M4.25 2.75h7.5v10.5L8 10.75l-3.75 2.5V2.75Z"
        stroke="currentColor"
        strokeWidth="1.45"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function IconArchive({ size = 13, className }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <circle cx="8" cy="8" r="5.5" stroke="currentColor" strokeWidth="1.45" />
      <path
        d="M8 5v3.25l2.2 1.3"
        stroke="currentColor"
        strokeWidth="1.45"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function IconClipper({ size = 13, className }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <rect
        x="3"
        y="2.5"
        width="10"
        height="11"
        rx="1.5"
        stroke="currentColor"
        strokeWidth="1.45"
      />
      <path
        d="M5.5 6h5M5.5 8.5h5M5.5 11h3"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function IconCrosshair({ size = 13, className }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <circle cx="8" cy="8" r="4.25" stroke="currentColor" strokeWidth="1.4" />
      <path
        d="M8 2v2M8 12v2M2 8h2M12 8h2"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function IconLink({ size = 13, className }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <path
        d="M6.75 9.25l2.5-2.5M6.2 11.4l-.8.8a2.25 2.25 0 0 1-3.18-3.18l1.6-1.6a2.25 2.25 0 0 1 3.18 0M9.8 4.6l.8-.8a2.25 2.25 0 0 1 3.18 3.18l-1.6 1.6a2.25 2.25 0 0 1-3.18 0"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
      />
    </svg>
  );
}
