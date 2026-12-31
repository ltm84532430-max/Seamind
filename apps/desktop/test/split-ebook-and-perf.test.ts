import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  applyEpubResponsiveLayout,
  computeEpubStageLayout,
} from '../src/ebook/reader-layout';
import { shouldHandleSidebarShortcut } from '../src/components/WorkspaceSidebarRail';
import { createMarkdownPreviewCache } from '../src/workbench/markdown-preview-cache';

const SRC_ROOT = path.resolve(__dirname, '../src');

function readSrc(relPath: string): string {
  return fs.readFileSync(path.join(SRC_ROOT, relPath), 'utf-8');
}

describe('Dual-screen Ebook layout, split interaction fixes, and preview LRU cache', () => {
  it('computes balanced single-column layout in dual-screen split and uses hysteresis to avoid flicker', () => {
    const narrowSplit = computeEpubStageLayout(680, { shellWidthPx: 680 });
    expect(narrowSplit.tier).toBe('single');
    expect(narrowSplit.maxColumnCount).toBe(1);
    expect(narrowSplit.marginHorizontalPx).toBe(24);
    expect(narrowSplit.autoOverlayToc).toBe(true);

    const compactSplit = computeEpubStageLayout(460, { shellWidthPx: 460 });
    expect(compactSplit.tier).toBe('compact');
    expect(compactSplit.maxColumnCount).toBe(1);
    expect(compactSplit.marginHorizontalPx).toBe(14);
    expect(compactSplit.autoOverlayToc).toBe(true);

    const wideSingleScreen = computeEpubStageLayout(1180, {
      shellWidthPx: 1280,
    });
    expect(wideSingleScreen.tier).toBe('spread');
    expect(wideSingleScreen.maxColumnCount).toBe(2);
    expect(wideSingleScreen.autoOverlayToc).toBe(false);

    // Hysteresis around 960px prevents jittery 1-col <-> 2-col bouncing while resizing
    expect(computeEpubStageLayout(950, { previousTier: 'spread' }).tier).toBe(
      'spread',
    );
    expect(computeEpubStageLayout(930, { previousTier: 'spread' }).tier).toBe(
      'single',
    );
    expect(computeEpubStageLayout(970, { previousTier: 'single' }).tier).toBe(
      'single',
    );
    expect(computeEpubStageLayout(990, { previousTier: 'single' }).tier).toBe(
      'spread',
    );
  });

  it('applies layout attributes directly on Foliate renderer and skips redundant reflows when unchanged', () => {
    const attrs = new Map<string, string>();
    const setSpy = vi.fn((k: string, v: string) => attrs.set(k, v));
    const mockView = {
      renderer: {
        getAttribute: (k: string) => attrs.get(k) ?? null,
        setAttribute: setSpy,
      },
    };
    const layout = computeEpubStageLayout(700, { shellWidthPx: 700 });
    expect(applyEpubResponsiveLayout(mockView, layout)).toBe(true);
    expect(attrs.get('max-column-count')).toBe('1');
    expect(attrs.get('margin-left')).toBe('24px');
    expect(attrs.get('gap')).toBe('5%');

    const callCountAfterFirst = setSpy.mock.calls.length;
    expect(applyEpubResponsiveLayout(mockView, layout)).toBe(false);
    expect(setSpy.mock.calls.length).toBe(callCountAfterFirst);
  });

  it('isolates Ctrl+B sidebar collapse shortcut to the primary split pane when universal split is active', () => {
    expect(
      shouldHandleSidebarShortcut({
        key: 'b',
        ctrlKey: true,
        metaKey: false,
        target: null,
        workspaceId: 'knowledge',
        activeWorkspace: 'knowledge',
        universalSplitOpen: true,
      }),
    ).toBe(true);

    expect(
      shouldHandleSidebarShortcut({
        key: 'b',
        ctrlKey: true,
        metaKey: false,
        target: null,
        workspaceId: 'literature',
        activeWorkspace: 'knowledge',
        universalSplitOpen: true,
      }),
    ).toBe(false);

    // Single-screen mode allows the active workspace shortcut normally
    expect(
      shouldHandleSidebarShortcut({
        key: 'b',
        ctrlKey: true,
        metaKey: false,
        target: null,
        workspaceId: 'literature',
        activeWorkspace: 'literature',
        universalSplitOpen: false,
      }),
    ).toBe(true);
  });

  it('caches repeated Markdown preview renders via bounded Weighted-LRU without letting oversized docs wipe the working set', () => {
    const rawRender = vi.fn((md: string) => ({
      html: `<p>${md}</p>`,
      source: md,
    }));
    const cache = createMarkdownPreviewCache(rawRender, {
      budgetBytes: 2048,
      maxEntries: 3,
    });

    const first = cache.render('# Hello');
    const second = cache.render('# Hello');
    expect(first).toBe(second);
    expect(rawRender).toHaveBeenCalledTimes(1);
    expect(cache.stats().hits).toBe(1);
    expect(cache.stats().misses).toBe(1);

    // Oversized document (> budget/2) renders normally without evicting warm entries
    cache.render('x'.repeat(2000));
    expect(cache.render('# Hello')).toBe(first);
    expect(rawRender).toHaveBeenCalledTimes(2);
  });

  it('preserves container-query split responsiveness and safe drag-capture wiring across stylesheets and components', () => {
    const splitCss = readSrc('app/app-split-layout.css');
    expect(splitCss).not.toContain(
      '.is-split-pane-secondary .epub-reader-sidebar',
    );
    expect(splitCss).toContain('.is-split-pane-secondary .lit-sidebar');

    const epubCss = readSrc('ebook/ebook-reader-legacy.css');
    expect(epubCss).toContain('container: epub-shell / inline-size');
    expect(epubCss).toContain('@container epub-shell (max-width: 920px)');

    const pdfCss = readSrc('literature/paper-pdf-reader.css');
    expect(pdfCss).toContain('container: pdf-reader / inline-size');
    expect(pdfCss).toContain('@container pdf-reader (max-width: 840px)');

    const stagesTsx = readSrc('app/WorkspaceStagesSection.tsx');
    expect(stagesTsx).toContain(
      'onLostPointerCapture={onUniversalSplitPointerUp}',
    );
    expect(stagesTsx).toContain(
      "const literatureVisible = isVisible('literature');",
    );
    expect(stagesTsx).toMatch(
      /const literatureProps = useMemo\([\s\S]{0,120}active:\s*literatureVisible/,
    );
    expect(stagesTsx).toMatch(
      /<WorkspaceModuleHost[\s\S]{0,80}workspace="literature"[\s\S]{0,80}componentProps=\{literatureProps\}/,
    );
  });
});
