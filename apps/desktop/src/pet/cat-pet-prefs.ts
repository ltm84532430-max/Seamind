import type {
  CatMoodMode,
  CatPetPrefs,
  CatSkinId,
  PetSizePreset,
} from './cat-pet-types';

const CAT_PET_PREFS_STORAGE_KEY = 'seamind:cat-pet-prefs:v1';

const VALID_SKINS: ReadonlySet<CatSkinId> = new Set([
  'obsidian',
  'tuxedo',
  'ginger',
  'sketch',
]);

const VALID_SIZES: ReadonlySet<PetSizePreset> = new Set([
  'mini',
  'compact',
  'classic',
]);

const VALID_MOODS: ReadonlySet<CatMoodMode> = new Set([
  'adaptive',
  'calm',
  'playful',
  'nap',
]);

export const DEFAULT_CAT_PET_PREFS: CatPetPrefs = {
  enabled: true,
  skin: 'obsidian',
  sizePreset: 'mini',
  mood: 'adaptive',
  toolScopeMode: 'focused',
  allowWallJump: true,
  showWhispers: true,
  showColliderDebug: false,
  lastXRatio: 0.78,
};

export function loadCatPetPrefs(): CatPetPrefs {
  try {
    const raw = localStorage.getItem(CAT_PET_PREFS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_CAT_PET_PREFS };
    const parsed = JSON.parse(raw) as Partial<CatPetPrefs>;
    return {
      enabled:
        typeof parsed.enabled === 'boolean'
          ? parsed.enabled
          : DEFAULT_CAT_PET_PREFS.enabled,
      skin:
        parsed.skin && VALID_SKINS.has(parsed.skin)
          ? parsed.skin
          : DEFAULT_CAT_PET_PREFS.skin,
      sizePreset:
        parsed.sizePreset && VALID_SIZES.has(parsed.sizePreset)
          ? parsed.sizePreset
          : DEFAULT_CAT_PET_PREFS.sizePreset,
      mood:
        parsed.mood && VALID_MOODS.has(parsed.mood)
          ? parsed.mood
          : DEFAULT_CAT_PET_PREFS.mood,
      toolScopeMode:
        parsed.toolScopeMode === 'all' || parsed.toolScopeMode === 'focused'
          ? parsed.toolScopeMode
          : DEFAULT_CAT_PET_PREFS.toolScopeMode,
      allowWallJump:
        typeof parsed.allowWallJump === 'boolean'
          ? parsed.allowWallJump
          : DEFAULT_CAT_PET_PREFS.allowWallJump,
      showWhispers:
        typeof parsed.showWhispers === 'boolean'
          ? parsed.showWhispers
          : DEFAULT_CAT_PET_PREFS.showWhispers,
      showColliderDebug:
        typeof parsed.showColliderDebug === 'boolean'
          ? parsed.showColliderDebug
          : DEFAULT_CAT_PET_PREFS.showColliderDebug,
      lastXRatio:
        typeof parsed.lastXRatio === 'number' &&
        Number.isFinite(parsed.lastXRatio)
          ? Math.max(0.06, Math.min(0.94, parsed.lastXRatio))
          : DEFAULT_CAT_PET_PREFS.lastXRatio,
    };
  } catch {
    return { ...DEFAULT_CAT_PET_PREFS };
  }
}

export function saveCatPetPrefs(prefs: CatPetPrefs): void {
  try {
    localStorage.setItem(CAT_PET_PREFS_STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore storage quota errors
  }
}
