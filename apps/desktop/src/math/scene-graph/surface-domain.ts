import type { MathObjectDomain } from './math-scene-types';

export type SurfaceBoundary = NonNullable<MathObjectDomain['surfaceBoundary']>;
export const DEFAULT_SURFACE_RADIUS = 5;
// Keep off-axis rim samples just inside the analytic disk. A few ulps of
// outward roundoff would turn sqrt(R² - x² - y²) into NaN along the edge.
export const DISK_WARP_INSET = 1 - 4 * Number.EPSILON;
export const MAX_SURFACE_SAMPLES = 192;

export function defaultSurfaceDomain(
  domain?: MathObjectDomain,
): MathObjectDomain {
  if (domain) return { surfaceBoundary: 'custom', ...domain };
  return {
    surfaceBoundary: 'disk',
    min: -DEFAULT_SURFACE_RADIUS,
    max: DEFAULT_SURFACE_RADIUS,
    min2: -DEFAULT_SURFACE_RADIUS,
    max2: DEFAULT_SURFACE_RADIUS,
    samples: 96,
  };
}

// Old scenes had no boundary mode. Only upgrade the original factory rectangle.
export function surfaceBoundary(domain: MathObjectDomain): SurfaceBoundary {
  if (domain.surfaceBoundary) return domain.surfaceBoundary;
  return domain.min === -5 &&
    domain.max === 5 &&
    domain.min2 === -3.5 &&
    domain.max2 === 3.5
    ? 'disk'
    : 'custom';
}

export function setSurfaceBoundary(
  domain: MathObjectDomain,
  mode: SurfaceBoundary,
  radius = Math.max(
    Math.abs(domain.min),
    Math.abs(domain.max),
    Math.abs(domain.min2 ?? 0),
    Math.abs(domain.max2 ?? 0),
  ) || DEFAULT_SURFACE_RADIUS,
): MathObjectDomain {
  if (mode === 'custom') {
    const [min, max, min2, max2] = domain.customBounds ?? [
      domain.min,
      domain.max,
      domain.min2 ?? domain.min,
      domain.max2 ?? domain.max,
    ];
    return {
      min,
      max,
      min2,
      max2,
      samples: domain.samples,
      surfaceBoundary: mode,
    };
  }
  const customBounds =
    surfaceBoundary(domain) === 'custom'
      ? ([
          domain.min,
          domain.max,
          domain.min2 ?? domain.min,
          domain.max2 ?? domain.max,
        ] as const)
      : undefined;
  return {
    surfaceBoundary: mode,
    min: -radius,
    max: radius,
    min2: -radius,
    max2: radius,
    samples: domain.samples,
    customBounds: customBounds ? [...customBounds] : domain.customBounds,
  };
}

export function surfaceResolution(domain: MathObjectDomain) {
  // Even subdivisions guarantee a vertex at the origin on both symmetric domains.
  const samples = Math.max(
    16,
    Math.min(MAX_SURFACE_SAMPLES, Math.round(domain.samples || 96)),
  );
  return domain.surfaceBoundary === 'disk' ||
    domain.surfaceBoundary === 'square'
    ? samples + (samples % 2)
    : samples;
}

export function resolveSurfaceDomain(domain: MathObjectDomain) {
  const mode = surfaceBoundary(domain);
  const bounds = mode === 'custom' ? domain : setSurfaceBoundary(domain, mode);
  return {
    ...bounds,
    surfaceBoundary: mode,
    samples: surfaceResolution(bounds),
  };
}
