import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const sourceDirectory = new URL('../src/', import.meta.url);
const sourceRootPath = fileURLToPath(sourceDirectory);

function collectCssFiles(dir: string, prefix = ''): string[] {
  const results: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      results.push(...collectCssFiles(path.join(dir, entry.name), rel));
    } else if (entry.isFile() && entry.name.endsWith('.css')) {
      results.push(rel);
    }
  }
  return results.sort();
}

/**
 * Finds the first structural problem in a stylesheet: unbalanced braces, or a style rule nested in
 * another style rule. A missing `}` makes browsers read every later rule as a rule nested in the
 * unclosed one (and, inside an @media block, as dead code), so the symptom is a whole section of
 * the page silently losing its styles.
 */
function findCssStructureProblem(css: string): string | null {
  const stack: Array<{ kind: 'rule' | 'at'; line: number }> = [];
  let line = 1;
  let prelude = '';
  for (let index = 0; index < css.length; index += 1) {
    const char = css[index];
    if (char === '\n') line += 1;
    if (char === '/' && css[index + 1] === '*') {
      const end = css.indexOf('*/', index + 2);
      const comment = css.slice(index, end === -1 ? css.length : end + 2);
      line += comment.split('\n').length - 1;
      index += comment.length - 1;
      continue;
    }
    if (char === '"' || char === "'") {
      let end = index + 1;
      while (end < css.length && css[end] !== char)
        end += css[end] === '\\' ? 2 : 1;
      prelude += css.slice(index, end + 1);
      index = end;
      continue;
    }
    if (char === '{') {
      const kind = prelude.trim().startsWith('@') ? 'at' : 'rule';
      const parent = stack[stack.length - 1];
      if (kind === 'rule' && parent?.kind === 'rule') {
        return `line ${line}: "${prelude.trim().slice(0, 60)}" is nested in the rule opened on line ${parent.line}; a closing brace is missing before it`;
      }
      stack.push({ kind, line });
      prelude = '';
    } else if (char === '}') {
      if (stack.pop() === undefined)
        return `line ${line}: closing brace without a matching opening brace`;
      prelude = '';
    } else if (char === ';') {
      prelude = '';
    } else {
      prelude += char;
    }
  }
  const unclosed = stack[stack.length - 1];
  return unclosed
    ? `the block opened on line ${unclosed.line} is never closed`
    : null;
}

describe('stylesheet structure', () => {
  const stylesheets = collectCssFiles(sourceRootPath);

  it('finds all layered, shell, and domain stylesheets', () => {
    expect(stylesheets).toContain('styles.css');
    expect(stylesheets).toContain('ui/layers.css');
    expect(stylesheets).toContain('ui/tokens/palette.css');
    expect(stylesheets).toContain('ui/tokens/semantic.css');
    expect(stylesheets).toContain('ui/tokens/themes.css');
    expect(stylesheets).toContain('app/app-frame.css');
    expect(stylesheets).toContain('app/app-shell.css');
    expect(stylesheets).toContain('app/app-split-layout.css');
    expect(stylesheets).toContain('mindmap/mindmap-canvas.css');
    expect(stylesheets).toContain('mindmap/mindmap-cards.css');
    expect(stylesheets).toContain('ebook/ebook-workspace.css');
    expect(stylesheets).toContain('workbench/workbench.css');
    expect(stylesheets).toContain('player/player-workspace.css');
    expect(stylesheets).toContain('terminal/terminal-workspace.css');
    expect(stylesheets).toContain('browser/browser-workspace.css');
    expect(stylesheets).toContain('whiteboard/whiteboard-workspace.css');
  });

  for (const name of stylesheets) {
    it(`${name} has balanced blocks and no rule nested in another rule`, () => {
      expect(
        findCssStructureProblem(
          readFileSync(new URL(name, sourceDirectory), 'utf8'),
        ),
      ).toBeNull();
    });
  }

  it('reports the unclosed rule that left the e-book heatmap unstyled', () => {
    const css = [
      '@media (max-width: 680px) {',
      '  .a { right: 1px; }',
      '  .b {',
      '    right: 2px;',
      '',
      '/* a section pasted into the open rule */',
      '.heatmap { width: 100%; }',
      '',
    ].join('\n');
    expect(findCssStructureProblem(css)).toMatch(
      /line 7: ".heatmap" is nested in the rule opened on line 3/,
    );
  });

  it('accepts media queries, keyframes, layers, strings and comments', () => {
    const css = [
      '@layer reset, tokens, primitives;',
      '/* { not a block } */',
      '.a::before { content: "}{"; }',
      '@layer tokens { :root { --ui-x: 1; } }',
      '@media (max-width: 680px) { .a { color: red; } .b { color: blue; } }',
      '@keyframes spin { from { opacity: 0; } to { opacity: 1; } }',
    ].join('\n');
    expect(findCssStructureProblem(css)).toBeNull();
  });

  it('reports a block that is never closed', () => {
    expect(
      findCssStructureProblem('@media print {\n  .a { color: red; }\n'),
    ).toMatch(/opened on line 1 is never closed/);
  });

  it('keeps knowledge mindmap markdown pane collapse and canvas toolbar layout intact', () => {
    const surfaceCss = readFileSync(
      new URL('knowledge/knowledge-surface.css', sourceDirectory),
      'utf8',
    );
    const appShellCss = readFileSync(
      new URL('app/app-shell.css', sourceDirectory),
      'utf8',
    );
    const mindmapCanvasCss = readFileSync(
      new URL('mindmap/mindmap-canvas.css', sourceDirectory),
      'utf8',
    );

    expect(surfaceCss).toMatch(
      /\.workspace\.is-knowledge-map\.is-source-collapsed\s*\{[^}]*--col-source:\s*42px;/,
    );
    expect(surfaceCss).toMatch(
      /\.workspace\.is-knowledge-map:not\(\.is-source-collapsed\)\s*\{[^}]*--col-source:\s*minmax\(260px,\s*35%\);/,
    );
    expect(surfaceCss).not.toMatch(
      /\.workspace\.is-knowledge-map\s+\.pane-heading\s*\{/,
    );
    expect(surfaceCss).toMatch(
      /@container canvas-pane \(max-width:\s*1040px\)\s*\{[^}]*\.workspace\.is-knowledge-map\s*>\s*\.preview-pane\s*>\s*\.pane-heading\s*\{[^}]*height:\s*auto;/s,
    );

    expect(mindmapCanvasCss).toMatch(
      /\.editor-pane\.is-collapsed\s*>\s*\.markdown-pane-content\b/,
    );
    expect(appShellCss).toMatch(
      /\.editor-pane\s*\{[^}]*container-name:\s*source-pane;[^}]*container-type:\s*inline-size;[^}]*overflow:\s*hidden;/s,
    );
    expect(mindmapCanvasCss).toMatch(
      /@container canvas-pane \(max-width:\s*1040px\)/,
    );
  });

  it('keeps Pele/document workbench full-height when opened in knowledge mindmap surface', () => {
    const surfaceCss = readFileSync(
      new URL('knowledge/knowledge-surface.css', sourceDirectory),
      'utf8',
    );
    const workbenchCss = readFileSync(
      new URL('workbench/workbench.css', sourceDirectory),
      'utf8',
    );
    const mindmapCanvasCss = readFileSync(
      new URL('mindmap/mindmap-canvas.css', sourceDirectory),
      'utf8',
    );
    const splitLayoutCss = readFileSync(
      new URL('app/app-split-layout.css', sourceDirectory),
      'utf8',
    );

    expect(surfaceCss).toMatch(
      /\.app-shell\.is-knowledge-surface\s+\.workspace\.is-knowledge-map\.is-document-open\b[^{]*\{[^}]*grid-template-rows:\s*minmax\(0,\s*1fr\);/s,
    );
    expect(surfaceCss).toMatch(
      /\.workspace\.is-knowledge-map\.is-document-open\s*>\s*\.document-workbench\s*\{[^}]*grid-row:\s*1\s*\/\s*-1;/s,
    );
    expect(workbenchCss).toMatch(
      /\.document-workbench\s*\{[^}]*overflow:\s*hidden;/s,
    );
    expect(workbenchCss).toMatch(
      /\.workbench-body\s*\{[^}]*overflow:\s*hidden;/s,
    );
    expect(mindmapCanvasCss).toMatch(
      /\.app-shell\[data-theme='navy'\]\s+\.seamind-pele-panel\s*\{/,
    );
    expect(mindmapCanvasCss).toMatch(
      /\.app-shell\[data-theme='purple'\]\s+\.seamind-pele-panel\s*\{/,
    );
    expect(splitLayoutCss).toMatch(
      /\.app-shell\.is-universal-split\s*>\s*\.is-split-pane-secondary\s+\.terminal-left-rail/,
    );
  });
});
