/**
 * Seamind Unified Theme Engine 2.0 (Single Source of Truth)
 *
 * All 13 workspaces, shell chrome, modals, reading surfaces, syntax renderers,
 * and visualizations bind to the 5-layer semantic CSS custom properties emitted
 * by this module:
 *  1. Surface Elevation Ladder (L0 Rail -> L5 Elevated + Reading Paper)
 *  2. Dual-Track Accents (Solid for calm primary CTAs, Ink for crisp text/links)
 *  3. Desaturated Semantic Statuses (Info / Success / Warning / Danger / Romance)
 *  4. Editorial Content & Prose Tokens (`--ui-prose-*`)
 *  5. Syntax & DataViz Tokens (`--ui-syntax-*`, `--ui-viz-1..6`)
 */

export type LegacyThemeMode = 'light' | 'dark' | 'navy' | 'purple';

export type SurfaceBaseId =
  'light' | 'paper' | 'graphite' | 'teal' | 'navy' | 'purple';

export type AccentPaletteId =
  'teal' | 'crimson' | 'rose' | 'amber' | 'sky' | 'violet';

export type ThemePresetId =
  | 'light'
  | 'ivory'
  | 'sky'
  | 'dark'
  | 'amber'
  | 'rose'
  | 'teal'
  | 'navy'
  | 'purple';

export type ReadingPaperId = 'theme' | 'ivory' | 'sepia' | 'charcoal';

export interface ThemePaletteConfig {
  /** Active preset id, or 'custom' when base/accent/hex is customized */
  presetId: ThemePresetId | 'custom';
  baseId: SurfaceBaseId;
  accentId: AccentPaletteId;
  readingPaper?: ReadingPaperId;
  customAccentHex?: string;
  customBgHex?: string;
  customSurfaceHex?: string;
}

export interface ColorScale {
  readonly 50: string;
  readonly 100: string;
  readonly 200: string;
  readonly 300: string;
  readonly 400: string;
  readonly 500: string;
  readonly 600: string;
  readonly 700: string;
  readonly 800: string;
  readonly 900: string;
}

/** Curated 50-900 scales matching the design swatch library */
export const COLOR_SCALES: Record<
  'crimson' | 'graphite' | 'rose' | 'amber' | 'sky' | 'teal',
  ColorScale
> = {
  crimson: {
    50: '#FEF2F2',
    100: '#FEE2E2',
    200: '#FECACA',
    300: '#FCA5A5',
    400: '#F87171',
    500: '#EF4444',
    600: '#DC2626',
    700: '#B91C1C',
    800: '#991B1B',
    900: '#7F1D1D',
  },
  graphite: {
    50: '#F8F7F4',
    100: '#ECEBE8',
    200: '#D9D7D4',
    300: '#BFBBB8',
    400: '#A3A19F',
    500: '#878683',
    600: '#6D6C69',
    700: '#535250',
    800: '#3B3A38',
    900: '#1F1F1C',
  },
  rose: {
    50: '#FFF1F6',
    100: '#FFE4EE',
    200: '#FFC9DC',
    300: '#F9A3C0',
    400: '#E85D8B',
    500: '#D94B7C',
    600: '#BE3A68',
    700: '#9E2F56',
    800: '#7D2444',
    900: '#5B1A31',
  },
  amber: {
    50: '#FFFBEB',
    100: '#FEF3C7',
    200: '#FDE68A',
    300: '#FCD34D',
    400: '#F59E0B',
    500: '#D97706',
    600: '#B45309',
    700: '#92400E',
    800: '#78350F',
    900: '#451A03',
  },
  sky: {
    50: '#F0F8FF',
    100: '#DDEFFD',
    200: '#BDE3FA',
    300: '#95D1F6',
    400: '#6FBDED',
    500: '#4DA3E2',
    600: '#3A88CD',
    700: '#2D73B4',
    800: '#235B94',
    900: '#1A426F',
  },
  teal: {
    50: '#F0FDFA',
    100: '#CCFBF1',
    200: '#99F6E4',
    300: '#5EEAD4',
    400: '#2DD4BF',
    500: '#14B8A6',
    600: '#0F766E',
    700: '#115E59',
    800: '#16383C',
    900: '#0F272A',
  },
};

export interface SurfaceBaseDefinition {
  id: SurfaceBaseId;
  label: string;
  shortLabel: string;
  colorScheme: 'light' | 'dark';
  legacyTheme: LegacyThemeMode;
  swatchBg: string;
  swatchSidebar: string;
  /** L0: deepest frame, primary rail, statusbar */
  railBg: string;
  /** L1: app shell backdrop, recessed tab strip */
  appBg: string;
  /** L2: secondary tree/list sidebars, cell headers */
  sidebarBg: string;
  /** L3: active workspace canvas */
  canvasBg: string;
  /** L3R: default long-form reading surface */
  readingBg: string;
  /** L3.5: subtle recessed containers */
  subtleBg: string;
  /** L4: cards, callouts, notebook sheets, table headers */
  cardBg: string;
  /** L5: popovers, dialogs, floating menus */
  elevatedBg: string;
  /** Sunken input / code well */
  inputBg: string;
  overlayBg: string;
  inkPrimary: string;
  inkSecondary: string;
  inkMuted: string;
  borderSubtle: string;
  borderDefault: string;
  borderStrong: string;
  hoverBg: string;
  scrollbarSlider: string;
  scrollbarHover: string;
  scrollbarActive: string;
}

export const SURFACE_BASES: readonly SurfaceBaseDefinition[] = [
  {
    id: 'light',
    label: '浅白纯净',
    shortLabel: '浅白',
    colorScheme: 'light',
    legacyTheme: 'light',
    swatchBg: '#FFFFFF',
    swatchSidebar: '#F0F2F5',
    railBg: '#F0F2F5',
    appBg: '#F5F7FA',
    sidebarBg: '#F8F9FB',
    canvasBg: '#FFFFFF',
    readingBg: '#FCFCFB',
    subtleBg: '#F1F4F8',
    cardBg: '#FFFFFF',
    elevatedBg: '#FFFFFF',
    inputBg: '#FFFFFF',
    overlayBg: 'rgba(15, 23, 42, 0.4)',
    inkPrimary: '#111827',
    inkSecondary: '#374151',
    inkMuted: '#5C6776',
    borderSubtle: '#E8ECEF',
    borderDefault: '#D6DDE4',
    borderStrong: '#B5C0CC',
    hoverBg: 'rgba(15, 23, 42, 0.05)',
    scrollbarSlider: 'rgba(100, 116, 139, 0.26)',
    scrollbarHover: 'rgba(100, 116, 139, 0.44)',
    scrollbarActive: 'rgba(100, 116, 139, 0.62)',
  },
  {
    id: 'paper',
    label: '暖纸书卷',
    shortLabel: '暖纸',
    colorScheme: 'light',
    legacyTheme: 'light',
    swatchBg: '#FAF8F4',
    swatchSidebar: '#EAE7E0',
    railBg: '#EAE7E0',
    appBg: '#F1EEE8',
    sidebarBg: '#F4F2EC',
    canvasBg: '#FAF8F4',
    readingBg: '#FBF9F3',
    subtleBg: '#ECE8E0',
    cardBg: '#FEFDFB',
    elevatedBg: '#FFFFFF',
    inputBg: '#FFFFFF',
    overlayBg: 'rgba(31, 30, 26, 0.42)',
    inkPrimary: '#1F1E1A',
    inkSecondary: '#45423B',
    inkMuted: '#68645B',
    borderSubtle: '#E6E2DA',
    borderDefault: '#D6D1C7',
    borderStrong: '#B8B2A6',
    hoverBg: 'rgba(31, 30, 26, 0.05)',
    scrollbarSlider: 'rgba(104, 100, 91, 0.26)',
    scrollbarHover: 'rgba(83, 80, 72, 0.44)',
    scrollbarActive: 'rgba(60, 58, 52, 0.62)',
  },
  {
    id: 'graphite',
    label: '暖石墨炭',
    shortLabel: '石墨',
    colorScheme: 'dark',
    legacyTheme: 'dark',
    swatchBg: '#20201D',
    swatchSidebar: '#121210',
    railBg: '#121210',
    appBg: '#171715',
    sidebarBg: '#1B1B18',
    canvasBg: '#20201D',
    readingBg: '#21211E',
    subtleBg: '#242420',
    cardBg: '#262622',
    elevatedBg: '#2E2E2A',
    inputBg: '#151513',
    overlayBg: 'rgba(0, 0, 0, 0.66)',
    inkPrimary: '#EDEBE6',
    inkSecondary: '#C4C1B9',
    inkMuted: '#95928A',
    borderSubtle: '#2B2B27',
    borderDefault: '#3A3934',
    borderStrong: '#52504A',
    hoverBg: 'rgba(248, 246, 240, 0.06)',
    scrollbarSlider: 'rgba(163, 160, 152, 0.24)',
    scrollbarHover: 'rgba(191, 187, 178, 0.42)',
    scrollbarActive: 'rgba(217, 214, 206, 0.6)',
  },
  {
    id: 'teal',
    label: '松烟深青',
    shortLabel: '深青',
    colorScheme: 'dark',
    legacyTheme: 'dark',
    swatchBg: '#183034',
    swatchSidebar: '#0C1A1D',
    railBg: '#0C1A1D',
    appBg: '#102225',
    sidebarBg: '#14292D',
    canvasBg: '#183034',
    readingBg: '#172D31',
    subtleBg: '#1B3439',
    cardBg: '#1E383D',
    elevatedBg: '#254349',
    inputBg: '#0E1E21',
    overlayBg: 'rgba(4, 14, 16, 0.7)',
    inkPrimary: '#E8F4F2',
    inkSecondary: '#B6D2CE',
    inkMuted: '#88ADA8',
    borderSubtle: '#213D42',
    borderDefault: '#2B4E54',
    borderStrong: '#3D6970',
    hoverBg: 'rgba(164, 224, 214, 0.075)',
    scrollbarSlider: 'rgba(136, 173, 168, 0.26)',
    scrollbarHover: 'rgba(164, 208, 202, 0.44)',
    scrollbarActive: 'rgba(192, 232, 226, 0.62)',
  },
  {
    id: 'navy',
    label: '午夜深海',
    shortLabel: '深海',
    colorScheme: 'dark',
    legacyTheme: 'navy',
    swatchBg: '#17243D',
    swatchSidebar: '#0B1220',
    railBg: '#0B1220',
    appBg: '#0F182A',
    sidebarBg: '#131F35',
    canvasBg: '#17243D',
    readingBg: '#162238',
    subtleBg: '#1A2945',
    cardBg: '#1D2C49',
    elevatedBg: '#243658',
    inputBg: '#0D1524',
    overlayBg: 'rgba(4, 8, 20, 0.72)',
    inkPrimary: '#E6EFFB',
    inkSecondary: '#B4C8E4',
    inkMuted: '#8BA6C9',
    borderSubtle: '#1E304F',
    borderDefault: '#294066',
    borderStrong: '#3A588A',
    hoverBg: 'rgba(138, 184, 238, 0.08)',
    scrollbarSlider: 'rgba(139, 166, 201, 0.26)',
    scrollbarHover: 'rgba(168, 196, 232, 0.44)',
    scrollbarActive: 'rgba(196, 220, 248, 0.62)',
  },
  {
    id: 'purple',
    label: '暮紫星砚',
    shortLabel: '暮紫',
    colorScheme: 'dark',
    legacyTheme: 'purple',
    swatchBg: '#211D35',
    swatchSidebar: '#12101C',
    railBg: '#12101C',
    appBg: '#171425',
    sidebarBg: '#1C182D',
    canvasBg: '#211D35',
    readingBg: '#201C32',
    subtleBg: '#24203B',
    cardBg: '#282341',
    elevatedBg: '#312B4F',
    inputBg: '#141120',
    overlayBg: 'rgba(8, 5, 18, 0.72)',
    inkPrimary: '#EFEAF9',
    inkSecondary: '#C6BAE0',
    inkMuted: '#9B8EBD',
    borderSubtle: '#2B2547',
    borderDefault: '#39325C',
    borderStrong: '#50467E',
    hoverBg: 'rgba(180, 156, 255, 0.085)',
    scrollbarSlider: 'rgba(155, 142, 189, 0.26)',
    scrollbarHover: 'rgba(184, 170, 220, 0.44)',
    scrollbarActive: 'rgba(210, 198, 245, 0.62)',
  },
];

export interface AccentPaletteDefinition {
  id: AccentPaletteId;
  label: string;
  enName: string;
  swatch: string;
  /** Light scheme foreground / link / border */
  lightAccent: string;
  lightHover: string;
  lightActive: string;
  /** Light scheme solid button fill */
  lightSolid: string;
  lightSolidHover: string;
  lightSolidActive: string;
  /** Dark scheme foreground / link / border (AAA legible) */
  darkAccent: string;
  darkHover: string;
  darkActive: string;
  /** Dark scheme calm mid-luminance solid CTA fill (WCAG AA+ with light text) */
  darkSolid: string;
  darkSolidHover: string;
  darkSolidActive: string;
}

export const ACCENT_PALETTES: readonly AccentPaletteDefinition[] = [
  {
    id: 'teal',
    label: '青瓷',
    enName: 'Teal',
    swatch: '#167B6E',
    lightAccent: '#0F766E',
    lightHover: '#115E59',
    lightActive: '#0C4F4A',
    lightSolid: '#0F766E',
    lightSolidHover: '#115E59',
    lightSolidActive: '#0C4F4A',
    darkAccent: '#58D5C2',
    darkHover: '#7CE4D4',
    darkActive: '#3BC2AE',
    darkSolid: '#167B6E',
    darkSolidHover: '#1B8D7E',
    darkSolidActive: '#12685D',
  },
  {
    id: 'sky',
    label: '天空蓝',
    enName: 'Sky',
    swatch: '#256EB5',
    lightAccent: '#246DB2',
    lightHover: '#1D5B96',
    lightActive: '#16497A',
    lightSolid: '#246DB2',
    lightSolidHover: '#1D5B96',
    lightSolidActive: '#16497A',
    darkAccent: '#6DB8F2',
    darkHover: '#92CCF7',
    darkActive: '#4FA3E5',
    darkSolid: '#256EB5',
    darkSolidHover: '#2E7ECA',
    darkSolidActive: '#1E5D9B',
  },
  {
    id: 'amber',
    label: '琥珀',
    enName: 'Amber',
    swatch: '#C47A16',
    lightAccent: '#A35E08',
    lightHover: '#8A4E06',
    lightActive: '#703F04',
    lightSolid: '#A35E08',
    lightSolidHover: '#8A4E06',
    lightSolidActive: '#703F04',
    darkAccent: '#F0B34A',
    darkHover: '#F6C873',
    darkActive: '#DF9D2D',
    darkSolid: '#A86209',
    darkSolidHover: '#BD700E',
    darkSolidActive: '#8F5207',
  },
  {
    id: 'crimson',
    label: '绯红',
    enName: 'Crimson',
    swatch: '#C43434',
    lightAccent: '#C42B2B',
    lightHover: '#A42121',
    lightActive: '#861B1B',
    lightSolid: '#C42B2B',
    lightSolidHover: '#A42121',
    lightSolidActive: '#861B1B',
    darkAccent: '#F27C7C',
    darkHover: '#F8A0A0',
    darkActive: '#E25E5E',
    darkSolid: '#C43434',
    darkSolidHover: '#D44242',
    darkSolidActive: '#A92A2A',
  },
  {
    id: 'rose',
    label: '玫瑰',
    enName: 'Rose',
    swatch: '#B53864',
    lightAccent: '#B3325F',
    lightHover: '#96284F',
    lightActive: '#7A1F3F',
    lightSolid: '#B3325F',
    lightSolidHover: '#96284F',
    lightSolidActive: '#7A1F3F',
    darkAccent: '#EC78A1',
    darkHover: '#F59BB9',
    darkActive: '#DC5B88',
    darkSolid: '#B53864',
    darkSolidHover: '#C74473',
    darkSolidActive: '#9B2E55',
  },
  {
    id: 'violet',
    label: '暮紫',
    enName: 'Violet',
    swatch: '#6C50CF',
    lightAccent: '#6645D4',
    lightHover: '#5435BC',
    lightActive: '#4428A1',
    lightSolid: '#6645D4',
    lightSolidHover: '#5435BC',
    lightSolidActive: '#4428A1',
    darkAccent: '#B49CFF',
    darkHover: '#CCB9FF',
    darkActive: '#9B7EF5',
    darkSolid: '#6C50CF',
    darkSolidHover: '#7B60DC',
    darkSolidActive: '#5B40B8',
  },
];

export interface ThemePresetDefinition {
  id: ThemePresetId;
  label: string;
  subtitle: string;
  group: 'light' | 'neutral-dark' | 'immersive-dark';
  baseId: SurfaceBaseId;
  accentId: AccentPaletteId;
}

export const THEME_PRESETS: readonly ThemePresetDefinition[] = [
  {
    id: 'light',
    label: '浅色纯净',
    subtitle: 'Light',
    group: 'light',
    baseId: 'light',
    accentId: 'teal',
  },
  {
    id: 'ivory',
    label: '暖纸青瓷',
    subtitle: 'Ivory',
    group: 'light',
    baseId: 'paper',
    accentId: 'teal',
  },
  {
    id: 'sky',
    label: '晴空暖纸',
    subtitle: 'Sky',
    group: 'light',
    baseId: 'paper',
    accentId: 'sky',
  },
  {
    id: 'dark',
    label: '暖石墨',
    subtitle: 'Graphite',
    group: 'neutral-dark',
    baseId: 'graphite',
    accentId: 'teal',
  },
  {
    id: 'amber',
    label: '暖炭琥珀',
    subtitle: 'Amber',
    group: 'neutral-dark',
    baseId: 'graphite',
    accentId: 'amber',
  },
  {
    id: 'rose',
    label: '丝绒玫瑰',
    subtitle: 'Rose',
    group: 'neutral-dark',
    baseId: 'graphite',
    accentId: 'rose',
  },
  {
    id: 'teal',
    label: '松烟深青',
    subtitle: 'Pine',
    group: 'immersive-dark',
    baseId: 'teal',
    accentId: 'teal',
  },
  {
    id: 'navy',
    label: '午夜深海',
    subtitle: 'Navy',
    group: 'immersive-dark',
    baseId: 'navy',
    accentId: 'sky',
  },
  {
    id: 'purple',
    label: '暮紫星砚',
    subtitle: 'Dusk',
    group: 'immersive-dark',
    baseId: 'purple',
    accentId: 'violet',
  },
];

export interface ReadingPaperOption {
  id: ReadingPaperId;
  label: string;
  swatch: string;
}

export const READING_PAPER_OPTIONS: readonly ReadingPaperOption[] = [
  { id: 'theme', label: '随主题', swatch: 'transparent' },
  { id: 'ivory', label: '暖象牙', swatch: '#FBF9F4' },
  { id: 'sepia', label: '羊皮纸', swatch: '#F4ECD8' },
  { id: 'charcoal', label: '护眼墨', swatch: '#1E1E1B' },
];

export const THEME_PALETTE_STORAGE_KEY = 'seamind.theme-palette.v1';

export function normalizeHex(input?: string | null): string | undefined {
  if (!input) return undefined;
  const trimmed = input.trim();
  const short = /^#([0-9a-fA-F]{3})$/.exec(trimmed);
  if (short) {
    const [r, g, b] = short[1].split('');
    return `#${r}${r}${g}${g}${b}${b}`.toUpperCase();
  }
  if (/^#[0-9a-fA-F]{6}$/.test(trimmed)) {
    return trimmed.toUpperCase();
  }
  return undefined;
}

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const r = Number.parseInt(clean.slice(0, 2), 16) || 0;
  const g = Number.parseInt(clean.slice(2, 4), 16) || 0;
  const b = Number.parseInt(clean.slice(4, 6), 16) || 0;
  return [r, g, b];
}

export function hexToRgba(hex: string, alpha: number): string {
  const [r, g, b] = hexToRgb(hex);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function clampByte(n: number): number {
  return Math.max(0, Math.min(255, Math.round(n)));
}

function rgbToHex(r: number, g: number, b: number): string {
  return `#${clampByte(r).toString(16).padStart(2, '0')}${clampByte(g)
    .toString(16)
    .padStart(
      2,
      '0',
    )}${clampByte(b).toString(16).padStart(2, '0')}`.toUpperCase();
}

export function mixHex(hexA: string, hexB: string, weightB: number): string {
  const [r1, g1, b1] = hexToRgb(hexA);
  const [r2, g2, b2] = hexToRgb(hexB);
  const w = Math.max(0, Math.min(1, weightB));
  return rgbToHex(r1 + (r2 - r1) * w, g1 + (g2 - g1) * w, b1 + (b2 - b1) * w);
}

/** WCAG 2.1 relative luminance in [0, 1] */
export function relativeLuminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex).map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG 2.1 contrast ratio in [1, 21] */
export function contrastRatio(hexA: string, hexB: string): number {
  const l1 = relativeLuminance(hexA);
  const l2 = relativeLuminance(hexB);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

export function isLightHex(hex: string): boolean {
  return relativeLuminance(hex) > 0.36;
}

export function pickReadableOnColor(
  bgHex: string,
  darkInk = '#121210',
  lightInk = '#FFFFFF',
): string {
  return contrastRatio(bgHex, lightInk) >= contrastRatio(bgHex, darkInk)
    ? lightInk
    : darkInk;
}

export function getSurfaceBase(id: SurfaceBaseId): SurfaceBaseDefinition {
  return SURFACE_BASES.find((b) => b.id === id) ?? SURFACE_BASES[2];
}

export function getAccentPalette(id: AccentPaletteId): AccentPaletteDefinition {
  return ACCENT_PALETTES.find((a) => a.id === id) ?? ACCENT_PALETTES[0];
}

export function getThemePreset(id: ThemePresetId): ThemePresetDefinition {
  return THEME_PRESETS.find((p) => p.id === id) ?? THEME_PRESETS[3];
}

export function configFromPreset(presetId: ThemePresetId): ThemePaletteConfig {
  const preset = getThemePreset(presetId);
  return {
    presetId: preset.id,
    baseId: preset.baseId,
    accentId: preset.accentId,
    readingPaper: 'theme',
  };
}

export function configFromLegacyTheme(
  legacyTheme: LegacyThemeMode,
): ThemePaletteConfig {
  if (legacyTheme === 'light') return configFromPreset('light');
  if (legacyTheme === 'navy') return configFromPreset('navy');
  if (legacyTheme === 'purple') return configFromPreset('purple');
  return configFromPreset('dark');
}

export function findMatchingPresetId(
  baseId: SurfaceBaseId,
  accentId: AccentPaletteId,
  hasCustomHex: boolean,
): ThemePresetId | 'custom' {
  if (hasCustomHex) return 'custom';
  const match = THEME_PRESETS.find(
    (p) => p.baseId === baseId && p.accentId === accentId,
  );
  return match ? match.id : 'custom';
}

export interface ResolvedThemeTokens {
  config: ThemePaletteConfig;
  colorScheme: 'light' | 'dark';
  legacyTheme: LegacyThemeMode;
  cssVars: Record<string, string>;
}

function deriveCustomSolid(customAccent: string, isDark: boolean): string {
  const lum = relativeLuminance(customAccent);
  if (isDark && lum > 0.24) {
    // Calm overly neon custom accents for large solid buttons in dark mode
    return mixHex(customAccent, '#000000', 0.36);
  }
  return customAccent;
}

function resolveProseLayer(
  paper: ReadingPaperId,
  base: SurfaceBaseDefinition,
  readingBg: string,
  cardBg: string,
  elevatedBg: string,
  accentInk: string,
) {
  if (paper === 'ivory') {
    return {
      bg: '#FBF9F4',
      heading: '#1B1A16',
      ink: '#2C2A25',
      muted: '#615D54',
      link: '#0E6B64',
      border: '#E4DFD4',
      quoteBg: '#F4F0E7',
      quoteBorder: '#C7BFB0',
      codeBg: '#F0ECE2',
      codeInk: '#1F4F4A',
      codeBorder: '#DED7C9',
      preBg: '#F5F2EA',
      tableHead: '#F1EDE3',
      tableStripe: 'rgba(31, 30, 26, 0.024)',
      tableHover: 'rgba(31, 30, 26, 0.045)',
      tableBorder: '#E2DDD1',
    };
  }
  if (paper === 'sepia') {
    return {
      bg: '#F4ECD8',
      heading: '#2B2116',
      ink: '#3C2F21',
      muted: '#6B5A46',
      link: '#8C4826',
      border: '#DDD0B6',
      quoteBg: '#ECE2CA',
      quoteBorder: '#C0AE8E',
      codeBg: '#E9DFC6',
      codeInk: '#6B381D',
      codeBorder: '#D4C5A6',
      preBg: '#EFE6D0',
      tableHead: '#EAE0C8',
      tableStripe: 'rgba(60, 47, 33, 0.03)',
      tableHover: 'rgba(60, 47, 33, 0.06)',
      tableBorder: '#D8C9AC',
    };
  }
  if (paper === 'charcoal') {
    const darkLink = base.colorScheme === 'dark' ? accentInk : '#58D5C2';
    return {
      bg: '#1E1E1B',
      heading: '#F2F0EA',
      ink: '#DEDBD3',
      muted: '#A39F96',
      link: darkLink,
      border: '#32312C',
      quoteBg: '#242420',
      quoteBorder: '#4B4942',
      codeBg: '#2A2A25',
      codeInk: darkLink,
      codeBorder: '#3C3B35',
      preBg: '#161614',
      tableHead: '#272723',
      tableStripe: 'rgba(255, 255, 255, 0.022)',
      tableHover: 'rgba(255, 255, 255, 0.048)',
      tableBorder: '#33322D',
    };
  }

  const isDark = base.colorScheme === 'dark';
  return {
    bg: readingBg,
    heading: isDark
      ? mixHex(base.inkPrimary, '#FFFFFF', 0.25)
      : base.inkPrimary,
    ink: isDark
      ? mixHex(base.inkPrimary, base.inkSecondary, 0.28)
      : base.inkPrimary,
    muted: isDark
      ? mixHex(base.inkSecondary, base.inkMuted, 0.45)
      : base.inkMuted,
    link: accentInk,
    border: base.borderSubtle,
    quoteBg: isDark
      ? mixHex(readingBg, elevatedBg, 0.48)
      : mixHex(readingBg, base.subtleBg, 0.72),
    quoteBorder: base.borderStrong,
    codeBg: isDark
      ? mixHex(cardBg, accentInk, 0.09)
      : mixHex(base.subtleBg, accentInk, 0.06),
    codeInk: isDark
      ? mixHex(base.inkPrimary, accentInk, 0.55)
      : mixHex(base.inkPrimary, accentInk, 0.72),
    codeBorder: isDark
      ? mixHex(base.borderDefault, accentInk, 0.22)
      : mixHex(base.borderDefault, accentInk, 0.18),
    preBg: isDark
      ? mixHex(readingBg, '#000000', 0.26)
      : mixHex(readingBg, base.subtleBg, 0.8),
    tableHead: isDark ? cardBg : base.subtleBg,
    tableStripe: isDark
      ? 'rgba(255, 255, 255, 0.022)'
      : 'rgba(15, 23, 42, 0.022)',
    tableHover: isDark
      ? 'rgba(255, 255, 255, 0.048)'
      : 'rgba(15, 23, 42, 0.042)',
    tableBorder: base.borderSubtle,
  };
}

function resolveSyntaxLayer(
  base: SurfaceBaseDefinition,
  inputBg: string,
  accentInk: string,
) {
  const isDark = base.colorScheme === 'dark';
  if (!isDark) {
    return {
      bg: base.id === 'paper' ? '#F5F2EB' : '#F6F8FA',
      fg: base.inkPrimary,
      gutter: base.inkMuted,
      gutterActive: base.inkPrimary,
      kw: '#B44234',
      fn: '#1F64A6',
      str: '#22744D',
      num: '#A6620C',
      type: '#0F766E',
      cmt: '#7A828C',
      op: '#475569',
      prop: '#6645D4',
    };
  }
  return {
    bg: inputBg,
    fg: base.inkPrimary,
    gutter: mixHex(base.inkMuted, inputBg, 0.28),
    gutterActive: base.inkPrimary,
    kw: '#E38B78',
    fn: '#7CC0F2',
    str: '#84CFA3',
    num: '#E8B76D',
    type: accentInk,
    cmt: base.inkMuted,
    op: base.inkSecondary,
    prop: '#C4A8F8',
  };
}

export function resolveThemeTokens(
  config: ThemePaletteConfig,
): ResolvedThemeTokens {
  const base = getSurfaceBase(config.baseId);
  const accentDef = getAccentPalette(config.accentId);
  const isDark = base.colorScheme === 'dark';
  const paper: ReadingPaperId = config.readingPaper ?? 'theme';

  const customBg = normalizeHex(config.customBgHex);
  const customSurface = normalizeHex(config.customSurfaceHex);
  const customAccent = normalizeHex(config.customAccentHex);

  const appBg = customBg ?? base.appBg;
  const railBg = customBg
    ? mixHex(customBg, '#000000', isDark ? 0.22 : 0.035)
    : base.railBg;
  const sidebarBg = customBg
    ? mixHex(customBg, isDark ? '#FFFFFF' : '#FFFFFF', isDark ? 0.03 : 0.35)
    : base.sidebarBg;
  const canvasBg =
    customSurface ??
    (customBg
      ? mixHex(customBg, '#FFFFFF', isDark ? 0.055 : 0.72)
      : base.canvasBg);
  const readingBg = customSurface ?? base.readingBg;
  const subtleBg = customSurface
    ? mixHex(
        customSurface,
        isDark ? '#FFFFFF' : '#000000',
        isDark ? 0.035 : 0.035,
      )
    : base.subtleBg;
  const cardBg = customSurface
    ? mixHex(customSurface, '#FFFFFF', isDark ? 0.045 : 0.3)
    : base.cardBg;
  const elevatedBg = customSurface
    ? mixHex(customSurface, '#FFFFFF', isDark ? 0.095 : 0.6)
    : customBg
      ? mixHex(customBg, '#FFFFFF', isDark ? 0.12 : 0.9)
      : base.elevatedBg;
  const inputBg = customBg
    ? mixHex(customBg, isDark ? '#000000' : '#FFFFFF', isDark ? 0.15 : 0.9)
    : base.inputBg;

  /* Dual-Track Accents */
  const accentInk =
    customAccent ?? (isDark ? accentDef.darkAccent : accentDef.lightAccent);
  const accentInkHover = customAccent
    ? mixHex(customAccent, isDark ? '#FFFFFF' : '#000000', 0.16)
    : isDark
      ? accentDef.darkHover
      : accentDef.lightHover;
  const accentActive = customAccent
    ? mixHex(customAccent, '#000000', 0.14)
    : isDark
      ? accentDef.darkActive
      : accentDef.lightActive;

  const accentSolid = customAccent
    ? deriveCustomSolid(customAccent, isDark)
    : isDark
      ? accentDef.darkSolid
      : accentDef.lightSolid;
  const accentSolidHover = customAccent
    ? mixHex(accentSolid, isDark ? '#FFFFFF' : '#000000', 0.12)
    : isDark
      ? accentDef.darkSolidHover
      : accentDef.lightSolidHover;
  const accentSolidActive = customAccent
    ? mixHex(accentSolid, '#000000', 0.12)
    : isDark
      ? accentDef.darkSolidActive
      : accentDef.lightSolidActive;
  const accentSolidOn = pickReadableOnColor(accentSolid, '#121210', '#FFFFFF');
  const accentOn = pickReadableOnColor(accentInk, '#121210', '#FFFFFF');

  const accentSoft = hexToRgba(accentInk, isDark ? 0.12 : 0.1);
  const accentRing = hexToRgba(accentInk, isDark ? 0.34 : 0.26);
  const badgeBg = hexToRgba(accentInk, isDark ? 0.12 : 0.09);
  const badgeBorder = hexToRgba(accentInk, isDark ? 0.28 : 0.22);

  /* Desaturated Harmonious Semantic Statuses */
  const danger = isDark ? '#E87676' : '#C42B2B';
  const warning = isDark ? '#E7B052' : '#A86209';
  const info = isDark ? '#6AA9E9' : '#246DB2';
  const romance = isDark ? '#E67AA1' : '#B3325F';
  const success = isDark ? '#5EC48B' : '#197D4F';

  const prose = resolveProseLayer(
    paper,
    base,
    readingBg,
    cardBg,
    elevatedBg,
    accentInk,
  );
  const syntax = resolveSyntaxLayer(base, inputBg, accentInk);

  const viz = isDark
    ? ['#58D5C2', '#6DB8F2', '#E8B76D', '#EC78A1', '#B49CFF', '#7AD49D']
    : ['#0F766E', '#256EB5', '#B4690E', '#B83764', '#6B4AD9', '#1E7F53'];

  const cssVars: Record<string, string> = {
    /* 1. Unified Semantic Surface Ladder (L0 -> L5 + Reading) */
    '--ui-surface-app': appBg,
    '--ui-surface-rail': railBg,
    '--ui-surface-sidebar': sidebarBg,
    '--ui-surface-canvas': canvasBg,
    '--ui-surface-reading': readingBg,
    '--ui-surface-elevated': elevatedBg,
    '--ui-surface-subtle': subtleBg,
    '--ui-surface-card': cardBg,
    '--ui-surface-input': inputBg,
    '--ui-surface-hover': base.hoverBg,
    '--ui-surface-active': accentSoft,
    '--ui-surface-overlay': base.overlayBg,

    /* 2. Unified Semantic Ink Ladder */
    '--ui-ink-primary': base.inkPrimary,
    '--ui-ink-secondary': base.inkSecondary,
    '--ui-ink-muted': base.inkMuted,
    '--ui-ink-inverse': accentOn,

    /* 3. Unified Semantic Border Ladder */
    '--ui-border-subtle': base.borderSubtle,
    '--ui-border-default': base.borderDefault,
    '--ui-border-strong': base.borderStrong,

    /* 4. Dual-Track Accents (Ink vs Calm Solid) */
    '--ui-accent-primary': accentInk,
    '--ui-accent-hover': accentInkHover,
    '--ui-accent-active': accentActive,
    '--ui-accent-ink': accentInk,
    '--ui-accent-ink-hover': accentInkHover,
    '--ui-accent-solid': accentSolid,
    '--ui-accent-solid-hover': accentSolidHover,
    '--ui-accent-solid-active': accentSolidActive,
    '--ui-accent-solid-on': accentSolidOn,
    '--ui-accent-soft': accentSoft,
    '--ui-accent-ring': accentRing,
    '--ui-accent-on': accentOn,

    /* 5. Harmonious Semantic Statuses */
    '--ui-danger': danger,
    '--ui-danger-soft': hexToRgba(danger, isDark ? 0.14 : 0.09),
    '--ui-danger-border': hexToRgba(danger, isDark ? 0.3 : 0.24),
    '--ui-warning': warning,
    '--ui-warning-soft': hexToRgba(warning, isDark ? 0.14 : 0.1),
    '--ui-warning-border': hexToRgba(warning, isDark ? 0.3 : 0.24),
    '--ui-info': info,
    '--ui-info-soft': hexToRgba(info, isDark ? 0.14 : 0.1),
    '--ui-info-border': hexToRgba(info, isDark ? 0.3 : 0.24),
    '--ui-romance': romance,
    '--ui-romance-soft': hexToRgba(romance, isDark ? 0.14 : 0.1),
    '--ui-romance-border': hexToRgba(romance, isDark ? 0.3 : 0.24),
    '--ui-success': success,
    '--ui-success-soft': hexToRgba(success, isDark ? 0.14 : 0.09),
    '--ui-success-border': hexToRgba(success, isDark ? 0.3 : 0.24),

    /* 6. Editorial Content & Prose Tokens */
    '--ui-prose-bg': prose.bg,
    '--ui-prose-heading': prose.heading,
    '--ui-prose-ink': prose.ink,
    '--ui-prose-muted': prose.muted,
    '--ui-prose-link': prose.link,
    '--ui-prose-link-underline': hexToRgba(prose.link, 0.38),
    '--ui-prose-border': prose.border,
    '--ui-prose-quote-bg': prose.quoteBg,
    '--ui-prose-quote-border': prose.quoteBorder,
    '--ui-prose-code-bg': prose.codeBg,
    '--ui-prose-code-ink': prose.codeInk,
    '--ui-prose-code-border': prose.codeBorder,
    '--ui-prose-pre-bg': prose.preBg,
    '--ui-prose-table-head': prose.tableHead,
    '--ui-prose-table-stripe': prose.tableStripe,
    '--ui-prose-table-hover': prose.tableHover,
    '--ui-prose-table-border': prose.tableBorder,

    /* 7. Syntax Highlighting & Terminal Tokens */
    '--ui-syntax-bg': syntax.bg,
    '--ui-syntax-fg': syntax.fg,
    '--ui-syntax-gutter': syntax.gutter,
    '--ui-syntax-gutter-active': syntax.gutterActive,
    '--ui-syntax-kw': syntax.kw,
    '--ui-syntax-fn': syntax.fn,
    '--ui-syntax-str': syntax.str,
    '--ui-syntax-num': syntax.num,
    '--ui-syntax-type': syntax.type,
    '--ui-syntax-cmt': syntax.cmt,
    '--ui-syntax-op': syntax.op,
    '--ui-syntax-prop': syntax.prop,

    /* 8. DataViz & Mindmap Curated Sequence */
    '--ui-viz-1': viz[0],
    '--ui-viz-2': viz[1],
    '--ui-viz-3': viz[2],
    '--ui-viz-4': viz[3],
    '--ui-viz-5': viz[4],
    '--ui-viz-6': viz[5],

    /* Elevation Shadows & Subtle Rim */
    '--ui-card-rim': isDark
      ? 'inset 0 1px 0 rgba(255, 255, 255, 0.035)'
      : 'none',
    '--ui-shadow-sm': isDark
      ? '0 2px 8px rgba(0, 0, 0, 0.32)'
      : '0 2px 6px rgba(15, 23, 42, 0.06)',
    '--ui-shadow-md': isDark
      ? '0 10px 28px rgba(0, 0, 0, 0.46)'
      : '0 8px 24px rgba(15, 23, 42, 0.11)',
    '--ui-shadow-lg': isDark
      ? '0 20px 48px rgba(0, 0, 0, 0.62)'
      : '0 18px 42px rgba(15, 23, 42, 0.16)',

    /* Legacy Token Aliases (so ALL existing components inherit automatically) */
    '--bg': appBg,
    '--panel': canvasBg,
    '--panel-elevated': elevatedBg,
    '--card-bg': cardBg,
    '--input-bg': inputBg,
    '--input-border': base.borderDefault,
    '--reading': prose.bg,
    '--line': base.borderDefault,
    '--line-strong': base.borderStrong,
    '--ink': base.inkPrimary,
    '--muted': base.inkMuted,
    '--accent': accentInk,
    '--accent-hover': accentInkHover,
    '--accent-active': accentActive,
    '--accent-soft': accentSoft,
    '--hover-bg': base.hoverBg,
    '--active-bg': accentSoft,
    '--badge-bg': badgeBg,
    '--badge-border': badgeBorder,
    '--badge-text': accentInk,
    '--mark': warning,
    '--scrollbar-slider': base.scrollbarSlider,
    '--scrollbar-slider-hover': base.scrollbarHover,
    '--scrollbar-slider-active': base.scrollbarActive,
  };

  return {
    config: { ...config, readingPaper: paper },
    colorScheme: base.colorScheme,
    legacyTheme: base.legacyTheme,
    cssVars,
  };
}

export function loadThemePaletteConfig(
  fallbackLegacyTheme: LegacyThemeMode,
): ThemePaletteConfig {
  try {
    const raw = localStorage.getItem(THEME_PALETTE_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<ThemePaletteConfig>;
      const validBase = SURFACE_BASES.some((b) => b.id === parsed.baseId)
        ? (parsed.baseId as SurfaceBaseId)
        : null;
      const validAccent = ACCENT_PALETTES.some((a) => a.id === parsed.accentId)
        ? (parsed.accentId as AccentPaletteId)
        : null;
      if (validBase && validAccent) {
        const customAccentHex = normalizeHex(parsed.customAccentHex);
        const customBgHex = normalizeHex(parsed.customBgHex);
        const customSurfaceHex = normalizeHex(parsed.customSurfaceHex);
        const validPaper = READING_PAPER_OPTIONS.some(
          (p) => p.id === parsed.readingPaper,
        )
          ? (parsed.readingPaper as ReadingPaperId)
          : 'theme';
        const hasCustom = Boolean(
          customAccentHex || customBgHex || customSurfaceHex,
        );
        const presetId =
          parsed.presetId === 'custom'
            ? 'custom'
            : THEME_PRESETS.some((p) => p.id === parsed.presetId) && !hasCustom
              ? (parsed.presetId as ThemePresetId)
              : findMatchingPresetId(validBase, validAccent, hasCustom);
        return {
          presetId,
          baseId: validBase,
          accentId: validAccent,
          readingPaper: validPaper,
          ...(customAccentHex ? { customAccentHex } : {}),
          ...(customBgHex ? { customBgHex } : {}),
          ...(customSurfaceHex ? { customSurfaceHex } : {}),
        };
      }
    }
  } catch {
    // fallback below
  }
  return configFromLegacyTheme(fallbackLegacyTheme);
}

export function saveThemePaletteConfig(config: ThemePaletteConfig): void {
  try {
    localStorage.setItem(THEME_PALETTE_STORAGE_KEY, JSON.stringify(config));
  } catch {
    // ignore storage errors
  }
}

export const THEME_PALETTE_CHANGED_EVENT = 'seamind:theme-palette-changed';

export function applyThemePaletteToDocument(
  config: ThemePaletteConfig,
): ResolvedThemeTokens {
  const resolved = resolveThemeTokens(config);
  if (typeof document !== 'undefined' && document.documentElement) {
    const root = document.documentElement;
    root.dataset.theme = resolved.legacyTheme;
    root.dataset.themePreset = resolved.config.presetId;
    root.dataset.themeBase = resolved.config.baseId;
    root.dataset.themeAccent = resolved.config.accentId;
    root.dataset.readingPaper = resolved.config.readingPaper ?? 'theme';
    root.style.colorScheme = resolved.colorScheme;
    for (const [key, value] of Object.entries(resolved.cssVars)) {
      root.style.setProperty(key, value);
    }
    if (typeof window !== 'undefined' && typeof CustomEvent === 'function') {
      window.dispatchEvent(
        new CustomEvent(THEME_PALETTE_CHANGED_EVENT, { detail: resolved }),
      );
    }
  }
  return resolved;
}

/**
 * Reads a live CSS custom property emitted by the Unified Theme Engine.
 * Safely returns `fallback` in headless/SSR/Node unit test environments.
 */
export function readLiveCssVar(name: string, fallback: string): string {
  if (typeof document === 'undefined' || !document.documentElement) {
    return fallback;
  }
  const inline = document.documentElement.style.getPropertyValue(name).trim();
  if (inline) return inline;
  if (typeof getComputedStyle === 'function') {
    const computed = getComputedStyle(document.documentElement)
      .getPropertyValue(name)
      .trim();
    if (computed) return computed;
  }
  return fallback;
}
