import { Vector4 } from 'three';
export const weather: Record<
  string,
  readonly [number, number, number, number]
> = {
  // extinction, rain, wetness, exposure
  clear: [0.68, 0, 0.06, 0.81],
  mist: [1.55, 0, 0.48, 1.15],
  rain: [1.2, 1, 1, 0.84],
  after: [1, 0, 0.88, 1],
};
export function atmosphere(id: string, night: boolean) {
  const v = new Vector4(...(weather[id] ?? weather.after));
  if (night) v.w *= 0.52;
  return v;
}
export function uniforms(id: string, night: boolean, waves: number[][]) {
  return {
    climate: { value: atmosphere(id, night) },
    clock: { value: 0 },
    pixelScale: { value: 960 },
    wind: { value: 1 },
    waves: { value: waves.map((row) => new Vector4(...row)) },
  };
}
export type Environment = ReturnType<typeof uniforms>;
