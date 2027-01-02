/**
 * OOP Annotation Repository & Page Grouping Controller for PDF Reader.
 *
 * Extracted from `PaperPdfReader.tsx` to decouple annotation indexing,
 * per-page grouping, and highlight mutation semantics from React UI state.
 */

import type { PaperAnnotation, PaperAnnotationInput } from '../types';

export interface PdfAnnotationPersistencePort {
  save(input: PaperAnnotationInput): Promise<PaperAnnotation>;
  remove(id: string): Promise<void>;
}

export class PdfAnnotationController {
  private annotations: PaperAnnotation[] = [];
  private byPage = new Map<number, PaperAnnotation[]>();
  private countByPage = new Map<number, number>();

  constructor(initial: readonly PaperAnnotation[] = []) {
    this.replaceAll(initial);
  }

  replaceAll(items: readonly PaperAnnotation[]): void {
    this.annotations = [...items];
    this.rebuildIndex();
  }

  all(): readonly PaperAnnotation[] {
    return this.annotations;
  }

  forPage(pageNumber: number): readonly PaperAnnotation[] {
    return this.byPage.get(pageNumber) ?? [];
  }

  countsByPage(): ReadonlyMap<number, number> {
    return this.countByPage;
  }

  upsertLocal(saved: PaperAnnotation): readonly PaperAnnotation[] {
    const idx = this.annotations.findIndex((a) => a.id === saved.id);
    if (idx >= 0) {
      this.annotations[idx] = saved;
    } else {
      this.annotations.push(saved);
    }
    this.rebuildIndex();
    return [...this.annotations];
  }

  removeLocal(annotationId: string): readonly PaperAnnotation[] {
    this.annotations = this.annotations.filter((a) => a.id !== annotationId);
    this.rebuildIndex();
    return [...this.annotations];
  }

  private rebuildIndex(): void {
    this.byPage.clear();
    this.countByPage.clear();
    for (const ann of this.annotations) {
      const list = this.byPage.get(ann.pageNumber);
      if (list) list.push(ann);
      else this.byPage.set(ann.pageNumber, [ann]);
      this.countByPage.set(
        ann.pageNumber,
        (this.countByPage.get(ann.pageNumber) ?? 0) + 1,
      );
    }
  }
}
