export type XYZ = [number, number, number];
export interface Bridge {
  origin: XYZ;
  yaw: number;
  span: number;
  deck: number;
  tower: number;
  end: number;
}
export interface District {
  x: number;
  z: number;
  file: string;
  count: number;
}
export type Building = [
  x: number,
  z: number,
  w: number,
  d: number,
  h: number,
  style: number,
  seed: number,
];
export type Craft = 'launch' | 'tug' | 'yacht' | 'cargo';
export interface MarineConfig {
  berths: [number, number][];
  buoys: [number, number][];
  waves: [number, number, number, number][];
  propulsion: {
    thrust: number;
    reverse: number;
    drag: number;
    rudder: number;
    brake: number;
  };
  routes: {
    kind: Exclude<Craft, 'launch'>;
    speed: number;
    phase: number;
    path: [number, number][];
  }[];
}
export interface Road {
  kind: 'avenue' | 'boulevard' | 'motorway' | 'ramp' | 'hills';
  points: XYZ[];
}
export interface Plan {
  piers: number[];
  coast: [number, number][];
  routes: Road[];
}
export interface City {
  props: Record<string, [string, string, string]>;
  version: number;
  world: {
    plan: Plan;
    marine: MarineConfig;
    terrain: {
      horizonLayers: number;
      ridgeDistance: number;
      ridgeSpacing: number;
      distantBuildings: number;
      portSeed: number;
    };
    lighting: {
      seed: number;
      bridgeLampSpacing: number;
      bridgeWarningSpacing: number;
      quaySpacing: number;
      streetLampSpacing: number;
    };
    traffic: {
      seed: number;
      cityLength: number;
      bridgeCarsPerLane: number;
      cityCarsPerLane: number;
    };
    film: { vignette: number; grain: number; bloom: number; rain: number };
    plots: {
      x: number;
      z: number;
      w: number;
      d: number;
      h: number;
      asset: string;
    }[];
    ground: number;
    bridge: Bridge;
    blockSize: number;
    districtSize: number;
    seed: number;
  };
  districts: District[];
  assets: Record<string, [string, string, string]>;
}
export function random(seed: number) {
  let v = seed >>> 0;
  return () => {
    v = (Math.imul(v, 1664525) + 1013904223) >>> 0;
    return v / 4294967296;
  };
}
export function bridgePoint(b: Bridge, x: number, y: number, z: number): XYZ {
  return [
    b.origin[0] + x * Math.cos(b.yaw) + z * Math.sin(b.yaw),
    b.origin[1] + y,
    b.origin[2] - x * Math.sin(b.yaw) + z * Math.cos(b.yaw),
  ];
}
export function detailLevel(pixels: number, previous: number) {
  if (pixels > (previous === 2 ? 315 : 385)) return 2;
  if (pixels > (previous > 0 ? 78 : 104)) return 1;
  return 0;
}
