import { CatmullRomCurve3, MathUtils, PerspectiveCamera, Vector3 } from 'three';
import type { HarborPhysics } from '../simulation/physics';
import type { XYZ } from '../world/layout';
import { cameras } from './rig';
import type { SceneMode } from '../../core/contracts';
const path = (points: XYZ[]) =>
  new CatmullRomCurve3(
    points.map((p) => new Vector3(...p)),
    true,
    'centripetal',
  );
// High over the skyline, then descend through the centre of a surveyed clear street.
// Equal time per authored segment keeps the quayside pass slow.
const eye = path([
  cameras.overview.eye,
  [-122, 320, 1270],
  [0, 260, 970],
  [0, 124, 540],
  [0, 100, 123],
  [-298, 59, -248],
  [-876, 109, -371],
  [-1100, 236, -680],
  [-551, 320, -734],
  [435, 401, 147],
]);
const target = path([
  cameras.overview.target,
  [22, 138, 310],
  [0, 64, 214],
  [0, 44, -66],
  [-53, 35, -700],
  [-248, 46, -874],
  [-426, 104, -938],
  [55, 108, -930],
  [79, 103, -567],
  [92, 133, 363],
]);
export function cruisePose(seconds: number) {
  const t = (seconds % 100) / 100;
  return {
    eye: eye.getPoint(t),
    target: target.getPoint(t),
    fov: 21 + 22 * Math.sin(t * Math.PI) ** 2,
  };
}
export class Director {
  mode: SceneMode = 'view';
  elapsed = 0;
  private startEye = new Vector3();
  private startAim = new Vector3();
  focus = 0;
  private startFov = 21;
  private distance = 13.8;
  private elevation = 0.275;
  private azimuth = 0;
  private followAngle = 0;
  begin(mode: SceneMode, camera: PerspectiveCamera) {
    this.mode = mode;
    this.elapsed = 0;
    this.startEye.copy(camera.position);
    this.startAim
      .copy(camera.position)
      .addScaledVector(camera.getWorldDirection(new Vector3()), 1000);
    this.startFov = camera.fov;
    this.azimuth = 0;
    this.elevation = 0.275;
    this.distance = 13.8;
    this.followAngle = 0;
  }
  orbit(dx: number, dy: number) {
    this.azimuth -= dx * 4.8;
    this.elevation = MathUtils.clamp(this.elevation + dy * 1.6, 0.12, 0.93);
  }
  zoom(d: number) {
    this.distance = MathUtils.clamp(
      this.distance * Math.exp(d * 0.001),
      8.4,
      32,
    );
  }
  update(
    camera: PerspectiveCamera,
    dt: number,
    physics: HarborPhysics | undefined,
    reduced: boolean,
  ) {
    const first = this.elapsed === 0;
    this.elapsed += dt;
    if (this.mode === 'cruise') {
      const pose = cruisePose(Math.max(0, this.elapsed - 2.8));
      const k = MathUtils.smootherstep(this.elapsed, 0, 2.8);
      camera.position.lerpVectors(this.startEye, pose.eye, k);
      camera.position.y +=
        Math.sin(k * Math.PI) *
        Math.min(210, this.startEye.distanceTo(pose.eye) * 0.44);
      const aim = this.startAim.clone().lerp(pose.target, k);
      this.focus = camera.position.distanceTo(aim);
      camera.lookAt(aim);
      camera.fov = MathUtils.lerp(
        this.startFov,
        pose.fov * Math.max(1, 1.27 / camera.aspect),
        k,
      );
    } else if (this.mode === 'drive' && physics) {
      const dir = physics.heading;
      const yaw = Math.atan2(-dir.x, -dir.z);
      const delta = yaw - this.followAngle;
      this.followAngle +=
        Math.atan2(Math.sin(delta), Math.cos(delta)) *
        (first || reduced ? 1 : 1 - Math.exp(-5 * dt));
      const a = this.followAngle + this.azimuth;
      const aim = physics.position.clone().addScaledVector(dir, 3.25);
      aim.y = 1.27 + physics.position.y * 0.28;
      const away = new Vector3(
        Math.sin(a) * Math.cos(this.elevation),
        Math.sin(this.elevation),
        Math.cos(a) * Math.cos(this.elevation),
      );
      // Climb above the stern when an obstruction would push the lens inside the cabin.
      const desired = this.distance + 3.25;
      const reach = physics.cameraDistance(aim, away, desired);
      camera.position.copy(aim).addScaledVector(away, reach);
      camera.position.y += Math.max(0, 10.5 - reach) * 0.87;
      camera.position.y += reduced
        ? 0
        : Math.sin(this.elapsed * 34) * physics.impact * 0.155;
      camera.lookAt(aim);
      camera.fov = MathUtils.clamp(55 / Math.min(1, camera.aspect), 55, 79);
    }
    camera.near = this.mode === 'drive' ? 0.19 : 0.88;
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
  }
}
