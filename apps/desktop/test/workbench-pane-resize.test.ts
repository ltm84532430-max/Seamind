import { describe, expect, it } from 'vitest';
import {
  clampKnowledgeSidebarWidth,
  clampOutlineWidth,
  DEFAULT_OUTLINE_WIDTH,
  KNOWLEDGE_SIDEBAR_DEFAULT_WIDTH,
  KNOWLEDGE_SIDEBAR_MAX_WIDTH,
  KNOWLEDGE_SIDEBAR_MIN_WIDTH,
  MAX_OUTLINE_WIDTH,
  MIN_OUTLINE_WIDTH,
} from '../src/workbench/workbench-pane-resize';

describe('workbench pane resize bounds', () => {
  it('clamps document outline panel width within global min/max and container room', () => {
    expect(clampOutlineWidth(100)).toBe(MIN_OUTLINE_WIDTH);
    expect(clampOutlineWidth(900)).toBe(MAX_OUTLINE_WIDTH);
    expect(clampOutlineWidth(340)).toBe(340);
    expect(clampOutlineWidth(Number.NaN)).toBe(DEFAULT_OUTLINE_WIDTH);

    // Wide read viewport allows expanding outline up to 560px
    expect(clampOutlineWidth(520, 1200)).toBe(520);
    // Narrow viewport dynamically caps outline so reading content keeps >= 300px
    expect(clampOutlineWidth(520, 620)).toBe(320);
    expect(clampOutlineWidth(520, 540, true)).toBe(320);
    // Extremely tight container never drops below MIN_OUTLINE_WIDTH
    expect(clampOutlineWidth(520, 320, true)).toBe(MIN_OUTLINE_WIDTH);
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
