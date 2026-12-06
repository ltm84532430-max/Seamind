import { describe, expect, it, beforeEach } from 'vitest';
import { readTheme, themeStorageKey } from '../src/app/app-storage';
import { mapNodeColor } from '../src/app/app-style-utils';
import {
  ACCENT_PALETTES,
  COLOR_SCALES,
  READING_PAPER_OPTIONS,
  SURFACE_BASES,
  THEME_PRESETS,
  configFromPreset,
  contrastRatio,
  loadThemePaletteConfig,
  resolveThemeTokens,
  saveThemePaletteConfig,
} from '../src/ui/theme-engine';

const localStorageMock = (() => {
  let store: Record<string, string> = {};
  return {
    getItem: (key: string) => store[key] ?? null,
    setItem: (key: string, value: string) => {
      store[key] = value.toString();
    },
    removeItem: (key: string) => {
      delete store[key];
    },
    clear: () => {
      store = {};
    },
  };
})();

Object.defineProperty(globalThis, 'localStorage', {
  value: localStorageMock,
  configurable: true,
  writable: true,
});

describe('SeaMind 4-Theme System', () => {
  beforeEach(() => {
    localStorageMock.clear();
  });

  it('reads stored themes correctly including navy and purple', () => {
    localStorage.setItem(themeStorageKey, 'navy');
    expect(readTheme()).toBe('navy');

    localStorage.setItem(themeStorageKey, 'purple');
    expect(readTheme()).toBe('purple');

    localStorage.setItem(themeStorageKey, 'dark');
    expect(readTheme()).toBe('dark');

    localStorage.setItem(themeStorageKey, 'light');
    expect(readTheme()).toBe('light');

    localStorage.setItem(themeStorageKey, 'invalid');
    expect(readTheme()).toBe('dark');
  });

  it('computes tailored mindmap node colors for navy theme', () => {
    const navyColor1 = mapNodeColor('gray', 1, '1.1', 'navy');
    const navyColorRoots = mapNodeColor('roots', 1, '1.1', 'navy');
    const navyRoot = mapNodeColor('warm', 0, '1', 'navy');

    expect(navyColor1).toBe('#7fd4f5');
    expect(navyColorRoots).toBe('#2abfd8');
    expect(navyRoot).toBe('#e0f7ff');

    const navyBranch1 = mapNodeColor('warm', 1, '1.1', 'navy');
    const navyBranch2 = mapNodeColor('warm', 1, '1.2', 'navy');
    expect(navyBranch1).toBe('#2abfd8');
    expect(navyBranch2).toBe('#7fd4f5');
  });

  it('computes tailored mindmap node colors for purple theme', () => {
    const purpleColor1 = mapNodeColor('gray', 1, '1.1', 'purple');
    const purpleColorRoots = mapNodeColor('roots', 1, '1.1', 'purple');
    const purpleRoot = mapNodeColor('warm', 0, '1', 'purple');

    expect(purpleColor1).toBe('#b49cff');
    expect(purpleColorRoots).toBe('#8b74e8');
    expect(purpleRoot).toBe('#f6f0ff');

    const purpleBranch1 = mapNodeColor('warm', 1, '1.1', 'purple');
    const purpleBranch2 = mapNodeColor('warm', 1, '1.2', 'purple');
    expect(purpleBranch1).toBe('#b49cff');
    expect(purpleBranch2).toBe('#d4c4ff');
  });

  it('ensures themes-extended.css defines full contrasts for badges, toolbars and workspace', async () => {
    const fs = await import('node:fs');
    const path = await import('node:path');
    const cssPath = path.resolve(__dirname, '../src/themes-extended.css');
    const cssContent = fs.readFileSync(cssPath, 'utf-8');

    // Document badges in file list
    expect(cssContent).toContain(".app-shell[data-theme='navy'] .doc-badge");
    expect(cssContent).toContain(".app-shell[data-theme='purple'] .doc-badge");

    // Toolbar controls (History, SVG/HTML, Fullscreen, Format Badge)
    expect(cssContent).toContain(
      ".app-shell[data-theme='navy'] .source-history-button",
    );
    expect(cssContent).toContain(
      ".app-shell[data-theme='purple'] .source-history-button",
    );
    expect(cssContent).toContain(
      ".app-shell[data-theme='navy'] .source-insert-tools button",
    );
    expect(cssContent).toContain(
      ".app-shell[data-theme='purple'] .source-insert-tools button",
    );
    expect(cssContent).toContain(
      ".app-shell[data-theme='navy'] .markdown-fullscreen-button",
    );
    expect(cssContent).toContain(
      ".app-shell[data-theme='purple'] .markdown-fullscreen-button",
    );

    // Library search & footer
    expect(cssContent).toContain(
      ".app-shell[data-theme='navy'] .library-search-input-wrap",
    );
    expect(cssContent).toContain(
      ".app-shell[data-theme='purple'] .library-search-input-wrap",
    );
    expect(cssContent).toContain(
      ".app-shell[data-theme='navy'] .library-footer",
    );
    expect(cssContent).toContain(
      ".app-shell[data-theme='purple'] .library-footer",
    );

    // Workspace switcher & Markmap nodes
    expect(cssContent).toContain(
      ".app-shell[data-theme='navy'] .workspace-switcher",
    );
    expect(cssContent).toContain(
      ".app-shell[data-theme='purple'] .workspace-switcher",
    );
    expect(cssContent).toMatch(
      /\.app-shell\[data-theme='navy'\][\s\S]*?\.markmap-node\[data-depth='0'\]/,
    );
    expect(cssContent).toMatch(
      /\.app-shell\[data-theme='purple'\][\s\S]*?\.markmap-node\[data-depth='0'\]/,
    );
  });
});

describe('Unified Theme Palette Engine', () => {
  beforeEach(() => {
    localStorageMock.clear();
  });

  it('includes exact curated 50-900 scales for Crimson, Graphite, Rose, Amber, and Sky', () => {
    expect(COLOR_SCALES.crimson[600]).toBe('#DC2626');
    expect(COLOR_SCALES.graphite[900]).toBe('#1F1F1C');
    expect(COLOR_SCALES.graphite[50]).toBe('#F8F7F4');
    expect(COLOR_SCALES.rose[400]).toBe('#E85D8B');
    expect(COLOR_SCALES.amber[400]).toBe('#F59E0B');
    expect(COLOR_SCALES.sky[500]).toBe('#4DA3E2');
  });

  it('resolves all 9 curated presets into unified 2.0 --ui-* and legacy CSS tokens', () => {
    expect(THEME_PRESETS).toHaveLength(9);

    const graphiteDark = resolveThemeTokens(configFromPreset('dark'));
    expect(graphiteDark.colorScheme).toBe('dark');
    expect(graphiteDark.legacyTheme).toBe('dark');
    expect(graphiteDark.cssVars['--ui-surface-canvas']).toBe('#20201D');
    expect(graphiteDark.cssVars['--ui-accent-solid']).toBe('#167B6E');
    expect(graphiteDark.cssVars['--ui-accent-ink']).toBe('#58D5C2');
    expect(graphiteDark.cssVars['--ui-accent-solid-on']).toBe('#FFFFFF');
    expect(graphiteDark.cssVars['--bg']).toBe(
      graphiteDark.cssVars['--ui-surface-app'],
    );

    const tealPreset = resolveThemeTokens(configFromPreset('teal'));
    expect(tealPreset.legacyTheme).toBe('dark');
    expect(tealPreset.cssVars['--ui-surface-canvas']).toBe('#183034');

    const ivoryPreset = resolveThemeTokens(configFromPreset('ivory'));
    expect(ivoryPreset.colorScheme).toBe('light');
    expect(ivoryPreset.cssVars['--ui-surface-canvas']).toBe('#FAF8F4');
    expect(ivoryPreset.cssVars['--ui-accent-solid']).toBe('#0F766E');

    const skyPreset = resolveThemeTokens(configFromPreset('sky'));
    expect(skyPreset.colorScheme).toBe('light');
    expect(skyPreset.legacyTheme).toBe('light');
    expect(skyPreset.cssVars['--ui-surface-canvas']).toBe('#FAF8F4');
    expect(skyPreset.cssVars['--ui-accent-ink']).toBe('#246DB2');
  });

  it('guarantees WCAG AA/AAA readability across all 36 Base x Accent combinations and all 4 reading papers', () => {
    for (const base of SURFACE_BASES) {
      for (const accent of ACCENT_PALETTES) {
        const resolved = resolveThemeTokens({
          presetId: 'custom',
          baseId: base.id,
          accentId: accent.id,
          readingPaper: 'theme',
        });
        const v = resolved.cssVars;
        // Primary body ink on canvas >= 10:1
        expect(
          contrastRatio(v['--ui-ink-primary'], v['--ui-surface-canvas']),
        ).toBeGreaterThanOrEqual(10);
        // Muted ink on canvas >= 4.5:1 (WCAG AA)
        expect(
          contrastRatio(v['--ui-ink-muted'], v['--ui-surface-canvas']),
        ).toBeGreaterThanOrEqual(4.5);
        // Prose body ink on reading surface >= 9:1
        expect(
          contrastRatio(v['--ui-prose-ink'], v['--ui-prose-bg']),
        ).toBeGreaterThanOrEqual(9);
        // Calm solid primary CTA button text contrast >= 4.5:1 (WCAG AA)
        expect(
          contrastRatio(v['--ui-accent-solid'], v['--ui-accent-solid-on']),
        ).toBeGreaterThanOrEqual(4.5);
        // Foreground accent ink on canvas >= 4.5:1 (WCAG AA)
        expect(
          contrastRatio(v['--ui-accent-ink'], v['--ui-surface-canvas']),
        ).toBeGreaterThanOrEqual(4.5);
      }
    }

    for (const paper of READING_PAPER_OPTIONS) {
      const resolved = resolveThemeTokens({
        presetId: 'dark',
        baseId: 'graphite',
        accentId: 'teal',
        readingPaper: paper.id,
      });
      const v = resolved.cssVars;
      expect(
        contrastRatio(v['--ui-prose-ink'], v['--ui-prose-bg']),
      ).toBeGreaterThanOrEqual(9);
      expect(
        contrastRatio(v['--ui-prose-muted'], v['--ui-prose-bg']),
      ).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('supports free Base x Accent mixing, reading paper override, custom hex overrides, and persistence', () => {
    const customConfig = {
      presetId: 'custom' as const,
      baseId: 'paper' as const,
      accentId: 'rose' as const,
      readingPaper: 'sepia' as const,
      customAccentHex: '#e85d8b',
    };
    saveThemePaletteConfig(customConfig);
    const loaded = loadThemePaletteConfig('dark');
    expect(loaded.presetId).toBe('custom');
    expect(loaded.baseId).toBe('paper');
    expect(loaded.accentId).toBe('rose');
    expect(loaded.readingPaper).toBe('sepia');
    expect(loaded.customAccentHex).toBe('#E85D8B');

    const resolved = resolveThemeTokens(loaded);
    expect(resolved.cssVars['--ui-accent-ink']).toBe('#E85D8B');
    expect(resolved.cssVars['--accent']).toBe('#E85D8B');
    expect(resolved.cssVars['--ui-prose-bg']).toBe('#F4ECD8');
    expect(resolved.legacyTheme).toBe('light');
  });
});
