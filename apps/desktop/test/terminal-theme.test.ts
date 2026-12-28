import { describe, expect, it } from 'vitest';
import { resolveTerminalRenderConfig } from '../src/terminal/terminal-theme';

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.trim().replace(/^#/, '');
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean;
  const num = Number.parseInt(full, 16);
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

function relativeLuminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex).map((channel) => {
    const s = channel / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastRatio(hexA: string, hexB: string): number {
  const l1 = relativeLuminance(hexA);
  const l2 = relativeLuminance(hexB);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

describe('terminal light & dark contrast configuration', () => {
  const lightCanvases = ['#faf8f4', '#ffffff'];

  it('keeps every light-mode ANSI color WCAG AA legible (>= 4.5:1) including white and brightWhite', () => {
    for (const canvas of lightCanvases) {
      const cfg = resolveTerminalRenderConfig('light', {
        surfaceCanvas: canvas,
        inkPrimary: '#18181b',
        accentInk: '#0f766e',
        accentSoft: '#d8e4ec',
      });

      expect(cfg.minimumContrastRatio).toBeGreaterThanOrEqual(6);
      expect(cfg.drawBoldTextInBrightColors).toBe(false);
      expect(cfg.theme.white).not.toBe(canvas);
      expect(cfg.theme.brightWhite?.toLowerCase()).not.toBe('#ffffff');

      const ansiKeys = [
        'foreground',
        'black',
        'red',
        'green',
        'yellow',
        'blue',
        'magenta',
        'cyan',
        'white',
        'brightBlack',
        'brightRed',
        'brightGreen',
        'brightYellow',
        'brightBlue',
        'brightMagenta',
        'brightCyan',
        'brightWhite',
      ] as const;

      for (const key of ansiKeys) {
        const color = cfg.theme[key];
        expect(color, `missing ${key}`).toBeTruthy();
        const ratio = contrastRatio(color!, canvas);
        expect(
          ratio,
          `light theme ${key} (${color}) on ${canvas} contrast=${ratio.toFixed(2)}`,
        ).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it('enables WCAG AA minimumContrastRatio on dark themes too', () => {
    for (const mode of ['dark', 'navy', 'purple'] as const) {
      const cfg = resolveTerminalRenderConfig(mode);
      expect(cfg.minimumContrastRatio).toBeGreaterThanOrEqual(4.5);
      expect(cfg.drawBoldTextInBrightColors).toBe(true);
      const fgRatio = contrastRatio(
        cfg.theme.foreground!,
        cfg.theme.background!,
      );
      expect(fgRatio).toBeGreaterThanOrEqual(10);
    }
  });
});
