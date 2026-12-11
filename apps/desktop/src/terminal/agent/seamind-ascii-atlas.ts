export const ASCII_CELL_WIDTH = 5;
export const ASCII_CELL_HEIGHT = 7;
export const ASCII_FIELD_CELL_WIDTH = 4;
export const ASCII_FIELD_CELL_HEIGHT = 5;
export const ASCII_DIRECTION_BINS = 12;
const STROKE_WEIGHTS = [3, 5, 8, 12];
const RAMP = [
  [],
  [17],
  [12, 22],
  [11, 12, 17, 23],
  [6, 7, 12, 13, 17, 18, 22, 27],
  [5, 6, 7, 11, 12, 13, 16, 17, 18, 21, 22, 23, 27],
];
export const ASCII_RAMP_COUNT = RAMP.length;
export const ASCII_ATLAS_COUNT =
  ASCII_RAMP_COUNT + ASCII_DIRECTION_BINS * STROKE_WEIGHTS.length;

// Rank pixels by their distance to a line segment, then retain exactly the
// requested number. A turn preserves coverage even at shallow angles.
export function buildAsciiStrokeAtlas() {
  const width = ASCII_ATLAS_COUNT * ASCII_CELL_WIDTH;
  const data = new Uint8Array(width * ASCII_CELL_HEIGHT);
  const coverage = new Float32Array(ASCII_ATLAS_COUNT);
  const stamp = (index: number, pixels: readonly number[]) => {
    for (const pixel of pixels) {
      const x = pixel % ASCII_CELL_WIDTH;
      const y = Math.floor(pixel / ASCII_CELL_WIDTH);
      data[y * width + index * ASCII_CELL_WIDTH + x] = 255;
    }
    coverage[index] = pixels.length / (ASCII_CELL_WIDTH * ASCII_CELL_HEIGHT);
  };
  RAMP.forEach((pixels, index) => stamp(index, pixels));
  for (let bin = 0; bin < ASCII_DIRECTION_BINS; bin += 1) {
    const angle = (bin / ASCII_DIRECTION_BINS) * Math.PI;
    const tangentX = Math.cos(angle);
    const tangentY = Math.sin(angle);
    const candidates = Array.from({ length: 24 }, (_, index) => {
      const x = (index % 4) - 1;
      const y = Math.floor(index / 4) - 2;
      const along = x * tangentX + y * tangentY;
      const across = y * tangentX - x * tangentY;
      const beyond = Math.max(0, Math.abs(along) - 2.05);
      return {
        pixel: Math.floor(index / 4) * ASCII_CELL_WIDTH + (index % 4),
        score: across ** 2 + beyond ** 2 + along ** 2 * 0.045,
      };
    }).sort((a, b) => a.score - b.score);
    STROKE_WEIGHTS.forEach((weight, index) => {
      const glyph = ASCII_RAMP_COUNT + index * ASCII_DIRECTION_BINS + bin;
      stamp(
        glyph,
        candidates.slice(0, weight).map(({ pixel }) => pixel),
      );
    });
  }
  return { data, width, coverage };
}
