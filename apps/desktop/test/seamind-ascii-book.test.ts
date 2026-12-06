import { describe, expect, it } from 'vitest';
import {
  buildSeamindBookField,
  FOCAL_ORB,
  PART_BOOK_STROKE,
  PART_BRANCH,
  PART_FOCAL_ORB,
  PART_FOCAL_STEM,
  PART_NODE,
  PART_NONE,
  PART_PAPER,
  PART_PARTICLE,
  pickAsciiGlyph,
  sampleSeamindBookPoint,
} from '../src/terminal/agent/seamind-ascii-book-model';

describe('seamind-ascii-book-model parametric open-book SDF', () => {
  it('samples all open-book contours, hollow page cavities, focal orb, and mindmap nodes accurately', () => {
    const orb = sampleSeamindBookPoint(FOCAL_ORB.x, FOCAL_ORB.y);
    expect(orb.partId).toBe(PART_FOCAL_ORB);
    expect(orb.intensity).toBeGreaterThan(0.8);

    const stem = sampleSeamindBookPoint(512, 330);
    expect(stem.partId).toBe(PART_FOCAL_STEM);
    expect(stem.intensity).toBeGreaterThan(0.7);

    // Outer hardcover edges & central vertical spine crease
    const leftCover = sampleSeamindBookPoint(96, 620);
    expect(leftCover.partId).toBe(PART_BOOK_STROKE);
    expect(leftCover.intensity).toBeGreaterThan(0.8);

    const rightCover = sampleSeamindBookPoint(928, 620);
    expect(rightCover.partId).toBe(PART_BOOK_STROKE);
    expect(rightCover.intensity).toBeGreaterThan(0.8);

    const centralSpine = sampleSeamindBookPoint(512, 660);
    expect(centralSpine.partId).toBe(PART_BOOK_STROKE);
    expect(centralSpine.intensity).toBeGreaterThan(0.8);

    // Layered page-stack thickness edge
    const leftStack = sampleSeamindBookPoint(132, 620);
    expect(leftStack.partId).toBe(PART_BOOK_STROKE);
    expect(leftStack.intensity).toBeGreaterThan(0.45);

    // Crisp outer knowledge nodes
    const leftUpperNode = sampleSeamindBookPoint(266, 236);
    expect(leftUpperNode.partId).toBe(PART_NODE);
    expect(leftUpperNode.intensity).toBeGreaterThan(0.8);

    const rightWingNode = sampleSeamindBookPoint(1000, 530);
    expect(rightWingNode.partId).toBe(PART_NODE);
    expect(rightWingNode.intensity).toBeGreaterThan(0.8);

    // Neural branch between spine crown and upper-left node
    const branchPoint = sampleSeamindBookPoint(374, 260);
    expect(branchPoint.partId).toBe(PART_BRANCH);
    expect(branchPoint.intensity).toBeGreaterThan(0.5);

    // Clean negative space inside the open page between printed text lines
    const openPageAirGap = sampleSeamindBookPoint(310, 485);
    expect([PART_NONE, PART_PARTICLE]).toContain(openPageAirGap.partId);
    expect(openPageAirGap.intensity).toBeLessThan(0.1);

    // Subtle gutter crease shadow adjacent to spine
    const spineGutter = sampleSeamindBookPoint(488, 650);
    expect(spineGutter.partId).toBe(PART_PAPER);
    expect(spineGutter.intensity).toBeGreaterThan(0.06);
    expect(spineGutter.intensity).toBeLessThan(0.3);

    const farCorner = sampleSeamindBookPoint(10, 10);
    expect(farCorner.partId).toBe(PART_NONE);
    expect(farCorner.intensity).toBe(0);
  });

  it('builds high-resolution hero and compact thinking ASCII fields with clear hollow open pages', () => {
    const hero = buildSeamindBookField(108, 42, 7.0 / 8.8);
    expect(hero.cols).toBe(108);
    expect(hero.rows).toBe(42);
    expect(hero.partId.length).toBe(108 * 42);

    const partsPresent = new Set<number>(hero.partId);
    expect(partsPresent.has(PART_FOCAL_ORB)).toBe(true);
    expect(partsPresent.has(PART_FOCAL_STEM)).toBe(true);
    expect(partsPresent.has(PART_BOOK_STROKE)).toBe(true);
    expect(partsPresent.has(PART_BRANCH)).toBe(true);
    expect(partsPresent.has(PART_NODE)).toBe(true);
    expect(partsPresent.has(PART_PAPER)).toBe(true);

    // Ensure book contours occupy a lean architectural fraction (not a solid blob!)
    let strokeCells = 0;
    for (let i = 0; i < hero.partId.length; i += 1) {
      if (hero.partId[i] === PART_BOOK_STROKE) strokeCells += 1;
    }
    const strokeRatio = strokeCells / hero.partId.length;
    expect(strokeRatio).toBeGreaterThan(0.04);
    expect(strokeRatio).toBeLessThan(0.24);

    const mini = buildSeamindBookField(14, 10, 4.2 / 5.0, {
      compactMode: true,
    });
    const miniParts = new Set<number>(mini.partId);
    expect(miniParts.has(PART_FOCAL_ORB)).toBe(true);
    expect(miniParts.has(PART_BOOK_STROKE)).toBe(true);
  });

  it('maps densities cleanly across the ASCII ramp', () => {
    expect(pickAsciiGlyph(0)).toBe(' ');
    expect(pickAsciiGlyph(0.02)).toBe(' ');
    expect(pickAsciiGlyph(0.15)).toBe('.');
    expect(pickAsciiGlyph(0.95)).toBe('@');
  });
});
