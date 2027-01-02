/**
 * OOP EPUB Reading Session Controller (Navigation, Progress & Bookmark State Machine).
 *
 * Encapsulates chapter index bounds, progress percentage computation, and
 * reading-history stack outside `EpubReader.tsx`'s view layer.
 */

export interface EpubReadingPosition {
  chapterIndex: number;
  scrollFraction: number;
  updatedAt: number;
}

export class EpubSessionController {
  private readonly totalChapters: number;
  private currentChapter = 0;
  private scrollFraction = 0;
  private readonly historyBack: number[] = [];
  private readonly historyForward: number[] = [];

  constructor(totalChapters: number, initialChapter = 0) {
    this.totalChapters = Math.max(1, totalChapters);
    this.currentChapter = this.clampChapter(initialChapter);
  }

  private clampChapter(index: number): number {
    return Math.max(0, Math.min(this.totalChapters - 1, Math.floor(index)));
  }

  getChapter(): number {
    return this.currentChapter;
  }

  getProgressPercent(): number {
    const raw =
      ((this.currentChapter + Math.max(0, Math.min(1, this.scrollFraction))) /
        this.totalChapters) *
      100;
    return Math.max(0, Math.min(100, Math.round(raw)));
  }

  navigateTo(targetChapter: number): EpubReadingPosition {
    const clamped = this.clampChapter(targetChapter);
    if (clamped !== this.currentChapter) {
      this.historyBack.push(this.currentChapter);
      if (this.historyBack.length > 64) this.historyBack.shift();
      this.historyForward.length = 0;
      this.currentChapter = clamped;
      this.scrollFraction = 0;
    }
    return this.snapshot();
  }

  goBack(): EpubReadingPosition | null {
    const prev = this.historyBack.pop();
    if (prev === undefined) return null;
    this.historyForward.push(this.currentChapter);
    this.currentChapter = prev;
    this.scrollFraction = 0;
    return this.snapshot();
  }

  goForward(): EpubReadingPosition | null {
    const next = this.historyForward.pop();
    if (next === undefined) return null;
    this.historyBack.push(this.currentChapter);
    this.currentChapter = next;
    this.scrollFraction = 0;
    return this.snapshot();
  }

  updateScrollFraction(fraction: number): number {
    this.scrollFraction = Math.max(0, Math.min(1, fraction));
    return this.getProgressPercent();
  }

  snapshot(): EpubReadingPosition {
    return {
      chapterIndex: this.currentChapter,
      scrollFraction: this.scrollFraction,
      updatedAt: Date.now(),
    };
  }
}
