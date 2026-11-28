import type { PetSizePreset } from './cat-pet-types';
import type {
  DogMentorPersona,
  DogMoodMode,
  DogPetPrefs,
  DogProactiveLevel,
  DogSkinId,
} from './dog-pet-types';

const DOG_PET_PREFS_STORAGE_KEY = 'seamind:dog-pet-prefs:v1';

const VALID_SKINS: ReadonlySet<DogSkinId> = new Set([
  'shiba',
  'border',
  'corgi',
  'sketch',
]);

const VALID_SIZES: ReadonlySet<PetSizePreset> = new Set([
  'mini',
  'compact',
  'classic',
]);

const VALID_MOODS: ReadonlySet<DogMoodMode> = new Set([
  'adaptive',
  'calm',
  'playful',
  'nap',
]);

const VALID_PROACTIVE: ReadonlySet<DogProactiveLevel> = new Set([
  'silent',
  'light',
  'companion',
  'strict',
]);

const VALID_PERSONAS: ReadonlySet<DogMentorPersona> = new Set([
  'gentle',
  'interviewer',
  'socratic',
]);

export const DEFAULT_DOG_PET_PREFS: DogPetPrefs = {
  enabled: true,
  skin: 'shiba',
  sizePreset: 'mini',
  mood: 'adaptive',
  proactiveLevel: 'companion',
  persona: 'gentle',
  dwellQuizMinutes: 25,
  dwellBreakMinutes: 45,
  allowChaseCat: true,
  allowWallJump: true,
  showWhispers: true,
  lastXRatio: 0.24,
};

export function loadDogPetPrefs(): DogPetPrefs {
  try {
    const raw = localStorage.getItem(DOG_PET_PREFS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_DOG_PET_PREFS };
    const parsed = JSON.parse(raw) as Partial<DogPetPrefs>;
    const dwellQuizMinutes =
      typeof parsed.dwellQuizMinutes === 'number' &&
      Number.isFinite(parsed.dwellQuizMinutes)
        ? Math.max(5, Math.min(120, Math.round(parsed.dwellQuizMinutes)))
        : DEFAULT_DOG_PET_PREFS.dwellQuizMinutes;
    const dwellBreakMinutes =
      typeof parsed.dwellBreakMinutes === 'number' &&
      Number.isFinite(parsed.dwellBreakMinutes)
        ? Math.max(
            dwellQuizMinutes + 5,
            Math.min(180, Math.round(parsed.dwellBreakMinutes)),
          )
        : DEFAULT_DOG_PET_PREFS.dwellBreakMinutes;
    return {
      enabled:
        typeof parsed.enabled === 'boolean'
          ? parsed.enabled
          : DEFAULT_DOG_PET_PREFS.enabled,
      skin:
        parsed.skin && VALID_SKINS.has(parsed.skin)
          ? parsed.skin
          : DEFAULT_DOG_PET_PREFS.skin,
      sizePreset:
        parsed.sizePreset && VALID_SIZES.has(parsed.sizePreset)
          ? parsed.sizePreset
          : DEFAULT_DOG_PET_PREFS.sizePreset,
      mood:
        parsed.mood && VALID_MOODS.has(parsed.mood)
          ? parsed.mood
          : DEFAULT_DOG_PET_PREFS.mood,
      proactiveLevel:
        parsed.proactiveLevel && VALID_PROACTIVE.has(parsed.proactiveLevel)
          ? parsed.proactiveLevel
          : DEFAULT_DOG_PET_PREFS.proactiveLevel,
      persona:
        parsed.persona && VALID_PERSONAS.has(parsed.persona)
          ? parsed.persona
          : DEFAULT_DOG_PET_PREFS.persona,
      dwellQuizMinutes,
      dwellBreakMinutes,
      allowChaseCat:
        typeof parsed.allowChaseCat === 'boolean'
          ? parsed.allowChaseCat
          : DEFAULT_DOG_PET_PREFS.allowChaseCat,
      allowWallJump:
        typeof parsed.allowWallJump === 'boolean'
          ? parsed.allowWallJump
          : DEFAULT_DOG_PET_PREFS.allowWallJump,
      showWhispers:
        typeof parsed.showWhispers === 'boolean'
          ? parsed.showWhispers
          : DEFAULT_DOG_PET_PREFS.showWhispers,
      lastXRatio:
        typeof parsed.lastXRatio === 'number' &&
        Number.isFinite(parsed.lastXRatio)
          ? Math.max(0.06, Math.min(0.94, parsed.lastXRatio))
          : DEFAULT_DOG_PET_PREFS.lastXRatio,
    };
  } catch {
    return { ...DEFAULT_DOG_PET_PREFS };
  }
}

export function saveDogPetPrefs(prefs: DogPetPrefs): void {
  try {
    localStorage.setItem(DOG_PET_PREFS_STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore storage quota errors
  }
}
