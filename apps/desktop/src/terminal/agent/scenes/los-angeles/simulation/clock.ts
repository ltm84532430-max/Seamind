export const STEP = 1 / 60;
// The caller supplies active elapsed time only. Never simulate hidden-tab time.
export class PhysicsClock {
  private carry = 0;
  seconds = 0;
  advance(dt: number, update: (seconds: number) => void) {
    this.carry += Math.min(4 * STEP, Math.max(0, dt));
    while (this.carry + 1e-9 >= STEP) {
      this.seconds += STEP;
      this.carry -= STEP;
      update(this.seconds);
    }
    return Math.max(0, this.carry / STEP);
  }
}
