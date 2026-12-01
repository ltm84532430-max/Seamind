/**
 * Seamind Unified Theme Engine (Single Source of Truth)
 *
 * All 13 workspaces, shell chrome, modals, and UI primitives bind to the
 * semantic CSS custom properties emitted by this module (`--ui-*` plus legacy
 * aliases `--bg`, `--panel`, `--line`, `--ink`, `--muted`, `--accent`).
 *
 * Changing a preset, mixing any Surface Base x Accent Palette, or tweaking a
 * custom hex value recalculates and updates the entire application at once.
 */

export type LegacyThemeMode = 'light' | 'dark' | 'navy' | 'purple';

export type SurfaceBaseId =
  'light' | 'paper' | 'graphite' | 'teal' | 'navy' | 'purple';

export type AccentPaletteId =
  'teal' | 'crimson' | 'rose' | 'amber' | 'sky' | 'violet';

export type ThemePresetId =
  | 'light'
  | 'dark'
  | 'teal'
  | 'navy'
  | 'purple'
  | 'crimson'
  | 'rose'
  | 'amber'
  | 'sky';

export interface ThemePaletteConfig {
  /** Active preset id, or 'custom' when base/accent/hex is customized */
  presetId: ThemePresetId | 'custom';
  baseId: SurfaceBaseId;
  accentId: AccentPaletteId;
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

/** Exact curated 50-900 scales matching the design swatch library */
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
  appBg: string;
  railBg: string;
  sidebarBg: string;
  canvasBg: string;
  elevatedBg: string;
  subtleBg: string;
  cardBg: string;
  inputBg: string;
  readingBg: string;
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
    swatchSidebar: '#F1F4F6',
    appBg: '#F7F8F9',
    railBg: '#F1F4F6',
    sidebarBg: '#F5F7F9',
    canvasBg: '#FFFFFF',
    elevatedBg: '#FFFFFF',
    subtleBg: '#F2F4F7',
    cardBg: '#FFFFFF',
    inputBg: '#FFFFFF',
    readingBg: '#FCFCFA',
    overlayBg: 'rgba(15, 23, 42, 0.42)',
    inkPrimary: '#14171A',
    inkSecondary: '#334155',
    inkMuted: '#5E6B78',
    borderSubtle: '#E6E9ED',
    borderDefault: '#D7DDE4',
    borderStrong: '#B9C3CE',
    hoverBg: 'rgba(15, 23, 42, 0.055)',
    scrollbarSlider: 'rgba(100, 116, 139, 0.28)',
    scrollbarHover: 'rgba(100, 116, 139, 0.46)',
    scrollbarActive: 'rgba(100, 116, 139, 0.64)',
  },
  {
    id: 'paper',
    label: '暖纸石墨',
    shortLabel: '暖纸',
    colorScheme: 'light',
    legacyTheme: 'light',
    swatchBg: '#F8F7F4',
    swatchSidebar: '#ECEBE8',
    appBg: '#F3F2EE',
    railBg: '#ECEBE8',
    sidebarBg: '#F1F0EC',
    canvasBg: '#F8F7F4',
    elevatedBg: '#FDFCFA',
    subtleBg: '#ECEBE8',
    cardBg: '#FDFCFA',
    inputBg: '#FFFFFF',
    readingBg: '#FAF9F5',
    overlayBg: 'rgba(31, 31, 28, 0.44)',
    inkPrimary: '#1F1F1C',
    inkSecondary: '#3B3A38',
    inkMuted: '#6D6C69',
    borderSubtle: '#E5E3DE',
    borderDefault: '#D9D7D4',
    borderStrong: '#BFBBB8',
    hoverBg: 'rgba(31, 31, 28, 0.055)',
    scrollbarSlider: 'rgba(109, 108, 105, 0.28)',
    scrollbarHover: 'rgba(83, 82, 80, 0.46)',
    scrollbarActive: 'rgba(59, 58, 56, 0.65)',
  },
  {
    id: 'graphite',
    label: '石墨炭黑',
    shortLabel: '石墨',
    colorScheme: 'dark',
    legacyTheme: 'dark',
    swatchBg: '#1F1F1C',
    swatchSidebar: '#181816',
    appBg: '#181816',
    railBg: '#141412',
    sidebarBg: '#1B1B18',
    canvasBg: '#1F1F1C',
    elevatedBg: '#272724',
    subtleBg: '#232320',
    cardBg: '#252522',
    inputBg: '#161614',
    readingBg: '#22221F',
    overlayBg: 'rgba(0, 0, 0, 0.66)',
    inkPrimary: '#F2F1EE',
    inkSecondary: '#D1CFCB',
    inkMuted: '#9A9894',
    borderSubtle: '#2D2C29',
    borderDefault: '#3B3A38',
    borderStrong: '#535250',
    hoverBg: 'rgba(248, 247, 244, 0.06)',
    scrollbarSlider: 'rgba(163, 161, 159, 0.25)',
    scrollbarHover: 'rgba(191, 187, 184, 0.44)',
    scrollbarActive: 'rgba(217, 215, 212, 0.62)',
  },
  {
    id: 'teal',
    label: '深青夜色',
    shortLabel: '深青',
    colorScheme: 'dark',
    legacyTheme: 'dark',
    swatchBg: '#16383C',
    swatchSidebar: '#112D31',
    appBg: '#112D31',
    railBg: '#0E262A',
    sidebarBg: '#133236',
    canvasBg: '#16383C',
    elevatedBg: '#1E464B',
    subtleBg: '#193F44',
    cardBg: '#1C4348',
    inputBg: '#10292D',
    readingBg: '#183B3F',
    overlayBg: 'rgba(5, 18, 20, 0.68)',
    inkPrimary: '#F0FDF9',
    inkSecondary: '#C7E6E1',
    inkMuted: '#8BB5B0',
    borderSubtle: '#234C50',
    borderDefault: '#2B595D',
    borderStrong: '#3B7277',
    hoverBg: 'rgba(143, 217, 196, 0.08)',
    scrollbarSlider: 'rgba(143, 217, 196, 0.24)',
    scrollbarHover: 'rgba(143, 217, 196, 0.42)',
    scrollbarActive: 'rgba(143, 217, 196, 0.62)',
  },
  {
    id: 'navy',
    label: '深海蓝',
    shortLabel: '深海',
    colorScheme: 'dark',
    legacyTheme: 'navy',
    swatchBg: '#0A1A4A',
    swatchSidebar: '#08153B',
    appBg: '#0A1638',
    railBg: '#081230',
    sidebarBg: '#0D1C45',
    canvasBg: '#0F2150',
    elevatedBg: '#162C63',
    subtleBg: '#122658',
    cardBg: '#13285C',
    inputBg: '#091536',
    readingBg: '#0E224E',
    overlayBg: 'rgba(4, 10, 28, 0.72)',
    inkPrimary: '#E6F4FF',
    inkSecondary: '#B9D6F2',
    inkMuted: '#86AAD0',
    borderSubtle: '#1B3466',
    borderDefault: '#23427C',
    borderStrong: '#31579B',
    hoverBg: 'rgba(77, 163, 226, 0.1)',
    scrollbarSlider: 'rgba(77, 163, 226, 0.26)',
    scrollbarHover: 'rgba(111, 189, 237, 0.46)',
    scrollbarActive: 'rgba(149, 209, 246, 0.65)',
  },
  {
    id: 'purple',
    label: '暮紫微光',
    shortLabel: '暮紫',
    colorScheme: 'dark',
    legacyTheme: 'purple',
    swatchBg: '#191433',
    swatchSidebar: '#120E26',
    appBg: '#130F28',
    railBg: '#0F0C21',
    sidebarBg: '#171230',
    canvasBg: '#1B1538',
    elevatedBg: '#251D4A',
    subtleBg: '#201940',
    cardBg: '#221B45',
    inputBg: '#110D24',
    readingBg: '#1B1436',
    overlayBg: 'rgba(8, 5, 20, 0.72)',
    inkPrimary: '#F5F0FF',
    inkSecondary: '#D2C4ED',
    inkMuted: '#9E8DC2',
    borderSubtle: '#2D2357',
    borderDefault: '#3B2E6E',
    borderStrong: '#524191',
    hoverBg: 'rgba(180, 156, 255, 0.1)',
    scrollbarSlider: 'rgba(180, 156, 255, 0.26)',
    scrollbarHover: 'rgba(180, 156, 255, 0.46)',
    scrollbarActive: 'rgba(212, 196, 255, 0.65)',
  },
];

export interface AccentPaletteDefinition {
  id: AccentPaletteId;
  label: string;
  enName: string;
  swatch: string;
  lightAccent: string;
  lightHover: string;
  lightActive: string;
  darkAccent: string;
  darkHover: string;
  darkActive: string;
}

export const ACCENT_PALETTES: readonly AccentPaletteDefinition[] = [
  {
    id: 'teal',
    label: '青瓷',
    enName: 'Teal',
    swatch: '#14B8A6',
    lightAccent: '#0F766E',
    lightHover: '#115E59',
    lightActive: '#0D524E',
    darkAccent: '#5EEAD4',
    darkHover: '#99F6E4',
    darkActive: '#2DD4BF',
  },
  {
    id: 'crimson',
    label: '绯红',
    enName: 'Crimson',
    swatch: COLOR_SCALES.crimson[600],
    lightAccent: COLOR_SCALES.crimson[600],
    lightHover: COLOR_SCALES.crimson[700],
    lightActive: COLOR_SCALES.crimson[800],
    darkAccent: COLOR_SCALES.crimson[400],
    darkHover: COLOR_SCALES.crimson[300],
    darkActive: COLOR_SCALES.crimson[500],
  },
  {
    id: 'rose',
    label: '玫瑰',
    enName: 'Rose',
    swatch: COLOR_SCALES.rose[400],
    lightAccent: COLOR_SCALES.rose[600],
    lightHover: COLOR_SCALES.rose[700],
    lightActive: COLOR_SCALES.rose[800],
    darkAccent: COLOR_SCALES.rose[400],
    darkHover: COLOR_SCALES.rose[300],
    darkActive: COLOR_SCALES.rose[500],
  },
  {
    id: 'amber',
    label: '琥珀',
    enName: 'Amber',
    swatch: COLOR_SCALES.amber[400],
    lightAccent: COLOR_SCALES.amber[600],
    lightHover: COLOR_SCALES.amber[700],
    lightActive: COLOR_SCALES.amber[800],
    darkAccent: COLOR_SCALES.amber[400],
    darkHover: COLOR_SCALES.amber[300],
    darkActive: COLOR_SCALES.amber[500],
  },
  {
    id: 'sky',
    label: '天空蓝',
    enName: 'Sky',
    swatch: COLOR_SCALES.sky[500],
    lightAccent: COLOR_SCALES.sky[600],
    lightHover: COLOR_SCALES.sky[700],
    lightActive: COLOR_SCALES.sky[800],
    darkAccent: COLOR_SCALES.sky[400],
    darkHover: COLOR_SCALES.sky[300],
    darkActive: COLOR_SCALES.sky[500],
  },
  {
    id: 'violet',
    label: '暮紫',
    enName: 'Violet',
    swatch: '#9B82F5',
    lightAccent: '#6D4CE0',
    lightHover: '#5B39CC',
    lightActive: '#4C2CB3',
    darkAccent: '#B49CFF',
    darkHover: '#D4C4FF',
    darkActive: '#9B82F5',
  },
];

export interface ThemePresetDefinition {
  id: ThemePresetId;
  label: string;
  subtitle: string;
  baseId: SurfaceBaseId;
  accentId: AccentPaletteId;
}

export const THEME_PRESETS: readonly ThemePresetDefinition[] = [
  {
    id: 'light',
    label: '浅色纯净',
    subtitle: 'Light',
    baseId: 'light',
    accentId: 'teal',
  },
  {
    id: 'dark',
    label: '暖石墨',
    subtitle: 'Graphite',
    baseId: 'graphite',
    accentId: 'teal',
  },
  {
    id: 'teal',
    label: '深青夜色',
    subtitle: 'Teal',
    baseId: 'teal',
    accentId: 'teal',
  },
  {
    id: 'navy',
    label: '深海蓝',
    subtitle: 'Navy',
    baseId: 'navy',
    accentId: 'sky',
  },
  {
    id: 'purple',
    label: '暮紫微光',
    subtitle: 'Purple',
    baseId: 'purple',
    accentId: 'violet',
  },
  {
    id: 'crimson',
    label: '暗炭绯红',
    subtitle: 'Crimson',
    baseId: 'graphite',
    accentId: 'crimson',
  },
  {
    id: 'rose',
    label: '丝绒玫瑰',
    subtitle: 'Rose',
    baseId: 'graphite',
    accentId: 'rose',
  },
  {
    id: 'amber',
    label: '暖炭琥珀',
    subtitle: 'Amber',
    baseId: 'graphite',
    accentId: 'amber',
  },
  {
    id: 'sky',
    label: '晴空暖纸',
    subtitle: 'Sky',
    baseId: 'paper',
    accentId: 'sky',
  },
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

export function isLightHex(hex: string): boolean {
  const [r, g, b] = hexToRgb(hex);
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return luminance > 0.58;
}

export function getSurfaceBase(id: SurfaceBaseId): SurfaceBaseDefinition {
  return SURFACE_BASES.find((b) => b.id === id) ?? SURFACE_BASES[2];
}

export function getAccentPalette(id: AccentPaletteId): AccentPaletteDefinition {
  return ACCENT_PALETTES.find((a) => a.id === id) ?? ACCENT_PALETTES[0];
}

export function getThemePreset(id: ThemePresetId): ThemePresetDefinition {
  return THEME_PRESETS.find((p) => p.id === id) ?? THEME_PRESETS[1];
}

export function configFromPreset(presetId: ThemePresetId): ThemePaletteConfig {
  const preset = getThemePreset(presetId);
  return {
    presetId: preset.id,
    baseId: preset.baseId,
    accentId: preset.accentId,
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

export function resolveThemeTokens(
  config: ThemePaletteConfig,
): ResolvedThemeTokens {
  const base = getSurfaceBase(config.baseId);
  const accentDef = getAccentPalette(config.accentId);
  const isDark = base.colorScheme === 'dark';

  const customBg = normalizeHex(config.customBgHex);
  const customSurface = normalizeHex(config.customSurfaceHex);
  const customAccent = normalizeHex(config.customAccentHex);

  const appBg = customBg ?? base.appBg;
  const canvasBg =
    customSurface ??
    (customBg
      ? mixHex(customBg, isDark ? '#FFFFFF' : '#FFFFFF', isDark ? 0.04 : 0.65)
      : base.canvasBg);
  const railBg = customBg
    ? mixHex(customBg, '#000000', isDark ? 0.14 : 0.04)
    : base.railBg;
  const sidebarBg = customBg
    ? mixHex(customBg, isDark ? '#FFFFFF' : '#000000', isDark ? 0.025 : 0.02)
    : base.sidebarBg;
  const elevatedBg = customSurface
    ? mixHex(customSurface, '#FFFFFF', isDark ? 0.06 : 0.4)
    : customBg
      ? mixHex(customBg, '#FFFFFF', isDark ? 0.09 : 0.85)
      : base.elevatedBg;
  const subtleBg = customSurface
    ? mixHex(
        customSurface,
        isDark ? '#000000' : '#000000',
        isDark ? 0.12 : 0.03,
      )
    : base.subtleBg;
  const cardBg = customSurface ?? base.cardBg;
  const inputBg = customBg
    ? mixHex(customBg, isDark ? '#000000' : '#FFFFFF', isDark ? 0.12 : 0.9)
    : base.inputBg;
  const readingBg = customSurface ?? base.readingBg;

  const accentPrimary =
    customAccent ?? (isDark ? accentDef.darkAccent : accentDef.lightAccent);
  const accentHover = customAccent
    ? mixHex(customAccent, isDark ? '#FFFFFF' : '#000000', 0.18)
    : isDark
      ? accentDef.darkHover
      : accentDef.lightHover;
  const accentActive = customAccent
    ? mixHex(customAccent, isDark ? '#000000' : '#000000', 0.15)
    : isDark
      ? accentDef.darkActive
      : accentDef.lightActive;

  const accentSoft = hexToRgba(accentPrimary, isDark ? 0.16 : 0.11);
  const accentRing = hexToRgba(accentPrimary, isDark ? 0.36 : 0.28);
  const accentOn = isLightHex(accentPrimary) ? '#141412' : '#FFFFFF';
  const badgeBg = hexToRgba(accentPrimary, isDark ? 0.14 : 0.09);
  const badgeBorder = hexToRgba(accentPrimary, isDark ? 0.34 : 0.24);

  const danger = isDark ? COLOR_SCALES.crimson[400] : COLOR_SCALES.crimson[600];
  const warning = isDark ? COLOR_SCALES.amber[400] : COLOR_SCALES.amber[600];
  const info = isDark ? COLOR_SCALES.sky[400] : COLOR_SCALES.sky[600];
  const romance = isDark ? COLOR_SCALES.rose[400] : COLOR_SCALES.rose[600];
  const success = isDark ? '#4ADE80' : '#16A34A';

  const cssVars: Record<string, string> = {
    /* Unified Semantic Surface Ladder */
    '--ui-surface-app': appBg,
    '--ui-surface-rail': railBg,
    '--ui-surface-sidebar': sidebarBg,
    '--ui-surface-canvas': canvasBg,
    '--ui-surface-elevated': elevatedBg,
    '--ui-surface-subtle': subtleBg,
    '--ui-surface-card': cardBg,
    '--ui-surface-input': inputBg,
    '--ui-surface-hover': base.hoverBg,
    '--ui-surface-active': accentSoft,
    '--ui-surface-overlay': base.overlayBg,

    /* Unified Semantic Ink Ladder */
    '--ui-ink-primary': base.inkPrimary,
    '--ui-ink-secondary': base.inkSecondary,
    '--ui-ink-muted': base.inkMuted,
    '--ui-ink-inverse': accentOn,

    /* Unified Semantic Border Ladder */
    '--ui-border-subtle': base.borderSubtle,
    '--ui-border-default': base.borderDefault,
    '--ui-border-strong': base.borderStrong,

    /* Unified Semantic Accent & Status */
    '--ui-accent-primary': accentPrimary,
    '--ui-accent-hover': accentHover,
    '--ui-accent-active': accentActive,
    '--ui-accent-soft': accentSoft,
    '--ui-accent-ring': accentRing,
    '--ui-accent-on': accentOn,

    '--ui-danger': danger,
    '--ui-danger-soft': hexToRgba(danger, isDark ? 0.16 : 0.1),
    '--ui-warning': warning,
    '--ui-warning-soft': hexToRgba(warning, isDark ? 0.16 : 0.11),
    '--ui-info': info,
    '--ui-info-soft': hexToRgba(info, isDark ? 0.16 : 0.11),
    '--ui-romance': romance,
    '--ui-romance-soft': hexToRgba(romance, isDark ? 0.16 : 0.11),
    '--ui-success': success,
    '--ui-success-soft': hexToRgba(success, isDark ? 0.16 : 0.1),

    '--ui-shadow-sm': isDark
      ? '0 2px 8px rgba(0, 0, 0, 0.32)'
      : '0 2px 6px rgba(15, 23, 42, 0.07)',
    '--ui-shadow-md': isDark
      ? '0 10px 28px rgba(0, 0, 0, 0.46)'
      : '0 8px 24px rgba(15, 23, 42, 0.12)',
    '--ui-shadow-lg': isDark
      ? '0 20px 48px rgba(0, 0, 0, 0.62)'
      : '0 18px 42px rgba(15, 23, 42, 0.18)',

    /* Legacy Token Aliases (so ALL existing components inherit automatically!) */
    '--bg': appBg,
    '--panel': canvasBg,
    '--panel-elevated': elevatedBg,
    '--card-bg': cardBg,
    '--input-bg': inputBg,
    '--input-border': base.borderDefault,
    '--reading': readingBg,
    '--line': base.borderDefault,
    '--line-strong': base.borderStrong,
    '--ink': base.inkPrimary,
    '--muted': base.inkMuted,
    '--accent': accentPrimary,
    '--accent-hover': accentHover,
    '--accent-active': accentActive,
    '--accent-soft': accentSoft,
    '--hover-bg': base.hoverBg,
    '--active-bg': accentSoft,
    '--badge-bg': badgeBg,
    '--badge-border': badgeBorder,
    '--badge-text': accentPrimary,
    '--mark': warning,
    '--scrollbar-slider': base.scrollbarSlider,
    '--scrollbar-slider-hover': base.scrollbarHover,
    '--scrollbar-slider-active': base.scrollbarActive,
  };

  return {
    config,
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
    root.style.colorScheme = resolved.colorScheme;
    for (const [key, value] of Object.entries(resolved.cssVars)) {
      root.style.setProperty(key, value);
    }
  }
  return resolved;
}
