/** FPS meter + auto-downgrade trigger (< 45 fps for 5 s, SPEC §9.5). */
export class FpsMeter {
  fps = 60;
  /** Average CPU time spent in update+render per frame (ms). */
  frameMs = 0;
  private frames = 0;
  private acc = 0;
  private cpuAcc = 0;
  private lowFor = 0;

  constructor(
    private readonly threshold = 45,
    private readonly holdSec = 5,
  ) {}

  /** Call once per frame with the frame delta and the measured CPU cost. Returns true when a downgrade is due. */
  tick(dtSec: number, cpuMs = 0): boolean {
    this.frames++;
    this.acc += dtSec;
    this.cpuAcc += cpuMs;
    if (this.acc < 1) return false;
    this.fps = this.frames / this.acc;
    this.frameMs = this.cpuAcc / this.frames;
    const sec = this.acc;
    this.frames = 0;
    this.acc = 0;
    this.cpuAcc = 0;
    if (this.fps < this.threshold) this.lowFor += sec;
    else this.lowFor = 0;
    if (this.lowFor >= this.holdSec) {
      this.lowFor = 0;
      return true;
    }
    return false;
  }

  reset(): void {
    this.lowFor = 0;
  }
}
