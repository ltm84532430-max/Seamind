import type { AsciiWorldPalette } from '../../seamind-ascii-scene';
import type { DitherSceneConfig } from '../../seamind-dither-engine';

export type SceneMode = 'view' | 'cruise' | 'drive' | 'drone';
export type BoatTelemetry = {
  knots: number;
  heading: number;
  distance: number;
  bearing: number;
  moored: boolean;
  canDock: boolean;
  impact: number;
  throttle: number;
};
export interface DroneTelemetry {
  x: number;
  z: number;
  altitude: number;
  speed: number;
  heading: number;
  distance: number;
  fov: number;
  alert: string;
  district: string;
}
export interface FlightMap {
  landmarks: number[][][];
  home: [number, number];
  roads: number[][][];
  routeCount: number;
  coast: number[][];
  bridge: number[][];
}
export interface WorldHandle {
  flightMap?: FlightMap;
  droneInput?(key: string, down: boolean): void;
  flight?(): DroneTelemetry;
  hover?(): void;
  setMode?(mode: SceneMode): boolean;
  driveInput?(key: string, down: boolean): void;
  pause?(paused: boolean): void;
  telemetry?(): BoatTelemetry;
  resize(width: number, height: number, quality: 1 | 2 | 3): void;
  render(
    time: number,
    palette: AsciiWorldPalette,
    config: DitherSceneConfig,
    ripple: { u: number; v: number; age: number } | null,
  ): void;
  zoomBy(delta: number, u?: number, v?: number): void;
  orbitBy(dx: number, dy: number): void;
  focusPreset(id: string): void;
  setWeather(id: string): void;
  triggerLightning?(): void;
  isMoving(): boolean;
  dispose(): void;
}
export interface WorldDefinition {
  id: string;
  label: string;
  views: ReadonlyArray<readonly [string, string]>;
  weather: ReadonlyArray<{ id: string; label: string; hint: string }>;
  readWeather(): string;
  writeWeather(id: string): void;
  readView?(): string;
  writeView?(id: string): void;
  create(
    canvas: HTMLCanvasElement,
    signal: AbortSignal,
    invalidate: () => void,
    night: boolean,
    weather: string,
  ): Promise<WorldHandle>;
}
