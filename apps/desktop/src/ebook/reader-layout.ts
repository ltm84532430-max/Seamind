export type EpubLayoutTier = 'compact' | 'single' | 'spread';

export interface EpubResponsiveLayout {
  tier: EpubLayoutTier;
  maxColumnCount: 1 | 2;
  maxInlineSizePx: number;
  gapPercent: number;
  marginHorizontalPx: number;
  marginVerticalPx: number;
  autoOverlayToc: boolean;
}

export interface FoliateLayoutTarget {
  isFixedLayout?: boolean;
  renderer?: {
    getAttribute(name: string): string | null;
    setAttribute(name: string, value: string): void;
  };
}

const COMPACT_THRESHOLD_PX = 540;
const SPREAD_THRESHOLD_PX = 960;
const HYSTERESIS_PX = 24;
const OVERLAY_TOC_THRESHOLD_PX = 920;

/**
 * Computes calm, editorial Foliate paginator geometry from the reader's live
 * container width. Uses hysteresis around breakpoints so split-pane resizing
 * never flickers abruptly between 1-column and 2-column spreads.
 */
export function computeEpubStageLayout(
  stageWidthPx: number,
  options?: {
    shellWidthPx?: number;
    isFixedLayout?: boolean;
    previousTier?: EpubLayoutTier | null;
  },
): EpubResponsiveLayout {
  const width =
    Number.isFinite(stageWidthPx) && stageWidthPx > 0 ? stageWidthPx : 800;
  const shellWidth =
    options?.shellWidthPx &&
    Number.isFinite(options.shellWidthPx) &&
    options.shellWidthPx > 0
      ? options.shellWidthPx
      : width;
  const prev = options?.previousTier ?? null;
  const isFixed = Boolean(options?.isFixedLayout);

  let tier: EpubLayoutTier;
  if (prev === 'spread') {
    tier =
      width < COMPACT_THRESHOLD_PX
        ? 'compact'
        : width < SPREAD_THRESHOLD_PX - HYSTERESIS_PX
          ? 'single'
          : 'spread';
  } else if (prev === 'compact') {
    tier =
      width >= SPREAD_THRESHOLD_PX
        ? 'spread'
        : width >= COMPACT_THRESHOLD_PX + HYSTERESIS_PX
          ? 'single'
          : 'compact';
  } else if (prev === 'single') {
    tier =
      width >= SPREAD_THRESHOLD_PX + HYSTERESIS_PX
        ? 'spread'
        : width < COMPACT_THRESHOLD_PX - HYSTERESIS_PX
          ? 'compact'
          : 'single';
  } else {
    tier =
      width < COMPACT_THRESHOLD_PX
        ? 'compact'
        : width < SPREAD_THRESHOLD_PX
          ? 'single'
          : 'spread';
  }

  const autoOverlayToc = shellWidth <= OVERLAY_TOC_THRESHOLD_PX;

  if (isFixed) {
    return {
      tier,
      maxColumnCount: tier === 'spread' ? 2 : 1,
      maxInlineSizePx: tier === 'compact' ? 520 : 760,
      gapPercent: 2,
      marginHorizontalPx: 12,
      marginVerticalPx: 12,
      autoOverlayToc,
    };
  }

  if (tier === 'compact') {
    return {
      tier,
      maxColumnCount: 1,
      maxInlineSizePx: 500,
      gapPercent: 3,
      marginHorizontalPx: 14,
      marginVerticalPx: 18,
      autoOverlayToc,
    };
  }

  if (tier === 'single') {
    return {
      tier,
      maxColumnCount: 1,
      maxInlineSizePx: 680,
      gapPercent: 5,
      marginHorizontalPx: 24,
      marginVerticalPx: 24,
      autoOverlayToc,
    };
  }

  return {
    tier: 'spread',
    maxColumnCount: 2,
    maxInlineSizePx: 740,
    gapPercent: 6,
    marginHorizontalPx: 36,
    marginVerticalPx: 30,
    autoOverlayToc,
  };
}

/**
 * Applies responsive layout attributes directly onto `<foliate-paginator>`
 * (`view.renderer`), only mutating attributes whose value actually changed
 * so Foliate does not run redundant synchronous column reflows.
 */
export function applyEpubResponsiveLayout(
  view: FoliateLayoutTarget | null | undefined,
  layout: EpubResponsiveLayout,
): boolean {
  const renderer = view?.renderer;
  if (!renderer) return false;
  const desired: ReadonlyArray<[string, string]> = [
    ['max-column-count', String(layout.maxColumnCount)],
    ['max-inline-size', `${layout.maxInlineSizePx}px`],
    ['gap', `${layout.gapPercent}%`],
    ['margin-left', `${layout.marginHorizontalPx}px`],
    ['margin-right', `${layout.marginHorizontalPx}px`],
    ['margin-top', `${layout.marginVerticalPx}px`],
    ['margin-bottom', `${layout.marginVerticalPx}px`],
  ];
  let changed = false;
  for (const [attr, value] of desired) {
    if (renderer.getAttribute(attr) !== value) {
      renderer.setAttribute(attr, value);
      changed = true;
    }
  }
  return changed;
}
