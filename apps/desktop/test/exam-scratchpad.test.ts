import React from 'react';
import { renderToString } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import {
  appendStrokePoint,
  hitTestScratchpadStroke,
  loadExamScratchpad,
  loadScratchpadPrefs,
  resolveStrokeColor,
  saveExamScratchpad,
  saveScratchpadPrefs,
  scratchpadPageKey,
  type ScratchpadStroke,
} from '../src/exams/exam-scratchpad-store';
import { ExamScratchpad } from '../src/exams/ExamScratchpad';

describe('exam scratchpad store & rendering', () => {
  it('appends rounded coordinates and filters micro-jitter points', () => {
    let pts = appendStrokePoint([], 10.2, 20.8);
    expect(pts).toEqual([10, 21]);
    // Too close (< 1.6px) -> skipped
    pts = appendStrokePoint(pts, 10.4, 21.1);
    expect(pts).toEqual([10, 21]);
    // Beyond threshold -> appended
    pts = appendStrokePoint(pts, 15.6, 25.3);
    expect(pts).toEqual([10, 21, 15.5, 25.5]);
  });

  it('hit-tests strokes accurately for pen, straight line, and wide highlighter', () => {
    const lineStroke: ScratchpadStroke = {
      id: 's1',
      tool: 'line',
      color: 'ink',
      width: 2,
      points: [0, 0, 100, 0],
    };
    expect(hitTestScratchpadStroke(lineStroke, 50, 8)).toBe(true);
    expect(hitTestScratchpadStroke(lineStroke, 50, 24)).toBe(false);
    expect(hitTestScratchpadStroke(lineStroke, 130, 0)).toBe(false);

    const highlighter: ScratchpadStroke = {
      id: 's2',
      tool: 'highlighter',
      color: '#d97706',
      width: 6,
      points: [0, 50, 100, 50],
    };
    expect(hitTestScratchpadStroke(highlighter, 50, 68)).toBe(true);
  });

  it('resolves theme-adaptive ink colors cleanly across light and dark modes', () => {
    expect(resolveStrokeColor('ink', false)).toBe('#1c2128');
    expect(resolveStrokeColor('ink', true)).toBe('#eef2f6');
    expect(resolveStrokeColor('#2563eb', true)).toBe('#60a5fa');
  });

  it('persists per-question and exam-wide scratchpad pages and removes empty records', () => {
    const store = new Map<string, string>();
    vi.stubGlobal('window', {
      localStorage: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => store.set(k, v),
        removeItem: (k: string) => store.delete(k),
      },
    });
    const pageId = scratchpadPageKey('question', 'q-1');
    const saved = saveExamScratchpad('book-1', 'exam-1', {
      version: 1,
      updatedAt: 1,
      pages: {
        [pageId]: [
          {
            id: 'st-1',
            tool: 'pen',
            color: 'ink',
            width: 2,
            points: [10, 10, 30, 40],
          },
        ],
      },
    });
    expect(saved).toBe(true);

    const loaded = loadExamScratchpad('book-1', 'exam-1');
    expect(loaded.pages[pageId]).toHaveLength(1);
    expect(loaded.pages[pageId][0].points).toEqual([10, 10, 30, 40]);

    // Clearing all pages removes the storage entry cleanly.
    saveExamScratchpad('book-1', 'exam-1', {
      version: 1,
      updatedAt: 2,
      pages: { [pageId]: [] },
    });
    expect(loadExamScratchpad('book-1', 'exam-1').pages).toEqual({});

    // Preferences clamping & persistence
    saveScratchpadPrefs({
      dock: 'bottom',
      paper: 'dot',
      scope: 'exam',
      size: 9999,
    });
    expect(loadScratchpadPrefs()).toEqual({
      dock: 'bottom',
      paper: 'dot',
      scope: 'exam',
      size: 760,
    });
    vi.unstubAllGlobals();
  });

  it('renders ExamScratchpad toolbar, scope tabs, and canvas cleanly in SSR', () => {
    const html = renderToString(
      React.createElement(ExamScratchpad, {
        bookKey: 'book-lin',
        examId: 'exam-det',
        questionId: 'q-1',
        questionNumber: 1,
        dock: 'right',
        paper: 'grid',
        scope: 'question',
        onDockChange: () => {},
        onPaperChange: () => {},
        onScopeChange: () => {},
        onClose: () => {},
      }),
    );
    const plain = html.replace(/<!-- -->/g, '');
    expect(plain).toContain('第 01 题草稿');
    expect(plain).toContain('整卷白板');
    expect(plain).toContain('画笔');
    expect(plain).toContain('直线');
    expect(plain).toContain('橡皮');
    expect(plain).toContain('exam-scratchpad-canvas');
  });
});
