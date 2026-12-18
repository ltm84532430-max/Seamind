const MiB = 1024 * 1024;
// Estimates per view/cache, not a process RSS limit. Keep the visible page
// and its immediate neighbors sharp even when a large zoom exceeds the target.
export const budget = {
  pdf: 192 * MiB,
  covers: 96 * MiB,
  text: 64 * MiB,
  graph: 48 * MiB,
  gpu: 256 * MiB,
};
export const stringBytes = (value: string) => value.length * 2;
export function pdfRenderRadius(
  width: number,
  height: number,
  scale: number,
  dpr: number,
) {
  const pixels = width * height * (scale * Math.min(dpr, 2)) ** 2;
  return Math.max(
    1,
    Math.min(3, Math.floor((budget.pdf / Math.max(1, 4 * pixels) - 1) / 2)),
  );
}
