import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC_ROOT = path.resolve(__dirname, '../src');

function readSrc(relPath: string): string {
  return fs.readFileSync(path.join(SRC_ROOT, relPath), 'utf-8');
}

describe('Seamind Color System 2.0 Token Leak Guard', () => {
  it('binds markdown preview and source editor to unified prose/surface tokens instead of hardcoded dark teal or terracotta', () => {
    const mindmapCss = readSrc('mindmap/mindmap-canvas.css');
    expect(mindmapCss).not.toContain('background: #1e464b');
    expect(mindmapCss).not.toContain('background-color: #1e464b');
    expect(mindmapCss).not.toContain('color: #e58b73');
    expect(mindmapCss).toContain('var(--ui-prose-bg');
    expect(mindmapCss).toContain('var(--ui-prose-link');
  });

  it('bridges both .terminal-workspace and .codelab-root in theme-unified-bridge.css so notebook tabs never leak legacy teal', () => {
    const bridgeCss = readSrc('ui/theme-unified-bridge.css');
    expect(bridgeCss).toContain(
      '.app-frame > .app-shell[data-theme] .terminal-workspace',
    );
    expect(bridgeCss).toContain('--cl-topbar-bg: var(--ui-surface-app)');
    expect(bridgeCss).toContain('--cl-accent-solid: var(--ui-accent-solid)');
    expect(bridgeCss).toContain(
      '.app-frame > .app-shell[data-theme] .markdown-rendered-preview',
    );
  });

  it('prevents legacy themes-extended.css from clobbering :root dynamic variables under navy and purple bases', () => {
    const extendedCss = readSrc('themes-extended.css');
    expect(extendedCss).not.toMatch(
      /\.app-shell\[data-theme='navy'\]\s*\{[^}]*--accent:/s,
    );
    expect(extendedCss).not.toMatch(
      /\.app-shell\[data-theme='purple'\]\s*\{[^}]*--accent:/s,
    );
    expect(extendedCss).not.toMatch(
      /\.app-shell\[data-theme='navy'\]\s*\{[^}]*--reading:/s,
    );
    expect(extendedCss).not.toMatch(
      /\.app-shell\[data-theme='purple'\]\s*\{[^}]*--reading:/s,
    );
  });

  it('binds CodeLab institutional dark overrides, knowledge callouts, and notebook prose tables to unified semantic tokens', () => {
    const codelabCss = readSrc('terminal/codelab-ui/codelab-institutional.css');
    expect(codelabCss).not.toContain('--cl-topbar-bg: #16383c');
    expect(codelabCss).not.toContain('--cl-sheet: #1e464b');
    expect(codelabCss).toContain('var(--ui-accent-solid)');

    const workbenchCss = readSrc('workbench/workbench.css');
    expect(workbenchCss).not.toContain('border-left-color: #3b82f6');
    expect(workbenchCss).toContain('var(--ui-prose-ink');
    expect(workbenchCss).toContain('var(--ui-prose-muted');

    const termCss = readSrc('terminal/terminal-workspace.css');
    expect(termCss).toContain('var(--ui-prose-code-bg');
    expect(termCss).toContain('var(--ui-prose-table-head');
  });

  it('keeps legacy modal and mindmap card backdrops free of hardcoded #1e464b leaks', () => {
    const cardsCss = readSrc('mindmap/mindmap-cards.css');
    expect(cardsCss).not.toMatch(
      /\.settings-backdrop\[data-theme='dark'\]\s*\{[^}]*--panel:\s*#1e464b/s,
    );

    const agentCss = readSrc('agent/agent-panel.css');
    expect(agentCss).not.toContain('background: #1e464b');

    const themesCss = readSrc('mindmap/mindmap-themes.css');
    expect(themesCss).not.toContain('#1e464b');

    const examCss = readSrc('exams/exam-center.css');
    expect(examCss).not.toContain('--exam-bg: #16383c');
    expect(examCss).not.toContain('#c54e35');

    const epubExamCss = readSrc('exams/epub-exam-v2.css');
    expect(epubExamCss).not.toContain('--exam-bg: #16383c');
    expect(epubExamCss).not.toContain('--exam-surface: #1e464b');
    expect(epubExamCss).not.toContain('--exam-bg: #0a1a4a');
    expect(epubExamCss).not.toContain('--exam-bg: #140e2e');
    expect(epubExamCss).not.toContain('--exam-paper-bg: #fff8ee');
    expect(epubExamCss).not.toContain('--exam-paper-accent: #b56740');

    const examDeskCss = readSrc('exams/exam-desk.css');
    expect(examDeskCss).toContain('var(--ui-prose-bg');
    expect(examDeskCss).not.toContain('--desk-tone: #934418');
  });

  it('aligns markdown readable code blocks with unified syntax/surface tokens and avoids hover-scroll wheel trapping', () => {
    const mindmapCss = readSrc('mindmap/mindmap-canvas.css');
    expect(mindmapCss).not.toContain('#06234b');
    expect(mindmapCss).not.toContain('#082044');
    expect(mindmapCss).not.toContain('background: #1b2429');
    expect(mindmapCss).toContain('var(--ui-syntax-bg');
    expect(mindmapCss).toContain('var(--ui-syntax-kw');

    const workbenchCss = readSrc('workbench/workbench.css');
    expect(workbenchCss).not.toContain('#06234b');

    const bridgeCss = readSrc('ui/theme-unified-bridge.css');
    expect(bridgeCss).toContain('pre:not(.seamind-text-code-pre)');
    expect(bridgeCss).toContain('.seamind-text-code-body');
    expect(bridgeCss).toContain('background: var(--ui-syntax-bg)');

    const codeWorkspaceTs = readSrc('workbench/readable-code-workspace.ts');
    expect(codeWorkspaceTs).not.toContain('seamind-fn-hover-scroll');
  });
});
