// Only transient, reconstructible UI data belongs here. Never evict a draft.
export interface WorkspaceSnapshot {
  scrollTop: number;
  scrollLeft: number;
}
export function captureScroll(el: HTMLElement): WorkspaceSnapshot {
  return { scrollTop: el.scrollTop, scrollLeft: el.scrollLeft };
}
export function restoreScroll(el: HTMLElement, snapshot: WorkspaceSnapshot) {
  el.scrollTop = snapshot.scrollTop;
  el.scrollLeft = snapshot.scrollLeft;
}
