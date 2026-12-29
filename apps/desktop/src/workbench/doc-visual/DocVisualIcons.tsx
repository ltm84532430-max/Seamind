import type { SVGProps } from 'react';
import type { DocVisualBrandKind, DocVisualPresetId } from './doc-visual-types';

type IconProps = SVGProps<SVGSVGElement> & { size?: number };

function strokeProps(size: number, props: IconProps): SVGProps<SVGSVGElement> {
  const { className, ...rest } = props;
  return {
    width: size,
    height: size,
    viewBox: '0 0 16 16',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.5,
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
    'aria-hidden': true,
    className: className ? `dv-svg ${className}` : 'dv-svg',
    ...rest,
  };
}

/**
 * Brand / provider mark for CLI engines and model families.
 * Uses crisp geometric primitives tuned for 13-16px software chrome.
 */
export function ModelBrandIcon({
  brand,
  size = 14,
  className,
}: {
  brand: DocVisualBrandKind;
  size?: number;
  className?: string;
}) {
  const mergedClass = `dv-brand-svg dv-brand-${brand}${className ? ` ${className}` : ''}`;

  switch (brand) {
    case 'gemini':
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 16 16"
          fill="none"
          aria-hidden="true"
          className={mergedClass}
        >
          <path
            d="M8 1.4C8.55 5.15 10.85 7.45 14.6 8C10.85 8.55 8.55 10.85 8 14.6C7.45 10.85 5.15 8.55 1.4 8C5.15 7.45 7.45 5.15 8 1.4Z"
            fill="currentColor"
          />
        </svg>
      );

    case 'claude':
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.65"
          strokeLinecap="round"
          aria-hidden="true"
          className={mergedClass}
        >
          <path d="M8 2V14" />
          <path d="M2 8H14" />
          <path d="M3.75 3.75L12.25 12.25" />
          <path d="M12.25 3.75L3.75 12.25" />
          <circle cx="8" cy="8" r="1.4" fill="currentColor" stroke="none" />
        </svg>
      );

    case 'openai':
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.35"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
          className={mergedClass}
        >
          <polygon points="8,1.8 13.4,4.9 13.4,11.1 8,14.2 2.6,11.1 2.6,4.9" />
          <path d="M8 1.8V8M13.4 4.9L8 8M13.4 11.1L8 8M8 14.2V8M2.6 11.1L8 8M2.6 4.9L8 8" />
          <circle
            cx="8"
            cy="8"
            r="1.5"
            fill="var(--ui-surface-card, var(--panel, #fff))"
          />
        </svg>
      );

    case 'agy':
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.55"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
          className={mergedClass}
        >
          <path d="M3 12.75L7.45 2.9C7.68 2.4 8.32 2.4 8.55 2.9L13 12.75" />
          <path d="M4.8 9.6C6.7 8.45 9.3 8.45 11.2 9.6" />
          <circle cx="8" cy="6.2" r="1" fill="currentColor" stroke="none" />
        </svg>
      );

    case 'orchestrator':
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.45"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
          className={mergedClass}
        >
          <path d="M8 2L13.5 8L8 14L2.5 8L8 2Z" />
          <path d="M5.5 8L8 5.5L10.5 8L8 10.5L5.5 8Z" fill="currentColor" />
        </svg>
      );

    case 'deepseek':
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.45"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
          className={mergedClass}
        >
          <path d="M2.25 9.25C3.5 5.2 7.2 3.2 11.2 4.35C12.7 4.8 13.75 6 13.75 7.45C13.75 9.95 11.4 11.9 8.2 11.9C5.55 11.9 3.65 10.7 2.25 9.25Z" />
          <circle
            cx="9.6"
            cy="7.25"
            r="0.9"
            fill="currentColor"
            stroke="none"
          />
          <path d="M3.2 12.6C5.6 13.6 9.8 13.6 12.6 12.2" />
        </svg>
      );

    case 'ollama':
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.45"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
          className={mergedClass}
        >
          <rect x="2.5" y="4.5" width="11" height="8.75" rx="3" />
          <path d="M5.5 4.5V2.6M10.5 4.5V2.6" />
          <circle
            cx="6.1"
            cy="8.6"
            r="0.85"
            fill="currentColor"
            stroke="none"
          />
          <circle
            cx="9.9"
            cy="8.6"
            r="0.85"
            fill="currentColor"
            stroke="none"
          />
          <path d="M6.8 10.9C7.4 11.35 8.6 11.35 9.2 10.9" />
        </svg>
      );

    case 'qwen':
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.45"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
          className={mergedClass}
        >
          <polygon points="8,1.9 13.3,5 13.3,11 8,14.1 2.7,11 2.7,5" />
          <path d="M8 4.9L10.7 8L8 11.1L5.3 8L8 4.9Z" fill="currentColor" />
          <path d="M10.2 10.2L13.1 13.1" />
        </svg>
      );

    case 'glm':
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.55"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
          className={mergedClass}
        >
          <rect x="2.25" y="2.25" width="11.5" height="11.5" rx="2.6" />
          <path d="M5.2 5.4H10.8L5.2 10.6H10.8" />
        </svg>
      );

    case 'kimi':
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.45"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
          className={mergedClass}
        >
          <path d="M12.6 10.1A5.25 5.25 0 1 1 5.9 3.4A4.15 4.15 0 0 0 12.6 10.1Z" />
          <circle
            cx="11.5"
            cy="4.4"
            r="1.05"
            fill="currentColor"
            stroke="none"
          />
        </svg>
      );

    case 'grok':
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.55"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
          className={mergedClass}
        >
          <circle cx="8" cy="8" r="5.1" />
          <path d="M3.1 12.9L12.9 3.1" />
        </svg>
      );

    case 'meta':
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
          className={mergedClass}
        >
          <path d="M2.2 10.6C2.2 7.2 3.8 4.4 5.5 4.4C6.8 4.4 7.7 6.1 8 7.5C8.3 6.1 9.2 4.4 10.5 4.4C12.2 4.4 13.8 7.2 13.8 10.6C13.8 11.7 13 12.2 12.1 12.2C10.9 12.2 9.6 10 8 7.5C6.4 10 5.1 12.2 3.9 12.2C3 12.2 2.2 11.7 2.2 10.6Z" />
        </svg>
      );

    case 'mistral':
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 16 16"
          fill="currentColor"
          aria-hidden="true"
          className={mergedClass}
        >
          <rect x="2.2" y="3" width="2.6" height="2.4" rx="0.4" />
          <rect x="11.2" y="3" width="2.6" height="2.4" rx="0.4" />
          <rect x="2.2" y="5.8" width="5.2" height="2.4" rx="0.4" />
          <rect x="8.6" y="5.8" width="5.2" height="2.4" rx="0.4" />
          <rect x="2.2" y="8.6" width="2.6" height="2.4" rx="0.4" />
          <rect x="6.7" y="8.6" width="2.6" height="2.4" rx="0.4" />
          <rect x="11.2" y="8.6" width="2.6" height="2.4" rx="0.4" />
          <rect x="2.2" y="11.4" width="2.6" height="2.2" rx="0.4" />
          <rect x="11.2" y="11.4" width="2.6" height="2.2" rx="0.4" />
        </svg>
      );

    case 'custom':
    default:
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.45"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
          className={mergedClass}
        >
          <path d="M2.75 4.5H13.25M2.75 8H13.25M2.75 11.5H13.25" />
          <circle
            cx="5.5"
            cy="4.5"
            r="1.25"
            fill="var(--ui-surface-card, var(--panel, #fff))"
          />
          <circle
            cx="10.5"
            cy="8"
            r="1.25"
            fill="var(--ui-surface-card, var(--panel, #fff))"
          />
          <circle
            cx="6.75"
            cy="11.5"
            r="1.25"
            fill="var(--ui-surface-card, var(--panel, #fff))"
          />
        </svg>
      );
  }
}

/**
 * Technical glyph for each interactive visualization mode.
 */
export function PresetModeIcon({
  preset,
  size = 13,
  ...props
}: IconProps & { preset: DocVisualPresetId }) {
  switch (preset) {
    case 'auto':
      return (
        <svg {...strokeProps(size, props)}>
          <path d="M8 2.2L9.25 5.75L12.8 7L9.25 8.25L8 11.8L6.75 8.25L3.2 7L6.75 5.75L8 2.2Z" />
          <path d="M12.4 11.2V13.8M11.1 12.5H13.7" />
        </svg>
      );
    case 'stepper':
      return (
        <svg {...strokeProps(size, props)}>
          <polygon
            points="3,3.5 7.8,6.5 3,9.5"
            fill="currentColor"
            stroke="none"
          />
          <path d="M9.6 4.5H13.5M9.6 8H13.5M3.2 12H13.5" />
        </svg>
      );
    case 'simulator':
      return (
        <svg {...strokeProps(size, props)}>
          <path d="M2.25 11.25C4.2 11.25 4.8 4.75 7.2 4.75C9.6 4.75 10.2 9.5 13.75 6.2" />
          <path d="M2.25 13.5H13.75" />
          <circle
            cx="7.2"
            cy="4.75"
            r="1.2"
            fill="currentColor"
            stroke="none"
          />
        </svg>
      );
    case 'diagram':
      return (
        <svg {...strokeProps(size, props)}>
          <rect x="5.75" y="2" width="4.5" height="3.2" rx="0.9" />
          <rect x="2" y="10.8" width="4.5" height="3.2" rx="0.9" />
          <rect x="9.5" y="10.8" width="4.5" height="3.2" rx="0.9" />
          <path d="M8 5.2V8H4.25V10.8M8 8H11.75V10.8" />
        </svg>
      );
    case 'compare':
      return (
        <svg {...strokeProps(size, props)}>
          <rect x="2.25" y="2.75" width="4.75" height="10.5" rx="1" />
          <rect x="9" y="2.75" width="4.75" height="10.5" rx="1" />
          <path d="M4 5.75H5.25M10.75 5.75H12M4 8.5H5.25M10.75 8.5H12" />
        </svg>
      );
    case 'quiz':
      return (
        <svg {...strokeProps(size, props)}>
          <rect x="2.5" y="2.5" width="11" height="11" rx="2" />
          <path d="M5.4 8.2L7.2 10L10.8 6.1" />
        </svg>
      );
  }
}

export function StudioMarkIcon({ size = 13, ...props }: IconProps) {
  return (
    <svg {...strokeProps(size, props)}>
      <rect x="2.25" y="2.25" width="4.75" height="4.75" rx="1" />
      <rect x="9" y="2.25" width="4.75" height="4.75" rx="1" />
      <rect x="2.25" y="9" width="4.75" height="4.75" rx="1" />
      <path d="M11.35 9.2V13.55M9.2 11.35H13.55" />
    </svg>
  );
}

export function ChevronDownSvg({ size = 12, ...props }: IconProps) {
  return (
    <svg {...strokeProps(size, props)}>
      <path d="M4.25 6.25L8 10L11.75 6.25" />
    </svg>
  );
}

export function CheckSvg({ size = 12, ...props }: IconProps) {
  return (
    <svg {...strokeProps(size, props)}>
      <path d="M3.25 8.25L6.25 11.25L12.75 4.75" />
    </svg>
  );
}

export function MoreSvg({ size = 16, ...props }: IconProps) {
  return (
    <svg {...strokeProps(size, props)} stroke="none" fill="currentColor">
      <circle cx="3" cy="8" r="1.25" />
      <circle cx="8" cy="8" r="1.25" />
      <circle cx="13" cy="8" r="1.25" />
    </svg>
  );
}

export function AdjustSvg({ size = 15, ...props }: IconProps) {
  return (
    <svg {...strokeProps(size, props)}>
      <path d="M2 5h2m3.5 0H14M2 11h6.5m3.5 0h2" />
      <circle cx="5.75" cy="5" r="1.75" />
      <circle cx="10.25" cy="11" r="1.75" />
    </svg>
  );
}

export function FullscreenSvg({
  exit,
  size = 15,
  ...props
}: IconProps & { exit: boolean }) {
  return (
    <svg {...strokeProps(size, props)}>
      <path
        d={
          exit
            ? 'M5.5 2v3.5H2M10.5 2v3.5H14M5.5 14v-3.5H2M10.5 14v-3.5H14'
            : 'M2 5.5V2h3.5M14 5.5V2h-3.5M2 10.5V14h3.5M14 10.5V14h-3.5'
        }
      />
    </svg>
  );
}

export function CloseSvg({ size = 12, ...props }: IconProps) {
  return (
    <svg {...strokeProps(size, props)}>
      <path d="M4.25 4.25L11.75 11.75M11.75 4.25L4.25 11.75" />
    </svg>
  );
}

export function LayersSvg({ size = 12, ...props }: IconProps) {
  return (
    <svg {...strokeProps(size, props)}>
      <path d="M8 2.6L13.5 5.6L8 8.6L2.5 5.6L8 2.6Z" />
      <path d="M2.5 8.4L8 11.4L13.5 8.4" />
      <path d="M2.5 11L8 14L13.5 11" />
    </svg>
  );
}

export function SectionListSvg({ size = 12, ...props }: IconProps) {
  return (
    <svg {...strokeProps(size, props)}>
      <path d="M3 4.25H13M3 8H10.5M3 11.75H8.5" />
    </svg>
  );
}

export function RefreshSvg({ size = 12, ...props }: IconProps) {
  return (
    <svg {...strokeProps(size, props)}>
      <path d="M13 8A5 5 0 1 1 11.55 4.45M13 2.75V5.5H10.25" />
    </svg>
  );
}

export function TrashSvg({ size = 12, ...props }: IconProps) {
  return (
    <svg {...strokeProps(size, props)}>
      <path d="M3.25 4.5H12.75M5.75 4.5V3.1C5.75 2.75 6 2.5 6.35 2.5H9.65C10 2.5 10.25 2.75 10.25 3.1V4.5" />
      <path d="M4.5 4.5L5.1 12.6C5.15 13.1 5.55 13.5 6.05 13.5H9.95C10.45 13.5 10.85 13.1 10.9 12.6L11.5 4.5" />
    </svg>
  );
}
