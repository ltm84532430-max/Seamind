export interface FeedReadingPreferences {
  density: 'comfortable' | 'compact';
  fontSize: number;
  width: 'narrow' | 'standard' | 'wide';
  paper: 'theme' | 'warm';
}

const storageKey = 'seamind:feed-reading-preferences';
export const defaultFeedReadingPreferences: FeedReadingPreferences = {
  density: 'comfortable',
  fontSize: 16,
  width: 'standard',
  paper: 'theme',
};

export function readFeedReadingPreferences(): FeedReadingPreferences {
  try {
    const value = JSON.parse(localStorage.getItem(storageKey) ?? '{}');
    return {
      density: value.density === 'compact' ? 'compact' : 'comfortable',
      fontSize: Number.isInteger(value.fontSize)
        ? Math.max(13, Math.min(24, value.fontSize))
        : 16,
      width:
        value.width === 'narrow' || value.width === 'wide'
          ? value.width
          : 'standard',
      paper: value.paper === 'warm' ? 'warm' : 'theme',
    };
  } catch {
    return defaultFeedReadingPreferences;
  }
}

export function persistFeedReadingPreferences(
  preferences: FeedReadingPreferences,
) {
  try {
    localStorage.setItem(storageKey, JSON.stringify(preferences));
  } catch {
    /* Use session preferences. */
  }
}
