/**
 * Seamind Unified Theme Engine 3.0 (Single Source of Truth)
 *
 * Workspaces, shell chrome, modals, reading surfaces, syntax renderers,
 * and visualizations bind to the semantic CSS custom properties emitted here:
 *  1. 11 Calibrated Surface Bases (Pure OLED Black, Architectural Cool Grays,
 *     Warm Graphite, Steel Slate, Immersive Darks, and Daylight Surfaces)
 *  2. 5 Page × Component Surface Pairing Modes (Balanced, Elevated, Ice Glaze,
 *     Accent Tint, Noir Frame) + 3 Border Clarity Levels
 *  3. Dual-Track Accents (Calm Solid CTAs + High-Contrast Foreground Ink)
 *  4. Editorial Content & Prose Tokens (`--ui-prose-*`) + 5 Reading Papers
 *  5. Syntax & DataViz Tokens (`--ui-syntax-*`, `--ui-viz-1..6`)
 *  6. User Saved Custom Presets, Contrast Auto-Repair & JSON Export/Import
 */

export type LegacyThemeMode = 'light' | 'dark' | 'navy' | 'purple';

export type SurfaceBaseId =
  | 'light'
  | 'cloud'
  | 'paper'
  | 'obsidian'
  | 'titanium'
  | 'charcoal'
  | 'graphite'
  | 'slate'
  | 'teal'
  | 'navy'
  | 'purple';

export type AccentPaletteId =
  | 'ice'
  | 'frost'
  | 'teal'
  | 'sky'
  | 'sage'
  | 'silver'
  | 'amber'
  | 'crimson'
  | 'rose'
  | 'copper'
  | 'iris'
  | 'olive'
  | 'cobalt'
  | 'violet';

export type SurfacePairingId =
  'balanced' | 'elevated' | 'ice-glaze' | 'accent-tint' | 'noir-frame';

export type BorderContrastId = 'subtle' | 'standard' | 'crisp';

export type ThemePresetGroup = 'noir-gray' | 'cool-mix' | 'immersive' | 'light';

export type ThemePresetId =
  | 'obsidian-ice'
  | 'obsidian-mono'
  | 'titanium-glacier'
  | 'titanium-sage'
  | 'charcoal-studio'
  | 'slate-mist'
  | 'dark'
  | 'amber'
  | 'rose'
  | 'teal'
  | 'navy'
  | 'purple'
  | 'light'
  | 'cloud-ice'
  | 'ivory'
  | 'paper-copper'
  | 'cloud-iris'
  | 'light-olive'
  | 'light-cobalt'
  | 'obsidian-copper'
  | 'slate-iris'
  | 'navy-cobalt'
  | 'pine-olive'
  | 'sky';

export type ReadingPaperId =
  'theme' | 'ivory' | 'sepia' | 'charcoal' | 'obsidian';

export interface ThemePaletteConfig {
  /** Active preset id, or 'custom' when base/accent/pairing/hex is customized */
  presetId: ThemePresetId | 'custom';
  baseId: SurfaceBaseId;
  accentId: AccentPaletteId;
  surfacePairing?: SurfacePairingId;
  borderContrast?: BorderContrastId;
  /** Component tint strength in [0, 24] percent for Ice Glaze / Accent Tint */
  componentTintStrength?: number;
  readingPaper?: ReadingPaperId;
  customAccentHex?: string;
  customBgHex?: string;
  customSurfaceHex?: string;
  customCardHex?: string;
  customInputHex?: string;
  customButtonHex?: string;
  visualStyle?: VisualStyle;
}

export const COLOR_FIELDS = [
  ['customAccentHex', '强调文字', '--ui-accent-ink'],
  ['customButtonHex', '主按钮', '--ui-accent-solid'],
  ['customInputHex', '输入框', '--ui-surface-input'],
  ['customBgHex', '外框', '--ui-surface-app'],
  ['customSurfaceHex', '画布', '--ui-surface-canvas'],
  ['customCardHex', '卡片', '--ui-surface-card'],
] as const;
export type ColorField = (typeof COLOR_FIELDS)[number][0];

export const VISUAL_STYLES = {
  standard: {
    label: '经典',
    light: ['#0B6B8A', '#0F766E', '#B4690E', '#B83764', '#6B4AD9', '#1E7F53'],
    dark: ['#7DD3FC', '#58D5C2', '#E8B76D', '#EC78A1', '#B49CFF', '#7AD8B0'],
  },
  coast: {
    label: '海岸',
    light: ['#225BBA', '#007479', '#A44117', '#6846A1', '#915C05', '#34714A'],
    dark: ['#87B8FF', '#54D2C1', '#FFA071', '#BFA5FF', '#F2D077', '#95DCA1'],
  },
  film: {
    label: '胶片',
    light: ['#AC402A', '#426896', '#8E5B0F', '#704795', '#16705F', '#A03561'],
    dark: ['#FF9D7F', '#99BBDF', '#E6C471', '#CFADFF', '#7CD6B5', '#FF95B4'],
  },
  orchid: {
    label: '兰花',
    light: ['#693FBD', '#B42F67', '#166F90', '#956111', '#167450', '#A0432A'],
    dark: ['#C4A4FF', '#F698BF', '#69CEF4', '#F9CA67', '#8FD9AB', '#FFA885'],
  },
} as const;
export type VisualStyle = keyof typeof VISUAL_STYLES;

export function isVisualStyle(value: unknown): value is VisualStyle {
  return typeof value === 'string' && Object.hasOwn(VISUAL_STYLES, value);
}

export interface SavedThemePreset {
  id: string;
  name: string;
  config: ThemePaletteConfig;
  createdAt: number;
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
  'crimson' | 'graphite' | 'rose' | 'amber' | 'sky' | 'teal' | 'ice' | 'zinc',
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
  zinc: {
    50: '#FAFAFC',
    100: '#F1F2F6',
    200: '#E2E4EC',
    300: '#C8CCD8',
    400: '#9FA5B5',
    500: '#747B8E',
    600: '#52586A',
    700: '#363B48',
    800: '#21242D',
    900: '#111318',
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
  ice: {
    50: '#F0F9FF',
    100: '#E0F2FE',
    200: '#BAE6FD',
    300: '#7DD3FC',
    400: '#38BDF8',
    500: '#0EA5E9',
    600: '#0284C7',
    700: '#0369A1',
    800: '#075985',
    900: '#0C4A6E',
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
  toneGroup: 'noir-gray' | 'immersive' | 'light';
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
    id: 'obsidian',
    label: '曜石纯黑',
    shortLabel: '纯黑',
    toneGroup: 'noir-gray',
    colorScheme: 'dark',
    legacyTheme: 'dark',
    swatchBg: '#0D0D10',
    swatchSidebar: '#000000',
    railBg: '#000000',
    appBg: '#050507',
    sidebarBg: '#0B0B0E',
    canvasBg: '#0E0E12',
    readingBg: '#101014',
    subtleBg: '#14141A',
    cardBg: '#17171E',
    elevatedBg: '#202029',
    inputBg: '#07070A',
    overlayBg: 'rgba(0, 0, 0, 0.78)',
    inkPrimary: '#F3F3F7',
    inkSecondary: '#C4C5CF',
    inkMuted: '#9295A4',
    borderSubtle: '#1D1D25',
    borderDefault: '#2B2B36',
    borderStrong: '#414152',
    hoverBg: 'rgba(255, 255, 255, 0.055)',
    scrollbarSlider: 'rgba(146, 149, 164, 0.24)',
    scrollbarHover: 'rgba(182, 185, 200, 0.42)',
    scrollbarActive: 'rgba(218, 220, 232, 0.6)',
  },
  {
    id: 'titanium',
    label: '钛影冷灰',
    shortLabel: '钛灰',
    toneGroup: 'noir-gray',
    colorScheme: 'dark',
    legacyTheme: 'dark',
    swatchBg: '#1C1E24',
    swatchSidebar: '#0F1115',
    railBg: '#0F1115',
    appBg: '#13151B',
    sidebarBg: '#171A21',
    canvasBg: '#1C1E25',
    readingBg: '#1D2027',
    subtleBg: '#21242D',
    cardBg: '#252933',
    elevatedBg: '#2E3340',
    inputBg: '#111318',
    overlayBg: 'rgba(6, 8, 12, 0.72)',
    inkPrimary: '#EEF0F5',
    inkSecondary: '#C1C6D2',
    inkMuted: '#949BAA',
    borderSubtle: '#262A35',
    borderDefault: '#343A48',
    borderStrong: '#4B5366',
    hoverBg: 'rgba(235, 240, 255, 0.06)',
    scrollbarSlider: 'rgba(148, 155, 170, 0.25)',
    scrollbarHover: 'rgba(180, 188, 204, 0.43)',
    scrollbarActive: 'rgba(214, 220, 232, 0.6)',
  },
  {
    id: 'charcoal',
    label: '雾炭柔灰',
    shortLabel: '雾灰',
    toneGroup: 'noir-gray',
    colorScheme: 'dark',
    legacyTheme: 'dark',
    swatchBg: '#272A30',
    swatchSidebar: '#181A1E',
    railBg: '#181A1E',
    appBg: '#1E2025',
    sidebarBg: '#22252B',
    canvasBg: '#272A30',
    readingBg: '#272A30',
    subtleBg: '#2C3037',
    cardBg: '#31363E',
    elevatedBg: '#3A404A',
    inputBg: '#1A1C21',
    overlayBg: 'rgba(8, 10, 14, 0.66)',
    inkPrimary: '#F2F3F6',
    inkSecondary: '#C9CDD6',
    inkMuted: '#A1A6B3',
    borderSubtle: '#343943',
    borderDefault: '#434956',
    borderStrong: '#5B6273',
    hoverBg: 'rgba(255, 255, 255, 0.065)',
    scrollbarSlider: 'rgba(161, 166, 179, 0.26)',
    scrollbarHover: 'rgba(192, 197, 210, 0.44)',
    scrollbarActive: 'rgba(222, 226, 236, 0.62)',
  },
  {
    id: 'graphite',
    label: '暖石墨炭',
    shortLabel: '石墨',
    toneGroup: 'noir-gray',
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
    id: 'slate',
    label: '冷石板灰',
    shortLabel: '石板',
    toneGroup: 'immersive',
    colorScheme: 'dark',
    legacyTheme: 'navy',
    swatchBg: '#1B2432',
    swatchSidebar: '#0D1219',
    railBg: '#0D1219',
    appBg: '#121821',
    sidebarBg: '#161E29',
    canvasBg: '#1B2432',
    readingBg: '#1A2330',
    subtleBg: '#1F2A3A',
    cardBg: '#243043',
    elevatedBg: '#2C3B52',
    inputBg: '#0F151E',
    overlayBg: 'rgba(5, 9, 18, 0.72)',
    inkPrimary: '#ECF1F9',
    inkSecondary: '#BDCBDF',
    inkMuted: '#92A7C2',
    borderSubtle: '#253348',
    borderDefault: '#324560',
    borderStrong: '#476084',
    hoverBg: 'rgba(148, 194, 244, 0.075)',
    scrollbarSlider: 'rgba(146, 167, 194, 0.26)',
    scrollbarHover: 'rgba(176, 198, 226, 0.44)',
    scrollbarActive: 'rgba(205, 224, 246, 0.62)',
  },
  {
    id: 'teal',
    label: '松烟深青',
    shortLabel: '深青',
    toneGroup: 'immersive',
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
    toneGroup: 'immersive',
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
    toneGroup: 'immersive',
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
  {
    id: 'light',
    label: '浅白纯净',
    shortLabel: '浅白',
    toneGroup: 'light',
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
    id: 'cloud',
    label: '云雾冷灰',
    shortLabel: '云灰',
    toneGroup: 'light',
    colorScheme: 'light',
    legacyTheme: 'light',
    swatchBg: '#F3F6FA',
    swatchSidebar: '#E5EBF2',
    railBg: '#E5EBF2',
    appBg: '#ECF1F7',
    sidebarBg: '#EFF3F8',
    canvasBg: '#F5F8FC',
    readingBg: '#F8FAFD',
    subtleBg: '#E8EEF5',
    cardBg: '#FFFFFF',
    elevatedBg: '#FFFFFF',
    inputBg: '#FFFFFF',
    overlayBg: 'rgba(15, 23, 42, 0.42)',
    inkPrimary: '#0F172A',
    inkSecondary: '#334155',
    inkMuted: '#526074',
    borderSubtle: '#DCE4EE',
    borderDefault: '#C6D2E0',
    borderStrong: '#9EB0C6',
    hoverBg: 'rgba(15, 23, 42, 0.055)',
    scrollbarSlider: 'rgba(82, 96, 116, 0.26)',
    scrollbarHover: 'rgba(82, 96, 116, 0.44)',
    scrollbarActive: 'rgba(51, 65, 85, 0.62)',
  },
  {
    id: 'paper',
    label: '暖纸书卷',
    shortLabel: '暖纸',
    toneGroup: 'light',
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
  /** Dark scheme foreground / link / border (AA+/AAA legible) */
  darkAccent: string;
  darkHover: string;
  darkActive: string;
  /** Dark scheme calm solid CTA fill (WCAG AA+ with computed on-color) */
  darkSolid: string;
  darkSolidHover: string;
  darkSolidActive: string;
}

export const ACCENT_PALETTES: readonly AccentPaletteDefinition[] = [
  {
    id: 'ice',
    label: '冰川浅蓝',
    enName: 'Ice',
    swatch: '#7DD3FC',
    lightAccent: '#0B6B8A',
    lightHover: '#085670',
    lightActive: '#064459',
    lightSolid: '#0B6B8A',
    lightSolidHover: '#085670',
    lightSolidActive: '#064459',
    darkAccent: '#7DD3FC',
    darkHover: '#BAE6FD',
    darkActive: '#38BDF8',
    darkSolid: '#1C6FA3',
    darkSolidHover: '#2382BD',
    darkSolidActive: '#165C87',
  },
  {
    id: 'frost',
    label: '晴雾淡蓝',
    enName: 'Frost',
    swatch: '#93C5FD',
    lightAccent: '#2558A3',
    lightHover: '#1D4685',
    lightActive: '#16376B',
    lightSolid: '#2558A3',
    lightSolidHover: '#1D4685',
    lightSolidActive: '#16376B',
    darkAccent: '#93C5FD',
    darkHover: '#BFDBFE',
    darkActive: '#60A5FA',
    darkSolid: '#2E62AE',
    darkSolidHover: '#3871C2',
    darkSolidActive: '#245092',
  },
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
    id: 'sage',
    label: '鼠尾草',
    enName: 'Sage',
    swatch: '#5EC49D',
    lightAccent: '#19694D',
    lightHover: '#13543E',
    lightActive: '#0E4230',
    lightSolid: '#19694D',
    lightSolidHover: '#13543E',
    lightSolidActive: '#0E4230',
    darkAccent: '#7AD8B0',
    darkHover: '#A3E6C9',
    darkActive: '#52C798',
    darkSolid: '#1D7254',
    darkSolidHover: '#248764',
    darkSolidActive: '#165D44',
  },
  {
    id: 'silver',
    label: '钛银极简',
    enName: 'Silver',
    swatch: '#D4D4D8',
    lightAccent: '#3F3F46',
    lightHover: '#27272A',
    lightActive: '#18181B',
    lightSolid: '#27272A',
    lightSolidHover: '#3F3F46',
    lightSolidActive: '#18181B',
    darkAccent: '#E4E4E7',
    darkHover: '#FAFAFA',
    darkActive: '#C8C8CE',
    darkSolid: '#D4D4D8',
    darkSolidHover: '#E4E4E7',
    darkSolidActive: '#B8B8C0',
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
  {
    id: 'copper',
    label: '赤陶',
    enName: 'Copper',
    swatch: '#A24024',
    lightAccent: '#A24024',
    lightHover: '#87341E',
    lightActive: '#742916',
    lightSolid: '#A24024',
    lightSolidHover: '#87341E',
    lightSolidActive: '#742916',
    darkAccent: '#FFA782',
    darkHover: '#FFBE9E',
    darkActive: '#F99265',
    darkSolid: '#AC4726',
    darkSolidHover: '#BA522D',
    darkSolidActive: '#8E371B',
  },
  {
    id: 'iris',
    label: '鸢尾',
    enName: 'Iris',
    swatch: '#6941A3',
    lightAccent: '#6941A3',
    lightHover: '#59358F',
    lightActive: '#4C287F',
    lightSolid: '#6941A3',
    lightSolidHover: '#59358F',
    lightSolidActive: '#4C287F',
    darkAccent: '#D6A9FF',
    darkHover: '#E1C0FF',
    darkActive: '#C298F2',
    darkSolid: '#7949AF',
    darkSolidHover: '#8858BE',
    darkSolidActive: '#66339E',
  },
  {
    id: 'olive',
    label: '青苔',
    enName: 'Olive',
    swatch: '#52691C',
    lightAccent: '#52691C',
    lightHover: '#435616',
    lightActive: '#38490D',
    lightSolid: '#52691C',
    lightSolidHover: '#435616',
    lightSolidActive: '#38490D',
    darkAccent: '#C1DC79',
    darkHover: '#D6EC92',
    darkActive: '#A6C461',
    darkSolid: '#556F23',
    darkSolidHover: '#637F2C',
    darkSolidActive: '#435D12',
  },
  {
    id: 'cobalt',
    label: '钴蓝',
    enName: 'Cobalt',
    swatch: '#214FBB',
    lightAccent: '#214FBB',
    lightHover: '#143E9F',
    lightActive: '#112F83',
    lightSolid: '#214FBB',
    lightSolidHover: '#143E9F',
    lightSolidActive: '#112F83',
    darkAccent: '#92BCFF',
    darkHover: '#B4D3FF',
    darkActive: '#7AAAFF',
    darkSolid: '#315AC3',
    darkSolidHover: '#4069D2',
    darkSolidActive: '#2249AE',
  },
];

export interface SurfacePairingDefinition {
  id: SurfacePairingId;
  label: string;
  enName: string;
  description: string;
  supportsTintStrength: boolean;
}

export const SURFACE_PAIRING_OPTIONS: readonly SurfacePairingDefinition[] = [
  {
    id: 'balanced',
    label: '同系静谧',
    enName: 'Balanced',
    description: '页面与组件保持同色温柔和阶梯',
    supportsTintStrength: false,
  },
  {
    id: 'elevated',
    label: '浮雕分明',
    enName: 'Elevated',
    description: '压深页底、提亮卡片与顶边高光，层次分明',
    supportsTintStrength: false,
  },
  {
    id: 'ice-glaze',
    label: '浅蓝冷釉',
    enName: 'Ice Glaze',
    description: '灰黑页面叠加淡冰蓝组件面与冷蓝细边',
    supportsTintStrength: true,
  },
  {
    id: 'accent-tint',
    label: '强调微染',
    enName: 'Accent Tint',
    description: '侧栏与卡片微微吸收当前强调色形成呼应',
    supportsTintStrength: true,
  },
  {
    id: 'noir-frame',
    label: '深框焦聚',
    enName: 'Noir Frame',
    description: '外框与侧栏压深收边，视觉聚焦中间画布',
    supportsTintStrength: false,
  },
];

export interface BorderContrastOption {
  id: BorderContrastId;
  label: string;
}

export const BORDER_CONTRAST_OPTIONS: readonly BorderContrastOption[] = [
  { id: 'subtle', label: '轻柔隐边' },
  { id: 'standard', label: '标准细线' },
  { id: 'crisp', label: '精密线框' },
];

export interface ThemePresetDefinition {
  id: ThemePresetId;
  label: string;
  subtitle: string;
  group: ThemePresetGroup;
  baseId: SurfaceBaseId;
  accentId: AccentPaletteId;
  surfacePairing?: SurfacePairingId;
  borderContrast?: BorderContrastId;
  componentTintStrength?: number;
}

export const THEME_PRESETS: readonly ThemePresetDefinition[] = [
  // Group 1: Pure Black & Luxury Grays (5)
  {
    id: 'obsidian-ice',
    label: '曜石冰蓝',
    subtitle: 'Obsidian · Ice',
    group: 'noir-gray',
    baseId: 'obsidian',
    accentId: 'ice',
    surfacePairing: 'elevated',
    borderContrast: 'crisp',
  },
  {
    id: 'obsidian-mono',
    label: '纯黑钛银',
    subtitle: 'OLED Mono',
    group: 'noir-gray',
    baseId: 'obsidian',
    accentId: 'silver',
    surfacePairing: 'elevated',
    borderContrast: 'crisp',
  },
  {
    id: 'titanium-glacier',
    label: '钛灰浅蓝',
    subtitle: 'Titanium · Ice',
    group: 'noir-gray',
    baseId: 'titanium',
    accentId: 'ice',
    surfacePairing: 'ice-glaze',
    borderContrast: 'standard',
    componentTintStrength: 12,
  },
  {
    id: 'titanium-sage',
    label: '冷灰松影',
    subtitle: 'Titanium · Sage',
    group: 'noir-gray',
    baseId: 'titanium',
    accentId: 'sage',
    surfacePairing: 'elevated',
    borderContrast: 'standard',
  },
  {
    id: 'charcoal-studio',
    label: '雾炭焦聚',
    subtitle: 'Charcoal · Frost',
    group: 'noir-gray',
    baseId: 'charcoal',
    accentId: 'frost',
    surfacePairing: 'noir-frame',
    borderContrast: 'standard',
  },

  // Group 2: Blue-Gray & Warm Graphite Combos (4)
  {
    id: 'slate-mist',
    label: '石板雾蓝',
    subtitle: 'Slate · Frost',
    group: 'cool-mix',
    baseId: 'slate',
    accentId: 'frost',
    surfacePairing: 'ice-glaze',
    borderContrast: 'standard',
    componentTintStrength: 10,
  },
  {
    id: 'dark',
    label: '暖石墨',
    subtitle: 'Graphite',
    group: 'cool-mix',
    baseId: 'graphite',
    accentId: 'teal',
    surfacePairing: 'balanced',
    borderContrast: 'standard',
  },
  {
    id: 'amber',
    label: '暖炭琥珀',
    subtitle: 'Amber',
    group: 'cool-mix',
    baseId: 'graphite',
    accentId: 'amber',
    surfacePairing: 'balanced',
    borderContrast: 'standard',
  },
  {
    id: 'rose',
    label: '丝绒玫瑰',
    subtitle: 'Rose',
    group: 'cool-mix',
    baseId: 'graphite',
    accentId: 'rose',
    surfacePairing: 'accent-tint',
    borderContrast: 'standard',
    componentTintStrength: 8,
  },

  // Group 3: Immersive Dark Atmosphere (3)
  {
    id: 'teal',
    label: '松烟深青',
    subtitle: 'Pine',
    group: 'immersive',
    baseId: 'teal',
    accentId: 'teal',
    surfacePairing: 'balanced',
    borderContrast: 'standard',
  },
  {
    id: 'navy',
    label: '午夜深海',
    subtitle: 'Navy',
    group: 'immersive',
    baseId: 'navy',
    accentId: 'sky',
    surfacePairing: 'balanced',
    borderContrast: 'standard',
  },
  {
    id: 'purple',
    label: '暮紫星砚',
    subtitle: 'Dusk',
    group: 'immersive',
    baseId: 'purple',
    accentId: 'violet',
    surfacePairing: 'balanced',
    borderContrast: 'standard',
  },

  // Group 4: Daylight (4)
  {
    id: 'light',
    label: '浅色纯净',
    subtitle: 'Light',
    group: 'light',
    baseId: 'light',
    accentId: 'teal',
    surfacePairing: 'balanced',
    borderContrast: 'standard',
  },
  {
    id: 'cloud-ice',
    label: '云灰冰蓝',
    subtitle: 'Cloud · Ice',
    group: 'light',
    baseId: 'cloud',
    accentId: 'ice',
    surfacePairing: 'ice-glaze',
    borderContrast: 'standard',
    componentTintStrength: 10,
  },
  {
    id: 'ivory',
    label: '暖纸青瓷',
    subtitle: 'Ivory',
    group: 'light',
    baseId: 'paper',
    accentId: 'teal',
    surfacePairing: 'balanced',
    borderContrast: 'standard',
  },
  {
    id: 'sky',
    label: '晴空暖纸',
    subtitle: 'Sky',
    group: 'light',
    baseId: 'paper',
    accentId: 'sky',
    surfacePairing: 'balanced',
    borderContrast: 'standard',
  },
  {
    id: 'paper-copper',
    label: '陶土宣纸',
    subtitle: 'Clay · Linen',
    group: 'light',
    baseId: 'paper',
    accentId: 'copper',
    surfacePairing: 'accent-tint',
    borderContrast: 'standard',
    componentTintStrength: 8,
  },
  {
    id: 'cloud-iris',
    label: '雾紫银杏',
    subtitle: 'Iris · Cloud',
    group: 'light',
    baseId: 'cloud',
    accentId: 'iris',
    surfacePairing: 'elevated',
    borderContrast: 'standard',
  },
  {
    id: 'light-olive',
    label: '苔绿瓷白',
    subtitle: 'Olive · Porcelain',
    group: 'light',
    baseId: 'light',
    accentId: 'olive',
    surfacePairing: 'accent-tint',
    borderContrast: 'subtle',
    componentTintStrength: 12,
  },
  {
    id: 'light-cobalt',
    label: '钴蓝图纸',
    subtitle: 'Cobalt · Blueprint',
    group: 'light',
    baseId: 'cloud',
    accentId: 'cobalt',
    surfacePairing: 'balanced',
    borderContrast: 'crisp',
  },
  {
    id: 'obsidian-copper',
    label: '黑铜蚀刻',
    subtitle: 'Copper · Obsidian',
    group: 'noir-gray',
    baseId: 'obsidian',
    accentId: 'copper',
    surfacePairing: 'elevated',
    borderContrast: 'standard',
  },
  {
    id: 'slate-iris',
    label: '雾紫石板',
    subtitle: 'Iris · Slate',
    group: 'cool-mix',
    baseId: 'slate',
    accentId: 'iris',
    surfacePairing: 'noir-frame',
    borderContrast: 'standard',
  },
  {
    id: 'navy-cobalt',
    label: '深海电蓝',
    subtitle: 'Cobalt · Abyss',
    group: 'immersive',
    baseId: 'navy',
    accentId: 'cobalt',
    surfacePairing: 'accent-tint',
    borderContrast: 'crisp',
    componentTintStrength: 12,
  },
  {
    id: 'pine-olive',
    label: '林间微光',
    subtitle: 'Olive · Pine',
    group: 'immersive',
    baseId: 'teal',
    accentId: 'olive',
    surfacePairing: 'accent-tint',
    borderContrast: 'standard',
    componentTintStrength: 8,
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
  { id: 'obsidian', label: '纯黑纸', swatch: '#0B0B0E' },
];

export const THEME_PALETTE_STORAGE_KEY = 'seamind.theme-palette.v1';
export const SAVED_THEME_PRESETS_STORAGE_KEY = 'seamind.theme-saved-presets.v1';

const DEFAULT_TINT_STRENGTH = 10;

export function clampTintStrength(value?: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return DEFAULT_TINT_STRENGTH;
  }
  return Math.max(0, Math.min(24, Math.round(value)));
}

export function normalizeHex(input?: string | null): string | undefined {
  if (typeof input !== 'string') return undefined;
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
  return (
    SURFACE_BASES.find((b) => b.id === id) ??
    SURFACE_BASES.find((b) => b.id === 'graphite') ??
    SURFACE_BASES[0]
  );
}

export function getAccentPalette(id: AccentPaletteId): AccentPaletteDefinition {
  return (
    ACCENT_PALETTES.find((a) => a.id === id) ??
    ACCENT_PALETTES.find((a) => a.id === 'teal') ??
    ACCENT_PALETTES[0]
  );
}

export function getSurfacePairing(
  id?: SurfacePairingId,
): SurfacePairingDefinition {
  return (
    SURFACE_PAIRING_OPTIONS.find((p) => p.id === id) ??
    SURFACE_PAIRING_OPTIONS[0]
  );
}

export function getThemePreset(id: ThemePresetId): ThemePresetDefinition {
  return (
    THEME_PRESETS.find((p) => p.id === id) ??
    THEME_PRESETS.find((p) => p.id === 'dark') ??
    THEME_PRESETS[0]
  );
}

export function configFromPreset(presetId: ThemePresetId): ThemePaletteConfig {
  const preset = getThemePreset(presetId);
  return {
    presetId: preset.id,
    baseId: preset.baseId,
    accentId: preset.accentId,
    surfacePairing: preset.surfacePairing ?? 'balanced',
    borderContrast: preset.borderContrast ?? 'standard',
    componentTintStrength: clampTintStrength(preset.componentTintStrength),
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
  surfacePairing: SurfacePairingId = 'balanced',
  borderContrast: BorderContrastId = 'standard',
  tintStrength?: number,
): ThemePresetId | 'custom' {
  if (hasCustomHex) return 'custom';
  const match = THEME_PRESETS.find(
    (p) =>
      p.baseId === baseId &&
      p.accentId === accentId &&
      (p.surfacePairing ?? 'balanced') === surfacePairing &&
      (p.borderContrast ?? 'standard') === borderContrast &&
      (tintStrength === undefined ||
        !getSurfacePairing(surfacePairing).supportsTintStrength ||
        clampTintStrength(p.componentTintStrength) ===
          clampTintStrength(tintStrength)),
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
  if (isDark && lum > 0.24 && lum < 0.62) {
    // Calm overly neon mid-bright custom accents for large solid buttons in dark mode
    return mixHex(customAccent, '#000000', 0.36);
  }
  return customAccent;
}

// Preserve the requested hue whenever it already meets the text contrast floor.
function legibleTone(
  color: string,
  against: string,
  target: string,
  minimum = 4.5,
) {
  if (contrastRatio(color, against) >= minimum) return color;
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 9; i++) {
    const mid = (lo + hi) / 2;
    if (contrastRatio(mixHex(color, target, mid), against) >= minimum) hi = mid;
    else lo = mid;
  }
  return mixHex(color, target, hi);
}

export function paletteContrast(v: Record<string, string>) {
  const metrics = {
    正文: contrastRatio(v['--ui-prose-ink'], v['--ui-prose-bg']),
    画布: contrastRatio(v['--ui-ink-primary'], v['--ui-surface-canvas']),
    外框: contrastRatio(v['--ui-ink-primary'], v['--ui-surface-app']),
    卡片: contrastRatio(v['--ui-ink-primary'], v['--ui-surface-card']),
    输入: contrastRatio(v['--ui-ink-primary'], v['--ui-surface-input']),
    强调: contrastRatio(v['--ui-accent-ink'], v['--ui-surface-canvas']),
    按钮: Math.min(
      ...[
        '--ui-accent-solid',
        '--ui-accent-solid-hover',
        '--ui-accent-solid-active',
      ].map((key) => contrastRatio(v[key], v['--ui-accent-solid-on'])),
    ),
  };
  const minimum = Math.min(...Object.values(metrics));
  return {
    metrics,
    minimum,
    level: minimum >= 7 ? 'AAA' : minimum >= 4.5 ? 'AA' : 'LOW',
  };
}

export function autoFixPaletteContrast(
  config: ThemePaletteConfig,
): ThemePaletteConfig {
  const { cssVars: v, colorScheme } = resolveThemeTokens(config);
  const next = { ...config };
  const dark = colorScheme === 'dark';
  for (const key of [
    'customBgHex',
    'customSurfaceHex',
    'customCardHex',
    'customInputHex',
  ] as const) {
    const color = next[key];
    if (color)
      next[key] = legibleTone(
        color,
        v['--ui-ink-primary'],
        dark ? '#000000' : '#FFFFFF',
        7,
      );
  }
  // A derived canvas can also change when only the outer frame was adjusted.
  const adjusted = resolveThemeTokens(next).cssVars;
  const ink = adjusted['--ui-accent-ink'];
  const fixed = legibleTone(
    ink,
    adjusted['--ui-surface-canvas'],
    dark ? '#FFFFFF' : '#000000',
    4.8,
  );
  if (fixed !== ink) next.customAccentHex = fixed;
  return sanitizeThemePaletteConfig(next) ?? config;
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
  if (paper === 'obsidian') {
    const darkLink = base.colorScheme === 'dark' ? accentInk : '#7DD3FC';
    return {
      bg: '#0B0B0E',
      heading: '#F4F4F8',
      ink: '#DCDDE4',
      muted: '#9A9DAC',
      link: darkLink,
      border: '#22222B',
      quoteBg: '#13131A',
      quoteBorder: '#3A3A4A',
      codeBg: '#171720',
      codeInk: darkLink,
      codeBorder: '#2C2C38',
      preBg: '#060608',
      tableHead: '#15151C',
      tableStripe: 'rgba(255, 255, 255, 0.024)',
      tableHover: 'rgba(255, 255, 255, 0.052)',
      tableBorder: '#23232D',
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
      bg:
        base.id === 'paper'
          ? '#F5F2EB'
          : base.id === 'cloud'
            ? '#EEF2F7'
            : '#F6F8FA',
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

interface SurfaceLayerPalette {
  railBg: string;
  appBg: string;
  sidebarBg: string;
  canvasBg: string;
  readingBg: string;
  subtleBg: string;
  cardBg: string;
  elevatedBg: string;
  inputBg: string;
  borderSubtle: string;
  borderDefault: string;
  borderStrong: string;
  cardRim: string;
}

function applySurfacePairingAndBorders(
  surfaces: SurfaceLayerPalette,
  pairing: SurfacePairingId,
  borderContrast: BorderContrastId,
  tintStrength: number,
  accentInk: string,
  isDark: boolean,
  hasCustomCard: boolean,
): SurfaceLayerPalette {
  let {
    railBg,
    appBg,
    sidebarBg,
    canvasBg,
    readingBg,
    subtleBg,
    cardBg,
    elevatedBg,
    inputBg,
    borderSubtle,
    borderDefault,
    borderStrong,
    cardRim,
  } = surfaces;

  // Normalize the 0–24% component tint slider.
  const tintWeight = Math.max(0, Math.min(24, tintStrength)) / 100;

  if (pairing === 'elevated') {
    if (isDark) {
      railBg = mixHex(railBg, '#000000', 0.42);
      appBg = mixHex(appBg, '#000000', 0.34);
      canvasBg = mixHex(canvasBg, '#000000', 0.24);
      readingBg = mixHex(readingBg, '#000000', 0.2);
      sidebarBg = mixHex(sidebarBg, '#FFFFFF', 0.028);
      subtleBg = mixHex(subtleBg, '#FFFFFF', 0.032);
      if (!hasCustomCard) {
        cardBg = mixHex(cardBg, '#FFFFFF', 0.058);
      }
      elevatedBg = mixHex(elevatedBg, '#FFFFFF', 0.085);
      borderSubtle = mixHex(borderSubtle, '#FFFFFF', 0.04);
      borderDefault = mixHex(borderDefault, '#FFFFFF', 0.075);
      borderStrong = mixHex(borderStrong, '#FFFFFF', 0.11);
      cardRim = 'inset 0 1px 0 rgba(255, 255, 255, 0.068)';
    } else {
      railBg = mixHex(railBg, '#0F172A', 0.055);
      appBg = mixHex(appBg, '#0F172A', 0.035);
      sidebarBg = mixHex(sidebarBg, '#0F172A', 0.02);
      if (!hasCustomCard) {
        cardBg = '#FFFFFF';
      }
      elevatedBg = '#FFFFFF';
      borderDefault = mixHex(borderDefault, '#0F172A', 0.08);
      borderStrong = mixHex(borderStrong, '#0F172A', 0.12);
    }
  } else if (pairing === 'ice-glaze') {
    const glazeTarget = isDark ? '#58B4F2' : '#7CC4F8';
    const wCard = Math.min(0.16, tintWeight * 0.72);
    const wSide = Math.min(0.11, tintWeight * 0.48);
    const wBorder = Math.min(0.28, tintWeight * 1.25);

    sidebarBg = mixHex(sidebarBg, glazeTarget, wSide);
    subtleBg = mixHex(subtleBg, glazeTarget, wSide * 1.1);
    if (!hasCustomCard) {
      cardBg = mixHex(cardBg, glazeTarget, wCard);
    }
    elevatedBg = mixHex(elevatedBg, glazeTarget, Math.min(0.18, wCard * 1.15));
    borderSubtle = mixHex(borderSubtle, glazeTarget, wBorder * 0.75);
    borderDefault = mixHex(borderDefault, glazeTarget, wBorder);
    borderStrong = mixHex(
      borderStrong,
      glazeTarget,
      Math.min(0.36, wBorder * 1.25),
    );
    if (isDark) {
      cardRim = `inset 0 1px 0 ${hexToRgba('#7DD3FC', 0.12)}`;
    }
  } else if (pairing === 'accent-tint') {
    const wCard = Math.min(0.14, tintWeight * 0.65);
    const wSide = Math.min(0.09, tintWeight * 0.42);
    const wBorder = Math.min(0.24, tintWeight * 1.1);

    sidebarBg = mixHex(sidebarBg, accentInk, wSide);
    subtleBg = mixHex(subtleBg, accentInk, wSide * 1.08);
    if (!hasCustomCard) {
      cardBg = mixHex(cardBg, accentInk, wCard);
    }
    elevatedBg = mixHex(elevatedBg, accentInk, Math.min(0.16, wCard * 1.12));
    borderSubtle = mixHex(borderSubtle, accentInk, wBorder * 0.7);
    borderDefault = mixHex(borderDefault, accentInk, wBorder);
    borderStrong = mixHex(
      borderStrong,
      accentInk,
      Math.min(0.34, wBorder * 1.2),
    );
    if (isDark) {
      cardRim = `inset 0 1px 0 ${hexToRgba(accentInk, 0.11)}`;
    }
  } else if (pairing === 'noir-frame') {
    if (isDark) {
      railBg = '#050507';
      appBg = mixHex(appBg, '#000000', 0.56);
      sidebarBg = mixHex(sidebarBg, '#000000', 0.46);
      inputBg = mixHex(inputBg, '#000000', 0.44);
      borderSubtle = mixHex(borderSubtle, '#FFFFFF', 0.025);
      cardRim = 'inset 0 1px 0 rgba(255, 255, 255, 0.045)';
    } else {
      railBg = mixHex(railBg, '#0F172A', 0.09);
      appBg = mixHex(appBg, '#0F172A', 0.055);
      sidebarBg = mixHex(sidebarBg, '#0F172A', 0.04);
    }
  }

  // Apply border clarity modifier
  if (borderContrast === 'subtle') {
    borderSubtle = mixHex(borderSubtle, canvasBg, 0.45);
    borderDefault = mixHex(borderDefault, canvasBg, 0.34);
    borderStrong = mixHex(borderStrong, canvasBg, 0.22);
  } else if (borderContrast === 'crisp') {
    const crispTarget = isDark ? '#FFFFFF' : '#0F172A';
    borderSubtle = mixHex(borderSubtle, crispTarget, isDark ? 0.08 : 0.07);
    borderDefault = mixHex(borderDefault, crispTarget, isDark ? 0.13 : 0.12);
    borderStrong = mixHex(borderStrong, crispTarget, isDark ? 0.19 : 0.18);
  }

  return {
    railBg,
    appBg,
    sidebarBg,
    canvasBg,
    readingBg,
    subtleBg,
    cardBg,
    elevatedBg,
    inputBg,
    borderSubtle,
    borderDefault,
    borderStrong,
    cardRim,
  };
}

export function resolveThemeTokens(
  config: ThemePaletteConfig,
): ResolvedThemeTokens {
  const base = getSurfaceBase(config.baseId);
  const accentDef = getAccentPalette(config.accentId);
  const isDark = base.colorScheme === 'dark';
  const paper: ReadingPaperId = config.readingPaper ?? 'theme';
  const surfacePairing: SurfacePairingId = config.surfacePairing ?? 'balanced';
  const borderContrast: BorderContrastId = config.borderContrast ?? 'standard';
  const componentTintStrength = clampTintStrength(config.componentTintStrength);

  const customBg = normalizeHex(config.customBgHex);
  const customSurface = normalizeHex(config.customSurfaceHex);
  const customCard = normalizeHex(config.customCardHex);
  const customAccent = normalizeHex(config.customAccentHex);

  const rawAppBg = customBg ?? base.appBg;
  const rawRailBg = customBg
    ? mixHex(customBg, '#000000', isDark ? 0.22 : 0.035)
    : base.railBg;
  const rawSidebarBg = customBg
    ? mixHex(customBg, '#FFFFFF', isDark ? 0.03 : 0.35)
    : base.sidebarBg;
  const rawCanvasBg =
    customSurface ??
    (customBg
      ? mixHex(customBg, '#FFFFFF', isDark ? 0.055 : 0.72)
      : base.canvasBg);
  const rawReadingBg = customSurface ?? base.readingBg;
  const rawSubtleBg = customSurface
    ? mixHex(customSurface, isDark ? '#FFFFFF' : '#000000', 0.035)
    : base.subtleBg;
  const rawCardBg =
    customCard ??
    (customSurface
      ? mixHex(customSurface, '#FFFFFF', isDark ? 0.045 : 0.3)
      : base.cardBg);
  const rawElevatedBg = customCard
    ? mixHex(customCard, '#FFFFFF', isDark ? 0.065 : 0.5)
    : customSurface
      ? mixHex(customSurface, '#FFFFFF', isDark ? 0.095 : 0.6)
      : customBg
        ? mixHex(customBg, '#FFFFFF', isDark ? 0.12 : 0.9)
        : base.elevatedBg;
  const rawInputBg = customBg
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

  const customButton = normalizeHex(config.customButtonHex);
  const accentSolid =
    customButton ??
    (customAccent
      ? deriveCustomSolid(customAccent, isDark)
      : isDark
        ? accentDef.darkSolid
        : accentDef.lightSolid);
  // One foreground is used for normal, hover and pressed buttons throughout the app.
  const preferredInk = pickReadableOnColor(accentSolid);
  const accentSolidOn =
    contrastRatio(accentSolid, preferredInk) >= 4.5 ? preferredInk : '#000000';
  const stateTarget = accentSolidOn === '#FFFFFF' ? '#000000' : '#FFFFFF';
  const stateTone = (color: string) =>
    legibleTone(color, accentSolidOn, stateTarget);
  const accentSolidHover = stateTone(
    customButton || customAccent
      ? mixHex(accentSolid, stateTarget, 0.12)
      : isDark
        ? accentDef.darkSolidHover
        : accentDef.lightSolidHover,
  );
  const accentSolidActive = stateTone(
    customButton || customAccent
      ? mixHex(accentSolid, stateTarget, 0.22)
      : isDark
        ? accentDef.darkSolidActive
        : accentDef.lightSolidActive,
  );
  const accentOn = pickReadableOnColor(accentInk, '#121210', '#FFFFFF');

  const surfaces = applySurfacePairingAndBorders(
    {
      railBg: rawRailBg,
      appBg: rawAppBg,
      sidebarBg: rawSidebarBg,
      canvasBg: rawCanvasBg,
      readingBg: rawReadingBg,
      subtleBg: rawSubtleBg,
      cardBg: rawCardBg,
      elevatedBg: rawElevatedBg,
      inputBg: rawInputBg,
      borderSubtle: base.borderSubtle,
      borderDefault: base.borderDefault,
      borderStrong: base.borderStrong,
      cardRim: isDark ? 'inset 0 1px 0 rgba(255, 255, 255, 0.035)' : 'none',
    },
    surfacePairing,
    borderContrast,
    componentTintStrength,
    accentInk,
    isDark,
    Boolean(customCard),
  );

  // Explicit overrides describe the final sampled color, after surface pairing.
  if (customBg) surfaces.appBg = customBg;
  if (customSurface) surfaces.canvasBg = customSurface;
  surfaces.inputBg = normalizeHex(config.customInputHex) ?? surfaces.inputBg;

  const accentSoft = hexToRgba(accentInk, isDark ? 0.12 : 0.1);
  const accentRing = hexToRgba(accentInk, isDark ? 0.34 : 0.26);
  const badgeBg = hexToRgba(accentInk, isDark ? 0.12 : 0.09);
  const badgeBorder = hexToRgba(accentInk, isDark ? 0.28 : 0.22);

  /* Desaturated Harmonious Semantic Statuses */
  const danger = isDark ? '#E87676' : '#C42B2B';
  const warning = isDark ? '#E7B052' : '#A86209';
  const info = isDark ? '#7DD3FC' : '#246DB2';
  const romance = isDark ? '#E67AA1' : '#B3325F';
  const success = isDark ? '#5EC48B' : '#197D4F';

  const prose = resolveProseLayer(
    paper,
    base,
    surfaces.readingBg,
    surfaces.cardBg,
    surfaces.elevatedBg,
    accentInk,
  );
  const syntax = resolveSyntaxLayer(base, surfaces.inputBg, accentInk);

  const style = isVisualStyle(config.visualStyle)
    ? config.visualStyle
    : 'standard';
  const tones = VISUAL_STYLES[style][base.colorScheme];
  const viz = tones.map((color) =>
    legibleTone(
      color,
      surfaces.canvasBg,
      pickReadableOnColor(surfaces.canvasBg, '#000000'),
      3,
    ),
  );
  if (style !== 'standard') {
    [syntax.fn, syntax.str, syntax.kw, syntax.prop, syntax.num, syntax.type] =
      tones;
  }
  const syntaxTarget = pickReadableOnColor(syntax.bg, '#000000');
  for (const key of [
    'fg',
    'gutter',
    'gutterActive',
    'kw',
    'fn',
    'str',
    'num',
    'type',
    'cmt',
    'op',
    'prop',
  ] as const) {
    syntax[key] = legibleTone(syntax[key], syntax.bg, syntaxTarget);
  }

  const cssVars: Record<string, string> = {
    /* 1. Unified Semantic Surface Ladder (L0 -> L5 + Reading) */
    '--ui-surface-app': surfaces.appBg,
    '--ui-surface-rail': surfaces.railBg,
    '--ui-surface-sidebar': surfaces.sidebarBg,
    '--ui-surface-canvas': surfaces.canvasBg,
    '--ui-surface-reading': surfaces.readingBg,
    '--ui-surface-elevated': surfaces.elevatedBg,
    '--ui-surface-subtle': surfaces.subtleBg,
    '--ui-surface-card': surfaces.cardBg,
    '--ui-surface-input': surfaces.inputBg,
    '--ui-surface-hover': base.hoverBg,
    '--ui-surface-active': accentSoft,
    '--ui-surface-overlay': base.overlayBg,

    /* 2. Unified Semantic Ink Ladder */
    '--ui-ink-primary': base.inkPrimary,
    '--ui-ink-secondary': base.inkSecondary,
    '--ui-ink-muted': base.inkMuted,
    '--ui-ink-inverse': accentOn,

    /* 3. Unified Semantic Border Ladder */
    '--ui-border-subtle': surfaces.borderSubtle,
    '--ui-border-default': surfaces.borderDefault,
    '--ui-border-strong': surfaces.borderStrong,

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
    '--ui-card-rim': surfaces.cardRim,
    '--ui-shadow-sm': isDark
      ? '0 2px 8px rgba(0, 0, 0, 0.34)'
      : '0 2px 6px rgba(15, 23, 42, 0.06)',
    '--ui-shadow-md': isDark
      ? '0 10px 28px rgba(0, 0, 0, 0.5)'
      : '0 8px 24px rgba(15, 23, 42, 0.11)',
    '--ui-shadow-lg': isDark
      ? '0 20px 48px rgba(0, 0, 0, 0.66)'
      : '0 18px 42px rgba(15, 23, 42, 0.16)',

    /* Legacy Token Aliases (so ALL existing components inherit automatically) */
    '--bg': surfaces.appBg,
    '--panel': surfaces.canvasBg,
    '--panel-elevated': surfaces.elevatedBg,
    '--card-bg': surfaces.cardBg,
    '--input-bg': surfaces.inputBg,
    '--input-border': surfaces.borderDefault,
    '--reading': prose.bg,
    '--line': surfaces.borderDefault,
    '--line-strong': surfaces.borderStrong,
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
    config: {
      ...config,
      surfacePairing,
      borderContrast,
      componentTintStrength,
      readingPaper: paper,
    },
    colorScheme: base.colorScheme,
    legacyTheme: base.legacyTheme,
    cssVars,
  };
}

export function sanitizeThemePaletteConfig(
  raw: Partial<ThemePaletteConfig> | null | undefined,
): ThemePaletteConfig | null {
  if (!raw || typeof raw !== 'object') return null;
  const validBase = SURFACE_BASES.some((b) => b.id === raw.baseId)
    ? (raw.baseId as SurfaceBaseId)
    : null;
  const validAccent = ACCENT_PALETTES.some((a) => a.id === raw.accentId)
    ? (raw.accentId as AccentPaletteId)
    : null;
  if (!validBase || !validAccent) return null;

  const customAccentHex = normalizeHex(raw.customAccentHex);
  const customBgHex = normalizeHex(raw.customBgHex);
  const customSurfaceHex = normalizeHex(raw.customSurfaceHex);
  const customCardHex = normalizeHex(raw.customCardHex);
  const customButtonHex = normalizeHex(raw.customButtonHex);
  const customInputHex = normalizeHex(raw.customInputHex);
  const visualStyle = isVisualStyle(raw.visualStyle)
    ? raw.visualStyle
    : 'standard';

  const validPairing: SurfacePairingId = SURFACE_PAIRING_OPTIONS.some(
    (p) => p.id === raw.surfacePairing,
  )
    ? (raw.surfacePairing as SurfacePairingId)
    : 'balanced';

  const validBorder: BorderContrastId = BORDER_CONTRAST_OPTIONS.some(
    (b) => b.id === raw.borderContrast,
  )
    ? (raw.borderContrast as BorderContrastId)
    : 'standard';

  const componentTintStrength = clampTintStrength(raw.componentTintStrength);

  const validPaper: ReadingPaperId = READING_PAPER_OPTIONS.some(
    (p) => p.id === raw.readingPaper,
  )
    ? (raw.readingPaper as ReadingPaperId)
    : 'theme';

  const presetId = findMatchingPresetId(
    validBase,
    validAccent,
    Boolean(
      customAccentHex ||
      customBgHex ||
      customSurfaceHex ||
      customCardHex ||
      customButtonHex ||
      customInputHex,
    ),
    validPairing,
    validBorder,
    componentTintStrength,
  );

  return {
    presetId,
    baseId: validBase,
    accentId: validAccent,
    surfacePairing: validPairing,
    borderContrast: validBorder,
    componentTintStrength,
    readingPaper: validPaper,
    ...(customAccentHex ? { customAccentHex } : {}),
    ...(customBgHex ? { customBgHex } : {}),
    ...(customSurfaceHex ? { customSurfaceHex } : {}),
    ...(customCardHex ? { customCardHex } : {}),
    ...(customInputHex ? { customInputHex } : {}),
    ...(customButtonHex ? { customButtonHex } : {}),
    ...(visualStyle !== 'standard' ? { visualStyle } : {}),
  };
}

export function loadThemePaletteConfig(
  fallbackLegacyTheme: LegacyThemeMode,
): ThemePaletteConfig {
  try {
    const raw = localStorage.getItem(THEME_PALETTE_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<ThemePaletteConfig>;
      const sanitized = sanitizeThemePaletteConfig(parsed);
      if (sanitized) return sanitized;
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

export function loadSavedThemePresets(): SavedThemePreset[] {
  if (typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(SAVED_THEME_PRESETS_STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const valid: SavedThemePreset[] = [];
    for (const item of parsed) {
      if (!item || typeof item !== 'object') continue;
      const rec = item as Partial<SavedThemePreset>;
      const config = sanitizeThemePaletteConfig(rec.config);
      if (
        typeof rec.id === 'string' &&
        typeof rec.name === 'string' &&
        config
      ) {
        valid.push({
          id: rec.id,
          name: rec.name.trim() || '自定义方案',
          config,
          createdAt:
            typeof rec.createdAt === 'number' && Number.isFinite(rec.createdAt)
              ? rec.createdAt
              : Date.now(),
        });
      }
    }
    return valid;
  } catch {
    return [];
  }
}

export function saveUserThemePreset(
  name: string,
  config: ThemePaletteConfig,
): SavedThemePreset[] {
  const cleanName = name.trim().slice(0, 24) || '我的配色';
  const existing = loadSavedThemePresets();
  const nextItem: SavedThemePreset = {
    id: `user-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    name: cleanName,
    config: sanitizeThemePaletteConfig(config) ?? config,
    createdAt: Date.now(),
  };
  const next = [nextItem, ...existing].slice(0, 16);
  try {
    localStorage.setItem(SAVED_THEME_PRESETS_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // ignore storage errors
  }
  return next;
}

export function deleteUserThemePreset(id: string): SavedThemePreset[] {
  const next = loadSavedThemePresets().filter((item) => item.id !== id);
  try {
    localStorage.setItem(SAVED_THEME_PRESETS_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // ignore storage errors
  }
  return next;
}

export function serializeThemePaletteConfig(
  config: ThemePaletteConfig,
): string {
  return JSON.stringify(
    {
      schema: 'seamind-theme-palette@3',
      ...config,
    },
    null,
    2,
  );
}

export function parseThemePaletteConfigJson(
  text: string,
): ThemePaletteConfig | null {
  try {
    const parsed = JSON.parse(text) as Partial<ThemePaletteConfig>;
    if (
      COLOR_FIELDS.some(
        ([key]) => parsed[key] !== undefined && !normalizeHex(parsed[key]),
      )
    )
      return null;
    if (parsed.visualStyle !== undefined && !isVisualStyle(parsed.visualStyle))
      return null;
    return sanitizeThemePaletteConfig(parsed);
  } catch {
    return null;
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
    root.dataset.themePairing = resolved.config.surfacePairing ?? 'balanced';
    root.dataset.themeBorder = resolved.config.borderContrast ?? 'standard';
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
