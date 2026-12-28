import type { ITheme } from '@xterm/xterm';
import type { Theme } from '../app/app-storage';
import { readLiveCssVar } from '../ui/theme-engine';

export interface TerminalRenderConfig {
  theme: ITheme;
  /**
   * WCAG minimum contrast ratio enforced by xterm.js (DOM & WebGL) across
   * ANSI 16, 256-color, and 24-bit truecolor cells.
   * On light backgrounds, 6.0 ensures normal dark-theme CLI truecolor text
   * (e.g. pale white/gray from agy/claude/codex) stays crisp charcoal (>= 6:1)
   * while dimmed (SGR 2m, ratio/2) metadata remains clearly legible (>= 3:1).
   */
  minimumContrastRatio: number;
  /**
   * Disable bold -> bright-color promotion on light mode so bold ANSI text
   * keeps dark, high-contrast ink rather than washing out into lighter shades.
   */
  drawBoldTextInBrightColors: boolean;
}

export interface TerminalPaletteOverrides {
  surfaceCanvas?: string;
  inkPrimary?: string;
  inkMuted?: string;
  accentInk?: string;
  accentSoft?: string;
  syntaxBg?: string;
  syntaxFg?: string;
  surfaceElevated?: string;
}

export function resolveTerminalRenderConfig(
  theme: Theme,
  overrides?: TerminalPaletteOverrides,
): TerminalRenderConfig {
  if (theme === 'light') {
    const bg =
      overrides?.surfaceCanvas ??
      readLiveCssVar('--ui-surface-canvas', '#faf8f4');
    const fg =
      overrides?.inkPrimary ?? readLiveCssVar('--ui-ink-primary', '#18181b');
    const accent =
      overrides?.accentInk ?? readLiveCssVar('--ui-accent-ink', '#0f766e');
    const selection =
      overrides?.accentSoft ?? readLiveCssVar('--ui-accent-soft', '#d8e4ec');

    return {
      minimumContrastRatio: 6,
      drawBoldTextInBrightColors: false,
      theme: {
        background: bg,
        foreground: fg,
        cursor: accent,
        cursorAccent: bg,
        selectionBackground: selection,
        selectionInactiveBackground: selection,
        // All 16 ANSI colors calibrated for >= 4.5:1 WCAG AA contrast on warm paper (#faf8f4) & white (#ffffff).
        // Crucially, `white` and `brightWhite` map to readable charcoal/ink tones instead of bg/#ffffff so
        // dark-first CLIs emitting ANSI 37/97 stay sharply legible on light terminals; dark-pill backgrounds
        // are automatically kept high-contrast by xterm's minimumContrastRatio engine.
        black: fg,
        red: '#b91c1c',
        green: '#156d42',
        yellow: '#945206',
        blue: '#1d5fa7',
        magenta: '#6d28d9',
        cyan: '#0e6e7a',
        white: '#4b5563',
        brightBlack: '#525c6a',
        brightRed: '#c81e1e',
        brightGreen: '#157a43',
        brightYellow: '#9f580a',
        brightBlue: '#2563eb',
        brightMagenta: '#7c3aed',
        brightCyan: '#0d7c74',
        brightWhite: '#1f2937',
      },
    };
  }

  const fallbackBg =
    theme === 'navy' ? '#0d1524' : theme === 'purple' ? '#141120' : '#151513';
  const fallbackFg =
    theme === 'navy' ? '#e6effb' : theme === 'purple' ? '#efeaf9' : '#edebe6';
  const bg =
    overrides?.syntaxBg ?? readLiveCssVar('--ui-syntax-bg', fallbackBg);
  const fg =
    overrides?.syntaxFg ?? readLiveCssVar('--ui-syntax-fg', fallbackFg);
  const accent =
    overrides?.accentInk ?? readLiveCssVar('--ui-accent-ink', '#58d5c2');
  const selection =
    overrides?.surfaceElevated ??
    readLiveCssVar('--ui-surface-elevated', '#2e2e2a');
  const muted =
    overrides?.inkMuted ?? readLiveCssVar('--ui-ink-muted', '#95928a');

  return {
    minimumContrastRatio: 4.5,
    drawBoldTextInBrightColors: true,
    theme: {
      background: bg,
      foreground: fg,
      cursor: accent,
      cursorAccent: bg,
      selectionBackground: selection,
      selectionInactiveBackground: selection,
      black: bg,
      red: '#e87676',
      green: '#5ec48b',
      yellow: '#e7b052',
      blue: '#6aa9e9',
      magenta: '#b49cff',
      cyan: '#58d5c2',
      white: fg,
      brightBlack: muted,
      brightRed: '#f59b9b',
      brightGreen: '#84cfa3',
      brightYellow: '#f2c878',
      brightBlue: '#92ccf7',
      brightMagenta: '#ccb9ff',
      brightCyan: '#7ce4d4',
      brightWhite: '#ffffff',
    },
  };
}
