/**
 * Bookcloth palette & physical geometry helpers for the 3D Bookshelf and Folio 3D Hardcover Reader.
 * Produces restrained, literary bookbinding colors (cloth/linen/buckram) and organic thickness/height.
 */

export interface BookclothPalette {
  /** Primary cloth cover / spine hex color */
  cloth: string;
  /** Darker shaded edge for spine curvature & binding groove */
  clothDeep: string;
  /** Subtle shoulder highlight */
  clothLight: string;
  /** High-contrast spine typography / foil ink */
  ink: string;
  /** Secondary muted label ink */
  inkMuted: string;
  /** Decorative gold/silver binding band tint */
  foil: string;
  /** Secondary accent tone for editorial belly-band & cartouche plaque */
  bandAccent?: string;
  /** True when the cloth is light archival linen (adjusts plaque & shadow contrast) */
  isLight?: boolean;
}

export type BookBindingVariant =
  'classic-ribbed' | 'cartouche' | 'editorial-split' | 'minimal-buckram';

export type BookshelfCabinetMaterial =
  'walnut' | 'oak' | 'bauhaus' | 'midnight';
export type BookshelfDisplayMode = 'showcase' | 'compact';
export type BookshelfSpotlightFilter =
  'all' | 'reading' | 'annotated' | 'exams' | 'completed';

export interface BookshelfSignalLike {
  key: string;
  progressPercent: number;
  pageNumber?: number;
  updatedAt: number;
  lastReadAt?: number;
  hasCover?: boolean;
  annotationCount?: number;
  hasNote?: boolean;
  examCount?: number;
  dueExamCount?: number;
}

export type ShowcaseCuratorRole =
  'reading' | 'annotated' | 'due-exam' | 'completed' | 'featured';

export interface CuratedShowcaseEntry<T extends BookshelfSignalLike> {
  item: T;
  role: ShowcaseCuratorRole;
}

export type TierShowcaseSlipVariant = 'side' | 'foot';

export interface CuratedTierShelfLayout<T extends BookshelfSignalLike> {
  standing: T[];
  stacked: T[];
  showcases: CuratedShowcaseEntry<T>[];
  slipVariant: TierShowcaseSlipVariant;
  showCatalogCard: boolean;
}

export function normalizeCabinetMaterial(
  raw: string | null | undefined,
): BookshelfCabinetMaterial {
  if (raw === 'oak' || raw === 'bauhaus' || raw === 'midnight') return raw;
  if (raw === 'obsidian') return 'midnight';
  return 'walnut';
}

export function isBookActivelyReading(item: {
  progressPercent: number;
  pageNumber?: number;
}): boolean {
  return (
    (item.progressPercent > 0 && item.progressPercent < 98) ||
    (item.pageNumber ?? 0) > 1
  );
}

export function isBookCompleted(item: { progressPercent: number }): boolean {
  return item.progressPercent >= 98;
}

export function computeStickyTabCount(annotationCount = 0): number {
  if (!Number.isFinite(annotationCount) || annotationCount <= 0) return 0;
  if (annotationCount <= 2) return 1;
  if (annotationCount <= 7) return 2;
  return 3;
}

export function matchesShelfSpotlight(
  item: BookshelfSignalLike,
  filter: BookshelfSpotlightFilter,
): boolean {
  switch (filter) {
    case 'all':
      return true;
    case 'reading':
      return isBookActivelyReading(item);
    case 'annotated':
      return (item.annotationCount ?? 0) > 0 || Boolean(item.hasNote);
    case 'exams':
      return (item.examCount ?? 0) > 0;
    case 'completed':
      return isBookCompleted(item);
  }
}

export interface TierCatalogStats {
  total: number;
  readingCount: number;
  completedCount: number;
  totalAnnotations: number;
  noteCount: number;
  totalExams: number;
  dueExams: number;
  avgProgress: number;
}

export function computeTierCatalogStats(
  items: readonly BookshelfSignalLike[],
): TierCatalogStats {
  let readingCount = 0;
  let completedCount = 0;
  let totalAnnotations = 0;
  let noteCount = 0;
  let totalExams = 0;
  let dueExams = 0;
  let progressSum = 0;

  for (const item of items) {
    if (isBookCompleted(item)) completedCount += 1;
    else if (isBookActivelyReading(item)) readingCount += 1;
    totalAnnotations += Math.max(0, item.annotationCount ?? 0);
    if (item.hasNote) noteCount += 1;
    totalExams += Math.max(0, item.examCount ?? 0);
    dueExams += Math.max(0, item.dueExamCount ?? 0);
    progressSum += Math.max(0, Math.min(100, item.progressPercent));
  }

  return {
    total: items.length,
    readingCount,
    completedCount,
    totalAnnotations,
    noteCount,
    totalExams,
    dueExams,
    avgProgress: items.length ? Math.round(progressSum / items.length) : 0,
  };
}

/**
 * Splits a shelf tier into upright standing spines, an optional scholarly horizontal
 * book stack (2-3 completed or archival volumes resting flat beside the bookend),
 * and an optional right-hand face-out showcase book.
 */
export function partitionTierShelfLayout<T extends BookshelfSignalLike>(
  items: readonly T[],
  displayMode: BookshelfDisplayMode,
): {
  standing: T[];
  stacked: T[];
  showcase: T | null;
} {
  if (displayMode === 'compact' || items.length < 2) {
    return { standing: [...items], stacked: [], showcase: null };
  }

  const showcase = pickTierShowcaseItem(items);
  const rest = showcase
    ? items.filter((item) => item.key !== showcase.key)
    : [...items];

  const completedRest = rest.filter((item) => isBookCompleted(item));
  const dormantRest = rest.filter(
    (item) => !isBookCompleted(item) && !isBookActivelyReading(item),
  );

  let stackDesired = 0;
  if (rest.length >= 8) {
    stackDesired = 3;
  } else if (rest.length >= 5) {
    stackDesired = 2;
  } else if (rest.length >= 3 && completedRest.length >= 2) {
    stackDesired = 2;
  }

  if (stackDesired === 0) {
    return { standing: rest, stacked: [], showcase };
  }

  const stackCandidates: T[] = [];
  const pickedKeys = new Set<string>();
  const tryPush = (candidate: T) => {
    if (stackCandidates.length >= stackDesired) return;
    if (pickedKeys.has(candidate.key)) return;
    // Always preserve at least 1 upright standing book (3+ on larger shelves)
    const minStanding = rest.length >= 5 ? 3 : 1;
    if (rest.length - (stackCandidates.length + 1) < minStanding) return;
    pickedKeys.add(candidate.key);
    stackCandidates.push(candidate);
  };

  for (const item of completedRest) tryPush(item);
  for (const item of dormantRest) tryPush(item);

  // Need at least 2 volumes to form an authentic horizontal book stack
  if (stackCandidates.length < 2) {
    return { standing: rest, stacked: [], showcase };
  }

  const standing = rest.filter((item) => !pickedKeys.has(item.key));
  return { standing, stacked: stackCandidates, showcase };
}

function getEffectiveRecency(item: BookshelfSignalLike): number {
  return Math.max(item.lastReadAt ?? 0, item.updatedAt ?? 0);
}

function resolveShowcaseRole(
  item: BookshelfSignalLike,
  preferred?: ShowcaseCuratorRole,
): ShowcaseCuratorRole {
  if (preferred === 'reading' && isBookActivelyReading(item)) {
    return 'reading';
  }
  if ((item.dueExamCount ?? 0) > 0) {
    return 'due-exam';
  }
  if (
    preferred === 'annotated' &&
    ((item.annotationCount ?? 0) > 0 || Boolean(item.hasNote))
  ) {
    return 'annotated';
  }
  if (preferred === 'completed' && isBookCompleted(item)) {
    return 'completed';
  }
  if (isBookActivelyReading(item)) return 'reading';
  if ((item.annotationCount ?? 0) > 0 || Boolean(item.hasNote)) {
    return 'annotated';
  }
  if (isBookCompleted(item)) return 'completed';
  return 'featured';
}

/**
 * Curates a Tsutaya-style bookstore shelf tier: balances upright cloth spines,
 * optional horizontal archival stack, catalog card, and 1-3 face-out showcase covers
 * with real reading slips calibrated to the live bay width so sparse shelves feel
 * intentional and dense shelves never overcrowd.
 */
export function curateTierShelfLayout<T extends BookshelfSignalLike>(
  items: readonly T[],
  displayMode: BookshelfDisplayMode,
  options?: { bayWidthPx?: number },
): CuratedTierShelfLayout<T> {
  if (displayMode === 'compact' || items.length === 0) {
    return {
      standing: [...items],
      stacked: [],
      showcases: [],
      slipVariant: 'foot',
      showCatalogCard: false,
    };
  }

  const bayWidth = Math.max(520, options?.bayWidthPx ?? 1280);
  const AVG_SPINE_PX = 45;
  const BOOKEND_PX = 28;
  const STACK_PX = 172;
  const CATALOG_PX = 160;
  const SLIP_SIDE_UNIT_PX = 240;
  const SLIP_FOOT_UNIT_PX = 152;
  const FLOOR_GAP_PX = 30;

  const maxSlotsByWidth = bayWidth >= 1120 ? 3 : bayWidth >= 760 ? 2 : 1;

  let desiredShowcases = 1;
  if (items.length === 1) {
    desiredShowcases = 1;
  } else if (items.length === 2) {
    desiredShowcases = bayWidth >= 920 ? 2 : 1;
  } else if (items.length <= 4) {
    desiredShowcases = Math.min(2, maxSlotsByWidth);
  } else {
    desiredShowcases = 1;
    for (let k = maxSlotsByWidth; k >= 1; k -= 1) {
      const rem = items.length - k;
      if (rem < 2) continue;
      const needed =
        rem * AVG_SPINE_PX + BOOKEND_PX + FLOOR_GAP_PX + k * SLIP_SIDE_UNIT_PX;
      if (needed <= bayWidth + 40) {
        desiredShowcases = k;
        break;
      }
      const neededCompact =
        rem * AVG_SPINE_PX + BOOKEND_PX + FLOOR_GAP_PX + k * SLIP_FOOT_UNIT_PX;
      if (k <= 2 && neededCompact <= bayWidth + 20) {
        desiredShowcases = k;
        break;
      }
    }
  }

  const pickedKeys = new Set<string>();
  const showcases: CuratedShowcaseEntry<T>[] = [];
  const takeCandidate = (
    pool: readonly T[],
    scoreFn: (item: T) => number,
    preferredRole?: ShowcaseCuratorRole,
  ) => {
    let best: T | null = null;
    let bestScore = -Infinity;
    for (const item of pool) {
      if (pickedKeys.has(item.key)) continue;
      const score = scoreFn(item);
      if (score > bestScore) {
        bestScore = score;
        best = item;
      }
    }
    if (!best) return;
    pickedKeys.add(best.key);
    showcases.push({
      item: best,
      role: resolveShowcaseRole(best, preferredRole),
    });
  };

  // Slot 1: primary active reading book (most recently read), else cover-rich recent book
  takeCandidate(
    items,
    (item) => {
      const activeBonus = isBookActivelyReading(item) ? 1e15 : 0;
      const coverBonus = item.hasCover ? 1e13 : 0;
      return activeBonus + coverBonus + getEffectiveRecency(item);
    },
    'reading',
  );

  // Slot 2: richest study-signal book (due exams / annotations / companion note), else next active/cover book
  if (showcases.length < desiredShowcases) {
    takeCandidate(
      items,
      (item) => {
        const studyWeight =
          (item.dueExamCount ?? 0) * 12 +
          (item.annotationCount ?? 0) * 3 +
          (item.hasNote ? 8 : 0) +
          (item.examCount ?? 0) * 2;
        const studyTier = studyWeight > 0 ? 1e15 + studyWeight * 1e11 : 0;
        const activeTier = isBookActivelyReading(item) ? 5e14 : 0;
        const coverBonus = item.hasCover ? 1e13 : 0;
        return studyTier + activeTier + coverBonus + getEffectiveRecency(item);
      },
      'annotated',
    );
  }

  // Slot 3: distinct curatorial pick (due exam, completed volume, or visual cover pick)
  if (showcases.length < desiredShowcases) {
    takeCandidate(
      items,
      (item) => {
        const dueTier = (item.dueExamCount ?? 0) > 0 ? 2e15 : 0;
        const doneTier = isBookCompleted(item) ? 1e15 : 0;
        const coverTier = item.hasCover ? 6e14 : 0;
        const progressTier =
          Math.max(0, Math.min(100, item.progressPercent)) * 1e10;
        return (
          dueTier +
          doneTier +
          coverTier +
          progressTier +
          getEffectiveRecency(item)
        );
      },
      'featured',
    );
  }

  const rest = items.filter((item) => !pickedKeys.has(item.key));

  // Decide side vs foot Reading Slip based on real horizontal budget
  const baseStandingW =
    rest.length > 0 ? rest.length * AVG_SPINE_PX + BOOKEND_PX : 0;
  const sideGalleryW = showcases.length * SLIP_SIDE_UNIT_PX;
  const slipVariant: TierShowcaseSlipVariant =
    baseStandingW + FLOOR_GAP_PX + sideGalleryW <= bayWidth + 32
      ? 'side'
      : 'foot';
  const galleryUnitW =
    slipVariant === 'side' ? SLIP_SIDE_UNIT_PX : SLIP_FOOT_UNIT_PX;
  const galleryW = showcases.length * galleryUnitW;

  // Optional 2-book horizontal stack when shelf has completed/dormant surplus AND room to breathe
  const stacked: T[] = [];
  if (rest.length >= 5) {
    const completedOrDormant = [
      ...rest.filter((item) => isBookCompleted(item)),
      ...rest.filter(
        (item) => !isBookCompleted(item) && !isBookActivelyReading(item),
      ),
    ];
    const standingAfterStackW =
      (rest.length - 2) * AVG_SPINE_PX + BOOKEND_PX + STACK_PX;
    if (
      completedOrDormant.length >= 2 &&
      standingAfterStackW + FLOOR_GAP_PX + galleryW <= bayWidth
    ) {
      stacked.push(completedOrDormant[0], completedOrDormant[1]);
    }
  }

  const stackedKeys = new Set(stacked.map((item) => item.key));
  const standing = rest.filter((item) => !stackedKeys.has(item.key));
  const leftClusterW =
    (standing.length > 0 ? standing.length * AVG_SPINE_PX + BOOKEND_PX : 0) +
    (stacked.length > 0 ? STACK_PX : 0);
  const showCatalogCard =
    items.length >= 1 &&
    leftClusterW + CATALOG_PX + FLOOR_GAP_PX + galleryW <= bayWidth + 24;

  return {
    standing,
    stacked,
    showcases,
    slipVariant,
    showCatalogCard,
  };
}

export function formatReadingSlipSnippet(
  raw: string | null | undefined,
  maxChars = 34,
): string {
  const cleaned = (raw ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^[「“"'`]+|[」”"'`]+$/g, '')
    .trim();
  if (!cleaned) return '';
  if (cleaned.length <= maxChars) return cleaned;
  return `${cleaned.slice(0, Math.max(8, maxChars - 1)).trimEnd()}…`;
}

export const LITERARY_CLOTH_PALETTES: readonly BookclothPalette[] = [
  {
    cloth: '#2b3656',
    clothDeep: '#1a2238',
    clothLight: '#3f4d78',
    ink: '#f0eadf',
    inkMuted: 'rgba(240, 234, 223, 0.68)',
    foil: '#d2b068',
    bandAccent: '#1b243b',
  },
  {
    cloth: '#5a2934',
    clothDeep: '#3a1720',
    clothLight: '#753946',
    ink: '#f4ede3',
    inkMuted: 'rgba(244, 237, 227, 0.68)',
    foil: '#dcb670',
    bandAccent: '#3d1922',
  },
  {
    cloth: '#244136',
    clothDeep: '#162b23',
    clothLight: '#345a4c',
    ink: '#eef0e8',
    inkMuted: 'rgba(238, 240, 232, 0.68)',
    foil: '#d3b572',
    bandAccent: '#182f26',
  },
  {
    cloth: '#4b3629',
    clothDeep: '#312219',
    clothLight: '#654a39',
    ink: '#f3ece2',
    inkMuted: 'rgba(243, 236, 226, 0.68)',
    foil: '#d8b26a',
    bandAccent: '#35241b',
  },
  {
    cloth: '#2a333f',
    clothDeep: '#1b212a',
    clothLight: '#3d4a5a',
    ink: '#eceff3',
    inkMuted: 'rgba(236, 239, 243, 0.66)',
    foil: '#c4cad2',
    bandAccent: '#1f2731',
  },
  {
    cloth: '#22424d',
    clothDeep: '#152c34',
    clothLight: '#325a68',
    ink: '#edf2f0',
    inkMuted: 'rgba(237, 242, 240, 0.68)',
    foil: '#d4ba7e',
    bandAccent: '#18323b',
  },
  {
    cloth: '#673d2c',
    clothDeep: '#45281c',
    clothLight: '#82513d',
    ink: '#f5eee5',
    inkMuted: 'rgba(245, 238, 229, 0.68)',
    foil: '#ddba76',
    bandAccent: '#4a2b1f',
  },
  {
    cloth: '#3d3354',
    clothDeep: '#272038',
    clothLight: '#544771',
    ink: '#f1edf6',
    inkMuted: 'rgba(241, 237, 246, 0.68)',
    foil: '#d4b878',
    bandAccent: '#2b233e',
  },
  {
    cloth: '#3c452d',
    clothDeep: '#272d1c',
    clothLight: '#525e3e',
    ink: '#f0efe6',
    inkMuted: 'rgba(240, 239, 230, 0.68)',
    foil: '#d6ba78',
    bandAccent: '#2a311f',
  },
  {
    cloth: '#bfb4a0',
    clothDeep: '#9e927d',
    clothLight: '#cfc5b4',
    ink: '#2b231b',
    inkMuted: 'rgba(43, 35, 27, 0.64)',
    foil: '#8f6c38',
    bandAccent: '#3a2f25',
    isLight: true,
  },
];

const BINDING_VARIANTS: readonly BookBindingVariant[] = [
  'classic-ribbed',
  'cartouche',
  'editorial-split',
  'minimal-buckram',
];

export function selectBookBindingVariant(key: string): BookBindingVariant {
  // Mix hash bits so variant distribution is orthogonal to cloth palette index
  const mixed = hashBookKey(`binding::${key}`);
  return BINDING_VARIANTS[mixed % BINDING_VARIANTS.length];
}

/**
 * Cleans trailing trial/distribution tags from raw book filenames for refined spine display
 * while preserving the meaningful title start (full title remains in tooltip & hover card).
 */
export function formatSpineDisplayTitle(rawTitle: string): string {
  const cleaned = rawTitle
    .replace(
      /\s*[（(][^）)]*(?:z-?lib|epub\s*trial|trial|ocr|扫描|文字版|高清)[^）)]*[）)]/gi,
      '',
    )
    .replace(/\s{2,}/g, ' ')
    .trim();
  return cleaned || rawTitle.trim();
}

export function computeSpineFontSizePx(
  title: string,
  thicknessPx: number,
  heightPx: number,
): number {
  const len = title.length;
  let size = thicknessPx >= 46 ? 12.2 : thicknessPx >= 38 ? 11.4 : 10.6;
  const usableHeight = Math.max(120, heightPx - 54);
  if (len * size * 0.92 > usableHeight) {
    size = Math.max(
      9.8,
      Math.min(size, usableHeight / Math.max(10, len * 0.92)),
    );
  }
  return Math.round(size * 10) / 10;
}

/**
 * Picks the best book on a shelf tier to stand face-out in Bookstore Showcase mode:
 * prefers the most recently read in-progress book, falling back to the most recently updated book.
 */
export function pickTierShowcaseItem<
  T extends {
    key: string;
    progressPercent: number;
    pageNumber?: number;
    updatedAt: number;
  },
>(items: readonly T[]): T | null {
  if (items.length < 2) return null;
  let bestActive: T | null = null;
  let bestRecent: T | null = null;
  for (const item of items) {
    const isReading =
      (item.progressPercent > 0 && item.progressPercent < 98) ||
      (item.pageNumber ?? 0) > 1;
    if (isReading) {
      if (!bestActive || item.updatedAt > bestActive.updatedAt) {
        bestActive = item;
      }
    }
    if (!bestRecent || item.updatedAt > bestRecent.updatedAt) {
      bestRecent = item;
    }
  }
  return bestActive ?? bestRecent;
}

export function hashBookKey(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function fallbackClothPalette(key: string): BookclothPalette {
  const idx = hashBookKey(key) % LITERARY_CLOTH_PALETTES.length;
  return LITERARY_CLOTH_PALETTES[idx];
}

export interface BookPhysicalMetrics {
  /** Spine thickness in CSS px (30..56) */
  thicknessPx: number;
  /** Standing book height in CSS px (208..236) */
  heightPx: number;
  /** Subtle deterministic lean / organic shelf rhythm */
  coverWidthPx: number;
}

/**
 * Computes tactile standing book thickness and subtle organic height variation
 * from file size & key so slim essays and thick textbooks feel physically distinct.
 */
export function computeBookPhysicalMetrics(
  fileSize: number,
  key: string,
  kind: 'epub' | 'pdf',
): BookPhysicalMetrics {
  const safeBytes = Math.max(
    64 * 1024,
    Number.isFinite(fileSize) ? fileSize : 512 * 1024,
  );
  // PDFs are typically larger per page than EPUBs; normalize into comparable physical thickness
  const normalizedMb =
    (safeBytes / (1024 * 1024)) * (kind === 'pdf' ? 0.35 : 2.2);
  const logFactor = Math.log10(1 + normalizedMb * 3.5) / Math.log10(26);
  const thicknessPx = Math.round(30 + Math.max(0, Math.min(1, logFactor)) * 26);

  const hash = hashBookKey(key);
  const heightVariance = (hash % 29) - 14; // -14..+14 px organic shelf skyline
  const heightPx = 222 + heightVariance;
  const coverWidthPx = Math.round(heightPx * 0.69);

  return { thicknessPx, heightPx, coverWidthPx };
}

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === rn) h = (gn - bn) / d + (gn < bn ? 6 : 0);
  else if (max === gn) h = (bn - rn) / d + 2;
  else h = (rn - gn) / d + 4;
  return [h * 60, s, l];
}

function hslToHex(h: number, s: number, l: number): string {
  const hn = ((h % 360) + 360) % 360;
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((hn / 60) % 2) - 1));
  const m = l - c / 2;
  let r = 0;
  let g = 0;
  let b = 0;
  if (hn < 60) [r, g, b] = [c, x, 0];
  else if (hn < 120) [r, g, b] = [x, c, 0];
  else if (hn < 180) [r, g, b] = [0, c, x];
  else if (hn < 240) [r, g, b] = [0, x, c];
  else if (hn < 300) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  const toHex = (v: number) =>
    Math.round(Math.max(0, Math.min(255, (v + m) * 255)))
      .toString(16)
      .padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

/**
 * Calibrates any sampled RGB cover color into an authentic hardcover cloth palette
 * (avoids harsh neon spines while preserving recognizable cover identity).
 */
export function buildClothPaletteFromRgb(
  r: number,
  g: number,
  b: number,
): BookclothPalette {
  const [h, rawS, rawL] = rgbToHsl(r, g, b);
  // Calibrate bright/white covers into warm archival parchment linen (never glaring white plastic!)
  if (rawL > 0.72 && rawS < 0.36) {
    const warmHue = rawS < 0.1 ? 36 : h * 0.35 + 36 * 0.65;
    const s = Math.max(0.11, Math.min(0.19, rawS + 0.08));
    const l = 0.74;
    return {
      cloth: hslToHex(warmHue, s, l),
      clothDeep: hslToHex(warmHue, s + 0.03, l - 0.14),
      clothLight: hslToHex(warmHue, Math.max(0.08, s - 0.02), 0.81),
      ink: '#2a2219',
      inkMuted: 'rgba(42, 34, 25, 0.64)',
      foil: '#906e39',
      bandAccent: '#3c3127',
      isLight: true,
    };
  }
  const s = Math.max(0.17, Math.min(0.45, rawS * 0.8));
  const l = Math.max(0.2, Math.min(0.34, rawL * 0.74));
  return {
    cloth: hslToHex(h, s, l),
    clothDeep: hslToHex(h, s, Math.max(0.11, l - 0.09)),
    clothLight: hslToHex(h, s, Math.min(0.46, l + 0.09)),
    ink: '#f2ece2',
    inkMuted: 'rgba(242, 236, 226, 0.7)',
    foil: '#d6b672',
    bandAccent: hslToHex(h, Math.min(0.5, s + 0.06), Math.max(0.14, l - 0.07)),
    isLight: false,
  };
}

const sampledCoverCache = new Map<string, BookclothPalette>();

/**
 * Samples dominant hue from a cached cover data URL / image URL asynchronously,
 * caching results in memory so 3D shelf renders stay instant.
 */
export function sampleCoverClothPalette(
  imageUrl: string,
  fallbackKey: string,
): Promise<BookclothPalette> {
  const cached = sampledCoverCache.get(imageUrl);
  if (cached) return Promise.resolve(cached);

  return new Promise((resolve) => {
    if (typeof document === 'undefined' || typeof Image === 'undefined') {
      resolve(fallbackClothPalette(fallbackKey));
      return;
    }
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = 12;
        canvas.height = 16;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(fallbackClothPalette(fallbackKey));
          return;
        }
        ctx.drawImage(img, 0, 0, 12, 16);
        const data = ctx.getImageData(0, 0, 12, 16).data;
        let rSum = 0;
        let gSum = 0;
        let bSum = 0;
        let wSum = 0;
        for (let i = 0; i < data.length; i += 4) {
          const a = data[i + 3];
          if (a < 128) continue;
          const r = data[i];
          const g = data[i + 1];
          const b = data[i + 2];
          // Weight chromatic pixels slightly higher than pure white/black margins
          const sat = Math.max(r, g, b) - Math.min(r, g, b);
          const weight = 1 + sat / 64;
          rSum += r * weight;
          gSum += g * weight;
          bSum += b * weight;
          wSum += weight;
        }
        if (wSum <= 0) {
          resolve(fallbackClothPalette(fallbackKey));
          return;
        }
        const pal = buildClothPaletteFromRgb(
          rSum / wSum,
          gSum / wSum,
          bSum / wSum,
        );
        sampledCoverCache.set(imageUrl, pal);
        resolve(pal);
      } catch {
        resolve(fallbackClothPalette(fallbackKey));
      }
    };
    img.onerror = () => resolve(fallbackClothPalette(fallbackKey));
    img.src = imageUrl;
  });
}
