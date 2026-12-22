import { create } from 'zustand';
import {
  aiCollapsedStorageKey,
  mindmapMediaBoundsStorageKey,
  mindmapStyleStorageKey,
  nodeSpacingStorageKey,
  normalizeMindmapMediaBounds,
  readAiCollapsed,
  readMindmapMediaBounds,
  readMindmapStyle,
  readNodeSpacing,
  readProviderSettings,
  readTheme,
  settingsStorageKey,
  themeStorageKey,
  type MindmapMediaBounds,
  type MindmapStyle,
  type NodeSpacing,
  type ProviderSettings,
  type Theme,
} from '../app/app-storage';
import { THEME_OPTIONS } from '../app/workspace-registry';
import { loadCatPetPrefs, saveCatPetPrefs } from '../pet/cat-pet-prefs';
import type { CatPetPrefs } from '../pet/cat-pet-types';
import { loadDogPetPrefs, saveDogPetPrefs } from '../pet/dog-pet-prefs';
import type { DogPetPrefs } from '../pet/dog-pet-types';
import {
  applyThemePaletteToDocument,
  autoFixPaletteContrast,
  configFromLegacyTheme,
  configFromPreset,
  loadThemePaletteConfig,
  type ColorField,
  sanitizeThemePaletteConfig,
  saveThemePaletteConfig,
  type AccentPaletteId,
  type BorderContrastId,
  type ReadingPaperId,
  type SurfaceBaseId,
  type SurfacePairingId,
  type ThemePaletteConfig,
  type ThemePresetId,
} from '../ui/theme-engine';

function safeSetItem(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // ignore storage errors
  }
}

function commitThemePalette(nextConfig: ThemePaletteConfig): {
  theme: Theme;
  themePalette: ThemePaletteConfig;
} {
  nextConfig = sanitizeThemePaletteConfig(nextConfig) ?? nextConfig;
  saveThemePaletteConfig(nextConfig);
  const resolved = applyThemePaletteToDocument(nextConfig);
  safeSetItem(themeStorageKey, resolved.legacyTheme);
  return {
    theme: resolved.legacyTheme,
    themePalette: nextConfig,
  };
}

const initialLegacyTheme = readTheme();
const initialPalette = loadThemePaletteConfig(initialLegacyTheme);
const initialResolved = applyThemePaletteToDocument(initialPalette);

export interface PreferencesStoreState {
  theme: Theme;
  themePalette: ThemePaletteConfig;
  mindmapStyle: MindmapStyle;
  nodeSpacing: NodeSpacing;
  mindmapMediaBounds: MindmapMediaBounds;
  aiCollapsed: boolean;
  providerSettings: ProviderSettings;
  apiKeySaved: boolean;
  catPetPrefs: CatPetPrefs;
  dogPetPrefs: DogPetPrefs;
  petChaseSignal: number;
  hasDogAlert: boolean;

  setTheme: (theme: Theme | ((prev: Theme) => Theme)) => void;
  cycleTheme: () => void;
  selectThemePreset: (presetId: ThemePresetId) => void;
  setThemeBase: (baseId: SurfaceBaseId) => void;
  setThemeAccent: (accentId: AccentPaletteId) => void;
  setSurfacePairing: (surfacePairing: SurfacePairingId) => void;
  setBorderContrast: (borderContrast: BorderContrastId) => void;
  setComponentTintStrength: (strength: number) => void;
  setReadingPaper: (paper: ReadingPaperId) => void;
  setThemeCustomHex: (patch: Partial<Record<ColorField, string>>) => void;
  applyThemePaletteConfig: (config: ThemePaletteConfig) => void;
  autoFixThemeContrast: () => void;
  resetThemeCustomHex: () => void;
  setMindmapStyle: (style: MindmapStyle) => void;
  setNodeSpacing: (
    spacing: NodeSpacing | ((prev: NodeSpacing) => NodeSpacing),
  ) => void;
  setMindmapMediaBounds: (
    bounds:
      MindmapMediaBounds | ((prev: MindmapMediaBounds) => MindmapMediaBounds),
  ) => void;
  setAiCollapsed: (collapsed: boolean | ((prev: boolean) => boolean)) => void;
  setProviderSettings: (
    settings: ProviderSettings | ((prev: ProviderSettings) => ProviderSettings),
  ) => void;
  setApiKeySaved: (saved: boolean) => void;
  updateCatPetPrefs: (updater: (prev: CatPetPrefs) => CatPetPrefs) => void;
  updateDogPetPrefs: (updater: (prev: DogPetPrefs) => DogPetPrefs) => void;
  triggerPetChase: () => void;
  setHasDogAlert: (alert: boolean) => void;
}

export const usePreferencesStore = create<PreferencesStoreState>((set) => ({
  theme: initialResolved.legacyTheme,
  themePalette: initialPalette,
  mindmapStyle: readMindmapStyle(),
  nodeSpacing: readNodeSpacing(),
  mindmapMediaBounds: readMindmapMediaBounds(),
  aiCollapsed: readAiCollapsed(),
  providerSettings: readProviderSettings(),
  apiKeySaved: false,
  catPetPrefs: loadCatPetPrefs(),
  dogPetPrefs: loadDogPetPrefs(),
  petChaseSignal: 0,
  hasDogAlert: false,

  setTheme: (nextOrUpdater) =>
    set((state) => {
      const next =
        typeof nextOrUpdater === 'function'
          ? nextOrUpdater(state.theme)
          : nextOrUpdater;
      return commitThemePalette(configFromLegacyTheme(next));
    }),

  cycleTheme: () =>
    set((state) => {
      const next = THEME_OPTIONS[state.theme]?.next ?? 'dark';
      return commitThemePalette(configFromLegacyTheme(next));
    }),

  selectThemePreset: (presetId) =>
    set(() => commitThemePalette(configFromPreset(presetId))),

  setThemeBase: (baseId) =>
    set(({ themePalette }) =>
      commitThemePalette({
        ...themePalette,
        baseId,
        customBgHex: undefined,
        customSurfaceHex: undefined,
      }),
    ),

  setThemeAccent: (accentId) =>
    set(({ themePalette }) =>
      commitThemePalette({
        ...themePalette,
        accentId,
        customAccentHex: undefined,
      }),
    ),

  setSurfacePairing: (surfacePairing) =>
    set(({ themePalette }) =>
      commitThemePalette({ ...themePalette, surfacePairing }),
    ),

  setBorderContrast: (borderContrast) =>
    set(({ themePalette }) =>
      commitThemePalette({ ...themePalette, borderContrast }),
    ),

  setComponentTintStrength: (componentTintStrength) =>
    set(({ themePalette }) =>
      commitThemePalette({ ...themePalette, componentTintStrength }),
    ),

  setReadingPaper: (readingPaper) =>
    set(({ themePalette }) =>
      commitThemePalette({ ...themePalette, readingPaper }),
    ),

  setThemeCustomHex: (patch) =>
    set(({ themePalette }) =>
      commitThemePalette({ ...themePalette, ...patch }),
    ),

  applyThemePaletteConfig: (config) => set(() => commitThemePalette(config)),

  autoFixThemeContrast: () =>
    set(({ themePalette }) =>
      commitThemePalette(autoFixPaletteContrast(themePalette)),
    ),

  resetThemeCustomHex: () =>
    set(
      ({
        themePalette: { baseId, accentId, surfacePairing, borderContrast },
      }) =>
        commitThemePalette({
          presetId: 'custom',
          baseId,
          accentId,
          surfacePairing,
          borderContrast,
        }),
    ),

  setMindmapStyle: (style) => {
    safeSetItem(mindmapStyleStorageKey, style);
    set({ mindmapStyle: style });
  },

  setNodeSpacing: (nextOrUpdater) =>
    set((state) => {
      const next =
        typeof nextOrUpdater === 'function'
          ? nextOrUpdater(state.nodeSpacing)
          : nextOrUpdater;
      safeSetItem(nodeSpacingStorageKey, JSON.stringify(next));
      return { nodeSpacing: next };
    }),

  setMindmapMediaBounds: (nextOrUpdater) =>
    set((state) => {
      const raw =
        typeof nextOrUpdater === 'function'
          ? nextOrUpdater(state.mindmapMediaBounds)
          : nextOrUpdater;
      const normalized = normalizeMindmapMediaBounds(raw);
      safeSetItem(mindmapMediaBoundsStorageKey, JSON.stringify(normalized));
      return { mindmapMediaBounds: normalized };
    }),

  setAiCollapsed: (nextOrUpdater) =>
    set((state) => {
      const next =
        typeof nextOrUpdater === 'function'
          ? nextOrUpdater(state.aiCollapsed)
          : nextOrUpdater;
      safeSetItem(aiCollapsedStorageKey, next ? '1' : '0');
      return { aiCollapsed: next };
    }),

  setProviderSettings: (nextOrUpdater) =>
    set((state) => {
      const next =
        typeof nextOrUpdater === 'function'
          ? nextOrUpdater(state.providerSettings)
          : nextOrUpdater;
      safeSetItem(settingsStorageKey, JSON.stringify(next));
      return { providerSettings: next };
    }),

  setApiKeySaved: (saved) => set({ apiKeySaved: saved }),

  updateCatPetPrefs: (updater) =>
    set((state) => {
      const next = updater(state.catPetPrefs);
      saveCatPetPrefs(next);
      return { catPetPrefs: next };
    }),

  updateDogPetPrefs: (updater) =>
    set((state) => {
      const next = updater(state.dogPetPrefs);
      saveDogPetPrefs(next);
      return { dogPetPrefs: next };
    }),

  triggerPetChase: () =>
    set((state) => ({ petChaseSignal: state.petChaseSignal + 1 })),

  setHasDogAlert: (alert) => set({ hasDogAlert: alert }),
}));
