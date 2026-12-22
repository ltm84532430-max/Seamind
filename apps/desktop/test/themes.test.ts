import { describe, expect, it, beforeEach } from 'vitest';
import { readTheme, themeStorageKey } from '../src/app/app-storage';
import { mapNodeColor } from '../src/app/app-style-utils';
import {
  ACCENT_PALETTES,
  BORDER_CONTRAST_OPTIONS,
  COLOR_SCALES,
  READING_PAPER_OPTIONS,
  SURFACE_BASES,
  SURFACE_PAIRING_OPTIONS,
  THEME_PRESETS,
  VISUAL_STYLES,
  autoFixPaletteContrast,
  configFromPreset,
  contrastRatio,
  deleteUserThemePreset,
  loadSavedThemePresets,
  loadThemePaletteConfig,
  paletteContrast,
  parseThemePaletteConfigJson,
  relativeLuminance,
  resolveThemeTokens,
  saveThemePaletteConfig,
  saveUserThemePreset,
  serializeThemePaletteConfig,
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

  it('includes exact curated 50-900 scales for Crimson, Graphite, Zinc, Rose, Amber, Sky, and Ice', () => {
    expect(COLOR_SCALES.crimson[600]).toBe('#DC2626');
    expect(COLOR_SCALES.graphite[900]).toBe('#1F1F1C');
    expect(COLOR_SCALES.graphite[50]).toBe('#F8F7F4');
    expect(COLOR_SCALES.zinc[900]).toBe('#111318');
    expect(COLOR_SCALES.rose[400]).toBe('#E85D8B');
    expect(COLOR_SCALES.amber[400]).toBe('#F59E0B');
    expect(COLOR_SCALES.sky[500]).toBe('#4DA3E2');
    expect(COLOR_SCALES.ice[300]).toBe('#7DD3FC');
  });

  it('resolves all 24 curated presets into unified 3.0 --ui-* and legacy CSS tokens', () => {
    expect(THEME_PRESETS).toHaveLength(24);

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

    const obsidianIce = resolveThemeTokens(configFromPreset('obsidian-ice'));
    expect(obsidianIce.colorScheme).toBe('dark');
    expect(obsidianIce.legacyTheme).toBe('dark');
    expect(obsidianIce.cssVars['--ui-surface-rail']).toBe('#000000');
    expect(obsidianIce.cssVars['--ui-accent-ink']).toBe('#7DD3FC');
    expect(obsidianIce.config.surfacePairing).toBe('elevated');
    expect(obsidianIce.config.borderContrast).toBe('crisp');

    const titaniumGlacier = resolveThemeTokens(
      configFromPreset('titanium-glacier'),
    );
    expect(titaniumGlacier.config.surfacePairing).toBe('ice-glaze');
    expect(titaniumGlacier.cssVars['--ui-surface-card']).not.toBe(
      titaniumGlacier.cssVars['--ui-surface-canvas'],
    );

    const obsidianMono = resolveThemeTokens(configFromPreset('obsidian-mono'));
    expect(obsidianMono.cssVars['--ui-accent-ink']).toBe('#E4E4E7');
    expect(obsidianMono.cssVars['--ui-accent-solid-on']).toBe('#121210');

    const cloudIce = resolveThemeTokens(configFromPreset('cloud-ice'));
    expect(cloudIce.colorScheme).toBe('light');
    expect(cloudIce.legacyTheme).toBe('light');
    expect(cloudIce.cssVars['--ui-accent-ink']).toBe('#0B6B8A');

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

  it('guarantees WCAG AA/AAA readability across all Base x Accent x SurfacePairing combinations and all 5 reading papers', () => {
    expect(SURFACE_BASES).toHaveLength(11);
    expect(ACCENT_PALETTES).toHaveLength(14);
    expect(SURFACE_PAIRING_OPTIONS).toHaveLength(5);
    expect(BORDER_CONTRAST_OPTIONS).toHaveLength(3);

    for (const base of SURFACE_BASES) {
      for (const accent of ACCENT_PALETTES) {
        for (const pairing of SURFACE_PAIRING_OPTIONS) {
          const resolved = resolveThemeTokens({
            presetId: 'custom',
            baseId: base.id,
            accentId: accent.id,
            surfacePairing: pairing.id,
            borderContrast: 'standard',
            componentTintStrength: 12,
            readingPaper: 'theme',
          });
          const v = resolved.cssVars;
          // Primary body ink on canvas >= 10:1
          expect(
            contrastRatio(v['--ui-ink-primary'], v['--ui-surface-canvas']),
            `${base.id}/${accent.id}/${pairing.id} ink on canvas`,
          ).toBeGreaterThanOrEqual(10);
          // Primary ink on component card >= 8.5:1
          expect(
            contrastRatio(v['--ui-ink-primary'], v['--ui-surface-card']),
            `${base.id}/${accent.id}/${pairing.id} ink on card`,
          ).toBeGreaterThanOrEqual(8.5);
          // Muted ink on canvas >= 4.5:1 (WCAG AA)
          expect(
            contrastRatio(v['--ui-ink-muted'], v['--ui-surface-canvas']),
            `${base.id}/${accent.id}/${pairing.id} muted on canvas`,
          ).toBeGreaterThanOrEqual(4.5);
          // Prose body ink on reading surface >= 9:1
          expect(
            contrastRatio(v['--ui-prose-ink'], v['--ui-prose-bg']),
            `${base.id}/${accent.id}/${pairing.id} prose`,
          ).toBeGreaterThanOrEqual(9);
          // Calm solid primary CTA button text contrast >= 4.5:1 (WCAG AA)
          expect(
            contrastRatio(v['--ui-accent-solid'], v['--ui-accent-solid-on']),
            `${base.id}/${accent.id}/${pairing.id} solid cta`,
          ).toBeGreaterThanOrEqual(4.5);
          // Foreground accent ink on canvas >= 4.5:1 (WCAG AA)
          expect(
            contrastRatio(v['--ui-accent-ink'], v['--ui-surface-canvas']),
            `${base.id}/${accent.id}/${pairing.id} accent ink`,
          ).toBeGreaterThanOrEqual(4.5);
        }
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

  it('distinctly separates component surfaces from page canvas across elevated, ice-glaze, and noir-frame pairings', () => {
    const balanced = resolveThemeTokens({
      presetId: 'custom',
      baseId: 'titanium',
      accentId: 'ice',
      surfacePairing: 'balanced',
    }).cssVars;
    const elevated = resolveThemeTokens({
      presetId: 'custom',
      baseId: 'titanium',
      accentId: 'ice',
      surfacePairing: 'elevated',
    }).cssVars;
    const iceGlaze = resolveThemeTokens({
      presetId: 'custom',
      baseId: 'titanium',
      accentId: 'ice',
      surfacePairing: 'ice-glaze',
      componentTintStrength: 16,
    }).cssVars;
    const noirFrame = resolveThemeTokens({
      presetId: 'custom',
      baseId: 'charcoal',
      accentId: 'frost',
      surfacePairing: 'noir-frame',
    }).cssVars;

    // Elevated widens luminance delta between canvas and card
    const balancedDelta = Math.abs(
      relativeLuminance(balanced['--ui-surface-card']) -
        relativeLuminance(balanced['--ui-surface-canvas']),
    );
    const elevatedDelta = Math.abs(
      relativeLuminance(elevated['--ui-surface-card']) -
        relativeLuminance(elevated['--ui-surface-canvas']),
    );
    expect(elevatedDelta).toBeGreaterThan(balancedDelta);

    // Ice Glaze shifts card & border hues away from pure neutral gray
    expect(iceGlaze['--ui-surface-card']).not.toBe(
      balanced['--ui-surface-card'],
    );
    expect(iceGlaze['--ui-border-default']).not.toBe(
      balanced['--ui-border-default'],
    );

    // Noir Frame pulls outer rail to near-black while leaving canvas brighter
    expect(noirFrame['--ui-surface-rail']).toBe('#050507');
    expect(relativeLuminance(noirFrame['--ui-surface-canvas'])).toBeGreaterThan(
      relativeLuminance(noirFrame['--ui-surface-rail']),
    );
  });

  it('supports free Base x Accent x Pairing mixing, 4-channel custom hex, saved user presets, JSON round-trip, and contrast auto-fix', () => {
    const customConfig = {
      presetId: 'custom' as const,
      baseId: 'obsidian' as const,
      accentId: 'ice' as const,
      surfacePairing: 'ice-glaze' as const,
      borderContrast: 'crisp' as const,
      componentTintStrength: 14,
      readingPaper: 'obsidian' as const,
      customAccentHex: '#7dd3fc',
      customCardHex: '#182230',
    };
    saveThemePaletteConfig(customConfig);
    const loaded = loadThemePaletteConfig('dark');
    expect(loaded.presetId).toBe('custom');
    expect(loaded.baseId).toBe('obsidian');
    expect(loaded.accentId).toBe('ice');
    expect(loaded.surfacePairing).toBe('ice-glaze');
    expect(loaded.borderContrast).toBe('crisp');
    expect(loaded.componentTintStrength).toBe(14);
    expect(loaded.readingPaper).toBe('obsidian');
    expect(loaded.customCardHex).toBe('#182230');

    const resolved = resolveThemeTokens(loaded);
    expect(resolved.cssVars['--ui-accent-ink']).toBe('#7DD3FC');
    expect(resolved.cssVars['--ui-surface-card']).toBe('#182230');
    expect(resolved.cssVars['--ui-prose-bg']).toBe('#0B0B0E');

    // JSON export & import round-trip
    const json = serializeThemePaletteConfig(loaded);
    const imported = parseThemePaletteConfigJson(json);
    expect(imported?.baseId).toBe('obsidian');
    expect(imported?.surfacePairing).toBe('ice-glaze');
    expect(imported?.customCardHex).toBe('#182230');
    expect(parseThemePaletteConfigJson('not-json')).toBeNull();

    // Saved user presets CRUD
    const afterSave = saveUserThemePreset('深夜冰蓝工坊', loaded);
    expect(afterSave).toHaveLength(1);
    expect(afterSave[0].name).toBe('深夜冰蓝工坊');
    expect(loadSavedThemePresets()).toHaveLength(1);
    const afterDelete = deleteUserThemePreset(afterSave[0].id);
    expect(afterDelete).toHaveLength(0);

    // Contrast auto-fix repairs low-contrast custom accent on dark canvas
    const lowContrastConfig = {
      presetId: 'custom' as const,
      baseId: 'obsidian' as const,
      accentId: 'ice' as const,
      customAccentHex: '#1C2330',
    };
    const fixed = autoFixPaletteContrast(lowContrastConfig);
    const fixedResolved = resolveThemeTokens(fixed);
    expect(
      contrastRatio(
        fixedResolved.cssVars['--ui-accent-ink'],
        fixedResolved.cssVars['--ui-surface-canvas'],
      ),
    ).toBeGreaterThanOrEqual(4.5);
  });

  it('computes honest minimum-ratio WCAG level via paletteContrast and supports custom button/input hex and visual styles', () => {
    // Warm paper teal has button contrast ~5.5:1 — must report AA, never AAA
    const lightResolved = resolveThemeTokens(configFromPreset('light'));
    const report = paletteContrast(lightResolved.cssVars);
    expect(report.minimum).toBeGreaterThanOrEqual(4.5);
    if (report.minimum < 7) {
      expect(report.level).toBe('AA');
    } else {
      expect(report.level).toBe('AAA');
    }

    // Independent button/input custom hex + visualStyle (coast/film/orchid)
    const styled = resolveThemeTokens({
      presetId: 'custom',
      baseId: 'obsidian',
      accentId: 'copper',
      customButtonHex: '#B84A24',
      customInputHex: '#0A0D12',
      visualStyle: 'film',
    });
    expect(styled.cssVars['--ui-accent-solid']).toBe('#B84A24');
    expect(styled.cssVars['--ui-surface-input']).toBe('#0A0D12');
    expect(styled.cssVars['--ui-viz-1']).toBe(VISUAL_STYLES.film.dark[0]);
  });
});
