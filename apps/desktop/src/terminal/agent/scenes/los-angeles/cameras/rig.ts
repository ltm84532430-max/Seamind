import { MathUtils, PerspectiveCamera, Vector3 } from 'three';
import type { XYZ } from '../world/layout';
import type { views } from '../config/preset';
type View = { eye: XYZ; target: XYZ; fov: number };
export const cameras: Record<(typeof views)[number][0], View> = {
  overview: { eye: [32, 245, 1450], target: [-10, 120, 335], fov: 21 },
  bay: { eye: [-465, 463, 1660], target: [-10, 72, -210], fov: 24 },
  avenue: { eye: [-8, 141, 1080], target: [15, 87, 475], fov: 28 },
  span: { eye: [-1375, 236, 255], target: [-340, 117, -785], fov: 19 },
  spire: { eye: [725, 351, 1210], target: [143, 173, 400], fov: 24 },
};
export class Rig {
  camera = new PerspectiveCamera(22, 1, 1.4, 18000);
  private base = cameras.overview;
  private target = new Vector3(...this.base.target);
  private goal = new Vector3(...this.base.eye);
  private look = this.target.clone();
  private angle = 0;
  private rise = 0;
  private zoom = 1;
  private fov = this.base.fov;
  constructor() {
    this.camera.position.copy(this.goal);
    this.update(1);
  }
  adopt(camera: PerspectiveCamera) {
    this.camera.copy(camera);
    const t = camera
      .getWorldDirection(new Vector3())
      .multiplyScalar(750)
      .add(camera.position);
    this.base = {
      eye: camera.position.toArray(),
      target: t.toArray(),
      fov: camera.fov / Math.max(1, 1.32 / camera.aspect),
    };
    this.target.copy(t);
    this.look.copy(t);
    this.goal.copy(camera.position);
    this.angle = this.rise = 0;
    this.zoom = 1;
    this.fov = this.base.fov;
  }
  focus(id: string) {
    if (!Object.hasOwn(cameras, id)) return;
    this.base = cameras[id as keyof typeof cameras];
    this.angle = this.rise = 0;
    this.zoom = 1;
    this.look.set(...this.base.target);
    this.goal.set(...this.base.eye);
  }
  orbit(dx: number, dy: number) {
    this.angle = MathUtils.clamp(this.angle - dx * 2.2, -1.12, 1.12);
    this.rise = MathUtils.clamp(this.rise + dy * 0.95, -0.09, 0.57);
    const delta = new Vector3(...this.base.eye).sub(this.look);
    const d = Math.hypot(delta.x, delta.z),
      a = Math.atan2(delta.x, delta.z) + this.angle;
    this.goal
      .set(
        d * Math.sin(a),
        Math.max(Math.min(117, delta.y), delta.y + d * this.rise),
        d * Math.cos(a),
      )
      .add(this.look);
  }
  magnify(wheel: number) {
    this.zoom = MathUtils.clamp(
      this.zoom * Math.exp(MathUtils.clamp(wheel, -300, 300) * 0.0011),
      0.28,
      1.75,
    );
  }
  moving() {
    return (
      this.goal.distanceToSquared(this.camera.position) > 0.0001 ||
      this.target.distanceToSquared(this.look) > 0.0001 ||
      Math.abs(this.fov - this.base.fov * this.zoom) > 0.001
    );
  }
  update(dt: number) {
    const k = dt >= 1 ? 1 : 1 - Math.exp(-dt * 7);
    this.camera.position.lerp(this.goal, k);
    this.target.lerp(this.look, k);
    this.fov = MathUtils.lerp(this.fov, this.base.fov * this.zoom, k);
    this.camera.fov = Math.min(
      65,
      this.fov * Math.max(1, 1.32 / this.camera.aspect),
    );
    this.camera.lookAt(this.target);
    this.camera.updateProjectionMatrix();
    this.camera.updateMatrixWorld();
  }
}
