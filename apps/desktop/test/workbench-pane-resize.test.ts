import { describe, expect, it } from 'vitest';
import {
  clampDocSplitRatio,
  clampKnowledgeSidebarWidth,
  clampOutlineWidth,
  DEFAULT_DOC_SPLIT_RATIO,
  DEFAULT_OUTLINE_WIDTH,
  KNOWLEDGE_SIDEBAR_DEFAULT_WIDTH,
  KNOWLEDGE_SIDEBAR_MAX_WIDTH,
  KNOWLEDGE_SIDEBAR_MIN_WIDTH,
  MAX_DOC_SPLIT_RATIO,
  MAX_OUTLINE_WIDTH,
  MIN_DOC_SPLIT_RATIO,
  MIN_OUTLINE_WIDTH,
} from '../src/workbench/workbench-pane-resize';

describe('workbench pane resize bounds', () => {
  it('clamps document outline panel width within global min/max and container room', () => {
    expect(clampOutlineWidth(100)).toBe(MIN_OUTLINE_WIDTH);
    expect(clampOutlineWidth(900)).toBe(MAX_OUTLINE_WIDTH);
    expect(clampOutlineWidth(340)).toBe(340);
    expect(clampOutlineWidth(Number.NaN)).toBe(DEFAULT_OUTLINE_WIDTH);

    // Wide read viewport allows expanding outline up to 560px
    expect(clampOutlineWidth(520, 1200, 'read', false)).toBe(520);
    // Narrow viewport dynamically caps outline so reading content keeps >= 300px
    expect(clampOutlineWidth(520, 620, 'read', false)).toBe(320);
    // Split mode reserves more room (380px) for source + preview panes
    expect(clampOutlineWidth(520, 700, 'split', false)).toBe(320);
    // Extremely tight container never drops below MIN_OUTLINE_WIDTH
    expect(clampOutlineWidth(520, 320, 'split', true)).toBe(MIN_OUTLINE_WIDTH);
  });

  it('clamps split edit/preview ratio cleanly within safe percentage bounds', () => {
    expect(clampDocSplitRatio(0.05)).toBe(MIN_DOC_SPLIT_RATIO);
    expect(clampDocSplitRatio(0.95)).toBe(MAX_DOC_SPLIT_RATIO);
    expect(clampDocSplitRatio(0.51234)).toBe(0.512);
    expect(clampDocSplitRatio(Number.NaN)).toBe(DEFAULT_DOC_SPLIT_RATIO);
  });

  it('clamps knowledge sidebar width up to 640px while reserving main stage room', () => {
    expect(clampKnowledgeSidebarWidth(120)).toBe(KNOWLEDGE_SIDEBAR_MIN_WIDTH);
    expect(clampKnowledgeSidebarWidth(900)).toBe(KNOWLEDGE_SIDEBAR_MAX_WIDTH);
    expect(clampKnowledgeSidebarWidth(540, 1440)).toBe(540);
    expect(clampKnowledgeSidebarWidth(Number.NaN)).toBe(
      KNOWLEDGE_SIDEBAR_DEFAULT_WIDTH,
    );

    // Inside a 700px half-screen split pane, sidebar yields >= 294px to main reading pane
    expect(clampKnowledgeSidebarWidth(600, 700)).toBe(406);
  });
});
